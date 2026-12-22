import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRepositoryPort } from "../ports/user-repository.port";
import { runAccountAccess } from "./account-access";

const user = { id: "user-1", email: "ana@example.com", emailVerified: false };

describe("runAccountAccess", () => {
  let lines: string[];
  const users = {
    findByEmail: vi.fn(),
    markEmailVerified: vi.fn(),
    setPasswordResetToken: vi.fn(),
  };
  const listPending = vi.fn();

  function run(...args: string[]) {
    return runAccountAccess(args, {
      users: users as unknown as UserRepositoryPort,
      listPending,
      webBaseUrl: "https://web.example/",
      print: (line) => lines.push(line),
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    lines = [];
    users.findByEmail.mockImplementation((email: string) =>
      Promise.resolve(email === user.email ? user : null),
    );
  });

  it("lists the accounts waiting for activation", async () => {
    listPending.mockResolvedValue([
      { email: user.email, createdAt: new Date("2026-12-22T10:00:00Z") },
    ]);

    expect(await run("pending")).toBe(0);
    expect(lines).toEqual(["2026-12-22T10:00:00.000Z  ana@example.com"]);
  });

  it("activates exactly the requested account", async () => {
    expect(await run("activate", user.email)).toBe(0);
    expect(users.markEmailVerified).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(users.setPasswordResetToken).not.toHaveBeenCalled();
  });

  it("prints a working reset link and stores only the token hash", async () => {
    expect(await run("reset-link", user.email)).toBe(0);

    const token = /https:\/\/web\.example\/reset-password\?token=([\w-]+)/.exec(lines.join("\n"))?.[1];
    expect(token).toBeTruthy();
    const [id, storedHash, expiresAt] = users.setPasswordResetToken.mock.calls[0]!;
    expect(id).toBe("user-1");
    expect(storedHash).toBe(createHash("sha256").update(token!).digest("hex"));
    expect((expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(users.markEmailVerified).not.toHaveBeenCalled();
  });

  it("fails when the account disappears before the link is issued", async () => {
    users.findByEmail.mockResolvedValueOnce(user).mockResolvedValueOnce(null);

    expect(await run("reset-link", user.email)).toBe(1);
    expect(lines.join("\n")).toContain("No link was created");
  });

  it.each(["activate", "reset-link"])("%s changes nothing for an unknown email", async (command) => {
    expect(await run(command, "nadie@example.com")).toBe(1);
    expect(users.markEmailVerified).not.toHaveBeenCalled();
    expect(users.setPasswordResetToken).not.toHaveBeenCalled();
  });

  it.each([[[]], [["activate"]], [["reset-link"]], [["borrar", user.email]]])(
    "prints the usage and changes nothing for %j",
    async (args) => {
      expect(await run(...args)).toBe(1);
      expect(lines.join("\n")).toContain("pending");
      expect(users.markEmailVerified).not.toHaveBeenCalled();
      expect(users.setPasswordResetToken).not.toHaveBeenCalled();
    },
  );
});
