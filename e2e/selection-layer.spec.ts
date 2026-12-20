/**
 * Selection animation frames blit cached runs of unmoved avatars in their paint
 * slot (utils/selectionStaticLayer). In ?debugPerformance=1 the app compares each
 * cached base pass with a same-frame reference: the plain base pass replayed onto
 * the same live halos/background at the same transform and poses. Faces must
 * match; glow pixels may round by a few levels on a small fraction of the canvas.
 */
import type { Browser, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { skipNewStancesIntro } from "./helpers";

const SEEDS = [
  "adam3us", "aantonop", "achow101", "matteopelleg", "owenkemeys", "elinagar", "1914ad", "2140data",
  "21milinfinity", "_checkmatey_", "_pyblock_", "adamsimecka", "adelgary", "aeonbtc", "arshbot",
  "arthur_van_pelt", "asanoha_gold", "bamskki", "bankydatanky", "beautyon_", "ben_dewaal", "benjustman",
  "bigseanharris", "bill_fowler_", "bitbello", "bitcoin_bugle", "bitcoinallcaps", "bitcoinapolis55",
  "bitcoinbeachbr", "bitcoinbombadil", "bitcoinmotorist", "bitcoinscoresby", "bitmexresearch", "bitschmidty",
];
const roster = Array.from({ length: 300 }, (_, i) => ({
  x_user_id: `77200000000${String(i).padStart(5, "0")}`,
  handle: `sell_${i}`,
  name: `Layer ${i}`,
  followers_count: 1500 + ((i * 7919) % 97) * 9000,
  stance: (["against", "neutral", "approve"] as const)[i % 3],
  avatar_path: `/avatars/${SEEDS[i % SEEDS.length]}.jpg`,
  stance_explanation:
    i % 4 === 0
      ? { proposal_id: "quantum-freeze", stance_at_verification: (["against", "neutral", "approve"] as const)[i % 3], tweet_text: `Reason ${i}`, canonical_url: "" }
      : null,
}));

type Rect = { x: number; y: number; w: number };
type Ref = {
  runs: number;
  reused: number;
  built: boolean;
  faceMax: number;
  glowMax: number;
  ringMax: number;
  changed: number;
  total: number;
  interior: number;
  control: number;
  /** Production portraits from the start of this pass up to the base pass: run builds (true build overhead). */
  build: number;
  /** Production portraits in this frame's cached base pass (plain-drawn nodes; blits are not portraits). */
  baseCached: number;
  /** Portraits of the plain base pass for the SAME frame (first replay). */
  plainBase: number;
};
type Scene = { path: string; mock: boolean };

/** Composited as D·k + C from two 8-bit surfaces: a few levels of rounding. */
const GLOW_TOLERANCE = 4;
const FACE_TOLERANCE = 1;
const CHANGED_FRACTION = 0.02;
const T0 = new Date("2026-12-14T10:00:00Z");
const T1 = new Date("2026-12-14T10:00:30Z");

type Opts = { width?: number; height?: number; dpr?: number; reference?: boolean };

async function run(browser: Browser, layer: boolean, scene: Scene, opts: Opts = {}) {
  const context = await browser.newContext({
    viewport: { width: opts.width ?? 1280, height: opts.height ?? 800 },
    deviceScaleFactor: opts.dpr ?? 1,
  });
  const page: Page = await context.newPage();
  await skipNewStancesIntro(page);
  await page.addInitScript(([on, reference]) => {
    type Face = { x: number; y: number; side: number; radius: number; stroke: number };
    type Hook = {
      results: Ref[];
      before(c: HTMLCanvasElement): void;
      after(c: HTMLCanvasElement, replay: (ctx: CanvasRenderingContext2D) => void, info: { runs: number; reused: number; built: boolean; faces: Face[] }): void;
    };
    const w = window as unknown as {
      __portraits: number;
      /** Monotonic production-portrait count (never reset): basis of the per-pass marks. */
      __mono: number;
      __replayPortraits: number;
      /** __mono at the last full clear of the graph canvas. */
      __clearMark: number;
      /** Portraits rasterized for run surfaces (drawn after a full clear, copied out to a run). */
      __buildPortraits: number;
      __blits: number;
      __replaying: boolean;
      __rects: Record<string, Rect>;
      __chSelectionStaticLayer?: boolean;
      __chSelectionReference?: Hook;
    };
    w.__replaying = false;
    w.__replayPortraits = 0;
    w.__mono = 0;
    w.__clearMark = 0;
    w.__buildPortraits = 0;
    if (!on) w.__chSelectionStaticLayer = false;
    else if (reference) {
      // Same-frame reference: snapshot the live halos/background before the
      // base pass, replay the plain pass onto it, compare with the cached pass.
      let snap: HTMLCanvasElement | null = null;
      let build = 0;
      let buildMark = 0;
      let baseStart = 0;
      w.__chSelectionReference = {
        results: [],
        before(c) {
          // A frame's run builds happen inside its cached pass, before the
          // base pass: everything rasterized for runs since the last frame.
          build = w.__buildPortraits - buildMark;
          buildMark = w.__buildPortraits;
          baseStart = w.__mono;
          snap = document.createElement("canvas");
          snap.width = c.width;
          snap.height = c.height;
          snap.getContext("2d")!.drawImage(c, 0, 0);
        },
        after(c, replay, info) {
          if (!snap) return;
          const baseCached = w.__mono - baseStart;
          // Same canvas, device and pose: read the cached pass, restore the
          // backdrop, replay the plain pass on the SAME context (twice: the
          // second is a plain-vs-plain control), then put the cached pixels back.
          const g = c.getContext("2d")!;
          const copy = (dst: CanvasRenderingContext2D, src: HTMLCanvasElement) => {
            dst.save();
            dst.setTransform(1, 0, 0, 1, 0, 0);
            dst.globalAlpha = 1;
            dst.globalCompositeOperation = "copy";
            dst.drawImage(src, 0, 0);
            dst.restore();
          };
          const cachedCopy = document.createElement("canvas");
          cachedCopy.width = c.width;
          cachedCopy.height = c.height;
          copy(cachedCopy.getContext("2d")!, c);
          const a = g.getImageData(0, 0, c.width, c.height).data;
          const plain = () => {
            copy(g, snap!);
            g.save();
            w.__replaying = true;
            try {
              replay(g);
            } finally {
              w.__replaying = false;
              g.restore();
            }
            return g.getImageData(0, 0, c.width, c.height).data;
          };
          w.__replayPortraits = 0;
          const b = plain();
          const plainBase = w.__replayPortraits;
          const b2 = plain();
          copy(g, cachedCopy);
          let control = 0;
          for (let i = 0; i < b.length; i++) if (b[i] !== b2[i]) control += 1;
          // Genuine opaque portrait interiors only: inside the rounded square,
          // clear of the anti-aliased border and corner curves.
          // 0 = elsewhere, 2 = portrait square ring (corners/border), 1 = opaque interior.
          const face = new Uint8Array(c.width * c.height);
          let interior = 0;
          for (const f of info.faces) {
            // Whole square first (2 = corner/border ring, reported separately).
            for (let y = Math.max(0, Math.floor(f.y)); y < Math.min(c.height, Math.ceil(f.y + f.side)); y++) {
              for (let x = Math.max(0, Math.floor(f.x)); x < Math.min(c.width, Math.ceil(f.x + f.side)); x++) face[y * c.width + x] = 2;
            }
          }
          for (const f of info.faces) {
            const m = f.stroke + 1.5;
            const r = Math.max(0, f.radius - m);
            const ix0 = f.x + m, iy0 = f.y + m, ix1 = f.x + f.side - m, iy1 = f.y + f.side - m;
            if (ix1 - ix0 < 1 || iy1 - iy0 < 1) continue;
            for (let y = Math.max(0, Math.floor(iy0)); y < Math.min(c.height, Math.ceil(iy1)); y++) {
              for (let x = Math.max(0, Math.floor(ix0)); x < Math.min(c.width, Math.ceil(ix1)); x++) {
                const px = x + 0.5, py = y + 0.5;
                if (px - 0.5 < ix0 || px + 0.5 > ix1 || py - 0.5 < iy0 || py + 0.5 > iy1) continue;
                const cx = Math.min(Math.max(px, ix0 + r), ix1 - r), cy = Math.min(Math.max(py, iy0 + r), iy1 - r);
                // Corner zones: the whole pixel within the inset corner circle.
                if (Math.hypot(px - cx, py - cy) > Math.max(0, r - 0.75)) continue;
                face[y * c.width + x] = 1;
                interior += 1;
              }
            }
          }
          let faceMax = 0, glowMax = 0, ringMax = 0, changed = 0;
          for (let i = 0, q = 0; i < a.length; i += 4, q++) {
            // Premultiplied (what is composited); alpha directly.
            let d = Math.abs(a[i + 3]! - b[i + 3]!);
            for (let k = 0; k < 3; k++) {
              d = Math.max(d, Math.abs(Math.round((a[i + k]! * a[i + 3]!) / 255) - Math.round((b[i + k]! * b[i + 3]!) / 255)));
            }
            if (!d) continue;
            changed += 1;
            if (face[q] === 1) faceMax = Math.max(faceMax, d);
            else if (face[q] === 2) ringMax = Math.max(ringMax, d);
            else glowMax = Math.max(glowMax, d);
          }
          this.results.push({
            runs: info.runs,
            reused: info.reused,
            built: info.built,
            faceMax,
            glowMax,
            ringMax,
            changed,
            total: c.width * c.height,
            interior,
            control,
            build,
            baseCached,
            plainBase,
          });
          snap = null;
        },
      };
    }
    w.__portraits = 0;
    w.__blits = 0;
    w.__rects = {};
    const P = CanvasRenderingContext2D.prototype;
    const orig = P.drawImage as unknown as (this: CanvasRenderingContext2D, ...a: unknown[]) => void;
    (P as unknown as { drawImage: unknown }).drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
      const img = a[0];
      const c0 = this.canvas;
      if (
        img instanceof HTMLCanvasElement &&
        img.isConnected &&
        img.style.touchAction === "none" &&
        c0.dataset.selectionRun &&
        !w.__replaying
      ) {
        // A run copied out of the graph canvas: the portraits drawn since the
        // last full clear were rasterized for this run surface.
        w.__buildPortraits += w.__mono - w.__clearMark;
        w.__clearMark = w.__mono;
      }
      if (img instanceof HTMLCanvasElement && img.dataset.selectionRun && c0.isConnected && c0.style.touchAction === "none") {
        w.__blits += 1; // cached run composited onto the graph
      }
      const portrait = img instanceof HTMLImageElement && /\/avatar(s|-thumbs)\//.test(img.src) && !img.src.includes("_missing") && a.length >= 5;
      if (portrait && w.__replaying) w.__replayPortraits += 1; // the same-frame plain pass
      if (!w.__replaying && portrait && img instanceof HTMLImageElement) {
        w.__mono += 1;
        w.__portraits += 1; // production draws: main and run surfaces (not the test replay)
        if (c0.isConnected && c0.style.touchAction === "none") {
          const t = this.getTransform();
          const dpr = c0.width / c0.getBoundingClientRect().width;
          w.__rects[img.src] = { x: (t.a * (a[1] as number) + t.e) / dpr, y: (t.d * (a[2] as number) + t.f) / dpr, w: (t.a * (a[3] as number)) / dpr };
        }
      }
      return orig.apply(this, a);
    };
    const origClear = P.clearRect;
    P.clearRect = function (this: CanvasRenderingContext2D, x: number, y: number, cw: number, ch: number) {
      const c0 = this.canvas;
      if (c0.isConnected && c0.style.touchAction === "none" && x <= 0 && y <= 0 && cw >= c0.width && ch >= c0.height) {
        const t = this.getTransform();
        if (t.a === 1 && t.d === 1 && t.e === 0 && t.f === 0) w.__clearMark = w.__mono;
      }
      return origClear.call(this, x, y, cw, ch);
    };
  }, [layer, opts.reference ?? true] as const);
  if (scene.mock) await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (r) => r.fulfill({ json: roster }));
  await page.clock.install({ time: T0 });
  await page.goto(`${scene.path}?debugPerformance=1`);
  await expect
    .poll(() => page.evaluate(() => Object.keys((window as unknown as { __rects: object }).__rects).length), { timeout: 20_000 })
    .toBeGreaterThan(20);
  await page.waitForLoadState("networkidle");
  let prev = -1;
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(500);
    const now = await page.evaluate(() => Object.keys((window as unknown as { __rects: object }).__rects).length);
    if (now === prev) break;
    prev = now;
  }
  await page.clock.pauseAt(T1);
  const box = (await page.locator('canvas[style*="touch-action: none"]').boundingBox())!;
  const rects = await page.evaluate(() => Object.values((window as unknown as { __rects: Record<string, Rect> }).__rects));
  const targets = [...rects].sort((a, b) => b.w - a.w).slice(0, 4);
  await page.evaluate(() => {
    const w = window as unknown as { __portraits: number; __blits: number };
    w.__portraits = 0;
    w.__blits = 0;
  });
  for (const t of targets) {
    // Rapid switch: the next avatar is clicked while the previous one still grows.
    await page.mouse.click(box.x + t.x + t.w / 2, box.y + t.y + t.w / 2);
    for (let f = 0; f < 4; f++) await page.clock.runFor(17);
  }
  await page.clock.runFor(2_000); // every layer settles
  const out = await page.evaluate(() => {
    const w = window as unknown as { __portraits: number; __blits: number; __chSelectionReference?: { results: Ref[] } };
    return { portraits: w.__portraits, blits: w.__blits, refs: [...(w.__chSelectionReference?.results ?? [])] };
  });
  // Settled: later frames are full draws, no run is blitted.
  const blitsBefore = out.blits;
  await page.clock.runFor(500);
  const blitsAfter = await page.evaluate(() => (window as unknown as { __blits: number }).__blits);
  await context.close();
  return { ...out, settledBlits: blitsAfter - blitsBefore };
}

