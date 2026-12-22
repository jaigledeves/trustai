import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import { TrustRecordState } from "../../domain/trust-record.entity";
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

function buildRepository(
  existingMode: "full" | "private" | null = null,
  state: TrustRecordState = TrustRecordState.DRAFT,
) {
  return {
    findById: vi.fn(),
    findBySha256: vi
      .fn()
      .mockResolvedValue(
        existingMode && { asset: buildAsset(), trustRecordId: "existing", mode: existingMode, state },
      ),
    createWithDraftRecord: vi
      .fn()
      .mockResolvedValue({ asset: buildAsset(), trustRecordId: "new", mode: "private", state: TrustRecordState.DRAFT }),
  } satisfies DigitalAssetRepositoryPort;
}

describe("RegisterPrivateAssetUseCase", () => {
  const storage = { putObject: vi.fn(), getObject: vi.fn(), deleteObject: vi.fn() };
  beforeEach(() => {
    storage.deleteObject.mockReset().mockResolvedValue(undefined);
  });

  it("creates a private draft with no stored copy, no file name and no analysis job", async () => {
    const repository = buildRepository();

    await expect(new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS)).resolves.toEqual({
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

    await expect(new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS)).resolves.toEqual({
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

    await expect(new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS)).resolves.toMatchObject({
      trustRecordId: "existing",
      mode: "full",
      duplicate: true,
    });
  });

  it("does not hide other failures", async () => {
    const repository = buildRepository();
    repository.createWithDraftRecord.mockRejectedValue(new Error("database down"));

    await expect(new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS)).rejects.toThrow("database down");
  });

  it("starts a new record when the previous one was discarded, and removes its stored copy", async () => {
    const repository = buildRepository("full", TrustRecordState.DISCARDED);

    await expect(new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS)).resolves.toMatchObject({
      trustRecordId: "new",
      mode: "private",
      duplicate: false,
    });
    expect(storage.deleteObject.mock.calls).toEqual([[`org-1/${SHA256}`]]);
    // Only once the database no longer points to the copy.
    expect(storage.deleteObject.mock.invocationCallOrder[0]).toBeGreaterThan(
      repository.createWithDraftRecord.mock.invocationCallOrder[0]!,
    );
  });

  it("does not touch the storage for a file seen for the first time", async () => {
    await new RegisterPrivateAssetUseCase(buildRepository(), storage).execute(PARAMS);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });

  it("lets a retry remove a copy that a failed cleanup left behind", async () => {
    await new RegisterPrivateAssetUseCase(buildRepository("private"), storage).execute(PARAMS);
    expect(storage.deleteObject).toHaveBeenCalledWith(`org-1/${SHA256}`);
  });

  it("keeps the copy of an active full record", async () => {
    const repository = buildRepository("full");
    repository.findBySha256.mockResolvedValue({
      asset: { id: "asset-1", storageRef: `org-1/${SHA256}` },
      trustRecordId: "existing",
      mode: "full",
      state: TrustRecordState.DRAFT,
    });
    await new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });
});
