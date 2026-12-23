import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resolveClientIp } from "./client-ip";

const req = (headers: Record<string, unknown>, ip: unknown = "10.0.0.1") => ({ ip, headers });

describe("resolveClientIp", () => {
  beforeEach(() => vi.stubEnv("TRUSTED_PROXY_SECRET", "s3cret"));
  afterEach(() => vi.unstubAllEnvs());

  it("trusts the forwarded IP when the proxy secret matches", () => {
    expect(resolveClientIp(req({ "x-proxy-secret": "s3cret", "x-client-ip": " 1.2.3.4 " }))).toBe("1.2.3.4");
  });

  it("falls back to req.ip when the secret is wrong", () => {
    expect(resolveClientIp(req({ "x-proxy-secret": "nope", "x-client-ip": "1.2.3.4" }))).toBe("10.0.0.1");
  });

  it("ignores forwarded headers when no secret is configured", () => {
    vi.stubEnv("TRUSTED_PROXY_SECRET", undefined);
    expect(resolveClientIp(req({ "x-proxy-secret": "s3cret", "x-client-ip": "1.2.3.4" }))).toBe("10.0.0.1");
  });

  it("treats a whitespace-only secret as unset", () => {
    vi.stubEnv("TRUSTED_PROXY_SECRET", "   ");
    expect(resolveClientIp(req({ "x-proxy-secret": "   ", "x-client-ip": "1.2.3.4" }))).toBe("10.0.0.1");
  });

  it("matches a secret configured with surrounding whitespace", () => {
    vi.stubEnv("TRUSTED_PROXY_SECRET", " s3cret ");
    expect(resolveClientIp(req({ "x-proxy-secret": "s3cret", "x-client-ip": "1.2.3.4" }))).toBe("1.2.3.4");
  });

  it("falls back to req.ip when x-client-ip is missing", () => {
    expect(resolveClientIp(req({ "x-proxy-secret": "s3cret" }))).toBe("10.0.0.1");
  });

  it("ignores array-valued headers", () => {
    expect(resolveClientIp(req({ "x-proxy-secret": ["s3cret"], "x-client-ip": ["1.2.3.4"] }))).toBe("10.0.0.1");
  });

  it("ignores x-real-ip outside Railway, where any client can send it", () => {
    vi.stubEnv("RAILWAY_ENVIRONMENT_ID", undefined);
    expect(resolveClientIp(req({ "x-real-ip": "5.6.7.8" }))).toBe("10.0.0.1");
  });

  describe("on Railway", () => {
    beforeEach(() => vi.stubEnv("RAILWAY_ENVIRONMENT_ID", "env-1"));

    it.each(["5.6.7.8", "2001:db8::1"])("uses the visitor IP set by its edge (%s)", (ip) => {
      expect(resolveClientIp(req({ "x-real-ip": ip }))).toBe(ip);
    });

    it("still prefers the IP forwarded by the web with the proxy secret", () => {
      const headers = { "x-proxy-secret": "s3cret", "x-client-ip": "1.2.3.4", "x-real-ip": "5.6.7.8" };
      expect(resolveClientIp(req(headers))).toBe("1.2.3.4");
    });

    it("does not accept x-client-ip with a wrong secret", () => {
      const headers = { "x-proxy-secret": "nope", "x-client-ip": "1.2.3.4", "x-real-ip": "5.6.7.8" };
      expect(resolveClientIp(req(headers))).toBe("5.6.7.8");
    });

    it.each([undefined, "", "not-an-ip", ["5.6.7.8"]])("falls back to req.ip when x-real-ip is %j", (value) => {
      expect(resolveClientIp(req({ "x-real-ip": value }))).toBe("10.0.0.1");
    });
  });

  it("returns undefined when there is no usable req.ip", () => {
    expect(resolveClientIp({ headers: {} })).toBeUndefined();
  });
});
