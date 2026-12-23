import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import {
  NoTextLayerError,
  TextExtractionLimitError,
  type TextExtractionPort,
} from "../../ports/text-extraction.port";

export interface TextExtractionLimits {
  /** Pages read; the rest of a longer document is ignored. */
  maxPages: number;
  /** Characters returned, which bounds what the AI provider receives and bills. */
  maxCharacters: number;
  timeoutMs: number;
  /** JavaScript heap of the extraction thread. Binary buffers live outside it. */
  maxHeapMb: number;
  /**
   * How much the whole process may grow during one extraction. It covers those
   * buffers: a compressed PDF of 600 KB can need more than 1 GB once inflated.
   * Approximate: it is sampled, and it includes whatever else the API does.
   * pg-boss runs one analysis at a time, so two never share this budget.
   */
  maxProcessGrowthMb: number;
}

export const DEFAULT_TEXT_EXTRACTION_LIMITS: TextExtractionLimits = {
  maxPages: 100,
  maxCharacters: 200_000,
  timeoutMs: 30_000,
  maxHeapMb: 256,
  maxProcessGrowthMb: 384,
};

const MEMORY_CHECK_INTERVAL_MS = 50;
const BYTES_PER_MB = 1024 * 1024;

/**
 * Runs in the extraction thread. It is source text, not a module, so the same
 * code starts from `dist`, ts-node-dev and vitest. It reads page by page and
 * stops at the first limit, instead of loading every page at once like
 * unpdf's own `extractText`; the text is joined in the same way.
 */
const EXTRACTION_THREAD = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  const { bytes, unpdfUrl, maxPages, maxCharacters } = workerData;
  const { getDocumentProxy } = await import(unpdfUrl);
  const pdf = await getDocumentProxy(bytes);
  let text = "";
  const append = (part) => {
    text += part;
    // Only the returned text counts, so collapse before deciding to stop.
    if (text.length >= maxCharacters) text = text.replace(/\\s+/g, " ");
  };
  for (let n = 1; n <= Math.min(pdf.numPages, maxPages) && text.length < maxCharacters; n++) {
    if (n > 1) append("\\n");
    const reader = (await pdf.getPage(n)).streamTextContent().getReader();
    while (text.length < maxCharacters) {
      const { done, value } = await reader.read();
      if (done) break;
      append(
        value.items
          .filter((item) => item.str != null)
          .map((item) => item.str + (item.hasEOL ? "\\n" : ""))
          .join(""),
      );
    }
  }
  // The cut can split a surrogate pair, which is not valid text to send.
  parentPort.postMessage(text.replace(/\\s+/g, " ").slice(0, maxCharacters).toWellFormed());
})();
`;

/**
 * `unpdf` — serverless PDF.js build, text-layer extraction only (RF-023:
 * no OCR in MVP). design.md "Module / Folder Layout".
 *
 * The PDF is untrusted and parsing it is synchronous work, so it runs in its
 * own thread: a hostile file can be stopped, and the API, which shares this
 * process, keeps answering meanwhile.
 */
export class UnpdfTextExtractionAdapter implements TextExtractionPort {
  private readonly limits: TextExtractionLimits;

  constructor(limits: Partial<TextExtractionLimits> = {}) {
    this.limits = { ...DEFAULT_TEXT_EXTRACTION_LIMITS, ...limits };
  }

  async extractText(pdfBytes: Buffer): Promise<string> {
    const text = await this.runExtractionThread(new Uint8Array(pdfBytes));

    if (text.trim().length === 0) {
      throw new NoTextLayerError();
    }

    return text;
  }

  private async runExtractionThread(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
    const { maxPages, maxCharacters, timeoutMs, maxHeapMb, maxProcessGrowthMb } = this.limits;
    const maxProcessBytes = process.memoryUsage.rss() + maxProcessGrowthMb * BYTES_PER_MB;
    const unpdfUrl = pathToFileURL(require.resolve("unpdf")).href;
    const thread = new Worker(EXTRACTION_THREAD, {
      eval: true,
      // The parser has no use for the secrets in the environment.
      env: {},
      workerData: { bytes, unpdfUrl, maxPages, maxCharacters },
      transferList: [bytes.buffer],
      resourceLimits: { maxOldGenerationSizeMb: maxHeapMb },
    });

    let timer: NodeJS.Timeout | undefined;
    let memoryCheck: NodeJS.Timeout | undefined;
    try {
      return await new Promise<string>((resolve, reject) => {
        timer = setTimeout(() => reject(new TextExtractionLimitError("time")), timeoutMs);
        memoryCheck = setInterval(() => {
          if (process.memoryUsage.rss() > maxProcessBytes) {
            reject(new TextExtractionLimitError("memory"));
          }
        }, MEMORY_CHECK_INTERVAL_MS);
        thread.once("message", resolve);
        thread.once("error", (error: NodeJS.ErrnoException) =>
          reject(
            error.code === "ERR_WORKER_OUT_OF_MEMORY"
              ? new TextExtractionLimitError("memory")
              : error,
          ),
        );
        thread.once("exit", () => reject(new Error("PDF text extraction ended without a result")));
      });
    } finally {
      clearTimeout(timer);
      clearInterval(memoryCheck);
      await thread.terminate();
    }
  }
}
