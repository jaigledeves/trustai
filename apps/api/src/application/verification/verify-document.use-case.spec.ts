import { Logger } from "@nestjs/common";
import { computeCanonicalHash, computeDtr2Hashes, computeDtr3Hashes, sha256Hex } from "@trustai/dtr-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Anchor, AnchorStatus } from "../../domain/anchor.entity";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import { TrustRecord, TrustRecordState } from "../../domain/trust-record.entity";
import type { AnchorPort } from "../../ports/anchor.port";
import type {
  TrustRecordRepositoryPort,
  TrustRecordWithAssetAndAnchor,
} from "../../ports/trust-record-repository.port";
import type { VerificationAttemptRepositoryPort } from "../../ports/verification-attempt-repository.port";
import { EIDAS_DISCLAIMER } from "./eidas-disclaimer";
import { VerifyDocumentUseCase } from "./verify-document.use-case";

const ISSUED_AT = "2026-07-05T18:30:00.000Z";
const MATCHING_BYTES = new TextEncoder().encode("hello world - trustai fixture");
const MISMATCHED_BYTES = new TextEncoder().encode("hello world - trustai fixture - tampered");

let MATCHING_SHA256: string;

const DTR2_ANALYSIS = {
  summary: "A reviewed summary of the document.",
  classification: "contrato",
  language: "es",
} as const;
const DTR2_PROVENANCE = {
  provider: "stub",
  model: "stub-deterministic",
  modelVersion: "1.0.0",
  promptVersion: "v1",
  taxonomyVersion: "v1",
  analyzedAt: "2026-07-05T18:30:00.000Z",
} as const;

/** Hashes dtr-core computes for the default fixtures, i.e. the values confirm would store (INV-22). */
let DTR1_HASH: string;
let DTR2_ANCHOR_HASH: string;
let DTR2_ANCHOR_HASH_WITHOUT_FILENAME: string;

beforeAll(async () => {
  MATCHING_SHA256 = await sha256Hex(MATCHING_BYTES);
  DTR1_HASH = await computeCanonicalHash({
    schemaVersion: "dtr-1",
    asset: {
      sha256: MATCHING_SHA256,
      mimeType: "application/pdf",
      sizeBytes: MATCHING_BYTES.length,
      filename: "contract.pdf",
    },
    analysis: DTR2_ANALYSIS,
    provenance: DTR2_PROVENANCE,
    issuedAt: ISSUED_AT,
  });
  const core = {
    asset: { sha256: MATCHING_SHA256, mimeType: "application/pdf", sizeBytes: MATCHING_BYTES.length },
  };
  DTR2_ANCHOR_HASH = (
    await computeDtr2Hashes({
      schemaVersion: "dtr-2",
      issuedAt: ISSUED_AT,
      core,
      enrichment: { asset: { filename: "contract.pdf" }, analysis: DTR2_ANALYSIS, provenance: DTR2_PROVENANCE },
    })
  ).anchorHash;
  DTR2_ANCHOR_HASH_WITHOUT_FILENAME = (
    await computeDtr2Hashes({
      schemaVersion: "dtr-2",
      issuedAt: ISSUED_AT,
      core,
      enrichment: { asset: {}, analysis: DTR2_ANALYSIS, provenance: DTR2_PROVENANCE },
    })
  ).anchorHash;
});

function buildTrustRecord(overrides: Partial<TrustRecord> = {}): TrustRecord {
  const base = new TrustRecord(
    "trust-record-1",
    "dtr-1", // legacy default; dtr-2 cases override schemaVersion explicitly
    "asset-1",
    "sha-placeholder",
    "a".repeat(64), // canonicalHash — set at confirm time
    TrustRecordState.CERTIFIED,
    1,
    "A reviewed summary of the document.",
    "contrato",
    "es",
    "stub",
    "stub-deterministic",
    "1.0.0",
    "v1",
    "v1",
    new Date("2026-07-05T18:30:00.000Z"),
    "user-1",
    "anchor-1",
    new Date(),
    new Date(),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(base)), base, overrides);
}

