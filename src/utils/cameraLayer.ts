/**
 * Camera-gesture helpers for the galaxy canvas: the fit as a function of the
 * user zoom, and the anchored transform that maps a world-layer snapshot taken
 * at one view onto the current view (pan, wheel and pinch share it).
 */
import { applySparseFitCap } from "./sparseFitCap";
import { fitTranslationForBounds, narrowFitTy } from "./galaxyViewport";

/** Everything the automatic fit depends on except the user zoom. */
export type FitInputs = {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cw: number;
  ch: number;
  /** Fit scale before the sparse-scene cap (which depends on the zoom). */
  baseFitScale: number;
  maxNodeSide: number;
  visibleFitCount: number;
  viewportTop: number;
  viewportHeight: number;
  pad: number;
};

export type Fit = { scale: number; tx: number; ty: number };
export type View = { scale: number; tx: number; ty: number };

/** The automatic fit for `scaleMul`, exactly as a full draw computes it. */
export function fitForInputs(inp: FitInputs, scaleMul: number): Fit {
  const mul = Number.isFinite(scaleMul) && scaleMul > 0 ? scaleMul : 1;
  const scale = applySparseFitCap({
    fitScale: inp.baseFitScale,
    maxNodeSide: inp.maxNodeSide,
    visibleNodeCount: inp.visibleFitCount,
    viewportWidth: inp.cw,
    viewportHeight: inp.ch,
    userScaleMul: mul,
  });
  const { fitTx, fitTy: centered } = fitTranslationForBounds({
    minX: inp.minX,
    minY: inp.minY,
    maxX: inp.maxX,
    maxY: inp.maxY,
    cw: inp.cw,
    ch: inp.viewportHeight,
    fitScale: scale,
  });
  const ty = narrowFitTy({
    minY: inp.minY,
    maxY: inp.maxY,
    fitScale: scale,
    centeredTy: centered + inp.viewportTop,
    viewportTop: inp.viewportTop,
    viewportHeight: inp.viewportHeight,
    width: inp.cw,
    pad: inp.pad,
  });
  return { scale, tx: fitTx, ty };
}

/** Screen transform taking a snapshot drawn at `from` to its place at `to`. */
export type LayerTransform = { r: number; dx: number; dy: number };

export function layerTransform(from: View, to: View): LayerTransform {
  const r = to.scale / from.scale;
  return { r, dx: to.tx - from.tx * r, dy: to.ty - from.ty * r };
}

/**
 * True when the transformed snapshot covers the viewport. The snapshot holds the
 * viewport at capture plus `margin` CSS px of overscan on every side, i.e. the
 * capture-time screen rect [-margin, cw + margin] × [-margin, ch + margin].
 */
export function layerCoversViewport(t: LayerTransform, cw: number, ch: number, margin = 0, tolPx = 0.5): boolean {
  const left = t.dx - margin * t.r;
  const top = t.dy - margin * t.r;
  const right = t.dx + (cw + margin) * t.r;
  const bottom = t.dy + (ch + margin) * t.r;
  return left <= tolPx && top <= tolPx && right >= cw - tolPx && bottom >= ch - tolPx;
}

/** Device-pixel budget for the overscanned world snapshot (one RGBA canvas). */
export const LAYER_PIXEL_BUDGET = 8_000_000;
/** Overscan never exceeds this fraction of the larger viewport side. */
export const LAYER_MAX_MARGIN_FRACTION = 0.35;

/**
 * Overscan margin (CSS px) for a cw × ch viewport at `dpr`: as large as the
 * fraction cap allows while (cw + 2m)(ch + 2m)·dpr² stays within the budget.
 */
export function overscanMargin(cw: number, ch: number, dpr: number, budget = LAYER_PIXEL_BUDGET): number {
  const w = Math.max(1, cw);
  const h = Math.max(1, ch);
  const d = Math.max(1, dpr);
  const cap = Math.floor(Math.max(w, h) * LAYER_MAX_MARGIN_FRACTION);
  // Largest m with (w + 2m)(h + 2m) ≤ budget / d²: 4m² + 2(w + h)m + wh − B ≤ 0.
  const B = budget / (d * d);
  const disc = 4 * (w + h) * (w + h) - 16 * (w * h - B);
  if (disc < 0 || w * h >= B) return 0;
  const m = Math.floor((-2 * (w + h) + Math.sqrt(disc)) / 8);
  return Math.max(0, Math.min(cap, m));
}

/** A snapshot is only reused within this zoom ratio band (sharpness / detail). */
export const LAYER_MAX_UPSCALE = 1.6;

export type ScreenRect = { x: number; y: number; side: number };

/** Moves screen-space avatar boxes captured with the snapshot to the current view. */
export function transformScreenRects<T extends ScreenRect>(rects: readonly T[], t: LayerTransform): T[] {
  return rects.map((a) => ({ ...a, x: a.x * t.r + t.dx, y: a.y * t.r + t.dy, side: a.side * t.r }));
}

/**
 * World pan that keeps world point (wx, wy) under screen point (sx, sy) at the
 * new zoom, given the fit at that zoom (cursor / pinch-midpoint anchoring).
 */
export function anchoredPan(fit: Fit, scaleMul: number, wx: number, wy: number, sx: number, sy: number) {
  const scale = fit.scale * scaleMul;
  return { panX: sx - fit.tx - wx * scale, panY: sy - fit.ty - wy * scale };
}
