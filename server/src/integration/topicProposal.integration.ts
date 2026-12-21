/**
 * Postgres integration for the non-BIP "quantum-freeze" topic:
 * catalog/schema migration safety on fresh and legacy-shaped databases,
 * idempotency and concurrency, older-code compatibility, and absence of
 * seed/BIP contamination across public read surfaces.
 *
 * Requires TEST_DATABASE_URL (disposable). Every test uses its own schema.
 */

import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Pool } from "pg";
import {
  ensureProposalSchema,
  CONSENSUS_UNIVERSE_MIGRATION_VERSION,
  loadAccessibleProposals,
  resolveProposalAccessAsync,
} from "../proposals.js";
import {
  clearSeededAccountsCache,
  createPrivacyPublicSurfacesRouter,
  type CommunitySessionUser,
} from "../communityPublicSurfaces.js";
import { ensurePrivacySuppressionsTable } from "../privacySuppressions.js";
import { queryConsensusOverview } from "../consensusOverview.js";
import { deleteAuthenticatedAccount } from "../accountDeletion.js";
import { createIsolatedSchemaPool, ensureAccountDeletionSchema, uniqueTestId } from "./helpers.js";
import { getProposalSeedById, privateDraftFixtureEnabled, PRIVATE_DRAFT_FIXTURE_ID } from "../proposalCatalog.js";

const TOPIC = "quantum-freeze";
/** Paused comparison: its seed is disabled, its row and data are kept. */
const PAUSED = "hashstone-waystone";

