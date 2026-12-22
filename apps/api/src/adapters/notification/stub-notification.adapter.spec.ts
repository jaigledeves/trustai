import { Logger } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StubNotificationAdapter } from "./stub-notification.adapter";

const TOKEN = "raw-token-123";
const EMAIL = "ana@example.com";

function adapterWith(value: string | undefined) {
  return new StubNotificationAdapter({ get: () => value } as unknown as ConfigService);
}

describe("StubNotificationAdapter", () => {
  let lines: string[];

  beforeEach(() => {
    lines = [];
    const capture = (message: unknown) => {
      lines.push(String(message));
    };
    vi.spyOn(Logger.prototype, "log").mockImplementation(capture);
    vi.spyOn(Logger.prototype, "warn").mockImplementation(capture);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([undefined, "", "false", "1", "TRUE "])(
    "never logs a token or an email when NOTIFICATION_LOG_TOKENS is %j",
    async (value) => {
      const adapter = adapterWith(value);

      await adapter.sendVerificationEmail(EMAIL, TOKEN);
      await adapter.sendPasswordResetEmail(EMAIL, TOKEN);
      await adapter.sendAccountExistsNotice(EMAIL);

      expect(lines).toHaveLength(3);
      expect(lines.join("\n")).not.toContain(TOKEN);
      expect(lines.join("\n")).not.toContain(EMAIL);
    },
  );

  it("logs the tokens for local development only when explicitly enabled, with a warning", async () => {
    const adapter = adapterWith("true");
    expect(lines.join("\n")).toContain("NOTIFICATION_LOG_TOKENS");

    await adapter.sendVerificationEmail(EMAIL, TOKEN);
    await adapter.sendPasswordResetEmail(EMAIL, TOKEN);

    expect(lines.filter((line) => line.includes(`token=${TOKEN}`))).toHaveLength(2);
  });
});
