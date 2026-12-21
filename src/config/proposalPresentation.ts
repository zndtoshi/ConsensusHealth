/**
 * Proposal-aware presentation: stance wording, stance colours and question
 * context. Internal stance values (against / neutral / approve) never change;
 * only what each proposal shows for them does.
 *
 * BIP proposals resolve to exactly the wording and per-surface colours the app
 * used before topics existed. A non-BIP topic gets its own wording and renders
 * its middle answer white on every surface (plan §7.4).
 *
 * A private (admin-only) question keeps its wording on the server: it arrives in
 * that caller's catalog entry, is validated by `sanitizeServerPresentation`, and
 * only ever selects colours and marks from the fixed sets in this module.
 */

import { STANCE_COLORS } from "../utils/stanceColors";

export type StanceKey = "against" | "neutral" | "approve";

/** Every UI surface that colours a stance. Values differ per surface by design. */
export type StanceColorSurface =
  /** Stance chooser buttons, statistics bars/dots, halo export ring, flight borders. */
  | "base"
  /** Avatar rings / nodes on the galaxy canvas. */
  | "ring"
  /** Stance-list column titles and headers. */
  | "header"
  /** Stance words in statistics rows and legends. */
  | "word"
  /** Overview mini-galaxy stars. */
  | "overviewStar"
  /** Overview breakdown swatches. */
  | "overviewSwatch"
  /** Overview "Your stance" value. */
  | "overviewValue";

export type StanceLabel = { full: string; short: string };

export type ProposalContextBlock = { heading: string; body: string };
export type ProposalSourceLink = { label: string; href: string };
export type ProposalComparisonBlock = { stance: StanceKey; heading: string; body: string };

/** Colour sets: BIP (red/grey/green), topic (white middle), preference (impartial). */
export type StancePaletteId = "bip" | "topic" | "preference";

/** Small original identity marks drawn by ProposalMark. */
export type ProposalMarkKey = "hash-stone" | "waymarker";

export type ProposalPresentation = {
  kind: "bip" | "topic";
  /** "proposal" or "question" — used in generic copy. */
  noun: string;
  /** One recorded answer: "stance" (default) or e.g. "preference". */
  answerNoun?: string;
  labels: Record<StanceKey, StanceLabel>;
  /** CSS modifier for the neutral toolbar chip (`stanceSeg--gray` / `stanceSeg--white`). */
  neutralChipClass: string;
  /** Defaults to "bip" for BIPs and "topic" for topics. */
  palette?: StancePaletteId;
  marks?: Partial<Record<StanceKey, ProposalMarkKey>>;
  question?: string;
  scope?: string;
  /** Equally weighted side-by-side descriptions, left answer first. */
  comparison?: ProposalComparisonBlock[];
  context?: ProposalContextBlock[];
  sources?: ProposalSourceLink[];
};

/** Unset / no recorded response stays grey in every presentation. */
export const UNSET_STANCE_COLOR = "#9ca3af";

const WHITE = "#ffffff";

/** BIP colours, pinned to the exact values each surface used before this change. */
const BIP_COLORS: Record<StanceColorSurface, Record<StanceKey, string>> = {
  base: { ...STANCE_COLORS },
  ring: {
    against: "rgba(220, 38, 38, 0.9)",
    neutral: "rgba(156, 163, 175, 0.9)",
    approve: "rgba(34, 197, 94, 0.9)",
  },
  header: { against: "#ef4444", neutral: "#cbd5e1", approve: "#22c55e" },
  word: { against: STANCE_COLORS.against, neutral: WHITE, approve: STANCE_COLORS.approve },
  overviewStar: {
    against: STANCE_COLORS.against,
    neutral: "rgba(226,232,240,0.72)",
    approve: STANCE_COLORS.approve,
  },
  overviewSwatch: {
    against: STANCE_COLORS.against,
    neutral: "rgba(226,232,240,0.85)",
    approve: STANCE_COLORS.approve,
  },
  overviewValue: {
    against: STANCE_COLORS.against,
    neutral: "rgba(226, 232, 240, 0.92)",
    approve: STANCE_COLORS.approve,
  },
};

