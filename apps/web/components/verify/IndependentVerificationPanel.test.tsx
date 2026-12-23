import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { verifyDictionary } from "../../dictionaries/es/verify";
import type { IndependentVerificationResult, VerificationStep } from "@trustai/dtr-core";

const runMock = vi.fn<(...args: unknown[]) => Promise<IndependentVerificationResult>>();
vi.mock("@trustai/dtr-core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@trustai/dtr-core")>()),
  runIndependentVerification: (...args: unknown[]) => runMock(...args),
}));
vi.mock("../../lib/verify/chain-reader", () => ({
  createViemChainReader: () => ({}),
}));

const { IndependentVerificationPanel } = await import("./IndependentVerificationPanel");

const t = verifyDictionary.independent;
const ANCHOR_HASH = "9f8c2d775d90c88594687f16ba2652fae2ffc184d5f77881ca01e14331eee0c9";

function skipped(id: VerificationStep["id"]): VerificationStep {
  return { id, status: "skipped", code: "skipped", facts: [] };
}

async function pickAndRun() {
  const user = userEvent.setup();
  render(<IndependentVerificationPanel id="rec-1" />);
  await user.upload(
    screen.getByLabelText(t.fileLabel),
    new File(["%PDF-1.7"], "doc.pdf", { type: "application/pdf" }),
  );
  await user.click(screen.getByRole("button", { name: t.submitLabel }));
}

