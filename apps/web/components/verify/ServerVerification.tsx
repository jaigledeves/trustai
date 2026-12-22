import { getVerifyHash } from "../../lib/api/public-verify-client";
import { UploadVerdictPanel } from "./UploadVerdictPanel";

/**
 * Verification by uploading the file, only for full records: whoever certified
 * privately did not want Ancrux to receive it (ADR-017), and the API refuses
 * it too. `HashOnlyCard` makes the same request in the same render, so Next
 * sends it once; that card also reports any error, so this renders nothing.
 */
export async function ServerVerification({ id }: { id: string }) {
  const record = await getVerifyHash(id).catch(() => null);
  if (!record || record.mode === "private") {
    return null;
  }

  return (
    <div className="mt-8">
      <UploadVerdictPanel id={id} />
    </div>
  );
}
