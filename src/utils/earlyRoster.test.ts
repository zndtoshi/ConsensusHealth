import test from "node:test";
import assert from "node:assert/strict";
import { createEarlyRoster, earlyRosterTarget, type EarlyRosterGate } from "./earlyRoster.js";
import { FALLBACK_PROPOSALS } from "../config/proposals.js";

const boot = (pathname: string, extra: Partial<Parameters<typeof earlyRosterTarget>[0]> = {}) =>
  earlyRosterTarget({ pathname, overview: false, infoPage: false, loginReturn: false, catalog: FALLBACK_PROPOSALS, ...extra });

test("early target: explicit root and recognized public routes only", () => {
  assert.ok(boot("/"));
  assert.equal(boot("/bip/110"), "bip110");
  assert.equal(boot("/topic/quantum-freeze"), "quantum-freeze");
  assert.equal(boot("/bip/99999"), null, "unknown BIP");
  assert.equal(boot("/topic/nope"), null, "unknown topic");
  assert.equal(boot("/name-the-fork"), null, "unrecognized route");
  assert.equal(boot(""), null, "no address is not the root");
  assert.equal(boot("/", { overview: true }), null);
  assert.equal(boot("/privacy", { infoPage: true }), null);
  assert.equal(boot("/bip/110", { loginReturn: true }), null, "OAuth return");
  const adminOnly = FALLBACK_PROPOSALS.map((p) => (p.id === "quantum-freeze" ? { ...p, adminOnly: true } : p));
  assert.equal(boot("/topic/quantum-freeze", { catalog: adminOnly }), null, "admin-only never starts early");
  const disabled = FALLBACK_PROPOSALS.map((p) => (p.id === "quantum-freeze" ? { ...p, enabled: false } : p));
  assert.equal(boot("/topic/quantum-freeze", { catalog: disabled }), null);
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Loaded = { value: string[]; etag: string | null };

function setup() {
  const d = deferred<Loaded>();
  const signals: AbortSignal[] = [];
  let fire: () => void = () => {};
  const early = createEarlyRoster<string[]>("bip110", 0, {
    loader: (_id, signal) => {
      signals.push(signal);
      return d.promise;
    },
    setTimer: (fn) => {
      fire = fn;
      return 1;
    },
    clearTimer: () => {},
  });
  return { early, d, signals, fireTimeout: () => fire() };
}

const OK_GATE: EarlyRosterGate = {
  proposalId: "bip110",
  meVerified: true,
  catalogVerified: true,
  catalogEntry: { enabled: true, adminOnly: false },
  write: 0,
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test("settled with a validator: a single-use CANDIDATE (must still be validated by the caller)", async () => {
  const { early, d, signals } = setup();
  early.noteIdentity(null);
  early.noteIdentity("anon"); // the first resolution is the only change it survives
  d.resolve({ value: ["a", "ghost"], etag: '"r-1"' });
  await tick();
  assert.deepEqual(early.takeCandidate(OK_GATE), { value: ["a", "ghost"], etag: '"r-1"' });
  assert.equal(signals.length, 1);
  assert.equal(early.takeCandidate(OK_GATE), null, "single use");
});

test("still in flight when the gate opens: aborted at once, no candidate, never waited for", async () => {
  const { early, signals } = setup();
  assert.equal(early.takeCandidate(OK_GATE), null);
  assert.equal(signals[0]!.aborted, true);
  assert.equal(early.debugState().lastReason, "pending_at_gate");
});

test("no validator or failed: no candidate", async () => {
  const a = setup();
  a.d.resolve({ value: ["x"], etag: null });
  await tick();
  assert.equal(a.early.takeCandidate(OK_GATE), null);
  assert.equal(a.early.debugState().lastReason, "no_validator");
  const b = setup();
  b.d.reject(new Error("503"));
  await tick();
  assert.equal(b.early.takeCandidate(OK_GATE), null);
  assert.equal(b.early.debugState().lastReason, "failed");
});

test("gate matrix: every unmet condition drops the copy (and aborts a pending request)", async () => {
  const cases: Array<[string, Partial<EarlyRosterGate>]> = [
    ["route", { proposalId: "bip448" }],
    ["identity_unverified", { meVerified: false }],
    ["catalog_unverified", { catalogVerified: false }],
    ["not_public", { catalogEntry: { enabled: true, adminOnly: true } }],
    ["not_public", { catalogEntry: { enabled: false, adminOnly: false } }],
    ["not_public", { catalogEntry: null }],
    ["write", { write: 1 }],
  ];
  for (const [reason, patch] of cases) {
    const pending = setup();
    assert.equal(pending.early.takeCandidate({ ...OK_GATE, ...patch }), null, reason);
    assert.equal(pending.signals[0]!.aborted, true, `${reason}: request aborted`);
    assert.equal(pending.early.debugState().lastReason, reason);
    const settled = setup();
    settled.d.resolve({ value: ["ghost"], etag: '"r-1"' });
    await tick();
    assert.equal(settled.early.takeCandidate({ ...OK_GATE, ...patch }), null, `${reason} (settled)`);
  }
});

test("identity change after the first resolution, logout, or discard (navigation, write, unmount): aborted immediately", async () => {
  for (const seq of [["anon", "u:1"], ["u:1", "anon"], ["u:1", "u:2"], ["anon", null]] as Array<Array<string | null>>) {
    const { early, signals } = setup();
    early.noteIdentity(null);
    for (const k of seq) early.noteIdentity(k);
    assert.equal(early.isLive(), false, JSON.stringify(seq));
    assert.equal(signals[0]!.aborted, true, "aborted now, not after a timeout");
    assert.equal(early.takeCandidate(OK_GATE), null);
  }
  for (const reason of ["navigation_intent", "route", "write", "logout", "unmount"]) {
    const { early, signals } = setup();
    early.discard(reason);
    assert.equal(signals[0]!.aborted, true, reason);
    assert.equal(early.takeCandidate(OK_GATE), null);
  }
});

test("hard timeout aborts a hung request", async () => {
  const { early, signals, fireTimeout } = setup();
  fireTimeout();
  assert.equal(signals[0]!.aborted, true);
  assert.equal(early.takeCandidate(OK_GATE), null);
});
