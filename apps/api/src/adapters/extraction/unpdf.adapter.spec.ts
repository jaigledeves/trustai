import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { NoTextLayerError, TextExtractionLimitError } from "../../ports/text-extraction.port";
import { UnpdfTextExtractionAdapter } from "./unpdf.adapter";

/**
 * Hand-crafted minimal PDFs, one page per content stream, with byte-accurate
 * xref offsets (verified against unpdf's bundled PDF.js build) — no external
 * fixture files or extra dependencies needed just to get a parseable PDF.
 */
function buildMinimalPdf(...contentStreams: (string | Buffer)[]): Buffer {
  const FONT_ID = 3;
  const pageId = (index: number) => 4 + index * 2;
  const kids = contentStreams.map((_, index) => `${pageId(index)} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${contentStreams.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ...contentStreams.flatMap((stream, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents ${pageId(index) + 1} 0 R /Resources << /Font << /F1 ${FONT_ID} 0 R >> >> >>`,
      typeof stream === "string"
        ? `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
        : `<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n${stream.toString("latin1")}\nendstream`,
    ]),
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = pdf.length;
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  return Buffer.from(pdf, "latin1");
}

const textPage = (text: string) => `BT /F1 24 Tf 50 100 Td (${text}) Tj ET`;

describe("UnpdfTextExtractionAdapter (TextExtractionPort)", () => {
  it("extracts text from a PDF with a text layer", async () => {
    const adapter = new UnpdfTextExtractionAdapter();
    const pdfBytes = buildMinimalPdf("BT /F1 24 Tf 50 100 Td (Hello World) Tj ET");

    const text = await adapter.extractText(pdfBytes);

    expect(text).toContain("Hello World");
  });

  it("throws NoTextLayerError for a PDF with an empty content stream (no text layer)", async () => {
    const adapter = new UnpdfTextExtractionAdapter();
    const pdfBytes = buildMinimalPdf("");

    await expect(adapter.extractText(pdfBytes)).rejects.toBeInstanceOf(NoTextLayerError);
  });

  it("throws NoTextLayerError for a PDF whose content stream draws only whitespace", async () => {
    const adapter = new UnpdfTextExtractionAdapter();
    const pdfBytes = buildMinimalPdf("BT /F1 24 Tf 50 100 Td (   ) Tj ET");

    await expect(adapter.extractText(pdfBytes)).rejects.toBeInstanceOf(NoTextLayerError);
  });

  it("joins the pages with collapsed whitespace", async () => {
    const pdfBytes = buildMinimalPdf(textPage("One   two"), textPage("Three"));

    expect(await new UnpdfTextExtractionAdapter().extractText(pdfBytes)).toBe("One two Three");
  });

  it("does not modify the bytes it receives", async () => {
    const pdfBytes = buildMinimalPdf(textPage("Hello"));
    const before = Buffer.from(pdfBytes);

    await new UnpdfTextExtractionAdapter().extractText(pdfBytes);

    expect(pdfBytes.equals(before)).toBe(true);
  });

  it("rejects bytes that are not a readable PDF", async () => {
    const extraction = new UnpdfTextExtractionAdapter().extractText(Buffer.from("%PDF-1.4 broken"));

    await expect(extraction).rejects.toThrow(/PDF/);
  });
});

describe("UnpdfTextExtractionAdapter limits", () => {
  it("reads only the first pages of a long document", async () => {
    const adapter = new UnpdfTextExtractionAdapter({ maxPages: 2 });
    const pdfBytes = buildMinimalPdf(textPage("One"), textPage("Two"), textPage("Three"));

    expect(await adapter.extractText(pdfBytes)).toBe("One Two");
  });

  it("cuts the text at the character limit", async () => {
    const adapter = new UnpdfTextExtractionAdapter({ maxCharacters: 5 });

    expect(await adapter.extractText(buildMinimalPdf(textPage("Hello World")))).toBe("Hello");
  });

  it("does not count the whitespace it removes towards the character limit", async () => {
    const adapter = new UnpdfTextExtractionAdapter({ maxCharacters: 10 });
    const blankPages = Array.from({ length: 20 }, () => "");

    const text = await adapter.extractText(buildMinimalPdf(...blankPages, textPage("Hello")));

    expect(text.trim()).toBe("Hello");
  });

  it("stops a document that takes too long", async () => {
    const adapter = new UnpdfTextExtractionAdapter({ timeoutMs: 1 });

    await expect(adapter.extractText(buildMinimalPdf(textPage("Hello")))).rejects.toBeInstanceOf(
      TextExtractionLimitError,
    );
  });

  it("stops a document that needs too much memory", { timeout: 20_000 }, async () => {
    const adapter = new UnpdfTextExtractionAdapter({ maxHeapMb: 32 });
    // One operand that the parser must hold in memory whole.
    const pdfBytes = buildMinimalPdf(`[${"<</A 1>>".repeat(400_000)}] TJ`);

    await expect(adapter.extractText(pdfBytes)).rejects.toBeInstanceOf(TextExtractionLimitError);
  });

  it("stops a small file that inflates to a huge one", { timeout: 20_000 }, async () => {
    const adapter = new UnpdfTextExtractionAdapter({ maxProcessGrowthMb: 128 });
    const inflatesTo150Mb = deflateSync(Buffer.alloc(150 * 1024 * 1024, " "), { level: 1 });

    await expect(adapter.extractText(buildMinimalPdf(inflatesTo150Mb))).rejects.toBeInstanceOf(
      TextExtractionLimitError,
    );
  });
});
