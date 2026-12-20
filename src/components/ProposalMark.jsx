/**
 * Small original identity marks for answers of a comparison question. Shapes
 * only (no names or question text live here); the answer's name is always
 * shown next to the mark, so the mark itself is decorative.
 *
 * - "hash-stone": a rounded stone with an etched hash.
 * - "waymarker": a standing waymarker stone with an etched upward arrow.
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
    <>
      <path
        d="M7.6 19.6V9.4c0-3 2-5.2 4.4-5.2s4.4 2.2 4.4 5.2v10.2Z"
        fill="currentColor"
        fillOpacity="0.18"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M4.6 19.9h14.8M9.8 12.3 12 10.1l2.2 2.2M12 10.5v6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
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
