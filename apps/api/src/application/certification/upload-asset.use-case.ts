import { Inject, Injectable, Logger } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { ANALYZE_DOCUMENT_QUEUE } from "./jobs/analyze-document.handler";
import { TrustRecordState, type CertificationMode } from "../../domain/trust-record.entity";
import {
  DIGITAL_ASSET_REPOSITORY_PORT,
  DuplicateAssetError,
  type AssetWithDraftRecord,
  type DigitalAssetRepositoryPort,
} from "../../ports/digital-asset-repository.port";
import { ENCRYPTION_PORT, type EncryptionPort } from "../../ports/encryption.port";
import { QUEUE_PORT, type QueuePort } from "../../ports/queue.port";
import { STORAGE_PORT, type StoragePort } from "../../ports/storage.port";

export interface UploadAssetParams {
  organizationId: string;
  createdByUserId: string;
  buffer: Buffer;
  mimeType: string;
  filename: string | null;
}

export interface UploadAssetResult {
  assetId: string;
  trustRecordId: string;
  /** Mode of the returned record: a duplicate keeps the one it was created with. */
  mode: CertificationMode;
  duplicate: boolean;
}

@Injectable()
export class UploadAssetUseCase {
  private readonly logger = new Logger(UploadAssetUseCase.name);

  constructor(
    @Inject(DIGITAL_ASSET_REPOSITORY_PORT)
    private readonly repository: DigitalAssetRepositoryPort,
    @Inject(STORAGE_PORT)
    private readonly storage: StoragePort,
    @Inject(ENCRYPTION_PORT)
    private readonly encryption: EncryptionPort,
    @Inject(QUEUE_PORT)
    private readonly queue: QueuePort,
  ) {}

  async execute(params: UploadAssetParams): Promise<UploadAssetResult> {
    // INV-10: computed once, here, from the raw bytes — never recomputed
    // afterward by any other code path.
    const sha256 = createHash("sha256").update(params.buffer).digest("hex");

    // RF-012/INV-11: dedup lookup is scoped to organizationId — the same
    // hash in a different org is never a duplicate (handled naturally by
    // the repository's org-scoped query, not by special-casing here).
    const existing = await this.repository.findBySha256(params.organizationId, sha256);
    // A discarded record does not block certifying the file again.
    if (existing && existing.state !== TrustRecordState.DISCARDED) {
      return this.toDuplicate(existing);
    }

    // INV-12: encrypt before the storage adapter ever sees the bytes —
    // storageRef points only at the ciphertext blob.
    const ciphertext = await this.encryption.encrypt(params.buffer);
    // A key per upload: a simultaneous request for the same file can never
    // overwrite or remove the copy that another record uses.
    const storageKey = `${params.organizationId}/${sha256}-${randomUUID()}`;
    await this.storage.putObject({
      key: storageKey,
      body: ciphertext,
      contentType: "application/octet-stream",
    });

    const created = await this.repository
      .createWithDraftRecord(
        {
          sha256,
          mimeType: params.mimeType,
          sizeBytes: params.buffer.byteLength,
          filename: params.filename,
          storageRef: storageKey,
          mode: "full",
          organizationId: params.organizationId,
          createdByUserId: params.createdByUserId,
        },
        // Runs inside the repository's own DB transaction — the enqueue
        // commits/rolls back together with the DigitalAsset+TrustRecord write
        // (design.md "Transactional enqueue" decision; README.md Phase 0
        // spike). If this throws, the whole transaction rolls back and the
        // upload fails — no orphaned DRAFT record with no analysis coming.
        async (tx, ids) => {
          await this.queue.send(
            ANALYZE_DOCUMENT_QUEUE,
            {
              trustRecordId: ids.trustRecordId,
              assetId: ids.assetId,
              organizationId: params.organizationId,
            },
            tx,
          );
          if (ids.previousStorageRef) {
            await this.storage.deleteObject(ids.previousStorageRef);
          }
        },
      )
      .catch(async (err: unknown) => {
        // A concurrent request for the same file created the record first.
        if (err instanceof DuplicateAssetError) return null;
        // The connection may fail after the commit, so check before removing.
        const current = await this.repository
          .findBySha256(params.organizationId, sha256)
          .catch(() => undefined);
        if (current === undefined) {
          this.logger.error(`The copy ${storageKey} may be unused: its record could not be checked`);
        } else if (current?.asset.storageRef !== storageKey) {
          await this.removeUnusedCopy(storageKey);
        }
        throw err;
      });

    if (created) {
      return {
        assetId: created.asset.id,
        trustRecordId: created.trustRecordId,
        mode: created.mode,
        duplicate: false,
      };
    }

    await this.removeUnusedCopy(storageKey);
    const winner = await this.repository.findBySha256(params.organizationId, sha256);
    if (!winner) {
      throw new DuplicateAssetError();
    }
    return this.toDuplicate(winner);
  }

  /** Nothing refers to the copy, so failing to remove it must not hide the real outcome. */
  private async removeUnusedCopy(storageKey: string): Promise<void> {
    await this.storage.deleteObject(storageKey).catch((err: unknown) => {
      this.logger.error(`Could not remove the unused copy ${storageKey}: ${String(err)}`);
    });
  }

  private toDuplicate(existing: AssetWithDraftRecord): UploadAssetResult {
    return {
      assetId: existing.asset.id,
      trustRecordId: existing.trustRecordId,
      mode: existing.mode,
      duplicate: true,
    };
  }
}
