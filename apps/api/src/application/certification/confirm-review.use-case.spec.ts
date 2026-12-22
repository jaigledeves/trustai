import { ConflictException, NotFoundException } from "@nestjs/common";
import { computeCanonicalHash, computeDtr2Hashes, computeDtr3Hashes } from "@trustai/dtr-core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import { TrustRecord, TrustRecordState } from "../../domain/trust-record.entity";
import type { DigitalAssetRepositoryPort } from "../../ports/digital-asset-repository.port";
import {
  RecordChangedError,
  type TrustRecordRepositoryPort,
} from "../../ports/trust-record-repository.port";
import { ConfirmReviewUseCase } from "./confirm-review.use-case";

function buildTrustRecord(overrides: Partial<TrustRecord> = {}): TrustRecord {
  const base = new TrustRecord(
    "trust-record-1",
    "dtr-2", // schemaVersion — drafts created before dtr-3 emission
    "asset-1",
    "sha-placeholder",
    null, // canonicalHash
    TrustRecordState.DRAFT,
    1,
    "A reviewed summary of the document.", // aiSummary
    "contrato", // aiClassification
    "es", // aiLanguage
    "stub", // aiProvider
    "stub-deterministic", // aiModel
    "1.0.0", // aiModelVersion
    "v1", // aiPromptVersion
    "v1", // aiTaxonomyVersion
    new Date("2026-07-05T18:30:00.000Z"), // aiAnalyzedAt
    null, // reviewedByUserId
    null, // anchorId
    new Date(),
    new Date(),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(base)), base, overrides);
}

function buildDigitalAsset(overrides: Partial<DigitalAsset> = {}): DigitalAsset {
  const base = new DigitalAsset(
    "asset-1",
    "a".repeat(64),
    "application/pdf",
    2048,
    "contract.pdf",
    "org-1/a".repeat(1),
    AssetStatus.READY,
    "org-1",
    "user-1",
    new Date(),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(base)), base, overrides);
}

function buildTrustRecordRepository(
  overrides: Partial<TrustRecordRepositoryPort> = {},
): TrustRecordRepositoryPort {
  return {
    findById: vi.fn(),
    findByIdForOrganization: vi.fn().mockResolvedValue(buildTrustRecord()),
    findByIdForOrganizationWithAsset: vi.fn(),
    findByIdWithAssetAndAnchor: vi.fn(),
    updateAiAnalysis: vi.fn(),
    updateReviewFields: vi.fn().mockResolvedValue(undefined),
    confirmToReady: vi.fn().mockResolvedValue(undefined),
    discard: vi.fn(),
    submitForAnchoring: vi.fn().mockResolvedValue(undefined),
    certify: vi.fn(),
    markAnchoringFailed: vi.fn(),
    retryAnchoring: vi.fn(),
    findAllForOrganization: vi.fn(),
    ...overrides,
  };
}

function buildDigitalAssetRepository(
  overrides: Partial<DigitalAssetRepositoryPort> = {},
): DigitalAssetRepositoryPort {
  return {
    findById: vi.fn().mockResolvedValue(buildDigitalAsset()),
    findBySha256: vi.fn(),
    createWithDraftRecord: vi.fn(),
    ...overrides,
  };
}

