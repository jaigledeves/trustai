import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

export const PROXY_SECRET_HEADER = "x-proxy-secret";
export const CLIENT_IP_HEADER = "x-client-ip";
const RAILWAY_CLIENT_IP_HEADER = "x-real-ip";
/** Longest textual IP: an IPv6 address with an embedded IPv4 suffix. */
const MAX_IP_LENGTH = 45;

/**
 * Client IP for rate limiting. The web reaches the API from its hosting
 * egress IP, so its server forwards the real client IP in `x-client-ip`;
 * that value is trusted ONLY when `x-proxy-secret` matches
 * `TRUSTED_PROXY_SECRET`. Array-valued headers are treated as untrusted.
 *
 * Browsers call public verification directly. On Railway the connection IP is
 * then its proxy's, shared by every visitor, so the visitor comes from
 * `x-real-ip`, which Railway's edge overwrites. Anywhere else a client could
 * forge that header, so it counts only when Railway's own
 * `RAILWAY_ENVIRONMENT_ID` is present.
 */
export function resolveClientIp(req: Record<string, unknown>): string | undefined {
  const headers = (req["headers"] ?? {}) as Record<string, unknown>;
  const secret = process.env["TRUSTED_PROXY_SECRET"]?.trim();
  const presented = headers[PROXY_SECRET_HEADER];
  const forwarded = headers[CLIENT_IP_HEADER];
  if (secret && typeof presented === "string" && typeof forwarded === "string") {
    const ip = forwarded.trim();
    const a = Buffer.from(presented);
    const b = Buffer.from(secret);
    if (ip !== "" && ip.length <= MAX_IP_LENGTH && a.length === b.length && timingSafeEqual(a, b)) {
      return ip;
    }
  }
  const visitorIp = headers[RAILWAY_CLIENT_IP_HEADER];
  if (process.env["RAILWAY_ENVIRONMENT_ID"] && typeof visitorIp === "string" && isIP(visitorIp)) {
    return visitorIp;
  }
  const ip = req["ip"];
  return typeof ip === "string" && ip !== "" ? ip : undefined;
}
