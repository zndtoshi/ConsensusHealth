/**
 * Real Postgres integration for the one-shot @oomahq BIP110 restoration
 * (CH-ADMIN-VERIFIED-X-ADD Revision 5). Disposable schema only.
 */

import test from "node:test";
import assert from "node:assert/strict";
import type { Pool } from "pg";
import {
  RESTORE_OOMAHQ_BIP110 as C,
  applyTargetedStanceCorrection,
  correctionLedgerKey,
  type UpsertForCorrection,
} from "../dataCorrections.js";
import { loadMergedCommunityUsersWithStance, upsertOngoingStance } from "../communityPublicSurfaces.js";
import { runStatsQueries } from "../proposalStats.js";
import { queryConsensusOverview } from "../consensusOverview.js";
import { removeFromGalaxy } from "../galaxyMembership.js";
import { createAdminHandlers } from "../adminStanceHandlers.js";
import { normalizeStanceValue } from "../stanceHistory.js";
import { ensureStanceExplanationTable } from "../stanceExplanations.js";
import {
  assertSafeTestDatabaseUrl,
  createIsolatedSchemaPool,
  ensureAccountDeletionSchema,
  getRequiredTestDatabaseUrl,
} from "./helpers.js";

assertSafeTestDatabaseUrl(getRequiredTestDatabaseUrl());

const ID = C.xUserId;
const SEEDS = [
  // Old seed entry for the target: stale stats/avatar, no id (must not be used).
  { handle: "oomahq", followers_count: 2292, avatar_path: "/avatars/oomahq.jpg", stance: "approve", name: "Old Seed Name" },
  // Unrelated seed hidden by its own moderation record: must stay hidden.
  { handle: "seedhidden", followers_count: 10, stance: "against", name: "Hidden Seed" },
  { handle: "seedok", followers_count: 20, stance: "neutral", name: "Visible Seed" },
];

/** Production-shaped writer: canonical + history, plus BIP110 legacy mirrors. */
const upsertWithMirrors: UpsertForCorrection = async (client, args) => {
  const prev = await client.query(
    `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2`,
    [args.xUserId, args.proposalId]
  );
  await upsertOngoingStance(client, { ...args, changedBy: args.changedBy });
  if (args.proposalId === "bip110" && prev.rows[0]?.stance !== args.stance) {
    await client.query(`UPDATE community_users SET stance = $2 WHERE x_user_id = $1`, [args.xUserId, args.stance]);
    await client.query(
      `INSERT INTO stance_history (x_user_id, previous_stance, new_stance, changed_by) VALUES ($1, $2, $3, $4)`,
      [args.xUserId, prev.rows[0]?.stance ?? null, args.stance, args.changedBy]
    );
    await client.query(`INSERT INTO stance_events (x_user_id, from_stance, to_stance) VALUES ($1, $2, $3)`, [
      args.xUserId,
      prev.rows[0]?.stance ?? null,
      args.stance,
    ]);
  }
};