/** Topic colours: red/green unchanged, the middle answer is white everywhere. */
const TOPIC_COLORS: Record<StanceColorSurface, Record<StanceKey, string>> = {
  base: { ...BIP_COLORS.base, neutral: WHITE },
  ring: { ...BIP_COLORS.ring, neutral: "rgba(255, 255, 255, 0.9)" },
  header: { ...BIP_COLORS.header, neutral: WHITE },
  word: { ...BIP_COLORS.word, neutral: WHITE },
  overviewStar: { ...BIP_COLORS.overviewStar, neutral: "rgba(255,255,255,0.72)" },
  overviewSwatch: { ...BIP_COLORS.overviewSwatch, neutral: WHITE },
  overviewValue: { ...BIP_COLORS.overviewValue, neutral: WHITE },
};

/**
 * Preference colours: equal-weight, contrasting and value-neutral (no red/green,
 * no highlighted favourite). Left periwinkle, quiet silver middle, right teal-blue.
 */
const PREF = {
  against: { hex: "#8b9bf5", rgb: [139, 155, 245] as const },
  neutral: { hex: "#cbd2dc", rgb: [203, 210, 220] as const },
  approve: { hex: "#38bdcc", rgb: [56, 189, 204] as const },
};
const prefBase = { against: PREF.against.hex, neutral: PREF.neutral.hex, approve: PREF.approve.hex };
const PREFERENCE_COLORS: Record<StanceColorSurface, Record<StanceKey, string>> = {
  base: prefBase,
  ring: {
    against: "rgba(139, 155, 245, 0.9)",
    neutral: "rgba(203, 210, 220, 0.9)",
    approve: "rgba(56, 189, 204, 0.9)",
  },
  header: prefBase,
  word: prefBase,
  overviewStar: prefBase,
  overviewSwatch: prefBase,
  overviewValue: prefBase,
};

const PALETTES: Record<StancePaletteId, Record<StanceColorSurface, Record<StanceKey, string>>> = {
  bip: BIP_COLORS,
  topic: TOPIC_COLORS,
  preference: PREFERENCE_COLORS,
};

/** RGB triples for soft canvas zones (legacy anchor zones). */
const ZONE_RGB: Record<StancePaletteId, Record<StanceKey, readonly [number, number, number]>> = {
  bip: { against: [220, 38, 38], neutral: [156, 163, 175], approve: [34, 197, 94] },
  topic: { against: [220, 38, 38], neutral: [156, 163, 175], approve: [34, 197, 94] },
  preference: { against: PREF.against.rgb, neutral: PREF.neutral.rgb, approve: PREF.approve.rgb },
};

/** Toolbar chip classes per palette (see index.css `.stanceSeg--*`). */
const CHIP_CLASSES: Record<Exclude<StancePaletteId, "topic">, Record<StanceKey, string>> = {
  bip: { against: "stanceSeg--red", neutral: "stanceSeg--gray", approve: "stanceSeg--green" },
  preference: { against: "stanceSeg--periwinkle", neutral: "stanceSeg--silver", approve: "stanceSeg--teal" },
};

const BIP_PRESENTATION: ProposalPresentation = {
  kind: "bip",
  noun: "proposal",
  labels: {
    against: { full: "Against", short: "Against" },
    neutral: { full: "Neutral", short: "Neutral" },
    approve: { full: "Approve", short: "Approve" },
  },
  neutralChipClass: "stanceSeg--gray",
};

