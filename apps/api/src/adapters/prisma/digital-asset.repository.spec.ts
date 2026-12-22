import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { DuplicateAssetError } from "../../ports/digital-asset-repository.port";
import { PrismaDigitalAssetRepository } from "./digital-asset.repository";
import type { PrismaService } from "./prisma.service";

function createFailingWith(error: Error) {
  const tx = { $queryRaw: vi.fn().mockResolvedValue([]), digitalAsset: { create: vi.fn().mockRejectedValue(error) } };
  const prisma = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) };
  return new PrismaDigitalAssetRepository(prisma as unknown as PrismaService).createWithDraftRecord({
    sha256: "a".repeat(64),
    mimeType: "application/pdf",
    sizeBytes: 1,
    filename: null,
    storageRef: null,
    mode: "private",
    organizationId: "org-1",
    createdByUserId: "user-1",
  });
}

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError("failed", { code, clientVersion: "test" });

describe("PrismaDigitalAssetRepository.createWithDraftRecord", () => {
  it("reports a unique violation as a duplicate asset", async () => {
    await expect(createFailingWith(prismaError("P2002"))).rejects.toBeInstanceOf(DuplicateAssetError);
  });

  it("keeps any other database error", async () => {
    await expect(createFailingWith(prismaError("P2003"))).rejects.toMatchObject({ code: "P2003" });
  });
});

describe("PrismaDigitalAssetRepository.createWithDraftRecord on an existing asset", () => {
  it("rejects it as a duplicate while any of its records is active", async () => {
    const update = vi.fn();
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ id: "asset-1" }]),
      trustRecord: { count: vi.fn().mockResolvedValue(1) },
      digitalAsset: { update },
    };
    const prisma = { $transaction: (run: (client: typeof tx) => unknown) => run(tx) };

    await expect(
      new PrismaDigitalAssetRepository(prisma as unknown as PrismaService).createWithDraftRecord({
        sha256: "a".repeat(64),
        mimeType: "application/pdf",
        sizeBytes: 1,
        filename: null,
        storageRef: null,
        mode: "private",
        organizationId: "org-1",
        createdByUserId: "user-1",
      }),
    ).rejects.toBeInstanceOf(DuplicateAssetError);
    expect(tx.trustRecord.count).toHaveBeenCalledWith({
      where: { assetId: "asset-1", state: { not: "DISCARDED" } },
    });
    expect(update).not.toHaveBeenCalled();
  });
});
