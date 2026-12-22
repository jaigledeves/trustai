import { createHash } from "node:crypto";
import type { INestApplication } from "@nestjs/common";
import { ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaService } from "../src/adapters/prisma/prisma.service";
import { AppModule } from "../src/app.module";
import { STORAGE_PORT, type StoragePort } from "../src/ports/storage.port";
import { DEFAULT_MAX_UPLOAD_BYTES } from "../src/modules/uploads/upload-limits";
import { NOTIFICATION_PORT } from "../src/ports/notification.port";
import { isDatabaseAvailable } from "./utils/db-availability";
import { isStorageAvailable } from "./utils/storage-availability";

const [dbAvailable, storageAvailable] = await Promise.all([
  isDatabaseAvailable(),
  isStorageAvailable(),
]);

/** Counts the stored copies of an organization, whatever key each upload used. */
function trackCopies(storage: StoragePort) {
  const put = vi.spyOn(storage, "putObject");
  return {
    async count(organizationId: string): Promise<number> {
      const keys = put.mock.calls.map(([params]) => params.key).filter((key) => key.startsWith(`${organizationId}/`));
      const found = await Promise.all(
        keys.map((key) =>
          storage.getObject(key).then(
            () => 1,
            () => 0,
          ),
        ),
      );
      return found.reduce<number>((sum, one) => sum + one, 0);
    },
    stop: () => put.mockRestore(),
  };
}

