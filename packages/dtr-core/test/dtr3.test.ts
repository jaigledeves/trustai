import { describe, expect, it, vi } from "vitest";
import {
  BASE_SEPOLIA_ANCHOR_REGISTRY,
  buildTrustRecordCandidate,
  computeAnchoredHash,
  computeDtr2CoreHash,
  computeDtr3AnchorHash,
  computeDtr3Hashes,
  parseAnyTrustRecord,
  ProofPackageSchema,
  runIndependentVerification,
  sha256Hex,
  SUPPORTED_DTR_SCHEMA_VERSIONS,
  verifyAssetAgainstRecord,
  verifyProofPackageAgainstFile,
  type ProofPackageV2,
  type TrustRecordFields,
  type TrustRecordV3,
} from "../src/index.js";

const ASSET_SHA256 = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const SALT = "0123456789abcdef".repeat(4);
const FILE_FACTS = { sha256: ASSET_SHA256, mimeType: "application/pdf", sizeBytes: 48213 };
const ISSUED_AT = "2026-10-04T12:00:00.000Z";

const fields: TrustRecordFields = {
  issuedAt: ISSUED_AT,
  asset: { ...FILE_FACTS, filename: "contrato año.pdf" },
  analysis: {
    summary: "Contrato de arrendamiento de vivienda en Málaga; fianza de 1.200 €.",
    classification: "contrato",
    language: "es",
  },
  provenance: {
    provider: "openai",
    model: "gpt-5.4-mini",
    modelVersion: "2506",
    promptVersion: "analysis-v1.0",
    taxonomyVersion: "v1",
    analyzedAt: "2026-10-04T11:59:58.120Z",
  },
};

function build(mode: "full" | "private"): TrustRecordV3 {
  const parsed = parseAnyTrustRecord(
    buildTrustRecordCandidate("dtr-3", { ...fields, mode, enrichmentSalt: SALT }),
  );
  if (!parsed.ok || parsed.record.schemaVersion !== "dtr-3") throw new Error("expected a dtr-3 record");
  return parsed.record;
}

// Pinned vectors (ADR-017), computed outside this package. Never edit them to make a test pass.
const CORE_HASH = "4e0e672d46be24c06169679e0727e0afce65bbac9e8d83ad9fd8177e98d24802";
const GOLDEN = {
  full: {
    coreHash: CORE_HASH,
    enrichmentHash: "21631728e128a075369efcf106b4eaf5e1272e7f4609fb49a33ecd7cf295e66c",
    anchorHash: "dc89dbd90885441d23bd678734e0c7e0bc1ed88c239e81ed47b4f68b3e496d93",
  },
  private: {
    coreHash: CORE_HASH,
    enrichmentHash: "ae7311477a87d42b6f1c0fce6254580bd1cdb8ab264deb91b0510067f666acbd",
    anchorHash: "72e5299c1154c55cb0800cce01bf33bfaf13f883335bf2259d268d815159ab5d",
  },
} as const;

function privatePackage(): ProofPackageV2 {
  return {
    format: "ancrux-proof-2",
    trustRecordId: "rec-1",
    dtr: { schemaVersion: "dtr-3", mode: "private", issuedAt: ISSUED_AT, ...GOLDEN.private },
    algorithms: { hash: "SHA-256", canonicalization: "RFC 8785 (JCS)" },
    anchor: {
      chainId: 84532,
      network: "base-sepolia",
      contractAddress: BASE_SEPOLIA_ANCHOR_REGISTRY.address,
      txHash: `0x${"ab".repeat(32)}`,
      blockNumber: "18734512",
      blockTimestamp: "2026-10-04T12:00:14.000Z",
    },
  };
}

