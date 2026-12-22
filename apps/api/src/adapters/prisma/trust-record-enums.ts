import type {
  CertificationMode as PrismaCertificationMode,
  TrustRecord as PrismaTrustRecord,
} from "@prisma/client";
import { TrustRecordState, type CertificationMode } from "../../domain/trust-record.entity";

export function toDomainMode(mode: PrismaCertificationMode): CertificationMode {
  return mode === "PRIVATE" ? "private" : "full";
}

export function toPrismaMode(mode: CertificationMode): PrismaCertificationMode {
  return mode === "private" ? "PRIVATE" : "FULL";
}

export function toDomainState(state: PrismaTrustRecord["state"]): TrustRecordState {
  switch (state) {
    case "DRAFT":
      return TrustRecordState.DRAFT;
    case "READY":
      return TrustRecordState.READY;
    case "ANCHORING":
      return TrustRecordState.ANCHORING;
    case "CERTIFIED":
      return TrustRecordState.CERTIFIED;
    case "FAILED":
      return TrustRecordState.FAILED;
    case "DISCARDED":
      return TrustRecordState.DISCARDED;
  }
}
