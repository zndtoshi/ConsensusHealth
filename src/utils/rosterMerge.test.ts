import test from "node:test";
import assert from "node:assert/strict";
import { mergeRoster } from "./rosterMerge.js";

const server = [
  // Fresher database profile; restored identity whose old seed entry the server dropped.
  { handle: "Alice", x_user_id: "1192169304889987072", name: "Alice New", followers_count: 910, avatar_url: "https://pbs.twimg.com/new_normal.jpg", stance: "approve" },
  // Handle reassigned to a different account than the seed's.
  { handle: "bob", x_user_id: "222", name: "Bob (new owner)", followers_count: 5, stance: "against", avatar_path: "/avatars/222-abc.jpg" },
  { handle: "carol", x_user_id: "333", name: "", followers_count: null, stance: "support", bio: " hi " },
];
const seed = [
  { handle: "alice", x_user_id: "1192169304889987000", name: "Alice Old", followers_count: 793, avatar_url: "https://pbs.twimg.com/old.jpg", stance: "against" },
  { handle: "bob", x_user_id: "111", name: "Bob (seed)", followers_count: 99999, avatar_url: "https://pbs.twimg.com/bobseed.jpg", stance: "approve" },
  { handle: "removed_user", x_user_id: "444", name: "Removed", followers_count: 1, stance: "approve" },
];
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

test("server rows are authoritative: no seed field reaches a restored identity or a reassigned handle", () => {
  const out = mergeRoster({ community: clone(server), seeded: clone(seed) });
  assert.deepEqual(out.map((r) => r.handle), ["alice", "bob", "carol"]);
  const [a, b, c] = out;
  assert.equal(a.x_user_id, "1192169304889987072");
  assert.equal(a.name, "Alice New");
  assert.equal(a.followers_count, 910);
  assert.equal(a.avatar_url, "https://pbs.twimg.com/new.jpg");
  assert.equal(a.stance, "approve");
  assert.equal(b.x_user_id, "222");
  assert.equal(b.name, "Bob (new owner)");
  assert.equal(b.followers_count, 5);
  assert.equal(b.avatar_url, null);
  assert.equal(b.avatar_path, "/avatars/222-abc.jpg");
  // Normalization unchanged: stance aliases, unknown followers, trimmed bio.
  assert.equal(c.stance, "approve");
  assert.equal(c.followers_count, 0);
  assert.equal(c.bio, "hi");
});

test("legacy seed re-enrichment (comparison only) is what overwrote identity and profile fields", () => {
  const out = mergeRoster({ community: clone(server), seeded: clone(seed), seedEnrichment: true });
  const [a, b] = out;
  assert.notEqual(a.x_user_id, "1192169304889987072");
  assert.equal(a.name, "Alice Old");
  assert.equal(b.x_user_id, "111");
  assert.equal(b.name, "Bob (seed)");
  // Membership and stance were never changed by it.
  assert.deepEqual(out.map((r) => [r.handle, r.stance]), [["alice", "approve"], ["bob", "against"], ["carol", "approve"]]);
});

test("a removed account is never added back from the seed when the server answered", () => {
  const out = mergeRoster({ community: clone(server), seeded: clone(seed), seedEnrichment: true });
  assert.equal(out.some((r) => r.handle === "removed_user"), false);
});