async function setup(label: string, opts: { target?: boolean; handle?: string } = {}) {
  const iso = await createIsolatedSchemaPool(label);
  const pool = iso.pool;
  await ensureAccountDeletionSchema(pool);
  await pool.query(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  // Production-shaped explanation table (the public roster reads its full columns).
  await pool.query(`DROP TABLE IF EXISTS user_proposal_stance_explanations`);
  const ddl = await pool.connect();
  try {
    await ensureStanceExplanationTable(ddl);
  } finally {
    ddl.release();
  }
  await pool.query(`INSERT INTO community_users (x_user_id, handle, name) VALUES ('2001', 'bystander', 'By Stander')`);
  await pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ('2001', 'bip110', 'neutral')`);
  // The unrelated hidden seed's moderation record.
  await pool.query(`INSERT INTO removed_community_users (handle, removed_by) VALUES ('seedhidden', 'zndtoshi')`);
  if (opts.target !== false) {
    await pool.query(
      `INSERT INTO community_users (x_user_id, handle, name, bio, followers_count, avatar_path, account_created_at)
       VALUES ($1, $2, 'Current Name', 'Current bio', 4157, '/avatars/${ID}-abcdef0123.jpg', '2024-11-27T00:00:00Z')`,
      [ID, opts.handle ?? "oomahq"]
    );
    // Re-added to Coin freeze earlier (scoped restoration) with an explanation.
    await pool.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('oomahq', NULL, 'zndtoshi')`);
    await pool.query(`INSERT INTO moderation_restorations (x_user_id, proposal_id, restored_by) VALUES ($1, 'quantum-freeze', 'zndtoshi')`, [ID]);
    await pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'quantum-freeze', 'against')`, [ID]);
    await pool.query(
      `INSERT INTO user_proposal_stance_explanations (x_user_id, proposal_id, tweet_id, canonical_url, tweet_text, author_handle, stance_at_verification)
       VALUES ($1, 'quantum-freeze', '2129341235701711083', 'https://x.com/oomahq/status/2129341235701711083', 'why', 'oomahq', 'against')`,
      [ID]
    );
  }
  return iso;
}

const apply = (pool: Pool) => applyTargetedStanceCorrection(pool, C, { upsertStanceWithHistory: upsertWithMirrors });
const rows = async (pool: Pool, sql: string, p: unknown[] = []) => (await pool.query(sql, p)).rows;
const roster = (pool: Pool) => loadMergedCommunityUsersWithStance(pool, "bip110", { loadSeededAccounts: async () => SEEDS });

test("integration: @oomahq is restored to BIP110 approve once, with the current profile and nothing else changed", async () => {
  const iso = await setup("dc1");
  const pool = iso.pool;
  try {
    const profileBefore = await rows(pool, `SELECT name, bio, followers_count, avatar_path, account_created_at FROM community_users WHERE x_user_id = $1`, [ID]);
    const othersBefore = JSON.stringify(await rows(pool, `SELECT * FROM user_proposal_stances WHERE x_user_id <> $1 ORDER BY x_user_id, proposal_id`, [ID]));
    const qfBefore = JSON.stringify([
      await rows(pool, `SELECT * FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = 'quantum-freeze'`, [ID]),
      await rows(pool, `SELECT * FROM user_proposal_stance_explanations WHERE x_user_id = $1`, [ID]),
    ]);
    // Before: not in the public BIP110 roster.
    assert.equal((await roster(pool)).some((r) => r.handle === "oomahq"), false);

    assert.equal(await apply(pool), "applied");
    assert.deepEqual(await rows(pool, `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID]), [{ stance: "approve" }]);
    assert.deepEqual(
      await rows(pool, `SELECT previous_stance, new_stance, changed_by FROM user_proposal_stance_history WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID]),
      [{ previous_stance: null, new_stance: "approve", changed_by: "system" }]
    );
    // BIP110 compatibility mirrors.
    assert.deepEqual(await rows(pool, `SELECT stance FROM community_users WHERE x_user_id = $1`, [ID]), [{ stance: "approve" }]);
    assert.equal((await rows(pool, `SELECT 1 FROM stance_history WHERE x_user_id = $1`, [ID])).length, 1);
    // Profile, Coin freeze answer/explanation and every other user unchanged.
    assert.deepEqual(await rows(pool, `SELECT name, bio, followers_count, avatar_path, account_created_at FROM community_users WHERE x_user_id = $1`, [ID]), profileBefore);
    assert.equal(
      JSON.stringify([
        await rows(pool, `SELECT * FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = 'quantum-freeze'`, [ID]),
        await rows(pool, `SELECT * FROM user_proposal_stance_explanations WHERE x_user_id = $1`, [ID]),
      ]),
      qfBefore
    );
    assert.equal(JSON.stringify(await rows(pool, `SELECT * FROM user_proposal_stances WHERE x_user_id <> $1 ORDER BY x_user_id, proposal_id`, [ID])), othersBefore);
    // Scoped restoration; the moderation record stays active (no tombstone cleared).
    assert.deepEqual(await rows(pool, `SELECT proposal_id, restored_by FROM moderation_restorations WHERE x_user_id = $1 ORDER BY proposal_id`, [ID]), [
      { proposal_id: "bip110", restored_by: `system:${C.id}` },
      { proposal_id: "quantum-freeze", restored_by: "zndtoshi" },
    ]);
    assert.equal((await rows(pool, `SELECT 1 FROM removed_community_users WHERE handle = 'oomahq'`)).length, 1);
    assert.deepEqual(await rows(pool, `SELECT version FROM schema_migrations WHERE version = $1`, [correctionLedgerKey(C)]), [{ version: correctionLedgerKey(C) }]);

    // Public reads agree and use the current profile (not the old seed entry).
    const r = await roster(pool);
    const mine = r.filter((x) => x.handle === "oomahq");
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.x_user_id, ID);
    assert.equal(mine[0]!.followers_count, 4157);
    assert.equal(mine[0]!.avatar_path, `/avatars/${ID}-abcdef0123.jpg`);
    assert.equal(mine[0]!.name, "Current Name");
    assert.equal(mine[0]!.stance, "approve");
    assert.equal(r.some((x) => x.handle === "seedhidden"), false, "unrelated moderated seed stays hidden");
    assert.equal(r.some((x) => x.handle === "seedok"), true);
    const [agg, top] = await runStatsQueries(pool, "bip110");
    assert.equal(Number(agg.rows[0].approve_count), 1);
    assert.equal(top.rows.find((t) => t.stance_norm === "approve")?.handle, "oomahq");
    const overview = await queryConsensusOverview(pool, { ongoingIds: [], completedIds: ["bip110"] });
    assert.equal(overview.proposals.find((p) => p.proposal_id === "bip110")?.approve, 1);

    // Repeat boot: recorded, no duplicate history.
    assert.equal(await apply(pool), "already_recorded");
    assert.equal((await rows(pool, `SELECT 1 FROM user_proposal_stance_history WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID])).length, 1);

    // A later removal is never undone by later boots.
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await removeFromGalaxy(c, { xUserId: ID, proposalId: "bip110", removedBy: "zndtoshi" });
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    assert.equal(await apply(pool), "already_recorded");
    assert.deepEqual(await rows(pool, `SELECT 1 FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID]), []);
  } finally {
    await iso.cleanup();
  }
});

test("integration: fail closed — absent target, wrong handle, privacy, ambiguous moderation, earlier removal, existing answer", async () => {
  const cases: Array<[string, (pool: Pool) => Promise<void>, string, { target?: boolean; handle?: string }]> = [
    ["absent", async () => {}, "skipped_target_missing", { target: false }],
    ["handle", async () => {}, "skipped_handle_mismatch", { handle: "someoneelse" }],
    [
      "privacy",
      async (pool) => {
        await pool.query(`INSERT INTO privacy_suppressions (x_user_id, handle_normalized) VALUES ($1, 'oomahq')`, [ID]);
      },
      "skipped_privacy_deleted",
      {},
    ],
    [
      "ambiguous",
      async (pool) => {
        await pool.query(`DELETE FROM removed_community_users WHERE handle = 'oomahq'`);
        await pool.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('oomahq', '999', 'zndtoshi')`);
      },
      "skipped_moderation_ambiguous",
      {},
    ],
    [
      "removed",
      async (pool) => {
        await pool.query(
          `INSERT INTO proposal_stance_removals (x_user_id, proposal_id, removed_stance, removed_by) VALUES ($1, 'bip110', 'approve', 'zndtoshi')`,
          [ID]
        );
      },
      "skipped_previously_removed",
      {},
    ],
    [
      "conflict",
      async (pool) => {
        await pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'bip110', 'against')`, [ID]);
      },
      "skipped_stance_conflict",
      {},
    ],
  ];
  for (const [label, prep, expected, opts] of cases) {
    const iso = await setup(`dc2${label}`, opts);
    try {
      await prep(iso.pool);
      const before = JSON.stringify(await rows(iso.pool, `SELECT * FROM user_proposal_stances ORDER BY x_user_id, proposal_id`));
      assert.equal(await apply(iso.pool), expected, label);
      assert.equal(JSON.stringify(await rows(iso.pool, `SELECT * FROM user_proposal_stances ORDER BY x_user_id, proposal_id`)), before, `${label}: no stance write`);
      assert.deepEqual(await rows(iso.pool, `SELECT 1 FROM moderation_restorations WHERE proposal_id = 'bip110'`), [], `${label}: no restoration`);
      // Evaluated once: a later boot does not retry.
      assert.equal(await apply(iso.pool), "already_recorded");
    } finally {
      await iso.cleanup();
    }
  }
});

test("integration: an existing hidden APPROVE is made visible without duplicate history", async () => {
  const iso = await setup("dc4");
  const pool = iso.pool;
  try {
    await pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'bip110', 'approve')`, [ID]);
    await pool.query(
      `INSERT INTO user_proposal_stance_history (x_user_id, proposal_id, previous_stance, new_stance, changed_by) VALUES ($1, 'bip110', NULL, 'approve', 'user')`,
      [ID]
    );
    assert.equal((await roster(pool)).some((r) => r.handle === "oomahq"), false, "hidden before");
    assert.equal(await apply(pool), "applied_existing_stance");
    assert.equal((await rows(pool, `SELECT 1 FROM user_proposal_stance_history WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID])).length, 1);
    const mine = (await roster(pool)).filter((r) => r.handle === "oomahq");
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.avatar_path, `/avatars/${ID}-abcdef0123.jpg`);
    assert.equal(Number((await runStatsQueries(pool, "bip110"))[0].rows[0].approve_count), 1);
  } finally {
    await iso.cleanup();
  }
});

test("integration: without any moderation record the current profile still wins over the old seed entry", async () => {
  const iso = await setup("dc5");
  const pool = iso.pool;
  try {
    await pool.query(`DELETE FROM removed_community_users WHERE handle = 'oomahq'`);
    assert.equal(await apply(pool), "applied");
    const mine = (await roster(pool)).filter((r) => r.handle === "oomahq");
    assert.equal(mine.length, 1);
    assert.equal(mine[0]!.avatar_path, `/avatars/${ID}-abcdef0123.jpg`);
    assert.equal(mine[0]!.followers_count, 4157);
    assert.equal(mine[0]!.name, "Current Name");
    assert.equal((await roster(pool)).some((r) => r.handle === "seedhidden"), false);
  } finally {
    await iso.cleanup();
  }
});

test("integration: the frozen BIP110 API still rejects ordinary admin edits after the correction", async () => {
  const iso = await setup("dc3");
  try {
    await apply(iso.pool);
    const handlers = createAdminHandlers({
      getSessionUser: () => ({ x_user_id: "100", handle: "zndtoshi" }),
      isPrivilegedManualEditorHandle: (h) => String(h) === "zndtoshi",
      normalizeHandle: (v) => String(v ?? "").trim().toLowerCase().replace(/^@+/, ""),
      normalizeStanceValue,
      resolveProposalAccess: async ({ rawProposal }) => ({ proposalId: String(rawProposal), allowed: true, known: true }),
      getProposalById: (id) => ({ status: id === "bip110" ? "final" : "ongoing" }),
      isFinalProposalStatus: (s) => s === "final",
      pool: iso.pool,
      upsertStanceWithHistory: async () => {
        throw new Error("must not write");
      },
      resolveXAccount: async () => ({ ok: false, error: "x_account_not_found" }),
      downloadAvatar: async () => ({ ok: false, reason: "no_profile_image" }),
      storeAvatar: async () => "",
      hasLocalAvatar: () => false,
      verifyPost: async () => ({ ok: false, status: 404, error: "tweet_unavailable" }),
      seedXUserIdForHandle: async () => null,
    });
    let status = 0;
    let body: Record<string, unknown> = {};
    const res = {
      status(c: number) {
        status = c;
        return this;
      },
      json(v: Record<string, unknown>) {
        body = v;
        return this;
      },
      setHeader() {},
    };
    await handlers.postAdminStance(
      { body: { mode: "edit", x_user_id: ID, handle: "oomahq", stance: "against", proposal: "bip110" } } as never,
      res as never,
      (() => undefined) as never
    );
    assert.equal(status, 409);
    assert.equal(body.error, "proposal_stances_frozen");
    assert.deepEqual(await rows(iso.pool, `SELECT stance FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = 'bip110'`, [ID]), [{ stance: "approve" }]);
  } finally {
    await iso.cleanup();
  }
});