/** Exact pre-topic production DDL for the universe tables (bip_number NOT NULL). */
async function createLegacyUniverse(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE community_users (
      x_user_id TEXT PRIMARY KEY,
      handle TEXT NOT NULL,
      name TEXT,
      avatar_url TEXT,
      followers_count INTEGER,
      stance TEXT CHECK (stance IN ('against','neutral','approve') OR stance IS NULL),
      updated_at TIMESTAMPTZ DEFAULT now()
    );
    CREATE TABLE stance_history (
      id SERIAL PRIMARY KEY,
      x_user_id TEXT NOT NULL REFERENCES community_users(x_user_id) ON DELETE CASCADE,
      previous_stance TEXT,
      new_stance TEXT NOT NULL,
      changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      changed_by TEXT NULL
    );
    CREATE TABLE schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE proposals (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      bip_number INTEGER NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      display_order INTEGER NOT NULL DEFAULT 0,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      admin_only BOOLEAN NOT NULL DEFAULT TRUE,
      status TEXT NOT NULL DEFAULT 'ongoing',
      theme_key TEXT NOT NULL DEFAULT 'nebula-red',
      empty_message TEXT NOT NULL DEFAULT 'Be the first to map this consensus galaxy.',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE user_proposal_stances (
      x_user_id TEXT NOT NULL REFERENCES community_users(x_user_id) ON DELETE CASCADE,
      proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
      stance TEXT NOT NULL CHECK (stance IN ('against','neutral','approve')),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (x_user_id, proposal_id)
    );
    CREATE TABLE user_proposal_stance_history (
      id SERIAL PRIMARY KEY,
      x_user_id TEXT NOT NULL REFERENCES community_users(x_user_id) ON DELETE CASCADE,
      proposal_id TEXT NOT NULL REFERENCES proposals(id) ON DELETE CASCADE,
      previous_stance TEXT CHECK (previous_stance IN ('against','neutral','approve') OR previous_stance IS NULL),
      new_stance TEXT NOT NULL CHECK (new_stance IN ('against','neutral','approve')),
      changed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      changed_by TEXT NULL CHECK (changed_by IN ('user','admin','system','oauth','backfill') OR changed_by IS NULL),
      legacy_stance_history_id BIGINT NULL
    );
  `);
  await pool.query(
    `INSERT INTO proposals (id, slug, bip_number, name, description, display_order, enabled, admin_only, status, theme_key)
     VALUES
       ('bip110','bip110',110,'BIP110','Reduced Data Temporary Softfork',0,TRUE,FALSE,'final','nebula-red'),
       ('bip54','bip54',54,'BIP54','Consensus Cleanup',1,TRUE,FALSE,'ongoing','nebula-cyan'),
       ('bip448','bip448',448,'BIP448','Rebindable',2,TRUE,FALSE,'ongoing','nebula-violet'),
       ('bip460','bip460',460,'BIP460','CISA',3,TRUE,FALSE,'ongoing','nebula-yellow')`
  );
  // A production-shaped database has already recorded the universe migration.
  await pool.query(`INSERT INTO schema_migrations (version) VALUES ($1)`, [CONSENSUS_UNIVERSE_MIGRATION_VERSION]);
  await pool.query(
    `INSERT INTO community_users (x_user_id, handle, stance) VALUES ('l1','legacy_a','against'), ('l2','legacy_b','approve')`
  );
  await pool.query(
    `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance, updated_at) VALUES
       ('l1','bip110','against','2026-07-01T00:00:00Z'),
       ('l2','bip110','approve','2026-07-02T00:00:00Z'),
       ('l2','bip54','neutral','2026-08-01T00:00:00Z')`
  );
  await pool.query(
    `INSERT INTO user_proposal_stance_history (x_user_id, proposal_id, previous_stance, new_stance, changed_at, changed_by, legacy_stance_history_id) VALUES
       ('l1','bip110',NULL,'against','2026-07-01T00:00:00Z','user',1),
       ('l2','bip110',NULL,'approve','2026-07-02T00:00:00Z','user',2),
       ('l2','bip54',NULL,'neutral','2026-08-01T00:00:00Z','user',NULL)`
  );
}

async function snapshotData(pool: Pool) {
  const q = async (sql: string) => (await pool.query(sql)).rows;
  return {
    stances: await q(`SELECT * FROM user_proposal_stances ORDER BY x_user_id, proposal_id`),
    history: await q(`SELECT * FROM user_proposal_stance_history ORDER BY id`),
    users: await q(`SELECT * FROM community_users ORDER BY x_user_id`),
    legacyHistory: await q(`SELECT * FROM stance_history ORDER BY id`),
    bips: await q(`SELECT id, slug, bip_number, name, status, admin_only, enabled FROM proposals WHERE id LIKE 'bip%' ORDER BY id`),
  };
}

async function bipNumberNullable(pool: Pool, schema: string): Promise<string> {
  const r = await pool.query(
    `SELECT is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'proposals' AND column_name = 'bip_number'`,
    [schema]
  );
  return String(r.rows[0]?.is_nullable);
}

test("integration: fresh database gets the topic row with NULL bip_number and no answers", async () => {
  const iso = await createIsolatedSchemaPool("topicfresh");
  try {
    await iso.pool.query(`
      CREATE TABLE community_users (x_user_id TEXT PRIMARY KEY, handle TEXT NOT NULL, stance TEXT, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE stance_history (id SERIAL PRIMARY KEY, x_user_id TEXT NOT NULL, previous_stance TEXT, new_stance TEXT NOT NULL, changed_at TIMESTAMPTZ NOT NULL DEFAULT now(), changed_by TEXT);
    `);
    await ensureProposalSchema(iso.pool);
    assert.equal(await bipNumberNullable(iso.pool, iso.schema), "YES");
    const rows = (
      await iso.pool.query(`SELECT id, bip_number, display_order, status, theme_key, admin_only FROM proposals WHERE enabled ORDER BY display_order`)
    ).rows;
    assert.deepEqual(rows.map((r) => r.id), [TOPIC, "bip110", "bip54", "bip448", "bip460"]);
    // Every enabled production row is public. The paused comparison has a row
    // (its id stays reserved) but it is disabled.
    assert.deepEqual(rows.filter((r) => r.admin_only).map((r) => r.id), []);
    const paused = (await iso.pool.query(`SELECT enabled, admin_only, status FROM proposals WHERE id = $1`, [PAUSED])).rows;
    assert.deepEqual(paused, [{ enabled: false, admin_only: false, status: "ongoing" }]);
    const coin = rows.find((r) => r.id === TOPIC)!;
    assert.equal(coin.bip_number, null);
    assert.equal(coin.status, "ongoing");
    assert.equal(coin.theme_key, "nebula-blue");
    assert.equal(coin.admin_only, false);
    const answers = await iso.pool.query(`SELECT 1 FROM user_proposal_stances WHERE proposal_id = $1`, [TOPIC]);
    assert.equal(answers.rowCount, 0);
    const { items } = await loadAccessibleProposals(iso.pool, null);
    // Anonymous, ordinary and editor callers never receive the paused comparison.
    for (const who of [null, "someone_else", "zndtoshi"]) {
      const list = (await loadAccessibleProposals(iso.pool, who)).items.map((i) => i.id);
      assert.deepEqual(list, [TOPIC, "bip110", "bip54", "bip448", "bip460"], String(who));
    }
    assert.equal(items[0].id, TOPIC);
    assert.equal(items[0].bip_number, null);
    assert.equal(items[0].kind, "topic");
    assert.equal(items.find((i) => i.id === TOPIC)?.kind, "topic");
    assert.equal(items.find((i) => i.id === "bip54")?.kind, "bip");
    assert.equal(items.find((i) => i.id === "bip54")?.bip_number, 54);
  } finally {
    await iso.cleanup();
  }
});

test("integration: legacy-shaped database migrates idempotently and concurrently without touching existing data", async () => {
  const iso = await createIsolatedSchemaPool("topiclegacy");
  try {
    await createLegacyUniverse(iso.pool);
    assert.equal(await bipNumberNullable(iso.pool, iso.schema), "NO");
    const before = await snapshotData(iso.pool);

    await ensureProposalSchema(iso.pool);
    await ensureProposalSchema(iso.pool);
    await ensureProposalSchema(iso.pool);
    await Promise.all([ensureProposalSchema(iso.pool), ensureProposalSchema(iso.pool)]);

    assert.equal(await bipNumberNullable(iso.pool, iso.schema), "YES");
    const after = await snapshotData(iso.pool);
    assert.deepEqual(after.stances, before.stances, "stances byte-identical");
    assert.deepEqual(after.history, before.history, "history byte-identical");
    assert.deepEqual(after.users, before.users, "legacy community_users untouched");
    assert.deepEqual(after.legacyHistory, before.legacyHistory, "legacy stance_history untouched");
    assert.deepEqual(
      after.bips.map((r) => [r.id, r.bip_number, r.status]),
      before.bips.map((r) => [r.id, r.bip_number, r.status])
    );
    const topic = await iso.pool.query(`SELECT bip_number, enabled, status FROM proposals WHERE id = $1`, [TOPIC]);
    assert.equal(topic.rowCount, 1);
    assert.equal(topic.rows[0].bip_number, null);
    const versions = await iso.pool.query(`SELECT COUNT(*)::int AS c FROM schema_migrations`);
    assert.equal(versions.rows[0].c, 1, "no new migration version recorded");
    const topicAnswers = await iso.pool.query(
      `SELECT (SELECT COUNT(*) FROM user_proposal_stances WHERE proposal_id = $1)::int AS s,
              (SELECT COUNT(*) FROM user_proposal_stance_history WHERE proposal_id = $1)::int AS h`,
      [TOPIC]
    );
    assert.deepEqual(topicAnswers.rows[0], { s: 0, h: 0 });
  } finally {
    await iso.cleanup();
  }
});

test("integration: older code's catalog sync still works against the migrated database", async () => {
  const iso = await createIsolatedSchemaPool("topicold");
  try {
    await createLegacyUniverse(iso.pool);
    await ensureProposalSchema(iso.pool);
    await iso.pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ('l1', $1, 'neutral')`,
      [TOPIC]
    );
    // Previous release's upsert (four numeric seeds, orders 0-3) must still succeed.
    for (const [id, n, order] of [
      ["bip110", 110, 0],
      ["bip54", 54, 1],
      ["bip448", 448, 2],
      ["bip460", 460, 3],
    ] as const) {
      await iso.pool.query(
        `INSERT INTO proposals (id, slug, bip_number, name, description, display_order, enabled, admin_only, status, theme_key, empty_message, updated_at)
         VALUES ($1,$1,$2,$1,'',$3,TRUE,FALSE,'ongoing','nebula-red','x',now())
         ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, bip_number = EXCLUDED.bip_number, display_order = EXCLUDED.display_order`,
        [id, n, order]
      );
    }
    const topic = await iso.pool.query(`SELECT bip_number, enabled FROM proposals WHERE id = $1`, [TOPIC]);
    assert.equal(topic.rows[0].bip_number, null);
    assert.equal(topic.rows[0].enabled, true);
    const kept = await iso.pool.query(`SELECT stance FROM user_proposal_stances WHERE proposal_id = $1`, [TOPIC]);
    assert.deepEqual(kept.rows, [{ stance: "neutral" }]);
    // Re-running the new code afterwards restores new ordering and keeps the answer.
    await ensureProposalSchema(iso.pool);
    const order = (await iso.pool.query(`SELECT id FROM proposals WHERE enabled ORDER BY display_order, id`)).rows.map((r) => r.id);
    assert.equal(order[0], TOPIC);
    assert.equal(order.includes(PAUSED), false);
    const still = await iso.pool.query(`SELECT stance FROM user_proposal_stances WHERE proposal_id = $1`, [TOPIC]);
    assert.equal(still.rowCount, 1);
  } finally {
    await iso.cleanup();
  }
});

