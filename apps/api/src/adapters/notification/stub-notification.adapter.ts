import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { NotificationPort } from "../../ports/notification.port";

/**
 * MVP stub: sends no email. Whoever holds a raw token can take over the
 * account, so tokens (and emails) stay out of the logs by default; on a
 * deployment, accounts are managed with `src/cli/account-access.ts`.
 *
 * Local development can opt in with `NOTIFICATION_LOG_TOKENS=true` to
 * exercise the token flows without an email provider (D9). Only that exact
 * value enables it, so a missing or mistyped variable stays on the safe side.
 */
@Injectable()
export class StubNotificationAdapter implements NotificationPort {
  private readonly logger = new Logger(StubNotificationAdapter.name);
  private readonly logTokens: boolean;

  constructor(configService: ConfigService) {
    this.logTokens = configService.get<string>("NOTIFICATION_LOG_TOKENS") === "true";
    if (this.logTokens) {
      this.logger.warn(
        "NOTIFICATION_LOG_TOKENS=true: account tokens are written to the logs. Never enable this on a deployment.",
      );
    }
  }

  async sendVerificationEmail(email: string, rawToken: string): Promise<void> {
    this.report("Verification email", email, rawToken);
  }

  async sendPasswordResetEmail(email: string, rawToken: string): Promise<void> {
    this.report("Password reset email", email, rawToken);
  }

  async sendAccountExistsNotice(_email: string): Promise<void> {
    this.logger.log("[STUB NotificationPort] Account-exists notice not sent (no email provider)");
  }

  private report(kind: string, email: string, rawToken: string): void {
    this.logger.log(
      this.logTokens
        ? `[STUB NotificationPort] ${kind} for ${email}: token=${rawToken}`
        : `[STUB NotificationPort] ${kind} not sent (no email provider)`,
    );
  }
}
