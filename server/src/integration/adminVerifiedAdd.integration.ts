/**
 * Real Postgres integration for CH-ADMIN-VERIFIED-X-ADD: verified admin Add,
 * member edit, profile refresh, galaxy-scoped removal, per-galaxy moderation
 * restoration, public-reader consistency, sign-in merge and identity-lock races.
 * Provider/avatar/post verification are injected fixtures (no network).
 * Requires TEST_DATABASE_URL (disposable). Zero skips.
 */

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Pool, PoolClient } from "pg";
import { createAdminHandlers, type AdminStanceHandlerDeps } from "../adminStanceHandlers.js";
import type { VerifiedXAccount, XAccountLookupResult } from "../adminXAccount.js";
import { storeAvatarFile, type AvatarDownloadResult } from "../adminAvatarCapture.js";
import type { VerifyPostResult } from "../stanceExplanations.js";
import { ensureStanceExplanationTable } from "../stanceExplanations.js";
import { loadMergedCommunityUsersWithStance, queryRecentStanceHistoryPage, upsertOngoingStance } from "../communityPublicSurfaces.js";
import { runStatsQueries } from "../proposalStats.js";
import { queryConsensusOverview } from "../consensusOverview.js";
import { queryNewStanceEvents } from "../newStances.js";
import { reassignCommunityUserDependents } from "../oauthAccountReconcile.js";
import { lockIdentityKeys } from "../identityLock.js";
import { normalizeStanceValue } from "../stanceHistory.js";
import {
  assertSafeTestDatabaseUrl,
  createIsolatedSchemaPool,
  ensureAccountDeletionSchema,
  getRequiredTestDatabaseUrl,
  type IsolatedSchema,
} from "./helpers.js";

assertSafeTestDatabaseUrl(getRequiredTestDatabaseUrl());

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
    "0000000d49444154789c63f8dfc0f01f000680027f104c1be10000000049454e44ae426082",
  "hex"
);

const ADMIN = { x_user_id: "100", handle: "zndtoshi" };

function account(handle: string, id: string, over: Partial<VerifiedXAccount> = {}): VerifiedXAccount {
  return {
    x_user_id: id,
    handle,
    name: `Name ${handle}`,
    bio: `Bio of ${handle}`,
    followers_count: 4321,
    account_created_at: "2015-03-04T05:06:07.000Z",
    avatar_url: `https://pbs.twimg.com/profile_images/1/${handle}.png`,
    protected: false,
    ...over,
  };
}

type World = {
  iso: IsolatedSchema;
  pool: Pool;
  avatarsDir: string;
  accounts: Map<string, XAccountLookupResult>;
  posts: Map<string, VerifyPostResult>;
  avatarFail: Set<string>;
  providerCalls: string[];
  handlers: ReturnType<typeof createAdminHandlers>;
  rosterChanges: number;
};

async function setup(label: string): Promise<World> {
  const iso = await createIsolatedSchemaPool(label);
  const pool = iso.pool;
  await ensureAccountDeletionSchema(pool);
  await pool.query(`ALTER TABLE community_users ADD COLUMN IF NOT EXISTS avatar_source_url TEXT`);
  await pool.query(`
    INSERT INTO proposals (id, slug, bip_number, name, status, enabled, admin_only)
    VALUES ('bip448', 'bip-448', 448, 'BIP-448', 'ongoing', TRUE, FALSE),
           ('bip460', 'bip-460', 460, 'BIP-460', 'ongoing', TRUE, FALSE)
    ON CONFLICT (id) DO NOTHING`);
  // Production-shaped explanation table (FK to the stance row, full columns).
  await pool.query(`DROP TABLE IF EXISTS user_proposal_stance_explanations`);
  const c = await pool.connect();
  try {
    await ensureStanceExplanationTable(c);
  } finally {
    c.release();
  }
  const avatarsDir = fs.mkdtempSync(path.join(os.tmpdir(), `vxadd-${label}-`));
  const world = {
    iso,
    pool,
    avatarsDir,
    accounts: new Map<string, XAccountLookupResult>(),
    posts: new Map<string, VerifyPostResult>(),
    avatarFail: new Set<string>(),
    providerCalls: [] as string[],
    rosterChanges: 0,
  } as World;
  const deps: AdminStanceHandlerDeps = {
    getSessionUser: () => ADMIN,
    isPrivilegedManualEditorHandle: (h) => String(h) === "zndtoshi",
    normalizeHandle: (v) => String(v ?? "").trim().toLowerCase().replace(/^@+/, ""),
    normalizeStanceValue,
    resolveProposalAccess: async ({ rawProposal }) => ({ proposalId: String(rawProposal), allowed: true, known: true }),
    getProposalById: (id) => ({ status: id === "bip110" ? "final" : "ongoing" }),
    isFinalProposalStatus: (s) => s === "final",
    pool,
    upsertStanceWithHistory: async (client, args) => {
      await upsertOngoingStance(client, { ...args, changedBy: "admin" });
      return { row: { x_user_id: args.xUserId, handle: args.handle }, changed: true };
    },
    resolveXAccount: async (handle) => {
      world.providerCalls.push(handle);
      return world.accounts.get(handle) ?? { ok: false, error: "x_account_not_found" };
    },
    downloadAvatar: async (url): Promise<AvatarDownloadResult> => {
      if (!url) return { ok: false, reason: "no_profile_image" };
      if ([...world.avatarFail].some((h) => url.includes(h))) return { ok: false, reason: "fetch_failed" };
      return { ok: true, bytes: new Uint8Array(PNG), ext: "png", sourceUrl: url };
    },
    storeAvatar: (id, image) => storeAvatarFile(avatarsDir, id, image),
    hasLocalAvatar: (p) => fs.existsSync(path.join(avatarsDir, path.basename(p))),
    verifyPost: async ({ tweetUrl }) =>
      world.posts.get(String(tweetUrl)) ?? { ok: false, status: 404, error: "tweet_unavailable" },
    seedXUserIdForHandle: async () => null,
    onRosterChanged: () => {
      world.rosterChanges++;
    },
  };
  world.handlers = createAdminHandlers(deps);
  return world;
}

