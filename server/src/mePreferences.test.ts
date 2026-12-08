import test from "node:test";
import assert from "node:assert/strict";
import { parsePreferenceUpdate } from "./mePreferences.js";

test("preferences: each field is optional; omitted fields are not part of the update", () => {
  assert.deepEqual(parsePreferenceUpdate({ equal_avatar_size: true }, "1"), { ok: true, update: { equalAvatarSize: true } });
  assert.deepEqual(parsePreferenceUpdate({ equal_avatar_size: false }, "1"), { ok: true, update: { equalAvatarSize: false } });
  assert.deepEqual(parsePreferenceUpdate({ cloud_titles_seen: true, x_user_id: "1" }, "1"), {
    ok: true,
    update: { cloudTitlesSeen: true },
  });
});

test("preferences: cloud titles can only be marked seen, and only for the session's own account", () => {
  assert.deepEqual(parsePreferenceUpdate({ cloud_titles_seen: false, x_user_id: "1" }, "1"), {
    ok: false,
    status: 400,
    error: "invalid_preferences",
  });
  assert.deepEqual(parsePreferenceUpdate({ cloud_titles_seen: true, x_user_id: "2" }, "1"), {
    ok: false,
    status: 409,
    error: "account_mismatch",
  });
  assert.deepEqual(parsePreferenceUpdate({ cloud_titles_seen: true }, "1"), {
    ok: false,
    status: 409,
    error: "account_mismatch",
  });
});

test("preferences: an empty or unknown-only body is rejected", () => {
  for (const body of [{}, null, "x", { other: 1 }]) {
    assert.deepEqual(parsePreferenceUpdate(body, "1"), { ok: false, status: 400, error: "invalid_preferences" });
  }
});