const QUANTUM_FREEZE_PRESENTATION: ProposalPresentation = {
  kind: "topic",
  noun: "question",
  labels: {
    against: { full: "Never freeze", short: "Never freeze" },
    neutral: { full: "Undecided", short: "Undecided" },
    approve: { full: "Freeze vulnerable coins", short: "Freeze coins" },
  },
  neutralChipClass: "stanceSeg--white",
  question: "Freeze coins to prevent quantum theft?",
  scope:
    "Should Bitcoin change its rules to freeze coins still vulnerable to quantum attacks, potentially including those attributed to Satoshi?",
  context: [
    {
      heading: "What “freeze” means",
      body:
        "Affected coins could no longer be spent under their existing signature rules. This need not mean permanent destruction: proposed recovery paths could let owners reclaim funds with additional proof, but recovery is not guaranteed. Your answer is about the principle, not a specific proposal.",
    },
    {
      heading: "The concern",
      body:
        "A sufficiently capable future quantum computer could derive private keys from exposed public keys and spend vulnerable coins. Nobody knows when, or whether, that will be practical.",
    },
    {
      heading: "Why some say yes",
      body:
        "Supporters want to prevent quantum theft through migration to safer signatures and restrictions on vulnerable spending. Once signatures can be forged, they argue, a valid signature alone no longer proves ownership.",
    },
    {
      heading: "Why some say no",
      body:
        "Opponents see a violation of existing spending rights: legitimate owners could miss a migration deadline and lose access. They also warn about precedents for future freezes and a contentious chain split.",
    },
    {
      heading: "Keep in mind",
      body:
        "Inactivity does not prove keys are lost. Retiring vulnerable signatures would target security characteristics, not owner identity or coin age. It could affect anyone's vulnerable coins, not just those attributed to Satoshi.",
    },
    {
      heading: "Discussion, not an activated change",
      body:
        "As of December 7, 2026, BIP-361 remains a draft without an activation path or broad consensus. Preparing voluntary migration does not mean a decision has been made to retire vulnerable signatures.",
    },
    {
      heading: "What this is",
      body:
        "A self-selected map of public opinion — not a binding Bitcoin vote, not a representative measure of consensus, and not proof of coin ownership.",
    },
  ],
  sources: [
    {
      label: "Question that prompted this topic (X)",
      href: "https://x.com/Pledditor/status/2128968991217504455",
    },
    {
      label: "Michael Saylor's post on quantum-vulnerable signatures (X)",
      href: "https://x.com/saylor/status/2128846447642812588",
    },
    {
      label: "BIP-360 — draft, background on public-key exposure",
      href: "https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki",
    },
    {
      label: "BIP-361 — draft, migration/sunset discussion",
      href: "https://github.com/bitcoin/bips/blob/master/bip-0361.mediawiki",
    },
    {
      label: "Jameson Lopp — Kill the Curve or No Coin Left Behind? (arguments for and against)",
      href: "https://blog.lopp.net/kill-the-curve-or-no-coin-left-behind/",
    },
  ],
};

const TOPIC_PRESENTATIONS: Record<string, ProposalPresentation> = {
  "quantum-freeze": QUANTUM_FREEZE_PRESENTATION,
};

/** Generic fallback for a topic without bespoke copy: neutral wording, white middle. */
const GENERIC_TOPIC_PRESENTATION: ProposalPresentation = {
  kind: "topic",
  noun: "question",
  labels: {
    against: { full: "No", short: "No" },
    neutral: { full: "Don't know", short: "Don't know" },
    approve: { full: "Yes", short: "Yes" },
  },
  neutralChipClass: "stanceSeg--white",
};

type ProposalLike =
  | { id?: unknown; bipNumber?: number | null; presentation?: ProposalPresentation | null }
  | null
  | undefined;

function presentationKind(proposal: ProposalLike): "bip" | "topic" {
  if (!proposal) return "bip";
  return typeof proposal.bipNumber === "number" ? "bip" : "topic";
}

export function getProposalPresentation(proposal: ProposalLike): ProposalPresentation {
  if (presentationKind(proposal) === "bip") return BIP_PRESENTATION;
  // Server-held wording for this caller's catalog entry (already sanitized).
  if (proposal?.presentation && proposal.presentation.kind === "topic") return proposal.presentation;
  const id = String(proposal?.id ?? "").trim().toLowerCase();
  return TOPIC_PRESENTATIONS[id] ?? GENERIC_TOPIC_PRESENTATION;
}

export function stancePaletteId(proposal: ProposalLike): StancePaletteId {
  if (presentationKind(proposal) === "bip") return "bip";
  return getProposalPresentation(proposal).palette ?? "topic";
}

/** Toolbar chip class for an answer of this proposal. */
export function stanceChipClass(proposal: ProposalLike, stance: StanceKey): string {
  const palette = stancePaletteId(proposal);
  if (palette === "topic") {
    return stance === "neutral" ? getProposalPresentation(proposal).neutralChipClass : CHIP_CLASSES.bip[stance];
  }
  return CHIP_CLASSES[palette][stance];
}

/** RGB of a soft canvas zone for this answer. */
export function stanceZoneRgb(proposal: ProposalLike, stance: StanceKey): readonly [number, number, number] {
  return ZONE_RGB[stancePaletteId(proposal)][stance];
}

/** Identity mark for an answer, when the question has one. */
export function stanceMark(proposal: ProposalLike, stance: unknown): ProposalMarkKey | null {
  const key = normalizeStanceKey(stance);
  return key ? getProposalPresentation(proposal).marks?.[key] ?? null : null;
}

/** Word for one recorded answer: "stance" unless the question says otherwise. */
export function answerNoun(proposal: ProposalLike): string {
  return getProposalPresentation(proposal).answerNoun || "stance";
}

