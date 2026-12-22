import { ValidationPipe } from "@nestjs/common";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_MAX_UPLOAD_BYTES } from "../../uploads/upload-limits";
import { RegisterPrivateAssetDto } from "./register-private-asset.dto";

const VALID = { sha256: "a".repeat(64), mimeType: "application/pdf", sizeBytes: 2048 };
const parse = (value: unknown) =>
  new ValidationPipe({ whitelist: true, transform: true }).transform(value, {
    type: "body",
    metatype: RegisterPrivateAssetDto,
  });

describe("RegisterPrivateAssetDto", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("keeps only the hash, the type and the size", async () => {
    await expect(parse({ ...VALID, filename: "secret.pdf" })).resolves.toEqual(VALID);
    await expect(parse({ ...VALID, sizeBytes: DEFAULT_MAX_UPLOAD_BYTES })).resolves.toBeDefined();
  });

  it.each([
    ["an uppercase hash", { sha256: "A".repeat(64) }],
    ["a short hash", { sha256: "abc" }],
    ["another type", { mimeType: "text/plain" }],
    ["an empty file", { sizeBytes: 0 }],
    ["a fractional size", { sizeBytes: 1.5 }],
    ["a size over the limit", { sizeBytes: DEFAULT_MAX_UPLOAD_BYTES + 1 }],
  ])("rejects %s", async (_label, override) => {
    await expect(parse({ ...VALID, ...override })).rejects.toThrow();
  });

  it("follows MAX_UPLOAD_BYTES", async () => {
    vi.stubEnv("MAX_UPLOAD_BYTES", "1000");
    await expect(parse(VALID)).rejects.toThrow();
  });
});
