import test from "node:test";
import assert from "node:assert/strict";
import {
  approvesBip110,
  buildBip110StanceIndex,
  canUseStanceOverlapFilter,
  filterNeverFreezeBip110Approve,
} from "./stanceOverlap.js";

const BIG = "1879123456789012345"; // > 2^53: must be compared as a string
const BIG_NEIGHBOUR = "1879123456789012346"; // differs only beyond float precision

test("only signed-in @zndtoshi may use the overlap filter", () => {
  assert.equal(canUseStanceOverlapFilter({ authenticated: true, handle: "zndtoshi" }), true);
  assert.equal(canUseStanceOverlapFilter({ authenticated: true, handle: "@ZndToshi " }), true);
  assert.equal(canUseStanceOverlapFilter({ authenticated: true, handle: "tonevays" }), false); // stance analyst, not admin
  assert.equal(canUseStanceOverlapFilter({ authenticated: true, handle: "someone" }), false);
  assert.equal(canUseStanceOverlapFilter({ authenticated: false, handle: "zndtoshi" }), false);
  assert.equal(canUseStanceOverlapFilter({ handle: "zndtoshi" }), false);
  assert.equal(canUseStanceOverlapFilter(null), false);
});

test("against on Coin freeze AND approve on BIP110 only; other stance combinations excluded", () => {
  const bip110 = buildBip110StanceIndex([
    { handle: "a", x_user_id: "1", stance: "approve" },
    { handle: "b", x_user_id: "2", stance: "against" },
    { handle: "c", x_user_id: "3", stance: "neutral" },
    { handle: "d", x_user_id: "4", stance: null },
    { handle: "e", x_user_id: "5", stance: "support" },
  ]);
  const freeze = [
    { handle: "a", x_user_id: "1", stance: "against" }, // match
    { handle: "b", x_user_id: "2", stance: "against" }, // BIP110 against
    { handle: "c", x_user_id: "3", stance: "against" }, // BIP110 neutral
    { handle: "d", x_user_id: "4", stance: "against" }, // BIP110 stance missing
    { handle: "e", x_user_id: "5", stance: "against" }, // "support" = approve
    { handle: "a2", x_user_id: "1", stance: "approve" }, // freeze approve
    { handle: "x", x_user_id: "9", stance: "against" }, // not in BIP110
    { handle: "n", x_user_id: "6", stance: "neutral" },
  ];
  assert.deepEqual(filterNeverFreezeBip110Approve(freeze, bip110).map((a) => a.handle), ["a", "e"]);
});

test("handles are compared case-insensitively without @; large snowflake IDs losslessly", () => {
  const bip110 = buildBip110StanceIndex([
    { handle: "@Alice", x_user_id: BIG, stance: "approve" },
    { handle: "bob", x_user_id: BIG_NEIGHBOUR, stance: "against" },
  ]);
  assert.equal(approvesBip110({ handle: "alice", x_user_id: BIG }, bip110), true);
  // A neighbouring snowflake that would collide as a float stays distinct.
  assert.equal(approvesBip110({ handle: "bob", x_user_id: BIG_NEIGHBOUR }, bip110), false);
  assert.equal(approvesBip110({ handle: "zed", x_user_id: BIG_NEIGHBOUR }, bip110), false);
  // Handle-only (no id on this side): exact normalized handle.
  assert.equal(approvesBip110({ handle: "@ALICE" }, bip110), true);
});

test("renamed handle with the same real ID still matches; ID wins over handle", () => {
  const bip110 = buildBip110StanceIndex([
    { handle: "old_name", x_user_id: "100", stance: "approve" },
    { handle: "taken", x_user_id: "200", stance: "against" },
  ]);
  assert.equal(approvesBip110({ handle: "new_name", x_user_id: "100" }, bip110), true);
  // Same real ID as a NON-approving record: no match even if another record's
  // handle would have matched.
  assert.equal(approvesBip110({ handle: "old_name", x_user_id: "200" }, bip110), false);
});

test("conflicting real IDs never match on a shared handle", () => {
  const bip110 = buildBip110StanceIndex([{ handle: "same", x_user_id: "300", stance: "approve" }]);
  assert.equal(approvesBip110({ handle: "same", x_user_id: "999" }, bip110), false);
  assert.deepEqual(
    filterNeverFreezeBip110Approve([{ handle: "same", x_user_id: "999", stance: "against" }], bip110),
    []
  );
});

test("manual or missing IDs fall back to the exact normalized handle", () => {
  const bip110 = buildBip110StanceIndex([
    { handle: "manualperson", x_user_id: "manual:manualperson", stance: "approve" },
    { handle: "realperson", x_user_id: "400", stance: "approve" },
    { handle: "noid", stance: "approve" },
  ]);
  // Manual on the BIP110 side, real on the freeze side → handle fallback.
  assert.equal(approvesBip110({ handle: "manualperson", x_user_id: "777" }, bip110), true);
  // Manual/missing on the freeze side, real on the BIP110 side → handle fallback.
  assert.equal(approvesBip110({ handle: "realperson", x_user_id: "manual:realperson" }, bip110), true);
  assert.equal(approvesBip110({ handle: "realperson" }, bip110), true);
  assert.equal(approvesBip110({ handle: "noid" }, bip110), true);
  assert.equal(approvesBip110({ handle: "unknown", x_user_id: "manual:unknown" }, bip110), false);
  assert.equal(approvesBip110({ handle: "" }, bip110), false);
});

test("duplicates: disagreeing records are ambiguous (no match); agreeing ones match once", () => {
  const bip110 = buildBip110StanceIndex([
    { handle: "dup", stance: "approve" },
    { handle: "dup", stance: "against" },
    { handle: "twin", x_user_id: "500", stance: "approve" },
    { handle: "twin", x_user_id: "500", stance: "approve" },
    { handle: "split", x_user_id: "600", stance: "approve" },
    { handle: "split2", x_user_id: "600", stance: "neutral" },
  ]);
  assert.equal(approvesBip110({ handle: "dup" }, bip110), false);
  assert.equal(approvesBip110({ handle: "twin", x_user_id: "500" }, bip110), true);
  assert.equal(approvesBip110({ handle: "split", x_user_id: "600" }, bip110), false);
  // A filtered roster never contains an account twice.
  const out = filterNeverFreezeBip110Approve([{ handle: "twin", x_user_id: "500", stance: "against" }], bip110);
  assert.equal(out.length, 1);
});

test("uses the caller's displayed Coin freeze stance; input is never mutated", () => {
  const bip110 = buildBip110StanceIndex([{ handle: "a", x_user_id: "1", stance: "approve" }]);
  const freeze = [{ handle: "a", x_user_id: "1", stance: "neutral" }];
  const before = JSON.stringify(freeze);
  assert.deepEqual(filterNeverFreezeBip110Approve(freeze, bip110), []);
  assert.deepEqual(filterNeverFreezeBip110Approve(freeze, bip110, () => "against").map((a) => a.handle), ["a"]);
  assert.equal(JSON.stringify(freeze), before);
  assert.deepEqual(filterNeverFreezeBip110Approve([], bip110), []);
  assert.deepEqual(filterNeverFreezeBip110Approve(freeze, buildBip110StanceIndex([])), []);
});