test("integration: boot seed sync pauses the published comparison in place, keeping its data, and re-enabling restores it", async () => {
  const iso = await createIsolatedSchemaPool("topicpause");
  try {
    await iso.pool.query(`
      CREATE TABLE community_users (x_user_id TEXT PRIMARY KEY, handle TEXT NOT NULL, stance TEXT, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE stance_history (id SERIAL PRIMARY KEY, x_user_id TEXT NOT NULL, previous_stance TEXT, new_stance TEXT NOT NULL, changed_at TIMESTAMPTZ NOT NULL DEFAULT now(), changed_by TEXT);
    `);
    await ensureProposalSchema(iso.pool);
    // State as deployed by the publishing release: enabled, public, ongoing, first.
    await iso.pool.query(
      `UPDATE proposals SET enabled = TRUE, admin_only = FALSE, status = 'ongoing', display_order = 0 WHERE id = $1`,
      [PAUSED]
    );
    const a = uniqueTestId("pa");
    const b = uniqueTestId("pb");
    await iso.pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ($1, 'promo_a'), ($2, 'promo_b')`, [a, b]);
    await iso.pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, $3, 'against'), ($2, $3, 'neutral')`,
      [a, b, PAUSED]
    );
    await iso.pool.query(
      `INSERT INTO user_proposal_stance_history (x_user_id, proposal_id, previous_stance, new_stance, changed_by)
       VALUES ($1, $3, NULL, 'approve', 'user'), ($1, $3, 'approve', 'against', 'user'), ($2, $3, NULL, 'neutral', 'user')`,
      [a, b, PAUSED]
    );
    await iso.pool.query(
      `INSERT INTO user_proposal_stance_explanations (x_user_id, proposal_id, tweet_id, canonical_url, tweet_text, author_handle, stance_at_verification)
       VALUES ($1, $2, '1', 'https://x.com/promo_a/status/1', 'Why Hashstone', 'promo_a', 'against')`,
      [a, PAUSED]
    );
    const snapshot = async () => ({
      stances: (await iso.pool.query(`SELECT x_user_id, stance, updated_at FROM user_proposal_stances WHERE proposal_id = $1 ORDER BY x_user_id`, [PAUSED])).rows,
      history: (await iso.pool.query(`SELECT id, x_user_id, previous_stance, new_stance, changed_at FROM user_proposal_stance_history WHERE proposal_id = $1 ORDER BY id`, [PAUSED])).rows,
      explanations: (await iso.pool.query(`SELECT * FROM user_proposal_stance_explanations WHERE proposal_id = $1`, [PAUSED])).rows,
    });
    const before = await snapshot();
    assert.equal((await loadAccessibleProposals(iso.pool, null)).items[0]?.id, PAUSED);
    const versions = async () => (await iso.pool.query(`SELECT version FROM schema_migrations ORDER BY version`)).rows;
    const versionsBefore = await versions();

    // Next boot of the new code: ordinary seed sync, twice (idempotent).
    await ensureProposalSchema(iso.pool);
    await ensureProposalSchema(iso.pool);

    const row = (await iso.pool.query(`SELECT admin_only, status, display_order, enabled FROM proposals WHERE id = $1`, [PAUSED])).rows[0];
    assert.deepEqual(row, { admin_only: false, status: "ongoing", display_order: 5, enabled: false });
    assert.deepEqual(await snapshot(), before, "answers, history and explanations unchanged");
    assert.deepEqual(await versions(), versionsBefore, "no migration version recorded");
    assert.equal(before.stances.length, 2);
    assert.equal(before.history.length, 3);
    assert.equal(before.explanations.length, 1);
    // Hidden and denied for everyone, the editor included, exactly like an unknown id.
    for (const who of [null, "someone_else", "zndtoshi"]) {
      const { items } = await loadAccessibleProposals(iso.pool, who);
      assert.equal(items.some((i) => i.id === PAUSED), false, String(who));
      assert.equal(items[0]?.id, TOPIC, String(who));
      for (const strict of [false, true]) {
        const access = await resolveProposalAccessAsync(iso.pool, { rawProposal: PAUSED, sessionHandle: who, strict });
        assert.deepEqual([access.known, access.allowed], [false, false], `${who} strict=${strict}`);
      }
    }
    // The overview aggregates only these accessible ids (its endpoint derives them here).
    const ongoing = (await loadAccessibleProposals(iso.pool, null)).items.filter((i) => i.status === "ongoing").map((i) => i.id);
    assert.deepEqual(ongoing, [TOPIC, "bip54", "bip448", "bip460"]);

    // Reversible: enabling the seed again (the documented restore) and booting
    // brings back the same row with its wording and every kept answer.
    const seed = getProposalSeedById(PAUSED)!;
    seed.enabled = true;
    try {
      await ensureProposalSchema(iso.pool);
      const restored = (await loadAccessibleProposals(iso.pool, "someone_else")).items.find((i) => i.id === PAUSED);
      assert.equal(restored?.admin_only, false);
      assert.equal(restored?.presentation?.labels.against.full, "Hashstone");
      const access = await resolveProposalAccessAsync(iso.pool, { rawProposal: PAUSED, sessionHandle: null, strict: true });
      assert.equal(access.allowed, true);
      assert.deepEqual(await snapshot(), before);
    } finally {
      seed.enabled = false;
    }
    // And the paused seed disables it again on the next boot.
    await ensureProposalSchema(iso.pool);
    assert.equal((await iso.pool.query(`SELECT enabled FROM proposals WHERE id = $1`, [PAUSED])).rows[0].enabled, false);
  } finally {
    await iso.cleanup();
  }
});

