import { useMutation } from "@tanstack/react-query";
import { MAX_FILE_BYTES, detectMimeType, sha256Hex } from "@trustai/dtr-core";
import { clientFetch } from "../client-fetch";
import type { UploadAssetResponse } from "../types";

const PDF_MIME_TYPE = "application/pdf";

/** The file was rejected in the browser, so nothing was sent. */
export class PrivateFileError extends Error {
  constructor(readonly reason: "too_large" | "not_pdf" | "unreadable") {
    super(`The file cannot be certified privately: ${reason}`);
    this.name = "PrivateFileError";
  }
}

/**
 * The server never sees the file, so these are the only checks it gets. They
 * match the independent verification: a file that fails them here could be
 * certified but never verified.
 */
async function describeFile(file: File) {
  if (file.size > MAX_FILE_BYTES) {
    throw new PrivateFileError("too_large");
  }
  let bytes: Uint8Array;
  let sha256: string;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
    sha256 = await sha256Hex(bytes);
  } catch {
    throw new PrivateFileError("unreadable");
  }
  if (detectMimeType(bytes) !== PDF_MIME_TYPE) {
    throw new PrivateFileError("not_pdf");
  }
  return { sha256, mimeType: PDF_MIME_TYPE, sizeBytes: bytes.byteLength };
}

/** Private certification (ADR-017): hashes the file here and sends only its hash, size and type. */
export function useRegisterPrivateAsset() {
  return useMutation({
    mutationFn: async (file: File) =>
      clientFetch<UploadAssetResponse>("/assets/private", {
        method: "POST",
        body: await describeFile(file),
      }),
  });
}
