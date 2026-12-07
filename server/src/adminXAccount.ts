/**
 * Provider-verified X account lookup for the privileged admin Add flow
 * (CH-ADMIN-VERIFIED-X-ADD).
 *
 * - Fixed origin https://api.twitterapi.io, GET /twitter/user/info?userName=…
 * - One deadline covers connect + headers + body (fetchBodyWithDeadline); the
 *   body is capped; redirects are never followed; no sleeps or retries (a 429
 *   returns immediately as rate_limited).
 * - Only the site's public profile fields are read from the payload; the rest is
 *   discarded and never logged or stored. Ids stay strings (snowflakes > 2^53).
 * - Account existence is NOT proof of a verified real-world identity.
 *
 * Strict-test fixtures (CONSENSUSHEALTH_E2E + X_OAUTH_MOCK, never production)
 * are used only when no fetch implementation is injected.
 */

import { isConsensusHealthE2E } from "./e2eMockIdentity.js";
import { extractProfileImageUrlFromUser } from "./avatarRecovery.js";
import { normalizeTwitterApiDate } from "./profileEnrichment.js";
import { parseJsonPreservingSnowflakeIds } from "./xUserId.js";
import {
  BodyTooLargeError,
  DeadlineExceededError,
  fetchBodyWithDeadline,
} from "./fetchWithDeadline.js";

export const X_ACCOUNT_LOOKUP_TIMEOUT_MS = 8_000;
export const X_ACCOUNT_LOOKUP_MAX_BYTES = 256_000;
const PROVIDER_ORIGIN = "https://api.twitterapi.io";
const MAX_NAME_CHARS = 100;
const MAX_BIO_CHARS = 400;
/** community_users.followers_count is INTEGER. */
export const MAX_STORED_FOLLOWERS = 2_147_483_647;

export type VerifiedXAccount = {
  /** Real numeric X user id, as a string. */
  x_user_id: string;
  /** Lowercase current handle. */
  handle: string;
  name: string | null;
  bio: string | null;
  /** Integer >= 0 when the provider reported it (0 is a real value); null = unavailable. */
  followers_count: number | null;
  account_created_at: string | null;
  /** Provider profile image URL on an allowed twimg host, highest resolution; else null. */
  avatar_url: string | null;
  protected: boolean;
};

export type XAccountLookupError =
  | "verification_not_configured"
  | "verification_unavailable"
  | "verification_rate_limited"
  | "x_account_not_found"
  | "x_account_unavailable"
  | "identity_conflict";

export type XAccountLookupResult =
  | { ok: true; account: VerifiedXAccount }
  | { ok: false; error: XAccountLookupError; retryAfterMs?: number | null; reason?: string };

export const X_ACCOUNT_ERROR_STATUS: Record<XAccountLookupError, number> = {
  verification_not_configured: 503,
  verification_unavailable: 503,
  verification_rate_limited: 503,
  x_account_not_found: 404,
  x_account_unavailable: 409,
  identity_conflict: 409,
};

export const X_ACCOUNT_ERROR_MESSAGES: Record<XAccountLookupError, string> = {
  verification_not_configured: "Adding new X accounts is not configured on this server.",
  verification_unavailable: "X account lookup is temporarily unavailable. Nothing was saved; please try again.",
  verification_rate_limited: "X account lookup is rate-limited right now. Nothing was saved; please wait and try again.",
  x_account_not_found: "No X account exists with this handle.",
  x_account_unavailable: "This X account is suspended or otherwise unavailable.",
  identity_conflict: "X returned a different account for this handle. Nothing was saved.",
};

function normHandle(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "");
}

export function isValidXHandle(handle: string): boolean {
  return /^[a-z0-9_]{1,15}$/.test(handle);
}

