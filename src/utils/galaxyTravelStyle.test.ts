import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyGalaxyTravelProgress, galaxyTravelOverlayStyle } from "./galaxyTravelStyle.js";

test("travel veil style matches the previous per-render formula", () => {
  for (const p of [0, 0.25, 0.45, 0.8, 1]) {
    assert.deepEqual(galaxyTravelOverlayStyle(p), { opacity: 0.25 + p * 0.45, transform: `scale(${1 + p * 0.12})` });
    assert.deepEqual(galaxyTravelOverlayStyle(p, true), { opacity: Math.min(1, p * 2), transform: "scale(1)" });
  }
  assert.deepEqual(galaxyTravelOverlayStyle(2), galaxyTravelOverlayStyle(1));
  assert.deepEqual(galaxyTravelOverlayStyle(-1), galaxyTravelOverlayStyle(0));
});

test("per-frame progress is applied to the element, not through App state", () => {
  const el = { style: {} as Record<string, string> } as unknown as HTMLElement;
  applyGalaxyTravelProgress(el, 0.5);
  assert.equal((el.style as unknown as Record<string, string>).opacity, String(0.25 + 0.5 * 0.45));
  applyGalaxyTravelProgress(null, 0.5); // unmounted: no-op
  const app = readFileSync(new URL("../App.jsx", import.meta.url), "utf8");
  const tick = app.slice(app.indexOf("const tick = (now) => {"), app.indexOf("rafId = requestAnimationFrame(tick);"));
  assert.ok(tick.length > 0);
  assert.doesNotMatch(tick, /setGalaxyTravel\(\{/, "no React state update per animation frame");
  assert.match(tick, /applyGalaxyTravelProgress\(travelOverlayElRef\.current/);
});
