/**
 * Real Postgres + HTTP: an admin-only private draft through the production
 * public surfaces, using the strict-test-mode fixture seed (a genuinely
 * recognized slug, never a production seed). Anonymous and ordinary sessions
 * are denied on every protected read and write; the privileged editor reads
 * and answers it; its three recorded answers never leak into other galaxies.
 * Requires TEST_DATABASE_URL (a disposable database). Zero skips.
 */

import "./privateDraftFixtureEnv.js";
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  clearSeededAccountsCache,
  createPrivacyPublicSurfacesRouter,
  type CommunitySessionUser,
} from "../communityPublicSurfaces.js";
import { ensurePrivacySuppressionsTable } from "../privacySuppressions.js";
import { PRIVATE_DRAFT_FIXTURE_ID, privateDraftFixtureEnabled, tryResolveProposalId } from "../proposalCatalog.js";
import { queryConsensusOverview } from "../consensusOverview.js";
import {
  assertSafeTestDatabaseUrl,
  createIsolatedSchemaPool,
  ensureAccountDeletionSchema,
  getRequiredTestDatabaseUrl,
  uniqueTestId,
} from "./helpers.js";

const TEST_DATABASE_URL = getRequiredTestDatabaseUrl();
assertSafeTestDatabaseUrl(TEST_DATABASE_URL);

const DRAFT = PRIVATE_DRAFT_FIXTURE_ID;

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

/** Every proposal-scoped read the frontend (or anyone) can call for a slug. */
const READS = [
  `/api/community?proposal=${DRAFT}`,
  `/api/stats?proposal=${DRAFT}`,
  `/api/stance-history?proposal=${DRAFT}&limit=20`,
  `/api/stance-playback-sequence?proposal=${DRAFT}`,
  `/api/stances/new?proposal=${DRAFT}&limit=9`,
  `/api/stances/export-against.csv?proposal=${DRAFT}`,
  `/api/stances/export-neutral.csv?proposal=${DRAFT}`,
  `/api/stances/export-approve.csv?proposal=${DRAFT}`,
  // Alternate spellings of the same slug resolve to the same protected id.
  `/api/community?proposal=${DRAFT.toUpperCase()}`,
  `/api/community?proposal=%20${DRAFT}%20`,
];

