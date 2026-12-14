import test from "node:test";
import assert from "node:assert/strict";
import { scheduleYieldedTask } from "./yieldedTask.js";

const turn = () => new Promise((r) => setTimeout(r, 20));

test("runs once as a later task, not synchronously", async () => {
  let runs = 0;
  scheduleYieldedTask(() => (runs += 1));
  assert.equal(runs, 0);
  await turn();
  assert.equal(runs, 1);
});

test("cancel before it runs: never runs (and cancel is idempotent)", async () => {
  let runs = 0;
  const t = scheduleYieldedTask(() => (runs += 1));
  t.cancel();
  t.cancel();
  await turn();
  assert.equal(runs, 0);
});

test("a chain stops at once when the current task is cancelled", async () => {
  let ticks = 0;
  let current = scheduleYieldedTask(function step() {
    ticks += 1;
    current = scheduleYieldedTask(step);
  });
  await turn();
  const seen = ticks;
  assert.ok(seen > 0);
  current.cancel();
  await turn();
  assert.equal(ticks, seen, "no tick after cancel");
});

test("falls back to animation frames without MessageChannel", () => {
  const queued: Array<() => void> = [];
  const cancelled: number[] = [];
  const env = {
    requestAnimationFrame: (cb: FrameRequestCallback) => queued.push(() => cb(0)),
    cancelAnimationFrame: (id: number) => cancelled.push(id),
  };
  let runs = 0;
  scheduleYieldedTask(() => (runs += 1), env);
  queued[0]!();
  assert.equal(runs, 1);
  scheduleYieldedTask(() => (runs += 1), env).cancel();
  assert.deepEqual(cancelled, [2]);
});
