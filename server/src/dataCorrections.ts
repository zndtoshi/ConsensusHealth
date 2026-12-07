/**
 * One-shot, owner-authorized targeted data corrections applied at boot
 * (CH-ADMIN-VERIFIED-X-ADD Revision 5).
 *
 * Each correction runs at most once per database: its key is recorded in
 * `schema_migrations` in the same transaction as the outcome (applied OR
 * skipped), so later boots never replay it and can never undo a later removal
 * or deletion. A boot-time advisory lock serialises concurrent instance boots;
 * the shared identity lock orders it with admin writes and deletions.
 *
 * Fail closed: the exact numeric id must exist with the exact handle; privacy
 * suppression always wins; a moderation record must unambiguously name this
 * account (it is then restored for the ONE question only — the record itself
 * stays active, so the seed entry and other questions stay hidden); an earlier
 * galaxy removal or a DIFFERENT existing answer for the question is never
 * overwritten, while the SAME existing (hidden) answer is only made visible.
 * Profiles, other questions, explanations and other users are never touched.
 * Final-question API gates are unchanged (this is not a general bypass).
 */

import type { Pool, PoolClient } from "pg";
import type { StanceValue } from "./stanceHistory.js";
import { findModerationRecords, isPrivacySuppressedTarget, isRestorableModerationRecord } from "./adminTargetGuard.js";
import { lockIdentityKeys } from "./identityLock.js";
import { restoreModerationForProposal } from "./galaxyMembership.js";

export type TargetedStanceCorrection = {
  /** Stable key; recorded once as `data-correction:<id>`. */
  id: string;
  xUserId: string;
  handle: string;
  proposalId: string;
  stance: StanceValue;
};

/** Owner request 2026-12-07: @oomahq back on the BIP110 approve side. */
export const RESTORE_OOMAHQ_BIP110: TargetedStanceCorrection = {
  id: "2026-12-07-restore-oomahq-bip110",
  xUserId: "1861017169158410240",
  handle: "oomahq",
  proposalId: "bip110",
  stance: "approve",
};

export const TARGETED_DATA_CORRECTIONS: readonly TargetedStanceCorrection[] = [RESTORE_OOMAHQ_BIP110];

export type CorrectionOutcome =
  | "applied"
  /** The exact answer already existed (hidden): made visible, no new history. */
  | "applied_existing_stance"
  | "already_recorded"
  | "skipped_target_missing"
  | "skipped_handle_mismatch"
  | "skipped_privacy_deleted"
  | "skipped_moderation_ambiguous"
  | "skipped_previously_removed"
  | "skipped_stance_conflict";

export type UpsertForCorrection = (
  client: PoolClient,
  args: {
    xUserId: string;
    handle: string;
    name: null;
    avatarUrl: null;
    followersCount: null;
    stance: StanceValue;
    changedBy: "system";
    proposalId: string;
  }
) => Promise<unknown>;

const BOOT_LOCK_KEY = "data-corrections";

export function correctionLedgerKey(c: TargetedStanceCorrection): string {
  return `data-correction:${c.id}`;
}

async function decide(
  client: PoolClient,
  c: TargetedStanceCorrection
): Promise<CorrectionOutcome | "proceed" | "proceed_existing"> {
  const row = await client.query(`SELECT handle FROM community_users WHERE x_user_id = $1 FOR UPDATE`, [c.xUserId]);
  if (!row.rows[0]) return "skipped_target_missing";
  if (String(row.rows[0].handle ?? "").trim().toLowerCase() !== c.handle) return "skipped_handle_mismatch";
  if (await isPrivacySuppressedTarget(client, { handles: [c.handle], xUserIds: [c.xUserId] })) {
    return "skipped_privacy_deleted";
  }
  const removed = await client.query(
    `SELECT 1 FROM proposal_stance_removals WHERE x_user_id = $1 AND proposal_id = $2 LIMIT 1`,
    [c.xUserId, c.proposalId]
  );
  if ((removed.rowCount ?? removed.rows.length) > 0) return "skipped_previously_removed";
  const moderation = await findModerationRecords(client, { handles: [c.handle], xUserIds: [c.xUserId] });
  if (moderation.some((r) => !isRestorableModerationRecord(r, { x_user_id: c.xUserId, handle: c.handle }))) {
    return "skipped_moderation_ambiguous";
  }
  const cur = await client.query(
    `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2 FOR UPDATE`,
    [c.xUserId, c.proposalId]
  );
  if (cur.rows[0]) {
    // A hidden canonical answer may already exist: the same answer is only made
    // visible; a different one is a conflict and is left untouched.
    return String(cur.rows[0].stance) === c.stance ? "proceed_existing" : "skipped_stance_conflict";
  }
  return "proceed";
}

/** Apply one correction (idempotent). Returns its outcome; never throws for a skip. */
export async function applyTargetedStanceCorrection(
  pool: Pool,
  c: TargetedStanceCorrection,
  deps: { upsertStanceWithHistory: UpsertForCorrection }
): Promise<CorrectionOutcome> {
  const key = correctionLedgerKey(c);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL statement_timeout = '15s'");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [BOOT_LOCK_KEY]);
    const done = await client.query(`SELECT 1 FROM schema_migrations WHERE version = $1`, [key]);
    if ((done.rowCount ?? done.rows.length) > 0) {
      await client.query("COMMIT");
      return "already_recorded";
    }
    await lockIdentityKeys(client, { ids: [c.xUserId], handles: [c.handle] }, { lockTimeoutMs: 10_000 });
    const decision = await decide(client, c);
    if (decision === "proceed" || decision === "proceed_existing") {
      // Scoped restoration record for this ONE question, always written: it
      // exempts this identity from an active moderation record here only, and
      // makes the BIP110 roster show the current database profile instead of
      // the old seed entry (other questions and seeds unaffected).
      await restoreModerationForProposal(client, {
        xUserId: c.xUserId,
        proposalId: c.proposalId,
        restoredBy: `system:${c.id}`,
      });
    }
    if (decision === "proceed") {
      // Canonical stance + history (changed_by 'system') + BIP110 compatibility
      // mirrors, through the normal writer. Null profile args: profile untouched.
      await deps.upsertStanceWithHistory(client, {
        xUserId: c.xUserId,
        handle: c.handle,
        name: null,
        avatarUrl: null,
        followersCount: null,
        stance: c.stance,
        changedBy: "system",
        proposalId: c.proposalId,
      });
    }
    // Recorded for every outcome: a correction is evaluated exactly once.
    await client.query(`INSERT INTO schema_migrations (version) VALUES ($1) ON CONFLICT (version) DO NOTHING`, [key]);
    await client.query("COMMIT");
    return decision === "proceed" ? "applied" : decision === "proceed_existing" ? "applied_existing_stance" : decision;
  } catch (err) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // ignore
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Boot hook: apply all corrections; log outcomes (ids/keys only, no profile data). */
export async function applyTargetedDataCorrections(
  pool: Pool,
  deps: { upsertStanceWithHistory: UpsertForCorrection },
  corrections: readonly TargetedStanceCorrection[] = TARGETED_DATA_CORRECTIONS
): Promise<Record<string, CorrectionOutcome>> {
  const out: Record<string, CorrectionOutcome> = {};
  for (const c of corrections) {
    out[c.id] = await applyTargetedStanceCorrection(pool, c, deps);
    console.log("[data-correction]", { id: c.id, proposal_id: c.proposalId, outcome: out[c.id] });
  }
  return out;
}