test("integration: private draft fixture is denied to anonymous and ordinary sessions, isolated, and open to the editor", async () => {
  clearSeededAccountsCache();
  const iso = await createIsolatedSchemaPool("privdraft");
  try {
    await ensureAccountDeletionSchema(iso.pool);
    await ensurePrivacySuppressionsTable(iso.pool);
    // The fixture is a recognized seed in this process (not an unknown slug).
    assert.equal(privateDraftFixtureEnabled(), true);
    assert.equal(tryResolveProposalId(DRAFT), DRAFT);
    // Same row the catalog sync writes for the fixture seed.
    await iso.pool.query(
      `INSERT INTO proposals (id, slug, bip_number, name, status, enabled, admin_only)
       VALUES ($1, $1, NULL, 'Fixture draft question', 'draft', TRUE, TRUE)`,
      [DRAFT]
    );

    const editorId = uniqueTestId("ed");
    const ordinaryId = uniqueTestId("ord");
    const neutralId = uniqueTestId("nu");
    const wayId = uniqueTestId("wa");
    const ordinaryHandle = `o_${ordinaryId.slice(-8)}`;
    const neutralHandle = `n_${neutralId.slice(-8)}`;
    const wayHandle = `w_${wayId.slice(-8)}`;
    await iso.pool.query(
      `INSERT INTO community_users (x_user_id, handle, followers_count, stance)
       VALUES ($1,'zndtoshi',100,NULL), ($2,$3,10,NULL), ($4,$5,20,NULL), ($6,$7,30,NULL)`,
      [editorId, ordinaryId, ordinaryHandle, neutralId, neutralHandle, wayId, wayHandle]
    );
    // The ordinary account has a public BIP54 answer that must stay untouched.
    await iso.pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1,'bip54','approve')`,
      [ordinaryId]
    );
    // Two preferences recorded for other accounts (as the editor's admin tool would).
    await iso.pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1,$3,'neutral'), ($2,$3,'approve')`,
      [neutralId, wayId, DRAFT]
    );
    await iso.pool.query(
      `INSERT INTO user_proposal_stance_history (x_user_id, proposal_id, previous_stance, new_stance, changed_by)
       VALUES ($1,$3,NULL,'neutral','admin'), ($2,$3,NULL,'approve','admin')`,
      [neutralId, wayId, DRAFT]
    );

    let sessionUser: CommunitySessionUser | null = null;
    const app = express();
    app.use(
      "/api",
      createPrivacyPublicSurfacesRouter({
        pool: iso.pool,
        getSessionUser: () => sessionUser,
        avatarsDir: "/tmp/avatars-integration",
        loadSeededAccounts: async () => [],
        loadExplanations: async () => new Map(),
        selfStanceUpdatesEnabled: true,
      })
    );

    const ordinary: CommunitySessionUser = { x_user_id: ordinaryId, handle: ordinaryHandle, name: "Ordinary" };
    // Not the editor, despite a look-alike handle and display name.
    const lookalike: CommunitySessionUser = { x_user_id: uniqueTestId("lk"), handle: "zndtoshi_", name: "zndtoshi" };
    const editor: CommunitySessionUser = { x_user_id: editorId, handle: "zndtoshi", name: "zndtoshi" };

    await withServer(app, async (base) => {
      for (const [who, user] of [
        ["anonymous", null],
        ["ordinary", ordinary],
        ["look-alike", lookalike],
      ] as const) {
        sessionUser = user;
        for (const path of READS) {
          const res = await fetch(`${base}${path}`);
          assert.equal(res.status, 403, `${who} ${path}`);
          const text = await res.text();
          assert.doesNotMatch(text, new RegExp(`${neutralHandle}|${wayHandle}|zndtoshi`), `${who} ${path} leaks no account`);
          // The shared production roster/CSV handlers mark every reply no-store
          // (the real server's /api default covers the rest; see e2e).
          if (/\/api\/(community|stances\/export-)/.test(path)) {
            assert.match(String(res.headers.get("cache-control")), /no-store/, `${who} ${path} cache-control`);
          }
        }
        const write = await fetch(`${base}/api/stance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proposal: DRAFT, stance: "approve" }),
        });
        assert.equal(write.status, user ? 403 : 401, `${who} write`);
      }

      // The editor reads the draft and records a preference of their own.
      sessionUser = editor;
      for (const stance of ["approve", "neutral", "against"]) {
        const res = await fetch(`${base}/api/stance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ proposal: DRAFT, stance }),
        });
        assert.equal(res.status, 200, `editor writes ${stance}`);
      }
      let res = await fetch(`${base}/api/community?proposal=${DRAFT}`);
      assert.equal(res.status, 200);
      assert.match(String(res.headers.get("cache-control")), /private, no-store/);
      assert.match(String(res.headers.get("vary")), /Cookie/i);
      const body = (await res.json()) as { proposal_id: string; accounts: Array<Record<string, unknown>> };
      assert.equal(body.proposal_id, DRAFT);
      assert.deepEqual(
        body.accounts.map((a) => [String(a.x_user_id), a.stance]).sort(),
        [
          [editorId, "against"],
          [neutralId, "neutral"],
          [wayId, "approve"],
        ].sort()
      );
      res = await fetch(`${base}/api/stats?proposal=${DRAFT}`);
      assert.equal(res.status, 200);
      const stats = (await res.json()) as { counts: Record<string, number>; total_users_with_stance: number };
      assert.deepEqual(stats.counts, { against: 1, neutral: 1, approve: 1 });
      res = await fetch(`${base}/api/stance-history?proposal=${DRAFT}&limit=20`);
      assert.equal(res.status, 200);
      const hist = (await res.json()) as { items: Array<Record<string, unknown>> };
      assert.deepEqual(
        // The public feed lists each account's latest recorded answer.
        hist.items.filter((i) => i.handle === "zndtoshi").map((i) => i.new_stance),
        ["against"]
      );
      assert.equal(
        (await iso.pool.query(`SELECT 1 FROM user_proposal_stance_history WHERE x_user_id = $1 AND proposal_id = $2`, [editorId, DRAFT]))
          .rowCount,
        3
      );
      for (const stance of ["against", "neutral", "approve"]) {
        res = await fetch(`${base}/api/stances/export-${stance}.csv?proposal=${DRAFT}`);
        assert.equal(res.status, 200, `editor ${stance} csv`);
      }

      // Other galaxies never show draft answers, for the editor or anyone else.
      for (const user of [editor, ordinary, null]) {
        sessionUser = user;
        for (const proposal of ["bip54", "quantum-freeze"]) {
          res = await fetch(`${base}/api/community?proposal=${proposal}`);
          const other = (await res.json()) as { accounts: Array<Record<string, unknown>> };
          const ids = other.accounts.map((a) => String(a.x_user_id));
          for (const id of [editorId, neutralId, wayId]) assert.ok(!ids.includes(id), `${proposal} excludes draft-only ${id}`);
          if (proposal === "bip54") assert.deepEqual(other.accounts.map((a) => [String(a.x_user_id), a.stance]), [[ordinaryId, "approve"]]);
        }
      }
    });

    // Storage: three draft answers, the BIP54 answer unchanged, no legacy BIP110 mirror rows.
    const rows = (
      await iso.pool.query(`SELECT x_user_id, proposal_id, stance FROM user_proposal_stances ORDER BY x_user_id, proposal_id`)
    ).rows.map((r) => [r.x_user_id, r.proposal_id, r.stance]);
    assert.deepEqual(
      rows.sort(),
      [
        [editorId, DRAFT, "against"],
        [neutralId, DRAFT, "neutral"],
        [wayId, DRAFT, "approve"],
        [ordinaryId, "bip54", "approve"],
      ].sort()
    );
    const legacy = await iso.pool.query(`SELECT stance FROM community_users WHERE x_user_id = $1`, [editorId]);
    assert.equal(legacy.rows[0]?.stance ?? null, null);
    assert.equal((await iso.pool.query(`SELECT 1 FROM stance_history WHERE x_user_id = $1`, [editorId])).rowCount, 0);

    // Public overview aggregates (ongoing/final public ids only) never count the draft.
    const overview = await queryConsensusOverview(iso.pool, { ongoingIds: ["bip54", "quantum-freeze"], completedIds: ["bip110"] });
    assert.equal(overview.proposals.some((p) => p.proposal_id === DRAFT), false);
    assert.equal(overview.aggregates.unique_participants, 1);
  } finally {
    await iso.cleanup();
  }
});
