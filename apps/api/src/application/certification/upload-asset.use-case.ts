import { Inject, Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { ANALYZE_DOCUMENT_QUEUE } from "./jobs/analyze-document.handler";
import { assetStorageKey } from "../../domain/digital-asset.entity";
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

    const storageKey = assetStorageKey(params.organizationId, sha256);

    // RF-012/INV-11: dedup lookup is scoped to organizationId — the same
    // hash in a different org is never a duplicate (handled naturally by
    // the repository's org-scoped query, not by special-casing here).
    const existing = await this.repository.findBySha256(params.organizationId, sha256);
    // A discarded record does not block certifying the file again.
    if (existing && existing.state !== TrustRecordState.DISCARDED) {
      return this.toDuplicate(existing, storageKey);
    }

    // INV-12: encrypt before the storage adapter ever sees the bytes —
    // storageRef points only at the ciphertext blob.
    const ciphertext = await this.encryption.encrypt(params.buffer);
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
        },
      )
      .catch((err: unknown) => {
        // A concurrent request for the same file created the record first.
        if (err instanceof DuplicateAssetError) return null;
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

    const winner = await this.repository.findBySha256(params.organizationId, sha256);
    if (!winner) {
      throw new DuplicateAssetError();
    }
    return this.toDuplicate(winner, storageKey);
  }

  private async toDuplicate(
    existing: AssetWithDraftRecord,
    storageKey: string,
  ): Promise<UploadAssetResult> {
    // A private record promises that Ancrux holds no copy (ADR-017). Checked
    // on every duplicate, so a retry repairs a cleanup that failed. A full
    // record uses this same key, so its copy must stay.
    if (existing.asset.storageRef === null) {
      await this.storage.deleteObject(storageKey);
    }
    return {
      assetId: existing.asset.id,
      trustRecordId: existing.trustRecordId,
      mode: existing.mode,
      duplicate: true,
    };
  }
}