describe("dtr-3 records", () => {
  it("lists dtr-3 as supported", () => {
    expect(SUPPORTED_DTR_SCHEMA_VERSIONS).toEqual(["dtr-1", "dtr-2", "dtr-3"]);
  });

  it.each(["full", "private"] as const)("pins the hashes of a %s record", async (mode) => {
    const record = build(mode);
    await expect(computeDtr3Hashes(record)).resolves.toEqual(GOLDEN[mode]);
    await expect(computeAnchoredHash(record)).resolves.toBe(GOLDEN[mode].anchorHash);
  });

  it("keeps the file name and the analysis out of a private record", () => {
    expect(build("private").enrichment).toEqual({ salt: SALT });
  });

  it.each<[string, (record: Record<string, unknown>) => void]>([
    ["a private record that claims an analysis", (r) => (r["enrichment"] = build("full").enrichment)],
    ["a full record without analysis", (r) => (r["mode"] = "full")],
    ["an unknown mode", (r) => (r["mode"] = "secret")],
    ["a missing salt", (r) => (r["enrichment"] = {})],
    ["a short salt", (r) => (r["enrichment"] = { salt: "abcd" })],
  ])("rejects %s", (_label, mutate) => {
    const record = { ...build("private") } as unknown as Record<string, unknown>;
    mutate(record);
    expect(parseAnyTrustRecord(record).ok).toBe(false);
  });

  it("does not default a missing mode or salt", () => {
    expect(parseAnyTrustRecord(buildTrustRecordCandidate("dtr-3", fields)).ok).toBe(false);
  });

  it("verifies the asset and reports the anchored hash", async () => {
    await expect(verifyAssetAgainstRecord(build("private"), ASSET_SHA256)).resolves.toMatchObject({
      status: "asset_verified",
      canonicalHash: GOLDEN.private.anchorHash,
    });
    await expect(verifyAssetAgainstRecord(build("private"), "0".repeat(64))).resolves.toMatchObject({
      status: "asset_mismatch",
    });
  });
});

describe("ancrux-proof-2", () => {
  it("verifies a private package against the file", async () => {
    await expect(verifyProofPackageAgainstFile(privatePackage(), FILE_FACTS)).resolves.toMatchObject({
      status: "verified",
      anchorHash: GOLDEN.private.anchorHash,
    });
  });

  it("detects another file", async () => {
    await expect(
      verifyProofPackageAgainstFile(privatePackage(), { ...FILE_FACTS, sizeBytes: 1 }),
    ).resolves.toMatchObject({ status: "core_mismatch" });
  });

  it("detects a package whose mode was changed", async () => {
    const pkg = privatePackage();
    pkg.dtr.mode = "full";
    await expect(verifyProofPackageAgainstFile(pkg, FILE_FACTS)).resolves.toMatchObject({
      status: "anchor_hash_mismatch",
    });
  });

  it.each<[string, (pkg: Record<string, any>) => void]>([
    ["a dtr-2 record", (p) => (p["dtr"].schemaVersion = "dtr-2")],
    ["the previous format id", (p) => (p["format"] = "ancrux-proof-1")],
    ["a missing mode", (p) => delete p["dtr"].mode],
    ["a published salt", (p) => (p["dtr"].salt = SALT)],
  ])("rejects %s", (_label, mutate) => {
    const pkg = privatePackage() as unknown as Record<string, any>;
    mutate(pkg);
    expect(ProofPackageSchema.safeParse(pkg).success).toBe(false);
  });

  it("runs the independent verification and reports the mode", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 private");
    const coreHash = await computeDtr2CoreHash({
      sha256: await sha256Hex(bytes),
      mimeType: "application/pdf",
      sizeBytes: bytes.byteLength,
    });
    const dtr = { ...privatePackage().dtr, coreHash };
    const { anchorHash: _previous, ...proof } = dtr;
    dtr.anchorHash = await computeDtr3AnchorHash(proof);
    const isAnchored = vi.fn(async () => true);

    const result = await runIndependentVerification(
      { trustRecordId: "rec-1", file: { arrayBuffer: async () => bytes.slice().buffer } },
      {
        fetchProof: async () => ({ status: "ok", body: { ...privatePackage(), dtr } }),
        chain: {
          getChainId: async () => 84532,
          isAnchored,
          anchoredAt: async () => BigInt(Date.parse("2026-10-04T12:00:14.000Z") / 1000),
        },
      },
    );

    expect(result).toMatchObject({ outcome: "verified", mode: "private" });
    expect(isAnchored).toHaveBeenCalledWith(BASE_SEPOLIA_ANCHOR_REGISTRY.address, `0x${dtr.anchorHash}`);
  });
});
