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
      .fn<DigitalAssetRepositoryPort["createWithDraftRecord"]>()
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
    expect(repository.createWithDraftRecord).toHaveBeenCalledWith(
      { ...PARAMS, filename: null, storageRef: null, mode: "private" },
      expect.any(Function),
    );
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

  const created = {
    asset: buildAsset(),
    trustRecordId: "new",
    mode: "private",
    state: TrustRecordState.DRAFT,
  } as const;
  /** Runs the callback as the real repository does, inside its transaction. */
  const createOver = (previousStorageRef: string | null) => {
    const repository = buildRepository("full", TrustRecordState.DISCARDED);
    repository.createWithDraftRecord.mockImplementation(async (_params, onCreated) => {
      await onCreated?.({ $queryRawUnsafe: vi.fn() }, { assetId: "asset-1", trustRecordId: "new", previousStorageRef });
      return created;
    });
    return new RegisterPrivateAssetUseCase(repository, storage).execute(PARAMS);
  };

  it("starts a new record over a discarded one and removes its copy inside the transaction", async () => {
    await expect(createOver("org-1/old-copy")).resolves.toMatchObject({
      trustRecordId: "new",
      mode: "private",
      duplicate: false,
    });
    expect(storage.deleteObject.mock.calls).toEqual([["org-1/old-copy"]]);
  });

  it("creates no record when the copy cannot be removed", async () => {
    storage.deleteObject.mockRejectedValue(new Error("storage down"));
    await expect(createOver("org-1/old-copy")).rejects.toThrow("storage down");
  });

  it("does not touch the storage when there is no copy to replace", async () => {
    await createOver(null);
    await new RegisterPrivateAssetUseCase(buildRepository("full"), storage).execute(PARAMS);
    expect(storage.deleteObject).not.toHaveBeenCalled();
  });
});
