import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { isApiAvailable } from "./utils/api-availability";
import { verifyUserDirectly } from "./utils/verify-user-directly";

test.describe("Private certification (ADR-017)", () => {
  test.beforeAll(async () => {
    test.skip(!(await isApiAvailable()), "apps/api is not reachable — start it to run this spec.");
  });

  test("certifies a file without sending it, its name or its content", async ({ page }) => {
    // The Next dev server compiles each route on first hit.
    test.setTimeout(90_000);

    const email = `e2e-private-${Date.now()}@example.com`;
    const password = "Password123";
    const marker = `secret-${Date.now()}`;
    const file = Buffer.from(`%PDF-1.4\n${marker}\n%%EOF`);

    await page.goto("/register");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Contraseña", { exact: true }).fill(password);
    await page.getByLabel("Confirmar contraseña").fill(password);
    await page.getByRole("button", { name: "Registrarme" }).click();
    await expect(page.getByText("Recibimos tu solicitud.")).toBeVisible();
    await verifyUserDirectly(email);

    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Contraseña").fill(password);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await page.waitForURL(/\/dtrs$/);

    const sent: { url: string; body: string }[] = [];
    page.on("request", (request) => {
      sent.push({ url: request.url(), body: request.postDataBuffer()?.toString("latin1") ?? "" });
    });

    await page.goto("/dtrs/new");
    await page.getByRole("radio", { name: "Privada" }).check();
    await page
      .getByLabel("Elige un archivo PDF para certificar")
      .setInputFiles({ name: `${marker}.pdf`, mimeType: "application/pdf", buffer: file });
    await page.getByRole("button", { name: "Certificar sin subir el archivo" }).click();
    await page.waitForURL(/\/dtrs\/[0-9a-f-]{36}$/);

    await expect(page.getByText("Documento privado")).toBeVisible();
    await page.getByRole("button", { name: "Confirmar certificación" }).click();
    await expect(page.getByText("Huella del registro")).toBeVisible();
    await page.getByRole("button", { name: "Finalizar certificación" }).click();
    await expect(page.getByRole("button", { name: "Finalizar certificación" })).toBeHidden();

    const registration = sent.find(({ url }) => url.endsWith("/api/backend/assets/private"));
    expect(JSON.parse(registration?.body ?? "null")).toEqual({
      sha256: createHash("sha256").update(file).digest("hex"),
      mimeType: "application/pdf",
      sizeBytes: file.length,
    });
    expect(sent.filter(({ url, body }) => (url + body).includes(marker))).toEqual([]);
  });
});
