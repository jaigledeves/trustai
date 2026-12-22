/**
 * Operator command for a deployment without an email provider: gives access
 * to accounts without writing any token to the server logs.
 *
 *   pnpm --filter @trustai/api account pending
 *   pnpm --filter @trustai/api account activate <email>
 *   pnpm --filter @trustai/api account reset-link <email>
 *
 * It talks to the database in DATABASE_URL, so access to that credential is
 * what authorizes it. `reset-link` prints a one-time link on this terminal
 * only; hand it to the account owner through a trusted channel.
 */
import { PrismaService } from "../adapters/prisma/prisma.service";
import { PrismaUserRepository } from "../adapters/prisma/user.repository";
import { ForgotPasswordUseCase } from "../application/auth/forgot-password.use-case";
import type { UserRepositoryPort } from "../ports/user-repository.port";

const USAGE = [
  "Usage:",
  "  account pending              List the accounts waiting for activation",
  "  account activate <email>     Activate an account; its password stays the same.",
  "                               Registration does not prove who owns the email: confirm it first",
  "  account reset-link <email>   Print a one-time link (24 h) to set a new password",
].join("\n");

export interface AccountAccessDeps {
  users: UserRepositoryPort;
  listPending: () => Promise<{ email: string; createdAt: Date }[]>;
  webBaseUrl: string;
  print: (line: string) => void;
}

/** Runs one command and returns the process exit code. */
export async function runAccountAccess(
  args: readonly string[],
  { users, listPending, webBaseUrl, print }: AccountAccessDeps,
): Promise<number> {
  const [command, email] = args;

  if (command === "pending") {
    const accounts = await listPending();
    if (accounts.length === 0) print("No accounts are waiting for activation.");
    for (const account of accounts) print(`${account.createdAt.toISOString()}  ${account.email}`);
    return 0;
  }

  if ((command !== "activate" && command !== "reset-link") || !email) {
    print(USAGE);
    return 1;
  }

  const user = await users.findByEmail(email);
  if (!user) {
    print(`No account exists for ${email}.`);
    return 1;
  }

  if (command === "activate") {
    await users.markEmailVerified(user.id);
    print(`Account activated: ${email}`);
    return 0;
  }

  // Same use case as POST /auth/forgot-password, so the token rules (hash
  // only in the database, expiry, single use) live in one place.
  let linkPrinted = false;
  const forgotPassword = new ForgotPasswordUseCase(users, {
    sendPasswordResetEmail: async (_email, rawToken) => {
      linkPrinted = true;
      print(new URL(`/reset-password?token=${rawToken}`, webBaseUrl).toString());
    },
    sendVerificationEmail: async () => {},
    sendAccountExistsNotice: async () => {},
  });
  await forgotPassword.execute(email);
  if (!linkPrinted) {
    print("No link was created. Check the account and try again.");
    return 1;
  }
  return 0;
}

async function main(): Promise<number> {
  const prisma = new PrismaService();
  try {
    return await runAccountAccess(process.argv.slice(2), {
      users: new PrismaUserRepository(prisma),
      listPending: () =>
        prisma.user.findMany({
          where: { emailVerified: false },
          select: { email: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
      webBaseUrl: process.env["WEB_BASE_URL"] ?? "http://localhost:3100",
      print: (line) => console.log(line),
    });
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    },
  );
}
