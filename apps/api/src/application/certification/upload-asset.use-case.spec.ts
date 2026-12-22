import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYZE_DOCUMENT_QUEUE } from "./jobs/analyze-document.handler";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import {
  DuplicateAssetError,
  type AssetWithDraftRecord,
  type DigitalAssetRepositoryPort,
} from "../../ports/digital-asset-repository.port";
import { TrustRecordState } from "../../domain/trust-record.entity";
import type { EncryptionPort } from "../../ports/encryption.port";
import type { QueuePort, TransactionHandle } from "../../ports/queue.port";
import type { StoragePort } from "../../ports/storage.port";
import { UploadAssetUseCase } from "./upload-asset.use-case";

/** A fake `TransactionHandle` — never actually queried in these unit tests. */
const FAKE_TX: TransactionHandle = { $queryRawUnsafe: vi.fn() };

function buildRepository(overrides: Partial<DigitalAssetRepositoryPort> = {}): DigitalAssetRepositoryPort {
  return {
    findById: vi.fn().mockResolvedValue(null),
    findBySha256: vi.fn().mockResolvedValue(null),
    // Simulates the real PrismaDigitalAssetRepository: invokes the caller's
    // callback INSIDE its (fake) transaction, right after "creating" both
    // rows — this is what lets the use-case-level test exercise real
    // enqueue-inside-transaction wiring against a fake queue port.
    createWithDraftRecord: vi.fn().mockImplementation(async (_params, onCreatedWithinTransaction) => {
      const result: AssetWithDraftRecord = {
        asset: new DigitalAsset(
          "asset-1",
          "sha-placeholder",
          "application/pdf",
          1024,
          "contract.pdf",
          "org-1/sha-placeholder",
          AssetStatus.READY,
          "org-1",
          "user-1",
          new Date(),
        ),
        trustRecordId: "trust-record-1",
        mode: "full",
        state: TrustRecordState.DRAFT,
      };
      if (onCreatedWithinTransaction) {
        await onCreatedWithinTransaction(FAKE_TX, {
          assetId: result.asset.id,
          trustRecordId: result.trustRecordId,
          previousStorageRef,
        });
      }
      return result;
    }),
    ...overrides,
  };
}

function buildQueue(overrides: Partial<QueuePort> = {}): QueuePort {
  return {
    send: vi.fn().mockResolvedValue("job-1"),
    sendAfter: vi.fn().mockResolvedValue("job-1"),
    findLatestJobByTrustRecordId: vi.fn().mockResolvedValue(null),
    ...overrides,
  };
}

