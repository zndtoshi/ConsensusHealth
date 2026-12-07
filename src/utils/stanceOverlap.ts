/**
 * Admin-only "Never freeze + BIP110 approve" overlap (CH-ADMIN-STANCE-OVERLAP).
 *
 * Read-only: given the current public BIP110 roster (`/api/community?proposal=
 * bip110`, which already applies removals and privacy suppression), decide
 * which Coin freeze accounts approve BIP110. Identity rules:
 * - A real X user ID (digit snowflake, compared losslessly as a string) takes
 *   precedence: when both sides have one, only an equal ID matches — two
 *   different real IDs never match because their handles coincide, and a
 *   renamed handle with the same real ID still matches.
 * - The normalized exact handle is used only when at least one side has no
 *   real ID (e.g. manual identities `manual:<handle>`).
 * - Ambiguous handle fallbacks (several BIP110 records for the handle that
 *   disagree on the stance) do not match.
 */

/** The only account allowed to see the overlap filter. */
const OVERLAP_ADMIN_HANDLE = "zndtoshi";
/** Galaxy the filter applies to, and the galaxy it intersects with. */
export const OVERLAP_TARGET_PROPOSAL_ID = "quantum-freeze";
export const OVERLAP_SOURCE_PROPOSAL_ID = "bip110";

type Identity = { handle?: unknown; x_user_id?: unknown; xUserId?: unknown; stance?: unknown };

function normalizeHandle(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "");
}

/** Real X user ID as a lossless digit string, else null (manual/missing ids). */
function realXUserId(account: Identity): string | null {
  const raw = account?.x_user_id ?? account?.xUserId;
  if (typeof raw === "bigint") return raw.toString();
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  return /^\d+$/.test(s) ? s : null;
}

/** Strict stance read: only explicit approve/support counts as approve. */
function stanceOf(value: unknown): "approve" | "against" | "neutral" | null {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "approve" || v === "support") return "approve";
  if (v === "against") return "against";
  if (v === "neutral") return "neutral";
  return null;
}

/** Signed-in @zndtoshi only (not other stance analysts, not signed-out visitors). */
export function canUseStanceOverlapFilter(me: { authenticated?: unknown; handle?: unknown } | null | undefined): boolean {
  return me?.authenticated === true && normalizeHandle(me?.handle) === OVERLAP_ADMIN_HANDLE;
}

export type Bip110StanceIndex = {
  /** Real X user ID → stance of that BIP110 record. */
  byRealId: Map<string, "approve" | "against" | "neutral" | null>;
  /** Normalized handle → BIP110 records with that handle. */
  byHandle: Map<string, Array<{ realId: string | null; stance: "approve" | "against" | "neutral" | null }>>;
};

/** Index the current public BIP110 roster by real ID and by normalized handle. */
export function buildBip110StanceIndex(users: readonly Identity[]): Bip110StanceIndex {
  const byRealId = new Map<string, "approve" | "against" | "neutral" | null>();
  const byHandle = new Map<string, Array<{ realId: string | null; stance: "approve" | "against" | "neutral" | null }>>();
  for (const u of Array.isArray(users) ? users : []) {
    const realId = realXUserId(u);
    const handle = normalizeHandle(u?.handle);
    const stance = stanceOf(u?.stance);
    if (realId) {
      // Duplicate real IDs that disagree are ambiguous: never treat as approve.
      const prev = byRealId.get(realId);
      byRealId.set(realId, prev === undefined || prev === stance ? stance : null);
    }
    if (handle) {
      const list = byHandle.get(handle);
      if (list) list.push({ realId, stance });
      else byHandle.set(handle, [{ realId, stance }]);
    }
  }
  return { byRealId, byHandle };
}

/** Does this account approve BIP110 in the indexed current roster? */
export function approvesBip110(account: Identity, index: Bip110StanceIndex): boolean {
  const realId = realXUserId(account);
  if (realId && index.byRealId.has(realId)) return index.byRealId.get(realId) === "approve";
  const handle = normalizeHandle(account?.handle);
  if (!handle) return false;
  // Handle fallback: skip records that carry a DIFFERENT real ID (a different
  // person who happens to share the handle) when this account has a real ID.
  const candidates = (index.byHandle.get(handle) ?? []).filter((c) => !(realId && c.realId && c.realId !== realId));
  if (candidates.length === 0) return false;
  return candidates.every((c) => c.stance === "approve");
}

/**
 * Coin freeze accounts whose displayed stance is "against" (Never freeze) AND
 * that approve BIP110 in its current roster. `stanceOfAccount` returns the
 * account's displayed Coin freeze stance (the caller's own resolution).
 */
export function filterNeverFreezeBip110Approve<T extends Identity>(
  accounts: readonly T[],
  index: Bip110StanceIndex,
  stanceOfAccount: (account: T) => unknown = (a) => a?.stance
): T[] {
  return accounts.filter((a) => stanceOf(stanceOfAccount(a)) === "against" && approvesBip110(a, index));
}
