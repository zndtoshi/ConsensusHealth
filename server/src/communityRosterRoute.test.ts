/**
 * /api/community fails CLOSED: the roster is read only after the database policy
 * allows the proposal for this session. Policy lookup failure → 503 and no roster
 * read (never the seed catalog's view); disabled/hidden (no enabled row) → 400;
 * admin-only for a non-admin → 403; missing default row → 400.
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { AddressInfo } from "node:net";
import { createCommunityRosterHandler } from "./communityRosterRoute.js";

type Row = { id: string; admin_only: boolean };

function makePool(rows: Row[] | "throw") {
  return {
    async query() {
      if (rows === "throw") throw new Error("policy lookup failed");
      return { rows };
    },
  };
}

async function call(pool: unknown, path: string, handle: string | null = null) {
  const reads: string[] = [];
  const app = express();
  app.get(
    "/api/community",
    createCommunityRosterHandler({
      pool: pool as never,
      sessionHandle: () => handle,
      loadRoster: async (id) => {
        reads.push(id);
        return [{ handle: "a", stance: "approve" }];
      },
    })
  );
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`);
    return { status: res.status, body: await res.json(), reads, retryAfter: res.headers.get("retry-after") };
  } finally {
    server.close();
  }
}

const ROWS: Row[] = [
  { id: "bip110", admin_only: false },
  { id: "quantum-freeze", admin_only: false },
  { id: "bip54", admin_only: true },
];

test("policy lookup failure: 503 and no roster read (no seed-catalog fallback)", async () => {
  for (const path of ["/api/community?proposal=bip110", "/api/community?proposal=quantum-freeze", "/api/community"]) {
    const r = await call(makePool("throw"), path);
    assert.equal(r.status, 503, path);
    assert.equal(r.body.error, "proposal_policy_unavailable");
    assert.equal(r.retryAfter, "5");
    assert.deepEqual(r.reads, [], path);
  }
});

test("runtime-disabled / hidden proposal (no enabled row): 400 and no roster read", async () => {
  const r = await call(makePool(ROWS.filter((x) => x.id !== "quantum-freeze")), "/api/community?proposal=quantum-freeze");
  assert.equal(r.status, 400);
  assert.deepEqual(r.reads, []);
});

test("missing default row is not allowed by default", async () => {
  const r = await call(makePool(ROWS.filter((x) => x.id !== "bip110")), "/api/community");
  assert.equal(r.status, 400);
  assert.deepEqual(r.reads, []);
});

test("admin-only proposal: anonymous and non-admin get 403 with no roster read", async () => {
  for (const handle of [null, "someone_else"]) {
    const r = await call(makePool(ROWS), "/api/community?proposal=bip54", handle);
    assert.equal(r.status, 403);
    assert.deepEqual(r.reads, []);
  }
});

test("public enabled proposals read the roster (BIP110 keeps the bare array)", async () => {
  const a = await call(makePool(ROWS), "/api/community?proposal=bip110");
  assert.equal(a.status, 200);
  assert.ok(Array.isArray(a.body));
  assert.deepEqual(a.reads, ["bip110"]);
  const b = await call(makePool(ROWS), "/api/community?proposal=quantum-freeze");
  assert.equal(b.status, 200);
  assert.equal(b.body.proposal_id, "quantum-freeze");
  assert.deepEqual(b.reads, ["quantum-freeze"]);
});

import { createStanceCsvExportHandler, STANCE_CSV_EXPORTS } from "./communityRosterRoute.js";

/** One app serving /api/community, the three CSV exports, with a mutable policy. */
function liveApp(state: { rows: Row[] | "throw"; handle: string | null; failRoster?: boolean }) {
  const reads: string[] = [];
  const app = express();
  const deps = {
    pool: { query: async () => makePool(state.rows).query() } as never,
    sessionHandle: () => state.handle,
    loadRoster: async (id: string) => {
      reads.push(id);
      if (state.failRoster) throw new Error("db down");
      return [{ handle: "a", x_user_id: "1", stance: "approve", followers_count: 1 }];
    },
  };
  app.get("/api/community", createCommunityRosterHandler(deps));
  for (const { file, stance } of STANCE_CSV_EXPORTS) app.get(`/api/stances/${file}`, createStanceCsvExportHandler(deps, stance));
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: "internal" });
  });
  return { app, reads };
}

async function withApp(app: express.Express, fn: (base: string) => Promise<void>) {
  const server = app.listen(0);
  try {
    await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.close();
  }
}

const PATHS = [
  "/api/community?proposal=quantum-freeze",
  "/api/community?bip=110",
  ...STANCE_CSV_EXPORTS.map((e) => `/api/stances/${e.file}?proposal=quantum-freeze`),
];

