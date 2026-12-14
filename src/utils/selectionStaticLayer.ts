/**
 * Selection animation frames: cached runs of unmoved avatars.
 *
 * The base avatar pass paints nodes in a fixed order. While a selection grows or
 * shrinks only a few avatars move. A maximal block of CONSECUTIVE unmoved nodes
 * (a run) can be painted once into its own transparent layer and blitted in the
 * same slot of the order on later frames: run → moving node → run → …
 * Nothing is reordered, so overlapping glows need no closure. Each frame
 * revalidates every cached run (same members, contiguous in the current order,
 * same positions); a run that fails is painted plainly.
 */

export type Run = { start: number; end: number }; // [start, end) into the ordered list

/**
 * The longest runs of consecutive non-moving nodes, kept in paint order.
 * @param minLength shorter runs are not worth a surface
 * @param maxRuns   cap on surfaces
 */
export function longestStaticRuns<N>(
  ordered: readonly N[],
  isMoving: (n: N) => boolean,
  minLength: number,
  maxRuns: number
): Run[] {
  const runs: Run[] = [];
  let start = -1;
  for (let i = 0; i <= ordered.length; i++) {
    const still = i < ordered.length && !isMoving(ordered[i]!);
    if (still && start < 0) start = i;
    if (!still && start >= 0) {
      if (i - start >= minLength) runs.push({ start, end: i });
      start = -1;
    }
  }
  return runs
    .sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)
    .slice(0, Math.max(0, maxRuns))
    .sort((a, b) => a.start - b.start);
}

/**
 * Where each cached run sits in the current order, or null when its members are
 * no longer exactly a contiguous block there (then it must be painted plainly).
 */
export function locateRun<N>(ordered: readonly N[], indexOf: Map<N, number>, members: readonly N[]): number | null {
  if (members.length === 0) return null;
  const at = indexOf.get(members[0]!);
  if (at == null) return null;
  for (let k = 1; k < members.length; k++) if (ordered[at + k] !== members[k]) return null;
  return at;
}
