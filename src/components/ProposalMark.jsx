import React from "react";

/**
 * Small original identity marks for answers of a comparison question. Shapes
 * only (no names or question text live here); the answer's name is always
 * shown next to the mark, so the mark itself is decorative.
 *
 * - "hash-stone": a rounded stone with an etched hash.
 * - "waymarker": three stacked trail stones.
 *
 * Both share one 24×24 box, stroke weight and fill opacity so neither reads
 * as the favoured answer.
 */
const MARKS = {
  "hash-stone": (
    <>
      <path
        d="M4.7 10.1c.6-3.6 3.7-5.7 7.6-5.6 4 .1 6.9 2.5 7.2 6 .3 3.8-1.8 7.7-6.4 8.9-4.4 1.1-8.1-.9-8.6-4.6-.2-1.5-.1-3 .2-4.7Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M10.3 8.4 9.5 16M14.5 8.4 13.7 16M8.2 10.9h8.2M7.8 13.6h8.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </>
  ),
  waymarker: (
    <g fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M10 7.8c-.9-.3-.8-1.7.1-2.5 1-.9 3.1-1.5 4.2-.9 1 .5 1.7 1.9 1.2 2.7-.5.9-4.4 1.1-5.5.7Z" />
      <path d="M7.1 13.1c-1.3-.5-.7-2.5 1-3.1 1.6-.6 5.1-.7 7.2-.2 1.6.4 2.6 1.8 1.9 2.7-.9 1.1-8.4 1.3-10.1.6Z" />
      <path d="M4.8 19.1c-1.5-.5-1.5-2 .3-3 2.5-1.3 10.8-1.7 13.4-.6 1.9.8 2.7 2.5 1.3 3.4-1.9 1.1-12.6 1-15 .2Z" />
    </g>
  ),
};

function isKnownProposalMark(mark) {
  return typeof mark === "string" && Object.prototype.hasOwnProperty.call(MARKS, mark);
}

export function ProposalMark({ mark, size = 16, className = "", style }) {
  if (!isKnownProposalMark(mark)) return null;
  return (
    <svg
      className={`proposalMark ${className}`.trim()}
      data-mark={mark}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      {MARKS[mark]}
    </svg>
  );
}
