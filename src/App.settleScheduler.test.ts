import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./App.jsx", import.meta.url), "utf8");

test("cold settle chunks run as yielded tasks; filter transitions and reflows stay frame-paced", () => {
  const sched = app.slice(app.indexOf("const scheduleChunk = (fn) => {"), app.indexOf("const settleChunk = () => {"));
  assert.match(sched, /if \(runFilterTransition\) settleRafRef\.current = requestAnimationFrame\(fn\);/);
  assert.match(sched, /else settleTaskRef\.current = scheduleYieldedTask\(fn\);/);
  // Same tick counts and per-chunk budget as before.
  assert.match(app, /const TOTAL_TICKS = runFilterTransition \? 90 : 180;/);
  assert.equal((app.match(/performance\.now\(\) \+ 8/g) || []).length, 2);
  // The labels reflow keeps animation frames.
  const reflow = app.slice(app.indexOf("// Reflow after a stance change across animation frames"));
  assert.match(reflow.slice(0, 1500), /settleRafRef\.current = requestAnimationFrame\(settleChunk\);/);
});

test("every settle cancellation (new layout, equal-size, reflow, effect cleanup, unmount) stops both schedulers", () => {
  const helper = app.slice(app.indexOf("function cancelSettleStep() {"), app.indexOf("/** Filter enter/exit transition engine"));
  assert.match(helper, /cancelAnimationFrame\(settleRafRef\.current\)/);
  assert.match(helper, /settleTaskRef\.current\.cancel\(\)/);
  // No settle step is cancelled any other way.
  assert.equal((app.match(/cancelAnimationFrame\(settleRafRef\.current\)/g) || []).length, 1);
  assert.equal((app.match(/cancelSettleStep\(\);/g) || []).length, 6);
});
