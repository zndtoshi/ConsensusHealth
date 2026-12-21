import { isEnvSwitchEnabled, isStrictTestMode } from "./security/testMode.js";

/**
 * Server proposal catalog seed + theme keys.
 * Database `proposals` table is authoritative at runtime; this seed syncs on migrate.
 * Frontend themes resolve via validated theme_key only (no arbitrary CSS from DB).
 */

export type ProposalId = string;

export type ProposalThemeKey =
  | "nebula-red"
  | "nebula-cyan"
  | "nebula-violet"
  | "nebula-yellow"
  | "nebula-blue"
  | "nebula-silver";

/** A numbered BIP, or an open question / topic that has no BIP number. */
export type ProposalKind = "bip" | "topic";

/** Validated proposal lifecycle — never apply arbitrary DB strings to UI/access. */
export type ProposalStatus = "final" | "ongoing" | "draft";

/** Stance keys as stored canonically (the API also accepts "support" for approve). */
export type PresentationStanceKey = "against" | "neutral" | "approve";

/**
 * Validated colour palette for a question's answers. The frontend owns the
 * actual colours; the server only names one of these keys.
 */
export type PresentationPaletteKey = "preference";

/** Validated identity-mark keys; the frontend owns the drawings. */
export type PresentationMarkKey = "hash-stone" | "waymarker";

/**
 * Server-held wording for a question whose text must not ship in the public
 * frontend bundle (an admin-only draft). It is sent ONLY inside the catalog
 * entry of a caller allowed to open that proposal, and is rendered as text.
 */
export type ProposalPresentationDto = {
  /** Word used for one recorded answer in this question ("preference"). */
  answer_noun: string;
  question: string;
  palette: PresentationPaletteKey;
  labels: Record<PresentationStanceKey, { full: string; short: string }>;
  marks: Partial<Record<PresentationStanceKey, PresentationMarkKey>>;
  /** Shared paragraph shown above the paired comparison. */
  scope: string;
  /** Paired, equally weighted descriptions (left answer first). */
  comparison: Array<{ stance: PresentationStanceKey; heading: string; body: string }>;
  context: Array<{ heading: string; body: string }>;
  /** HTTPS links only. */
  sources: Array<{ label: string; href: string }>;
};

export type ProposalSeedConfig = {
  id: ProposalId;
  /** BIP number, or null for a non-BIP topic. Never invent a number for a topic. */
  bipNumber: number | null;
  shortName: string;
  title: string;
  description: string;
  order: number;
  enabled: boolean;
  /** When true, only privileged admin (zndtoshi) may access (draft/unpublished). */
  adminOnly: boolean;
  status: ProposalStatus;
  themeKey: ProposalThemeKey;
  emptyMessage: string;
  /** Server-held presentation; see ProposalPresentationDto. */
  presentation?: ProposalPresentationDto;
};

/**
 * BIP110 compatibility identity — NOT the site landing galaxy.
 *
 * This value gates the legacy community_users/stance_history/stance_events
 * mirror writes, the BIP110-only seed-account union, the legacy bare-array
 * /api/community response, and the default for API callers that omit a
 * proposal. It must stay "bip110" permanently. The public homepage landing
 * galaxy is a separate, frontend-only concept (see src/config/proposals.ts).
 */
export const DEFAULT_PROPOSAL_ID: ProposalId = "bip110";

/** Explicit alias used at BIP110 compatibility gates (same value, clearer intent). */
export const BIP110_COMPAT_PROPOSAL_ID: ProposalId = DEFAULT_PROPOSAL_ID;

/** Allowed shape for non-BIP topic ids/slugs (also used for /topic/:slug). */
export const TOPIC_ID_PATTERN = /^[a-z][a-z0-9-]{1,63}$/;

/** Stable advisory-lock key for consensus-universe migrations (arbitrary app-specific int). */
export const CONSENSUS_UNIVERSE_ADVISORY_LOCK_KEY = 0x4348_554e; // "CHUN"

export const CONSENSUS_UNIVERSE_MIGRATION_VERSION = "2026-07-consensus-universe-v1";

