import React from "react";
import { galaxyTravelOverlayStyle } from "../utils/galaxyTravelStyle";

/**
 * Full-viewport travel veil during galaxy transitions. React renders it at the
 * travel's start, mid-travel swap and end only; per-frame progress is applied
 * to the element directly through `elRef` (utils/galaxyTravelStyle), so
 * the App shell does not re-render every animation frame.
 */
export function GalaxyTravelOverlay({
  active,
  fromProposal,
  toProposal,
  progress = 0,
  reducedMotion = false,
  elRef,
}) {
  if (!active) return null;
  const { opacity, transform } = galaxyTravelOverlayStyle(progress, reducedMotion);

  return (
    <div
      ref={elRef}
      className="galaxyTravelOverlay"
      style={{
        opacity,
        transform,
        background: `radial-gradient(ellipse at 50% 45%, ${
          toProposal?.visualTheme?.nebulaFrom || "rgba(30,41,59,0.4)"
        } 0%, ${fromProposal?.visualTheme?.nebulaTo || "rgba(2,6,23,0.85)"} 70%)`,
        pointerEvents: "none",
      }}
      aria-hidden="true"
    />
  );
}
