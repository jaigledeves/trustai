import { Injectable } from "@nestjs/common";
import { Prisma, type DigitalAsset as PrismaDigitalAsset } from "@prisma/client";
import { DTR_SCHEMA_VERSION_V3 } from "@trustai/dtr-core";
import { AssetStatus, DigitalAsset } from "../../domain/digital-asset.entity";
import {
  DuplicateAssetError,
  type AssetWithDraftRecord,
  type DigitalAssetRepositoryPort,
} from "../../ports/digital-asset-repository.port";
import type { CertificationMode } from "../../domain/trust-record.entity";
import type { TransactionHandle } from "../../ports/queue.port";
import { toDomainMode, toDomainState, toPrismaMode } from "./trust-record-enums";
import { PrismaService } from "./prisma.service";

/**
 * Schema version stamped on every NEW Trust Record (ADR-017). Existing rows
 * keep their stored schemaVersion and are rebuilt and verified as such.
 */
export const EMITTED_DTR_SCHEMA_VERSION = DTR_SCHEMA_VERSION_V3;

/** The callback stores or removes the file copy, so it may outlast Prisma's defaults (2 s and 5 s). */
const CREATE_TRANSACTION = { maxWait: 10_000, timeout: 30_000 };

@Injectable()
export class PrismaDigitalAssetRepository implements DigitalAssetRepositoryPort {
  constructor(private readonly prisma: PrismaService) {}

  async findById(organizationId: string, id: string): Promise<DigitalAsset | null> {
    // RNF-004: org scoping at the query level, not just response filtering —
    // a mismatched organizationId behaves identically to a missing row.
    const record = await this.prisma.digitalAsset.findFirst({
      where: { id, organizationId },
    });
    return record ? this.toDomain(record) : null;
  }

  async findBySha256(
    organizationId: string,
    sha256: string,
  ): Promise<AssetWithDraftRecord | null> {
    const record = await this.prisma.digitalAsset.findFirst({
      where: { organizationId, sha256 },
      include: { trustRecords: { orderBy: { createdAt: "desc" }, take: 1 } },
    });

    if (!record || record.trustRecords.length === 0) {
      return null;
    }

    return {
      asset: this.toDomain(record),
      trustRecordId: record.trustRecords[0]!.id,
      mode: toDomainMode(record.trustRecords[0]!.mode),
      state: toDomainState(record.trustRecords[0]!.state),
    };
  }

  async createWithDraftRecord(
    params: {
      sha256: string;
      mimeType: string;
      sizeBytes: number;
      filename: string | null;
      storageRef: string | null;
      mode: CertificationMode;
      organizationId: string;
      createdByUserId: string;
    },
    onCreatedWithinTransaction?: (
      tx: TransactionHandle,
      ids: { assetId: string; trustRecordId: string },
    ) => Promise<void>,
  ): Promise<AssetWithDraftRecord> {
    const [assetRecord, trustRecord] = await this.prisma.$transaction(async (tx) => {
      // The callback below stores the copy before this commits, and a private
      // asset has none (ADR-017), so the asset is created directly as READY.
      const fileData = {
        mimeType: params.mimeType,
        sizeBytes: params.sizeBytes,
        filename: params.filename,
        storageRef: params.storageRef,
        createdByUserId: params.createdByUserId,
      };
      const discardedId = await this.lockDiscardedAsset(tx, params.organizationId, params.sha256);
      const asset = discardedId
        ? await tx.digitalAsset.update({
            where: { id: discardedId },
            // `createdAt` is shown as the upload time of the current record.
            data: { ...fileData, createdAt: new Date() },
          })
        : await tx.digitalAsset
            .create({
              data: {
                ...fileData,
                sha256: params.sha256,
                status: "READY",
                organizationId: params.organizationId,
              },
            })
            .catch((err: unknown) => {
              // The only unique constraint on this insert is (organizationId, sha256).
              if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
                throw new DuplicateAssetError();
              }
              throw err;
            });

      const draftTrustRecord = await tx.trustRecord.create({
        data: {
          schemaVersion: EMITTED_DTR_SCHEMA_VERSION,
          mode: toPrismaMode(params.mode),
          assetId: asset.id,
          assetHash: params.sha256,
          state: "DRAFT",
        },
      });

      // Runs inside this same transaction — if it throws, the asset+trust
      // record creation above rolls back too (design.md "Transactional
      // enqueue" decision). `tx` satisfies `TransactionHandle` structurally
      // (Prisma's TransactionClient has `$queryRawUnsafe`).
      if (onCreatedWithinTransaction) {
        await onCreatedWithinTransaction(tx, {
          assetId: asset.id,
          trustRecordId: draftTrustRecord.id,
        });
      }

      return [asset, draftTrustRecord] as const;
    }, CREATE_TRANSACTION);

    return {
      asset: this.toDomain(assetRecord),
      trustRecordId: trustRecord.id,
      mode: toDomainMode(trustRecord.mode),
      state: toDomainState(trustRecord.state),
    };
  }

  /**
   * Id of the existing asset when all its records are DISCARDED, null when
   * there is no asset. The row lock makes concurrent requests wait here, so
   * only one of them reuses the asset and the rest see its new record.
   */
  private async lockDiscardedAsset(
    tx: Prisma.TransactionClient,
    organizationId: string,
    sha256: string,
  ): Promise<string | null> {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "digital_assets"
      WHERE "organizationId" = ${organizationId} AND "sha256" = ${sha256}
      FOR UPDATE`;
    if (!locked) {
      return null;
    }
    const active = await tx.trustRecord.count({
      where: { assetId: locked.id, state: { not: "DISCARDED" } },
    });
    if (active > 0) {
      throw new DuplicateAssetError();
    }
    return locked.id;
  }

  private toDomain(record: PrismaDigitalAsset): DigitalAsset {
    return new DigitalAsset(
      record.id,
      record.sha256,
      record.mimeType,
      record.sizeBytes,
      record.filename,
      record.storageRef,
      this.toDomainStatus(record.status),
      record.organizationId,
      record.createdByUserId,
      record.createdAt,
    );
  }

  private toDomainStatus(status: PrismaDigitalAsset["status"]): AssetStatus {
    switch (status) {
      case "PENDING":
        return AssetStatus.PENDING;
      case "READY":
        return AssetStatus.READY;
      case "DELETED":
        return AssetStatus.DELETED;
    }
  }
}
