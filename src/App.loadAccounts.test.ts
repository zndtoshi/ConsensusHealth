import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appSrc = readFileSync(join(root, "src", "App.jsx"), "utf8");

test("roster loads refuse any seed fallback when the community API fails or denies (every build)", () => {
  assert.match(appSrc, /community_unavailable/);
  // A failed, denied or speculative read never falls back to the static seed
  // (it would bypass privacy suppressions and removals) — not even in dev.
  assert.doesNotMatch(appSrc, /accounts_stanced\.json/);
  assert.doesNotMatch(appSrc, /Dev-only fixture fallback/);
  assert.doesNotMatch(appSrc, /seedEnrichment|upsert\(a, "seeded"\)/);
});

test("maintenance errBox does not render raw err string to users", () => {
  assert.match(appSrc, /Consensus Health is having trouble loading/);
  assert.match(appSrc, /errRequestId/);
  assert.match(appSrc, /Reference:/);
  // Must not dump `{err}` into the alert body.
  assert.doesNotMatch(appSrc, /marginBottom: 12 \}>\{err\}<\/div>/);
});