// D7: real Postgres + MinIO required (asset-ingestion writes both a DB row
// and an encrypted S3 object) — skipped gracefully when either isn't
// reachable, mirroring auth.e2e-spec.ts / storage.e2e-spec.ts.
describe.skipIf(!dbAvailable || !storageAvailable)(
  "Assets E2E (asset-ingestion capability)",
  () => {
    let app: INestApplication;
    let prisma: PrismaService;
    const sentEmails = new Map<string, string>();

    function uniqueEmail(label: string): string {
      return `${label}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
    }

    /** Registers, verifies, and logs in a fresh org admin; returns the JWT + orgId. */
    async function createAuthenticatedUser(
      label: string,
    ): Promise<{ accessToken: string; organizationId: string }> {
      const email = uniqueEmail(label);
      const password = "Password123";

      await request(app.getHttpServer())
        .post("/auth/register")
        .send({ email, password });

      const rawToken = sentEmails.get(email);
      await request(app.getHttpServer()).get(`/auth/verify-email?token=${rawToken}`);

      const loginRes = await request(app.getHttpServer())
        .post("/auth/login")
        .send({ email, password });

      // The register body is neutral (no ids): the org id comes from the JWT.
      const accessToken = loginRes.body.accessToken as string;
      const [, payloadB64] = accessToken.split(".");
      const payload = JSON.parse(Buffer.from(payloadB64 ?? "", "base64url").toString("utf8")) as {
        organizationId: string;
      };
      return { accessToken, organizationId: payload.organizationId };
    }

    beforeAll(async () => {
      const moduleRef = await Test.createTestingModule({
        imports: [AppModule],
      })
        .overrideProvider(NOTIFICATION_PORT)
        .useValue({
          sendVerificationEmail: vi.fn(async (email: string, rawToken: string) => {
            sentEmails.set(email, rawToken);
          }),
        })
        .compile();

      app = moduleRef.createNestApplication();
      app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
      await app.init();
      // supertest closes a server it started itself after each response, which
      // would reset other concurrent requests.
      await app.listen(0);
      prisma = moduleRef.get(PrismaService);
    });

    afterAll(async () => {
      await app?.close();
    });

    it("S-ASSET-1: upload creates a DigitalAsset (READY) and a DRAFT TrustRecord", async () => {
      const userA = await createAuthenticatedUser("asset-upload-a");
      const pdfBytes = Buffer.from(`%PDF-1.4 upload test ${Date.now()}`);

      const response = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({ duplicate: false });
      expect(typeof response.body.assetId).toBe("string");
      expect(typeof response.body.trustRecordId).toBe("string");

      const assetRow = await prisma.digitalAsset.findUnique({
        where: { id: response.body.assetId },
      });
      expect(assetRow?.status).toBe("READY");
      expect(assetRow?.organizationId).toBe(userA.organizationId);

      const trustRecordRow = await prisma.trustRecord.findUnique({
        where: { id: response.body.trustRecordId },
      });
      expect(trustRecordRow?.state).toBe("DRAFT");
      expect(trustRecordRow?.assetId).toBe(response.body.assetId);
      // ADR-017: new records are emitted as dtr-3.
      expect(trustRecordRow?.schemaVersion).toBe("dtr-3");
    });

    it("S-ASSET-2: non-PDF upload is rejected with 400", async () => {
      const userA = await createAuthenticatedUser("asset-non-pdf");

      const response = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", Buffer.from("not a pdf"), {
          filename: "notes.txt",
          contentType: "text/plain",
        });

      expect(response.status).toBe(400);
    });

    it("S-ASSET-3: upload without a token is rejected with 401", async () => {
      const response = await request(app.getHttpServer())
        .post("/assets")
        .attach("file", Buffer.from("%PDF-1.4 no auth"), {
          filename: "contract.pdf",
          contentType: "application/pdf",
        });

      expect(response.status).toBe(401);
    });

    it("S-ASSET-2b: bytes that are not a PDF are rejected with 400 even when declared as application/pdf", async () => {
      const userA = await createAuthenticatedUser("asset-fake-pdf");

      const response = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", Buffer.from("<html>not a pdf</html>"), {
          filename: "fake.pdf",
          contentType: "application/pdf",
        });

      expect(response.status).toBe(400);
    });

    it("S-ASSET-2c: a file above MAX_UPLOAD_BYTES is rejected with 413", async () => {
      const userA = await createAuthenticatedUser("asset-too-large");
      const oversized = Buffer.concat([
        Buffer.from("%PDF-1.4 "),
        Buffer.alloc(DEFAULT_MAX_UPLOAD_BYTES),
      ]);

      const response = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", oversized, { filename: "big.pdf", contentType: "application/pdf" });

      expect(response.status).toBe(413);
    }, 30_000);

    it("S-ASSET-4: cross-org access to GET /assets/:id returns 404, not 403", async () => {
      const userA = await createAuthenticatedUser("asset-cross-org-a");
      const userB = await createAuthenticatedUser("asset-cross-org-b");
      const pdfBytes = Buffer.from(`%PDF-1.4 cross-org test ${Date.now()}`);

      const uploadRes = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });
      const assetId = uploadRes.body.assetId as string;

      const ownerRes = await request(app.getHttpServer())
        .get(`/assets/${assetId}`)
        .set("Authorization", `Bearer ${userA.accessToken}`);
      expect(ownerRes.status).toBe(200);
      expect(ownerRes.body.id).toBe(assetId);

      const crossOrgRes = await request(app.getHttpServer())
        .get(`/assets/${assetId}`)
        .set("Authorization", `Bearer ${userB.accessToken}`);
      expect(crossOrgRes.status).toBe(404);
    });

    it("S-ASSET-5: same-org duplicate upload returns the existing DTR instead of creating a new one (RF-012)", async () => {
      const userA = await createAuthenticatedUser("asset-dedup-same-org");
      const pdfBytes = Buffer.from(`%PDF-1.4 dedup test ${Date.now()}`);

      const firstRes = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });
      expect(firstRes.body.duplicate).toBe(false);

      const secondRes = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });

      expect(secondRes.status).toBe(201);
      expect(secondRes.body).toEqual({
        assetId: firstRes.body.assetId,
        trustRecordId: firstRes.body.trustRecordId,
        mode: "full",
        duplicate: true,
      });

      const assetCount = await prisma.digitalAsset.count({
        where: { id: firstRes.body.assetId },
      });
      expect(assetCount).toBe(1);
    });

    it("S-ASSET-6: same hash across different orgs creates independent assets, not a duplicate", async () => {
      const userA = await createAuthenticatedUser("asset-dedup-cross-org-a");
      const userB = await createAuthenticatedUser("asset-dedup-cross-org-b");
      const pdfBytes = Buffer.from(`%PDF-1.4 shared-hash test ${Date.now()}`);

      const resA = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userA.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });

      const resB = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", `Bearer ${userB.accessToken}`)
        .attach("file", pdfBytes, { filename: "contract.pdf", contentType: "application/pdf" });

      expect(resA.body.duplicate).toBe(false);
      expect(resB.body.duplicate).toBe(false);
      expect(resB.body.assetId).not.toBe(resA.body.assetId);

      const assetA = await prisma.digitalAsset.findUnique({ where: { id: resA.body.assetId } });
      const assetB = await prisma.digitalAsset.findUnique({ where: { id: resB.body.assetId } });
      expect(assetA?.sha256).toBe(assetB?.sha256);
      expect(assetA?.organizationId).not.toBe(assetB?.organizationId);
    });

    // ADR-012 / spec "Stricter Throttle on Asset Upload": UPLOAD_THROTTLE_LIMIT
    // (default 5) is enforced independently of, and stricter than,
    // THROTTLE_LIMIT (default 100). The 429 must block the handler
    // entirely — proven here by the DigitalAsset row count staying exactly
    // at the number of requests that got a 201, never higher (i.e. no
    // DigitalAsset/TrustRecord created and, since the analyze-document
    // enqueue happens inside that same DB transaction, no job enqueued and
    // no OpenAI adapter call for the rejected request).
    it("S-ASSET-7: exceeding UPLOAD_THROTTLE_LIMIT returns 429 and the rejected request never reaches the handler", async () => {
      const userA = await createAuthenticatedUser("asset-upload-throttle");

      async function uploadProbe(): Promise<{ status: number; body: Record<string, unknown> }> {
        const res = await request(app.getHttpServer())
          .post("/assets")
          .set("Authorization", `Bearer ${userA.accessToken}`)
          .attach(
            "file",
            Buffer.from(`%PDF-1.4 upload-throttle probe ${Date.now()}-${Math.random()}`),
            { filename: "probe.pdf", contentType: "application/pdf" },
          );
        return { status: res.status, body: res.body as Record<string, unknown> };
      }

      let successCount = 0;
      let lastStatus = 0;
      let lastBody: Record<string, unknown> = {};
      // One request beyond any plausible UPLOAD_THROTTLE_LIMIT (default 5,
      // always < THROTTLE_LIMIT's default 100) guarantees a 429 shows up.
      for (let i = 0; i < 6; i++) {
        const { status, body } = await uploadProbe();
        if (status === 201) {
          successCount += 1;
        }
        lastStatus = status;
        lastBody = body;
      }

      expect(lastStatus).toBe(429);
      expect(lastBody.assetId).toBeUndefined();
      expect(successCount).toBeLessThan(6);
      expect(successCount).toBeGreaterThan(0);

      const assetCount = await prisma.digitalAsset.count({
        where: { organizationId: userA.organizationId },
      });
      // Exactly as many DigitalAsset rows as successful (201) uploads — the
      // rejected (429) request created none, so it never enqueued
      // analyze-document nor called the OpenAI adapter either.
      expect(assetCount).toBe(successCount);
    });

    it("S-ASSET-PRIVATE-RACE: concurrent upload and private requests share one record, and a private one keeps no copy (ADR-017)", async () => {
      const storage = app.get<StoragePort>(STORAGE_PORT, { strict: false });
      const copies = trackCopies(storage);

      await Promise.all(
        Array.from({ length: 8 }, async (_unused, i) => {
          const user = await createAuthenticatedUser(`asset-race-${i}`);
          const pdfBytes = Buffer.from(`%PDF-1.4 race ${Date.now()}-${Math.random()}`);
          const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
          const auth = `Bearer ${user.accessToken}`;
          const [upload, registered] = await Promise.all([
            request(app.getHttpServer())
              .post("/assets")
              .set("Authorization", auth)
              .attach("file", pdfBytes, { filename: "race.pdf", contentType: "application/pdf" }),
            request(app.getHttpServer())
              .post("/assets/private")
              .set("Authorization", auth)
              .send({ sha256, mimeType: "application/pdf", sizeBytes: pdfBytes.length }),
          ]);

          expect([upload.status, registered.status]).toEqual([201, 201]);
          expect(upload.body.trustRecordId).toBe(registered.body.trustRecordId);
          expect(upload.body.mode).toBe(registered.body.mode);
          expect(await copies.count(user.organizationId)).toBe(upload.body.mode === "full" ? 1 : 0);
        }),
      );
      copies.stop();
    }, 30_000);

    it("S-ASSET-RECERTIFY: a discarded record does not block certifying the same file again, in either mode", async () => {
      const storage = app.get<StoragePort>(STORAGE_PORT, { strict: false });
      const user = await createAuthenticatedUser("asset-recertify");
      const pdfBytes = Buffer.from(`%PDF-1.4 recertify ${Date.now()}-${Math.random()}`);
      const sha256 = createHash("sha256").update(pdfBytes).digest("hex");
      const auth = `Bearer ${user.accessToken}`;
      const upload = () =>
        request(app.getHttpServer())
          .post("/assets")
          .set("Authorization", auth)
          .attach("file", pdfBytes, { filename: "again.pdf", contentType: "application/pdf" });
      const register = (sizeBytes = pdfBytes.length) =>
        request(app.getHttpServer())
          .post("/assets/private")
          .set("Authorization", auth)
          .send({ sha256, mimeType: "application/pdf", sizeBytes });
      const discard = (id: string) =>
        request(app.getHttpServer()).post(`/trust-records/${id}/discard`).set("Authorization", auth).send();
      const copies = trackCopies(storage);
      const countCopies = () => copies.count(user.organizationId);
      const asset = () =>
        prisma.digitalAsset.findUniqueOrThrow({
          where: { organizationId_sha256: { organizationId: user.organizationId, sha256 } },
        });

      const full = await upload();
      expect(await countCopies()).toBe(1);
      expect((await discard(full.body.trustRecordId)).status).toBeLessThan(300);

      // Full -> private: the copy and the file name are gone.
      const priv = await register(1);
      expect(priv.body).toMatchObject({ mode: "private", duplicate: false });
      expect(priv.body.trustRecordId).not.toBe(full.body.trustRecordId);
      expect(await countCopies()).toBe(0);
      expect(await asset()).toMatchObject({ storageRef: null, filename: null });
      expect((await discard(priv.body.trustRecordId)).status).toBeLessThan(300);

      // Private -> full: the verified size replaces the declared one. Two at once share one record.
      const [first, second] = await Promise.all([upload(), upload()]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(first.body.trustRecordId).toBe(second.body.trustRecordId);
      expect([first.body.duplicate, second.body.duplicate].sort()).toEqual([false, true]);
      expect(first.body.mode).toBe("full");
      expect(await countCopies()).toBe(1);
      expect(await asset()).toMatchObject({ filename: "again.pdf", sizeBytes: pdfBytes.length });

      const records = await prisma.trustRecord.findMany({
        where: { asset: { organizationId: user.organizationId } },
        orderBy: { createdAt: "asc" },
      });
      expect(records.map((r) => [r.mode, r.state])).toEqual([
        ["FULL", "DISCARDED"],
        ["PRIVATE", "DISCARDED"],
        ["FULL", "DRAFT"],
      ]);
      copies.stop();
    }, 30_000);

    it("S-ASSET-RECERTIFY-SAFE: a failed or simultaneous request never breaks the record that stays active", async () => {
      const storage = app.get<StoragePort>(STORAGE_PORT, { strict: false });
      const copies = trackCopies(storage);
      const isDone = (status: number) => status < 300 || status === 409;

      await Promise.all(
        Array.from({ length: 10 }, async (_unused, i) => {
          const user = await createAuthenticatedUser(`asset-recertify-safe-${i}`);
          const bytes = Buffer.from(`%PDF-1.4 safe ${Date.now()}-${Math.random()}`);
          const sha256 = createHash("sha256").update(bytes).digest("hex");
          const post = (path: string, body?: object) =>
            request(app.getHttpServer()).post(path).set("Authorization", `Bearer ${user.accessToken}`).send(body);
          const register = (sizeBytes: number) =>
            post("/assets/private", { sha256, mimeType: "application/pdf", sizeBytes });

          const { trustRecordId } = (await register(bytes.length)).body as { trustRecordId: string };
          const answers = await Promise.all([
            post(`/trust-records/${trustRecordId}/confirm`),
            post(`/trust-records/${trustRecordId}/confirm`),
            post(`/trust-records/${trustRecordId}/discard`),
            register(999),
          ]);
          expect(answers.every((res) => isDone(res.status))).toBe(true);

          const records = await prisma.trustRecord.findMany({
            where: { asset: { organizationId: user.organizationId } },
          });
          expect(records.filter((r) => r.state !== "DISCARDED").length).toBeLessThanOrEqual(1);
          const confirmed = answers.slice(0, 2).filter((res) => res.status < 300);
          expect(confirmed.length).toBeLessThanOrEqual(1);
          if (confirmed[0]) {
            const kept = records.find((r) => r.id === trustRecordId);
            expect(kept).toMatchObject({ state: "READY", canonicalHash: confirmed[0].body.canonicalHash });
            const asset = await prisma.digitalAsset.findUniqueOrThrow({ where: { id: kept!.assetId } });
            expect(asset.sizeBytes).toBe(bytes.length);
          }
        }),
      );

      // A storage failure while replacing a full record leaves no private record behind.
      const user = await createAuthenticatedUser("asset-recertify-failure");
      const bytes = Buffer.from(`%PDF-1.4 failure ${Date.now()}-${Math.random()}`);
      const auth = `Bearer ${user.accessToken}`;
      const full = await request(app.getHttpServer())
        .post("/assets")
        .set("Authorization", auth)
        .attach("file", bytes, { filename: "f.pdf", contentType: "application/pdf" });
      await request(app.getHttpServer()).post(`/trust-records/${full.body.trustRecordId}/discard`).set("Authorization", auth);
      const body = {
        sha256: createHash("sha256").update(bytes).digest("hex"),
        mimeType: "application/pdf",
        sizeBytes: bytes.length,
      };
      const remove = vi.spyOn(storage, "deleteObject").mockRejectedValueOnce(new Error("storage down"));
      const failed = await request(app.getHttpServer()).post("/assets/private").set("Authorization", auth).send(body);
      expect(failed.status).toBe(500);
      expect(
        await prisma.trustRecord.count({ where: { mode: "PRIVATE", asset: { organizationId: user.organizationId } } }),
      ).toBe(0);
      const retried = await request(app.getHttpServer()).post("/assets/private").set("Authorization", auth).send(body);
      expect(retried.body).toMatchObject({ mode: "private", duplicate: false });
      expect(await copies.count(user.organizationId)).toBe(0);
      copies.stop();
      remove.mockRestore();
    }, 30_000);
  },
);
