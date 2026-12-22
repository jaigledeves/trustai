export {
  canonicalize,
  CanonicalizationError,
  type JsonValue,
} from "./canonicalize.js";
export { sha256Hex, computeCanonicalHash, isSha256Hex } from "./hash.js";
export {
  DTR_SCHEMA_VERSION,
  DTR_SCHEMA_VERSION_V2,
  DTR_SCHEMA_VERSION_V3,
  DTR_MODES,
  SUPPORTED_DTR_SCHEMA_VERSIONS,
  DOCUMENT_TAXONOMY_V1,
  TrustRecordV1Schema,
  TrustRecordV2Schema,
  TrustRecordV3Schema,
  TrustRecordSchema,
  Dtr2CoreAssetSchema,
  Dtr2ProofSchema,
  Dtr3ProofSchema,
  parseTrustRecord,
  parseAnyTrustRecord,
  type DocumentClass,
  type DtrMode,
  type TrustRecordV1,
  type TrustRecordV2,
  type TrustRecordV3,
  type TrustRecord,
  type Dtr2CoreAsset,
  type Dtr2Proof,
  type Dtr3Proof,
} from "./schema.js";
export {
  computeDtr2CoreHash,
  computeDtr2AnchorHash,
  computeDtr2Hashes,
  computeDtr3AnchorHash,
  computeDtr3Hashes,
  computeAnchoredHash,
  type Dtr2Hashes,
} from "./dtr2-hash.js";
export {
  buildTrustRecordCandidate,
  buildTrustRecordV1Candidate,
  buildTrustRecordV2Candidate,
  buildTrustRecordV3Candidate,
  type TrustRecordFields,
} from "./build.js";
export {
  verifyAssetAgainstRecord,
  verifyDtr2Proof,
  verifyDtr3Proof,
  type VerificationResult,
  type Dtr2ProofResult,
} from "./verify.js";
export {
  PROOF_PACKAGE_FORMAT_V1,
  PROOF_PACKAGE_FORMAT_V2,
  ProofPackageSchema,
  ProofPackageV1Schema,
  ProofPackageV2Schema,
  verifyProofPackageAgainstFile,
  type ProofPackage,
  type ProofPackageV1,
  type ProofPackageV2,
  type ProofPackageCheckResult,
} from "./proof-package.js";
export {
  ANCHOR_REGISTRY_ABI,
  ANCHOR_REGISTRY_DEPLOYMENTS,
  BASE_SEPOLIA_ANCHOR_REGISTRY,
  type AnchorRegistryDeployment,
} from "./anchor-registry.js";
export {
  MAX_FILE_BYTES,
  runIndependentVerification,
  type ChainReader,
  type FactKey,
  type IndependentVerificationDeps,
  type IndependentVerificationInput,
  type IndependentVerificationResult,
  type ProofFetchResult,
  type StepCode,
  type StepFact,
  type StepId,
  type StepStatus,
  type VerificationOutcome,
  type VerificationStep,
} from "./independent-verification.js";
