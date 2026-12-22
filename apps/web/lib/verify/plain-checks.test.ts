import type { StepCode, StepId, StepStatus, VerificationStep } from "@trustai/dtr-core";
import { describe, expect, it } from "vitest";
import { couldNotFinish, summarizeSteps } from "./plain-checks";

function step(id: StepId, status: StepStatus, code: StepCode): VerificationStep {
  return { id, status, code, facts: [] };
}

const UP_TO_CORE = [
  step("file", "ok", "file_pdf"),
  step("proof", "ok", "proof_ok"),
  step("coreHash", "ok", "core_match"),
];
const UP_TO_ANCHOR_HASH = [...UP_TO_CORE, step("anchorHash", "ok", "anchor_hash_match")];

describe("summarizeSteps", () => {
  it("answers yes to every question when all the steps passed", () => {
    expect(
      summarizeSteps([
        ...UP_TO_ANCHOR_HASH,
        step("network", "ok", "network_match"),
        step("contract", "ok", "contract_known"),
        step("anchored", "ok", "anchored"),
      ]),
    ).toEqual({ sameFile: "yes", recordIntact: "yes", publiclyRecorded: "yes" });
  });

  it.each([
    ["file", "file_not_pdf"],
    ["coreHash", "core_mismatch"],
  ] as const)("answers no to sameFile only, when %s ends in %s", (id, code) => {
    expect(summarizeSteps([step(id, "failed", code)])).toEqual({
      sameFile: "no",
      recordIntact: "unknown",
      publiclyRecorded: "unknown",
    });
  });

  it("answers no to recordIntact when the recomputed anchor hash differs", () => {
    expect(
      summarizeSteps([...UP_TO_CORE, step("anchorHash", "failed", "anchor_hash_mismatch")]),
    ).toEqual({ sameFile: "yes", recordIntact: "no", publiclyRecorded: "unknown" });
  });

  it("answers no to publiclyRecorded when the contract does not hold the hash", () => {
    expect(
      summarizeSteps([...UP_TO_ANCHOR_HASH, step("anchored", "failed", "not_anchored")]),
    ).toEqual({ sameFile: "yes", recordIntact: "yes", publiclyRecorded: "no" });
  });

  it.each([
    ["file", "file_too_large"],
    ["file", "file_unreadable"],
    ["proof", "proof_fetch_error"],
    ["proof", "proof_timeout"],
    ["proof", "proof_invalid"],
    ["coreHash", "core_invalid"],
    ["network", "rpc_error"],
    ["network", "network_mismatch"],
    ["contract", "contract_unknown"],
    ["anchored", "rpc_error"],
  ] as const)("never turns a check that could not run into a no (%s: %s)", (id, code) => {
    expect(Object.values(summarizeSteps([step(id, "failed", code)]))).toEqual([
      "unknown",
      "unknown",
      "unknown",
    ]);
  });
});

describe("couldNotFinish", () => {
  it.each([
    ["file", "file_unreadable"],
    ["proof", "proof_fetch_error"],
    ["proof", "proof_timeout"],
    ["network", "rpc_error"],
    ["anchored", "rpc_error"],
  ] as const)("is true for an interruption (%s: %s)", (id, code) => {
    expect(couldNotFinish([step(id, "failed", code)])).toBe(true);
  });

  it.each([
    ["file", "file_not_pdf"],
    ["file", "file_too_large"],
    ["proof", "proof_invalid"],
    ["coreHash", "core_mismatch"],
    ["coreHash", "core_invalid"],
    ["anchorHash", "anchor_hash_mismatch"],
    ["network", "network_mismatch"],
    ["contract", "contract_unknown"],
    ["anchored", "not_anchored"],
  ] as const)("is false when the evidence itself is wrong or suspicious (%s: %s)", (id, code) => {
    expect(couldNotFinish([step(id, "failed", code)])).toBe(false);
  });
});