async function teardown(w: World) {
  await w.iso.cleanup();
  fs.rmSync(w.avatarsDir, { recursive: true, force: true });
}

type Res = { status: number; body: Record<string, unknown> };
async function call(
  fn: (req: never, res: never, next: never) => Promise<unknown>,
  body: Record<string, unknown>
): Promise<Res> {
  let status = 200;
  let json: Record<string, unknown> = {};
  let thrown: unknown = null;
  const res = {
    status(c: number) {
      status = c;
      return this;
    },
    json(v: Record<string, unknown>) {
      json = v;
      return this;
    },
    setHeader() {},
  };
  await fn({ body } as never, res as never, ((e: unknown) => (thrown = e)) as never);
  if (thrown) throw thrown;
  return { status, body: json };
}

const add = (w: World, body: Record<string, unknown>) =>
  call(w.handlers.postAdminStance as never, { mode: "add", stance: "approve", proposal: "bip54", ...body });
const edit = (w: World, body: Record<string, unknown>) =>
  call(w.handlers.postAdminStance as never, { mode: "edit", proposal: "bip54", ...body });
const lookup = (w: World, body: Record<string, unknown>) =>
  call(w.handlers.postLookup as never, { proposal: "bip54", ...body });
const removeHere = (w: World, body: Record<string, unknown>) =>
  call(w.handlers.postGalaxyRemoval as never, { proposal: "bip54", ...body });
const refresh = (w: World, body: Record<string, unknown>) => call(w.handlers.postProfileRefresh as never, body);

async function counts(pool: Pool, id: string) {
  const one = async (sql: string) => Number((await pool.query(sql, [id])).rows[0].n);
  return {
    users: await one(`SELECT count(*) n FROM community_users WHERE x_user_id = $1`),
    stances: await one(`SELECT count(*) n FROM user_proposal_stances WHERE x_user_id = $1`),
    history: await one(`SELECT count(*) n FROM user_proposal_stance_history WHERE x_user_id = $1`),
    explanations: await one(`SELECT count(*) n FROM user_proposal_stance_explanations WHERE x_user_id = $1`),
  };
}

/** What every public reader shows for (handle, proposal). */
async function publicView(pool: Pool, handle: string, xUserId: string, proposalId: string) {
  const roster = await loadMergedCommunityUsersWithStance(pool, proposalId, { loadSeededAccounts: async () => [] });
  const [agg, top, changedEver] = await runStatsQueries(pool, proposalId);
  const overview = await queryConsensusOverview(pool, { ongoingIds: [proposalId], completedIds: [] });
  const intro = await queryNewStanceEvents(pool, { limit: 9, proposalId });
  const history = await queryRecentStanceHistoryPage(pool, { limit: 50, proposalId });
  return {
    roster: roster.some((r) => String(r.x_user_id) === xUserId),
    total: Number(agg.rows[0].total_users_with_stance),
    top: top.rows.some((r) => String(r.handle) === handle),
    changedEver: Number(changedEver.rows[0].changed_ever),
    overviewTotal: overview.proposals.find((p) => p.proposal_id === proposalId)?.total_users_with_stance ?? 0,
    intro: intro.some((e) => String(e.handle) === handle),
    history: history.items.some((i) => String(i.handle) === handle),
  };
}

