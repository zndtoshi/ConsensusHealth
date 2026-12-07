/**
 * Ordering/gating unit tests for the admin handlers (CH-ADMIN-VERIFIED-X-ADD).
 * Database semantics are covered against real Postgres in
 * integration/adminVerifiedAdd.integration.ts.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdminHandlers, type AdminStanceHandlerDeps } from "./adminStanceHandlers.js";
import type { XAccountLookupResult } from "./adminXAccount.js";

function harness(opts: {
  session?: { x_user_id: string; handle: string } | null;
  final?: boolean;
  access?: { known: boolean; allowed: boolean };
  privacy?: boolean;
  lookup?: XAccountLookupResult;
  post?: Awaited<ReturnType<AdminStanceHandlerDeps["verifyPost"]>>;
}) {
  const queries: string[] = [];
  let connects = 0;
  const providerCalls: string[] = [];
  const query = async (sql: string) => {
    const s = sql.replace(/\s+/g, " ").trim();
    queries.push(s);
    if (s.includes("FROM privacy_suppressions")) return { rows: opts.privacy ? [{ "?column?": 1 }] : [], rowCount: opts.privacy ? 1 : 0 };
    if (s.includes("pg_try_advisory_xact_lock")) return { rows: [{ ok: true }] };
    return { rows: [], rowCount: 0 };
  };
  const pool = {
    query,
    connect: async () => {
      connects++;
      return { query, release() {} };
    },
  };
  const deps: AdminStanceHandlerDeps = {
    getSessionUser: () => (opts.session === undefined ? { x_user_id: "1", handle: "zndtoshi" } : opts.session),
    isPrivilegedManualEditorHandle: (h) => String(h) === "zndtoshi",
    normalizeHandle: (v) => String(v ?? "").trim().toLowerCase().replace(/^@+/, ""),
    normalizeStanceValue: (v) => (["against", "neutral", "approve"].includes(String(v)) ? (String(v) as "approve") : null),
    resolveProposalAccess: async ({ rawProposal }) => ({
      proposalId: String(rawProposal),
      known: opts.access?.known ?? true,
      allowed: opts.access?.allowed ?? true,
    }),
    getProposalById: () => ({ status: opts.final ? "final" : "ongoing" }),
    isFinalProposalStatus: (s) => s === "final",
    pool: pool as never,
    upsertStanceWithHistory: async () => {
      throw new Error("must not write");
    },
    resolveXAccount: async (handle) => {
      providerCalls.push(handle);
      return (
        opts.lookup ?? {
          ok: true,
          account: {
            x_user_id: "42",
            handle,
            name: null,
            bio: null,
            followers_count: null,
            account_created_at: null,
            avatar_url: null,
            protected: false,
          },
        }
      );
    },
    downloadAvatar: async () => ({ ok: false, reason: "no_profile_image" }),
    storeAvatar: async () => {
      throw new Error("must not store");
    },
    hasLocalAvatar: () => false,
    verifyPost: async () => opts.post ?? { ok: false, status: 404, error: "tweet_unavailable" },
    seedXUserIdForHandle: async () => null,
  };
  const h = createAdminHandlers(deps);
  const run = async (fn: keyof typeof h, body: Record<string, unknown>) => {
    let status = 200;
    let json: Record<string, unknown> = {};
    const headers: Record<string, string> = {};
    let thrown: unknown;
    const res = {
      status(c: number) {
        status = c;
        return this;
      },
      json(v: Record<string, unknown>) {
        json = v;
        return this;
      },
      setHeader(k: string, v: string) {
        headers[k] = v;
      },
    };
    await h[fn]({ body } as never, res as never, ((e: unknown) => (thrown = e)) as never);
    if (thrown) throw thrown;
    return { status, json, headers };
  };
  const writes = () => queries.filter((q) => /^(INSERT|UPDATE|DELETE)\b/i.test(q));
  return { run, queries, writes, providerCalls, connects: () => connects };
}

const ALL = ["postAdminStance", "postLookup", "postProfileRefresh", "postGalaxyRemoval"] as const;

test("every admin endpoint is privileged-only", async () => {
  for (const fn of ALL) {
    for (const session of [null, { x_user_id: "2", handle: "tonevays" }]) {
      const h = harness({ session });
      const r = await h.run(fn, { handle: "a", x_user_id: "9", stance: "approve", proposal: "bip54", mode: "add" });
      assert.equal(r.status, 403, fn);
      assert.equal(h.connects(), 0);
      assert.deepEqual(h.providerCalls, []);
    }
  }
});

test("proposal gates (unknown, forbidden, final) come before anything else", async () => {
  for (const fn of ["postAdminStance", "postLookup", "postGalaxyRemoval"] as const) {
    const unknown = harness({ access: { known: false, allowed: false } });
    assert.equal((await unknown.run(fn, { proposal: "x", stance: "approve", handle: "a" })).json.error, "unknown_proposal");
    const forbidden = harness({ access: { known: true, allowed: false } });
    assert.equal((await forbidden.run(fn, { proposal: "x", stance: "approve", handle: "a" })).status, 403);
    const frozen = harness({ final: true });
    const r = await frozen.run(fn, { proposal: "bip110", stance: "approve", handle: "a", mode: "add", x_user_id: "9" });
    assert.equal(r.json.error, "proposal_stances_frozen", fn);
    assert.equal(frozen.connects(), 0);
    assert.deepEqual(frozen.providerCalls, []);
  }
});

test("add: privacy is checked before any provider call; nothing is written", async () => {
  const h = harness({ privacy: true });
  const r = await h.run("postAdminStance", { mode: "add", handle: "gone", expected_x_user_id: "42", stance: "approve", proposal: "bip54" });
  assert.equal(r.json.error, "identity_privacy_deleted");
  assert.deepEqual(h.providerCalls, []);
  assert.equal(h.connects(), 0);
});

test("add: input checks and provider failures never open a transaction", async () => {
  const base = { mode: "add", stance: "approve", proposal: "bip54" };
  assert.equal((await harness({}).run("postAdminStance", { ...base, handle: "a-b" })).json.error, "invalid_handle");
  assert.equal((await harness({}).run("postAdminStance", { ...base, handle: "zndtoshi", expected_x_user_id: "1" })).json.error, "use_own_position");
  assert.equal((await harness({}).run("postAdminStance", { ...base, handle: "a" })).json.error, "preview_required");
  assert.equal((await harness({}).run("postAdminStance", { ...base, handle: "a", expected_x_user_id: "1", stance: "maybe" })).json.error, "invalid_stance");
  const failures: Array<[XAccountLookupResult, number, string]> = [
    [{ ok: false, error: "x_account_not_found" }, 404, "x_account_not_found"],
    [{ ok: false, error: "x_account_unavailable" }, 409, "x_account_unavailable"],
    [{ ok: false, error: "verification_rate_limited", retryAfterMs: 7000 }, 503, "verification_rate_limited"],
    [{ ok: false, error: "verification_unavailable", reason: "timeout" }, 503, "verification_unavailable"],
    [{ ok: false, error: "verification_not_configured" }, 503, "verification_not_configured"],
  ];
  for (const [lookup, status, error] of failures) {
    const h = harness({ lookup });
    const r = await h.run("postAdminStance", { ...base, handle: "alice", expected_x_user_id: "42" });
    assert.equal(r.status, status, error);
    assert.equal(r.json.error, error);
    assert.equal(h.connects(), 0, `${error}: no transaction`);
    if (error === "verification_rate_limited") assert.equal(r.headers["Retry-After"], "7");
  }
  const changed = harness({});
  const r = await changed.run("postAdminStance", { ...base, handle: "alice", expected_x_user_id: "7" });
  assert.equal(r.json.error, "identity_changed");
  assert.equal(changed.connects(), 0);
});

test("add: a failed post verification is reported with target wording and opens no transaction", async () => {
  const h = harness({ post: { ok: false, status: 403, error: "tweet_author_mismatch" } });
  const r = await h.run("postAdminStance", {
    mode: "add",
    handle: "alice",
    expected_x_user_id: "42",
    stance: "approve",
    proposal: "bip54",
    tweet_url: "https://x.com/alice/status/1",
  });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, "tweet_author_mismatch");
  assert.match(String(r.json.message), /@alice/);
  assert.equal(h.connects(), 0);
});

test("lookup never writes and never locks", async () => {
  const h = harness({});
  const r = await h.run("postLookup", { handle: "alice", proposal: "bip54", tweet_url: "https://x.com/alice/status/1" });
  assert.equal(r.status, 200);
  assert.equal(r.json.state, "new");
  assert.deepEqual(h.writes(), []);
  assert.equal(h.connects(), 0);
  assert.ok(!h.queries.some((q) => /advisory|FOR UPDATE/.test(q)));
  assert.equal((r.json.explanation as Record<string, unknown>).ok, false);
});

test("member edit never calls the provider and requires a target id", async () => {
  const h = harness({});
  assert.equal((await h.run("postAdminStance", { stance: "approve", proposal: "bip54", handle: "alice" })).json.error, "target_required");
  const r = await h.run("postAdminStance", { stance: "approve", proposal: "bip54", x_user_id: "9", handle: "alice" });
  assert.equal(r.json.error, "not_in_galaxy");
  assert.deepEqual(h.providerCalls, []);
  assert.ok(h.queries.some((q) => q.includes("pg_advisory_xact_lock")), "edit takes the identity lock");
  assert.ok(h.queries.includes("ROLLBACK"));
  assert.ok(!h.queries.includes("COMMIT"));
});