test("integration: unrelated private rows stay private; a persisted reserved fixture row is never listed outside fixture mode", async () => {
  const iso = await createIsolatedSchemaPool("topicprivate");
  try {
    await iso.pool.query(`
      CREATE TABLE community_users (x_user_id TEXT PRIMARY KEY, handle TEXT NOT NULL, stance TEXT, updated_at TIMESTAMPTZ DEFAULT now());
      CREATE TABLE stance_history (id SERIAL PRIMARY KEY, x_user_id TEXT NOT NULL, previous_stance TEXT, new_stance TEXT NOT NULL, changed_at TIMESTAMPTZ NOT NULL DEFAULT now(), changed_by TEXT);
    `);
    await ensureProposalSchema(iso.pool);
    await iso.pool.query(
      `INSERT INTO proposals (id, slug, bip_number, name, description, display_order, enabled, admin_only, status, theme_key)
       VALUES ('other-private', 'other-private', NULL, 'Other private', '', 50, TRUE, TRUE, 'draft', 'nebula-silver'),
              ($1, $1, NULL, 'Fixture draft question', '', 90, TRUE, TRUE, 'draft', 'nebula-silver')`,
      [PRIVATE_DRAFT_FIXTURE_ID]
    );
    assert.equal(privateDraftFixtureEnabled(), false);
    for (const who of [null, "someone_else"]) {
      const ids = (await loadAccessibleProposals(iso.pool, who)).items.map((i) => i.id);
      assert.equal(ids.includes("other-private"), false, String(who));
      assert.equal(ids.includes(PRIVATE_DRAFT_FIXTURE_ID), false, String(who));
    }
    const editorIds = (await loadAccessibleProposals(iso.pool, "zndtoshi")).items.map((i) => i.id);
    // Unrelated private rows keep their existing admin-only behaviour (not deleted or disabled)...
    assert.equal(editorIds.includes("other-private"), true);
    // ...while the reserved fixture row is excluded even for the editor.
    assert.equal(editorIds.includes(PRIVATE_DRAFT_FIXTURE_ID), false);
    const kept = await iso.pool.query(`SELECT id, enabled FROM proposals WHERE id IN ('other-private', $1) ORDER BY id`, [PRIVATE_DRAFT_FIXTURE_ID]);
    assert.deepEqual(kept.rows.map((r) => [r.id, r.enabled]), [[PRIVATE_DRAFT_FIXTURE_ID, true], ["other-private", true]]);
  } finally {
    await iso.cleanup();
  }
});

