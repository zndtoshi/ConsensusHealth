/**
 * Real Postgres integration for account preferences (cloud titles seen +
 * equal avatar size). Disposable schema only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { applyPreferenceUpdate, ensurePreferenceColumns, parsePreferenceUpdate } from "../mePreferences.js";
import {
  assertSafeTestDatabaseUrl,
  createIsolatedSchemaPool,
  ensureAccountDeletionSchema,
  getRequiredTestDatabaseUrl,
} from "./helpers.js";

assertSafeTestDatabaseUrl(getRequiredTestDatabaseUrl());

test("integration: preferences are partial, monotonic, per-account and the column is additive/idempotent", async () => {
  const iso = await createIsolatedSchemaPool("mepref");
  const pool = iso.pool;
  try {
    await ensureAccountDeletionSchema(pool);
    await pool.query(`ALTER TABLE community_users ADD COLUMN IF NOT EXISTS equal_avatar_size BOOLEAN DEFAULT FALSE`);
    await pool.query(`INSERT INTO community_users (x_user_id, handle) VALUES ('1', 'alice'), ('2', 'bob')`);
    await ensurePreferenceColumns(pool);
    await ensurePreferenceColumns(pool); // idempotent
    // Existing accounts default to unseen.
    assert.deepEqual(
      (await pool.query(`SELECT x_user_id, cloud_titles_seen_at FROM community_users ORDER BY x_user_id`)).rows,
      [
        { x_user_id: "1", cloud_titles_seen_at: null },
        { x_user_id: "2", cloud_titles_seen_at: null },
      ]
    );
    const apply = async (id: string, body: unknown) => {
      const parsed = parsePreferenceUpdate(body, id);
      assert.equal(parsed.ok, true);
      return applyPreferenceUpdate(pool, id, (parsed as { ok: true; update: never }).update);
    };

    // Order 1: equal size first, then cloud titles — equal size survives.
    assert.deepEqual(await apply("1", { equal_avatar_size: true }), {
      x_user_id: "1",
      equal_avatar_size: true,
      cloud_titles_seen: false,
    });
    assert.deepEqual(await apply("1", { cloud_titles_seen: true, x_user_id: "1" }), {
      x_user_id: "1",
      equal_avatar_size: true,
      cloud_titles_seen: true,
    });
    const firstSeenAt = (await pool.query(`SELECT cloud_titles_seen_at FROM community_users WHERE x_user_id = '1'`)).rows[0]
      .cloud_titles_seen_at;
    // Unrelated saves never re-enable titles; repeating completion keeps the first time.
    assert.deepEqual(await apply("1", { equal_avatar_size: false }), {
      x_user_id: "1",
      equal_avatar_size: false,
      cloud_titles_seen: true,
    });
    await apply("1", { cloud_titles_seen: true, x_user_id: "1" });
    assert.deepEqual(
      (await pool.query(`SELECT cloud_titles_seen_at FROM community_users WHERE x_user_id = '1'`)).rows[0].cloud_titles_seen_at,
      firstSeenAt
    );

    // Order 2: cloud titles first, then equal size — both kept.
    await apply("2", { cloud_titles_seen: true, x_user_id: "2" });
    assert.deepEqual(await apply("2", { equal_avatar_size: true }), {
      x_user_id: "2",
      equal_avatar_size: true,
      cloud_titles_seen: true,
    });

    // Another account is never touched by a save; a missing account updates nothing.
    await pool.query(`UPDATE community_users SET cloud_titles_seen_at = NULL WHERE x_user_id = '2'`);
    await apply("1", { cloud_titles_seen: true, x_user_id: "1" });
    assert.equal(
      (await pool.query(`SELECT cloud_titles_seen_at FROM community_users WHERE x_user_id = '2'`)).rows[0].cloud_titles_seen_at,
      null
    );
    assert.equal(await applyPreferenceUpdate(pool, "999", { cloudTitlesSeen: true }), null);
  } finally {
    await iso.cleanup();
  }
});
