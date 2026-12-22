import { createHash } from "node:crypto";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { certifyDictionary } from "../../dictionaries/es/certify";
import { server } from "../../test/msw/server";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

const { UploadStep } = await import("./UploadStep");

function renderWithQueryClient(ui: ReactNode) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
}

function pdfFile(name = "doc.pdf") {
  return new File(["%PDF-1.4 fake bytes"], name, { type: "application/pdf" });
}

function docxFile(name = "doc.docx") {
  return new File(["not a pdf"], name, {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
}

/** The dropzone is the `<label>` wrapping the visible drop-label span. */
function getDropzone() {
  const label = screen.getByText("Elige un archivo PDF para certificar").closest("label");
  if (!label) {
    throw new Error("Dropzone <label> not found");
  }
  return label;
}

// jsdom does not implement the `DataTransfer` constructor (verified: jsdom
// 25, per apps/web/package.json) — `handleDrop` only reads
// `event.dataTransfer.files[0]`, so a plain object with a `files` array
// satisfies the component under test without needing the real DOM type.
function dataTransferWith(file: File) {
  return { files: [file] };
}

describe("UploadStep (spec: PDF Upload)", () => {
  it("discloses before uploading that the document text is sent to OpenAI", () => {
    renderWithQueryClient(<UploadStep />);

    expect(certifyDictionary.upload.aiNotice).toContain("OpenAI");
    expect(screen.getByText(certifyDictionary.upload.aiNotice)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: certifyDictionary.upload.submit }),
    ).toHaveAccessibleDescription(certifyDictionary.upload.aiNotice);
  });

  it("rejects a non-PDF file client-side before any network call", async () => {
    // applyAccept: false — the input's `accept="application/pdf"` is an OS
    // file-picker hint only; a user can still get a non-PDF file through
    // (e.g. drag-and-drop), so the JS-level validation must catch it too.
    // Bypassing user-event's accept-attribute simulation here proves THAT
    // validation runs, not just the browser's picker filter.
    const user = userEvent.setup({ applyAccept: false });
    let requestMade = false;
    server.use(
      http.post("http://localhost:3000/api/backend/assets", () => {
        requestMade = true;
        return HttpResponse.json({ assetId: "a1", trustRecordId: "tr1", duplicate: false });
      }),
    );

    renderWithQueryClient(<UploadStep />);
    const input = screen.getByLabelText("Elige un archivo PDF para certificar");
    const docxFile = new File(["not a pdf"], "doc.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
    await user.upload(input, docxFile);

    expect(screen.getByText("Solo se aceptan archivos PDF.")).toBeInTheDocument();
    expect(requestMade).toBe(false);
  });

  it("uploads a valid PDF and navigates to the new trust record on success", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("http://localhost:3000/api/backend/assets", () =>
        HttpResponse.json(
          { assetId: "a1", trustRecordId: "tr-new", duplicate: false },
          { status: 201 },
        ),
      ),
    );

    renderWithQueryClient(<UploadStep />);
    const input = screen.getByLabelText("Elige un archivo PDF para certificar");
    await user.upload(input, pdfFile());
    await user.click(screen.getByRole("button", { name: "Subir documento" }));

    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dtrs/tr-new"));
  });

  it("navigates to the EXISTING trust record with a duplicate notice when duplicate:true (RF-012)", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("http://localhost:3000/api/backend/assets", () =>
        HttpResponse.json(
          { assetId: "a1", trustRecordId: "tr-existing", mode: "full", duplicate: true },
          { status: 201 },
        ),
      ),
    );

    renderWithQueryClient(<UploadStep />);
    const input = screen.getByLabelText("Elige un archivo PDF para certificar");
    await user.upload(input, pdfFile());
    await user.click(screen.getByRole("button", { name: "Subir documento" }));

    await vi.waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith("/dtrs/tr-existing?notice=duplicate"),
    );
  });

  it("shows the file-too-large message when the upload is rejected with 413", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("http://localhost:3000/api/backend/assets", () =>
        HttpResponse.json({ status: 413, message: "File too large" }, { status: 413 }),
      ),
    );

    renderWithQueryClient(<UploadStep />);
    await user.upload(screen.getByLabelText("Elige un archivo PDF para certificar"), pdfFile());
    await user.click(screen.getByRole("button", { name: "Subir documento" }));

    expect(await screen.findByText(certifyDictionary.upload.errorTooLarge)).toBeInTheDocument();
  });

  it("shows the generic upload error for any other failure", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("http://localhost:3000/api/backend/assets", () =>
        HttpResponse.json({ status: 500, message: "boom" }, { status: 500 }),
      ),
    );

    renderWithQueryClient(<UploadStep />);
    await user.upload(screen.getByLabelText("Elige un archivo PDF para certificar"), pdfFile());
    await user.click(screen.getByRole("button", { name: "Subir documento" }));

    expect(await screen.findByText(certifyDictionary.upload.errorGeneric)).toBeInTheDocument();
  });

  it("accepts a PDF via drag-and-drop and shows the filename", () => {
    renderWithQueryClient(<UploadStep />);
    const dropzone = getDropzone();

    fireEvent.drop(dropzone, { dataTransfer: dataTransferWith(pdfFile("dropped.pdf")) });

    expect(screen.getByText("dropped.pdf")).toBeInTheDocument();
  });

  it("rejects a non-PDF file via drag-and-drop with the validation error", () => {
    renderWithQueryClient(<UploadStep />);
    const dropzone = getDropzone();

    fireEvent.drop(dropzone, { dataTransfer: dataTransferWith(docxFile()) });

    expect(screen.getByText("Solo se aceptan archivos PDF.")).toBeInTheDocument();
    expect(screen.queryByText("doc.docx")).not.toBeInTheDocument();
  });

  it("shows the file size alongside the filename after selection", async () => {
    const user = userEvent.setup();
    renderWithQueryClient(<UploadStep />);
    const input = screen.getByLabelText("Elige un archivo PDF para certificar");

    await user.upload(input, pdfFile());

    expect(screen.getByText(/Tamaño: /)).toBeInTheDocument();
  });

  it("applies drag-over visual class when dragging over the dropzone", () => {
    renderWithQueryClient(<UploadStep />);
    const dropzone = getDropzone();

    fireEvent.dragOver(dropzone);

    expect(dropzone.classList.contains("border-primary")).toBe(true);
  });

  it("removes drag-over visual when drag leaves the dropzone boundary", () => {
    renderWithQueryClient(<UploadStep />);
    const dropzone = getDropzone();

    fireEvent.dragEnter(dropzone);
    expect(dropzone.classList.contains("border-primary")).toBe(true);

    fireEvent.dragLeave(dropzone, { relatedTarget: document.body });

    expect(dropzone.classList.contains("border-primary")).toBe(false);
  });
});