describe("ConfirmReviewUseCase", () => {
  let trustRecordRepository: TrustRecordRepositoryPort;
  let digitalAssetRepository: DigitalAssetRepositoryPort;
  let useCase: ConfirmReviewUseCase;

  beforeEach(() => {
    trustRecordRepository = buildTrustRecordRepository();
    digitalAssetRepository = buildDigitalAssetRepository();
    useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);
  });

  describe("reviewEdit", () => {
    it("persists an edit while in DRAFT and sets reviewedByUserId", async () => {
      await useCase.reviewEdit({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
        reviewedByUserId: "user-1",
        summary: "An edited summary.",
      });

      expect(trustRecordRepository.updateReviewFields).toHaveBeenCalledWith("trust-record-1", {
        reviewedByUserId: "user-1",
        aiSummary: "An edited summary.",
      });
    });

    it("only includes explicitly-provided fields in the update (partial patch)", async () => {
      await useCase.reviewEdit({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
        reviewedByUserId: "user-1",
        classification: "factura",
      });

      const call = (trustRecordRepository.updateReviewFields as ReturnType<typeof vi.fn>).mock
        .calls[0]?.[1];
      expect(call).toEqual({ reviewedByUserId: "user-1", aiClassification: "factura" });
      expect(call).not.toHaveProperty("aiSummary");
      expect(call).not.toHaveProperty("aiLanguage");
    });

    it("rejects edits once the record has left DRAFT (INV-21)", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi
          .fn()
          .mockResolvedValue(buildTrustRecord({ state: TrustRecordState.READY })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.reviewEdit({
          organizationId: "org-1",
          trustRecordId: "trust-record-1",
          reviewedByUserId: "user-1",
          summary: "Too late.",
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.updateReviewFields).not.toHaveBeenCalled();
    });

    it("returns 404 (not 403) for a missing or cross-org record", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi.fn().mockResolvedValue(null),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.reviewEdit({
          organizationId: "org-b",
          trustRecordId: "trust-record-1",
          reviewedByUserId: "user-2",
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe("confirm", () => {
    const PROVENANCE = {
      provider: "stub",
      model: "stub-deterministic",
      modelVersion: "1.0.0",
      promptVersion: "v1",
      taxonomyVersion: "v1",
      analyzedAt: "2026-07-05T18:30:00.000Z",
    } as const;
    const ANALYSIS = {
      summary: "A reviewed summary of the document.",
      classification: "contrato",
      language: "es",
    } as const;

    it("CRITICAL: a dtr-2 record stores the anchorHash computed by dtr-core (INV-22, ADR-015)", async () => {
      const result = await useCase.confirm({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
      });

      // Independently written dtr-2 record, hashed by dtr-core's own
      // computeDtr2Hashes — not copied from the use case's internals. The
      // anchored value for dtr-2 is anchorHash, not the hash of the whole
      // record.
      const reference = await computeDtr2Hashes({
        schemaVersion: "dtr-2",
        issuedAt: result.issuedAt,
        core: {
          asset: { sha256: "a".repeat(64), mimeType: "application/pdf", sizeBytes: 2048 },
        },
        enrichment: {
          asset: { filename: "contract.pdf" },
          analysis: ANALYSIS,
          provenance: PROVENANCE,
        },
      });

      expect(result.canonicalHash).toBe(reference.anchorHash);
      expect(trustRecordRepository.confirmToReady).toHaveBeenCalledWith("trust-record-1", {
        canonicalHash: reference.anchorHash,
        issuedAt: result.issuedAt,
        readAt: expect.any(Date),
      });
    });

    it("dtr-2 without filename hashes `enrichment.asset` as {} (single representation of no filename)", async () => {
      digitalAssetRepository = buildDigitalAssetRepository({
        findById: vi.fn().mockResolvedValue(buildDigitalAsset({ filename: null })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      const result = await useCase.confirm({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
      });

      const reference = await computeDtr2Hashes({
        schemaVersion: "dtr-2",
        issuedAt: result.issuedAt,
        core: {
          asset: { sha256: "a".repeat(64), mimeType: "application/pdf", sizeBytes: 2048 },
        },
        enrichment: { asset: {}, analysis: ANALYSIS, provenance: PROVENANCE },
      });

      expect(result.canonicalHash).toBe(reference.anchorHash);
    });

    it("a legacy dtr-1 record still in DRAFT keeps the dtr-1 canonical hash (ADR-001)", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi
          .fn()
          .mockResolvedValue(buildTrustRecord({ schemaVersion: "dtr-1" })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      const result = await useCase.confirm({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
      });

      const reference = await computeCanonicalHash({
        schemaVersion: "dtr-1",
        asset: {
          sha256: "a".repeat(64),
          mimeType: "application/pdf",
          sizeBytes: 2048,
          filename: "contract.pdf",
        },
        analysis: ANALYSIS,
        provenance: PROVENANCE,
        issuedAt: result.issuedAt,
      });

      expect(result.canonicalHash).toBe(reference);
    });

    it("dtr-1 omits filename entirely (not null) when the asset has none — must match dtr-core's .optional() semantics", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi
          .fn()
          .mockResolvedValue(buildTrustRecord({ schemaVersion: "dtr-1" })),
      });
      digitalAssetRepository = buildDigitalAssetRepository({
        findById: vi.fn().mockResolvedValue(buildDigitalAsset({ filename: null })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      const result = await useCase.confirm({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
      });

      const referenceWithoutFilename = await computeCanonicalHash({
        schemaVersion: "dtr-1",
        asset: { sha256: "a".repeat(64), mimeType: "application/pdf", sizeBytes: 2048 },
        analysis: ANALYSIS,
        provenance: PROVENANCE,
        issuedAt: result.issuedAt,
      });

      expect(result.canonicalHash).toBe(referenceWithoutFilename);
    });

    it("rejects an unsupported schemaVersion instead of hashing it", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi
          .fn()
          .mockResolvedValue(buildTrustRecord({ schemaVersion: "dtr-99" })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.confirm({ organizationId: "org-1", trustRecordId: "trust-record-1" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.confirmToReady).not.toHaveBeenCalled();
    });

    it("transitions the record to READY and persists canonicalHash + issuedAt", async () => {
      const result = await useCase.confirm({
        organizationId: "org-1",
        trustRecordId: "trust-record-1",
      });

      expect(trustRecordRepository.confirmToReady).toHaveBeenCalledWith("trust-record-1", {
        canonicalHash: result.canonicalHash,
        issuedAt: result.issuedAt,
        readAt: expect.any(Date),
      });
    });

    it("never recomputes an already-set canonicalHash (INV-24)", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi.fn().mockResolvedValue(
          buildTrustRecord({ state: TrustRecordState.READY, canonicalHash: "a".repeat(64) }),
        ),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.confirm({ organizationId: "org-1", trustRecordId: "trust-record-1" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.confirmToReady).not.toHaveBeenCalled();
    });

    it("rejects confirming from a non-DRAFT state (e.g. ANCHORING)", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi
          .fn()
          .mockResolvedValue(buildTrustRecord({ state: TrustRecordState.ANCHORING })),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.confirm({ organizationId: "org-1", trustRecordId: "trust-record-1" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.confirmToReady).not.toHaveBeenCalled();
    });

    it("rejects confirming when analysis/provenance is incomplete (analyze-document never ran)", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi.fn().mockResolvedValue(
          buildTrustRecord({ aiSummary: null, aiProvider: null }),
        ),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.confirm({ organizationId: "org-1", trustRecordId: "trust-record-1" }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.confirmToReady).not.toHaveBeenCalled();
    });

    it("returns 404 for a missing or cross-org record", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi.fn().mockResolvedValue(null),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);

      await expect(
        useCase.confirm({ organizationId: "org-b", trustRecordId: "trust-record-1" }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  it("rejects a confirmation when the record changed after it was read", async () => {
    trustRecordRepository = buildTrustRecordRepository({
      confirmToReady: vi.fn().mockRejectedValue(new RecordChangedError()),
      updateReviewFields: vi.fn().mockRejectedValue(new RecordChangedError()),
    });
    useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);
    const ids = { organizationId: "org-1", trustRecordId: "trust-record-1" };

    await expect(useCase.confirm(ids)).rejects.toBeInstanceOf(ConflictException);
    await expect(
      useCase.reviewEdit({ ...ids, reviewedByUserId: "user-1", summary: "Edited." }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe("dtr-3 records", () => {
    const confirm = () => useCase.confirm({ organizationId: "org-1", trustRecordId: "trust-record-1" });
    const storedFields = () =>
      (trustRecordRepository.confirmToReady as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as {
        canonicalHash: string;
        issuedAt: string;
        enrichmentSalt?: string;
      };
    const useRecord = (overrides: Partial<TrustRecord>) => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdForOrganization: vi.fn().mockResolvedValue(buildTrustRecord(overrides)),
      });
      useCase = new ConfirmReviewUseCase(trustRecordRepository, digitalAssetRepository);
    };
    const core = { asset: { sha256: "a".repeat(64), mimeType: "application/pdf", sizeBytes: 2048 } };
    const PRIVATE_DRAFT = {
      schemaVersion: "dtr-3",
      mode: "private",
      aiSummary: null,
      aiClassification: null,
      aiLanguage: null,
      aiProvider: null,
      aiModel: null,
      aiModelVersion: null,
      aiPromptVersion: null,
      aiTaxonomyVersion: null,
      aiAnalyzedAt: null,
    } as const;

    it("confirms a private record without any analysis, with a stored random salt", async () => {
      useRecord(PRIVATE_DRAFT);
      const result = await confirm();
      const { enrichmentSalt, issuedAt, canonicalHash } = storedFields();

      expect(enrichmentSalt).toMatch(/^[0-9a-f]{64}$/);
      expect(canonicalHash).toBe(result.canonicalHash);
      const expected = await computeDtr3Hashes({
        schemaVersion: "dtr-3",
        mode: "private",
        issuedAt,
        core,
        enrichment: { salt: enrichmentSalt! },
      });
      expect(canonicalHash).toBe(expected.anchorHash);

      useRecord(PRIVATE_DRAFT);
      await confirm();
      expect(storedFields().enrichmentSalt).not.toBe(enrichmentSalt);
    });

    it("salts a full record and still requires its analysis", async () => {
      useRecord({ schemaVersion: "dtr-3" });
      await confirm();
      expect(storedFields().enrichmentSalt).toMatch(/^[0-9a-f]{64}$/);

      useRecord({ schemaVersion: "dtr-3", aiSummary: null });
      await expect(confirm()).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.confirmToReady).not.toHaveBeenCalled();
    });

    it("does not salt a dtr-2 draft", async () => {
      await confirm();
      expect(storedFields()).not.toHaveProperty("enrichmentSalt");
    });

    it("rejects analysis edits on a private draft", async () => {
      useRecord(PRIVATE_DRAFT);
      await expect(
        useCase.reviewEdit({
          organizationId: "org-1",
          trustRecordId: "trust-record-1",
          reviewedByUserId: "user-1",
          summary: "Invented.",
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(trustRecordRepository.updateReviewFields).not.toHaveBeenCalled();
    });
  });
});
