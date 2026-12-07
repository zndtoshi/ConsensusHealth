/**
 * Galaxy-scoped membership state (CH-ADMIN-VERIFIED-X-ADD).
 *
 * 1. proposal_stance_removals — append-only audit of "remove from this galaxy":
 *    the removed stance plus a snapshot of that question's explanation. The
 *    canonical stance (and, via FK cascade, its explanation) is deleted; the
 *    account, profile, avatar, other questions and ALL history rows are kept.
 *    Removal is not a ban (owner R1): an explicit fresh self-stance or a verified
 *    admin Add returns the account. History-only public readers apply
 *    CURRENT_MEMBER_SQL so every public number agrees with the roster.
 *
 * 2. moderation_restorations — explicit, per-galaxy restoration of an account
 *    hidden by the old site-wide moderation removal (removed_community_users).
 *    The moderation record itself stays ACTIVE: it still hides the account (and
 *    its seed entry) everywhere else, including hidden answers that already exist
 *    in other questions. Only (x_user_id, proposal_id) pairs listed here are
 *    exempt, and only for database rows. Privacy suppression always wins and is
 *    applied independently. Created only by a confirmed verified admin Add; never
 *    by reload, login, profile refresh or identity merge. A repeated site-wide
 *    moderation removal deletes these rows (re-bans everywhere).
 *
 * Both tables: idempotent DDL at boot, outside the version-gated migration; no
 * backfill; FK cascade on community_users (privacy deletion erases them).
 */

import type { Pool, PoolClient } from "pg";

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

