import type { DigitalAsset } from "../domain/digital-asset.entity";
import type { CertificationMode, TrustRecordState } from "../domain/trust-record.entity";
import type { TransactionHandle } from "./queue.port";

export const DIGITAL_ASSET_REPOSITORY_PORT = Symbol("DigitalAssetRepositoryPort");

/** The organization already has an active record for this `sha256` (INV-11): a concurrent request created it first. */
export class DuplicateAssetError extends Error {
  constructor() {
    super("The organization already has an active record for this sha256");
    this.name = "DuplicateAssetError";
  }
}

export interface AssetWithDraftRecord {
  asset: DigitalAsset;
  trustRecordId: string;
  mode: CertificationMode;
  state: TrustRecordState;
}

export interface DigitalAssetRepositoryPort {
  /**
   * RNF-004 org scoping at the query level. Returns `null` if no asset
   * exists in this org for this id — the caller (controller) turns that
   * into a 404, never a 403, to avoid existence leakage across orgs
   * (asset-ingestion spec: "Cross-org access is rejected").
   */
  findById(organizationId: string, id: string): Promise<DigitalAsset | null>;

  /**
   * RF-012/INV-11 duplicate detection, scoped to `organizationId` — the
   * same `sha256` in a different org is never considered a duplicate
   * (asset-ingestion spec: "Same hash across different orgs is not a
   * duplicate"). Returns the most recent associated `TrustRecord` id so
   * the caller can point the user at the existing DTR instead of
   * creating a new one.
   */
  findBySha256(
    organizationId: string,
    sha256: string,
  ): Promise<AssetWithDraftRecord | null>;

  /**
   * Atomically creates the `DigitalAsset` row and its initial DRAFT
   * `TrustRecord` row (asset-ingestion spec: "Successful upload creates
   * asset and draft record") — mirrors `UserRepositoryPort.createOrgWithAdmin`'s
   * pattern of a repository method spanning two tables that are always
   * created together.
   *
   * `onCreatedWithinTransaction`, when provided, is invoked INSIDE the same
   * database transaction, right after both rows are created — this is how
   * `UploadAssetUseCase` enqueues the `analyze-document` job atomically
   * with the DTR write (design.md "Transactional enqueue" decision):
   * `(tx) => queuePort.send(ANALYZE_DOCUMENT_QUEUE, payload, tx)`. If the
   * callback throws, the whole transaction (asset + trust record + any
   * enqueue) rolls back together. The repository still owns the physical
   * transaction — `TransactionHandle` is the minimal structural type
   * needed for that, nothing Prisma-specific leaks past it.
   *
   * The transaction holds the file (organization + `sha256`) until it commits,
   * so the callback is also the only safe place to store or remove its copy:
   * no other request can create a record for it meanwhile.
   *
   * When every record of an existing asset is DISCARDED, the asset is reused:
   * it takes the new file data and gets a new DRAFT record. Throws
   * `DuplicateAssetError` when the organization has an active record.
   */
  createWithDraftRecord(
    params: {
      sha256: string;
      mimeType: string;
      sizeBytes: number;
      filename: string | null;
      storageRef: string | null;
      mode: CertificationMode;
      organizationId: string;
      createdByUserId: string;
    },
    onCreatedWithinTransaction?: (
      tx: TransactionHandle,
      ids: { assetId: string; trustRecordId: string },
    ) => Promise<void>,
  ): Promise<AssetWithDraftRecord>;
}