// ---------------------------------------------------------------------------

test("integration: verified add creates the full public profile, local avatar and admin stance", async () => {
  const w = await setup("vxa1");
  try {
    w.accounts.set("alice", { ok: true, account: account("alice", "1879123456789012345") });
    const pre = await lookup(w, { handle: "@Alice" });
    assert.equal(pre.status, 200);
    assert.equal(pre.body.state, "new");
    const r = await add(w, { handle: "alice", expected_x_user_id: "1879123456789012345" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ar = r.body.admin_result as Record<string, any>;
    assert.equal(ar.target, "created");
    assert.equal(ar.avatar.status, "stored");
    const row = (await w.pool.query(`SELECT * FROM community_users WHERE x_user_id = '1879123456789012345'`)).rows[0];
    assert.equal(row.handle, "alice");
    assert.equal(row.name, "Name alice");
    assert.equal(row.bio, "Bio of alice");
    assert.equal(row.followers_count, 4321);
    assert.equal(new Date(row.account_created_at).toISOString(), "2015-03-04T05:06:07.000Z");
    assert.match(String(row.avatar_path), /^\/avatars\/1879123456789012345-[0-9a-f]{10}\.png$/);
    assert.ok(fs.existsSync(path.join(w.avatarsDir, path.basename(row.avatar_path))));
    const hist = (await w.pool.query(`SELECT changed_by, new_stance FROM user_proposal_stance_history WHERE x_user_id = $1`, [row.x_user_id])).rows;
    assert.deepEqual(hist, [{ changed_by: "admin", new_stance: "approve" }]);
    // Reload through the public roster: same profile fields.
    const roster = await loadMergedCommunityUsersWithStance(w.pool, "bip54", { loadSeededAccounts: async () => [] });
    const pub = roster.find((x) => x.x_user_id === row.x_user_id)!;
    assert.equal(pub.followers_count, 4321);
    assert.equal(pub.bio, "Bio of alice");
    assert.equal(pub.avatar_path, row.avatar_path);
    assert.ok(w.rosterChanges >= 1);
  } finally {
    await teardown(w);
  }
});

test("integration: zero followers is stored as 0, unavailable as NULL", async () => {
  const w = await setup("vxa2");
  try {
    w.accounts.set("zed", { ok: true, account: account("zed", "201", { followers_count: 0 }) });
    w.accounts.set("una", { ok: true, account: account("una", "202", { followers_count: null }) });
    assert.equal((await add(w, { handle: "zed", expected_x_user_id: "201" })).status, 200);
    assert.equal((await add(w, { handle: "una", expected_x_user_id: "202" })).status, 200);
    const rows = (await w.pool.query(`SELECT x_user_id, followers_count FROM community_users ORDER BY x_user_id`)).rows;
    assert.deepEqual(rows, [
      { x_user_id: "201", followers_count: 0 },
      { x_user_id: "202", followers_count: null },
    ]);
  } finally {
    await teardown(w);
  }
});

test("integration: explanation is saved with the stance; failed post verification writes nothing", async () => {
  const w = await setup("vxa3");
  try {
    w.accounts.set("bob", { ok: true, account: account("bob", "301") });
    const post = {
      tweetId: "555",
      canonicalUrl: "https://x.com/bob/status/555",
      tweetText: "Why I approve",
      authorHandle: "bob",
      authorXUserId: null,
      verificationMethod: "x_oembed_author_handle" as const,
    };
    w.posts.set("https://x.com/bob/status/555", { ok: true, post });
    w.posts.set("https://x.com/bob/status/666", { ok: false, status: 403, error: "tweet_author_mismatch" });
    const bad = await add(w, { handle: "bob", expected_x_user_id: "301", tweet_url: "https://x.com/bob/status/666" });
    assert.equal(bad.status, 403);
    assert.equal(bad.body.error, "tweet_author_mismatch");
    assert.match(String(bad.body.message), /@bob/);
    assert.deepEqual(await counts(w.pool, "301"), { users: 0, stances: 0, history: 0, explanations: 0 });

    const ok = await add(w, { handle: "bob", expected_x_user_id: "301", tweet_url: "https://x.com/bob/status/555" });
    assert.equal(ok.status, 200);
    assert.equal((ok.body.stance_explanation as Record<string, unknown>).tweet_id, "555");
    const roster = await loadMergedCommunityUsersWithStance(w.pool, "bip54", { loadSeededAccounts: async () => [] });
    assert.equal((roster.find((x) => x.x_user_id === "301")!.stance_explanation as Record<string, unknown>).tweet_text, "Why I approve");

    // Re-adding without a URL keeps the existing explanation (blank never erases).
    const again = await add(w, { handle: "bob", expected_x_user_id: "301", stance: "approve" });
    assert.equal(again.status, 200);
    assert.equal((await counts(w.pool, "301")).explanations, 1);
  } finally {
    await teardown(w);
  }
});

test("integration: identity rules — changed account, numeric conflict, legacy manual entry, avatar failure", async () => {
  const w = await setup("vxa4");
  try {
    w.accounts.set("carol", { ok: true, account: account("carol", "401") });
    const changed = await add(w, { handle: "carol", expected_x_user_id: "999" });
    assert.equal(changed.status, 409);
    assert.equal(changed.body.error, "identity_changed");

    await w.pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ('402', 'carol')`);
    const conflict = await add(w, { handle: "carol", expected_x_user_id: "401" });
    assert.equal(conflict.body.error, "identity_conflict");
    await w.pool.query(`DELETE FROM community_users WHERE x_user_id = '402'`);

    await w.pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ('manual:carol', 'carol')`);
    const legacy = await add(w, { handle: "carol", expected_x_user_id: "401" });
    assert.equal(legacy.body.error, "legacy_identity_exists");
    assert.equal((await counts(w.pool, "401")).users, 0);
    const legacyRows = (await w.pool.query(`SELECT x_user_id FROM community_users WHERE handle = 'carol'`)).rows;
    assert.deepEqual(legacyRows, [{ x_user_id: "manual:carol" }], "legacy entry untouched, not re-keyed");
    await w.pool.query(`DELETE FROM community_users WHERE x_user_id = 'manual:carol'`);

    w.avatarFail.add("carol");
    const noImg = await add(w, { handle: "carol", expected_x_user_id: "401" });
    assert.equal(noImg.status, 200);
    assert.deepEqual((noImg.body.admin_result as Record<string, any>).avatar, { status: "failed", reason: "fetch_failed" });
    const row = (await w.pool.query(`SELECT avatar_path, avatar_url FROM community_users WHERE x_user_id = '401'`)).rows[0];
    assert.equal(row.avatar_path, null);
    assert.match(row.avatar_url, /pbs\.twimg\.com/);
  } finally {
    await teardown(w);
  }
});

test("integration: privacy deletion always wins, also with a moderation record and the restore flag", async () => {
  const w = await setup("vxa5");
  try {
    w.accounts.set("gone", { ok: true, account: account("gone", "501") });
    await w.pool.query(`INSERT INTO privacy_suppressions (x_user_id, handle_normalized) VALUES ('501', 'gone')`);
    await w.pool.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('gone', '501', 'zndtoshi')`);
    const pre = await lookup(w, { handle: "gone" });
    assert.equal(pre.body.error, "identity_privacy_deleted");
    assert.deepEqual(w.providerCalls, [], "privacy is checked before any provider call");
    const r = await add(w, { handle: "gone", expected_x_user_id: "501", restore_removed: true });
    assert.equal(r.status, 409);
    assert.equal(r.body.error, "identity_privacy_deleted");
    assert.deepEqual(await counts(w.pool, "501"), { users: 0, stances: 0, history: 0, explanations: 0 });
  } finally {
    await teardown(w);
  }
});

test("integration: moderation re-add restores ONE galaxy; hidden answers elsewhere stay hidden on every reader", async () => {
  const w = await setup("vxa6");
  try {
    // The site-wide removal happened earlier; the person signed in again later
    // (OAuth re-created a hidden row) and answered two other questions.
    await w.pool.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('oomahg', '601', 'zndtoshi')`);
    await w.pool.query(`INSERT INTO community_users (x_user_id, handle, followers_count) VALUES ('601', 'oomahg', 50)`);
    for (const p of ["bip448", "bip460"]) {
      const c = await w.pool.connect();
      try {
        await c.query("BEGIN");
        await upsertOngoingStance(c, { xUserId: "601", handle: "oomahg", stance: "against", proposalId: p, changedBy: "user" });
        await c.query("COMMIT");
      } finally {
        c.release();
      }
    }
    for (const p of ["bip448", "bip460"]) {
      const v = await publicView(w.pool, "oomahg", "601", p);
      assert.deepEqual(
        v,
        { roster: false, total: 0, top: false, changedEver: 0, overviewTotal: 0, intro: false, history: false },
        `hidden before re-add in ${p}`
      );
    }

    w.accounts.set("oomahg", { ok: true, account: account("oomahg", "601") });
    const pre = await lookup(w, { handle: "oomahg" });
    assert.equal(pre.status, 200, "moderation does not block the preview");
    assert.equal((pre.body.moderation_removed as Record<string, unknown>).restorable, true);
    const noFlag = await add(w, { handle: "oomahg", expected_x_user_id: "601" });
    assert.equal(noFlag.status, 409);
    assert.equal(noFlag.body.error, "identity_removed");
    assert.equal(noFlag.body.restorable, true);

    const ok = await add(w, { handle: "oomahg", expected_x_user_id: "601", restore_removed: true, stance: "approve" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const here = await publicView(w.pool, "oomahg", "601", "bip54");
    assert.equal(here.roster, true);
    assert.equal(here.total, 1);
    assert.equal(here.overviewTotal, 1);
    assert.equal(here.intro, true);
    assert.equal(here.history, true);
    for (const p of ["bip448", "bip460"]) {
      const v = await publicView(w.pool, "oomahg", "601", p);
      assert.deepEqual(
        v,
        { roster: false, total: 0, top: false, changedEver: 0, overviewTotal: 0, intro: false, history: false },
        `still hidden after re-add in ${p}`
      );
    }
    // The moderation record itself is kept (audit + seed entries stay hidden).
    assert.equal(Number((await w.pool.query(`SELECT count(*) n FROM removed_community_users`)).rows[0].n), 1);

    // A later deliberate self-stance enrolls the account in that question only.
    const c = await w.pool.connect();
    try {
      await c.query("BEGIN");
      await upsertOngoingStance(c, { xUserId: "601", handle: "oomahg", stance: "neutral", proposalId: "bip460", changedBy: "user" });
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    assert.equal((await publicView(w.pool, "oomahg", "601", "bip460")).roster, true);
    assert.equal((await publicView(w.pool, "oomahg", "601", "bip448")).roster, false, "earlier hidden answer stays hidden");
  } finally {
    await teardown(w);
  }
});

test("integration: a moderation record for ANOTHER numeric account on the same handle is not restorable", async () => {
  const w = await setup("vxa7");
  try {
    await w.pool.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('dave', '700', 'zndtoshi')`);
    w.accounts.set("dave", { ok: true, account: account("dave", "701") });
    const pre = await lookup(w, { handle: "dave" });
    assert.equal((pre.body.moderation_removed as Record<string, unknown>).restorable, false);
    const r = await add(w, { handle: "dave", expected_x_user_id: "701", restore_removed: true });
    assert.equal(r.status, 409);
    assert.equal(r.body.restorable, false);
    assert.equal((await counts(w.pool, "701")).users, 0);
  } finally {
    await teardown(w);
  }
});

test("integration: remove from this galaxy only — isolation, audit, readers, repeat, re-add and self-return", async () => {
  const w = await setup("vxa8");
  try {
    w.accounts.set("erin", { ok: true, account: account("erin", "801") });
    const post = (id: string) => ({
      ok: true as const,
      post: {
        tweetId: id,
        canonicalUrl: `https://x.com/erin/status/${id}`,
        tweetText: `text ${id}`,
        authorHandle: "erin",
        authorXUserId: null,
        verificationMethod: "x_oembed_author_handle" as const,
      },
    });
    w.posts.set("https://x.com/erin/status/1", post("1"));
    w.posts.set("https://x.com/erin/status/2", post("2"));
    assert.equal((await add(w, { handle: "erin", expected_x_user_id: "801", tweet_url: "https://x.com/erin/status/1" })).status, 200);
    assert.equal(
      (await add(w, { handle: "erin", expected_x_user_id: "801", proposal: "bip448", tweet_url: "https://x.com/erin/status/2" })).status,
      200
    );
    const historyBefore = (await counts(w.pool, "801")).history;

    const mismatch = await removeHere(w, { x_user_id: "801", handle: "someoneelse" });
    assert.equal(mismatch.body.error, "target_mismatch");
    const r = await removeHere(w, { x_user_id: "801", handle: "erin" });
    assert.equal(r.body.removed, true);
    const audit = (await w.pool.query(`SELECT * FROM proposal_stance_removals WHERE x_user_id = '801'`)).rows;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].proposal_id, "bip54");
    assert.equal(audit[0].removed_stance, "approve");
    assert.equal(audit[0].removed_explanation.tweet_id, "1");
    // Other galaxy, profile, avatar and history are untouched.
    const c = await counts(w.pool, "801");
    assert.equal(c.users, 1);
    assert.equal(c.stances, 1);
    assert.equal(c.explanations, 1);
    assert.equal(c.history, historyBefore);
    const here = await publicView(w.pool, "erin", "801", "bip54");
    assert.deepEqual(here, { roster: false, total: 0, top: false, changedEver: 0, overviewTotal: 0, intro: false, history: false });
    assert.equal((await publicView(w.pool, "erin", "801", "bip448")).roster, true);
    // No global tombstone of any kind.
    assert.equal(Number((await w.pool.query(`SELECT count(*) n FROM removed_community_users`)).rows[0].n), 0);
    assert.equal(Number((await w.pool.query(`SELECT count(*) n FROM privacy_suppressions`)).rows[0].n), 0);

    const again = await removeHere(w, { x_user_id: "801", handle: "erin" });
    assert.deepEqual(again.body, { removed: false, reason: "not_in_galaxy" });
    assert.equal((await w.pool.query(`SELECT count(*) n FROM proposal_stance_removals`)).rows[0].n, "1");

    // Member edit cannot give a first answer back.
    const ed = await edit(w, { x_user_id: "801", handle: "erin", stance: "neutral" });
    assert.equal(ed.body.error, "not_in_galaxy");

    // Verified re-add shows the notice and writes a fresh answer; history reappears.
    const pre = await lookup(w, { handle: "erin" });
    assert.ok(pre.body.previously_removed_here);
    assert.equal((await add(w, { handle: "erin", expected_x_user_id: "801", stance: "neutral" })).status, 200);
    assert.equal((await publicView(w.pool, "erin", "801", "bip54")).history, true);

    // R1: removal is not a ban — a deliberate self-stance returns the account.
    await removeHere(w, { x_user_id: "801", handle: "erin" });
    const cl = await w.pool.connect();
    try {
      await cl.query("BEGIN");
      await upsertOngoingStance(cl, { xUserId: "801", handle: "erin", stance: "against", proposalId: "bip54", changedBy: "user" });
      await cl.query("COMMIT");
    } finally {
      cl.release();
    }
    assert.equal((await publicView(w.pool, "erin", "801", "bip54")).roster, true);
  } finally {
    await teardown(w);
  }
});

