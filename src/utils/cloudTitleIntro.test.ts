import test from "node:test";
import assert from "node:assert/strict";
import {
  ANON_CLOUD_TITLES_SEEN_KEY,
  CLOUD_TITLE_FADE_MS,
  CLOUD_TITLE_VISIBLE_MS,
  createCloudTitleIntro,
  readAnonCloudTitlesSeen,
  saveAccountCloudTitlesSeen,
  writeAnonCloudTitlesSeen,
  abortableSleep,
  clearAccountCloudTitlesPending,
  readAccountCloudTitlesPending,
  writeAccountCloudTitlesPending,
} from "./cloudTitleIntro.ts";

test("timing constants match the requested 4 s window and brief fade", () => {
  assert.equal(CLOUD_TITLE_VISIBLE_MS, 4000);
  assert.ok(CLOUD_TITLE_FADE_MS > 0 && CLOUD_TITLE_FADE_MS <= 500);
});

test("unknown viewer: nothing drawn, nothing completed (no flash, no write on mount)", () => {
  const intro = createCloudTitleIntro();
  assert.equal(intro.wantsCaptions(), false);
  const f = intro.frame(0, true, false);
  assert.deepEqual(f, { alpha: 0, completed: false, wakeInMs: null });
});

test("shows for 4 s of continuous on-screen time, completes once, fades, then stays hidden", () => {
  const intro = createCloudTitleIntro();
  intro.configure("anon", false);
  assert.deepEqual(intro.frame(1000, true, false), { alpha: 1, completed: false, wakeInMs: 4000 });
  assert.deepEqual(intro.frame(3500, true, false), { alpha: 1, completed: false, wakeInMs: 1500 });
  const start = intro.frame(5000, true, false);
  assert.equal(start.completed, true);
  assert.equal(start.alpha, 1);
  assert.equal(start.wakeInMs, 0);
  assert.equal(intro.phase(), "fading");
  const mid = intro.frame(5200, true, false);
  assert.ok(mid.alpha > 0.4 && mid.alpha < 0.6, String(mid.alpha));
  assert.equal(mid.completed, false);
  const end = intro.frame(5000 + CLOUD_TITLE_FADE_MS, true, false);
  assert.equal(end.alpha, 0);
  assert.equal(intro.phase(), "done");
  assert.equal(intro.wantsCaptions(), false);
  assert.deepEqual(intro.frame(9000, true, false), { alpha: 0, completed: false, wakeInMs: null });
});

test("interrupted before 4 s (ineligible frame or interrupt): a full 4 s is required later, nothing completed", () => {
  const intro = createCloudTitleIntro();
  intro.configure("anon", false);
  intro.frame(0, true, false);
  intro.frame(3900, false, false); // e.g. loading / offscreen / playback
  assert.equal(intro.frame(4100, true, false).completed, false);
  assert.equal(intro.frame(8000, true, false).completed, false);
  intro.interrupt(); // hidden tab / navigation
  assert.deepEqual(intro.frame(8100, true, false), { alpha: 1, completed: false, wakeInMs: 4000 });
  assert.equal(intro.frame(12100, true, false).completed, true);
});

test("reduced motion hides at 4 s without an animated fade", () => {
  const intro = createCloudTitleIntro();
  intro.configure("anon", false);
  intro.frame(0, true, true);
  assert.deepEqual(intro.frame(4000, true, true), { alpha: 0, completed: true, wakeInMs: null });
  assert.equal(intro.phase(), "done");
});

test("leaving during the fade still counts (full duration was seen) and ends hidden", () => {
  const intro = createCloudTitleIntro();
  intro.configure("anon", false);
  intro.frame(0, true, false);
  assert.equal(intro.frame(4000, true, false).completed, true);
  assert.equal(intro.frame(4100, false, false).alpha, 0);
  assert.equal(intro.phase(), "done");
});

test("already seen: hidden from the first frame; identity changes start from that identity's own state", () => {
  const intro = createCloudTitleIntro();
  intro.configure("u:1", true);
  assert.equal(intro.wantsCaptions(), false);
  intro.configure("u:2", false); // a different account does not inherit
  assert.equal(intro.phase(), "showing");
  intro.frame(0, true, false);
  intro.configure("u:2", false); // same identity refresh: progress kept
  assert.equal(intro.frame(4000, true, false).completed, true);
  intro.configure("u:2", false); // a stale unseen refresh never re-enables
  assert.notEqual(intro.phase(), "showing");
  intro.configure("anon", false);
  assert.equal(intro.phase(), "showing");
  intro.configure("anon", true);
  assert.equal(intro.phase(), "done");
  intro.configure(null, false);
  assert.equal(intro.phase(), "unknown");
});

