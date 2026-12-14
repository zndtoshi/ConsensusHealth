/**
 * Server seed ∪ database merge for BIP110: a handle reassigned to a different
 * real account must not inherit the previous owner's seed profile, stance or id;
 * an old rounded seed id still merges with its exact database id.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mergeCommunityUsers } from "./communityPublicSurfaces.js";

test("reassigned handle: sparse new owner inherits nothing from the previous owner's seed row", () => {
  const seed = [
    {
      handle: "satoshi_fan",
      x_user_id: "1111111111111111111",
      name: "Previous Owner",
      bio: "old bio",
      followers_count: 50_000,
      avatar_url: "https://pbs.twimg.com/old.jpg",
      avatar_path: "/avatars/satoshi_fan.jpg",
      account_created_at: "2012-01-01T00:00:00.000Z",
      stance: "approve",
    },
  ];
  // The new owner's database row is sparse (no name/bio/avatar/followers yet).
  const db = [{ handle: "Satoshi_Fan", x_user_id: "2222222222222222222", stance: "against" }];
  const out = mergeCommunityUsers(seed, db);
  assert.equal(out.length, 1, "the previous owner is not shown under the reassigned handle");
  const r = out[0]!;
  assert.equal(r.x_user_id, "2222222222222222222");
  assert.equal(r.stance, "against");
  for (const f of ["name", "bio", "avatar_url", "avatar_path", "account_created_at", "accountCreatedAt"]) {
    assert.ok(r[f] == null || r[f] === "", `${f} not inherited: ${String(r[f])}`);
  }
  assert.ok(r.followers_count == null, "followers not inherited");
});

test("previous owner who moved to a new handle keeps their own seed record by id", () => {
  const seed = [{ handle: "oldname", x_user_id: "1111111111111111111", name: "Prev", followers_count: 9, stance: "approve" }];
  const db = [
    { handle: "oldname", x_user_id: "2222222222222222222", stance: "against" },
    { handle: "newname", x_user_id: "1111111111111111111", stance: "approve" },
  ];
  const out = mergeCommunityUsers(seed, db);
  const byId = new Map(out.map((r) => [r.x_user_id, r]));
  assert.equal(out.length, 2);
  assert.equal(byId.get("1111111111111111111")!.handle, "newname");
  assert.equal(byId.get("1111111111111111111")!.name, "Prev");
  assert.equal(byId.get("2222222222222222222")!.handle, "oldname");
  assert.equal(byId.get("2222222222222222222")!.name, undefined);
});

test("curated rounded seed id merges with its exact id; nothing else is inferred from Number()", () => {
  const seed = [{ handle: "brian_trollz", x_user_id: "721049861399949300", name: "Seed Name", followers_count: 5, stance: "approve" }];
  const db = [{ handle: "brian_trollz", x_user_id: "721049861399949313", name: "DB Name", followers_count: 7, stance: "approve" }];
  const out = mergeCommunityUsers(seed, db);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.x_user_id, "721049861399949313");
  assert.equal(out[0]!.name, "DB Name");
});

test("adjacent exact ids that share one JS double stay different accounts", () => {
  const a = "1192169304889987072";
  const b = "1192169304889987073";
  // eslint-disable-next-line no-restricted-syntax -- the premise of the test
  assert.equal(Number(a), Number(b));
  const seed = [{ handle: "shared_handle", x_user_id: a, name: "Previous Owner", bio: "old", followers_count: 9, stance: "approve" }];
  const db = [{ handle: "shared_handle", x_user_id: b, stance: "against" }];
  const out = mergeCommunityUsers(seed, db);
  assert.equal(out.length, 1);
  assert.equal(out[0]!.x_user_id, b);
  assert.equal(out[0]!.name, undefined);
  assert.equal(out[0]!.bio, undefined);
  // An uncurated rounded-looking seed id is not trusted either.
  const out2 = mergeCommunityUsers(
    [{ handle: "lifofifo", x_user_id: "1192169304889987000", name: "Seed", stance: "approve" }],
    [{ handle: "lifofifo", x_user_id: "1192169304889987072", stance: "approve" }]
  );
  assert.equal(out2.length, 1);
  assert.equal(out2[0]!.x_user_id, "1192169304889987072");
  assert.equal(out2[0]!.name, undefined);
});

test("same id or id-less seed rows merge as before", () => {
  const out = mergeCommunityUsers(
    [{ handle: "a", name: "Seed A", followers_count: 3, stance: "approve" }, { handle: "b", x_user_id: "33", name: "Seed B", stance: "neutral" }],
    [{ handle: "a", x_user_id: "11", stance: "against" }, { handle: "b", x_user_id: "33", stance: "approve" }]
  );
  assert.equal(out.length, 2);
  assert.equal(out[0]!.name, "Seed A");
  assert.equal(out[0]!.x_user_id, "11");
  assert.equal(out[1]!.stance, "approve");
});
