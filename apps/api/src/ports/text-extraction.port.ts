export const TEXT_EXTRACTION_PORT = Symbol("TextExtractionPort");

/**
 * RF-023 (out of scope): no OCR. When a PDF has zero extractable text, the
 * adapter throws this instead of returning an empty string, so the caller
 * (AnalyzeDocumentHandler) can surface an explicit, visible failure reason
 * instead of silently passing empty text to the AI provider.
 */
export class NoTextLayerError extends Error {
  constructor() {
    super("PDF has no extractable text layer (scanned PDFs are not supported in MVP — no OCR)");
    this.name = "NoTextLayerError";
  }
}

/**
 * The document needed more time or memory than one analysis may use. The web
 * recognizes the message (`localizeFailureReason`), so keep both in step.
 */
export class TextExtractionLimitError extends Error {
  constructor(limit: "time" | "memory") {
    super(`PDF is too complex to extract its text (${limit} limit exceeded)`);
    this.name = "TextExtractionLimitError";
  }
}

export interface TextExtractionPort {
  /**
   * Returns the text of the document, or only its beginning when it is long.
   *
   * @throws {NoTextLayerError} when the PDF has no extractable text.
   * @throws {TextExtractionLimitError} when it needs too much time or memory.
   */
  extractText(pdfBytes: Buffer): Promise<string>;
}
