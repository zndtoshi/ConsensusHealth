import { getProposalPresentation, stanceColor } from "../config/proposalPresentation";
import { ProposalMark } from "./ProposalMark";

/**
 * The two answers' identity marks side by side, each in its own impartial
 * accent, for compact places (menu option, overview tile). Renders nothing for
 * a question without marks. Decorative: the title next to it names the question.
 */
export function ProposalMarkPair({ proposal, size = 15, className = "" }) {
  const marks = getProposalPresentation(proposal).marks;
  if (!marks?.against || !marks?.approve) return null;
  return (
    <span className={`proposalMarkPair ${className}`.trim()} aria-hidden="true">
      <ProposalMark mark={marks.against} size={size} style={{ color: stanceColor(proposal, "against", "base") }} />
      <ProposalMark mark={marks.approve} size={size} style={{ color: stanceColor(proposal, "approve", "base") }} />
    </span>
  );
}
