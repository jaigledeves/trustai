import { ConfigModule } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { describe, expect, it } from "vitest";
import { StubNotificationAdapter } from "../../adapters/notification/stub-notification.adapter";
import { NOTIFICATION_PORT } from "../../ports/notification.port";
import { AuthModule } from "./auth.module";

describe("AuthModule", () => {
  it("resolves the notifier and its configuration through Nest", async () => {
    // Same global ConfigModule as AppModule; compile() opens no connection.
    const moduleRef = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }), AuthModule],
    }).compile();

    expect(moduleRef.get(NOTIFICATION_PORT, { strict: false })).toBeInstanceOf(
      StubNotificationAdapter,
    );
  });
});