async function withServer(app: express.Express, fn: (base: string) => Promise<void>) {
  const server: Server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

test("integration: topic answers stay isolated across public HTTP surfaces (no seed/BIP contamination)", async () => {
  clearSeededAccountsCache();
  const iso = await createIsolatedSchemaPool("topichttp");
  try {
    await ensureAccountDeletionSchema(iso.pool);
    await ensurePrivacySuppressionsTable(iso.pool);
    const bipUser = uniqueTestId("bipu");
    const topicUser = uniqueTestId("topu");
    const bipHandle = `b_${bipUser.slice(-8)}`;
    const topicHandle = `t_${topicUser.slice(-8)}`;
    await iso.pool.query(
      `INSERT INTO community_users (x_user_id, handle, followers_count, stance) VALUES ($1,$2,10,'against'), ($3,$4,20,NULL)`,
      [bipUser, bipHandle, topicUser, topicHandle]
    );
    await iso.pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1,'bip110','against'), ($1,'bip54','approve')`,
      [bipUser]
    );
    await iso.pool.query(
      `INSERT INTO user_proposal_stance_history (x_user_id, proposal_id, previous_stance, new_stance, changed_by)
       VALUES ($1,'bip110',NULL,'against','user'), ($1,'bip54',NULL,'approve','user')`,
      [bipUser]
    );
    const seedRow = { handle: "seed_curated_x", x_user_id: "999000111", stance: "approve", followers_count: 5000 };

    let sessionUser: CommunitySessionUser | null = { x_user_id: topicUser, handle: topicHandle, name: topicHandle };
    const app = express();
    app.use(
      "/api",
      createPrivacyPublicSurfacesRouter({
        pool: iso.pool,
        getSessionUser: () => sessionUser,
        avatarsDir: "/tmp/avatars-integration",
        loadSeededAccounts: async () => [seedRow],
        loadExplanations: async () => new Map(),
        selfStanceUpdatesEnabled: true,
      })
    );

    await withServer(app, async (base) => {
      // Empty topic: object shape, no seed users, no BIP voters.
      let res = await fetch(`${base}/api/community?proposal=${TOPIC}`);
      assert.equal(res.status, 200);
      let body = (await res.json()) as { proposal_id: string; accounts: Array<Record<string, unknown>> };
      assert.equal(body.proposal_id, TOPIC);
      assert.deepEqual(body.accounts, []);

      // Explicit first "Don't know" (neutral) answer is saved for the topic only.
      res = await fetch(`${base}/api/stance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposal: TOPIC, stance: "neutral" }),
      });
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), { ok: true, proposal_id: TOPIC, stance: "neutral" });

      res = await fetch(`${base}/api/community?proposal=${TOPIC}`);
      body = (await res.json()) as typeof body;
      assert.deepEqual(
        body.accounts.map((a) => [String(a.x_user_id), a.stance]),
        [[topicUser, "neutral"]]
      );

      // BIP110 still returns the legacy bare array with the curated seed union.
      res = await fetch(`${base}/api/community?proposal=bip110`);
      const bip110 = (await res.json()) as Array<Record<string, unknown>>;
      assert.ok(Array.isArray(bip110));
      assert.ok(bip110.some((a) => a.handle === "seed_curated_x"));
      assert.ok(!bip110.some((a) => String(a.x_user_id) === topicUser));
      // Omitted proposal is still BIP110 (legacy callers).
      res = await fetch(`${base}/api/community`);
      assert.ok(Array.isArray(await res.json()));

      // Stats / history / playback / CSV for the topic contain only the topic answer.
      res = await fetch(`${base}/api/stats?proposal=${TOPIC}`);
      assert.equal(res.status, 200);
      const stats = (await res.json()) as Record<string, unknown>;
      assert.equal(Number(stats.totalUsersWithStance ?? stats.total_users_with_stance), 1);
      res = await fetch(`${base}/api/stance-history?proposal=${TOPIC}&limit=20`);
      const hist = (await res.json()) as { items: Array<Record<string, unknown>> };
      assert.equal(hist.items.length, 1);
      assert.equal(hist.items[0].new_stance, "neutral");
      res = await fetch(`${base}/api/stance-playback-sequence?proposal=${TOPIC}`);
      const play = (await res.json()) as { items: Array<Record<string, unknown>> };
      assert.deepEqual(play.items.map((i) => i.x_user_id), [topicUser]);
      for (const stance of ["against", "neutral", "approve"]) {
        res = await fetch(`${base}/api/stances/export-${stance}.csv?proposal=${TOPIC}`);
        assert.equal(res.status, 200);
        const csv = await res.text();
        assert.ok(!csv.includes(bipHandle), `${stance} csv has no BIP voter`);
        assert.ok(!csv.includes("seed_curated_x"), `${stance} csv has no seed`);
        assert.equal(csv.includes(topicHandle), stance === "neutral", `${stance} csv`);
      }

      // No-proposal stance write still targets BIP110 and is refused as final.
      res = await fetch(`${base}/api/stance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stance: "approve" }),
      });
      assert.equal(res.status, 409);
      assert.equal(((await res.json()) as { error: string }).error, "proposal_stances_frozen");

      // Unknown topic ids are rejected, not silently mapped.
      res = await fetch(`${base}/api/community?proposal=quantum-freez`);
      assert.equal(res.status, 400);

      // BIP voter changes BIP54 independently; topic row unaffected.
      sessionUser = { x_user_id: bipUser, handle: bipHandle, name: bipHandle };
      res = await fetch(`${base}/api/stance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposal: "bip54", stance: "against" }),
      });
      assert.equal(res.status, 200);
    });

    const rows = (
      await iso.pool.query(`SELECT x_user_id, proposal_id, stance FROM user_proposal_stances ORDER BY x_user_id, proposal_id`)
    ).rows.map((r) => [r.x_user_id, r.proposal_id, r.stance]);
    assert.deepEqual(
      rows.sort(),
      [
        [bipUser, "bip110", "against"],
        [bipUser, "bip54", "against"],
        [topicUser, TOPIC, "neutral"],
      ].sort()
    );

    const overview = await queryConsensusOverview(iso.pool, { ongoingIds: [TOPIC, "bip54"], completedIds: ["bip110"] });
    const topicAgg = overview.proposals.find((p) => p.proposal_id === TOPIC);
    assert.deepEqual(topicAgg, { proposal_id: TOPIC, total_users_with_stance: 1, against: 0, neutral: 1, approve: 0 });

    // Account deletion purges the topic answer too.
    const deleted = await deleteAuthenticatedAccount({
      pool: iso.pool,
      sessionUser: { x_user_id: topicUser, handle: topicHandle },
      avatarsDir: "/tmp/avatars-integration",
      unlink: async () => {},
    });
    assert.equal(deleted.deleted, true);
    const gone = await iso.pool.query(
      `SELECT (SELECT COUNT(*) FROM user_proposal_stances WHERE x_user_id = $1)::int AS s,
              (SELECT COUNT(*) FROM user_proposal_stance_history WHERE x_user_id = $1)::int AS h`,
      [topicUser]
    );
    assert.deepEqual(gone.rows[0], { s: 0, h: 0 });
  } finally {
    await iso.cleanup();
  }
});

