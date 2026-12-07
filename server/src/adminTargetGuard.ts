/**
 * Admin stance-write guard: an identity deleted for privacy (privacy_suppressions
 * tombstone) or removed by moderation (removed_community_users) must not be
 * re-created or silently written by the admin "Set user position" tool.
 *
 * Read-only; matches ANY supplied or resolved handle / X user id so alternate
 * inputs (handle vs id, manual:<handle>) cannot bypass it. Tombstones and removal
 * rows are never modified here.
 */
import type { Pool, PoolClient } from "pg";

export type AdminTargetBlock = "privacy_deleted" | "removed";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

function normHandle(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/^@+/, "");
}

function cleanTarget(target: { handles: unknown[]; xUserIds: unknown[] }) {
  return {
    handles: [...new Set(target.handles.map(normHandle).filter(Boolean))],
    ids: [...new Set(target.xUserIds.map((v) => String(v ?? "").trim()).filter(Boolean))],
  };
}

/** Privacy deletion tombstone for any supplied handle / id. Always wins. */
export async function isPrivacySuppressedTarget(
  db: Queryable,
  target: { handles: unknown[]; xUserIds: unknown[] }
): Promise<boolean> {
  const { handles, ids } = cleanTarget(target);
  if (!handles.length && !ids.length) return false;
  const r = await db.query(
    `SELECT 1 FROM privacy_suppressions
     WHERE x_user_id = ANY($1::text[]) OR handle_normalized = ANY($2::text[])
     LIMIT 1`,
    [ids, handles]
  );
  return (r.rowCount ?? r.rows.length) > 0;
}

export type ModerationRecord = {
  id: number;
  handle: string | null;
  x_user_id: string | null;
  removed_at: string;
};

/** Site-wide moderation removal records matching any supplied handle / id. */
export async function findModerationRecords(
  db: Queryable,
  target: { handles: unknown[]; xUserIds: unknown[] }
): Promise<ModerationRecord[]> {
  const { handles, ids } = cleanTarget(target);
  if (!handles.length && !ids.length) return [];
  const r = await db.query(
    `SELECT id, handle, x_user_id, removed_at FROM removed_community_users
     WHERE x_user_id = ANY($1::text[]) OR lower(coalesce(handle, '')) = ANY($2::text[])
     ORDER BY removed_at DESC, id DESC`,
    [ids, handles]
  );
  return r.rows.map((row) => ({
    id: Number(row.id),
    handle: row.handle != null ? normHandle(row.handle) || null : null,
    x_user_id: row.x_user_id != null ? String(row.x_user_id).trim() || null : null,
    removed_at: new Date(row.removed_at as string).toISOString(),
  }));
}

/**
 * A moderation record may be restored for a verified account only when it
 * unambiguously names that account: its numeric id IS the verified id (the
 * account may have been renamed since), or it has no numeric id and its handle
 * is the verified handle. A record with another NUMERIC id is a different X
 * account that once used this handle — never restorable here (fail closed).
 */
export function isRestorableModerationRecord(
  record: Pick<ModerationRecord, "handle" | "x_user_id">,
  verified: { x_user_id: string; handle: string }
): boolean {
  const id = record.x_user_id;
  if (id && /^\d+$/.test(id)) return id === verified.x_user_id;
  return Boolean(record.handle) && record.handle === normHandle(verified.handle);
}

export async function findBlockedAdminTarget(
  db: Queryable,
  target: { handles: unknown[]; xUserIds: unknown[] }
): Promise<AdminTargetBlock | null> {
  const handles = [...new Set(target.handles.map(normHandle).filter(Boolean))];
  const ids = [...new Set(target.xUserIds.map((v) => String(v ?? "").trim()).filter(Boolean))];
  if (!handles.length && !ids.length) return null;
  const suppressed = await db.query(
    `SELECT 1 FROM privacy_suppressions
     WHERE x_user_id = ANY($1::text[]) OR handle_normalized = ANY($2::text[])
     LIMIT 1`,
    [ids, handles]
  );
  if ((suppressed.rowCount ?? suppressed.rows.length) > 0) return "privacy_deleted";
  const removed = await db.query(
    `SELECT 1 FROM removed_community_users
     WHERE x_user_id = ANY($1::text[]) OR lower(coalesce(handle, '')) = ANY($2::text[])
     LIMIT 1`,
    [ids, handles]
  );
  if ((removed.rowCount ?? removed.rows.length) > 0) return "removed";
  return null;
}