test("integration: member edit returns the still-valid explanation (same stance) and hides a mismatched one", async () => {
  const w = await setup("vxa15");
  try {
    w.accounts.set("lia", { ok: true, account: account("lia", "1501") });
    w.posts.set("https://x.com/lia/status/7", {
      ok: true,
      post: {
        tweetId: "7",
        canonicalUrl: "https://x.com/lia/status/7",
        tweetText: "Why",
        authorHandle: "lia",
        authorXUserId: null,
        verificationMethod: "x_oembed_author_handle",
      },
    });
    await add(w, { handle: "lia", expected_x_user_id: "1501", stance: "approve", tweet_url: "https://x.com/lia/status/7" });
    const same = await edit(w, { x_user_id: "1501", handle: "lia", stance: "approve" });
    assert.equal(same.status, 200);
    assert.equal((same.body.stance_explanation as Record<string, unknown> | null)?.tweet_id, "7");
    const changed = await edit(w, { x_user_id: "1501", handle: "lia", stance: "against" });
    assert.equal(changed.status, 200);
    assert.ok(Object.prototype.hasOwnProperty.call(changed.body, "stance_explanation"));
    assert.equal(changed.body.stance_explanation, null, "mismatched explanation is not public");
    assert.equal((await counts(w.pool, "1501")).explanations, 1, "the explanation row itself is kept");
  } finally {
    await teardown(w);
  }
});