function cleanText(value: unknown, maxChars: number): string | null {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

/** Map the provider user object to the site's public profile fields (or null if unusable). */
export function mapProviderUser(
  user: Record<string, unknown>,
  requestedHandle: string
): XAccountLookupResult {
  if (user.unavailable === true) {
    return { ok: false, error: "x_account_unavailable", reason: "provider_unavailable" };
  }
  const rawId = user.id;
  const id = typeof rawId === "string" ? rawId.trim() : typeof rawId === "bigint" ? rawId.toString() : "";
  if (!/^\d{1,30}$/.test(id)) return { ok: false, error: "identity_conflict", reason: "non_numeric_id" };
  const handle = normHandle(user.userName ?? user.username);
  if (!isValidXHandle(handle) || handle !== requestedHandle) {
    return { ok: false, error: "identity_conflict", reason: "handle_mismatch" };
  }
  const followersRaw = user.followers;
  // 0 is a real value; anything non-integer, negative or beyond the storage
  // column (INTEGER) is treated as unavailable, never written.
  const followers =
    typeof followersRaw === "number" &&
    Number.isInteger(followersRaw) &&
    followersRaw >= 0 &&
    followersRaw <= MAX_STORED_FOLLOWERS
      ? followersRaw
      : null;
  const bioSource =
    (user.profile_bio as { description?: unknown } | undefined)?.description ?? user.description ?? null;
  return {
    ok: true,
    account: {
      x_user_id: id,
      handle,
      name: cleanText(user.name, MAX_NAME_CHARS),
      bio: cleanText(bioSource, MAX_BIO_CHARS),
      followers_count: followers,
      account_created_at: normalizeTwitterApiDate(user.createdAt ?? null),
      avatar_url: extractProfileImageUrlFromUser({ profilePicture: user.profilePicture }),
      protected: user.protected === true,
    },
  };
}

/** Deterministic 19-digit fixture id for strict-test handles. */
function fixtureId(handle: string): string {
  let h = 1469598103934665603n;
  for (const ch of handle) {
    h ^= BigInt(ch.charCodeAt(0));
    h = (h * 1099511628211n) % 10n ** 18n;
  }
  return `1${h.toString().padStart(18, "0")}`;
}

/**
 * Strict-test provider fixtures. Handles ending in a control suffix exercise
 * failures; every other handle resolves to a deterministic account.
 */
export function e2eFixtureAccount(handle: string): XAccountLookupResult {
  if (handle.endsWith("_nf")) return { ok: false, error: "x_account_not_found" };
  if (handle.endsWith("_sus")) return { ok: false, error: "x_account_unavailable" };
  if (handle.endsWith("_rl")) return { ok: false, error: "verification_rate_limited", retryAfterMs: 30_000 };
  if (handle.endsWith("_down")) return { ok: false, error: "verification_unavailable", reason: "fixture" };
  const zero = handle.endsWith("_zero");
  const noFollowers = handle.endsWith("_nofol");
  return {
    ok: true,
    account: {
      x_user_id: fixtureId(handle),
      handle,
      name: `Fixture ${handle}`,
      bio: `Public bio of @${handle}`,
      followers_count: zero ? 0 : noFollowers ? null : 4321,
      account_created_at: "2015-03-04T05:06:07.000Z",
      avatar_url: handle.endsWith("_noimg")
        ? null
        : `https://pbs.twimg.com/profile_images/e2e/${handle}.png`,
      protected: false,
    },
  };
}

export async function resolveXAccountForAdmin(
  rawHandle: unknown,
  opts: { apiKey: string; fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number }
): Promise<XAccountLookupResult> {
  const handle = normHandle(rawHandle);
  if (!isValidXHandle(handle)) return { ok: false, error: "identity_conflict", reason: "invalid_handle" };
  if (!opts.fetchImpl && isConsensusHealthE2E(process.env)) return e2eFixtureAccount(handle);
  const apiKey = String(opts.apiKey ?? "").trim();
  if (!apiKey) return { ok: false, error: "verification_not_configured" };

  const url = new URL("/twitter/user/info", PROVIDER_ORIGIN);
  url.searchParams.set("userName", handle);
  let res;
  try {
    res = await fetchBodyWithDeadline(
      opts.fetchImpl ?? fetch,
      url.toString(),
      { method: "GET", headers: { "X-API-Key": apiKey, accept: "application/json" } },
      {
        timeoutMs: opts.timeoutMs ?? X_ACCOUNT_LOOKUP_TIMEOUT_MS,
        maxBytes: X_ACCOUNT_LOOKUP_MAX_BYTES,
        signal: opts.signal,
      }
    );
  } catch (err) {
    if (err instanceof DeadlineExceededError) return { ok: false, error: "verification_unavailable", reason: "timeout" };
    if (err instanceof BodyTooLargeError) return { ok: false, error: "verification_unavailable", reason: "too_large" };
    return { ok: false, error: "verification_unavailable", reason: "network" };
  }
  if (res.status === 429) {
    const sec = Number(res.headers.get("retry-after"));
    return {
      ok: false,
      error: "verification_rate_limited",
      retryAfterMs: Number.isFinite(sec) && sec > 0 ? Math.round(sec * 1000) : null,
    };
  }
  if (res.status >= 300 && res.status < 400) return { ok: false, error: "verification_unavailable", reason: "redirect" };
  if (res.status === 401 || res.status === 403) {
    return { ok: false, error: "verification_unavailable", reason: "provider_auth_failed" };
  }
  if (!res.ok) return { ok: false, error: "verification_unavailable", reason: `status_${res.status}` };

  let json: Record<string, unknown>;
  try {
    json = parseJsonPreservingSnowflakeIds(Buffer.from(res.bytes).toString("utf8")) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "verification_unavailable", reason: "malformed" };
  }
  if (!json || typeof json !== "object") return { ok: false, error: "verification_unavailable", reason: "malformed" };
  const status = String(json.status ?? "").toLowerCase();
  const msg = String(json.msg ?? json.message ?? "").toLowerCase();
  if (status === "error") {
    if (msg.includes("not found")) return { ok: false, error: "x_account_not_found" };
    return { ok: false, error: "verification_unavailable", reason: "provider_error" };
  }
  const data = json.data;
  if (status !== "success" || !data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "verification_unavailable", reason: "malformed" };
  }
  return mapProviderUser(data as Record<string, unknown>, handle);
}