export async function ensureGalaxyMembershipTables(db: Queryable): Promise<void> {
  await db.query(`
    CREATE TABLE IF NOT EXISTS proposal_stance_removals (
      id BIGSERIAL PRIMARY KEY,
      x_user_id TEXT NOT NULL REFERENCES community_users(x_user_id) ON DELETE CASCADE,
      proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
      removed_stance TEXT NOT NULL CHECK (removed_stance IN ('against','neutral','approve')),
      removed_explanation JSONB NULL,
      removed_by TEXT NOT NULL,
      removed_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query(
    `CREATE INDEX IF NOT EXISTS idx_proposal_stance_removals_lookup
     ON proposal_stance_removals (proposal_id, x_user_id, removed_at DESC)`
  );
  await db.query(
    `CREATE INDEX IF NOT EXISTS idx_proposal_stance_removals_user
     ON proposal_stance_removals (x_user_id)`
  );
  await db.query(`
    CREATE TABLE IF NOT EXISTS moderation_restorations (
      x_user_id TEXT NOT NULL REFERENCES community_users(x_user_id) ON DELETE CASCADE,
      proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
      restored_by TEXT NOT NULL,
      restored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (x_user_id, proposal_id)
    )
  `);
}

/**
 * Current-membership predicate for history-only public readers: a history row
 * is shown/counted only while the account still has a current answer for that
 * question. No-op for data never touched by a galaxy removal.
 */
export function currentMemberSql(alias: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error("unsafe alias");
  return `EXISTS (SELECT 1 FROM user_proposal_stances gm_ups
    WHERE gm_ups.x_user_id = ${alias}.x_user_id AND gm_ups.proposal_id = ${alias}.proposal_id)`;
}

function safeExpr(expr: string): string {
  if (!/^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$/i.test(expr)) throw new Error("unsafe SQL expression");
  return expr;
}

/**
 * Not hidden by the site-wide moderation removal for this question: either no
 * removed_community_users record matches the account (by id, or by its current
 * handle), or the account was explicitly restored for this question. Same rule
 * as the roster's filterOutRemovedCommunityUsers + restoration exemption, so
 * every public reader (roster, totals, overview, intro, history, playback)
 * agrees. Privacy suppression is separate and always applies.
 */
export function moderationVisibleSql(userIdExpr: string, proposalIdExpr: string): string {
  const u = safeExpr(userIdExpr);
  const p = safeExpr(proposalIdExpr);
  return `NOT (
    EXISTS (
      SELECT 1 FROM removed_community_users mv_rcu
      LEFT JOIN community_users mv_cu ON mv_cu.x_user_id = ${u}
      WHERE mv_rcu.x_user_id = ${u}
         OR (mv_rcu.handle IS NOT NULL AND length(trim(mv_rcu.handle)) > 0
             AND lower(mv_rcu.handle) = lower(coalesce(mv_cu.handle, '')))
    )
    AND NOT EXISTS (
      SELECT 1 FROM moderation_restorations mv_mr
      WHERE mv_mr.x_user_id = ${u} AND mv_mr.proposal_id = ${p}
    )
  )`;
}

/** History row is public: the account is a current member AND not moderation-hidden there. */
export function publicHistoryRowSql(alias: string): string {
  return `(${currentMemberSql(alias)} AND ${moderationVisibleSql(`${alias}.x_user_id`, `${alias}.proposal_id`)})`;
}

export type GalaxyRemovalResult =
  | { removed: true; stance: string }
  | { removed: false; reason: "not_in_galaxy" };

/**
 * Remove one account's current answer for one question. Call inside a
 * transaction that already holds the identity lock. Writes the audit row, then
 * deletes the explanation and the stance. Repeat → no-op, no second audit row.
 */
export async function removeFromGalaxy(
  client: Pick<PoolClient, "query">,
  args: { xUserId: string; proposalId: string; removedBy: string }
): Promise<GalaxyRemovalResult> {
  const cur = await client.query(
    `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2 FOR UPDATE`,
    [args.xUserId, args.proposalId]
  );
  const stance = cur.rows[0]?.stance as string | undefined;
  if (!stance) return { removed: false, reason: "not_in_galaxy" };
  const exp = await client.query(
    `SELECT to_jsonb(e) - 'x_user_id' AS snapshot
     FROM user_proposal_stance_explanations e
     WHERE e.x_user_id = $1 AND e.proposal_id = $2`,
    [args.xUserId, args.proposalId]
  );
  await client.query(
    `INSERT INTO proposal_stance_removals (x_user_id, proposal_id, removed_stance, removed_explanation, removed_by)
     VALUES ($1, $2, $3, $4::jsonb, $5)`,
    [args.xUserId, args.proposalId, stance, exp.rows[0]?.snapshot ?? null, args.removedBy]
  );
  await client.query(
    `DELETE FROM user_proposal_stance_explanations WHERE x_user_id = $1 AND proposal_id = $2`,
    [args.xUserId, args.proposalId]
  );
  await client.query(`DELETE FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2`, [
    args.xUserId,
    args.proposalId,
  ]);
  return { removed: true, stance };
}

/** Latest galaxy removal time for this account/question, or null. */
export async function latestGalaxyRemoval(
  db: Queryable,
  xUserId: string,
  proposalId: string
): Promise<{ removed_at: string } | null> {
  const r = await db.query(
    `SELECT removed_at FROM proposal_stance_removals
     WHERE x_user_id = $1 AND proposal_id = $2
     ORDER BY removed_at DESC, id DESC LIMIT 1`,
    [xUserId, proposalId]
  );
  const at = r.rows[0]?.removed_at;
  return at ? { removed_at: new Date(at as string).toISOString() } : null;
}

/** Explicit per-galaxy moderation restoration (inside the add transaction). */
export async function restoreModerationForProposal(
  client: Pick<PoolClient, "query">,
  args: { xUserId: string; proposalId: string; restoredBy: string }
): Promise<void> {
  await client.query(
    `INSERT INTO moderation_restorations (x_user_id, proposal_id, restored_by)
     VALUES ($1, $2, $3)
     ON CONFLICT (x_user_id, proposal_id) DO UPDATE SET restored_by = EXCLUDED.restored_by, restored_at = now()`,
    [args.xUserId, args.proposalId, args.restoredBy]
  );
}

/**
 * A deliberate self-stance by an account an admin has explicitly restored in at
 * least one galaxy enrolls it in THIS galaxy too (Revision 4 correction 1).
 * Answers it gave earlier in other questions stay hidden — no restoration is
 * created for them. Accounts never restored are unaffected (moderation stays a
 * site-wide ban). Called inside the user's stance-write transaction.
 */
export async function enrollRestoredAccountOnSelfStance(
  client: Pick<PoolClient, "query">,
  xUserId: string,
  proposalId: string
): Promise<void> {
  await client.query(
    `INSERT INTO moderation_restorations (x_user_id, proposal_id, restored_by)
     SELECT $1, $2, 'self'
     WHERE EXISTS (SELECT 1 FROM moderation_restorations WHERE x_user_id = $1)
     ON CONFLICT (x_user_id, proposal_id) DO NOTHING`,
    [xUserId, proposalId]
  );
}

export async function isModerationRestored(db: Queryable, xUserId: string, proposalId: string): Promise<boolean> {
  const r = await db.query(
    `SELECT 1 FROM moderation_restorations WHERE x_user_id = $1 AND proposal_id = $2 LIMIT 1`,
    [xUserId, proposalId]
  );
  return (r.rowCount ?? r.rows.length) > 0;
}

/** x_user_ids explicitly restored for this question (database rows only). */
export async function loadModerationRestoredIds(db: Queryable, proposalId: string): Promise<Set<string>> {
  try {
    const r = await db.query(`SELECT x_user_id FROM moderation_restorations WHERE proposal_id = $1`, [proposalId]);
    return new Set(r.rows.map((row) => String((row as { x_user_id: unknown }).x_user_id)));
  } catch (err) {
    // Older schema (table not created yet): nothing is restored.
    if (String((err as { code?: unknown })?.code ?? "") === "42P01") return new Set();
    throw err;
  }
}