/** Production catalog seeds. Coin freeze (the frontend landing galaxy) is ordered first. */
const PRODUCTION_PROPOSAL_SEEDS: ProposalSeedConfig[] = [
  {
    // Paused (owner, 2026-12-21): disabled for everyone, including the admin.
    // Boot seed sync writes `enabled = FALSE` to the existing row; its recorded
    // preferences, history, explanations and this editorial content are kept.
    // Setting `enabled: true` again restores it unchanged.
    id: "hashstone-waystone",
    bipNumber: null,
    shortName: "Hashstone or Waystone?",
    title: "Hashstone or Waystone?",
    description: "Which Bitcoin signature upgrade do you prefer?",
    order: 5,
    enabled: false,
    adminOnly: false,
    status: "ongoing",
    themeKey: "nebula-silver",
    emptyMessage: "No preferences recorded yet.",
    presentation: {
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
    },
  },
  {
    id: "quantum-freeze",
    bipNumber: null,
    shortName: "Coin freeze",
    title: "Coin freeze",
    description: "Freeze coins to prevent quantum theft?",
    order: 0,
    enabled: true,
    adminOnly: false,
    status: "ongoing",
    themeKey: "nebula-blue",
    emptyMessage: "No answers yet. Be the first to answer this question.",
  },
  {
    id: "bip110",
    bipNumber: 110,
    shortName: "BIP110",
    title: "BIP-110",
    description: "Reduced Data Temporary Softfork",
    order: 1,
    enabled: true,
    adminOnly: false,
    status: "final",
    themeKey: "nebula-red",
    emptyMessage: "Be the first to map this consensus galaxy.",
  },
  {
    id: "bip54",
    bipNumber: 54,
    shortName: "BIP54",
    title: "BIP-54",
    description: "Consensus Cleanup — fixes long-standing consensus vulnerabilities",
    order: 2,
    enabled: true,
    adminOnly: false,
    status: "ongoing",
    themeKey: "nebula-cyan",
    emptyMessage: "Be the first to map this consensus galaxy.",
  },
  {
    id: "bip448",
    bipNumber: 448,
    shortName: "BIP448",
    title: "BIP-448",
    description:
      "Taproot-native rebindable transactions and covenant building blocks for scalable payment protocols",
    order: 3,
    enabled: true,
    adminOnly: false,
    status: "ongoing",
    themeKey: "nebula-violet",
    emptyMessage: "Be the first to map this consensus galaxy.",
  },
  {
    id: "bip460",
    bipNumber: 460,
    shortName: "BIP460",
    title: "BIP-460",
    description:
      "Cross-Input Signature Aggregation — improves transaction efficiency and can strengthen privacy by aggregating signatures across inputs",
    order: 4,
    enabled: true,
    adminOnly: false,
    status: "ongoing",
    themeKey: "nebula-yellow",
    emptyMessage: "Be the first to map this consensus galaxy.",
  },
];

/**
 * Test-only private draft fixture: a genuinely recognized admin-only topic, so
 * private-draft access policy stays covered without shipping a live draft.
 * Exists only in strict test mode (NODE_ENV=test + CONSENSUSHEALTH_E2E) with
 * E2E_PRIVATE_DRAFT_FIXTURE enabled; production refuses to start with either set.
 */
export const PRIVATE_DRAFT_FIXTURE_ID: ProposalId = "fixture-private-draft";

const PRIVATE_DRAFT_FIXTURE_SEED: ProposalSeedConfig = {
  id: PRIVATE_DRAFT_FIXTURE_ID,
  bipNumber: null,
  shortName: "Fixture draft question",
  title: "Fixture draft question",
  description: "Which fixture option do you prefer?",
  order: 90,
  enabled: true,
  adminOnly: true,
  status: "draft",
  themeKey: "nebula-silver",
  emptyMessage: "No fixture preferences recorded yet.",
  presentation: {
    answer_noun: "preference",
    question: "Which fixture option do you prefer?",
    palette: "preference",
    labels: {
      against: { full: "Fixture left", short: "Fixture left" },
      neutral: { full: "Fixture undecided", short: "Fixture undecided" },
      approve: { full: "Fixture right", short: "Fixture right" },
    },
    marks: { against: "hash-stone", approve: "waymarker" },
    scope: "Fixture scope paragraph shown only to the privileged editor.",
    comparison: [
      { stance: "against", heading: "Fixture left", body: "Fixture left description." },
      { stance: "approve", heading: "Fixture right", body: "Fixture right description." },
    ],
    context: [{ heading: "Fixture note", body: "Fixture context paragraph." }],
    sources: [{ label: "Fixture source", href: "https://example.org/fixture" }],
  },
};

export function privateDraftFixtureEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return isStrictTestMode(env) && isEnvSwitchEnabled(env.E2E_PRIVATE_DRAFT_FIXTURE);
}

