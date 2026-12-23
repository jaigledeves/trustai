import type { Job, JobResult, WorkOptions } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ANALYZE_DOCUMENT_QUEUE,
  type AnalyzeDocumentHandler,
} from "../../application/certification/jobs/analyze-document.handler";
import type { AnchorDtrHandler } from "../../application/certification/jobs/anchor-dtr.handler";
import type { ConfirmAnchorHandler } from "../../application/certification/jobs/confirm-anchor.handler";
import { NoTextLayerError, TextExtractionLimitError } from "../../ports/text-extraction.port";
import { JobRegistrationService } from "./job-registration.service";
import type { PgBossService } from "./pgboss.service";

const payload = { trustRecordId: "tr-1", assetId: "asset-1", organizationId: "org-1" };
const job = { id: "job-1", data: payload } as unknown as Job;

describe("JobRegistrationService analyze-document worker", () => {
  const handle = vi.fn<AnalyzeDocumentHandler["handle"]>();
  let options: WorkOptions;
  let run: (jobs: Job[]) => Promise<JobResult[]>;

  beforeEach(async () => {
    handle.mockReset();
    const work = vi.fn();
    const boss = { createQueue: vi.fn(), work };
    await new JobRegistrationService(
      { getBoss: () => boss } as unknown as PgBossService,
      { handle } as unknown as AnalyzeDocumentHandler,
      {} as AnchorDtrHandler,
      {} as ConfirmAnchorHandler,
    ).onModuleInit();
    const call = work.mock.calls.find(([queue]) => queue === ANALYZE_DOCUMENT_QUEUE);
    options = call?.[1];
    run = call?.at(-1);
  });

  it("completes the job when the analysis succeeds", async () => {
    handle.mockResolvedValue();

    // pg-boss ignores the returned results, and completes every job, without this option.
    expect(options).toMatchObject({ perJobResults: true });
    expect(await run([job])).toEqual([{ id: "job-1", status: "completed" }]);
    expect(handle).toHaveBeenCalledWith(payload);
  });

  it.each([
    ["exceeds the extraction limits", new TextExtractionLimitError("memory")],
    ["has no text layer", new NoTextLayerError()],
  ])("ends the job without retries when the document %s", async (_case, error) => {
    handle.mockRejectedValue(error);

    expect(await run([job])).toEqual([{ id: "job-1", status: "deadletter", output: error }]);
  });

  it("leaves any other failure to the retry policy of the queue", async () => {
    handle.mockRejectedValue(new Error("provider timeout"));

    await expect(run([job])).rejects.toThrow("provider timeout");
  });
});