const MARK_KEYS: ReadonlySet<string> = new Set<ProposalMarkKey>(["hash-stone", "waymarker"]);
const STANCE_KEYS: readonly StanceKey[] = ["against", "neutral", "approve"];

function cleanText(raw: unknown, max: number): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.replace(/\s+/g, " ").trim();
  return t && t.length <= max ? t : null;
}

function cleanHttpsUrl(raw: unknown): string | null {
  const t = cleanText(raw, 400);
  if (!t) return null;
  try {
    const u = new URL(t);
    return u.protocol === "https:" && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Validate server-held presentation for a topic. Text is used only as text;
 * palette and marks must name entries of the fixed sets above; links must be
 * HTTPS. Anything malformed rejects the whole object (generic wording is used).
 */
export function sanitizeServerPresentation(raw: unknown): ProposalPresentation | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const question = cleanText(r.question, 240);
  const answer = cleanText(r.answer_noun, 32);
  if (!question || !answer || r.palette !== "preference") return null;
  const rawLabels = (r.labels && typeof r.labels === "object" ? r.labels : {}) as Record<string, unknown>;
  const labels = {} as Record<StanceKey, StanceLabel>;
  for (const key of STANCE_KEYS) {
    const l = (rawLabels[key] && typeof rawLabels[key] === "object" ? rawLabels[key] : {}) as Record<string, unknown>;
    const full = cleanText(l.full, 48);
    const short = cleanText(l.short, 32);
    if (!full || !short) return null;
    labels[key] = { full, short };
  }
  const marks: Partial<Record<StanceKey, ProposalMarkKey>> = {};
  const rawMarks = (r.marks && typeof r.marks === "object" ? r.marks : {}) as Record<string, unknown>;
  for (const key of STANCE_KEYS) {
    const m = rawMarks[key];
    if (m == null) continue;
    if (typeof m !== "string" || !MARK_KEYS.has(m)) return null;
    marks[key] = m as ProposalMarkKey;
  }
  const blocks = (list: unknown, max: number) => {
    if (list == null) return [];
    if (!Array.isArray(list) || list.length > max) return null;
    const out: ProposalContextBlock[] = [];
    for (const b of list) {
      const heading = cleanText((b as Record<string, unknown>)?.heading, 80);
      const body = cleanText((b as Record<string, unknown>)?.body, 900);
      if (!heading || !body) return null;
      out.push({ heading, body });
    }
    return out;
  };
  const context = blocks(r.context, 6);
  if (!context) return null;
  const comparison: ProposalComparisonBlock[] = [];
  if (r.comparison != null) {
    if (!Array.isArray(r.comparison) || r.comparison.length > 2) return null;
    const plain = blocks(r.comparison, 2);
    if (!plain) return null;
    for (let i = 0; i < plain.length; i += 1) {
      const stance = normalizeStanceKey((r.comparison[i] as Record<string, unknown>)?.stance);
      if (!stance || stance === "neutral") return null;
      comparison.push({ stance, ...plain[i]! });
    }
  }
  const sources: ProposalSourceLink[] = [];
  if (r.sources != null) {
    if (!Array.isArray(r.sources) || r.sources.length > 6) return null;
    for (const src of r.sources) {
      const label = cleanText((src as Record<string, unknown>)?.label, 120);
      const href = cleanHttpsUrl((src as Record<string, unknown>)?.href);
      if (!label || !href) return null;
      sources.push({ label, href });
    }
  }
  const scope = r.scope == null ? undefined : cleanText(r.scope, 900);
  if (scope === null) return null;
  return {
    kind: "topic",
    noun: "question",
    answerNoun: answer,
    labels,
    neutralChipClass: CHIP_CLASSES.preference.neutral,
    palette: "preference",
    marks,
    question,
    ...(scope ? { scope } : {}),
    comparison,
    context,
    sources,
  };
}

export function normalizeStanceKey(value: unknown): StanceKey | null {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "against") return "against";
  if (v === "neutral") return "neutral";
  if (v === "approve" || v === "support") return "approve";
  return null;
}

/** Full stance label ("Never freeze" / "Against"). Empty string for unknown values. */
export function stanceLabel(proposal: ProposalLike, stance: unknown): string {
  const key = normalizeStanceKey(stance);
  return key ? getProposalPresentation(proposal).labels[key].full : "";
}

/** Short stance label for tight UI ("Freeze coins" / "Approve"). Empty string for unknown values. */
export function stanceShortLabel(proposal: ProposalLike, stance: unknown): string {
  const key = normalizeStanceKey(stance);
  return key ? getProposalPresentation(proposal).labels[key].short : "";
}

