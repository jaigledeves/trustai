/**
 * DTOs mirrored 1:1 from `apps/api`'s response shapes. This file grows
 * per-slice (design.md) — Phase 1 only needs auth.
 */

/** Mirrors `LoginResult` (apps/api/src/application/auth/login.use-case.ts). */
export interface LoginResponse {
  accessToken: string;
}

/**
 * Mirrors `RegisterResult` (apps/api/src/application/auth/register.use-case.ts).
 * Neutral on purpose: identical for new and already-registered emails (no
 * account enumeration). No token — no auto-login.
 */
export interface RegisterResponse {
  ok: true;
}

/** Mirrors `CertificationMode` (ADR-017): a private record holds no file, name or analysis. */
export type CertificationMode = "full" | "private";

export type TrustRecordState = "DRAFT" | "READY" | "ANCHORING" | "CERTIFIED" | "FAILED" | "DISCARDED";

/** Mirrors `UploadAssetResponseDto` (apps/api/src/modules/assets/dto/upload-asset-response.dto.ts). */
export interface UploadAssetResponse {
  assetId: string;
  trustRecordId: string;
  /** Mode of the returned record: a duplicate keeps the one it was created with. */
  mode: CertificationMode;
  /** true when an asset with this SHA-256 already existed in this org (RF-012). */
  duplicate: boolean;
}

/** Mirrors `TrustRecordAnchorDetailDto` (apps/api/src/modules/trust-records/dto/trust-record-detail-response.dto.ts). */
export interface TrustRecordAnchorDetail {
  txHash: string | null;
  blockTimestamp: string | null;
  status: "PENDING" | "CONFIRMED" | "FAILED";
}

/**
 * Mirrors `TrustRecordAssetDetailDto` (apps/api/src/modules/trust-records/dto/trust-record-detail-response.dto.ts).
 * Named `uploadedAt` (not `createdAt`) to sidestep the collision with
 * `TrustRecordDetail`'s own `createdAt` — it's the asset's upload time, not
 * the record's (design.md "DTO shape for the new asset fields"). Never
 * null: every `TrustRecord` has exactly one asset.
 */
export interface TrustRecordAssetDetail {
  filename: string | null;
  sizeBytes: number;
  uploadedAt: string;
}

/** Mirrors `TrustRecordDetailResponseDto`. */
export interface TrustRecordDetail {
  id: string;
  assetId: string;
  mode: CertificationMode;
  state: TrustRecordState;
  canonicalHash: string | null;
  versionNumber: number;
  aiSummary: string | null;
  aiClassification: string | null;
  aiLanguage: string | null;
  aiProvider: string | null;
  aiModel: string | null;
  aiModelVersion: string | null;
  reviewedByUserId: string | null;
  anchor: TrustRecordAnchorDetail | null;
  asset: TrustRecordAssetDetail;
  analysisFailureReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Mirrors `ReviewTrustRecordDto` (apps/api/src/modules/trust-records/dto/review-trust-record.dto.ts) — partial patch, only changed fields are sent. */
export interface ReviewEditPatch {
  summary?: string;
  classification?: string;
  language?: string;
}

/** Mirrors `ConfirmTrustRecordResponseDto`. */
export interface ConfirmTrustRecordResponse {
  trustRecordId: string;
  state: "READY";
  canonicalHash: string;
  issuedAt: string;
}

/** Mirrors `AnchorTrustRecordResponseDto`. */
export interface AnchorTrustRecordResponse {
  trustRecordId: string;
  state: "ANCHORING";
}

/** Mirrors `TrustRecordListItemDto` (apps/api/src/modules/trust-records/dto/trust-record-list-response.dto.ts) — list-view fields only, no anchor joins. */
export interface TrustRecordListItem {
  id: string;
  state: TrustRecordState;
  mode: CertificationMode;
  filename: string | null;
  aiClassification: string | null;
  createdAt: string;
}

/** Mirrors `TrustRecordListResponseDto`. */
export interface TrustRecordListResponse {
  items: TrustRecordListItem[];
  total: number;
  page: number;
  pageSize: number;
}

/** Mirrors `VerificationAttemptVerdict` (apps/api/src/ports/verification-attempt-repository.port.ts). */
export type VerifyVerdict = "VALID" | "ASSET_MISMATCH" | "INVALID_RECORD" | "PENDING_ANCHOR";

/** Mirrors `ChainAnchorResponseDto` (apps/api/src/modules/public-verification/dto/verify-hash-response.dto.ts). */
export interface VerifyChainAnchorInfo {
  anchored: boolean;
  txHash: string | null;
  blockTimestamp: string | null;
  explorerUrl: string | null;
  chainReadUnavailable: boolean;
}

/**
 * Mirrors `VerifyHashResponseDto` — `GET /public/verify/:id`'s response.
 * Deliberately has NO `analysis` field at all (INV-41) so the type itself
 * enforces the hash-only view can never render AI analysis.
 */
export interface VerifyHashResponse {
  verdict: VerifyVerdict;
  mode: CertificationMode;
  documentIntegrity: boolean;
  chainAnchor: VerifyChainAnchorInfo | null;
  explanation: string;
  disclaimer: string;
  verifiedAt: string;
}

/** Mirrors `VerificationAnalysisDto`. */
export interface VerificationAnalysis {
  summary: string;
  classification: string;
  language: string;
}

/**
 * Mirrors `VerifyUploadResponseDto` — `POST /public/verify/:id`'s response.
 * Extends `VerifyHashResponse` with `analysis`, populated only for
 * VALID/PENDING_ANCHOR (`null` otherwise).
 */
export interface VerifyUploadResponse extends VerifyHashResponse {
  analysis: VerificationAnalysis | null;
}