test("integration: member edit and frozen/self guards", async () => {
  const w = await setup("vxa9");
  try {
    w.accounts.set("fay", { ok: true, account: account("fay", "901") });
    await add(w, { handle: "fay", expected_x_user_id: "901" });
    const calls = w.providerCalls.length;
    const ok = await edit(w, { x_user_id: "901", handle: "fay", stance: "against" });
    assert.equal(ok.status, 200);
    assert.equal(w.providerCalls.length, calls, "member edit never calls the provider");
    assert.equal((await edit(w, { x_user_id: "901", handle: "other", stance: "against" })).body.error, "target_mismatch");
    assert.equal((await edit(w, { x_user_id: "999", stance: "against" })).body.error, "not_in_galaxy");
    assert.equal((await edit(w, { x_user_id: "901", stance: "against", proposal: "bip110" })).body.error, "proposal_stances_frozen");
    assert.equal((await add(w, { handle: "zndtoshi", expected_x_user_id: "100" })).body.error, "use_own_position");
    assert.equal((await removeHere(w, { x_user_id: "100" })).body.error, "cannot_remove_self");
  } finally {
    await teardown(w);
  }
});

test("integration: profile refresh is profile-only, even after an intervening stance change", async () => {
  const w = await setup("vxa10");
  try {
    w.accounts.set("gil", { ok: true, account: account("gil", "1001") });
    w.avatarFail.add("gil");
    await add(w, { handle: "gil", expected_x_user_id: "1001", stance: "approve" });
    await edit(w, { x_user_id: "1001", handle: "gil", stance: "against" });
    const snap = async () =>
      JSON.stringify([
        (await w.pool.query(`SELECT * FROM user_proposal_stances WHERE x_user_id = '1001' ORDER BY proposal_id`)).rows,
        (await w.pool.query(`SELECT * FROM user_proposal_stance_history WHERE x_user_id = '1001' ORDER BY id`)).rows,
        (await w.pool.query(`SELECT * FROM user_proposal_stance_explanations WHERE x_user_id = '1001'`)).rows,
      ]);
    const before = await snap();
    w.avatarFail.clear();
    w.accounts.set("gil", { ok: true, account: account("gil", "1001", { followers_count: 0, name: "Gil New" }) });
    const r = await refresh(w, { x_user_id: "1001" });
    assert.equal(r.status, 200);
    assert.equal((r.body.admin_result as Record<string, any>).avatar.status, "stored");
    assert.equal(r.body.followers_count, 0, "a reported zero overwrites");
    assert.equal(r.body.name, "Gil New");
    assert.equal(await snap(), before, "no stance/history/explanation change");
    // Identity changed at the provider → refused, nothing written.
    w.accounts.set("gil", { ok: true, account: account("gil", "1002") });
    assert.equal((await refresh(w, { x_user_id: "1001" })).body.error, "identity_conflict");
  } finally {
    await teardown(w);
  }
});