/** Full label map, convenient for components that iterate over stances. */
export function stanceLabels(proposal: ProposalLike): Record<StanceKey, string> {
  const l = getProposalPresentation(proposal).labels;
  return { against: l.against.full, neutral: l.neutral.full, approve: l.approve.full };
}

export function stanceShortLabels(proposal: ProposalLike): Record<StanceKey, string> {
  const l = getProposalPresentation(proposal).labels;
  return { against: l.against.short, neutral: l.neutral.short, approve: l.approve.short };
}

/** Colour for a stance on a surface; unknown / unset stances are grey. */
export function stanceColor(proposal: ProposalLike, stance: unknown, surface: StanceColorSurface = "base"): string {
  const key = normalizeStanceKey(stance);
  if (!key) return UNSET_STANCE_COLOR;
  return PALETTES[stancePaletteId(proposal)][surface][key];
}

export function stanceColors(proposal: ProposalLike, surface: StanceColorSurface = "base"): Record<StanceKey, string> {
  return { ...PALETTES[stancePaletteId(proposal)][surface] };
}

/** Noun used in generic copy: "proposal" for BIPs, "question" for topics. */
export function proposalNoun(proposal: ProposalLike): string {
  return getProposalPresentation(proposal).noun;
}

/**
 * Published wording for the homepage question "Hashstone or Waystone?". It is
 * public, so it ships with the frontend (the startup fallback answers with the
 * right labels before the catalog arrives). It must equal the server seed's
 * presentation exactly (unit-tested) and pass the same sanitizer.
 */
export const HASHSTONE_WAYSTONE_PRESENTATION_DTO = {
  answer_noun: "preference",
  question: "Which Bitcoin signature upgrade do you prefer?",
  palette: "preference",
  labels: {
    against: { full: "Hashstone", short: "Hashstone" },
    neutral: { full: "No preference yet", short: "No preference yet" },
    approve: { full: "Waystone", short: "Waystone" },
  },
  marks: { against: "hash-stone", approve: "waymarker" },
  scope:
    "Both drafts propose P2MR, a new output that commits to its spending rules through a hash, and both would add P-521 signatures and SHRINCS hash-based signatures. They differ in how the new output combines key types.",
  comparison: [
    {
      stance: "against",
      heading: "Hashstone",
      body:
        "Its developers prioritize minimal change and flexibility for wallets and users. Today's secp256k1 signatures can be used on their own in the new output, and additional signatures can be combined in script.",
    },
    {
      stance: "approve",
      heading: "Waystone",
      body:
        "Its developers want adopting the new output to move beyond relying only on today's curve. Key-type combinations are built in: P-521, SHRINCS or both, optionally with an additional secp256k1 signature, but not secp256k1 on its own. The current draft drops the mandatory Tripwire backup to ease adoption.",
    },
  ],
  context: [
    {
      heading: "Keep in mind",
      body:
        "Both are proposals, not active rules. Neither is a coin freeze, and neither would force existing coins to migrate. “No preference yet” is a recorded answer, not a vote for either draft.",
    },
    {
      heading: "Public developer statements · December 2026",
      body: "James O’Beirne presented Hashstone as a way to preserve user choice. Ben Carman later said he prefers Hashstone but would accept either draft. Matt Corallo announced Waystone and explained why the authors dropped Tripwire. His co-author Antoine Poinsot said he still preferred keeping it, but prioritized agreement on an upgrade. These are public statements, not votes cast here.",
    },
  ],
  sources: [
    { label: "Hashstone (hashstone.org)", href: "https://hashstone.org/" },
    {
      label: "Waystone proposal (Delving Bitcoin)",
      href: "https://delvingbitcoin.org/t/waystone-bitcoin-cryptography-upgrade-proposal/3789",
    },
    { label: "James O’Beirne on Hashstone", href: "https://x.com/jamesob/status/2134370897813196885" },
    { label: "Ben Carman on his change of preference", href: "https://x.com/benthecarman/status/2134377476717785493" },
    { label: "Matt Corallo on Waystone", href: "https://x.com/TheBlueMatt/status/2133687846263492832" },
    { label: "Antoine Poinsot on the revision", href: "https://x.com/darosior/status/2133693412654170486" },
  ],
} as const;

{
  const published = sanitizeServerPresentation(HASHSTONE_WAYSTONE_PRESENTATION_DTO);
  if (published) TOPIC_PRESENTATIONS["hashstone-waystone"] = published;
}
