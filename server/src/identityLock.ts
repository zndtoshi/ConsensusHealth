/**
 * Shared transaction-scoped identity lock (CH-ADMIN-VERIFIED-X-ADD).
 *
 * Admin add, admin member edit, profile refresh, galaxy removal, the site-wide
 * moderation removal and privacy deletion all take this lock on the identity
 * keys they touch, at the start of their transaction. Under READ COMMITTED every
 * statement after the lock sees everything committed before it was granted, so a
 * tombstone/removal guard run after the lock is authoritative: two such
 * transactions on the same account are strictly ordered.
 *
 * Keys: `h:<lower handle>` and `id:<x_user_id>`, hashed with hashtextextended,
 * acquired in a fixed order (all handle keys, then all id keys, each sorted) so
 * two transactions cannot deadlock on initial keys. Keys discovered later
 * (`lockLateIdentityKeys`) use try-lock and fail fast with IdentityBusyError.
 * `SET LOCAL lock_timeout` bounds waiting.
 */

import type { PoolClient } from "pg";

export class IdentityBusyError extends Error {
  status = 503;
  code = "busy_retry" as const;
  constructor() {
    super("identity is being changed by another request");
    this.name = "IdentityBusyError";
  }
}

type Queryable = Pick<PoolClient, "query">;

function normHandle(v: unknown): string {
  return String(v ?? "").trim().toLowerCase().replace(/^@+/, "");
}

export function identityLockKeys(target: { ids?: unknown[]; handles?: unknown[] }): string[] {
  const handles = [...new Set((target.handles ?? []).map(normHandle).filter(Boolean))].sort();
  const ids = [...new Set((target.ids ?? []).map((v) => String(v ?? "").trim()).filter(Boolean))].sort();
  return [...handles.map((h) => `h:${h}`), ...ids.map((i) => `id:${i}`)];
}

function isLockTimeout(err: unknown): boolean {
  return String((err as { code?: unknown })?.code ?? "") === "55P03";
}

/** Acquire the initial keys (blocking, bounded by lock_timeout) in a fixed order. */
export async function lockIdentityKeys(
  client: Queryable,
  target: { ids?: unknown[]; handles?: unknown[] },
  opts: { lockTimeoutMs?: number } = {}
): Promise<string[]> {
  const keys = identityLockKeys(target);
  await client.query(`SET LOCAL lock_timeout = '${Math.max(1, Math.round(opts.lockTimeoutMs ?? 3000))}ms'`);
  try {
    for (const key of keys) {
      await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [key]);
    }
  } catch (err) {
    if (isLockTimeout(err)) throw new IdentityBusyError();
    throw err;
  }
  return keys;
}

/** Keys found only after the initial lock: try-lock, never wait (no deadlock). */
export async function lockLateIdentityKeys(
  client: Queryable,
  held: string[],
  target: { ids?: unknown[]; handles?: unknown[] }
): Promise<string[]> {
  const extra = identityLockKeys(target).filter((k) => !held.includes(k));
  for (const key of extra) {
    const r = await client.query("SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS ok", [key]);
    if (!r.rows[0]?.ok) throw new IdentityBusyError();
    held.push(key);
  }
  return held;
}
