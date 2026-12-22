import type { StepCode, VerificationStep } from "@trustai/dtr-core";

/** Plain-language questions that sum up the seven technical steps. */
export const PLAIN_QUESTIONS = ["sameFile", "recordIntact", "publiclyRecorded"] as const;
export type PlainQuestion = (typeof PLAIN_QUESTIONS)[number];

/** `unknown` means the check could not run, which is not a negative answer. */
export type PlainAnswer = "yes" | "no" | "unknown";

/**
 * Only the codes that settle a question. Any other code (network down, proof
 * not downloaded, unknown contract, skipped step...) leaves it `unknown`, so
 * a technical failure never reads as "this is not the certified file".
 */
const ANSWER_BY_CODE: Partial<Record<StepCode, [PlainQuestion, "yes" | "no"]>> = {
  file_not_pdf: ["sameFile", "no"],
  core_match: ["sameFile", "yes"],
  core_mismatch: ["sameFile", "no"],
  anchor_hash_match: ["recordIntact", "yes"],
  anchor_hash_mismatch: ["recordIntact", "no"],
  anchored: ["publiclyRecorded", "yes"],
  not_anchored: ["publiclyRecorded", "no"],
};

export function summarizeSteps(
  steps: readonly VerificationStep[],
): Record<PlainQuestion, PlainAnswer> {
  const answers: Record<PlainQuestion, PlainAnswer> = {
    sameFile: "unknown",
    recordIntact: "unknown",
    publiclyRecorded: "unknown",
  };
  for (const step of steps) {
    const settled = ANSWER_BY_CODE[step.code];
    if (settled) answers[settled[0]] = settled[1];
  }
  return answers;
}

/**
 * Failures that say nothing about the document: the file could not be read,
 * or the API or the blockchain did not answer. Anything that questions the
 * evidence itself (a mismatch, a malformed proof, an unknown contract, the
 * wrong network) is deliberately left out and stays a failed verification.
 */
const INTERRUPTION_CODES: ReadonlySet<StepCode> = new Set<StepCode>([
  "file_unreadable",
  "proof_fetch_error",
  "proof_timeout",
  "rpc_error",
]);

/** True when the check stopped on an interruption, so it reached no verdict. */
export function couldNotFinish(steps: readonly VerificationStep[]): boolean {
  return steps.some((step) => step.status === "failed" && INTERRUPTION_CODES.has(step.code));
}
