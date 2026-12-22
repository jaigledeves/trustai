import { describe, expect, it, vi } from "vitest";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import {
  DuplicateAssetError,
  type DigitalAssetRepositoryPort,
} from "../../ports/digital-asset-repository.port";
import { RegisterPrivateAssetUseCase } from "./register-private-asset.use-case";

const SHA256 = "a".repeat(64);
const PARAMS = {
  organizationId: "org-1",
  createdByUserId: "user-1",
  sha256: SHA256,
  mimeType: "application/pdf",
  sizeBytes: 2048,
};

function buildAsset(): DigitalAsset {
  return new DigitalAsset(
    "asset-1",
    SHA256,
    "application/pdf",
    2048,
    null,
    null,
    AssetStatus.READY,
    "org-1",
    "user-1",
    new Date(),
  );
}

function buildRepository(existingMode: "full" | "private" | null = null) {
  return {
    findById: vi.fn(),
    findBySha256: vi
      .fn()
      .mockResolvedValue(
        existingMode && { asset: buildAsset(), trustRecordId: "existing", mode: existingMode },
      ),
    createWithDraftRecord: vi
      .fn()
      .mockResolvedValue({ asset: buildAsset(), trustRecordId: "new", mode: "private" }),
  } satisfies DigitalAssetRepositoryPort;
}

describe("RegisterPrivateAssetUseCase", () => {
  it("creates a private draft with no stored copy, no file name and no analysis job", async () => {
    const repository = buildRepository();

    await expect(new RegisterPrivateAssetUseCase(repository).execute(PARAMS)).resolves.toEqual({
      assetId: "asset-1",
      trustRecordId: "new",
      mode: "private",
      duplicate: false,
    });
    // A single argument: no callback means nothing is enqueued.
    expect(repository.createWithDraftRecord.mock.calls).toEqual([
      [{ ...PARAMS, filename: null, storageRef: null, mode: "private" }],
    ]);
  });

  it.each(["full", "private"] as const)("returns the existing %s record of the organization", async (mode) => {
    const repository = buildRepository(mode);

    await expect(new RegisterPrivateAssetUseCase(repository).execute(PARAMS)).resolves.toEqual({
      assetId: "asset-1",
      trustRecordId: "existing",
      mode,
      duplicate: true,
    });
    expect(repository.findBySha256).toHaveBeenCalledWith("org-1", SHA256);
    expect(repository.createWithDraftRecord).not.toHaveBeenCalled();
  });

  it("returns the record that won a concurrent request", async () => {
    const repository = buildRepository("full");
    repository.findBySha256.mockResolvedValueOnce(null);
    repository.createWithDraftRecord.mockRejectedValue(new DuplicateAssetError());

    await expect(new RegisterPrivateAssetUseCase(repository).execute(PARAMS)).resolves.toMatchObject({
      trustRecordId: "existing",
      mode: "full",
      duplicate: true,
    });
  });

  it("does not hide other failures", async () => {
    const repository = buildRepository();
    repository.createWithDraftRecord.mockRejectedValue(new Error("database down"));

    await expect(new RegisterPrivateAssetUseCase(repository).execute(PARAMS)).rejects.toThrow("database down");
  });
});
