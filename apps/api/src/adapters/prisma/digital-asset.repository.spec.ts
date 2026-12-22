import { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";
import { DuplicateAssetError } from "../../ports/digital-asset-repository.port";
import { PrismaDigitalAssetRepository } from "./digital-asset.repository";
import type { PrismaService } from "./prisma.service";

function createFailingWith(error: Error) {
  const tx = { digitalAsset: { create: vi.fn().mockRejectedValue(error) } };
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
