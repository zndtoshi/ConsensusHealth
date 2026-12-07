import test from "node:test";
import assert from "node:assert/strict";
import { IdentityBusyError, identityLockKeys, lockIdentityKeys, lockLateIdentityKeys } from "./identityLock.js";
import { isRestorableModerationRecord } from "./adminTargetGuard.js";

test("lock keys: normalized, deduplicated, handles before ids, each sorted", () => {
  assert.deepEqual(identityLockKeys({ ids: ["9", " 10 ", "9", ""], handles: ["@Bob", "alice", "bob", null] }), [
    "h:alice",
    "h:bob",
    "id:10",
    "id:9",
  ]);
});

test("initial keys block (bounded); late keys use try-lock and fail fast", async () => {
  const sql: Array<[string, unknown[] | undefined]> = [];
  const client = {
    query: async (text: string, params?: unknown[]) => {
      sql.push([text, params]);
      if (text.includes("pg_try_advisory_xact_lock")) return { rows: [{ ok: params?.[0] !== "h:busy" }] };
      return { rows: [] };
    },
  };
  const held = await lockIdentityKeys(client as never, { ids: ["1"], handles: ["a"] }, { lockTimeoutMs: 1500 });
  assert.deepEqual(held, ["h:a", "id:1"]);
  assert.equal(sql[0]![0], "SET LOCAL lock_timeout = '1500ms'");
  assert.ok(sql.slice(1).every(([t]) => t.includes("pg_advisory_xact_lock(hashtextextended($1, 0))")));
  await lockLateIdentityKeys(client as never, held, { handles: ["a", "b"] });
  assert.deepEqual(held, ["h:a", "id:1", "h:b"], "already-held keys are not re-taken");
  await assert.rejects(lockLateIdentityKeys(client as never, held, { handles: ["busy"] }), IdentityBusyError);
});

test("lock timeout surfaces as busy_retry", async () => {
  const client = {
    query: async (text: string) => {
      if (text.includes("pg_advisory_xact_lock")) throw Object.assign(new Error("timeout"), { code: "55P03" });
      return { rows: [] };
    },
  };
  await assert.rejects(lockIdentityKeys(client as never, { ids: ["1"] }), IdentityBusyError);
});

test("moderation records are restorable only when they unambiguously name the verified account", () => {
  const v = { x_user_id: "601", handle: "oomahg" };
  assert.equal(isRestorableModerationRecord({ x_user_id: "601", handle: "old_name" }, v), true, "same id, renamed");
  assert.equal(isRestorableModerationRecord({ x_user_id: null, handle: "oomahg" }, v), true);
  assert.equal(isRestorableModerationRecord({ x_user_id: "manual:oomahg", handle: "oomahg" }, v), true);
  assert.equal(isRestorableModerationRecord({ x_user_id: "700", handle: "oomahg" }, v), false, "another account");
  assert.equal(isRestorableModerationRecord({ x_user_id: null, handle: "someone" }, v), false);
  assert.equal(isRestorableModerationRecord({ x_user_id: null, handle: null }, v), false);
});
