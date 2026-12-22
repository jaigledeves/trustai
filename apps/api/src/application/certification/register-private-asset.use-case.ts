import { Inject, Injectable } from "@nestjs/common";
import { assetStorageKey } from "../../domain/digital-asset.entity";
import { TrustRecordState, type CertificationMode } from "../../domain/trust-record.entity";
import {
  DIGITAL_ASSET_REPOSITORY_PORT,
  DuplicateAssetError,
  type AssetWithDraftRecord,
  type DigitalAssetRepositoryPort,
} from "../../ports/digital-asset-repository.port";
import { STORAGE_PORT, type StoragePort } from "../../ports/storage.port";

export interface RegisterPrivateAssetParams {
  organizationId: string;
  createdByUserId: string;
  sha256: string;
  mimeType: string;
  sizeBytes: number;
}

export interface RegisterPrivateAssetResult {
  assetId: string;
  trustRecordId: string;
  /** Mode of the returned record: a duplicate keeps the one it was created with. */
  mode: CertificationMode;
  duplicate: boolean;
}

function toResult(found: AssetWithDraftRecord, duplicate: boolean): RegisterPrivateAssetResult {
  return { assetId: found.asset.id, trustRecordId: found.trustRecordId, mode: found.mode, duplicate };
}

/**
 * Private certification (ADR-017): the caller declares the hash, type and
 * size of a file that never reaches the server. There is no stored copy and
 * no analyze-document job, so the draft can be confirmed right away.
 */
@Injectable()
export class RegisterPrivateAssetUseCase {
  constructor(
    @Inject(DIGITAL_ASSET_REPOSITORY_PORT)
    private readonly repository: DigitalAssetRepositoryPort,
    @Inject(STORAGE_PORT)
    private readonly storage: StoragePort,
  ) {}

  async execute(params: RegisterPrivateAssetParams): Promise<RegisterPrivateAssetResult> {
    // RF-012/INV-11: same org-scoped deduplication as an upload.
    const existing = await this.repository.findBySha256(params.organizationId, params.sha256);
    if (existing && existing.state !== TrustRecordState.DISCARDED) {
      return toResult(existing, true);
    }

    try {
      const created = await this.repository.createWithDraftRecord(
        { ...params, filename: null, storageRef: null, mode: "private" },
        // A discarded full record, or an upload that failed halfway, may have
        // left a copy. If it cannot be removed, no private record is created.
        () => this.storage.deleteObject(assetStorageKey(params.organizationId, params.sha256)),
      );
      return toResult(created, false);
    } catch (err) {
      const winner =
        err instanceof DuplicateAssetError &&
        (await this.repository.findBySha256(params.organizationId, params.sha256));
      if (!winner) throw err;
      return toResult(winner, true);
    }
  }
}
