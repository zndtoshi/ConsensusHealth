/** Opacity/scale of the galaxy travel veil at progress `p` (0..1). */
export function galaxyTravelOverlayStyle(progress: number, reducedMotion = false): { opacity: number; transform: string } {
  const p = Math.max(0, Math.min(1, Number(progress) || 0));
  const scale = reducedMotion ? 1 : 1 + p * 0.12;
  const opacity = reducedMotion ? Math.min(1, p * 2) : 0.25 + p * 0.45;
  return { opacity, transform: `scale(${scale})` };
}

/** Per-frame update of a mounted travel overlay element (no React render). */
export function applyGalaxyTravelProgress(el: HTMLElement | null | undefined, progress: number, reducedMotion = false): void {
  if (!el) return;
  const { opacity, transform } = galaxyTravelOverlayStyle(progress, reducedMotion);
  el.style.opacity = String(opacity);
  el.style.transform = transform;
}
