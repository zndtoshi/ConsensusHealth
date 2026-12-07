/** Pure helpers for the privileged "Set user position" picker. UI-only; the server stays authoritative. */

export type HandleInputResult =
  | { ok: true; handle: string }
  | { ok: false; reason: "blank" | "invalid" };

const X_HANDLE = /^[A-Za-z0-9_]{1,15}$/;

function norm(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/^@+/, "");
}

/** Accept "@Handle", "handle", surrounding spaces; X rules: 1–15 of [A-Za-z0-9_]. Lower-cased. */
export function parseXHandleInput(raw: unknown): HandleInputResult {
  const trimmed = String(raw ?? "").trim().replace(/^@+/, "");
  if (!trimmed) return { ok: false, reason: "blank" };
  if (!X_HANDLE.test(trimmed)) return { ok: false, reason: "invalid" };
  return { ok: true, handle: trimmed.toLowerCase() };
}

type RosterAccount = { handle?: unknown; name?: unknown; x_user_id?: unknown; followers_count?: unknown };

/** The current question's roster row for a handle (or x_user_id), if any. */
export function findRosterAccount<T extends RosterAccount>(
  roster: readonly T[],
  handle: unknown,
  xUserId?: unknown
): T | null {
  const h = norm(handle);
  const id = String(xUserId ?? "").trim();
  for (const a of roster) {
    if (id && String(a?.x_user_id ?? "").trim() === id) return a;
  }
  for (const a of roster) {
    if (h && norm(a?.handle) === h) return a;
  }
  return null;
}

/**
 * Search the current question's FULL roster (before display filters) by handle or
 * name. One row per handle, biggest accounts first, then handle; excludes the
 * signed-in editor (self uses "Choose your position" from the graph).
 */
export function searchGalaxyRoster<T extends RosterAccount>(
  roster: readonly T[],
  query: unknown,
  opts: { excludeHandle?: unknown; limit?: number } = {}
): T[] {
  const q = String(query ?? "").trim().toLowerCase().replace(/^@+/, "");
  const exclude = norm(opts.excludeHandle);
  const seen = new Set<string>();
  const out: T[] = [];
  for (const a of roster) {
    const h = norm(a?.handle);
    if (!h || h === exclude || seen.has(h)) continue;
    seen.add(h);
    if (q && !h.includes(q) && !String(a?.name ?? "").toLowerCase().includes(q)) continue;
    out.push(a);
  }
  out.sort((a, b) => {
    const fa = Number(a?.followers_count) || 0;
    const fb = Number(b?.followers_count) || 0;
    if (fb !== fa) return fb - fa;
    const ha = norm(a?.handle);
    const hb = norm(b?.handle);
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });
  return out.slice(0, Math.max(0, opts.limit ?? 50));
}

/** Known follower count, or null — never fabricate 0 for unknown manual handles. */
export function knownFollowers(value: unknown): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Human error for admin stance API failures. */
export function adminStanceErrorMessage(status: number, code: unknown): string {
  const c = String(code ?? "");
  if (c === "proposal_stances_frozen") return "This question is a final locked snapshot; positions can no longer be changed.";
  if (c === "identity_privacy_deleted") return "This account was deleted for privacy and cannot be re-added.";
  if (c === "identity_removed") return "This account was removed from the website. Confirm the restore option to add it to this question.";
  if (c === "not_in_galaxy") return "This account has no position on this question. Use Add user.";
  if (c === "target_mismatch") return "The selected account changed. Reopen it and try again.";
  if (c === "identity_conflict") return "Another account on the site already uses this handle. Nothing was saved.";
  if (c === "legacy_identity_exists")
    return "An older manual entry already uses this handle. It can still be edited from the member list.";
  if (c === "identity_changed") return "The X account behind this handle changed. Look it up again.";
  if (c === "preview_required") return "Look the account up before adding it.";
  if (c === "use_own_position") return "Use “Choose your position” for your own account.";
  if (c === "busy_retry") return "This account is being changed by another request. Please try again.";
  if (c === "x_account_not_found") return "No X account exists with this handle.";
  if (c === "x_account_unavailable") return "This X account is suspended or otherwise unavailable.";
  if (c === "verification_rate_limited") return "X lookup is rate-limited right now. Nothing was saved; please wait and try again.";
  if (c === "verification_unavailable" || c === "verification_failed")
    return "X verification is temporarily unavailable. Nothing was saved; please try again.";
  if (c === "verification_not_configured") return "Adding new X accounts is not configured on this server.";
  if (c === "tweet_author_mismatch") return "This post was not published by this account.";
  if (c === "tweet_unavailable") return "This X post could not be found or is not publicly accessible.";
  if (c === "invalid_tweet_url") return "Enter a direct link to a post by this account.";
  if (c === "invalid_handle") return "Enter a valid X handle: 1–15 letters, numbers or _.";
  if (c === "invalid_stance") return "Choose a position first.";
  if (c === "target_required" || c === "target_handle_required") return "Enter a valid X handle.";
  if (status === 401 || status === 403 || c === "forbidden" || c === "forbidden_proposal")
    return "You are not allowed to set positions here.";
  if (status === 429) return "Too many changes in a short time. Wait a moment and try again.";
  return `Could not save (${c || status}). Try again.`;
}

/** Errors where retrying the same request later can succeed. */
export function isRetryableAdminError(code: unknown): boolean {
  return [
    "busy_retry",
    "verification_rate_limited",
    "verification_unavailable",
    "verification_failed",
  ].includes(String(code ?? ""));
}

/** Prefer the server's explanatory message; fall back to local wording. */
export function adminErrorText(status: number, data: { error?: unknown; message?: unknown } | null | undefined): string {
  const message = String(data?.message ?? "").trim();
  return message || adminStanceErrorMessage(status, data?.error);
}

/** Body for a verified Add (the optional post link is sent only when non-blank). */
export function buildAdminAddBody(input: {
  handle: string;
  expectedXUserId: string;
  stance: string;
  proposal: string;
  tweetUrl?: string | null;
  restoreRemoved?: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    mode: "add",
    handle: input.handle,
    expected_x_user_id: input.expectedXUserId,
    stance: input.stance,
    proposal: input.proposal,
  };
  const url = String(input.tweetUrl ?? "").trim();
  if (url) body.tweet_url = url;
  if (input.restoreRemoved === true) body.restore_removed = true;
  return body;
}

/** Human reason for a failed avatar capture (the add itself succeeded). */
export function avatarFailureText(reason: unknown): string {
  const r = String(reason ?? "");
  if (r === "no_profile_image") return "the account has no profile picture";
  if (r === "timeout") return "the download timed out";
  if (r === "too_large") return "the image is too large";
  if (r === "unsupported_type") return "the image type is not supported";
  if (r === "redirect_rejected") return "the image host redirected";
  if (r === "write_failed") return "it could not be stored";
  return "the download failed";
}
