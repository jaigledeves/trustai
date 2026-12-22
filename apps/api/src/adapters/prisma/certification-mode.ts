import type { CertificationMode as PrismaCertificationMode } from "@prisma/client";
import type { CertificationMode } from "../../domain/trust-record.entity";

export function toDomainMode(mode: PrismaCertificationMode): CertificationMode {
  return mode === "PRIVATE" ? "private" : "full";
}

export function toPrismaMode(mode: CertificationMode): PrismaCertificationMode {
  return mode === "private" ? "PRIVATE" : "FULL";
}
