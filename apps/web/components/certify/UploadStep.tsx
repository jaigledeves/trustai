"use client";

import { UploadCloud } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type DragEvent } from "react";
import { certifyDictionary } from "../../dictionaries/es/certify";
import { ApiError, mapApiError } from "../../lib/api/errors";
import { PrivateFileError, useRegisterPrivateAsset } from "../../lib/api/hooks/useRegisterPrivateAsset";
import { useUploadAsset } from "../../lib/api/hooks/useUploadAsset";
import type { CertificationMode } from "../../lib/api/types";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { StatusPanel } from "../ui/status-panel";
import { PrivateModeLimits } from "./PrivateModeLimits";

// No client-side size check for an upload: the server is the authority (413) and the
// effective cap differs by deployment (Vercel proxy body limit vs the API's
// MAX_UPLOAD_BYTES), so any number here would be wrong somewhere.
const PDF_MIME_TYPE = "application/pdf";

const KB = 1024;
const MB = KB * 1024;

/**
 * Local copy, mirroring `DocumentContextHeader.tsx`'s `formatSizeBytes` —
 * not extracted into a shared util per design.md's "Out of Scope" note
 * (keeps this change's diff scoped to this component).
 */
function formatFileSize(bytes: number): string {
  if (bytes < KB) return `${bytes} B`;
  if (bytes < MB) return `${(bytes / KB).toFixed(1)} KB`;
  return `${(bytes / MB).toFixed(1)} MB`;
}

const MODES: readonly CertificationMode[] = ["full", "private"];

function describeError(error: unknown, mode: CertificationMode): string {
  const { upload, privateMode } = certifyDictionary;
  if (mode === "full") {
    return error instanceof ApiError ? mapApiError(error.status, "upload") : upload.errorGeneric;
  }
  if (error instanceof PrivateFileError) {
    return {
      too_large: privateMode.errorTooLarge,
      not_pdf: upload.errorNotPdf,
      unreadable: privateMode.errorFingerprint,
    }[error.reason];
  }
  return privateMode.errorGeneric;
}

/**
 * First step (spec: "PDF Upload", RF-012 duplicate handling): choose the mode
 * and the file. In private mode (ADR-017) the file is only read in the browser.
 */
export function UploadStep() {
  const router = useRouter();
  const uploadAsset = useUploadAsset();
  const registerPrivateAsset = useRegisterPrivateAsset();
  const [mode, setMode] = useState<CertificationMode>("full");
  const isPrivate = mode === "private";
  const isPending = uploadAsset.isPending || registerPrivateAsset.isPending;
  const [file, setFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  /** Shared by the file-picker (`onChange`) and drag-and-drop (`onDrop`) paths. */
  function validateAndSetFile(selected: File | null) {
    setValidationError(null);
    setSubmitError(null);
    setFile(null);

    if (!selected) {
      return;
    }
    if (selected.type !== PDF_MIME_TYPE) {
      setValidationError(certifyDictionary.upload.errorNotPdf);
      return;
    }
    setFile(selected);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    validateAndSetFile(event.target.files?.[0] ?? null);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    validateAndSetFile(event.dataTransfer.files[0] ?? null);
  }

  function handleDragOver(event: DragEvent<HTMLLabelElement>) {
    // preventDefault is required — browsers reject drops on elements that
    // don't cancel dragover.
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragEnter(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(true);
  }

  function handleDragLeave(event: DragEvent<HTMLLabelElement>) {
    // dragleave fires for every child boundary crossing too — only treat it
    // as a real "left the zone" when the cursor didn't move to a child.
    if (event.currentTarget.contains(event.relatedTarget as Node)) {
      return;
    }
    setIsDragging(false);
  }

  function handleModeChange(selected: CertificationMode) {
    setMode(selected);
    setSubmitError(null);
  }

  async function handleSubmit() {
    if (!file) {
      return;
    }
    setSubmitError(null);
    try {
      const result = await (isPrivate ? registerPrivateAsset : uploadAsset).mutateAsync(file);
      const notice = result.mode === mode ? "duplicate" : "duplicate-other-mode";
      router.push(
        result.duplicate
          ? `/dtrs/${result.trustRecordId}?notice=${notice}`
          : `/dtrs/${result.trustRecordId}`,
      );
    } catch (caught) {
      setSubmitError(describeError(caught, mode));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">{certifyDictionary.upload.title}</h1>

      <fieldset className="flex flex-col gap-2" disabled={isPending}>
        <legend className="mb-2 text-sm font-medium">{certifyDictionary.modes.legend}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          {MODES.map((option) => {
            const { label, description } = certifyDictionary.modes[option];
            return (
              <label
                key={option}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-xl border p-4 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
                  mode === option ? "border-primary bg-accent/40" : "border-border hover:border-primary/40",
                )}
              >
                <input
                  type="radio"
                  name="certification-mode"
                  value={option}
                  checked={mode === option}
                  onChange={() => handleModeChange(option)}
                  aria-label={label}
                  aria-describedby={`mode-${option}-description`}
                  className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
                />
                <span className="flex flex-col gap-1">
                  <span className="text-sm font-medium">{label}</span>
                  <span
                    id={`mode-${option}-description`}
                    className="text-xs text-muted-foreground text-pretty"
                  >
                    {description}
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {/* Dropzone recipe (design.md's canonical dropzone, matching
          UploadVerdictPanel). The `aria-label` on the hidden input keeps
          `getByLabelText(dropLabel)` unambiguous regardless of the visible
          hint text inside the label. */}
      <label
        htmlFor="upload-file"
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragEnter={handleDragEnter}
        onDragLeave={handleDragLeave}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
          isDragging
            ? "border-primary bg-accent/40"
            : "border-border bg-muted/40 hover:border-primary/40 hover:bg-accent/40",
        )}
      >
        <span
          aria-hidden="true"
          className="flex size-11 items-center justify-center rounded-xl bg-accent text-primary"
        >
          <UploadCloud className="size-6" />
        </span>
        <span className="text-sm font-medium">{certifyDictionary.upload.dropLabel}</span>
        <span className="text-xs text-muted-foreground">{certifyDictionary.upload.dropHint}</span>
      </label>
      <input
        id="upload-file"
        type="file"
        accept="application/pdf"
        aria-label={certifyDictionary.upload.dropLabel}
        className="sr-only"
        onChange={handleFileChange}
      />

      {file ? (
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{file.name}</span>
          <br />
          {certifyDictionary.upload.fileSizeLabel.replace("{size}", formatFileSize(file.size))}
        </p>
      ) : null}

      {validationError ? <StatusPanel variant="error">{validationError}</StatusPanel> : null}
      {submitError ? <StatusPanel variant="error">{submitError}</StatusPanel> : null}

      {isPrivate ? (
        <PrivateModeLimits id="upload-notice" />
      ) : (
        <p id="upload-notice" className="text-sm text-muted-foreground text-pretty">
          {certifyDictionary.upload.aiNotice}
        </p>
      )}

      <Button
        type="button"
        size="lg"
        aria-describedby="upload-notice"
        onClick={handleSubmit}
        disabled={!file || isPending}
      >
        {isPrivate ? certifyDictionary.privateMode.submit : certifyDictionary.upload.submit}
      </Button>
    </div>
  );
}