describe("IndependentVerificationPanel", () => {
  afterEach(() => {
    runMock.mockReset();
  });

  it("explains it does not depend on Ancrux and links the proof download", () => {
    render(<IndependentVerificationPanel id="rec-1" />);

    expect(screen.getByText(t.panelDescription)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: t.downloadProofLabel })).toHaveAttribute(
      "href",
      "http://localhost:3000/public/verify/rec-1/proof?download=1",
    );
  });

  it("renders every step in order with its state, facts and the verified outcome", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "verified",
      steps: [
        {
          id: "file",
          status: "ok",
          code: "file_pdf",
          facts: [{ key: "mimeType", value: "application/pdf" }],
        },
        { id: "proof", status: "ok", code: "proof_ok", facts: [] },
        { id: "coreHash", status: "ok", code: "core_match", facts: [] },
        {
          id: "anchorHash",
          status: "ok",
          code: "anchor_hash_match",
          facts: [{ key: "anchorHash", value: ANCHOR_HASH, mono: true }],
        },
        { id: "network", status: "ok", code: "network_match", facts: [] },
        { id: "contract", status: "ok", code: "contract_known", facts: [] },
        {
          id: "anchored",
          status: "ok",
          code: "anchored",
          facts: [],
          warning: "timestamp_mismatch",
        },
      ],
    });

    await pickAndRun();

    const list = await screen.findByRole("list", { name: t.stepsLabel });
    // A warning lives in the details, so they start open even when verified.
    expect(list.closest("details")).toHaveAttribute("open");
    const items = within(list).getAllByRole("listitem");
    expect(items).toHaveLength(7);
    expect(items[0]).toHaveTextContent(t.steps.file);
    expect(items[0]).toHaveTextContent(t.status.ok);
    expect(items[0]).toHaveTextContent("application/pdf");
    expect(items[6]).toHaveTextContent(t.steps.anchored);
    expect(items[6]).toHaveTextContent(t.warnings.timestamp_mismatch);

    const hash = within(items[3]!).getByTitle(ANCHOR_HASH);
    expect(hash).toHaveClass("font-mono");
    expect(hash).not.toHaveTextContent(ANCHOR_HASH);

    expect(screen.getByRole("status", { name: t.outcomes.verified.title })).toHaveTextContent(
      t.outcomes.verified.message,
    );
    expect(runMock).toHaveBeenCalledWith(
      expect.objectContaining({ trustRecordId: "rec-1" }),
      expect.anything(),
    );
  });

  it("answers three plain questions and keeps the technical steps collapsed when verified", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "verified",
      steps: [
        { id: "file", status: "ok", code: "file_pdf", facts: [] },
        { id: "proof", status: "ok", code: "proof_ok", facts: [] },
        { id: "coreHash", status: "ok", code: "core_match", facts: [] },
        { id: "anchorHash", status: "ok", code: "anchor_hash_match", facts: [] },
        { id: "network", status: "ok", code: "network_match", facts: [] },
        { id: "contract", status: "ok", code: "contract_known", facts: [] },
        { id: "anchored", status: "ok", code: "anchored", facts: [] },
      ],
    });

    await pickAndRun();

    const questions = await screen.findByRole("list", { name: t.questionsLabel });
    const items = within(questions).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent(t.questions.sameFile.title);
    expect(items[0]).toHaveTextContent(t.questions.sameFile.yes);
    expect(items[1]).toHaveTextContent(t.questions.recordIntact.yes);
    expect(items[2]).toHaveTextContent(t.questions.publiclyRecorded.yes);
    expect(questions.closest("details")).toBeNull();
    expect(screen.getByText(t.detailsLabel).closest("details")).not.toHaveAttribute("open");
  });

  it.each(["full", "private"] as const)("states the anchored mode of the record: %s", async (mode) => {
    runMock.mockResolvedValueOnce({ outcome: "verified", mode, steps: [] });

    await pickAndRun();

    expect(await screen.findByText(t.modes[mode])).toBeInTheDocument();
  });

  it("says nothing about the mode of a record that has none", async () => {
    runMock.mockResolvedValueOnce({ outcome: "verified", steps: [] });

    await pickAndRun();

    await screen.findByRole("status", { name: t.outcomes.verified.title });
    for (const text of Object.values(t.modes)) expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it("says outright that the file is not the certified one", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "failed",
      steps: [
        { id: "file", status: "ok", code: "file_pdf", facts: [] },
        { id: "proof", status: "ok", code: "proof_ok", facts: [] },
        { id: "coreHash", status: "failed", code: "core_mismatch", facts: [] },
        skipped("anchorHash"),
        skipped("network"),
        skipped("contract"),
        skipped("anchored"),
      ],
    });

    await pickAndRun();

    expect(
      await screen.findByRole("alert", { name: "Este archivo no es el certificado" }),
    ).toHaveTextContent("puede ser otro documento o una versión modificada");
    expect(screen.queryByText(t.outcomes.failed.title)).not.toBeInTheDocument();
    expect(screen.queryByText(t.outcomes.incomplete.title)).not.toBeInTheDocument();
  });

  it("keeps the general red alert when the file matches but another check fails", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "failed",
      steps: [
        { id: "file", status: "ok", code: "file_pdf", facts: [] },
        { id: "proof", status: "ok", code: "proof_ok", facts: [] },
        { id: "coreHash", status: "ok", code: "core_match", facts: [] },
        { id: "anchorHash", status: "ok", code: "anchor_hash_match", facts: [] },
        { id: "network", status: "ok", code: "network_match", facts: [] },
        { id: "contract", status: "ok", code: "contract_known", facts: [] },
        { id: "anchored", status: "failed", code: "not_anchored", facts: [] },
      ],
    });

    await pickAndRun();

    expect(await screen.findByRole("alert", { name: t.outcomes.failed.title })).toHaveTextContent(
      t.outcomes.failed.message,
    );
  });

  it("shows a check that could not finish as incomplete, not as a rejected document", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "failed",
      steps: [
        { id: "file", status: "ok", code: "file_pdf", facts: [] },
        { id: "proof", status: "ok", code: "proof_ok", facts: [] },
        { id: "coreHash", status: "ok", code: "core_match", facts: [] },
        { id: "anchorHash", status: "ok", code: "anchor_hash_match", facts: [] },
        { id: "network", status: "failed", code: "rpc_error", facts: [] },
        skipped("contract"),
        skipped("anchored"),
      ],
    });

    await pickAndRun();

    const list = await screen.findByRole("list", { name: t.stepsLabel });
    const items = within(list).getAllByRole("listitem");
    expect(items[4]).toHaveTextContent(t.status.failed);
    expect(items[4]).toHaveTextContent(t.codes.rpc_error);
    expect(items[5]).toHaveTextContent(t.status.skipped);
    expect(screen.getByRole("status", { name: t.outcomes.incomplete.title })).toHaveTextContent(
      t.outcomes.incomplete.message,
    );
    expect(screen.queryByText(t.outcomes.failed.title)).not.toBeInTheDocument();
    expect(list.closest("details")).toHaveAttribute("open");

    // An unreachable network is "could not check", never "not recorded".
    const questions = screen.getByRole("list", { name: t.questionsLabel });
    expect(questions).toHaveTextContent(t.questions.publiclyRecorded.unknown);
    expect(questions).not.toHaveTextContent(t.questions.publiclyRecorded.no);
  });

  it("shows the legacy message for a dtr-1 record", async () => {
    runMock.mockResolvedValueOnce({
      outcome: "legacy",
      steps: [
        { id: "file", status: "ok", code: "file_pdf", facts: [] },
        { id: "proof", status: "skipped", code: "proof_legacy", facts: [] },
        skipped("coreHash"),
        skipped("anchorHash"),
        skipped("network"),
        skipped("contract"),
        skipped("anchored"),
      ],
    });

    await pickAndRun();

    expect(await screen.findByRole("status", { name: t.outcomes.legacy.title })).toHaveTextContent(
      t.outcomes.legacy.message,
    );
    expect(screen.getByText(t.codes.proof_legacy)).toBeInTheDocument();
    // Nothing was compared, so there are no answers to give.
    expect(screen.queryByRole("list", { name: t.questionsLabel })).not.toBeInTheDocument();
  });

  it("never shows a stale outcome for a file picked while a run was in flight", async () => {
    let resolveRun: (result: IndependentVerificationResult) => void = () => {};
    runMock.mockImplementationOnce(
      () =>
        new Promise<IndependentVerificationResult>((resolve) => {
          resolveRun = resolve;
        }),
    );

    await pickAndRun();

    const input = screen.getByLabelText(t.fileLabel);
    await waitFor(() => expect(runMock).toHaveBeenCalledTimes(1));
    expect(input).toBeDisabled();

    // The input is disabled, but the guard must hold even if a change slips through.
    fireEvent.change(input, {
      target: { files: [new File(["%PDF-1.7 other"], "other.pdf", { type: "application/pdf" })] },
    });
    await act(async () => {
      resolveRun({
        outcome: "verified",
        steps: [{ id: "file", status: "ok", code: "file_pdf", facts: [] }],
      });
    });

    expect(screen.queryByRole("list", { name: t.stepsLabel })).not.toBeInTheDocument();
    expect(screen.queryByText(t.outcomes.verified.title)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: t.submitLabel })).toBeEnabled();
    expect(input).toBeEnabled();
  });

  it("shows a generic error if the run rejects unexpectedly", async () => {
    runMock.mockRejectedValueOnce(new Error("boom"));

    await pickAndRun();

    expect(await screen.findByText(t.errorGeneric)).toBeInTheDocument();
  });
});