function buildDigitalAsset(overrides: Partial<DigitalAsset> = {}): DigitalAsset {
  const base = new DigitalAsset(
    "asset-1",
    MATCHING_SHA256,
    "application/pdf",
    MATCHING_BYTES.length,
    "contract.pdf",
    "org-1/asset-1",
    AssetStatus.READY,
    "org-1",
    "user-1",
    new Date(),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(base)), base, overrides);
}

function buildAnchor(overrides: Partial<Anchor> = {}): Anchor {
  const base = new Anchor(
    "anchor-1",
    "base",
    "base-sepolia",
    "0xtxhash",
    null,
    new Date("2026-07-06T00:00:00.000Z"),
    AnchorStatus.CONFIRMED,
    new Date(),
    new Date(),
  );
  return Object.assign(Object.create(Object.getPrototypeOf(base)), base, overrides);
}

function buildFound(
  overrides: Partial<TrustRecordWithAssetAndAnchor> = {},
): TrustRecordWithAssetAndAnchor {
  return {
    trustRecord: buildTrustRecord(),
    issuedAt: ISSUED_AT,
    asset: buildDigitalAsset(),
    anchor: buildAnchor(),
    ...overrides,
  };
}

function buildTrustRecordRepository(
  overrides: Partial<TrustRecordRepositoryPort> = {},
): TrustRecordRepositoryPort {
  return {
    findById: vi.fn(),
    findByIdForOrganization: vi.fn(),
    findByIdForOrganizationWithAsset: vi.fn(),
    findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(buildFound()),
    updateAiAnalysis: vi.fn(),
    updateReviewFields: vi.fn(),
    confirmToReady: vi.fn(),
    discard: vi.fn(),
    submitForAnchoring: vi.fn(),
    certify: vi.fn(),
    markAnchoringFailed: vi.fn(),
    retryAnchoring: vi.fn(),
    findAllForOrganization: vi.fn(),
    ...overrides,
  };
}

function buildAnchorPort(overrides: Partial<AnchorPort> = {}): AnchorPort {
  return {
    submitAnchor: vi.fn(),
    getConfirmationStatus: vi.fn(),
    isAnchored: vi
      .fn()
      .mockResolvedValue({ anchored: true, blockTimestamp: new Date("2026-07-06T00:00:00.000Z") }),
    ...overrides,
  };
}