export const PROPOSAL_SEEDS: ProposalSeedConfig[] = privateDraftFixtureEnabled()
  ? [...PRODUCTION_PROPOSAL_SEEDS, PRIVATE_DRAFT_FIXTURE_SEED]
  : PRODUCTION_PROPOSAL_SEEDS;

const BY_ID = new Map(PROPOSAL_SEEDS.map((p) => [p.id, p]));
const BY_NUMBER = new Map(
  PROPOSAL_SEEDS.filter((p) => typeof p.bipNumber === "number").map((p) => [p.bipNumber as number, p])
);

export function proposalKind(p: { bipNumber?: number | null } | null | undefined): ProposalKind {
  return typeof p?.bipNumber === "number" && Number.isFinite(p.bipNumber) ? "bip" : "topic";
}

export function resolveProposalStatus(raw: unknown): ProposalStatus {
  const key = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (key === "final" || key === "ongoing" || key === "draft") return key;
  return "ongoing";
}

export function isFinalProposalStatus(status: unknown): boolean {
  return resolveProposalStatus(status) === "final";
}

export function getProposalSeedById(id: unknown): ProposalSeedConfig | null {
  const key = String(id ?? "")
    .trim()
    .toLowerCase();
  return BY_ID.get(key) ?? null;
}

export function getProposalSeedByBipNumber(n: unknown): ProposalSeedConfig | null {
  const num = Number(n);
  if (!Number.isFinite(num)) return null;
  return BY_NUMBER.get(Math.trunc(num)) ?? null;
}

/** Accepts "bip110", "110", "BIP-110", or an exact topic id. Falls back when invalid. */
export function resolveProposalId(raw: unknown, fallback: ProposalId = DEFAULT_PROPOSAL_ID): ProposalId {
  return tryResolveProposalId(raw) ?? fallback;
}

/** Returns null when the identifier is unknown (does not fall back). */
export function tryResolveProposalId(raw: unknown): ProposalId | null {
  const normalized = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (!normalized) return null;
  // Exact topic id first. A numeric string can never match a topic id.
  if (TOPIC_ID_PATTERN.test(normalized)) {
    const exact = getProposalSeedById(normalized);
    if (exact) return exact.id;
  }
  const s = normalized.replace(/^bip-?/, "");
  if (!s) return null;
  const asId = getProposalSeedById(`bip${s}`);
  if (asId) return asId.id;
  const asNum = getProposalSeedByBipNumber(s);
  if (asNum) return asNum.id;
  return null;
}

export function listEnabledProposalSeeds(): ProposalSeedConfig[] {
  return [...PROPOSAL_SEEDS].filter((p) => p.enabled).sort((a, b) => a.order - b.order);
}

/**
 * Every seed, enabled or paused, for boot catalog sync. A paused seed must be
 * written too, so its existing row is disabled (never deleted) and re-enabled
 * when the seed is enabled again.
 */
export function listProposalSeedsForSync(): ProposalSeedConfig[] {
  return [...PROPOSAL_SEEDS].sort((a, b) => a.order - b.order);
}

/** @deprecated Prefer DB catalog; kept for unit tests and seed sync. */
export function listEnabledProposals(): ProposalSeedConfig[] {
  return listEnabledProposalSeeds();
}

/** @deprecated Prefer getProposalSeedById. */
export function getProposalById(id: unknown): ProposalSeedConfig | null {
  return getProposalSeedById(id);
}

/** @deprecated Prefer getProposalSeedByBipNumber. */
export function getProposalByBipNumber(n: unknown): ProposalSeedConfig | null {
  return getProposalSeedByBipNumber(n);
}

export type PublicProposalDto = {
  id: ProposalId;
  slug: string;
  /** null for a non-BIP topic. */
  bip_number: number | null;
  kind: ProposalKind;
  short_name: string;
  title: string;
  description: string;
  order: number;
  admin_only: boolean;
  status: ProposalStatus;
  theme_key: ProposalThemeKey;
  empty_message: string;
  /** Present only for a proposal with server-held wording, and only to callers allowed to open it. */
  presentation?: ProposalPresentationDto;
};

export function isValidThemeKey(raw: unknown): raw is ProposalThemeKey {
  return (
    raw === "nebula-red" ||
    raw === "nebula-cyan" ||
    raw === "nebula-violet" ||
    raw === "nebula-yellow" ||
    raw === "nebula-blue" ||
    raw === "nebula-silver"
  );
}