test("integration: sign-in merge keeps removal audit and never restores a removed membership", async () => {
  const w = await setup("vxa11");
  try {
    const run = async (fn: (c: PoolClient) => Promise<void>) => {
      const c = await w.pool.connect();
      try {
        await c.query("BEGIN");
        await fn(c);
        await c.query("COMMIT");
      } finally {
        c.release();
      }
    };
    // Legacy identity removed from bip54, older stance on bip448 for the real id.
    await w.pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ('manual:hal', 'hal'), ('1101', 'hal_real')`);
    await run((c) => upsertOngoingStance(c, { xUserId: "manual:hal", handle: "hal", stance: "approve", proposalId: "bip54", changedBy: "admin" }));
    await run((c) => upsertOngoingStance(c, { xUserId: "1101", handle: "hal_real", stance: "neutral", proposalId: "bip448", changedBy: "user" }));
    await run(async (c) => {
      await c.query(`UPDATE user_proposal_stances SET updated_at = now() - interval '1 day' WHERE x_user_id = '1101'`);
    });
    await run(async (c) => {
      const { removeFromGalaxy } = await import("../galaxyMembership.js");
      await removeFromGalaxy(c, { xUserId: "manual:hal", proposalId: "bip54", removedBy: "zndtoshi" });
      // The legacy identity also gets removed from bip448 (where it had no answer
      // itself): record a removal so the real id's older bip448 answer is not carried.
      await c.query(
        `INSERT INTO proposal_stance_removals (x_user_id, proposal_id, removed_stance, removed_by) VALUES ('manual:hal', 'bip448', 'neutral', 'zndtoshi')`
      );
    });
    await run((c) => reassignCommunityUserDependents(c, "manual:hal", "1101"));
    const audit = (await w.pool.query(`SELECT x_user_id, proposal_id, removed_by FROM proposal_stance_removals ORDER BY id`)).rows;
    assert.ok(audit.every((r) => r.x_user_id === "1101"), "audit rows re-keyed, not lost");
    const stances = (await w.pool.query(`SELECT proposal_id FROM user_proposal_stances WHERE x_user_id = '1101'`)).rows;
    assert.deepEqual(stances, [], "neither removed membership is restored by the merge");
    assert.ok(audit.some((r) => r.removed_by === "system:identity_merge"));

    // A stance newer than the removal is kept.
    await run((c) => upsertOngoingStance(c, { xUserId: "1101", handle: "hal_real", stance: "approve", proposalId: "bip54", changedBy: "user" }));
    await w.pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ('manual:hal2', 'hal2')`);
    await run((c) => reassignCommunityUserDependents(c, "manual:hal2", "1101"));
    assert.equal(
      (await w.pool.query(`SELECT stance FROM user_proposal_stances WHERE x_user_id = '1101' AND proposal_id = 'bip54'`)).rows[0]?.stance,
      "approve"
    );
  } finally {
    await teardown(w);
  }
});