function buildVerificationAttemptRepository(
  overrides: Partial<VerificationAttemptRepositoryPort> = {},
): VerificationAttemptRepositoryPort {
  return {
    record: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe("VerifyDocumentUseCase", () => {
  let trustRecordRepository: TrustRecordRepositoryPort;
  let anchorPort: AnchorPort;
  let verificationAttemptRepository: VerificationAttemptRepositoryPort;
  let useCase: VerifyDocumentUseCase;

  beforeEach(() => {
    trustRecordRepository = buildTrustRecordRepository();
    anchorPort = buildAnchorPort();
    verificationAttemptRepository = buildVerificationAttemptRepository();
    useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);
  });

  describe("verifyByHash", () => {
    it("unknown id -> INVALID_RECORD, resolved=false, no attempt logged, no analysis", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(null),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByHash({ trustRecordId: "unknown-id", channel: "URL" });

      expect(result.resolved).toBe(false);
      expect(result.verdict).toBe("INVALID_RECORD");
      expect(result.analysis).toBeNull();
      expect(verificationAttemptRepository.record).not.toHaveBeenCalled();
    });

    it.each([TrustRecordState.DRAFT, TrustRecordState.DISCARDED, TrustRecordState.FAILED])(
      "%s -> INVALID_RECORD, attempt logged, no analysis",
      async (state) => {
        trustRecordRepository = buildTrustRecordRepository({
          findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(buildFound({ trustRecord: buildTrustRecord({ state }) })),
        });
        useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

        const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "QR" });

        expect(result.resolved).toBe(true);
        expect(result.verdict).toBe("INVALID_RECORD");
        expect(result.analysis).toBeNull();
        expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
          trustRecordId: "trust-record-1",
          type: "HASH_ONLY",
          verdict: "INVALID_RECORD",
          channel: "QR",
        });
      },
    );

    it.each([TrustRecordState.READY, TrustRecordState.ANCHORING])(
      "%s -> PENDING_ANCHOR, no analysis leaked (INV-41), no chain data confirmed",
      async (state) => {
        trustRecordRepository = buildTrustRecordRepository({
          findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(buildFound({ trustRecord: buildTrustRecord({ state }) })),
        });
        useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

        const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "URL" });

        expect(result.verdict).toBe("PENDING_ANCHOR");
        expect(result.analysis).toBeNull();
        expect(result.chainAnchor?.anchored).toBe(false);
        expect(anchorPort.isAnchored).not.toHaveBeenCalled();
        expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
          trustRecordId: "trust-record-1",
          type: "HASH_ONLY",
          verdict: "PENDING_ANCHOR",
          channel: "URL",
        });
      },
    );

    it("CERTIFIED -> VALID with anchor data, no analysis leaked (INV-41)", async () => {
      const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "QR" });

      expect(result.verdict).toBe("VALID");
      expect(result.analysis).toBeNull();
      expect(result.chainAnchor).toEqual({
        anchored: true,
        txHash: "0xtxhash",
        blockTimestamp: new Date("2026-07-06T00:00:00.000Z"),
        chainReadUnavailable: false,
      });
      expect(anchorPort.isAnchored).toHaveBeenCalledWith("a".repeat(64));
      expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
        trustRecordId: "trust-record-1",
        type: "HASH_ONLY",
        verdict: "VALID",
        channel: "QR",
      });
    });

    it("CERTIFIED + RPC read failure -> falls back to DB Anchor.status, chainReadUnavailable=true, never throws", async () => {
      anchorPort = buildAnchorPort({ isAnchored: vi.fn().mockRejectedValue(new Error("RPC down")) });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "URL" });

      expect(result.verdict).toBe("VALID");
      expect(result.chainAnchor).toEqual({
        anchored: true, // DB Anchor.status is CONFIRMED
        txHash: "0xtxhash",
        blockTimestamp: new Date("2026-07-06T00:00:00.000Z"),
        chainReadUnavailable: true,
      });
    });

    it("CERTIFIED + chain read ok but hash not anchored -> INVALID_RECORD, attempt logged, warning without data", async () => {
      const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      anchorPort = buildAnchorPort({
        isAnchored: vi.fn().mockResolvedValue({ anchored: false, blockTimestamp: null }),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      try {
        const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "QR" });

        expect(result.resolved).toBe(true);
        expect(result.verdict).toBe("INVALID_RECORD");
        expect(result.analysis).toBeNull();
        expect(result.chainAnchor).toBeNull();
        expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
          trustRecordId: "trust-record-1",
          type: "HASH_ONLY",
          verdict: "INVALID_RECORD",
          channel: "QR",
        });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const message = String(warnSpy.mock.calls[0]?.[0]);
        expect(message).toContain("trust-record-1");
        expect(message).not.toContain("a".repeat(64));
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("includes the eIDAS disclaimer and a plain-language explanation on every verdict", async () => {
      const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "URL" });

      expect(result.disclaimer).toBe(EIDAS_DISCLAIMER);
      expect(result.explanation).toEqual(expect.any(String));
      expect(result.explanation.length).toBeGreaterThan(0);
    });
  });

  describe("verifyByUpload", () => {
    function useFound(found: TrustRecordWithAssetAndAnchor): void {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(found),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);
    }

    beforeEach(() => {
      // Default upload fixture: a dtr-1 record whose stored canonicalHash is
      // the one dtr-core computes for its columns, as confirm stores it.
      useFound(buildFound({ trustRecord: buildTrustRecord({ canonicalHash: DTR1_HASH }) }));
    });

    describe("integrity of the certified record (INV-22, ADR-015)", () => {
      let warnSpy: ReturnType<typeof vi.spyOn>;

      beforeEach(() => {
        warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      });

      afterEach(() => {
        warnSpy.mockRestore();
      });

      async function expectInvalidRecord(): Promise<void> {
        const result = await useCase.verifyByUpload({
          trustRecordId: "trust-record-1",
          fileBytes: MATCHING_BYTES,
          channel: "URL",
        });

        expect(result.resolved).toBe(true);
        expect(result.verdict).toBe("INVALID_RECORD");
        expect(result.analysis).toBeNull();
        expect(result.chainAnchor).toBeNull();
        expect(anchorPort.isAnchored).not.toHaveBeenCalled();
        expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
          trustRecordId: "trust-record-1",
          type: "FULL",
          verdict: "INVALID_RECORD",
          channel: "URL",
        });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(String(warnSpy.mock.calls[0]?.[0])).toContain("trust-record-1");
        expect(String(warnSpy.mock.calls[0]?.[0])).not.toContain("tampered");
      }

      it("CERTIFIED dtr-2 whose analysis changed after certification -> INVALID_RECORD, chain not read", async () => {
        useFound(
          buildFound({
            trustRecord: buildTrustRecord({
              schemaVersion: "dtr-2",
              canonicalHash: DTR2_ANCHOR_HASH,
              aiSummary: "A tampered summary.",
            }),
          }),
        );

        await expectInvalidRecord();
      });

      it("CERTIFIED legacy dtr-1 whose analysis changed after certification -> INVALID_RECORD, chain not read", async () => {
        useFound(
          buildFound({
            trustRecord: buildTrustRecord({ canonicalHash: DTR1_HASH, aiSummary: "A tampered summary." }),
          }),
        );

        await expectInvalidRecord();
      });

      it.each([TrustRecordState.READY, TrustRecordState.ANCHORING])(
        "%s whose stored hash differs from the recomputed one -> INVALID_RECORD, not PENDING_ANCHOR",
        async (state) => {
          useFound(buildFound({ trustRecord: buildTrustRecord({ state, canonicalHash: "b".repeat(64) }) }));

          await expectInvalidRecord();
        },
      );

      it("CERTIFIED with no stored canonicalHash -> INVALID_RECORD, chain not read", async () => {
        useFound(buildFound({ trustRecord: buildTrustRecord({ canonicalHash: null }) }));

        await expectInvalidRecord();
      });
    });

    it("unknown id -> INVALID_RECORD, resolved=false, no attempt logged, no analysis", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(null),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByUpload({
        trustRecordId: "unknown-id",
        fileBytes: MATCHING_BYTES,
        channel: "URL",
      });

      expect(result.resolved).toBe(false);
      expect(result.verdict).toBe("INVALID_RECORD");
      expect(result.analysis).toBeNull();
      expect(verificationAttemptRepository.record).not.toHaveBeenCalled();
    });

    it("non-certifiable state (DRAFT) -> INVALID_RECORD, no analysis, attempt logged FULL", async () => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi
          .fn()
          .mockResolvedValue(buildFound({ trustRecord: buildTrustRecord({ state: TrustRecordState.DRAFT }) })),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MATCHING_BYTES,
        channel: "HASH",
      });

      expect(result.verdict).toBe("INVALID_RECORD");
      expect(result.analysis).toBeNull();
      expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
        trustRecordId: "trust-record-1",
        type: "FULL",
        verdict: "INVALID_RECORD",
        channel: "HASH",
      });
    });

    it("matching hash + CERTIFIED + confirmed anchor -> VALID with analysis", async () => {
      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MATCHING_BYTES,
        channel: "QR",
      });

      expect(result.verdict).toBe("VALID");
      expect(result.analysis).toEqual({
        summary: "A reviewed summary of the document.",
        classification: "contrato",
        language: "es",
      });
      expect(result.chainAnchor?.anchored).toBe(true);
      expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
        trustRecordId: "trust-record-1",
        type: "FULL",
        verdict: "VALID",
        channel: "QR",
      });
    });

    it("one-byte diff -> ASSET_MISMATCH, analysis withheld", async () => {
      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MISMATCHED_BYTES,
        channel: "URL",
      });

      expect(result.verdict).toBe("ASSET_MISMATCH");
      expect(result.analysis).toBeNull();
      expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
        trustRecordId: "trust-record-1",
        type: "FULL",
        verdict: "ASSET_MISMATCH",
        channel: "URL",
      });
    });

    it.each([TrustRecordState.READY, TrustRecordState.ANCHORING])(
      "matching hash + %s (not yet anchored) -> PENDING_ANCHOR with analysis, no chain data confirmed",
      async (state) => {
        trustRecordRepository = buildTrustRecordRepository({
          findByIdWithAssetAndAnchor: vi
            .fn()
            .mockResolvedValue(buildFound({ trustRecord: buildTrustRecord({ state, canonicalHash: DTR1_HASH }) })),
        });
        useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

        const result = await useCase.verifyByUpload({
          trustRecordId: "trust-record-1",
          fileBytes: MATCHING_BYTES,
          channel: "URL",
        });

        expect(result.verdict).toBe("PENDING_ANCHOR");
        expect(result.analysis).toEqual({
          summary: "A reviewed summary of the document.",
          classification: "contrato",
          language: "es",
        });
        expect(result.chainAnchor?.anchored).toBe(false);
        expect(anchorPort.isAnchored).not.toHaveBeenCalled();
      },
    );

    it("CERTIFIED + matching hash + RPC read failure -> falls back to DB Anchor.status, never throws", async () => {
      anchorPort = buildAnchorPort({ isAnchored: vi.fn().mockRejectedValue(new Error("RPC down")) });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MATCHING_BYTES,
        channel: "URL",
      });

      expect(result.verdict).toBe("VALID");
      expect(result.chainAnchor).toEqual({
        anchored: true,
        txHash: "0xtxhash",
        blockTimestamp: new Date("2026-07-06T00:00:00.000Z"),
        chainReadUnavailable: true,
      });
    });

    it("CERTIFIED + matching hash + chain read ok but hash not anchored -> INVALID_RECORD, analysis withheld", async () => {
      const warnSpy = vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined);
      anchorPort = buildAnchorPort({
        isAnchored: vi.fn().mockResolvedValue({ anchored: false, blockTimestamp: null }),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      try {
        const result = await useCase.verifyByUpload({
          trustRecordId: "trust-record-1",
          fileBytes: MATCHING_BYTES,
          channel: "URL",
        });

        expect(result.resolved).toBe(true);
        expect(result.verdict).toBe("INVALID_RECORD");
        expect(result.analysis).toBeNull();
        expect(result.chainAnchor).toBeNull();
        expect(anchorPort.isAnchored).toHaveBeenCalledWith(DTR1_HASH);
        expect(verificationAttemptRepository.record).toHaveBeenCalledWith({
          trustRecordId: "trust-record-1",
          type: "FULL",
          verdict: "INVALID_RECORD",
          channel: "URL",
        });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const message = String(warnSpy.mock.calls[0]?.[0]);
        expect(message).toContain("trust-record-1");
        expect(message).not.toContain(DTR1_HASH);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it("legacy dtr-1 + matching bytes -> VALID, chain checked with the dtr-1 canonical hash", async () => {
      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MATCHING_BYTES,
        channel: "URL",
      });

      const reference = await computeCanonicalHash({
        schemaVersion: "dtr-1",
        asset: {
          sha256: MATCHING_SHA256,
          mimeType: "application/pdf",
          sizeBytes: MATCHING_BYTES.length,
          filename: "contract.pdf",
        },
        analysis: DTR2_ANALYSIS,
        provenance: DTR2_PROVENANCE,
        issuedAt: ISSUED_AT,
      });

      expect(result.verdict).toBe("VALID");
      // The recomputed hash equals the one stored at confirm time (INV-22),
      // and that proven-equal value is the one read on-chain.
      expect(reference).toBe(DTR1_HASH);
      expect(anchorPort.isAnchored).toHaveBeenCalledWith(reference);
    });

    it("legacy dtr-1 rows with millisecond dates rebuild the hash pinned before dtr-2 existed", async () => {
      // Same record as packages/dtr-core/test/golden-dtr1.test.ts. The literal
      // hash was computed with the pre-dtr-2 code; it proves the column-to-record
      // mapping and the Date-to-ISO conversion did not change (ADR-015 risks).
      const GOLDEN_DTR1_HASH = "1ad1295bda2ed24252d48b4ae0da41e20eafa6f48a47a56d729b5dbba86b25ce";
      const fileBytes = Buffer.from("test"); // SHA-256 9f86d081…0a08
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(
          buildFound({
            trustRecord: buildTrustRecord({
              schemaVersion: "dtr-1",
              canonicalHash: GOLDEN_DTR1_HASH,
              aiSummary:
                "Contrato de arrendamiento de vivienda en Málaga; duración de 12 meses y fianza de 1.200 €.",
              aiClassification: "contrato",
              aiLanguage: "es",
              aiProvider: "openai",
              aiModel: "gpt-5.4-mini",
              aiModelVersion: "2506",
              aiPromptVersion: "analysis-v1.0",
              aiTaxonomyVersion: "v1",
              aiAnalyzedAt: new Date("2026-07-05T18:30:00.123Z"),
            }),
            issuedAt: "2026-07-05T18:31:02.456Z",
            asset: buildDigitalAsset({
              sha256: "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08",
              mimeType: "application/pdf",
              sizeBytes: 48213,
              filename: "contrato año.pdf",
            }),
          }),
        ),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

      const result = await useCase.verifyByUpload({ trustRecordId: "trust-record-1", fileBytes, channel: "URL" });

      expect(result.verdict).toBe("VALID");
      expect(anchorPort.isAnchored).toHaveBeenCalledWith(GOLDEN_DTR1_HASH);
    });

    describe("dtr-2 record (ADR-015)", () => {
      beforeEach(() => {
        trustRecordRepository = buildTrustRecordRepository({
          findByIdWithAssetAndAnchor: vi
            .fn()
            .mockResolvedValue(
              buildFound({ trustRecord: buildTrustRecord({ schemaVersion: "dtr-2", canonicalHash: DTR2_ANCHOR_HASH }) }),
            ),
        });
        useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);
      });

      it("matching bytes -> VALID with analysis, chain checked with dtr-core's anchorHash", async () => {
        const result = await useCase.verifyByUpload({
          trustRecordId: "trust-record-1",
          fileBytes: MATCHING_BYTES,
          channel: "URL",
        });

        const reference = await computeDtr2Hashes({
          schemaVersion: "dtr-2",
          issuedAt: ISSUED_AT,
          core: {
            asset: {
              sha256: MATCHING_SHA256,
              mimeType: "application/pdf",
              sizeBytes: MATCHING_BYTES.length,
            },
          },
          enrichment: {
            asset: { filename: "contract.pdf" },
            analysis: DTR2_ANALYSIS,
            provenance: DTR2_PROVENANCE,
          },
        });

        expect(result.verdict).toBe("VALID");
        expect(result.analysis).toEqual(DTR2_ANALYSIS);
        expect(anchorPort.isAnchored).toHaveBeenCalledWith(reference.anchorHash);
      });

      it("different bytes -> ASSET_MISMATCH, analysis withheld", async () => {
        const result = await useCase.verifyByUpload({
          trustRecordId: "trust-record-1",
          fileBytes: MISMATCHED_BYTES,
          channel: "URL",
        });

        expect(result.verdict).toBe("ASSET_MISMATCH");
        expect(result.analysis).toBeNull();
        expect(anchorPort.isAnchored).not.toHaveBeenCalled();
      });

      it.each([null, ""])(
        "asset without a filename (%j) -> chain checked with the anchorHash of an empty enrichment.asset",
        async (filename) => {
          trustRecordRepository = buildTrustRecordRepository({
            findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(
              buildFound({
                trustRecord: buildTrustRecord({
                  schemaVersion: "dtr-2",
                  canonicalHash: DTR2_ANCHOR_HASH_WITHOUT_FILENAME,
                }),
                asset: buildDigitalAsset({ filename }),
              }),
            ),
          });
          useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);

          const result = await useCase.verifyByUpload({
            trustRecordId: "trust-record-1",
            fileBytes: MATCHING_BYTES,
            channel: "URL",
          });

          const reference = await computeDtr2Hashes({
            schemaVersion: "dtr-2",
            issuedAt: ISSUED_AT,
            core: {
              asset: { sha256: MATCHING_SHA256, mimeType: "application/pdf", sizeBytes: MATCHING_BYTES.length },
            },
            enrichment: { asset: {}, analysis: DTR2_ANALYSIS, provenance: DTR2_PROVENANCE },
          });

          expect(result.verdict).toBe("VALID");
          expect(anchorPort.isAnchored).toHaveBeenCalledWith(reference.anchorHash);
        },
      );
    });

    it("includes the eIDAS disclaimer and a plain-language explanation on every verdict", async () => {
      const result = await useCase.verifyByUpload({
        trustRecordId: "trust-record-1",
        fileBytes: MATCHING_BYTES,
        channel: "URL",
      });

      expect(result.disclaimer).toBe(EIDAS_DISCLAIMER);
      expect(result.explanation).toEqual(expect.any(String));
      expect(result.explanation.length).toBeGreaterThan(0);
    });
  });

  describe("dtr-3 records", () => {
    const SALT = "0123456789abcdef".repeat(4);
    const core = () => ({
      asset: { sha256: MATCHING_SHA256, mimeType: "application/pdf", sizeBytes: MATCHING_BYTES.length },
    });
    const use = (record: Partial<TrustRecord>) => {
      trustRecordRepository = buildTrustRecordRepository({
        findByIdWithAssetAndAnchor: vi.fn().mockResolvedValue(
          buildFound({
            trustRecord: buildTrustRecord({ schemaVersion: "dtr-3", enrichmentSalt: SALT, ...record }),
          }),
        ),
      });
      useCase = new VerifyDocumentUseCase(trustRecordRepository, anchorPort, verificationAttemptRepository);
    };
    const upload = () =>
      useCase.verifyByUpload({ trustRecordId: "trust-record-1", fileBytes: MATCHING_BYTES, channel: "URL" });

    it("verifies a full record by upload with its stored salt", async () => {
      const { anchorHash } = await computeDtr3Hashes({
        schemaVersion: "dtr-3",
        mode: "full",
        issuedAt: ISSUED_AT,
        core: core(),
        enrichment: {
          salt: SALT,
          asset: { filename: "contract.pdf" },
          analysis: DTR2_ANALYSIS,
          provenance: DTR2_PROVENANCE,
        },
      });
      use({ canonicalHash: anchorHash });
      await expect(upload()).resolves.toMatchObject({ verdict: "VALID", mode: "full" });

      use({ canonicalHash: anchorHash, enrichmentSalt: "f".repeat(64) });
      await expect(upload()).resolves.toMatchObject({ verdict: "INVALID_RECORD" });
    });

    it("refuses an upload for a private record and logs no attempt", async () => {
      use({ mode: "private" });

      await expect(upload()).rejects.toMatchObject({ status: 409, response: { reason: "private_record" } });
      expect(anchorPort.isAnchored).not.toHaveBeenCalled();
      expect(verificationAttemptRepository.record).not.toHaveBeenCalled();
    });

    it.each([
      [TrustRecordState.CERTIFIED, "VALID"],
      [TrustRecordState.ANCHORING, "PENDING_ANCHOR"],
    ])("reports the private mode of a %s record by id, without claiming an analysis", async (state, verdict) => {
      use({ mode: "private", state });

      const result = await useCase.verifyByHash({ trustRecordId: "trust-record-1", channel: "URL" });

      expect(result).toMatchObject({ verdict, mode: "private", analysis: null });
      expect(result.explanation).not.toMatch(/AI analysis|This document's content matches/);
    });
  });
});
