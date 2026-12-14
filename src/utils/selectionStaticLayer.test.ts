import test from "node:test";
import assert from "node:assert/strict";
import { locateRun, longestStaticRuns } from "./selectionStaticLayer.js";

const order = ["a", "b", "c", "M", "d", "e", "M2", "f", "g", "h", "i"];
const moving = (n: string) => n.startsWith("M");

test("runs are maximal blocks of consecutive unmoved nodes; longest kept, in paint order", () => {
  assert.deepEqual(longestStaticRuns(order, moving, 2, 8), [
    { start: 0, end: 3 },
    { start: 4, end: 6 },
    { start: 7, end: 11 },
  ]);
  assert.deepEqual(longestStaticRuns(order, moving, 3, 8), [
    { start: 0, end: 3 },
    { start: 7, end: 11 },
  ]);
  assert.deepEqual(longestStaticRuns(order, moving, 1, 1), [{ start: 7, end: 11 }], "capped");
  assert.deepEqual(longestStaticRuns(["M"], moving, 1, 4), []);
});

test("a run is reused only while its members are still one contiguous block", () => {
  const idx = (o: string[]) => new Map(o.map((n, i) => [n, i] as const));
  assert.equal(locateRun(order, idx(order), ["d", "e"]), 4);
  const culled = ["a", "b", "c", "M", "d", "X", "e"]; // something entered between
  assert.equal(locateRun(culled, idx(culled), ["d", "e"]), null);
  const gone = ["a", "b"];
  assert.equal(locateRun(gone, idx(gone), ["d", "e"]), null);
});