test("every roster/CSV reply is private, no-store, Vary: Cookie — 200, 400, 403, 503 and 500 alike", async () => {
  const state: { rows: Row[] | "throw"; handle: string | null; failRoster?: boolean } = { rows: ROWS, handle: null };
  const { app } = liveApp(state);
  await withApp(app, async (base) => {
    const check = async (path: string, status: number) => {
      const res = await fetch(base + path);
      await res.arrayBuffer();
      assert.equal(res.status, status, path);
      assert.equal(res.headers.get("cache-control"), "private, no-store", `${path} ${status}`);
      assert.match(res.headers.get("vary") || "", /Cookie/i, `${path} ${status}`);
      // Only a 200 roster carries a validator (CSV and denials never do; the 500
      // body is the app's error handler, outside these routes).
      const rosterOk = status === 200 && path.startsWith("/api/community");
      if (rosterOk) assert.match(res.headers.get("etag") || "", /^"r-[\w-]{32}"$/, path);
      else if (status !== 500) assert.equal(res.headers.get("etag"), null, `${path} ${status}: no ETag`);
    };
    for (const p of PATHS) await check(p, 200);
    await check("/api/community?proposal=nope", 400);
    for (const e of STANCE_CSV_EXPORTS) await check(`/api/stances/${e.file}?proposal=nope`, 400);
    await check("/api/community?proposal=bip54", 403);
    for (const e of STANCE_CSV_EXPORTS) await check(`/api/stances/${e.file}?proposal=bip54`, 403);
    state.rows = "throw";
    for (const p of PATHS) await check(p, 503);
    state.rows = ROWS;
    state.failRoster = true;
    for (const p of PATHS) await check(p, 500);
  });
});

test("conditional validation: 304 only for the identical current representation, 200 on change, denial after access change", async () => {
  const state: { rows: Row[] | "throw"; handle: string | null } = { rows: ROWS, handle: null };
  let roster = [{ handle: "a", x_user_id: "1", stance: "approve" }, { handle: "ghost", x_user_id: "2", stance: "against" }];
  const reads: string[] = [];
  const app = express();
  const deps = {
    pool: { query: async () => makePool(state.rows).query() } as never,
    sessionHandle: () => state.handle,
    loadRoster: async (id: string) => {
      reads.push(id);
      return roster;
    },
  };
  app.get("/api/community", createCommunityRosterHandler(deps));
  for (const { file, stance } of STANCE_CSV_EXPORTS) app.get(`/api/stances/${file}`, createStanceCsvExportHandler(deps, stance));
  await withApp(app, async (base) => {
    for (const p of ["/api/community?proposal=quantum-freeze", "/api/community?bip=110"]) {
      const first = await fetch(base + p);
      const body = await first.text();
      const etag = first.headers.get("etag")!;
      assert.equal(first.status, 200);
      // Identical current representation → 304 (after policy + a fresh read).
      const n = reads.length;
      const same = await fetch(base + p, { headers: { "if-none-match": etag } });
      assert.equal(same.status, 304, p);
      assert.equal(same.headers.get("etag"), etag);
      assert.equal(same.headers.get("cache-control"), "private, no-store");
      assert.equal(reads.length, n + 1, "membership re-read before answering 304");
      // `*` is never a licence to reuse.
      const star = await fetch(base + p, { headers: { "if-none-match": "*" } });
      assert.equal(star.status, 200);
      await star.arrayBuffer();
      // A removal since: 200 with the new body, never 304.
      const before = roster;
      roster = roster.filter((r) => r.handle !== "ghost");
      const changed = await fetch(base + p, { headers: { "if-none-match": etag } });
      assert.equal(changed.status, 200, p);
      const changedBody = await changed.text();
      assert.notEqual(changedBody, body);
      assert.ok(!changedBody.includes("ghost"));
      roster = before;
    }
    const v = (await fetch(`${base}/api/community?proposal=quantum-freeze`)).headers.get("etag")!;
    // Visibility changes: admin-only / disabled → denial, no roster read, no 304.
    state.rows = [{ id: "quantum-freeze", admin_only: true }];
    const before = reads.length;
    for (const p of ["/api/community?proposal=quantum-freeze", "/api/community?bip=110", ...STANCE_CSV_EXPORTS.map((e) => `/api/stances/${e.file}?proposal=quantum-freeze`)]) {
      const res = await fetch(base + p, { headers: { "if-none-match": v } });
      await res.arrayBuffer();
      assert.ok(res.status === 403 || res.status === 400, `${p}: ${res.status}`);
    }
    state.rows = "throw";
    const res = await fetch(`${base}/api/community?proposal=quantum-freeze`, { headers: { "if-none-match": v } });
    await res.arrayBuffer();
    assert.equal(res.status, 503);
    assert.equal(reads.length, before, "no roster read on denial or policy failure");
  });
});