function buildStorage(overrides: Partial<StoragePort> = {}): StoragePort {
  return {
    putObject: vi.fn().mockResolvedValue(undefined),
    getObject: vi.fn(),
    deleteObject: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

function buildEncryption(overrides: Partial<EncryptionPort> = {}): EncryptionPort {
  return {
    encrypt: vi.fn().mockImplementation(async (plaintext: Buffer) =>
      Buffer.concat([Buffer.from("fake-iv-tag-"), plaintext]),
    ),
    decrypt: vi.fn(),
    ...overrides,
  };
}

const PDF_BYTES = Buffer.from("%PDF-1.4 fake pdf content for hashing tests");
const REFERENCE_SHA256 = createHash("sha256").update(PDF_BYTES).digest("hex");

const UPLOAD = {
  organizationId: "org-1",
  createdByUserId: "user-1",
  buffer: PDF_BYTES,
  mimeType: "application/pdf",
  filename: "contract.pdf",
};
/** What the fake repository reports as the copy of the discarded record. */
let previousStorageRef: string | null = null;

describe("UploadAssetUseCase", () => {
  let repository: DigitalAssetRepositoryPort;
  let storage: StoragePort;
  let encryption: EncryptionPort;
  let queue: QueuePort;
  let useCase: UploadAssetUseCase;

  beforeEach(() => {
    previousStorageRef = null;
    repository = buildRepository();
    storage = buildStorage();
    encryption = buildEncryption();
    queue = buildQueue();
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);
  });

  it("computes the SHA-256 of the raw bytes exactly once and passes it through unchanged (INV-10)", async () => {
    await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(repository.findBySha256).toHaveBeenCalledWith("org-1", REFERENCE_SHA256);
    const createArgs = (repository.createWithDraftRecord as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0];
    expect(createArgs.sha256).toBe(REFERENCE_SHA256);
  });

  it("encrypts the plaintext before calling StoragePort.putObject (INV-12: storage only ever sees ciphertext)", async () => {
    await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(encryption.encrypt).toHaveBeenCalledWith(PDF_BYTES);
    const putArgs = (storage.putObject as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    expect(putArgs.body.equals(PDF_BYTES)).toBe(false);
    expect(putArgs.body.includes(PDF_BYTES)).toBe(true); // fake encrypt prefixes a marker
  });

  it("creates the asset with the storage key returned to the repository as storageRef", async () => {
    await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    const putArgs = (storage.putObject as ReturnType<typeof vi.fn>).mock.calls[0]?.[0];
    const createArgs = (repository.createWithDraftRecord as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0];
    expect(createArgs.storageRef).toBe(putArgs.key);
    expect(createArgs.organizationId).toBe("org-1");
    expect(createArgs.createdByUserId).toBe("user-1");
    expect(createArgs.mimeType).toBe("application/pdf");
    expect(createArgs.filename).toBe("contract.pdf");
    expect(createArgs.sizeBytes).toBe(PDF_BYTES.byteLength);
  });

  it("returns the new asset/trustRecord ids with duplicate:false for a fresh upload", async () => {
    const result = await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(result).toEqual({ assetId: "asset-1", trustRecordId: "trust-record-1", mode: "full", duplicate: false });
  });

  it("same-org dedup: returns the existing DTR reference and does not store or create anything new (RF-012)", async () => {
    repository = buildRepository({
      findBySha256: vi.fn().mockResolvedValue({
        asset: new DigitalAsset(
          "existing-asset",
          REFERENCE_SHA256,
          "application/pdf",
          PDF_BYTES.byteLength,
          "contract.pdf",
          "org-1/existing",
          AssetStatus.READY,
          "org-1",
          "user-1",
          new Date(),
        ),
        trustRecordId: "existing-trust-record",
        mode: "private",
      }),
    });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    const result = await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(result).toEqual({
      assetId: "existing-asset",
      trustRecordId: "existing-trust-record",
      mode: "private",
      duplicate: true,
    });
    expect(encryption.encrypt).not.toHaveBeenCalled();
    expect(storage.putObject).not.toHaveBeenCalled();
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(repository.createWithDraftRecord).not.toHaveBeenCalled();
    // A duplicate upload must not re-trigger analysis for the existing DTR.
    expect(queue.send).not.toHaveBeenCalled();
  });

  it.each(["private", "full"] as const)(
    "returns the %s record that won a concurrent request and removes only its own copy",
    async (mode) => {
      const winner = {
        asset: new DigitalAsset(
          "winner-asset",
          REFERENCE_SHA256,
          "application/pdf",
          PDF_BYTES.byteLength,
          null,
          mode === "private" ? null : `org-1/${REFERENCE_SHA256}`,
          AssetStatus.READY,
          "org-1",
          "user-1",
          new Date(),
        ),
        trustRecordId: "winner",
        mode,
      };
      repository = buildRepository({
        findBySha256: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(winner),
        createWithDraftRecord: vi.fn().mockRejectedValue(new DuplicateAssetError()),
      });
      useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

      await expect(
        useCase.execute({
          organizationId: "org-1",
          createdByUserId: "user-1",
          buffer: PDF_BYTES,
          mimeType: "application/pdf",
          filename: "contract.pdf",
        }),
      ).resolves.toEqual({ assetId: "winner-asset", trustRecordId: "winner", mode, duplicate: true });
      const { key } = vi.mocked(storage.putObject).mock.calls[0]![0];
      expect(key).not.toBe(winner.asset.storageRef);
      expect(vi.mocked(storage.deleteObject).mock.calls).toEqual([[key]]);
    },
  );

  it("still returns the winner when its own copy cannot be removed", async () => {
    const winner = { asset: { id: "winner-asset", storageRef: null }, trustRecordId: "winner", mode: "private" };
    repository = buildRepository({
      findBySha256: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(winner),
      createWithDraftRecord: vi.fn().mockRejectedValue(new DuplicateAssetError()),
    });
    storage = buildStorage({ deleteObject: vi.fn().mockRejectedValue(new Error("storage down")) });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    await expect(useCase.execute(UPLOAD)).resolves.toMatchObject({ trustRecordId: "winner", duplicate: true });
  });

  it.each([
    ["removes its copy when the record could not be created", false],
    ["keeps its copy when the record was created although the database reported an error", true],
  ])("%s", async (_name, committed) => {
    let key = "";
    storage = buildStorage({
      putObject: vi.fn().mockImplementation(async (params: { key: string }) => {
        key = params.key;
      }),
    });
    repository = buildRepository({
      findBySha256: vi
        .fn()
        .mockResolvedValueOnce(null)
        .mockImplementation(async () => (committed ? { asset: { id: "asset-1", storageRef: key } } : null)),
      createWithDraftRecord: vi.fn().mockRejectedValue(new Error("database down")),
    });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    await expect(useCase.execute(UPLOAD)).rejects.toThrow("database down");
    expect(vi.mocked(storage.deleteObject).mock.calls).toEqual(committed ? [] : [[key]]);
  });

  it("stores each upload under its own key, before the database transaction starts", async () => {
    await useCase.execute(UPLOAD);
    await useCase.execute(UPLOAD);

    const [first, second] = vi.mocked(storage.putObject).mock.calls.map(([params]) => params.key);
    expect(first).not.toBe(second);
    expect(vi.mocked(storage.putObject).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(repository.createWithDraftRecord).mock.invocationCallOrder[0]!,
    );
  });

  it("removes the copy of the discarded record it replaces", async () => {
    previousStorageRef = "org-1/old-copy";
    await useCase.execute(UPLOAD);
    expect(vi.mocked(storage.deleteObject).mock.calls).toEqual([["org-1/old-copy"]]);
  });

  it("creates no record when the copy cannot be stored", async () => {
    storage = buildStorage({ putObject: vi.fn().mockRejectedValue(new Error("storage down")) });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    await expect(
      useCase.execute({
        organizationId: "org-1",
        createdByUserId: "user-1",
        buffer: PDF_BYTES,
        mimeType: "application/pdf",
        filename: "contract.pdf",
      }),
    ).rejects.toThrow("storage down");
    expect(repository.createWithDraftRecord).not.toHaveBeenCalled();
    expect(queue.send).not.toHaveBeenCalled();
  });

  it("starts a new record when the previous one was discarded", async () => {
    repository = buildRepository({
      findBySha256: vi.fn().mockResolvedValue({
        asset: { id: "asset-1", storageRef: null },
        trustRecordId: "discarded-record",
        mode: "private",
        state: TrustRecordState.DISCARDED,
      }),
    });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    const result = await useCase.execute({
      organizationId: "org-1",
      createdByUserId: "user-1",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(result).toMatchObject({ trustRecordId: "trust-record-1", mode: "full", duplicate: false });
    expect(storage.putObject).toHaveBeenCalledTimes(1);
    expect(storage.deleteObject).not.toHaveBeenCalled();
    expect(queue.send).toHaveBeenCalledTimes(1);
  });

  it("cross-org same-hash independence: dedup lookup is scoped per organizationId (RF-012)", async () => {
    const findBySha256 = vi.fn().mockResolvedValue(null);
    repository = buildRepository({ findBySha256 });
    useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

    await useCase.execute({
      organizationId: "org-b",
      createdByUserId: "user-2",
      buffer: PDF_BYTES,
      mimeType: "application/pdf",
      filename: "contract.pdf",
    });

    expect(findBySha256).toHaveBeenCalledWith("org-b", REFERENCE_SHA256);
    expect(repository.createWithDraftRecord).toHaveBeenCalledTimes(1);
    const createArgs = (repository.createWithDraftRecord as ReturnType<typeof vi.fn>).mock
      .calls[0]?.[0];
    expect(createArgs.organizationId).toBe("org-b");
  });

  describe("analyze-document enqueue (producer side of the AI analysis pipeline)", () => {
    it("enqueues an analyze-document job atomically (inside the same tx) on a successful upload", async () => {
      const result = await useCase.execute({
        organizationId: "org-1",
        createdByUserId: "user-1",
        buffer: PDF_BYTES,
        mimeType: "application/pdf",
        filename: "contract.pdf",
      });

      expect(queue.send).toHaveBeenCalledTimes(1);
      expect(queue.send).toHaveBeenCalledWith(
        ANALYZE_DOCUMENT_QUEUE,
        {
          trustRecordId: result.trustRecordId,
          assetId: result.assetId,
          organizationId: "org-1",
        },
        FAKE_TX,
      );
    });

    it("does NOT enqueue when the transaction rolls back (createWithDraftRecord rejects)", async () => {
      repository = buildRepository({
        createWithDraftRecord: vi.fn().mockRejectedValue(new Error("simulated rollback")),
      });
      useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

      await expect(
        useCase.execute({
          organizationId: "org-1",
          createdByUserId: "user-1",
          buffer: PDF_BYTES,
          mimeType: "application/pdf",
          filename: "contract.pdf",
        }),
      ).rejects.toThrow("simulated rollback");

      expect(queue.send).not.toHaveBeenCalled();
    });

    it("propagates the error (and never resolves the upload) if the enqueue itself fails inside the transaction", async () => {
      queue = buildQueue({ send: vi.fn().mockRejectedValue(new Error("queue unavailable")) });
      useCase = new UploadAssetUseCase(repository, storage, encryption, queue);

      await expect(
        useCase.execute({
          organizationId: "org-1",
          createdByUserId: "user-1",
          buffer: PDF_BYTES,
          mimeType: "application/pdf",
          filename: "contract.pdf",
        }),
      ).rejects.toThrow("queue unavailable");
    });
  });
});