// ---------------------------------------------------------------------------
// Deterministic lock races: a second connection holds the identity lock; the
// request is observed WAITING on the advisory lock before the holder commits.

async function waitForAdvisoryWaiter(pool: Pool): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const r = await pool.query(`SELECT count(*)::int n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`);
    if (r.rows[0].n > 0) return;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error("request never waited on the identity lock");
}

test("integration: add waits for a concurrent site-wide removal, then refuses (no resurrection)", async () => {
  const w = await setup("vxa12");
  try {
    w.accounts.set("ivy", { ok: true, account: account("ivy", "1201") });
    const holder = await w.pool.connect();
    try {
      await holder.query("BEGIN");
      await lockIdentityKeys(holder, { ids: ["1201"], handles: ["ivy"] });
      await holder.query(`INSERT INTO removed_community_users (handle, x_user_id, removed_by) VALUES ('ivy', '1201', 'zndtoshi')`);
      const pending = add(w, { handle: "ivy", expected_x_user_id: "1201" });
      await waitForAdvisoryWaiter(w.pool);
      await holder.query("COMMIT");
      const r = await pending;
      assert.equal(r.status, 409);
      assert.equal(r.body.error, "identity_removed");
      assert.equal((await counts(w.pool, "1201")).users, 0);
    } finally {
      holder.release();
    }
  } finally {
    await teardown(w);
  }
});

