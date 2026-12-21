import test from "node:test";
import assert from "node:assert/strict";
import {
  anchoredPan,
  fitForInputs,
  layerCoversViewport,
  layerTransform,
  overscanMargin,
  transformScreenRects,
  LAYER_PIXEL_BUDGET,
  type FitInputs,
} from "./cameraLayer.js";
import { applySparseFitCap } from "./sparseFitCap.js";

const dense: FitInputs = {
  minX: -400, minY: -300, maxX: 400, maxY: 300,
  cw: 1200, ch: 800, baseFitScale: 1.1, maxNodeSide: 40, visibleFitCount: 300,
  viewportTop: 60, viewportHeight: 700, pad: 28,
};

test("fit: dense scene is independent of zoom until the sparse cap binds", () => {
  const a = fitForInputs(dense, 1);
  const b = fitForInputs(dense, 2);
  assert.deepEqual(a, b);
  assert.equal(a.scale, 1.1);
  // At deep zoom the cap (largest avatar ≤ 0.72 × short side) binds and fit shrinks.
  const deep = fitForInputs(dense, 40);
  assert.ok(deep.scale < 1.1);
  assert.equal(
    deep.scale,
    applySparseFitCap({ fitScale: 1.1, maxNodeSide: 40, visibleNodeCount: 300, viewportWidth: 1200, viewportHeight: 800, userScaleMul: 40 })
  );
});

test("fit: sparse scene preserves its base fit so 3× manual zoom triples painted size", () => {
  const sparse: FitInputs = { ...dense, visibleFitCount: 1, maxNodeSide: 100, baseFitScale: 5 };
  const s1 = fitForInputs(sparse, 1);
  const s3 = fitForInputs(sparse, 3);
  assert.deepEqual(s1, s3);
  assert.equal(Math.round(sparse.maxNodeSide * s1.scale), 78);
  assert.equal(Math.round(sparse.maxNodeSide * s3.scale * 3), 234);
});

test("fit: narrow screens top-align a width-limited cloud", () => {
  const phone: FitInputs = { ...dense, cw: 390, ch: 844, viewportTop: 200, viewportHeight: 600, baseFitScale: 0.4, minY: -100, maxY: 100 };
  const f = fitForInputs(phone, 1);
  // Top of the cloud sits at viewportTop + pad.
  assert.ok(Math.abs(f.ty + phone.minY * f.scale - (phone.viewportTop + phone.pad)) < 1e-9);
});

test("layer transform: pan only is a pure translation; zoom is anchored", () => {
  const from = { scale: 2, tx: 100, ty: 50 };
  assert.deepEqual(layerTransform(from, { scale: 2, tx: 130, ty: 40 }), { r: 1, dx: 30, dy: -10 });
  const to = { scale: 3, tx: -20, ty: 10 };
  const t = layerTransform(from, to);
  // A world point maps to the same screen point whether drawn live or via the snapshot.
  for (const [wx, wy] of [[0, 0], [17, -9], [-120, 44]] as const) {
    const s0x = wx * from.scale + from.tx;
    const s0y = wy * from.scale + from.ty;
    assert.ok(Math.abs(s0x * t.r + t.dx - (wx * to.scale + to.tx)) < 1e-9);
    assert.ok(Math.abs(s0y * t.r + t.dy - (wy * to.scale + to.ty)) < 1e-9);
  }
});

test("coverage: zoom-in about an interior point covers; zoom-out or a shifted zoom does not", () => {
  const cw = 800, ch = 600;
  const zoomAbout = (r: number, sx: number, sy: number) => ({ r, dx: sx - sx * r, dy: sy - sy * r });
  assert.equal(layerCoversViewport({ r: 1, dx: 0, dy: 0 }, cw, ch), true);
  assert.equal(layerCoversViewport(zoomAbout(1.3, 400, 300), cw, ch), true);
  assert.equal(layerCoversViewport(zoomAbout(1.3, 0, 0), cw, ch), true);
  assert.equal(layerCoversViewport(zoomAbout(0.9, 400, 300), cw, ch), false);
  assert.equal(layerCoversViewport({ r: 1.1, dx: 10, dy: 0 }, cw, ch), false);
});

test("screen rects follow the snapshot; anchored pan keeps the cursor's world point", () => {
  const t = { r: 2, dx: -100, dy: 20 };
  assert.deepEqual(transformScreenRects([{ x: 10, y: 5, side: 8, key: "a" }], t), [{ x: -80, y: 30, side: 16, key: "a" }]);
  const fit = { scale: 0.5, tx: 40, ty: 60 };
  const { panX, panY } = anchoredPan(fit, 3, 100, -50, 300, 200);
  const scale = fit.scale * 3;
  assert.ok(Math.abs(100 * scale + fit.tx + panX - 300) < 1e-9);
  assert.ok(Math.abs(-50 * scale + fit.ty + panY - 200) < 1e-9);
});

test("coverage with overscan: small drags and moderate zoom-out reuse the snapshot", () => {
  const cw = 800, ch = 600, m = 200;
  assert.equal(layerCoversViewport({ r: 1, dx: 150, dy: -150 }, cw, ch, m), true);
  assert.equal(layerCoversViewport({ r: 1, dx: 250, dy: 0 }, cw, ch, m), false);
  // Zoom out about the centre to r = 0.75: (800 + 400)·0.75 = 900 ≥ 800.
  const out = (r: number) => ({ r, dx: 400 - 400 * r, dy: 300 - 300 * r });
  assert.equal(layerCoversViewport(out(0.75), cw, ch, m), true);
  assert.equal(layerCoversViewport(out(0.6), cw, ch, m), false);
});

test("overscan margin stays within the pixel budget and the size cap", () => {
  for (const [cw, ch, dpr] of [[1440, 900, 1], [1440, 900, 2], [390, 844, 3], [390, 844, 2], [3840, 2160, 2]] as const) {
    const m = overscanMargin(cw, ch, dpr);
    assert.ok(m >= 0);
    assert.ok(m <= Math.max(cw, ch) * 0.35);
    if (m > 0) assert.ok((cw + 2 * m) * (ch + 2 * m) * dpr * dpr <= LAYER_PIXEL_BUDGET, `${cw}x${ch}@${dpr}`);
  }
  assert.equal(overscanMargin(1440, 900, 1), Math.floor(1440 * 0.35));
  assert.ok(overscanMargin(390, 844, 2) > 100);
  // A viewport already over budget gets no overscan (full draws on uncover).
  assert.equal(overscanMargin(3840, 2160, 2), 0);
});