test("integration: production roster + CSV handlers fail closed on runtime policy (alias, admin-only, disabled, no-store)", async () => {
  clearSeededAccountsCache();
  const iso = await createIsolatedSchemaPool("rosterpolicy");
  try {
    await ensureAccountDeletionSchema(iso.pool);
    await ensurePrivacySuppressionsTable(iso.pool);
    const user = uniqueTestId("rpu");
    await iso.pool.query(`INSERT INTO community_users (x_user_id, handle, followers_count) VALUES ($1, $2, 10)`, [
      user,
      `rp_${user.slice(-8)}`,
    ]);
    await iso.pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'bip54', 'approve')`, [user]);
    let sessionHandle: string | null = null;
    const app = express();
    app.use(
      "/api",
      createPrivacyPublicSurfacesRouter({
        pool: iso.pool,
        getSessionUser: () => (sessionHandle ? { x_user_id: user, handle: sessionHandle, name: sessionHandle } : null),
        avatarsDir: "/tmp/avatars-integration",
        loadSeededAccounts: async () => [],
        loadExplanations: async () => new Map(),
        selfStanceUpdatesEnabled: true,
      })
    );
    const paths = [
      "/api/community?proposal=bip54",
      "/api/community?bip=54",
      "/api/stances/export-against.csv?proposal=bip54",
      "/api/stances/export-neutral.csv?bip=54",
      "/api/stances/export-approve.csv?proposal=bip54",
    ];
    await withServer(app, async (base) => {
      const statuses = async () => {
        const out: number[] = [];
        for (const p of paths) {
          const res = await fetch(base + p, { headers: { "if-none-match": "*" } });
          await res.arrayBuffer();
          assert.equal(res.headers.get("cache-control"), "private, no-store", p);
          assert.match(res.headers.get("vary") || "", /Cookie/i, p);
          out.push(res.status);
        }
        return out;
      };
      await iso.pool.query(`UPDATE proposals SET admin_only = FALSE, enabled = TRUE WHERE id = 'bip54'`);
      assert.deepEqual(await statuses(), [200, 200, 200, 200, 200]);
      const csv = await (await fetch(`${base}/api/stances/export-approve.csv?proposal=bip54`)).text();
      assert.ok(csv.includes(`rp_${user.slice(-8)}`), "authorized CSV has the row");
      // Becomes admin-only: anonymous and non-admin sessions are denied.
      await iso.pool.query(`UPDATE proposals SET admin_only = TRUE WHERE id = 'bip54'`);
      assert.deepEqual(await statuses(), [403, 403, 403, 403, 403]);
      sessionHandle = "not_an_admin";
      assert.deepEqual(await statuses(), [403, 403, 403, 403, 403]);
      // Disabled at runtime: unknown (no roster read, no seed-catalog fallback).
      await iso.pool.query(`UPDATE proposals SET admin_only = FALSE, enabled = FALSE WHERE id = 'bip54'`);
      assert.deepEqual(await statuses(), [400, 400, 400, 400, 400]);
    });
  } finally {
    await iso.cleanup();
  }
});