describe("UploadStep in private mode (ADR-017)", () => {
  const PRIVATE_URL = "http://localhost:3000/api/backend/assets/private";

  /** Records every request, so a test can prove that the file never leaves the browser. */
  function captureRequests(response: { trustRecordId: string; mode: string; duplicate: boolean }) {
    const requests: { path: string; body: string }[] = [];
    const answer = async ({ request }: { request: Request }) => {
      requests.push({ path: new URL(request.url).pathname, body: await request.text() });
      return HttpResponse.json({ assetId: "a1", ...response }, { status: 201 });
    };
    server.use(http.post(PRIVATE_URL, answer), http.post("http://localhost:3000/api/backend/assets", answer));
    return requests;
  }

  /** jsdom's `File` has no `arrayBuffer()` (same gap as in ClientHashRecompute.test.tsx). */
  function readableFile(content: string, name = "doc.pdf") {
    const file = new File([content], name, { type: "application/pdf" });
    return Object.defineProperty(file, "arrayBuffer", {
      value: async () => new TextEncoder().encode(content).buffer,
    });
  }

  async function submitPrivately(file: File) {
    const user = userEvent.setup({ applyAccept: false });
    renderWithQueryClient(<UploadStep />);
    await user.click(screen.getByRole("radio", { name: certifyDictionary.modes.private.label }));
    await user.upload(screen.getByLabelText(certifyDictionary.upload.dropLabel), file);
    await user.click(screen.getByRole("button", { name: certifyDictionary.privateMode.submit }));
  }

  it("certifies in full mode unless the user chooses otherwise", () => {
    renderWithQueryClient(<UploadStep />);
    expect(screen.getByRole("radio", { name: certifyDictionary.modes.full.label })).toBeChecked();
  });

  it("replaces the OpenAI notice with what Ancrux cannot do", async () => {
    renderWithQueryClient(<UploadStep />);
    await userEvent.setup().click(screen.getByRole("radio", { name: certifyDictionary.modes.private.label }));

    expect(screen.queryByText(certifyDictionary.upload.aiNotice)).not.toBeInTheDocument();
    for (const text of certifyDictionary.privateMode.limits) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });

  it("sends only the hash, the size and the type", async () => {
    const requests = captureRequests({ trustRecordId: "tr-private", mode: "private", duplicate: false });
    const file = readableFile("%PDF-1.4 fake bytes", "salarios-2026.pdf");
    await submitPrivately(file);

    await vi.waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dtrs/tr-private"));
    expect(requests).toHaveLength(1);
    expect(requests[0]!.path).toBe("/api/backend/assets/private");
    expect(JSON.parse(requests[0]!.body)).toEqual({
      sha256: createHash("sha256").update("%PDF-1.4 fake bytes").digest("hex"),
      mimeType: "application/pdf",
      sizeBytes: file.size,
    });
  });

  it("says so when the existing record has the other mode", async () => {
    captureRequests({ trustRecordId: "tr-full", mode: "full", duplicate: true });
    await submitPrivately(readableFile("%PDF-1.4 fake bytes"));
    await vi.waitFor(() =>
      expect(pushMock).toHaveBeenCalledWith("/dtrs/tr-full?notice=duplicate-other-mode"),
    );
  });

  it.each([
    [
      "is not a PDF inside, since no one could verify it later",
      () => readableFile("plain text"),
      certifyDictionary.upload.errorNotPdf,
    ],
    [
      "is larger than the verification allows",
      () => new File([new Uint8Array(10 * 1024 * 1024 + 1)], "big.pdf", { type: "application/pdf" }),
      certifyDictionary.privateMode.errorTooLarge,
    ],
    [
      "cannot be read",
      () =>
        Object.defineProperty(pdfFile(), "arrayBuffer", {
          value: () => Promise.reject(new Error("unreadable")),
        }),
      certifyDictionary.privateMode.errorFingerprint,
    ],
  ])("registers nothing when the file %s", async (_name, buildFile, message) => {
    const requests = captureRequests({ trustRecordId: "x", mode: "private", duplicate: false });
    await submitPrivately(buildFile());

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it("does not talk about uploading when the API rejects the request", async () => {
    server.use(http.post(PRIVATE_URL, () => HttpResponse.json({ status: 500, message: "x" }, { status: 500 })));
    await submitPrivately(readableFile("%PDF-1.4 fake bytes"));
    expect(await screen.findByText(certifyDictionary.privateMode.errorGeneric)).toBeInTheDocument();
  });
});