test("integration: member edit and profile refresh waiting on a deletion never re-create the identity", async () => {
  const w = await setup("vxa13");
  try {
    w.accounts.set("jo", { ok: true, account: account("jo", "1301") });
    await add(w, { handle: "jo", expected_x_user_id: "1301" });
    for (const op of ["edit", "refresh"] as const) {
      if (op === "refresh") {
        await add(w, { handle: "jo", expected_x_user_id: "1301" });
      }
      const holder = await w.pool.connect();
      try {
        await holder.query("BEGIN");
        await lockIdentityKeys(holder, { ids: ["1301"], handles: ["jo"] });
        await holder.query(`DELETE FROM community_users WHERE x_user_id = '1301'`);
        const pending =
          op === "edit" ? edit(w, { x_user_id: "1301", handle: "jo", stance: "neutral" }) : refresh(w, { x_user_id: "1301" });
        await waitForAdvisoryWaiter(w.pool);
        await holder.query("COMMIT");
        const r = await pending;
        assert.equal(r.status, op === "edit" ? 409 : 404, `${op}: ${JSON.stringify(r.body)}`);
        assert.equal((await counts(w.pool, "1301")).users, 0, `${op} did not re-create the identity`);
      } finally {
        holder.release();
      }
    }
  } finally {
    await teardown(w);
  }
});

test("integration: lock timeout returns busy_retry and writes nothing; concurrent adds write one history row", async () => {
  const w = await setup("vxa14");
  try {
    w.accounts.set("kim", { ok: true, account: account("kim", "1401") });
    const holder = await w.pool.connect();
    try {
      await holder.query("BEGIN");
      await lockIdentityKeys(holder, { ids: ["1401"], handles: ["kim"] });
      const r = await add(w, { handle: "kim", expected_x_user_id: "1401" });
      assert.equal(r.status, 503);
      assert.equal(r.body.error, "busy_retry");
      await holder.query("ROLLBACK");
    } finally {
      holder.release();
    }
    assert.equal((await counts(w.pool, "1401")).users, 0);

    const [a, b] = await Promise.all([
      add(w, { handle: "kim", expected_x_user_id: "1401" }),
      add(w, { handle: "kim", expected_x_user_id: "1401" }),
    ]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    const c = await counts(w.pool, "1401");
    assert.equal(c.users, 1);
    assert.equal(c.history, 1, "one change, one history row");
  } finally {
    await teardown(w);
  }
});