test("anonymous storage: best effort, tolerant of blocked storage", () => {
  const map = new Map<string, string>();
  const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
  assert.equal(readAnonCloudTitlesSeen(storage), false);
  writeAnonCloudTitlesSeen(storage);
  assert.equal(map.get(ANON_CLOUD_TITLES_SEEN_KEY), "1");
  assert.equal(readAnonCloudTitlesSeen(storage), true);
  const throwing = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.equal(readAnonCloudTitlesSeen(throwing), false);
  assert.doesNotThrow(() => writeAnonCloudTitlesSeen(throwing));
  assert.equal(readAnonCloudTitlesSeen(null), false);
});

test("account save: names the account, retries transient failures (bounded), stops on refusal or abort", async () => {
  const sleeps: number[] = [];
  const sleep = async (ms: number) => void sleeps.push(ms);
  const bodies: unknown[] = [];
  let n = 0;
  const ok = await saveAccountCloudTitlesSeen({
    xUserId: "42",
    signal: new AbortController().signal,
    post: async (b) => {
      bodies.push(b);
      n += 1;
      if (n === 1) throw new Error("network");
      if (n === 2) return { ok: false, status: 503 };
      return { ok: true, status: 200 };
    },
    sleep,
  });
  assert.equal(ok, true);
  assert.deepEqual(bodies[0], { cloud_titles_seen: true, x_user_id: "42" });
  assert.deepEqual(sleeps, [2000, 8000]);

  let calls = 0;
  const live = new AbortController().signal;
  assert.equal(
    await saveAccountCloudTitlesSeen({ xUserId: "42", signal: live, post: async () => (calls++, { ok: false, status: 500 }), sleep }),
    false
  );
  assert.equal(calls, 4, "bounded attempts");

  calls = 0;
  assert.equal(
    await saveAccountCloudTitlesSeen({ xUserId: "42", signal: live, post: async () => (calls++, { ok: false, status: 409 }), sleep }),
    false
  );
  assert.equal(calls, 1, "a refusal is not retried");

  // Identity change / unmount aborts: no further attempt, and a late success is not reported.
  const ac = new AbortController();
  calls = 0;
  assert.equal(
    await saveAccountCloudTitlesSeen({
      xUserId: "42",
      signal: ac.signal,
      post: async () => {
        calls++;
        ac.abort();
        return { ok: true, status: 200 };
      },
      sleep,
    }),
    false
  );
  assert.equal(calls, 1);
});

test("abortable sleep: real timer resolves; abort clears it early", async () => {
  const ac = new AbortController();
  assert.equal(await abortableSleep(5, ac.signal), true);
  const pending = abortableSleep(60_000, ac.signal);
  ac.abort();
  assert.equal(await pending, false);
  assert.equal(await abortableSleep(60_000, ac.signal), false);
});

test("account pending marker: scoped to one account, separate from signed-out state, clearable", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
  writeAccountCloudTitlesPending(storage, "1");
  assert.equal(readAccountCloudTitlesPending(storage, "1"), true);
  assert.equal(readAccountCloudTitlesPending(storage, "2"), false, "another account does not inherit");
  assert.equal(readAccountCloudTitlesPending(storage, ""), false);
  assert.equal(readAnonCloudTitlesSeen(storage), false, "signed-out state unaffected");
  clearAccountCloudTitlesPending(storage, "1");
  assert.equal(readAccountCloudTitlesPending(storage, "1"), false);
  const throwing = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
  assert.doesNotThrow(() => writeAccountCloudTitlesPending(throwing, "1"));
  assert.doesNotThrow(() => clearAccountCloudTitlesPending(throwing, "1"));
  assert.equal(readAccountCloudTitlesPending(throwing, "1"), false);
});

test("suppressed frames (cached snapshot, settling, empty scene) never count and end a fade", () => {
  const intro = createCloudTitleIntro();
  intro.configure("anon", false);
  intro.frame(0, true, false);
  intro.suppress();
  assert.equal(intro.frame(4100, true, false).completed, false);
  assert.equal(intro.frame(8100, true, false).completed, true);
  assert.equal(intro.phase(), "fading");
  intro.suppress();
  assert.equal(intro.phase(), "done");
});