for (const scene of [
  { path: "/topic/quantum-freeze", mock: true }, // dense controlled Coin scene (300 avatars)
  { path: "/bip/110", mock: false }, // real BIP110 seed roster
] as Scene[]) {
  test(`rapid selection switches on ${scene.path}: cached runs reused, same picture as the same-frame plain pass`, async ({ browser }) => {
    test.setTimeout(180_000);
    const full = await run(browser, false, scene);
    const cached = await run(browser, true, scene);
    expect(full.blits, "comparison run never uses the layer").toBe(0);
    const refs = cached.refs;
    const reusedFrames = refs.filter((r) => r.reused > 0).length;
    console.log(
      `selection-layer ${scene.path}: portraits full=${full.portraits} cached=${cached.portraits} blits=${cached.blits} ` +
        `frames=${refs.length} built=${refs.filter((r) => r.built).length} reusedFrames=${reusedFrames} ` +
        `faceMax=${Math.max(0, ...refs.map((r) => r.faceMax))} glowMax=${Math.max(0, ...refs.map((r) => r.glowMax))} ` +
        `ringMax=${Math.max(0, ...refs.map((r) => r.ringMax))} minInterior=${Math.min(...refs.map((r) => r.interior))} maxChanged=${Math.max(0, ...refs.map((r) => r.changed / r.total)).toFixed(4)}`
    );
    expect(refs.length, "selection frames went through the cached path").toBeGreaterThan(4);
    // Frames that blitted runs from an EARLIER build (build frames excluded).
    expect(reusedFrames, "cached runs reused on later frames").toBeGreaterThan(3);
    expect(refs.filter((r) => r.reused > 0 && r.built).length, "a build frame never counts as reuse").toBe(0);
    // Workload on the SAME rendered frames: cached (run builds + plainly drawn
    // nodes) vs the plain base pass replayed for exactly those frames. Totals of
    // two independent runs are not comparable: asynchronous repaints (avatar
    // loads, replies) land in real time and may add whole extra frames to either.
    const cachedWork = refs.reduce((sum, r) => sum + r.build + r.baseCached, 0);
    const plainWork = refs.reduce((sum, r) => sum + r.plainBase, 0);
    const buildWork = refs.reduce((sum, r) => sum + r.build, 0);
    console.log(`selection-layer ${scene.path}: same-frame work cached=${cachedWork} (builds ${buildWork}) plain=${plainWork}`);
    expect(buildWork, "build overhead is measured").toBeGreaterThan(0);
    expect(refs.every((r) => r.plainBase > 0), "every frame has a plain replay to compare").toBe(true);
    expect(cachedWork, "the cache saves portrait work on the same frames, builds included").toBeLessThan(plainWork);
    for (const r of refs) {
      expect(r.control, "plain replay is deterministic on the graph context").toBe(0);
      expect(r.interior, "portrait interiors were compared").toBeGreaterThan(1000);
      expect(r.faceMax, JSON.stringify(r)).toBeLessThanOrEqual(FACE_TOLERANCE);
      // Outside the interiors (glows, corners, borders): bounded rounding.
      expect(Math.max(r.glowMax, r.ringMax), JSON.stringify(r)).toBeLessThanOrEqual(GLOW_TOLERANCE);
      expect(r.changed / r.total, JSON.stringify(r)).toBeLessThanOrEqual(CHANGED_FRACTION);
    }
    expect(cached.settledBlits, "settled frames are full draws").toBe(0);
  });
}

test("above the peak pixel budget (1920×1080 at DPR 3) nothing is cached: plain drawing", async ({ browser }) => {
  test.setTimeout(180_000);
  const big = await run(browser, true, { path: "/topic/quantum-freeze", mock: true }, { width: 1920, height: 1080, dpr: 3, reference: false });
  expect(big.blits, "no run surface is built or blitted").toBe(0);
  expect(big.portraits, "the animation still draws").toBeGreaterThan(0);
});
