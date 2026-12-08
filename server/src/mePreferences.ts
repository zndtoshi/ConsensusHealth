/**
 * Signed-in account presentation preferences (POST /api/me/preferences).
 *
 * Partial updates: a field omitted from the request keeps its stored value, so
 * saving one preference never resets another. `cloud_titles_seen` is monotonic
 * (it can only be set, never cleared) and must name the session's own account,
 * so a late save from a previous sign-in can never mark a different account.
 */
import type { Pool } from "pg";

export type PreferenceUpdate = {
  equalAvatarSize?: boolean;
  cloudTitlesSeen?: true;
};

export type PreferenceParse =
  | { ok: true; update: PreferenceUpdate }
  | { ok: false; status: 400 | 409; error: "invalid_preferences" | "account_mismatch" };

export type StoredPreferences = {
  x_user_id: string;
  equal_avatar_size: boolean;
  cloud_titles_seen: boolean;
};

export function parsePreferenceUpdate(body: unknown, sessionXUserId: string): PreferenceParse {
  const b = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const update: PreferenceUpdate = {};
  if ("equal_avatar_size" in b) {
    // Existing clients always send this field; keep its historical truthiness.
    update.equalAvatarSize = Boolean(b.equal_avatar_size);
  }
  if ("cloud_titles_seen" in b) {
    if (b.cloud_titles_seen !== true) return { ok: false, status: 400, error: "invalid_preferences" };
    if (String(b.x_user_id ?? "").trim() !== String(sessionXUserId).trim()) {
      return { ok: false, status: 409, error: "account_mismatch" };
    }
    update.cloudTitlesSeen = true;
  }
  if (update.equalAvatarSize === undefined && update.cloudTitlesSeen === undefined) {
    return { ok: false, status: 400, error: "invalid_preferences" };
  }
  return { ok: true, update };
}

export async function ensurePreferenceColumns(pool: Pick<Pool, "query">): Promise<void> {
  // Additive and idempotent; existing accounts default to "not seen" (NULL).
  await pool.query(`ALTER TABLE community_users ADD COLUMN IF NOT EXISTS cloud_titles_seen_at TIMESTAMPTZ;`);
}

/** Apply a parsed update to the signed-in account's own row. Null when the row is missing. */
export async function applyPreferenceUpdate(
  pool: Pick<Pool, "query">,
  xUserId: string,
  update: PreferenceUpdate
): Promise<StoredPreferences | null> {
  const result = await pool.query(
    `
    UPDATE community_users
    SET equal_avatar_size = CASE WHEN $2::boolean IS NULL THEN equal_avatar_size ELSE $2::boolean END,
        cloud_titles_seen_at = CASE WHEN $3::boolean THEN COALESCE(cloud_titles_seen_at, NOW()) ELSE cloud_titles_seen_at END,
        updated_at = NOW()
    WHERE x_user_id = $1
    RETURNING x_user_id, COALESCE(equal_avatar_size, FALSE) AS equal_avatar_size,
              (cloud_titles_seen_at IS NOT NULL) AS cloud_titles_seen
    `,
    [xUserId, update.equalAvatarSize ?? null, update.cloudTitlesSeen === true]
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    x_user_id: String(row.x_user_id),
    equal_avatar_size: Boolean(row.equal_avatar_size),
    cloud_titles_seen: Boolean(row.cloud_titles_seen),
  };
}
