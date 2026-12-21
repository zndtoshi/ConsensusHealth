import { flushSync } from "react-dom";
import React, { lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { forceCollide, forceManyBody, forceCenter, forceSimulation, forceX, forceY } from "d3-force";
import {
  avatarLoadFailed,
  canonicalAvatarSrc,
  getAvatar,
  getAvatarPrioritized,
  isAvatarSentinel,
  preloadAvatarUrls,
  setAvatarLoadConcurrency,
} from "./utils/avatarCache";
import { avatarVariantUrl, hasAvatarThumbs, standInOrder, variantForDevicePx } from "./utils/avatarVariants";
import {
  LAYER_MAX_UPSCALE,
  anchoredPan,
  fitForInputs,
  layerCoversViewport,
  layerTransform,
  overscanMargin,
  transformScreenRects,
} from "./utils/cameraLayer";
import {
  initPerfDebug,
  isPerfDebugEnabled,
  perfInc,
  perfMark,
  perfNowSinceNav,
  perfRecordDragFrame,
  perfSetMs,
  updatePerfOverlay,
} from "./utils/perfDebug";
import { isChromium, isFirefox } from "./utils/browser";
import { clearCanvasBitmap } from "./utils/canvasClear";
import {
  badgeContains,
  paintExplanationBadge,
  placeExplanationBadges,
} from "./utils/explanationBadge";
import { explanationForDisplay, HAS_EXPLANATION_LABEL } from "./utils/explanationDisplay";
import {
  adminErrorText,
  avatarFailureText,
  buildAdminAddBody,
  findRosterAccount,
  isRetryableAdminError,
  parseXHandleInput,
  searchGalaxyRoster,
} from "./utils/adminGalaxyPicker";
import AvatarKeyboardNav from "./components/AvatarKeyboardNav";
import { resolveCanvasDpr, syncWrapperCanvas } from "./utils/canvasDpr";
import { createGraphIdleScheduler } from "./utils/graphIdleScheduler";
import { parseDebugGlowParams, resolveGlowProfile, scaleRgbaAlpha } from "./utils/glowRendering";
import { fetchCommunityUsersResult } from "./api/community";
import { scheduleYieldedTask } from "./utils/yieldedTask";
import { locateRun, longestStaticRuns } from "./utils/selectionStaticLayer";
import { applyGalaxyTravelProgress } from "./utils/galaxyTravelStyle";
import { mergeRoster } from "./utils/rosterMerge";
import { createEarlyRoster, earlyRosterTarget } from "./utils/earlyRoster";
import {
  applyManualStanceUpdate,
  isPrivilegedManualEditor,
  publicExplanationForStance,
  removeAccountFromList,
} from "./utils/manualEditState";
import {
  friendlyStanceExplanationError,
  PARTIAL_STANCE_EXPLANATION_STATUS,
} from "./utils/stanceExplanationErrors";
import {
  sparseGlowFootprintMultiplier,
  sparseSelectedTargetSide,
} from "./utils/sparseFitCap";
import {
  filterSeedOnlyAccounts,
  filterSelfReportedAccounts,
  isStanceAnalyst,
} from "./utils/stanceAnalyst";
import {
  OVERLAP_SOURCE_PROPOSAL_ID,
  OVERLAP_TARGET_PROPOSAL_ID,
  buildBip110StanceIndex,
  canUseStanceOverlapFilter,
  filterNeverFreezeBip110Approve,
} from "./utils/stanceOverlap";
import { assertHaloAvatarAdmin, isHaloAvatarAdmin } from "./utils/haloAvatarAdmin";
import { HaloAvatarModal } from "./components/HaloAvatarModal";
import { StanceChoiceCard } from "./components/StanceChoiceCard";
import { buildProposalAbout } from "./utils/proposalAbout";
import { InfoPages } from "./components/InfoPages";
import { DeleteAccountDialog } from "./components/DeleteAccountDialog";
import { parseInfoPagePath } from "./utils/infoPagePath";
import { snippetStanceExplanation } from "./utils/stanceExplanationSnippet";
import {
  acceptsOwnAnswers,
  DEFAULT_PROPOSAL_ID,
  FALLBACK_PROPOSALS,
  getProposalById,
  isFinalProposal,
  listEnabledProposals,
  proposalGithubUrl,
  proposalPath,
  recognizeProposalPath,
  resolveLandingProposalId,
  statisticsActionLabel,
  statisticsModalCopy,
} from "./config/proposals";
import { computeSelectionDisplacement as computeLocalSelectionDisplacement } from "./utils/selectionDisplacement";
import { SelectionTransitions } from "./utils/selectionTransitions";
import { CLOUD_LABEL_FONT, COMPARISON_LABEL_STANCES, placeCloudLabels } from "./utils/cloudLabels";
import {
  clearAccountCloudTitlesPending,
  createCloudTitleIntro,
  readAccountCloudTitlesPending,
  readAnonCloudTitlesSeen,
  saveAccountCloudTitlesSeen,
  writeAccountCloudTitlesPending,
  writeAnonCloudTitlesSeen,
} from "./utils/cloudTitleIntro";
import {
  answerNoun,
  stanceColor as presentationStanceColor,
  stanceLabel,
  stanceLabels,
  stancePaletteId,
  stanceShortLabels,
  stanceZoneRgb,
} from "./config/proposalPresentation";
import {
  buildLoginReturnSnapshot,
  clearLoginReturnSnapshot,
  newLoginAttemptId,
  resolveBootLoginReturn,
  reusableLoginReturnAccounts,
  writeLoginReturnSnapshot,
} from "./utils/loginReturn";
import {
  normalizeIncomingProposalId,
  readProposalIdFromLocation,
  readShowOverviewFromLocation,
  writeOverviewToLocation,
  writeProposalIdToLocation,
} from "./utils/proposalNavigation";
import { createNavEpoch } from "./utils/navIntent";
import { nextInline } from "./utils/headerFit";
import { createRosterPrefetch, loadRosterWithPrefetch } from "./utils/rosterPrefetch";
import { clampIntoViewportDx, escapeMayDeselect, isTextControl, pickSearchEnterResult } from "./utils/headerMenus";
import { easeOutCubic, interpolateCamera, isAtCamera, isBackgroundDoubleGesture, VIEW_RESET_MS } from "./utils/viewReset";
import {
  listOverviewOngoingProposals,
  overviewHeading,
} from "./utils/consensusOverview";
import {
  clearPendingNameTheForkVote,
  isNameTheForkPath,
} from "./utils/nameTheFork";
import { scheduleFocusRestore } from "./utils/scheduleFocusRestore";
import { fetchAccessibleProposals } from "./api/proposals";
import { ConsensusOverview } from "./components/ConsensusOverview";
import { usePrefersReducedMotion } from "./hooks/usePrefersReducedMotion";
import { layoutEqualSizeGrid } from "./utils/equalSizeGrid";
import { followersForAvatarSize } from "./utils/avatarSize";
import { formatXJoinDate } from "./utils/xJoinDate";
import {
  defaultJoinDateRange,
  filterAccountsByJoinDate,
  normalizeJoinYearRange,
  summarizeJoinDateYears,
} from "./utils/xJoinDateFilter";

// Retain the reviewed implementation, but keep self-service deletion out of
// the product UI until explicitly enabled again.
export const SELF_SERVICE_ACCOUNT_DELETION_ENABLED = false;
import {
  accountStableKey,
  computeStanceClusterBounds,
  diffAccountKeySets,
  enterStagingPosition,
  exitDriftDelta,
  filterTransitionAnnouncement,
  formatFilterTransitionDebug,
  isEnterHoverable,
  membershipSignatureFromKeys,
  nodeStableKey,
  parseDebugFilterTransitions,
  prefersFilterReducedMotion,
  sampleEnterMotion,
  sampleExitMotion,
  selectFilterTransitionTier,
  staggerDelayMs,
  transitionTotalDurationMs,
} from "./utils/filterAvatarTransitions";
import { XJoinDateRangeSlider } from "./components/XJoinDateRangeSlider";
import { CuratedStanceInfo } from "./components/CuratedStanceInfo";
import { fetchAvatarStanceHistory } from "./api/avatarStanceHistory";
import {
  buildHistoryPanelView,
  historyCacheKey,
} from "./utils/avatarStanceHistoryPanel";
import {
  isPersistedStanceUnchanged,
  shouldAutoOpenStanceChoice,
  toolbarStanceMeta,
  userHasChosenStance,
} from "./utils/stanceChoice";
import {
  defaultUserCamera,
  cloudFitViewport,
  observeContainerSize,
  sizeFromContainerRect,
} from "./utils/galaxyViewport";
import {
  AUTH_CHANNEL_NAME,
  buildPopupFeatures,
  isAuthResultMessage,
  isAuthSuccessMessage,
} from "./utils/authPopup";
import { fetchNewStanceEvents } from "./api/newStances";
import { NEW_STANCES_HEADING, NEW_STANCES_PUBLIC_ENABLED } from "./config/newStances";
import { ENABLE_CLUSTER_HALO } from "./config/clusterHalo";
import { ENABLE_INFLUENCE_LAYOUT } from "./config/influenceLayout";
import {
  drawClusterHalos,
  shouldShowClusterHalo,
  snapClusterHaloState,
} from "./utils/clusterHalo";
import {
  INFLUENCE_LAYOUT_STANCE_ANCHOR_MUL,
  breathingHaloAlpha,
  breathingHaloPhaseOffsetMs,
  collisionRadiusMultiplier,
  computeFollowerInfluenceBounds,
  createForceInfluenceCenterBias,
  followerInfluence,
  seedInfluenceLayoutPosition,
  selectTopBreathingHaloHandles,
} from "./utils/influenceLayout";
import {
  introAvatarAriaLabel,
  introAvatarEntrance,
  introCountdownDotOpacity,
  introStanceAura,
  lockIntroSession,
  releaseIntroSessionLock,
  resolveIntroMarker,
  deferredIntroEvents,
  clearPlayingSession,
  computeFlightScreenPos,
  computeStagingLayouts,
  computeStagingPanelBounds,
  getIntroPhase,
  refreshIntroLandingTargets,
  headingOpacityForPhase,
  panelFlightExitDurationMs,
  stagingPanelOpacityForPhase,
  isIntroNodeHidden,
  matchEventsToIntroItems,
  normalizeIntroEvents,
  parseDebugNewStancesParams,
  prefersReducedMotion,
  readLastSeenMarker,
  readPlayingSession,
  resolveFetchAfterEventId,
  resolveShowIntroDecision,
  scheduleFlightTimes,
  shouldDeferIntroForPlayingSession,
  shouldPersistMarker,
  markerEventsFromIntroItems,
  writeLastSeenMarker,
  writePlayingSession,
  INTRO_TIMING,
} from "./utils/newStancesIntro";
import {
  IntroFlightMotionProfiler,
  INTRO_FLIGHT_PERF_SAMPLE_MS,
  cancelWaapiFlight,
  flightDurationMs,
  parseDebugNewStancesMotionParams,
  readReducedMotionPreference,
  startWaapiFlightAnimation,
} from "./utils/newStancesFlight";

// Reachable debug helpers (App source contract + optional filter-transition tooling).
void parseDebugFilterTransitions;
void prefersFilterReducedMotion;

// Lazily loaded so the Statistics UI (StatisticsCards, CSV export) and the QR
// library (qrcode.react) are split into separate chunks fetched only on demand.
const StatisticsModal = lazy(() =>
  import("./components/StatisticsModal").then((m) => ({ default: m.StatisticsModal }))
);
const BitcoinQr = lazy(() =>
  import("./components/BitcoinQr").then((m) => ({ default: m.BitcoinQr }))
);
const ConsensusUniverseChrome = lazy(() =>
  import("./features/consensusUniverse/ConsensusUniverseChrome")
);

function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}
function formatNum(n) {
  if (!Number.isFinite(n)) return "";
  return n.toLocaleString();
}

/** Follower count for display: a reported 0 shows as "0", a missing count as "unknown". */
function followersDisplay(value, known) {
  if (known === false) return "unknown";
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? formatNum(n) : "unknown";
}
function safeLower(s) {
  return (s ?? "").toString().toLowerCase();
}

function normalizeHandleToken(s) {
  return safeLower(s).trim().replace(/^@+/, "");
}

function normalizeHandle(handle) {
  return String(handle ?? "").trim().toLowerCase().replace(/^@+/, "");
}

function toFiniteNumber(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function getFollowersFromUser(user) {
  const fromProfile = toFiniteNumber(user?.profile?.followers_count);
  if (fromProfile != null) return { followers: Math.max(0, fromProfile), source: "profile" };
  const fromTwitterProfile = toFiniteNumber(user?.twitterProfile?.followers_count);
  if (fromTwitterProfile != null) return { followers: Math.max(0, fromTwitterProfile), source: "twitterProfile" };
  const fromStored = toFiniteNumber(user?.followers_count);
  if (fromStored != null) return { followers: Math.max(0, fromStored), source: "followers_count" };
  return { followers: 0, source: "none" };
}

function normalizeTwitterAvatarUrl(url) {
  const u = String(url ?? "").trim();
  if (!u) return "";
  return u.includes("_normal") ? u.replace("_normal", "") : u;
}

function isTwitterAvatarHost(hostname) {
  const h = String(hostname ?? "").toLowerCase();
  return h === "pbs.twimg.com" || h.endsWith(".twimg.com");
}

function maybeProxyAvatarUrl(url) {
  const raw = String(url ?? "").trim();
  if (!raw) return "";
  try {
    const parsed = new URL(raw);
    if (!isTwitterAvatarHost(parsed.hostname)) return raw;
    const apiBase = (API_BASE || "").replace(/\/$/, "");
    return `${apiBase}/api/avatar-proxy?url=${encodeURIComponent(raw)}`;
  } catch {
    return raw;
  }
}

function firstNonEmptyAvatarField(obj) {
  if (!obj || typeof obj !== "object") return "";
  const candidates = [
    obj.profile_image_url,
    obj.profileImageUrl,
    obj.avatar_url,
    obj.avatarUrl,
    obj.image,
    obj.photo_url,
  ];
  for (const c of candidates) {
    const s = String(c ?? "").trim();
    if (s) return normalizeTwitterAvatarUrl(s);
  }
  return "";
}

function collectAvatarFieldValues(obj) {
  return {
    profile_image_url: String(obj?.profile_image_url ?? "").trim(),
    profileImageUrl: String(obj?.profileImageUrl ?? "").trim(),
    avatar_url: String(obj?.avatar_url ?? "").trim(),
    avatarUrl: String(obj?.avatarUrl ?? "").trim(),
    image: String(obj?.image ?? "").trim(),
    photo_url: String(obj?.photo_url ?? "").trim(),
    avatar_path: String(obj?.avatar_path ?? "").trim(),
  };
}

function resolveAvatarUrlForAccount(a, baseNoSlash, missingSrc) {
  // Prefer locally hosted avatar files (fast, static, cached).
  const path = String(a?.avatar_path ?? "").trim();
  if (path) {
    const rel = path.startsWith("/") ? path : `/${path}`;
    return canonicalAvatarSrc(`${baseNoSlash}${rel}?v=${AVATAR_REV}`);
  }
  const remote = firstNonEmptyAvatarField(a);
  if (remote) return canonicalAvatarSrc(maybeProxyAvatarUrl(remote));
  return canonicalAvatarSrc(missingSrc);
}

/** Stable empty option list for the avatar keyboard listbox while a question loads. */
const EMPTY_AVATAR_OPTIONS = [];
/** Stable empty roster (keeps memo identities stable while a filter has no result yet). */
const EMPTY_ACCOUNTS = [];

const STANCE = {
  AGAINST: "against",
  NEUTRAL: "neutral",
  APPROVE: "approve",
};

/**
 * Canvas ring colour for the active proposal (BIP: red / grey / green;
 * topic: red / white / green). Unknown stances draw no ring.
 */
function stanceColor(stance, proposal = null) {
  if (stance !== STANCE.AGAINST && stance !== STANCE.APPROVE && stance !== STANCE.NEUTRAL) return null;
  return presentationStanceColor(proposal, stance, "ring");
}

/** Content signature of a catalog (identity, access, wording, order). */
function proposalCatalogSignature(list) {
  return JSON.stringify(
    (Array.isArray(list) ? list : []).map((p) => [
      p.id, p.adminOnly, p.order, p.status, p.themeKey, p.title, p.shortName,
      p.description, p.emptyMessage, p.presentation ?? null,
    ])
  );
}

/** Admin picker pill in a preference question's impartial colours. */
function preferencePillStyle(proposal, stanceKey, active) {
  const color = presentationStanceColor(proposal, stanceKey, "base");
  const [r, g, b] = stanceZoneRgb(proposal, stanceKey);
  return active
    ? {
        color: "#fff",
        borderColor: `rgba(${r},${g},${b},0.9)`,
        background: `rgba(${r},${g},${b},0.18)`,
        boxShadow: `0 0 0 1px rgba(${r},${g},${b},0.34), 0 0 14px rgba(${r},${g},${b},0.42)`,
      }
    : { color };
}

function capitalizeWord(word) {
  const w = String(word || "");
  return w ? w[0].toUpperCase() + w.slice(1) : w;
}

/** The proposal when it is a preference question (impartial palette), else undefined. */
function preferenceProposalOrUndefined(proposal) {
  return proposal && stancePaletteId(proposal) === "preference" ? proposal : undefined;
}

function stanceHeaderColor(stance, proposal = null) {
  if (stance !== STANCE.AGAINST && stance !== STANCE.APPROVE && stance !== STANCE.NEUTRAL) return "#cbd5e1";
  return presentationStanceColor(proposal, stance, "header");
}

/**
 * The hidden "Name the PoW change fork" page is retired. Its old URL (with or
 * without a trailing slash, any case) is replaced in place by `/` — keeping the
 * query and hash — so load, reload and back/forward all land on the main
 * galaxy. Stored poll data and the backend API are untouched.
 */
function retireNameTheForkLocation() {
  if (typeof window === "undefined") return false;
  if (!isNameTheForkPath(String(window.location.pathname || "").toLowerCase())) return false;
  window.history.replaceState(null, "", `/${window.location.search}${window.location.hash}`);
  return true;
}

function safeLocalStorage() {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

function safeSessionStorage() {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

function getStanceForHandle(map, handle) {
  const h = String(handle ?? "").trim();
  if (!h || !map) return undefined;
  return map[h] ?? map[h.toLowerCase()];
}

function normalizedStance(value) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === STANCE.AGAINST) return STANCE.AGAINST;
  if (v === STANCE.NEUTRAL) return STANCE.NEUTRAL;
  if (v === "support" || v === STANCE.APPROVE) return STANCE.APPROVE;
  return STANCE.NEUTRAL;
}

function getNodeStance(node, labelsMap) {
  return normalizedStance(getStanceForHandle(labelsMap, node.handle) || node.seedStance);
}

function getAccountStanceValue(account, labelsMap) {
  const handle = normalizeHandle(account?.handle ?? account?.username ?? account?.screen_name);
  const override = getStanceForHandle(labelsMap, handle);
  return normalizedStance(override || account?.stance || account?.position || "neutral");
}

const LABELS_STORAGE_KEY = "consensushealth:bip110:labels:v1";
const GLOW_CACHE_VERSION = 4;
const AVATAR_REV = "20260305d";
/** Quiet time after a wheel/pinch step before larger portrait variants are requested. */
const ZOOM_VARIANT_QUIET_MS = 180;
/** During a gesture, newly loaded portraits re-capture the world layer at most this often. */
const GESTURE_LAYER_REFRESH_MS = 120;
/** Largest nodes primed at 64 px while the first layout settles (default camera only). */
const SETTLE_PRIME_COUNT = 24;
const DATA_REV = "20260305d";
const EQUAL_AVATAR_SIDE = 26;
const API_BASE = ((import.meta.env && import.meta.env.VITE_API_BASE) || "").replace(/\/$/, "");

function createStanceZoneSprite(color, radius, alpha) {
  const r = Math.max(12, Math.round(radius));
  const size = r * 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) return canvas;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`);
  grad.addColorStop(0.45, `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha * 0.4})`);
  grad.addColorStop(1, `rgba(${color[0]}, ${color[1]}, ${color[2]}, 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, size, size);
  return canvas;
}

/**
 * Region layout for the three stance clusters.
 *
 * Each cluster's half-width is estimated from the ACTUAL total avatar area it
 * holds (not a fraction of the screen width), because avatars are sized in
 * absolute pixels — on a narrow screen a fraction-of-width region is far smaller
 * than the cluster it must hold, so the large "against" cluster used to overflow
 * into the neutral zone.
 *
 * The three clusters are then placed left→right with EQUAL gaps between adjacent
 * edges and the whole group is centered. This keeps the neutral cluster in the
 * middle of the empty space between "against" and "approve" regardless of how
 * lopsided the counts are, and is screen-width independent (the fit step scales
 * it to the viewport), so phone and desktop stay consistent.
 */
function computeStanceRegions(nodes, labels, width) {
  if (!nodes || nodes.length === 0) return null;
  let redArea = 0, greyArea = 0, greenArea = 0;
  for (const d of nodes) {
    const stance = getNodeStance(d, labels);
    const side = Math.max(6, Number(d.side) || 12);
    const area = side * side;
    if (stance === STANCE.AGAINST) redArea += area;
    else if (stance === STANCE.APPROVE) greenArea += area;
    else greyArea += area; // neutral + unlabeled
  }

  const mid = width / 2;
  // Radius of a loosely packed blob whose members total `area` px² (random
  // circle packing ~0.62 density), i.e. cluster half-width in world px.
  const radiusOf = (area) => (area > 0 ? Math.sqrt(area / 0.62 / Math.PI) : 0);
  const rRed = radiusOf(redArea);
  const rGrey = radiusOf(greyArea);
  const rGreen = radiusOf(greenArea);

  const activeCount = Math.max(1, [rRed, rGrey, rGreen].filter((r) => r > 0).length);
  const avgRadius = (rRed + rGrey + rGreen) / activeCount;
  // Visible separation between adjacent clusters, scaled to cluster size.
  const gap = Math.max(Math.max(12, width * 0.012), avgRadius * 0.5);

  // Equal-gap, group-centered placement (derivation keeps both gaps == `gap`):
  //   against | gap | neutral | gap | approve
  const greyCx = mid + (rRed - rGreen);
  const redCx = greyCx - (rRed + gap + rGrey);
  const greenCx = greyCx + (rGrey + gap + rGreen);

  return {
    stanceCenterX: {
      [STANCE.AGAINST]: redCx,
      [STANCE.NEUTRAL]: greyCx,
      [STANCE.APPROVE]: greenCx,
    },
    redEnd: redCx + rRed,
    greyStart: greyCx - rGrey,
    greyEnd: greyCx + rGrey,
    greenStart: greenCx - rGreen,
    gapPx: gap,
    width,
  };
}

/** Soft bounds force: nudge vx so nodes stay in their stance region (k ~ 0.06). */
function forceStanceBounds(regionRef, labelsRef, k = 0.06) {
  let nodes;
  function force() {
    const r = regionRef.current;
    if (!r) return;
    for (const node of nodes) {
      const stance = getNodeStance(node, labelsRef.current);
      if (stance === STANCE.AGAINST && node.x > r.redEnd) {
        node.vx -= k * (node.x - r.redEnd);
      } else if (stance === STANCE.NEUTRAL) {
        if (node.x < r.greyStart) node.vx += k * (r.greyStart - node.x);
        else if (node.x > r.greyEnd) node.vx -= k * (node.x - r.greyEnd);
      } else if (stance === STANCE.APPROVE && node.x < r.greenStart) {
        node.vx += k * (r.greenStart - node.x);
      }
    }
  }
  force.initialize = (n) => { nodes = n; };
  return force;
}

/** Weak stance-center anchor: gently stabilizes each cluster's visual center without rigidizing packing. */
function forceStanceAnchor(regionRef, labelsRef, strength = 0.016) {
  let nodes;
  function force(alpha) {
    const r = regionRef.current;
    if (!r || !nodes) return;
    const k = Math.max(0, strength) * (alpha || 1);
    for (const node of nodes) {
      const stance = getNodeStance(node, labelsRef.current);
      const cx = r.stanceCenterX[stance] ?? (r.width || 0) / 2;
      node.vx += (cx - node.x) * k;
    }
  }
  force.initialize = (n) => { nodes = n; };
  return force;
}

function normalizeIslandEdgeGaps(nodes, labelsMap, minGap = 18, blend = 0.45) {
  if (!Array.isArray(nodes) || nodes.length === 0) return;
  const bounds = {
    [STANCE.AGAINST]: { min: Infinity, max: -Infinity, count: 0 },
    [STANCE.NEUTRAL]: { min: Infinity, max: -Infinity, count: 0 },
    [STANCE.APPROVE]: { min: Infinity, max: -Infinity, count: 0 },
  };
  for (const n of nodes) {
    const stance = getNodeStance(n, labelsMap);
    const b = bounds[stance];
    if (!b) continue;
    const half = Number.isFinite(n?.half) ? n.half : Math.max(1, Number(n?.side || 0) / 2);
    const left = n.x - half;
    const right = n.x + half;
    if (left < b.min) b.min = left;
    if (right > b.max) b.max = right;
    b.count += 1;
  }
  if (!bounds.against.count || !bounds.neutral.count || !bounds.approve.count) return;

  const gapLeft = bounds.neutral.min - bounds.against.max;
  const gapRight = bounds.approve.min - bounds.neutral.max;
  const target = Math.max(minGap, (gapLeft + gapRight) / 2);
  let shiftAgainst = (gapLeft - target) * blend;
  let shiftApprove = (target - gapRight) * blend;
  const maxShift = Math.max(6, minGap * 0.85);
  shiftAgainst = clamp(shiftAgainst, -maxShift, maxShift);
  shiftApprove = clamp(shiftApprove, -maxShift, maxShift);

  if (Math.abs(shiftAgainst) < 0.05 && Math.abs(shiftApprove) < 0.05) return;

  for (const n of nodes) {
    const stance = getNodeStance(n, labelsMap);
    if (stance === STANCE.AGAINST) n.x += shiftAgainst;
    else if (stance === STANCE.APPROVE) n.x += shiftApprove;
  }
}

// Persisted graph layout so a reload shows the settled positions instantly
// (no recompute, no fly-in animation). Keyed by a signature that captures
// everything the layout depends on: the exact node set + each node's stance and
// size, the viewport, and the layout-affecting modes.
// Bumped to v3 with the follower-influence layout rollout so previously cached
// production/experimental positions are recomputed with the refined layout.
const LAYOUT_CACHE_KEY = "consensushealth:layout:v3";

function computeLayoutSignature(nodes, labelsMap, w, h, plebsMode, equalAvatarSizeEnabled) {
  const parts = nodes
    .map((n) => `${normalizeHandle(n.handle)}:${getNodeStance(n, labelsMap)}:${Math.round(n.side)}`)
    .sort();
  const str = parts.join("|");
  let hash = 0;
  for (let i = 0; i < str.length; i++) hash = (hash * 31 + str.charCodeAt(i)) | 0;
  return `${hash}|${nodes.length}|${Math.round(w)}x${Math.round(h)}|${plebsMode ? 1 : 0}|${equalAvatarSizeEnabled ? 1 : 0}`;
}

function loadLayoutPositions(signature) {
  try {
    const raw = localStorage.getItem(LAYOUT_CACHE_KEY);
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (!obj || obj.sig !== signature || !obj.pos) return null;
    return obj.pos;
  } catch {
    return null;
  }
}

function saveLayoutPositions(signature, nodes) {
  try {
    const pos = {};
    for (const n of nodes) {
      const h = normalizeHandle(n.handle);
      if (h && Number.isFinite(n.x) && Number.isFinite(n.y)) {
        pos[h] = [Math.round(n.x * 100) / 100, Math.round(n.y * 100) / 100];
      }
    }
    localStorage.setItem(LAYOUT_CACHE_KEY, JSON.stringify({ sig: signature, pos, ts: Date.now() }));
  } catch {
    // storage full/unavailable: skip caching, layout still works
  }
}

function applyLayoutPositions(nodes, pos) {
  let applied = 0;
  for (const n of nodes) {
    const p = pos[normalizeHandle(n.handle)];
    if (p && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
      n.x = p[0];
      n.y = p[1];
      n.vx = 0;
      n.vy = 0;
      applied += 1;
    }
  }
  return applied;
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, r);
  } else {
    ctx.rect(x, y, w, h);
  }
}

function createGlowSprite(aura, side, emphasize, quality = 1, glowOpts = {}) {
  const blurMul = glowOpts.blurMultiplier ?? 1;
  const opacityMul = glowOpts.opacityMultiplier ?? 1;
  const padMul = glowOpts.padMultiplier ?? 1;
  const glowAura = opacityMul === 1 ? aura : scaleRgbaAlpha(aura, opacityMul);
  const fullLayers = emphasize
    ? [
        { blur: clamp(side * 1.9, 30, 220), alpha: 0.72, line: 2.8 },
        { blur: clamp(side * 3.8, 56, 420), alpha: 0.44, line: 3.8 },
        { blur: clamp(side * 5.9, 86, 620), alpha: 0.24, line: 4.8 },
        { blur: clamp(side * 8.4, 120, 900), alpha: 0.12, line: 5.8 },
      ]
    : [
        { blur: clamp(side * 1.6, 24, 180), alpha: 0.64, line: 2.4 },
        { blur: clamp(side * 3.2, 46, 360), alpha: 0.36, line: 3.4 },
        { blur: clamp(side * 5.2, 74, 560), alpha: 0.18, line: 4.4 },
        { blur: clamp(side * 7.4, 104, 820), alpha: 0.09, line: 5.4 },
      ];
  const layers = quality < 0.55 ? fullLayers.slice(0, 2) : fullLayers;
  // Prevent clipping: pad must account for the largest blur radius.
  const maxBlur = layers.reduce((m, l) => Math.max(m, l.blur * quality * blurMul), 0);
  const padScale = (0.58 + quality * 0.42) * Math.max(0.2, padMul);
  const padBase = clamp(side * (emphasize ? 5.2 : 4.6) * padScale, 20, emphasize ? 360 : 300);
  const pad = Math.ceil(Math.max(padBase, maxBlur * 1.2));
  const size = Math.ceil(side + pad * 2);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const g = canvas.getContext("2d");
  if (!g) return { canvas, pad };

  const x = pad;
  const y = pad;
  const r = Math.min(14, side * 0.22);

  g.save();
  g.globalCompositeOperation = "source-over";
  for (const layer of layers) {
    g.shadowColor = glowAura;
    g.shadowBlur = layer.blur * quality * blurMul;
    g.strokeStyle = glowAura.replace(/[\d.]+\)$/, `${layer.alpha * opacityMul})`);
    g.lineWidth = layer.line;
    g.beginPath();
    drawRoundedRectPath(g, x, y, side, side, r);
    g.stroke();
  }
  g.shadowBlur = 0;
  g.shadowColor = "transparent";
  g.restore();
  return { canvas, pad };
}

// Followers -> square side. 2k tiny, 50k medium, 500k+ big.
function sideFromFollowers(followers, minSide = 6, maxSide = 70) {
  const f = Math.max(0, followers);
  const x = Math.log10(f + 1);           // ~3 = 1k, ~4.7 = 50k, ~5.7 = 500k
  const t = (x - 3) / 3;                // 0 at ~1k, 1 at ~1M
  const tt = clamp(t, 0, 1);
  return minSide + tt * (maxSide - minSide);
}

// Selection highlight: the selected avatar grows to roughly a top-follower
// account's size and nudges nearby avatars outward to open a ring of space,
// reverting fully on deselect. Matches `sideFromFollowers` max (70).
const SELECTED_TARGET_SIDE = 70;
const SELECTED_GAP_PX = 8;
/** Clearance between displaced neighbours (and anything they are pushed onto). */
const SELECTION_NEIGHBOR_GAP_PX = 2;
const SELECTED_FX_GROW_MS = 280;
const SELECTED_FX_SHRINK_MS = 240;

function getBase() {
  const raw = typeof import.meta !== "undefined" && import.meta.env && import.meta.env.BASE_URL;
  const base = (raw ?? "/").replace(/\/$/, "") || "";
  return base;
}

function missingAvatarSrcUrl() {
  const baseNoSlash = getBase().replace(/\/$/, "");
  return canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
}


/**
 * A question's roster: `/api/community` is the authority (it already unions the
 * BIP110 seed server-side with suppressions, removals and restorations), so
 * its rows are only normalized (utils/rosterMerge). A failed or denied read
 * fails closed in every build: no static seed fallback.
 * Options: `credentials: "omit"` makes a strictly public request; `ifNoneMatch`
 * validates a copy held in memory (result `notModified` when still current).
 */
async function loadRosterResult(proposalId = DEFAULT_PROPOSAL_ID, signal, { credentials, ifNoneMatch } = {}) {
  const communityResult = await fetchCommunityUsersResult({ proposal: proposalId, signal, credentials, ifNoneMatch }).catch(
    () => ({ ok: false, users: [] })
  );
  if (!communityResult?.ok) {
    const unavailable = new Error("community_unavailable");
    unavailable.code = "community_unavailable";
    unavailable.requestId = communityResult?.requestId || null;
    throw unavailable;
  }
  if (communityResult.notModified) return { notModified: true, accounts: null, etag: communityResult.etag };
  const isProd = typeof import.meta !== "undefined" && import.meta.env && import.meta.env.PROD;
  const devLog = isProd ? undefined : (tag, details) => console.log(tag, details);
  const community = Array.isArray(communityResult.users) ? communityResult.users : [];
  const accounts = mergeRoster({ community, devLog });
  return { notModified: false, accounts, etag: communityResult.etag || null };
}

/**
 * The address the page was opened at, read before React renders: boot code may
 * rewrite an unknown or legacy route to `/`, which must not turn it into an
 * "explicit root" for the early roster.
 */
const BOOT_PATHNAME = typeof window !== "undefined" ? window.location.pathname : "/";

async function loadAccounts(proposalId = DEFAULT_PROPOSAL_ID, signal) {
  return (await loadRosterResult(proposalId, signal)).accounts;
}

/**
 * Mount-aware container size: observe the live DOM node in state so when the
 * loading screen unmounts and the graph wrapper mounts, ResizeObserver rebinds.
 * Window fallback is only the initial placeholder and never overwrites a real measure.
 */
/**
 * Intrinsic width of the header's title row (title + chevron/lock) plus the
 * trigger's horizontal padding/border — independent of how the current header
 * layout constrains it (scrollWidth and the content range both report the full
 * content even when the box is clipped). Overview: its title block.
 */
function measureHeaderTitleWidth(header) {
  const contentWidth = (el) => {
    let w = el.scrollWidth || 0;
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      w = Math.max(w, range.getBoundingClientRect().width || 0);
    } catch {
      /* range measurement unavailable */
    }
    return w;
  };
  const row = header.querySelector(".galaxyHeaderNav__titleRow");
  if (row) {
    const trigger = row.closest(".galaxyHeaderNav__trigger");
    const cs = trigger ? getComputedStyle(trigger) : null;
    const pad = cs
      ? (parseFloat(cs.paddingLeft) || 0) +
        (parseFloat(cs.paddingRight) || 0) +
        (parseFloat(cs.borderLeftWidth) || 0) +
        (parseFloat(cs.borderRightWidth) || 0)
      : 0;
    return contentWidth(row) + pad;
  }
  const overview = header.querySelector(".consensusOverviewHeader");
  return overview ? contentWidth(overview) : 0;
}

/** Live `matchMedia` result (false where unsupported). */
function useMediaQuery(query) {
  const read = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(read);
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [query]);
  return matches;
}

function useContainerSize() {
  const [containerEl, setContainerElState] = useState(null);
  // Window is only a pre-mount placeholder. Once the graph wrapper exists,
  // measured container size always wins and must never be overwritten by it.
  const [size, setSize] = useState(() => {
    if (typeof window === "undefined") return { w: 800, h: 600 };
    return { w: Math.max(1, window.innerWidth), h: Math.max(1, window.innerHeight) };
  });
  const applyMeasured = useCallback((next) => {
    if (!next) return;
    setSize((prev) => (prev.w !== next.w || prev.h !== next.h ? next : prev));
  }, []);
  const setContainerEl = useCallback(
    (node) => {
      setContainerElState((prev) => (prev === node ? prev : node));
      // Measure synchronously on mount so the first draw after loading→graph
      // does not paint with the stale full-window fallback.
      if (node) applyMeasured(sizeFromContainerRect(node.getBoundingClientRect()));
    },
    [applyMeasured]
  );

  useEffect(() => {
    if (!containerEl) return undefined;
    return observeContainerSize(containerEl, applyMeasured);
  }, [containerEl, applyMeasured]);

  return { w: size.w, h: size.h, setContainerEl, containerEl, applyMeasured };
}

export default function App() {
  const canvasRef = useRef(null);
  const introCanvasRef = useRef(null);
  const introFlightLayerRef = useRef(null);
  const introHeadingRef = useRef(null);
  const introMotionDebugRef = useRef(null);
  const introGraphSnapshotRef = useRef({
    canvas: null,
    cw: 0,
    ch: 0,
    dpr: 0,
    active: false,
  });
  const { w, h, setContainerEl, applyMeasured } = useContainerSize();
  const applyMeasuredRef = useRef(applyMeasured);
  applyMeasuredRef.current = applyMeasured;
  const isFirefoxBrowser = useMemo(() => isFirefox(), []);
  const isChromiumBrowser = useMemo(() => isChromium(), []);
  const glowProfile = useMemo(() => {
    const search = typeof window !== "undefined" ? window.location.search : "";
    return resolveGlowProfile({
      isFirefox: isFirefoxBrowser,
      isChromium: isChromiumBrowser,
      debugGlow: parseDebugGlowParams(search),
    });
  }, [isFirefoxBrowser, isChromiumBrowser]);

  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  // The question a load error belongs to: an error is only ever shown for the
  // question that failed, never under another title after a switch.
  const [errProposalId, setErrProposalId] = useState(null);
  const [errRequestId, setErrRequestId] = useState("");
  // True once any question (or the Overview) has rendered. After that, question
  // switches keep the page shell (header, dropdown, Options, bottom controls)
  // mounted and show loading / error / Retry inside the galaxy area instead of
  // replacing the whole page.
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  // Optional roster prefetch on navigation intent (utils/rosterPrefetch): session-
  // and write-generation owned, abortable, single use, bounded.
  const rosterPrefetchRef = useRef(null);
  if (!rosterPrefetchRef.current) {
    rosterPrefetchRef.current = createRosterPrefetch({ loader: (id, signal) => loadAccounts(id, signal) });
  }
  /** A local roster write or forced reload: no older prefetched roster may be applied. */
  function noteLocalRosterWrite() {
    rosterPrefetchRef.current.bumpWrite();
    dropEarlyRoster("write");
  }
  const [accounts, setAccounts] = useState([]);
  /** Question the loaded `accounts` belong to (set together with them). */
  const [accountsProposalId, setAccountsProposalId] = useState(""); // [{handle, followers_count, seed_follow_count, ...}]
  const [mentions, setMentions] = useState([]); // tweet rows
  const [selectedHandle, setSelectedHandle] = useState(null);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrapRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchToggleRef = useRef(null);
  const optionsMenuRef = useRef(null);
  // The footer disclaimer keeps clear of the Statistics/Donate bar: its measured
  // width is published as --ch-bottom-bar-w for the CSS (see .footerNote).
  const bottomControlsRef = useRef(null);
  // Mobile (≤720 px): the footer explanation lives behind a bottom-left circled-i
  // button instead of always-visible text. Desktop keeps the inline footer.
  const compactFooter = useMediaQuery("(max-width: 720px)");
  const [footerInfoOpen, setFooterInfoOpen] = useState(false);
  const footerInfoButtonRef = useRef(null);
  const footerInfoPanelId = useId();
  useEffect(() => {
    const el = bottomControlsRef.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const publish = () => {
      const width = Math.ceil(el.getBoundingClientRect().width);
      document.documentElement.style.setProperty("--ch-bottom-bar-w", `${width}px`);
    };
    publish();
    const ro = new ResizeObserver(publish);
    ro.observe(el);
    return () => ro.disconnect();
    // Re-bind when the shell (and so the bar) mounts after the first load.
  }, [hasLoadedOnce]);
  const [me, setMe] = useState(null);
  // Retired fork-name page: rewrite its URL to `/` and drop any stale browser-local
  // pending vote BEFORE any route state (or login return) is read.
  useState(() => {
    retireNameTheForkLocation();
    clearPendingNameTheForkVote();
    return null;
  });
  // Popup-blocked OAuth fallback: consume + decide once per page load, BEFORE the
  // initial route state is read, so a genuine return paints its own route first.
  const [bootLoginReturn] = useState(() => {
    const decision =
      typeof window === "undefined"
        ? { route: null, applied: null, expireMarker: false }
        : resolveBootLoginReturn({
            storage: safeSessionStorage(),
            doc: typeof document !== "undefined" ? document : null,
            pathname: window.location.pathname,
            now: Date.now(),
            catalog: FALLBACK_PROPOSALS,
            secure: window.location.protocol === "https:",
          });
    if (decision.route && typeof window !== "undefined") {
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      const target = `${decision.route.path}${window.location.search}${window.location.hash}`;
      if (current !== target) window.history.replaceState(window.history.state, "", target);
    }
    return decision;
  });
  const loginReturnAppliedRef = useRef(bootLoginReturn.applied);
  /** `/api/me` really answered (not the synthetic anonymous state on error). */
  const meVerifiedRef = useRef(false);
  /** The proposal catalog came from the server (not the built-in fallback). */
  const catalogVerifiedRef = useRef(false);
  /** This App's early public roster (utils/earlyRoster); aborted on any invalidation. */
  const earlyRosterRef = useRef(null);
  function dropEarlyRoster(reason) {
    const early = earlyRosterRef.current;
    earlyRosterRef.current = null;
    early?.discard(reason);
  }
  const [showOverview, setShowOverview] = useState(() => readShowOverviewFromLocation());
  const [activeProposalId, setActiveProposalId] = useState(() => readProposalIdFromLocation());

  // Footer info panel: never stale — closes on any question/Overview change and
  // when the viewport leaves the compact (mobile) width.
  useEffect(() => {
    setFooterInfoOpen(false);
  }, [activeProposalId, showOverview, compactFooter]);
  // Escape closes it first (consumed, so it never also deselects an avatar) and
  // returns focus to the info button. A pointer/touch on the header or bottom bar
  // (outside the panel, button and graph backdrop) closes it and still acts.
  useEffect(() => {
    if (!footerInfoOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setFooterInfoOpen(false);
      footerInfoButtonRef.current?.focus?.();
    };
    const onPointerDown = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (t.closest(".footerInfoPanel, .footerInfoButton, .footerInfoBackdrop")) return;
      setFooterInfoOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [footerInfoOpen]);
  // Where closing an info page returns to. Default (info page opened directly by URL): the landing galaxy on `/`.
  const resumeAfterInfoRef = useRef(
    /** @type {{ kind: "overview" } | { kind: "landing" } | { kind: "proposal"; id: string }} */ ({ kind: "landing" })
  );
  const infoPageReturnFocusRef = useRef(/** @type {Element | null} */ (null));
  // { from, to } | null — React state only at travel start, swap and end.
  const [galaxyTravel, setGalaxyTravel] = useState(null);
  /** Per-frame travel progress (0..1), applied to the overlay element directly. */
  const travelProgressRef = useRef(0);
  const travelOverlayElRef = useRef(null);
  const galaxyTravelLockRef = useRef(false);
  const proposalReloadAbortRef = useRef(null);
  const parallaxLayerRef = useRef(null);
  const parallaxRafRef = useRef(0);
  const parallaxNearRef = useRef({ x: 0, y: 0 });
  const travelCleanupRef = useRef(null);
  // One owner of "where are we going": every navigation intent takes a new epoch
  // (utils/navIntent). A travel's queued frames and mid-travel route swap only
  // act while their epoch is current, so back/forward, Overview, information
  // pages and a newer pick always win over an in-flight travel.
  const navEpochRef = useRef(null);
  if (!navEpochRef.current) navEpochRef.current = createNavEpoch();
  /** Stop an in-flight galaxy travel without letting it swap routes later. */
  function cancelGalaxyTravel() {
    const cleanup = travelCleanupRef.current;
    travelCleanupRef.current = null;
    if (cleanup) cleanup();
  }
  /** Begin a navigation intent that supersedes any travel in flight. */
  function beginNavigationIntent() {
    // Any navigation intent (galaxy, Overview, information page, Back/Forward)
    // retires the boot question's early roster at once.
    dropEarlyRoster("navigation_intent");
    cancelGalaxyTravel();
    // A view reset belongs to the scene we are leaving (galaxy, Overview or an
    // information page opening/closing): stop it at the intent, not at the swap.
    cancelViewReset();
    lastPointerTapRef.current = null;
    return navEpochRef.current.begin();
  }
  const prefersGalaxyReducedMotion = usePrefersReducedMotion();
  // The server catalog as last received, and the account its session belonged to.
  const [rawProposalCatalog, setProposalCatalog] = useState(FALLBACK_PROPOSALS);
  const [catalogOwnerXUserId, setCatalogOwnerXUserId] = useState(null);
  const [proposalCatalogReady, setProposalCatalogReady] = useState(false);
  // Effective catalog: admin-only entries only while /api/me has verified the
  // very account the catalog was computed for. Anything else (unknown or failed
  // /api/me, logout, deletion, another account) hides them in the same render.
  const meAuthenticatedXUserId = me?.authenticated === true ? String(me?.x_user_id ?? "") : "";
  const proposalCatalog = useMemo(() => {
    if (meAuthenticatedXUserId && catalogOwnerXUserId === meAuthenticatedXUserId) return rawProposalCatalog;
    const pub = rawProposalCatalog.filter((p) => !p.adminOnly);
    return pub.length === rawProposalCatalog.length ? rawProposalCatalog : pub;
  }, [rawProposalCatalog, catalogOwnerXUserId, meAuthenticatedXUserId]);
  const privateProposalIdsRef = useRef(new Set());
  privateProposalIdsRef.current = new Set(rawProposalCatalog.filter((p) => p.adminOnly).map((p) => p.id));
  // Identity re-check on return to the tab. While it is pending, private
  // content is not shown or interactive anywhere (view catalog, scene, list,
  // picker, stats), but the current route is kept so a confirmed owner
  // continues where they were. Only the newest /api/me request may settle.
  const [identityCheckPending, setIdentityCheckPending] = useState(false);
  const identityCheckPendingRef = useRef(false);
  const meRequestGenRef = useRef(0);
  const invalidateMeRequests = () => {
    meRequestGenRef.current += 1;
    identityCheckPendingRef.current = false;
    setIdentityCheckPending(false);
  };
  // Catalog for every view that lists or names questions (menu, header,
  // overview, travel overlays): no private entries while identity is pending.
  const viewProposalCatalog = useMemo(() => {
    if (!identityCheckPending) return proposalCatalog;
    const pub = proposalCatalog.filter((p) => !p.adminOnly);
    return pub.length === proposalCatalog.length ? proposalCatalog : pub;
  }, [proposalCatalog, identityCheckPending]);
  const showClusterHalo = useMemo(
    () =>
      shouldShowClusterHalo({
        enabled: ENABLE_CLUSTER_HALO,
        authenticatedHandle: me?.authenticated ? me?.handle : null,
      }),
    [me?.authenticated, me?.handle]
  );
  // Follower-influence layout is the default for all visitors; the breathing
  // halo rides along with it (its motion is disabled under reduced motion at
  // draw time, so it can stay enabled here).
  const useInfluenceLayout = ENABLE_INFLUENCE_LAYOUT;
  const useBreathingHalo = ENABLE_INFLUENCE_LAYOUT;
  const [authBusy, setAuthBusy] = useState(false);
  // OAuth popup bookkeeping. beginLogin opens a popup and we complete login by
  // re-reading /api/me (no full-page reload / graph refetch). Refs avoid stale
  // closures inside the message/poll handlers.
  const authPopupRef = useRef(null);
  const authPollRef = useRef(0);
  const authInFlightRef = useRef(false);
  const [showStatsModal, setShowStatsModal] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const [statsError, setStatsError] = useState("");
  const [statsData, setStatsData] = useState(null);
  const [statsForProposalId, setStatsForProposalId] = useState(null);
  const statsDataRef = useRef(null);
  const statsFetchStartedAtRef = useRef(0);
  const [showDonateModal, setShowDonateModal] = useState(false);
  const [adminOptionsOpen, setAdminOptionsOpen] = useState(false);
  // Avatar profile dropdown (holds Log out), toggled by clicking the avatar.
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [haloAvatarOpen, setHaloAvatarOpen] = useState(false);
  /** Three scrollable stance columns (avatars + names) instead of force graph; mutually exclusive with Plebs / equal size / manual edit. */
  const [stanceListsViewEnabled, setStanceListsViewEnabled] = useState(false);
  const [plebsMode, setPlebsMode] = useState(false);
  const [seedOnlyPreference, setSeedOnlyMode] = useState(false);
  const [selfReportedPreference, setSelfReportedMode] = useState(false);
  const [influencersMode, setInfluencersMode] = useState(false);
  /** "With explanations" roster filter (session-only, default off). */
  const [explanationsOnly, setExplanationsOnly] = useState(false);
  /** Admin-only "Never freeze + BIP110 approve" (Coin freeze; session-only, default off). */
  const [stanceOverlapPreference, setStanceOverlapPreference] = useState(false);
  /** BIP110 roster for the overlap: { status: idle|loading|ok|error, index }. */
  const [stanceOverlapData, setStanceOverlapData] = useState({ status: "idle", index: null });
  const [stanceOverlapRetry, setStanceOverlapRetry] = useState(0);
  const [joinDateFilterEnabled, setJoinDateFilterEnabled] = useState(false);
  // Draft years drive slider UI during drag; committed years drive graph membership.
  const [joinDateMinYear, setJoinDateMinYear] = useState(null);
  const [joinDateMaxYear, setJoinDateMaxYear] = useState(null);
  const [joinDateCommittedMin, setJoinDateCommittedMin] = useState(null);
  const [joinDateCommittedMax, setJoinDateCommittedMax] = useState(null);
  const [joinDateBoundMin, setJoinDateBoundMin] = useState(2006);
  const [joinDateBoundMax, setJoinDateBoundMax] = useState(() => new Date().getUTCFullYear());
  const joinDateRangeInitializedRef = useRef(false);
  const canvasWrapPulseRef = useRef(null);
  const setCanvasWrapRef = useCallback(
    (el) => {
      setContainerEl(el);
      canvasWrapPulseRef.current = el;
    },
    [setContainerEl]
  );
  const [filterAriaStatus, setFilterAriaStatus] = useState("");
  const [equalAvatarSizeEnabled, setEqualAvatarSizeEnabled] = useState(false);
  const [dimOthersEnabled] = useState(false);
  const [historyPlaybackPlaying, setHistoryPlaybackPlaying] = useState(false);
  const [historyPlaybackHasFinishedOnce, setHistoryPlaybackHasFinishedOnce] = useState(false);
  /** Server-reported stance playback rows; null = not loaded (non-admin or not fetched). */
  const [stancePlaybackSequenceCount, setStancePlaybackSequenceCount] = useState(null);
  const [pulseSelectedEnabled] = useState(false);
  const [manualEditMode, setManualEditMode] = useState(false);
  const [manualEditTarget, setManualEditTarget] = useState(null);
  const [stanceChoiceOpen, setStanceChoiceOpen] = useState(false);
  const [stanceChoiceSession, setStanceChoiceSession] = useState(0);
  const [stanceChoiceBusy, setStanceChoiceBusy] = useState(false);
  const [stanceVerifyBusy, setStanceVerifyBusy] = useState(false);
  const [stanceChoiceStatus, setStanceChoiceStatus] = useState("");
  const [stanceChoiceError, setStanceChoiceError] = useState("");
  /** One auto-prompt per visit to a stance-less ongoing galaxy; dismiss sticks for the visit. */
  const stancePromptVisitRef = useRef({ proposalId: null, prompted: false, dismissed: false });
  const [manualEditChoice, setManualEditChoice] = useState("neutral");
  const [manualEditBusy, setManualEditBusy] = useState(false);
  const [manualEditError, setManualEditError] = useState("");
  /** Question id the picker was opened for (null = closed); stale ids never render. */
  const [manualUserPickerFor, setManualUserPickerFor] = useState(null);
  const [manualUserQuery, setManualUserQuery] = useState("");
  /** "existing" = users already in this galaxy; "add" = add by @handle. */
  const [manualPickerMode, setManualPickerMode] = useState("existing");
  const [manualAddInput, setManualAddInput] = useState("");
  const [manualAddError, setManualAddError] = useState("");
  /** Verified Add (CH-ADMIN-VERIFIED-X-ADD): lookup in flight, optional post link, restore confirmation. */
  const [manualAddBusy, setManualAddBusy] = useState(false);
  const [manualAddTweetUrl, setManualAddTweetUrl] = useState("");
  const [manualAddRestore, setManualAddRestore] = useState(false);
  /** Result of "Check post": { status: "checking" | "ok" | "error", text }. */
  const [manualAddPostCheck, setManualAddPostCheck] = useState(null);
  /** Added, but the profile picture was not stored: { handle, x_user_id, reason }. */
  const [manualAddResult, setManualAddResult] = useState(null);
  const [manualRemoveConfirm, setManualRemoveConfirm] = useState(false);
  /** One live admin request at a time; a newer one (or closing/switching) makes older responses stale. */
  const manualReqRef = useRef({ token: 0, controller: null });
  /** URL the latest "Check post" was started for. */
  const manualAddCheckedUrlRef = useRef("");
  const [labels, setLabels] = useState(() => ({}));
  const [dropdownHoverHandle, setDropdownHoverHandle] = useState(null);
  const adminOptionsRef = useRef(null);
  const profileMenuRef = useRef(null);
  const profileMenuButtonRef = useRef(null);
  const stancePlaybackItemsRef = useRef(null);
  const mentionsRequestedRef = useRef(false);
  const historyPlaybackRef = useRef({
    active: false,
    sequence: [],
    played: new Set(),
    index: 0,
    phase: "idle",
    phaseStart: 0,
    holdMs: 100,
    moveMs: 280,
    gapMs: 20,
    rafId: 0,
    currentHandle: null,
  });
  const newStancesIntroRef = useRef({
    active: false,
    startedAt: 0,
    items: [],
    hiddenIds: new Set(),
    hiddenHandles: new Set(),
    landedIds: new Set(),
    landedHandles: new Set(),
    reducedMotion: false,
    rafId: 0,
    batchId: "",
    markerEvents: [],
    phase: "idle",
    lastPhase: "idle",
    flightDomActive: false,
    graphFrozen: false,
    captureSnapshotPending: false,
    simplifiedEffects: false,
    motionDebug: false,
    motionProfiler: null,
    waapiHandles: [],
    headingOpacityCached: -1,
    panelExiting: false,
    /** Galaxy this intro belongs to; its marker/session are written only for it. */
    proposalId: "",
    /** Fetched events for roster accounts hidden by display filters (stay unseen). */
    deferredEvents: [],
    /** Owner token of this galaxy's intro lock. */
    lockToken: null,
    /** Bound at start: public (non-debug) intros persist markers; debug never does. */
    persistMarker: false,
    /** Bound at start: this intro wrote (and so may clear) its galaxy's playing session. */
    ownsPlayingSession: false,
  });
  /** Galaxy whose accounts are loaded, and whose nodes are currently laid out. */
  const accountsProposalRef = useRef("");
  const nodesProposalRef = useRef("");
  /** Question whose scene state (selection/hover/layers) is current; reset on change. */
  const lastSceneQuestionRef = useRef(null);
  const activeProposalIdRef = useRef("");
  const showOverviewRef = useRef(false);
  /** Current question's full roster (before display filters). */
  const accountsRef = useRef([]);
  /** In-flight new-stances fetch for a galaxy (aborted on navigation). */
  const introFetchRef = useRef({ proposalId: "", controller: null, lockToken: null });
  const meRef = useRef(null);
  const [newStancesUi, setNewStancesUi] = useState({
    headingOpacity: 0,
    debug: false,
    debugMotion: false,
    bandActive: false,
    ariaLabels: [],
  });
  const introPanelRef = useRef(null);
  const introCountdownRef = useRef(null);
  const headerRef = useRef(null);
  const [headerHeightPx, setHeaderHeightPx] = useState(56);

  // Mobile header one-row fit (CSS contract: `.appHeader--mobileInline` and
  // `--ch-header-title-w`, both only at ≤720 px; desktop untouched). Intrinsic
  // widths are measured independently of the active class (utils/headerFit), with
  // hysteresis; re-measured on size, content, font and state changes, coalesced
  // to one measurement per frame. Applied via classList, so React re-renders
  // (className is the constant "appHeader") never reset or re-trigger it.
  useEffect(() => {
    const header = headerRef.current;
    if (!header) return undefined;
    let inline = false;
    let raf = 0;
    // Set at cleanup: an obsolete observer callback, font promise or queued frame
    // from this run must never touch the (possibly reused) header afterwards.
    let disposed = false;
    const clear = () => {
      inline = false;
      header.classList.remove("appHeader--mobileInline");
      header.style.removeProperty("--ch-header-title-w");
    };
    const measure = () => {
      raf = 0;
      if (disposed) return;
      if (!compactFooter || searchOpen) {
        clear();
        if (compactFooter) {
          // Keep the title width var current even while search has its own row.
          const w = measureHeaderTitleWidth(header);
          if (w > 0) header.style.setProperty("--ch-header-title-w", `${Math.ceil(w)}px`);
        }
        return;
      }
      const cs = getComputedStyle(header);
      const contentWidth = header.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      const brand = header.querySelector(".appHeader__brand");
      const search = header.querySelector(".appHeader__search");
      const controls = header.querySelector(".appHeader__controls");
      const leftWidth = (brand?.getBoundingClientRect().width || 0) + (search?.getBoundingClientRect().width || 0) + 6;
      const rightWidth = controls?.getBoundingClientRect().width || 0;
      const titleWidth = measureHeaderTitleWidth(header);
      if (titleWidth > 0) header.style.setProperty("--ch-header-title-w", `${Math.ceil(titleWidth)}px`);
      const next = nextInline(inline, { contentWidth, leftWidth, rightWidth, titleWidth });
      if (next !== inline) {
        inline = next;
        header.classList.toggle("appHeader--mobileInline", inline);
      }
    };
    const schedule = () => {
      if (disposed || raf) return;
      raf = requestAnimationFrame(measure);
    };
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    const observeParts = () => {
      if (!ro) return;
      ro.disconnect();
      ro.observe(header);
      for (const sel of [".appHeader__brand", ".appHeader__search", ".appHeader__controls", ".galaxyHeaderNav__titleRow", ".consensusOverviewHeader"]) {
        const el = header.querySelector(sel);
        if (el) ro.observe(el);
      }
    };
    observeParts();
    // Labels / lazily loaded title / signed-in controls change content without
    // necessarily changing an observed box: watch the header subtree too.
    const mo = typeof MutationObserver !== "undefined"
      ? new MutationObserver(() => {
          if (disposed) return;
          observeParts();
          schedule();
        })
      : null;
    mo?.observe(header, { subtree: true, childList: true, characterData: true });
    window.addEventListener("resize", schedule);
    document.fonts?.ready?.then(schedule).catch(() => undefined);
    schedule();
    return () => {
      disposed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      ro?.disconnect();
      mo?.disconnect();
      window.removeEventListener("resize", schedule);
      // The next run (if any) re-measures from scratch; leave no stale state.
      clear();
    };
  }, [compactFooter, searchOpen, activeProposalId, showOverview, me, hasLoadedOnce]);

  useEffect(() => {
    meRef.current = me;
  }, [me]);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.max(1, Math.round(el.getBoundingClientRect().height));
      setHeaderHeightPx((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [loading, err]);

  useEffect(() => {
    try {
      localStorage.removeItem(LABELS_STORAGE_KEY);
    } catch {
      // ignore storage failures
    }
  }, []);

  async function loadMe() {
    // Only the newest request settles: a slower, older reply (for example the
    // previous owner session) never overrides a newer identity decision, and
    // logout/deletion invalidate every request already in flight.
    meRequestGenRef.current += 1;
    const gen = meRequestGenRef.current;
    const isLatest = () => gen === meRequestGenRef.current;
    const settle = () => {
      if (!isLatest()) return;
      identityCheckPendingRef.current = false;
      setIdentityCheckPending(false);
    };
    try {
      const res = await fetch(`${API_BASE}/api/me`, { credentials: "include" });
      if (!isLatest()) return null;
      if (!res.ok) {
        meVerifiedRef.current = false;
        setMe({ authenticated: false });
        settle();
        return false;
      }
      const data = await res.json();
      if (!isLatest()) return null;
      meVerifiedRef.current = true;
      const authenticated = Boolean(data && data.x_user_id);
      setMe(authenticated ? { authenticated: true, ...data } : { authenticated: false });
      setEqualAvatarSizeEnabled(authenticated ? Boolean(data?.equal_avatar_size) : false);
      if (authenticated && data?.handle) {
        const stanceForActive =
          data?.proposal_stances?.[activeProposalId] ??
          (activeProposalId === DEFAULT_PROPOSAL_ID ? data?.stance : null);
        if (stanceForActive) {
          setLabels((prev) => ({
            ...prev,
            [String(data.handle).toLowerCase()]: normalizedStance(stanceForActive),
          }));
        }
      }
      settle();
      return authenticated;
    } catch {
      if (!isLatest()) return null;
      meVerifiedRef.current = false;
      setMe({ authenticated: false });
      settle();
      return false;
    }
  }

  // Persist a lightweight snapshot so the popup-blocked redirect fallback can
  // restore the graph after the callback WITHOUT refetching the dataset.
  // Popup-blocked fallback: bind a snapshot of the current view to a fresh
  // attempt id. Written for every restorable view, including empty galaxies.
  // Returns the attempt id to send with the login, or null (no return routing).
  function saveLoginReturnSnapshot() {
    const storage = safeSessionStorage();
    clearLoginReturnSnapshot(storage);
    const attemptId = newLoginAttemptId();
    if (!attemptId || typeof window === "undefined") return null;
    const snap = buildLoginReturnSnapshot({
      now: Date.now(),
      attemptId,
      pathname: window.location.pathname,
      // Never snapshot a private question's route or roster into session storage.
      catalog: proposalCatalog.filter((p) => !p.adminOnly),
      accounts: showOverview ? [] : accounts,
      selectedHandle: selectedHandle ?? null,
    });
    if (!snap) return null;
    return writeLoginReturnSnapshot(storage, snap) ? attemptId : null;
  }

  function stopAuthPopupWatch() {
    if (authPollRef.current) {
      clearInterval(authPollRef.current);
      authPollRef.current = 0;
    }
  }

  // Finish a popup login: refresh ONLY the session/user, never the graph.
  async function completeLogin() {
    if (!authInFlightRef.current) return;
    authInFlightRef.current = false;
    stopAuthPopupWatch();
    try {
      const popup = authPopupRef.current;
      if (popup && !popup.closed) popup.close();
    } catch {
      // ignore cross-origin close errors
    }
    authPopupRef.current = null;
    const authenticated = await loadMe();
    setAuthBusy(false);
    // Cancelled/closed popup or failed session: drop one-click vote intent.
    if (!authenticated) clearPendingNameTheForkVote();
  }

  function beginLogin() {
    if (authInFlightRef.current) return;
    let popup = null;
    try {
      popup = window.open("/auth/x/login?mode=popup", "consensushealth_oauth", buildPopupFeatures(window));
    } catch {
      popup = null;
    }
    if (!popup) {
      // Popup blocked: preserve state and fall back to a normal full-page redirect.
      const attemptId = saveLoginReturnSnapshot();
      window.location.assign(
        attemptId ? `/auth/x/login?attempt=${encodeURIComponent(attemptId)}` : "/auth/x/login"
      );
      return;
    }
    // Popup login never navigates; drop any pending fallback snapshot.
    clearLoginReturnSnapshot(safeSessionStorage());
    authInFlightRef.current = true;
    authPopupRef.current = popup;
    setAuthBusy(true);
    // Robust completion signal: the popup self-closes when auth finishes, at which
    // point we re-read the session. Works even if postMessage is missed.
    stopAuthPopupWatch();
    const startedAt = Date.now();
    authPollRef.current = window.setInterval(() => {
      let closed = false;
      try {
        closed = !authPopupRef.current || authPopupRef.current.closed;
      } catch {
        closed = false;
      }
      if (closed) {
        void completeLogin();
        return;
      }
      // Safety valve: stop watching after 5 minutes if nothing happened.
      if (Date.now() - startedAt > 5 * 60 * 1000) {
        stopAuthPopupWatch();
        authInFlightRef.current = false;
        authPopupRef.current = null;
        setAuthBusy(false);
        clearPendingNameTheForkVote();
      }
    }, 500);
  }

  async function logout() {
    // No /api/me reply already in flight (e.g. a return check) may settle now.
    invalidateMeRequests();
    // Identity is changing: no roster prefetched under this session may be used.
    rosterPrefetchRef.current.bumpSession();
    dropEarlyRoster("logout");
    // Admin-only drafts are dropped from the stored catalog too (the effective
    // catalog already hides them once `me` is cleared below; the refetch confirms).
    setProposalCatalog((prev) => {
      const pub = prev.filter((p) => !p.adminOnly);
      return pub.length === prev.length ? prev : pub;
    });
    setCatalogOwnerXUserId(null);
    try {
      await fetch(`${API_BASE}/auth/logout`, {
        method: "POST",
        credentials: "include",
      });
    } finally {
      clearPendingNameTheForkVote();
      setMe(null);
      setEqualAvatarSizeEnabled(false);
      // Settle to a known session state (normally signed out) instead of leaving
      // `me` unknown: with the shell kept, an unknown session would hold every
      // later question in "loading" because access is never ready again.
      void loadMe();
    }
  }

  async function setEqualAvatarSizePreference(nextValue) {
    setEqualAvatarSizeEnabled(Boolean(nextValue));
    if (!me?.authenticated) return;
    try {
      await fetch(`${API_BASE}/api/me/preferences`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ equal_avatar_size: Boolean(nextValue) }),
      });
    } catch {
      // ignore transient preference save failures; UI remains responsive
    }
  }

  useEffect(() => {
    statsDataRef.current = statsData;
  }, [statsData]);

  async function fetchStats({ forceLoading = false, cancelled } = {}) {
    const isCancelled = () => (typeof cancelled === "function" ? cancelled() : false);
    const mountToStartMs = statsFetchStartedAtRef.current
      ? Math.round(performance.now() - statsFetchStartedAtRef.current)
      : null;
    const requestStarted = performance.now();
    try {
      if (forceLoading || !statsDataRef.current) setStatsLoading(true);
      setStatsError("");
      const res = await fetch(
        `${API_BASE}/api/stats?proposal=${encodeURIComponent(activeProposalId)}`,
        { credentials: "include" }
      );
      if (!res.ok) throw new Error(`Failed to load stats (${res.status})`);
      const data = await res.json();
      if (isCancelled()) return;
      setStatsData(data);
      setStatsForProposalId(activeProposalId);
      if (!(typeof import.meta !== "undefined" && import.meta.env && import.meta.env.PROD)) {
        console.log("[stats] timing", {
          mount_to_request_start_ms: mountToStartMs,
          frontend_request_ms: Math.round(performance.now() - requestStarted),
          server_timing_ms: data?._timing?.total_ms ?? null,
          server_db_ms: data?._timing?.db_ms ?? null,
          server_cache_hit: Boolean(data?._timing?.cache_hit),
        });
      }
    } catch (e) {
      if (isCancelled()) return;
      setStatsError(String(e?.message || e));
    } finally {
      if (!isCancelled()) setStatsLoading(false);
    }
  }

  useEffect(() => {
    if (!showStatsModal) return;
    let dead = false;
    fetchStats({
      forceLoading: true,
      cancelled: () => dead,
    });
    return () => {
      dead = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showStatsModal, activeProposalId]);

  useEffect(() => {
    // Drop stale stats when switching galaxies so the modal never shows wrong BIP.
    setStatsData(null);
    setStatsForProposalId(null);
    // Close + remount the stance card so draft/errors cannot leak across galaxies.
    setStanceChoiceOpen(false);
    setStanceChoiceError("");
    setStanceChoiceStatus("");
    setStanceChoiceSession((n) => n + 1);
    stancePromptVisitRef.current = {
      proposalId: activeProposalId,
      prompted: false,
      dismissed: false,
    };
  }, [activeProposalId]);

  function openStatsModal() {
    statsFetchStartedAtRef.current = performance.now();
    setStatsError("");
    // Set loading before paint so Stance history never flashes fake zeros.
    if (!statsDataRef.current) setStatsLoading(true);
    setShowStatsModal(true);
  }

  useEffect(() => {
    // Overlap the first question's PUBLIC roster with /api/me + catalog. It is
    // only a candidate, validated with the server once access/identity resolve
    // (see the roster load effect); unmount aborts it.
    // The boot address must still be the current one (a route rewritten at boot,
    // e.g. an unknown path sent to the landing galaxy, never starts one).
    const target =
      typeof window === "undefined" || window.location.pathname !== BOOT_PATHNAME
        ? null
        : earlyRosterTarget({
            pathname: BOOT_PATHNAME,
            overview: readShowOverviewFromLocation(),
            infoPage: Boolean(parseInfoPagePath(BOOT_PATHNAME)),
            loginReturn: Boolean(bootLoginReturn.applied || bootLoginReturn.route),
            catalog: FALLBACK_PROPOSALS,
          });
    if (target) {
      earlyRosterRef.current = createEarlyRoster(target, rosterPrefetchRef.current.generations().write, {
        loader: async (proposalId, signal) => {
          const r = await loadRosterResult(proposalId, signal, { credentials: "omit" });
          return { value: r.accounts, etag: r.etag };
        },
      });
    }
    loadMe();
    return () => dropEarlyRoster("unmount");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Leaving the boot question (another galaxy, Overview, Back/Forward) before its
  // first load aborts the early roster at once; coming back later loads fresh.
  useEffect(() => {
    const early = earlyRosterRef.current;
    if (early && (showOverview || activeProposalId !== early.proposalId)) dropEarlyRoster("route");
  }, [activeProposalId, showOverview]);

  // Fast path for popup login completion: the popup notifies us via postMessage
  // and BroadcastChannel. Either one triggers a session-only refresh (no reload).
  useEffect(() => {
    const onMessage = (event) => {
      if (event.origin !== window.location.origin) return;
      if (!isAuthResultMessage(event.data)) return;
      if (isAuthSuccessMessage(event.data)) void completeLogin();
      else {
        // Auth failed in the popup: stop the spinner without touching the graph.
        clearPendingNameTheForkVote();
        stopAuthPopupWatch();
        authInFlightRef.current = false;
        authPopupRef.current = null;
        setAuthBusy(false);
      }
    };
    let channel = null;
    try {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.onmessage = (event) => {
        if (isAuthSuccessMessage(event.data)) void completeLogin();
      };
    } catch {
      channel = null;
    }
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      stopAuthPopupWatch();
      try {
        if (channel) channel.close();
      } catch {
        // ignore
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meForActiveProposal = useMemo(() => {
    if (!me?.authenticated) return me;
    const fromMap = me?.proposal_stances?.[activeProposalId];
    const stance = fromMap != null && fromMap !== "" ? fromMap : null;
    return { ...me, stance };
  }, [me, activeProposalId]);
  const meStance = meForActiveProposal?.stance ? normalizedStance(meForActiveProposal.stance) : "";
  const meHasStance = userHasChosenStance(meForActiveProposal);
  const meHandleLower = safeLower(me?.handle);
  const isPrivilegedEditor = useMemo(() => isPrivilegedManualEditor(me?.handle), [me?.handle]);
  const isStanceAnalystUser = useMemo(
    () => me?.authenticated === true && isStanceAnalyst(me?.handle),
    [me?.authenticated, me?.handle]
  );
  // Temporarily hide source filters on Coin freeze, without leaving a hidden
  // filter active or losing the analyst's selection on other galaxies.
  const showStanceSourceFilters =
    isStanceAnalystUser && (showOverview || activeProposalId !== "quantum-freeze");
  const seedOnlyMode = showStanceSourceFilters && seedOnlyPreference;
  const selfReportedMode = showStanceSourceFilters && selfReportedPreference;
  // Admin-only overlap filter: signed-in @zndtoshi viewing Coin freeze only.
  const canUseStanceOverlap = useMemo(
    () => canUseStanceOverlapFilter(me),
    [me]
  );
  const showStanceOverlapFilter =
    canUseStanceOverlap && !showOverview && activeProposalId === OVERLAP_TARGET_PROPOSAL_ID;
  const stanceOverlapMode = showStanceOverlapFilter && stanceOverlapPreference;
  /** Changes whenever the signed-in identity changes (drops the admin filter). */
  const stanceOverlapIdentity = `${me?.authenticated === true ? "1" : "0"}|${String(me?.x_user_id ?? "")}|${safeLower(me?.handle)}`;
  const adminGalaxiesEnabled = useMemo(
    () => proposalCatalogReady && proposalCatalog.filter((p) => p.enabled).length > 1,
    [proposalCatalog, proposalCatalogReady]
  );
  const proposalAccessReady = me !== null && proposalCatalogReady;
  const activeProposal = useMemo(
    () => getProposalById(activeProposalId, proposalCatalog),
    [activeProposalId, proposalCatalog]
  );
  // Long-lived canvas/hover closures read the active proposal's presentation through this ref.
  const activeProposalRef = useRef(activeProposal);
  activeProposalRef.current = activeProposal;
  activeProposalIdRef.current = activeProposalId;
  showOverviewRef.current = showOverview;
  accountsRef.current = accounts;

  // Trusted identity changed (sign-in, sign-out, another account): every
  // prefetched roster belongs to the previous session and is discarded.
  const sessionIdentityKey = me === null ? null : me?.authenticated ? `u:${me?.x_user_id || ""}` : "anon";
  useEffect(() => {
    rosterPrefetchRef.current.bumpSession();
    // The early roster survives only the first resolution (unknown → known).
    const early = earlyRosterRef.current;
    if (early) {
      early.noteIdentity(sessionIdentityKey);
      if (!early.isLive()) earlyRosterRef.current = null;
    }
  }, [sessionIdentityKey]);

  // Once-only cloud captions (cloudTitleIntro.ts). Hidden while the viewer is
  // unknown; signed-in accounts use their own server-side preference (plus this
  // tab's not-yet-saved completion), signed-out browsers use local storage.
  const cloudTitleIntroRef = useRef(null);
  if (!cloudTitleIntroRef.current) cloudTitleIntroRef.current = createCloudTitleIntro();
  const cloudTitleWakeRef = useRef(0);
  const cloudTitlesCompletedAccountsRef = useRef(new Set());
  /** In-flight account save (timers + request), aborted on identity change/unmount. */
  const cloudTitlesSaveRef = useRef(null);
  const meCloudTitlesSeen = me?.authenticated === true && Boolean(me?.cloud_titles_seen);
  useEffect(() => {
    const intro = cloudTitleIntroRef.current;
    const prevIdentity = intro.identity();
    if (me === null) {
      intro.configure(null, false);
    } else if (me?.authenticated) {
      const id = String(me?.x_user_id || "");
      const storage = safeLocalStorage();
      const pending = readAccountCloudTitlesPending(storage, id);
      if (meCloudTitlesSeen && pending) clearAccountCloudTitlesPending(storage, id);
      intro.configure(`u:${id}`, meCloudTitlesSeen || pending || cloudTitlesCompletedAccountsRef.current.has(id));
      // A completion this account saw earlier but the server never confirmed.
      if (pending && !meCloudTitlesSeen && cloudTitlesSaveRef.current?.identity !== `u:${id}`) {
        startCloudTitlesSave(`u:${id}`);
      }
    } else {
      intro.configure("anon", readAnonCloudTitlesSeen(safeLocalStorage()));
    }
    if (intro.identity() !== prevIdentity && cloudTitlesSaveRef.current?.identity !== intro.identity()) {
      cloudTitlesSaveRef.current?.controller.abort();
      cloudTitlesSaveRef.current = null;
    }
    invalidatePanLayer();
    scheduleDraw();
    // me is represented by sessionIdentityKey + meCloudTitlesSeen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionIdentityKey, meCloudTitlesSeen]);
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "hidden") cloudTitleIntroRef.current.interrupt();
      else scheduleDraw();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      cloudTitlesSaveRef.current?.controller.abort();
      cloudTitlesSaveRef.current = null;
      if (cloudTitleWakeRef.current) clearTimeout(cloudTitleWakeRef.current);
      cloudTitleWakeRef.current = 0;
    };
  }, []);

  // Navigation, Overview or a (re)load takes the captions off screen: restart
  // their full on-screen duration the next time they are drawn.
  useEffect(() => {
    cloudTitleIntroRef.current.interrupt();
  }, [activeProposalId, showOverview, loading]);

  function onCloudTitlesCompleted(identity) {
    if (identity === "anon") {
      writeAnonCloudTitlesSeen(safeLocalStorage());
      return;
    }
    if (!identity || !identity.startsWith("u:")) return;
    const xUserId = identity.slice(2);
    if (!xUserId) return;
    cloudTitlesCompletedAccountsRef.current.add(xUserId);
    writeAccountCloudTitlesPending(safeLocalStorage(), xUserId);
    startCloudTitlesSave(identity);
  }

  function startCloudTitlesSave(identity) {
    const xUserId = String(identity || "").startsWith("u:") ? identity.slice(2) : "";
    if (!xUserId) return;
    cloudTitlesSaveRef.current?.controller.abort();
    const controller = new AbortController();
    const entry = { identity, controller };
    cloudTitlesSaveRef.current = entry;
    void saveAccountCloudTitlesSeen({
      xUserId,
      signal: controller.signal,
      post: (body, signal) =>
        fetch(`${API_BASE}/api/me/preferences`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(body),
          signal,
        }).then((r) => ({ ok: r.ok, status: r.status })),
    })
      .then((saved) => {
        if (saved && !controller.signal.aborted) clearAccountCloudTitlesPending(safeLocalStorage(), xUserId);
      })
      .catch(() => {})
      .finally(() => {
        if (cloudTitlesSaveRef.current === entry) cloudTitlesSaveRef.current = null;
      });
  }

  /** Run the caption intro for this frame and keep it redrawing while it needs to. */
  function stepCloudTitles(eligible) {
    const intro = cloudTitleIntroRef.current;
    const wasDone = intro.phase() === "done";
    const f = intro.frame(performance.now(), eligible, prefersFilterReducedMotion());
    if (f.completed) onCloudTitlesCompleted(intro.identity());
    // Cached bitmaps taken while captions were painted must not show them again.
    if (!wasDone && intro.phase() === "done") invalidatePanLayer();
    if (cloudTitleWakeRef.current) {
      clearTimeout(cloudTitleWakeRef.current);
      cloudTitleWakeRef.current = 0;
    }
    if (f.wakeInMs === 0) scheduleDraw();
    else if (f.wakeInMs != null) {
      cloudTitleWakeRef.current = window.setTimeout(() => {
        cloudTitleWakeRef.current = 0;
        scheduleDraw();
      }, f.wakeInMs + 16);
    }
    return f.alpha;
  }
  // Unmount: abort and drop every prefetch this App owns (stored or consumed).
  useEffect(() => () => rosterPrefetchRef.current?.dispose(), []);

  /**
   * Navigation intent (dropdown hover/focus, travel start): optionally prefetch
   * that question's roster. Only enabled catalog questions (the server-scoped
   * catalog for this session), never the active one, never on Save-Data.
   */
  function requestRosterPrefetch(id) {
    const target = String(id || "").trim();
    // Intent to leave the boot question: its early roster can no longer be used.
    if (earlyRosterRef.current && target && target !== earlyRosterRef.current.proposalId) {
      dropEarlyRoster("navigation_intent");
    }
    if (!target || !proposalAccessReady) return;
    if (!showOverviewRef.current && target === activeProposalIdRef.current) return;
    if (!listEnabledProposals(proposalCatalog).some((p) => p.id === target)) return;
    if (typeof navigator !== "undefined" && navigator.connection?.saveData) return;
    rosterPrefetchRef.current.prefetch(target);
  }
  const meStanceToolbar = toolbarStanceMeta(meStance, activeProposal);
  const canChooseOwnStance =
    !showOverview &&
    me?.authenticated === true &&
    acceptsOwnAnswers(activeProposal);
  const canManageOwnExplanation =
    me?.authenticated === true &&
    (canChooseOwnStance || (isFinalProposal(activeProposal) && meHasStance));
  const activeProposalGithubUrl = useMemo(
    () => proposalGithubUrl(activeProposal?.id || activeProposalId),
    [activeProposal?.id, activeProposalId]
  );
  const activeProposalAbout = useMemo(() => buildProposalAbout(activeProposal), [activeProposal]);
  const [infoPagePath, setInfoPagePath] = useState(() =>
    typeof window !== "undefined" ? parseInfoPagePath(window.location.pathname) : null
  );
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState("");
  const deleteAccountInvokerRef = useRef(null);
  const [dataReloadToken, setDataReloadToken] = useState(0);
  const stanceSuspendedForInfoRef = useRef(false);
  const contactEmailRaw = String((import.meta.env && import.meta.env.VITE_CONTACT_EMAIL) || "").trim();
  const [contactEmail, setContactEmail] = useState(
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmailRaw) ? contactEmailRaw : ""
  );
  const [sessionTtlDays, setSessionTtlDays] = useState(30);
  const [backupRetentionDays, setBackupRetentionDays] = useState(7);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/public-config`, { credentials: "same-origin" });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (cancelled || !data || typeof data !== "object") return;
        const email = String(data.contact_email || "").trim();
        if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) setContactEmail(email);
        const ttl = Number(data.session_ttl_days);
        if (Number.isFinite(ttl) && ttl > 0) setSessionTtlDays(Math.floor(ttl));
        const backupDays = Number(data.backup_retention_days);
        if (Number.isFinite(backupDays) && backupDays > 0) {
          setBackupRetentionDays(Math.floor(backupDays));
        }
      } catch {
        /* keep build-time / defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const openInfoPage = useCallback((page) => {
    const next = parseInfoPagePath(`/${page}`) || page;
    if (!next) return;
    // An information page supersedes any travel in flight (resume = where we are).
    beginNavigationIntent();
    const onLandingAlias =
      typeof window !== "undefined" && (window.location.pathname.replace(/\/+$/, "") || "/") === "/";
    resumeAfterInfoRef.current = showOverview
      ? { kind: "overview" }
      : onLandingAlias
        ? { kind: "landing" }
        : { kind: "proposal", id: activeProposalId };
    // Capture invoker before React re-renders; restore after inert clears on close.
    if (typeof document !== "undefined") {
      infoPageReturnFocusRef.current = document.activeElement;
    }
    // Avoid two aria-modal dialogs: suspend stance choice while legal pages are open.
    setStanceChoiceOpen((wasOpen) => {
      if (wasOpen) stanceSuspendedForInfoRef.current = true;
      return false;
    });
    if (typeof window !== "undefined") {
      const target = `/${next}`;
      const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (current !== `${target}${window.location.search}${window.location.hash}`) {
        window.history.pushState({ infoPage: next }, "", target);
      }
    }
    setInfoPagePath(next);
    setProfileMenuOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- beginNavigationIntent only touches refs
  }, [activeProposalId, showOverview]);

  const closeInfoPage = useCallback(() => {
    beginNavigationIntent();
    if (typeof window !== "undefined") {
      const resume = resumeAfterInfoRef.current;
      if (resume?.kind === "overview") {
        writeOverviewToLocation(false);
        setShowOverview(true);
      } else if (resume?.kind === "landing") {
        const target = `/${window.location.search}${window.location.hash}`;
        const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (current !== target) window.history.pushState({ landing: true }, "", target);
        setShowOverview(false);
        setActiveProposalId(resolveLandingProposalId(proposalCatalog));
      } else {
        const id = resume?.id || activeProposalId;
        writeProposalIdToLocation(id, false, proposalCatalog);
        setShowOverview(false);
        setActiveProposalId(id);
      }
    }
    const restoreEl = infoPageReturnFocusRef.current;
    infoPageReturnFocusRef.current = null;
    setInfoPagePath(null);
    // Wait until Statistics is no longer inert before focusing the invoker.
    scheduleFocusRestore(restoreEl);
    if (stanceSuspendedForInfoRef.current) {
      stanceSuspendedForInfoRef.current = false;
      setStanceChoiceOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- beginNavigationIntent only touches refs
  }, [activeProposalId, proposalCatalog]);

  const confirmDeleteAccount = useCallback(
    async ({ confirmHandle }) => {
      setDeleteAccountBusy(true);
      setDeleteAccountError("");
      const handleNorm = normalizeHandle(confirmHandle);
      const deletedXId = String(me?.x_user_id || "").trim();
      try {
        const res = await fetch(`${API_BASE}/api/me/delete`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ confirm_handle: confirmHandle }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setDeleteAccountError(
            String(data?.message || data?.error || `Delete failed (${res.status})`)
          );
          return;
        }
        if (deletedXId) clearAccountCloudTitlesPending(safeLocalStorage(), deletedXId);
        invalidateMeRequests();
        setMe({ authenticated: false });
        noteLocalRosterWrite();
        setAccounts((prev) =>
          (Array.isArray(prev) ? prev : []).filter((row) => {
            const h = normalizeHandle(row?.handle);
            const id = String(row?.x_user_id ?? "").trim();
            if (handleNorm && h === handleNorm) return false;
            if (deletedXId && id === deletedXId) return false;
            return true;
          })
        );
        setLabels((prev) => {
          if (!handleNorm || !prev || typeof prev !== "object") return {};
          if (!(handleNorm in prev)) return prev;
          const next = { ...prev };
          delete next[handleNorm];
          return next;
        });
        setSelectedHandle(null);
        setHistoryPanel(null);
        setStatsData(null);
        setStatsForProposalId(null);
        setStatsError("");
        setShowStatsModal(false);
        setDeleteAccountOpen(false);
        setProfileMenuOpen(false);
        setHaloAvatarOpen(false);
        try {
          forceClearHoverUi();
        } catch {
          /* hover helpers may not be ready on first paint */
        }
        noteLocalRosterWrite();
        setDataReloadToken((n) => n + 1);
      } catch (e) {
        console.error("[ConsensusHealth] account deletion failed", {
          message: String(e?.message || e || "delete_failed").slice(0, 200),
        });
        setDeleteAccountError("Could not delete your account. Please try again.");
      } finally {
        setDeleteAccountBusy(false);
      }
    },
    // forceClearHoverUi is declared later in this component; capture by binding.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- hover clear is best-effort
    [me?.x_user_id]
  );
  const meExplanation = me?.authenticated
    ? me?.proposal_explanations?.[activeProposalId] || null
    : null;

  // Auto-prompt once per visit to an ongoing galaxy with no persisted stance.
  // Declared after the close-on-proposal-change effect so open wins in the same commit.
  useEffect(() => {
    if (showOverview) return;
    if (loading) return;
    if (galaxyTravel) return;
    if (!proposalAccessReady) return;
    if (!canChooseOwnStance) return;
    if (!shouldAutoOpenStanceChoice(meForActiveProposal)) return;
    const visit = stancePromptVisitRef.current;
    if (visit.proposalId !== activeProposalId) {
      stancePromptVisitRef.current = {
        proposalId: activeProposalId,
        prompted: false,
        dismissed: false,
      };
    }
    if (stancePromptVisitRef.current.prompted || stancePromptVisitRef.current.dismissed) return;
    stancePromptVisitRef.current.prompted = true;
    setStanceChoiceError("");
    setStanceChoiceStatus("");
    setStanceChoiceSession((n) => n + 1);
    setStanceChoiceOpen(true);
  }, [
    showOverview,
    loading,
    galaxyTravel,
    proposalAccessReady,
    canChooseOwnStance,
    meForActiveProposal,
    activeProposalId,
  ]);

  const statsActionLabel = statisticsActionLabel(activeProposal);
  const statsModalCopy = statisticsModalCopy(activeProposal);
  const manualEditTargetIsSelf =
    Boolean(manualEditTarget) &&
    ((String(manualEditTarget?.x_user_id ?? "").trim() &&
      String(manualEditTarget?.x_user_id ?? "").trim() === String(me?.x_user_id ?? "").trim()) ||
      normalizeHandle(manualEditTarget?.handle) === normalizeHandle(me?.handle));
  // The CURRENT question's full roster (before display filters such as Plebs or
  // "With explanations"), never a cross-question directory.
  const manualUserPickerResults = useMemo(
    () => searchGalaxyRoster(accounts, manualUserQuery, { excludeHandle: me?.handle, limit: 50 }),
    [accounts, manualUserQuery, me?.handle]
  );

  // The catalog is session-dependent (admin-only drafts): fetched at mount and
  // again whenever the signed-in identity changes (popup login, logout, account
  // switch). The boot fetch and /api/me carry the same cookie, so the first
  // identity seen needs no second fetch.
  const meIdentityKey = me == null ? null : me.authenticated ? `u:${String(me.x_user_id ?? "")}` : "anon";
  const catalogIdentityRef = useRef(undefined);
  const [catalogEpoch, setCatalogEpoch] = useState(0);
  useEffect(() => {
    if (meIdentityKey == null) return;
    if (catalogIdentityRef.current === undefined) {
      catalogIdentityRef.current = meIdentityKey;
      return;
    }
    if (catalogIdentityRef.current === meIdentityKey) return;
    catalogIdentityRef.current = meIdentityKey;
    setCatalogEpoch((n) => n + 1);
  }, [meIdentityKey]);

  useEffect(() => {
    let cancelled = false;
    const initial = catalogEpoch === 0;
    // A refresh keeps the current (already public-safe) catalog usable meanwhile.
    if (initial) setProposalCatalogReady(false);
    (async () => {
      try {
        const { items, sessionXUserId } = await fetchAccessibleProposals({ apiBase: API_BASE });
        if (cancelled) return;
        catalogVerifiedRef.current = items.length > 0;
        const next = items.length ? items : FALLBACK_PROPOSALS;
        // Unchanged content keeps the same state, so a login that changes nothing
        // in the catalog never reloads the galaxy.
        setProposalCatalog((prev) => (proposalCatalogSignature(prev) === proposalCatalogSignature(next) ? prev : next));
        setCatalogOwnerXUserId(sessionXUserId);
        setProposalCatalogReady(true);
      } catch {
        if (!cancelled) {
          catalogVerifiedRef.current = false;
          // Every enabled proposal in the fallback catalog is public. Authentication
          // is required only when a user saves a stance on an ongoing proposal.
          // A failed refresh never keeps an admin-only entry it can no longer confirm.
          setProposalCatalog((prev) => {
            if (initial) return FALLBACK_PROPOSALS;
            const pub = prev.filter((p) => !p.adminOnly);
            return pub.length === prev.length ? prev : pub;
          });
          setCatalogOwnerXUserId(null);
          setProposalCatalogReady(true);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogEpoch]);

  // A direct link to a question this session may open but the built-in catalog
  // does not list (an admin-only draft) resolves only once the EFFECTIVE catalog
  // (server answer + verified owner) contains it: the address still names it and
  // the current galaxy is merely the landing stand-in for that unresolved address.
  useEffect(() => {
    if (typeof window === "undefined" || showOverviewRef.current) return;
    const fromPath = recognizeProposalPath(window.location.pathname, proposalCatalog);
    const current = activeProposalIdRef.current;
    if (!fromPath || fromPath === current) return;
    if (!proposalCatalog.some((p) => p.id === fromPath && p.adminOnly)) return;
    if (proposalPath(current, proposalCatalog) === window.location.pathname.replace(/\/+$/, "")) return;
    setSelectedHandle(null);
    setActiveProposalId(fromPath);
  }, [proposalCatalog]);

  // Leaving a private question the session can no longer open (logout, account
  // deletion or switch, failed /api/me, a refresh without it): go to the landing
  // galaxy at once. Its roster is hidden immediately (it no longer belongs to the
  // active question) and any in-flight reply for it is discarded by the loaders.
  useEffect(() => {
    if (showOverview) return;
    if (!privateProposalIdsRef.current.has(activeProposalId)) return;
    // (A pending return check only hides; this effect acts on a decided identity.)
    if (proposalCatalog.some((p) => p.id === activeProposalId)) return;
    const landing = resolveLandingProposalId(proposalCatalog);
    beginNavigationIntent();
    setSelectedHandle(null);
    setStanceChoiceOpen(false);
    setShowStatsModal(false);
    setActiveProposalId(landing);
    writeProposalIdToLocation(landing, true, proposalCatalog);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- beginNavigationIntent only touches refs
  }, [proposalCatalog, activeProposalId, showOverview]);

  // Revalidate the signed-in identity when the page returns (tab switch, bfcache
  // restore, window focus): another tab may have logged out, deleted the account
  // or switched accounts. A changed identity re-derives the effective catalog
  // immediately and refetches it.
  const loadMeRef = useRef(null);
  loadMeRef.current = loadMe;
  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return undefined;
    let last = 0;
    const revalidate = () => {
      if (document.visibilityState === "hidden") return;
      if (meRef.current?.authenticated !== true) return;
      const now = Date.now();
      if (now - last < 1000) return;
      last = now;
      // A session holding private questions hides them synchronously (before
      // the next paint) until the newest check confirms the same owner.
      if (privateProposalIdsRef.current.size > 0) {
        identityCheckPendingRef.current = true;
        flushSync(() => setIdentityCheckPending(true));
      }
      void loadMeRef.current?.();
    };
    const onShow = (e) => {
      if (e.persisted) revalidate();
    };
    document.addEventListener("visibilitychange", revalidate);
    window.addEventListener("focus", revalidate);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", revalidate);
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const theme = activeProposal?.visualTheme;
    if (!showOverview && adminGalaxiesEnabled && theme) {
      document.documentElement.style.setProperty("--galaxy-nebula-from", theme.nebulaFrom);
      document.documentElement.style.setProperty("--galaxy-nebula-to", theme.nebulaTo);
      document.documentElement.style.setProperty("--galaxy-accent", theme.accent);
      document.title = `Consensus Health · ${activeProposal.shortName}`;
    } else {
      document.documentElement.style.removeProperty("--galaxy-nebula-from");
      document.documentElement.style.removeProperty("--galaxy-nebula-to");
      document.documentElement.style.removeProperty("--galaxy-accent");
      document.title = showOverview ? "Consensus Health · Overview" : "Consensus Health";
    }
  }, [adminGalaxiesEnabled, activeProposal, showOverview]);

  useEffect(() => {
    historyCacheRef.current?.clear?.();
  }, [activeProposalId]);

  // Delayed avatar stance-history panel: stance analysts (zndtoshi, tonevays).
  const canViewAvatarStanceHistory = isStanceAnalystUser;
  const canViewAvatarStanceHistoryRef = useRef(false);
  canViewAvatarStanceHistoryRef.current = canViewAvatarStanceHistory;

  useEffect(() => {
    if (!API_BASE) {
      stancePlaybackItemsRef.current = [];
      setStancePlaybackSequenceCount(0);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/api/stance-playback-sequence`, { credentials: "include" });
        if (cancelled) return;
        if (!res.ok) {
          stancePlaybackItemsRef.current = [];
          setStancePlaybackSequenceCount(0);
          return;
        }
        const data = await res.json();
        const items = Array.isArray(data.items) ? data.items : [];
        stancePlaybackItemsRef.current = items;
        setStancePlaybackSequenceCount(items.length);
      } catch {
        if (!cancelled) {
          stancePlaybackItemsRef.current = [];
          setStancePlaybackSequenceCount(0);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      const pb = historyPlaybackRef.current;
      if (pb.rafId) cancelAnimationFrame(pb.rafId);
      pb.rafId = 0;
      pb.active = false;
    },
    []
  );

  const followerFilteredAccounts = useMemo(() => {
    if (plebsMode) {
      return accounts.filter((a) => {
        const info = getFollowersFromUser(a);
        return info.source !== "none" && info.followers < 3000;
      });
    }
    if (influencersMode) {
      return accounts.filter((a) => {
        const info = getFollowersFromUser(a);
        return info.source !== "none" && info.followers >= 3000;
      });
    }
    return accounts;
  }, [accounts, plebsMode, influencersMode]);

  const provenanceFilteredAccounts = useMemo(() => {
    if (!isStanceAnalystUser) return followerFilteredAccounts;
    if (seedOnlyMode) return filterSeedOnlyAccounts(followerFilteredAccounts);
    if (selfReportedMode) return filterSelfReportedAccounts(followerFilteredAccounts);
    return followerFilteredAccounts;
  }, [followerFilteredAccounts, isStanceAnalystUser, seedOnlyMode, selfReportedMode]);

  const joinDateFilterActive =
    joinDateFilterEnabled && joinDateCommittedMin != null && joinDateCommittedMax != null;

  // Roster after every intentional filter EXCEPT "With explanations". Stance totals
  // and filter-emptiness messages use this full set of responses.
  const filterBaseAccounts = useMemo(() => {
    if (!joinDateFilterActive) return provenanceFilteredAccounts;
    return filterAccountsByJoinDate(
      provenanceFilteredAccounts,
      true,
      joinDateCommittedMin,
      joinDateCommittedMax
    );
  }, [
    provenanceFilteredAccounts,
    joinDateFilterActive,
    joinDateCommittedMin,
    joinDateCommittedMax,
  ]);

  const explanationEligibleKeys = useMemo(() => {
    const keys = new Set();
    for (const a of filterBaseAccounts) {
      if (explanationForDisplay(a?.stance_explanation, getAccountStanceValue(a, labels), activeProposalId)) {
        keys.add(normalizeHandle(a?.handle));
      }
    }
    return keys;
  }, [filterBaseAccounts, labels, activeProposalId]);

  // Roster after every display filter except the admin overlap.
  const explanationFilteredAccounts = useMemo(() => {
    if (!explanationsOnly) return filterBaseAccounts;
    return filterBaseAccounts.filter((a) => explanationEligibleKeys.has(normalizeHandle(a?.handle)));
  }, [filterBaseAccounts, explanationsOnly, explanationEligibleKeys]);

  // Admin overlap (display filter only; totals keep using filterBaseAccounts).
  // Until the current BIP110 roster has loaded — or when it failed, or the
  // roster on screen is not Coin freeze's yet — nothing is shown as the overlap
  // result: no unfiltered or stale roster stands in for it.
  const stanceOverlapReady =
    stanceOverlapMode && stanceOverlapData.status === "ok" && accountsProposalId === OVERLAP_TARGET_PROPOSAL_ID;
  const visibleAccounts = useMemo(() => {
    if (!stanceOverlapMode) return explanationFilteredAccounts;
    if (!stanceOverlapReady || !stanceOverlapData.index) return EMPTY_ACCOUNTS;
    return filterNeverFreezeBip110Approve(explanationFilteredAccounts, stanceOverlapData.index, (a) =>
      getAccountStanceValue(a, labels)
    );
  }, [explanationFilteredAccounts, stanceOverlapMode, stanceOverlapReady, stanceOverlapData.index, labels]);

  const joinDateFilterStats = useMemo(() => {
    // Preview count follows draft slider years while dragging; graph uses committed.
    if (!joinDateFilterEnabled || joinDateMinYear == null || joinDateMaxYear == null) {
      return { unknownHiddenCount: 0, showingCount: filterBaseAccounts.length, totalCount: accounts.length };
    }
    const summary = summarizeJoinDateYears(provenanceFilteredAccounts);
    const preview = filterAccountsByJoinDate(
      provenanceFilteredAccounts,
      true,
      joinDateMinYear,
      joinDateMaxYear
    );
    return {
      unknownHiddenCount: summary.unknownCount,
      showingCount: preview.length,
      totalCount: provenanceFilteredAccounts.length,
    };
  }, [
    joinDateFilterEnabled,
    joinDateMinYear,
    joinDateMaxYear,
    provenanceFilteredAccounts,
    filterBaseAccounts.length,
    accounts.length,
  ]);

  const visibleMembershipKey = useMemo(() => {
    const keys = [];
    for (const a of visibleAccounts) {
      const k = accountStableKey(a);
      if (k) keys.push(k);
    }
    return membershipSignatureFromKeys(keys);
  }, [visibleAccounts]);

  // Membership-filter identity (Options filters). A change of this signature means
  // the visitor asked for a different group, so stale pan/zoom must not carry over.
  const membershipFilterSignature = `${plebsMode ? 1 : 0}|${influencersMode ? 1 : 0}|${seedOnlyMode ? 1 : 0}|${
    selfReportedMode ? 1 : 0
  }|${joinDateFilterActive ? `${joinDateCommittedMin}-${joinDateCommittedMax}` : "off"}|${explanationsOnly ? 1 : 0}|${
    // Admin overlap: pending (empty) and ready are distinct groups, so the camera
    // also resets when the overlap roster first appears after loading/Retry.
    stanceOverlapMode ? (stanceOverlapReady ? 2 : 1) : 0
  }`;
  const membershipFilterSignatureRef = useRef(membershipFilterSignature);
  membershipFilterSignatureRef.current = membershipFilterSignature;
  const appliedFilterSignatureRef = useRef(null);

  // A filtered subset is active; dataset-wide change stats don't match it.
  const followerFilterActive =
    plebsMode || influencersMode || joinDateFilterActive || seedOnlyMode || selfReportedMode;

  const accountByHandle = useMemo(() => {
    const m = new Map();
    for (const a of visibleAccounts) {
      const h = normalizeHandle(a?.handle);
      if (!h) continue;
      m.set(h, a);
    }
    return m;
  }, [visibleAccounts]);
  const accountByHandleRef = useRef(new Map());
  accountByHandleRef.current = accountByHandle;
  const pillActiveStyle = (stance) => {
    if (stance === "against") {
      return {
        borderColor: "rgba(220,38,38,0.9)",
        opacity: 1,
        background: "rgba(220,38,38,0.18)",
        boxShadow: "0 0 0 1px rgba(220,38,38,0.34), 0 0 16px rgba(220,38,38,0.52), 0 0 26px rgba(220,38,38,0.34)",
      };
    }
    if (stance === "neutral") {
      return {
        borderColor: "rgba(156,163,175,0.9)",
        opacity: 1,
        background: "rgba(156,163,175,0.18)",
        boxShadow: "0 0 0 1px rgba(156,163,175,0.32), 0 0 16px rgba(156,163,175,0.44), 0 0 24px rgba(156,163,175,0.28)",
      };
    }
    return {
      borderColor: "rgba(34,197,94,0.9)",
      opacity: 1,
      background: "rgba(34,197,94,0.18)",
      boxShadow: "0 0 0 1px rgba(34,197,94,0.34), 0 0 16px rgba(34,197,94,0.52), 0 0 26px rgba(34,197,94,0.34)",
    };
  };
  const donateAvatarSrc = useMemo(() => {
    const baseNoSlash = getBase().replace(/\/$/, "");
    const account = accounts.find((a) => safeLower(a.handle) === "zndtoshi");
    if (account?.avatar_path) return canonicalAvatarSrc(`${baseNoSlash}${account.avatar_path}?v=${AVATAR_REV}`);
    if (account?.avatar_url) {
      return canonicalAvatarSrc(maybeProxyAvatarUrl(normalizeTwitterAvatarUrl(account.avatar_url)));
    }
    return canonicalAvatarSrc(`${baseNoSlash}/avatars/zndtoshi.jpg?v=${AVATAR_REV}`);
  }, [accounts]);
  const meChipAvatarSrc = useMemo(() => {
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missing = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const raw = String(me?.avatar_url ?? "").trim();
    if (!raw) return missing;
    return canonicalAvatarSrc(maybeProxyAvatarUrl(normalizeTwitterAvatarUrl(raw))) || missing;
  }, [me?.avatar_url]);
  const meHaloAvatarSrc = useMemo(() => {
    if (!me?.authenticated) return "";
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missing = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const key = normalizeHandle(me.handle);
    const account = (key && accountByHandle.get(key)) || me;
    return resolveAvatarUrlForAccount(account, baseNoSlash, missing);
  }, [me, accountByHandle]);
  const canDownloadHaloAvatar = useMemo(() => isHaloAvatarAdmin(me), [me]);
  const selectedHeaderAvatarSrc = useMemo(() => {
    if (!selectedHandle) return "";
    const key = normalizeHandle(selectedHandle);
    const account = accountByHandle.get(key) || null;
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    return resolveAvatarUrlForAccount(account || { handle: key }, baseNoSlash, missingSrc);
  }, [selectedHandle, accountByHandle]);
  const selectedHeaderStance = useMemo(() => {
    if (!selectedHandle) return "";
    const key = normalizeHandle(selectedHandle);
    const account = accountByHandle.get(key) || null;
    return getAccountStanceValue(account || { handle: key }, labels);
  }, [selectedHandle, accountByHandle, labels]);
  const selectedHeaderExplanation = useMemo(() => {
    if (!selectedHandle) return null;
    const key = normalizeHandle(selectedHandle);
    const account = accountByHandle.get(key) || null;
    const stance = getAccountStanceValue(account || { handle: key }, labels);
    return explanationForDisplay(account?.stance_explanation, stance, activeProposalId);
  }, [selectedHandle, accountByHandle, labels, activeProposalId]);

  // Keyboard order follows the cloud's columns (against | neutral | approve), then size.
  const avatarKeyboardOptions = useMemo(() => {
    const column = { against: 0, neutral: 1, approve: 2 };
    const rows = [];
    for (const a of visibleAccounts) {
      const key = normalizeHandle(a?.handle);
      if (!key) continue;
      const stance = getAccountStanceValue(a, labels);
      const stanceText = stanceLabel(activeProposal, stance) || stance || "unlabeled";
      const parts = [`@${key}`, stanceText];
      if (explanationEligibleKeys.has(key)) parts.push(HAS_EXPLANATION_LABEL);
      rows.push({
        key,
        label: parts.join(", "),
        col: column[stance] ?? 1,
        followers: getFollowersFromUser(a).followers,
      });
    }
    rows.sort((p, q) => p.col - q.col || q.followers - p.followers || (p.key < q.key ? -1 : p.key > q.key ? 1 : 0));
    return rows;
  }, [visibleAccounts, labels, activeProposal, explanationEligibleKeys]);
  const onAvatarKeyboardActiveChange = useCallback((key) => {
    kbFocusHandleRef.current = key || null;
    drawRef.current?.();
  }, []);
  const donationAddress = String(me?.donation_btc_address || "bc1qxum7h6z90ynk889j0vr9j7pasqxj9f7qgeqxq7").trim();
  const statisticsData = useMemo(() => {
    const num = (v) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    const flowNorm = (s) => {
      const v = String(s ?? "").toLowerCase();
      if (v === "against" || v === "neutral" || v === "approve") return v;
      if (v === "support") return "approve";
      return null;
    };

    const canonicalById = new Map();
    const canonicalByHandle = new Map();

    for (const a of filterBaseAccounts) {
      const handle =
        normalizeHandle(a?.handle) ||
        normalizeHandle(a?.username) ||
        normalizeHandle(a?.screen_name);
      const xId = String(a?.x_user_id ?? a?.xUserId ?? "").trim();
      const stance = getAccountStanceValue(a, labels);
      const followersInfo = getFollowersFromUser(a);
      const candidate = {
        raw: a,
        handle,
        xId: xId || null,
        stance,
        followers: followersInfo.followers,
        followersSource: followersInfo.source,
      };

      let existing = null;
      if (candidate.xId && canonicalById.has(candidate.xId)) existing = canonicalById.get(candidate.xId);
      else if (candidate.handle && canonicalByHandle.has(candidate.handle)) existing = canonicalByHandle.get(candidate.handle);

      if (existing) {
        const sourceRank = (src) => (src === "profile" || src === "twitterProfile" ? 3 : src === "followers_count" ? 2 : 0);
        const shouldReplaceFollowers =
          sourceRank(candidate.followersSource) > sourceRank(existing.followersSource) ||
          (sourceRank(candidate.followersSource) === sourceRank(existing.followersSource) && candidate.followers > existing.followers);

        if (shouldReplaceFollowers) {
          existing.followers = candidate.followers;
          existing.followersSource = candidate.followersSource;
          existing.raw = candidate.raw;
        }
        if (candidate.stance) existing.stance = candidate.stance;
        if (!existing.handle && candidate.handle) existing.handle = candidate.handle;
        if (!existing.xId && candidate.xId) existing.xId = candidate.xId;
      } else {
        existing = candidate;
      }

      if (existing.xId) canonicalById.set(existing.xId, existing);
      if (existing.handle) canonicalByHandle.set(existing.handle, existing);
    }

    const uniqueUsers = new Set([...canonicalById.values(), ...canonicalByHandle.values()]);
    const rows = [...uniqueUsers];

    const counts = { against: 0, neutral: 0, approve: 0 };
    const followersTotal = { against: 0, neutral: 0, approve: 0 };
    const topAccountByFollowers = { against: null, neutral: null, approve: null };
    for (const u of rows) {
      const stance = u.stance;
      if (!(stance === "against" || stance === "neutral" || stance === "approve")) continue;
      counts[stance] += 1;
      followersTotal[stance] += u.followers;
      const prevTop = topAccountByFollowers[stance];
      if (!prevTop || u.followers > prevTop.followers) {
        topAccountByFollowers[stance] = {
          handle: u.handle || "(unknown)",
          followers: u.followers,
        };
      }
    }
    const totalUsersWithStance = counts.against + counts.neutral + counts.approve;
    const denom = totalUsersWithStance || 1;
    const percentages = {
      against: Math.round((counts.against / denom) * 1000) / 10,
      neutral: Math.round((counts.neutral / denom) * 1000) / 10,
      approve: Math.round((counts.approve / denom) * 1000) / 10,
    };
    const avgFollowersByStance = {
      against: counts.against ? Math.round(followersTotal.against / counts.against) : 0,
      neutral: counts.neutral ? Math.round(followersTotal.neutral / counts.neutral) : 0,
      approve: counts.approve ? Math.round(followersTotal.approve / counts.approve) : 0,
    };

    const adam = rows.find((u) => normalizeHandle(u.handle) === "adam3us");
    const isProd =
      typeof import.meta !== "undefined" && import.meta.env && import.meta.env.PROD;
    if (!isProd && adam) {
      console.log("[stats] adam3us", { stance: adam.stance, followers: adam.followers, raw: adam.raw });
    }

    return {
      totalUsersWithStance,
      counts,
      percentages,
      totalFollowersByStance: followersTotal,
      avgFollowersByStance,
      topAccountByFollowers,
      usersChangedStanceAtLeastOnce: followerFilterActive ? 0 : num(statsData?.changed_ever),
      totalStanceChangesLast7Days: followerFilterActive ? 0 : num(statsData?.changes_last_7d),
      totalStanceChanges: followerFilterActive ? 0 : num(statsData?.total_changes),
      transitionCounts: !followerFilterActive && Array.isArray(statsData?.transition_counts)
        ? statsData.transition_counts
            .map((f) => ({
              from: flowNorm(f.from),
              to: flowNorm(f.to),
              count: num(f.count),
            }))
            .filter((f) => (f.from === null || f.from) && (f.to === "against" || f.to === "neutral" || f.to === "approve"))
        : [],
      recentChanges: !followerFilterActive && Array.isArray(statsData?.recent_changes)
        ? statsData.recent_changes
            .map((r) => ({
              id: Number(r.id) || 0,
              handle: String(r.handle ?? "").trim().replace(/^@+/, "") || "(unknown)",
              display_name: r.display_name != null && String(r.display_name).trim() ? String(r.display_name) : null,
              followers_count:
                r.followers_count == null || r.followers_count === ""
                  ? null
                  : Number.isFinite(Number(r.followers_count))
                    ? Math.trunc(Number(r.followers_count))
                    : null,
              from: flowNorm(r.from ?? r.previous_stance),
              to: flowNorm(r.to ?? r.new_stance) || "neutral",
              changed_at: String(r.changed_at || ""),
              changed_by: String(r.changed_by || "").trim() || null,
            }))
            .filter((r) => r.to === "against" || r.to === "neutral" || r.to === "approve")
        : [],
      recentChangesNextCursor: !followerFilterActive && statsData?.recent_changes_next_cursor
        ? String(statsData.recent_changes_next_cursor)
        : null,
      recentChangesHasMore: !followerFilterActive && Boolean(statsData?.recent_changes_has_more),
      historyStatus: followerFilterActive
        ? "loaded"
        : statsData
          ? "loaded"
          : statsError
            ? "error"
            : "loading",
      historyError: statsError ? String(statsError) : null,
      topFlowsLast7Days: !followerFilterActive && Array.isArray(statsData?.flows_last_7d)
        ? statsData.flows_last_7d
            .map((f) => ({
              from: flowNorm(f.from),
              to: flowNorm(f.to),
              count: num(f.count),
            }))
            .filter((f) => (f.from === null || f.from) && (f.to === "against" || f.to === "neutral" || f.to === "approve"))
        : [],
      generatedAtISO: String(statsData?.generated_at || new Date().toISOString()),
    };
  }, [statsData, filterBaseAccounts, labels, followerFilterActive, statsError]);

  async function refreshStatsNow() {
    await fetchStats({ forceLoading: false });
  }

  function openManualUserPicker() {
    if (!isPrivilegedEditor || showOverview) return;
    setAdminOptionsOpen(false);
    setProfileMenuOpen(false);
    setManualPickerMode("existing");
    setManualUserQuery("");
    setManualAddInput("");
    setManualAddError("");
    setManualUserPickerFor(activeProposalId);
  }

  function closeManualUserPicker() {
    setManualUserPickerFor(null);
    setManualAddError("");
  }

  function beginManualRequest() {
    const r = manualReqRef.current;
    r.controller?.abort();
    r.token += 1;
    r.controller = new AbortController();
    return { token: r.token, signal: r.controller.signal };
  }
  function isManualRequestCurrent(token) {
    return manualReqRef.current.token === token;
  }
  function cancelManualRequests() {
    const r = manualReqRef.current;
    r.controller?.abort();
    r.controller = null;
    r.token += 1;
  }
  function resetManualAddState() {
    setManualAddTweetUrl("");
    setManualAddRestore(false);
    setManualAddPostCheck(null);
    setManualAddResult(null);
    setManualRemoveConfirm(false);
  }
  /** Close the editor dialog; any in-flight response becomes stale (never applied). */
  function closeManualEditor() {
    cancelManualRequests();
    resetManualAddState();
    setManualEditTarget(null);
  }

  // A question switch, overview, sign-out or privilege change discards any open
  // picker/editor state, so it can neither reappear later nor write to another galaxy.
  const manualEditScope = `${activeProposalId}|${showOverview ? 1 : 0}|${isPrivilegedEditor ? 1 : 0}|${normalizeHandle(me?.handle)}`;
  const [manualEditScopeSeen, setManualEditScopeSeen] = useState(manualEditScope);
  if (manualEditScopeSeen !== manualEditScope) {
    setManualEditScopeSeen(manualEditScope);
    setManualUserPickerFor(null);
    setManualAddError("");
    if (!manualEditBusy) setManualEditTarget(null);
  }

  // Question switch, overview, sign-out or privilege change: in-flight admin
  // responses are discarded (a late add/remove can't change the new galaxy).
  useEffect(() => {
    cancelManualRequests();
    setManualAddBusy(false);
    resetManualAddState();
    setManualEditTarget(null);
  }, [manualEditScope]);
  useEffect(() => () => cancelManualRequests(), []);

  const manualUserPickerOpen =
    isPrivilegedEditor && !showOverview && manualUserPickerFor != null && manualUserPickerFor === activeProposalId;
  const manualEditOpen =
    isPrivilegedEditor &&
    !showOverview &&
    Boolean(manualEditTarget) &&
    (!manualEditTarget.proposalId || manualEditTarget.proposalId === activeProposalId);

  /** Existing user in THIS galaxy: their current stance for this question. */
  function selectManualUser(row, { explicitChoice = false } = {}) {
    const handle = normalizeHandle(row?.handle);
    if (!handle) return;
    const currentStance = getAccountStanceValue(row, labels);
    const baseNoSlash = getBase().replace(/\/$/, "");
    setManualEditTarget({
      ...row,
      handle,
      x_user_id: String(row?.x_user_id ?? "").trim() || null,
      currentStance,
      avatarSrc: resolveAvatarUrlForAccount(row, baseNoSlash, missingAvatarSrcUrl()),
      allowAbsentFromGalaxy: true,
      proposalId: activeProposalId,
    });
    setManualEditChoice(explicitChoice ? null : currentStance);
    setManualEditError("");
    closeManualUserPicker();
  }

  /**
   * Add by @handle: look the account up on X (server-side, read-only) and open
   * the preview/confirm dialog. Every Add is verified, including accounts that
   * are already on the site or in this galaxy (so an explanation can be added).
   */
  async function continueManualAdd(e) {
    e?.preventDefault?.();
    if (manualAddBusy) return;
    const parsed = parseXHandleInput(manualAddInput);
    if (!parsed.ok) {
      setManualAddError(
        parsed.reason === "blank" ? "Enter an X handle." : "Enter a valid X handle: 1–15 letters, numbers or _."
      );
      return;
    }
    if (normalizeHandle(me?.handle) === parsed.handle) {
      setManualAddError("Use “Choose your position” for your own account.");
      return;
    }
    const proposalAtSubmit = activeProposalId;
    const { token, signal } = beginManualRequest();
    setManualAddBusy(true);
    setManualAddError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/x-account/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal,
        body: JSON.stringify({ handle: parsed.handle, proposal: proposalAtSubmit }),
      });
      const data = await res.json().catch(() => null);
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      if (!res.ok) {
        setManualAddError(adminErrorText(res.status, data));
        return;
      }
      const acc = data?.account || {};
      const baseNoSlash = getBase().replace(/\/$/, "");
      const inGalaxy = findRosterAccount(accounts, acc.handle);
      resetManualAddState();
      setManualEditTarget({
        handle: acc.handle,
        x_user_id: acc.x_user_id,
        name: acc.name || "",
        bio: acc.bio || null,
        accountCreatedAt: acc.account_created_at || null,
        followers_count: acc.followers_count,
        followers_known: acc.followers_count != null,
        currentStance: data?.current_stance_here || "",
        avatarSrc: inGalaxy
          ? resolveAvatarUrlForAccount(inGalaxy, baseNoSlash, missingAvatarSrcUrl())
          : acc.avatar_url
            ? canonicalAvatarSrc(maybeProxyAvatarUrl(acc.avatar_url))
            : missingAvatarSrcUrl(),
        addState: data?.state || "new",
        previouslyRemovedAt: data?.previously_removed_here?.removed_at || null,
        moderationRemoved: data?.moderation_removed || null,
        allowAbsentFromGalaxy: true,
        isManualAdd: true,
        proposalId: proposalAtSubmit,
      });
      setManualEditChoice(data?.current_stance_here || null);
      setManualEditError("");
      closeManualUserPicker();
    } catch (err) {
      if (err?.name === "AbortError" || !isManualRequestCurrent(token)) return;
      setManualAddError("Could not reach the server. Check the connection and try again.");
    } finally {
      if (isManualRequestCurrent(token)) setManualAddBusy(false);
    }
  }

  /** Optional: check the explanation post before confirming (read-only). */
  async function checkManualAddPost() {
    const target = manualEditTarget;
    const url = manualAddTweetUrl.trim();
    if (!target?.isManualAdd || !url || manualEditBusy) return;
    manualAddCheckedUrlRef.current = url;
    const proposalAtSubmit = target.proposalId || activeProposalId;
    const { token, signal } = beginManualRequest();
    setManualAddPostCheck({ status: "checking", text: "" });
    try {
      const res = await fetch(`${API_BASE}/api/admin/x-account/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal,
        body: JSON.stringify({ handle: target.handle, proposal: proposalAtSubmit, tweet_url: url }),
      });
      const data = await res.json().catch(() => null);
      // Truthful preview: only the result for the URL currently in the field.
      if (!isManualRequestCurrent(token) || manualAddCheckedUrlRef.current !== url) return;
      if (!res.ok) {
        setManualAddPostCheck({ status: "error", text: adminErrorText(res.status, data) });
        return;
      }
      const ex = data?.explanation;
      if (ex?.ok) setManualEditError("");
      setManualAddPostCheck(
        ex?.ok
          ? { status: "ok", text: String(ex.tweet_text || "") }
          : { status: "error", text: String(ex?.message || "This post could not be verified.") }
      );
    } catch (err) {
      if (err?.name === "AbortError" || !isManualRequestCurrent(token)) return;
      setManualAddPostCheck({ status: "error", text: "Could not reach the server. Try again." });
    }
  }

  useEffect(() => {
    if (!manualUserPickerOpen && !manualEditOpen) return undefined;
    function onKeyDown(e) {
      if (e.key !== "Escape" || manualEditBusy) return;
      setManualUserPickerFor(null);
      closeManualEditor();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // closeManualEditor only uses refs and state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manualUserPickerOpen, manualEditOpen, manualEditBusy]);

  function openOwnStanceChoice() {
    if (!canManageOwnExplanation) return;
    setStanceChoiceError("");
    setStanceChoiceStatus("");
    setStanceChoiceSession((n) => n + 1);
    setStanceChoiceOpen(true);
  }

  function patchOwnExplanationState(explanation) {
    const handleNorm = normalizeHandle(me?.handle);
    setMe((prev) => ({
      ...prev,
      proposal_explanations: {
        ...(prev?.proposal_explanations || {}),
        [activeProposalId]: explanation
          ? {
              ...explanation,
              matches_current_stance:
                explanation.matches_current_stance ??
                Boolean(
                  explanation.stance_at_verification &&
                    normalizedStance(prev?.proposal_stances?.[activeProposalId] || prev?.stance) ===
                      explanation.stance_at_verification
                ),
            }
          : null,
      },
    }));
    noteLocalRosterWrite();
    setAccounts((prev) =>
      prev.map((account) => {
        if (normalizeHandle(account?.handle) !== handleNorm) return account;
        const publicExp =
          explanation &&
          explanation.stance_at_verification &&
          normalizedStance(account?.stance || account?.position) === explanation.stance_at_verification
            ? explanation
            : null;
        return { ...account, stance_explanation: publicExp };
      })
    );
  }

  async function removeOwnExplanation() {
    if (!me?.authenticated || stanceChoiceBusy || stanceVerifyBusy) return false;
    setStanceVerifyBusy(true);
    setStanceChoiceError("");
    setStanceChoiceStatus("");
    try {
      const res = await fetch(`${API_BASE}/api/stance-explanation`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ proposal: activeProposalId }),
      });
      if (!res.ok) {
        let msg = "We could not remove this explanation right now.";
        try {
          const errData = await res.json();
          msg = friendlyStanceExplanationError({
            error: errData?.error,
            message: errData?.message,
            fallback: msg,
          });
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      patchOwnExplanationState(null);
      setStanceChoiceStatus("Explanation removed.");
      return true;
    } catch (e) {
      setStanceChoiceError(String(e?.message || e));
      return false;
    } finally {
      setStanceVerifyBusy(false);
    }
  }

  async function saveOwnStanceChoice(payload) {
    if (!canManageOwnExplanation || stanceChoiceBusy || stanceVerifyBusy) return;
    const {
      uiStance,
      apiStance,
      tweetUrl = "",
      explanationAction = "none",
      stanceFrozen = false,
    } = payload || {};

    setStanceChoiceError("");
    setStanceChoiceStatus("");

    // Missing stance must stay distinct from Neutral — first Neutral still POSTs.
    const stanceUnchanged = isPersistedStanceUnchanged(meForActiveProposal?.stance, uiStance);
    let stanceOk = true;

    if (!stanceFrozen && !stanceUnchanged) {
      setStanceChoiceBusy(true);
      try {
        const res = await fetch(`${API_BASE}/api/stance`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            stance: apiStance,
            proposal: activeProposalId,
          }),
        });
        if (!res.ok) {
          let msg = `Failed (${res.status})`;
          try {
            const errData = await res.json();
            if (errData?.error) msg = String(errData.error);
          } catch {
            // ignore
          }
          throw new Error(msg);
        }
        const data = await res.json();
        const targetHandleNorm = normalizeHandle(data?.handle || me?.handle);
        const next = normalizedStance(data?.stance || uiStance);
        setLabels((prev) => ({ ...prev, [targetHandleNorm]: next }));
        noteLocalRosterWrite();
        setAccounts((prev) => {
          const exists = prev.some((account) => normalizeHandle(account?.handle) === targetHandleNorm);
          const updated = applyManualStanceUpdate(prev, targetHandleNorm, next);
          suppressNodePublicExplanation(targetHandleNorm, next);
          if (exists) return updated;
          return [
            ...updated,
            {
              ...data,
              handle: targetHandleNorm,
              stance: next,
              position: next,
              stance_explanation: null,
            },
          ];
        });
        setMe((prev) => {
          const prevExp = prev?.proposal_explanations?.[activeProposalId] || null;
          return {
            ...prev,
            proposal_stances: {
              ...(prev?.proposal_stances || {}),
              [activeProposalId]: next,
            },
            proposal_explanations: {
              ...(prev?.proposal_explanations || {}),
              [activeProposalId]: prevExp
                ? {
                    ...prevExp,
                    matches_current_stance: prevExp.stance_at_verification === next,
                  }
                : null,
            },
          };
        });
        await refreshStatsNow();
      } catch (e) {
        stanceOk = false;
        setStanceChoiceError(String(e?.message || e));
        if (!import.meta.env.PROD) {
          console.warn("[own-stance] failed", String(e?.message || e));
        }
      } finally {
        setStanceChoiceBusy(false);
      }
      if (!stanceOk) return;
    }

    const wantsUrl =
      (explanationAction === "attach" || explanationAction === "replace") && String(tweetUrl).trim();
    if (explanationAction === "remove") {
      const removed = await removeOwnExplanation();
      if (removed) setStanceChoiceOpen(false);
      return;
    }
    if (explanationAction === "confirm") {
      setStanceVerifyBusy(true);
      try {
        const res = await fetch(`${API_BASE}/api/stance-explanation`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ proposal: activeProposalId, confirm_existing: true }),
        });
        if (!res.ok) {
          let msg = "We could not update your explanation right now.";
          try {
            const errData = await res.json();
            msg = friendlyStanceExplanationError({
              error: errData?.error,
              message: errData?.message,
              fallback: msg,
            });
          } catch {
            // ignore
          }
          throw new Error(msg);
        }
        const data = await res.json();
        patchOwnExplanationState({
          ...(data?.explanation || {}),
          matches_current_stance: true,
        });
        setStanceChoiceOpen(false);
      } catch (e) {
        setStanceChoiceError(String(e?.message || e));
      } finally {
        setStanceVerifyBusy(false);
      }
      return;
    }
    if (wantsUrl) {
      setStanceVerifyBusy(true);
      try {
        const res = await fetch(`${API_BASE}/api/stance-explanation`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            proposal: activeProposalId,
            tweet_url: String(tweetUrl).trim(),
          }),
        });
        if (!res.ok) {
          let msg = "We could not verify this X post right now. Please try again shortly.";
          try {
            const errData = await res.json();
            msg = friendlyStanceExplanationError({
              error: errData?.error,
              message: errData?.message,
              fallback: msg,
            });
          } catch {
            // ignore
          }
          throw new Error(msg);
        }
        const data = await res.json();
        patchOwnExplanationState({
          ...(data?.explanation || {}),
          matches_current_stance: true,
        });
        setStanceChoiceOpen(false);
      } catch (e) {
        const msg = String(e?.message || e);
        if (stanceOk && !stanceFrozen && !stanceUnchanged) {
          setStanceChoiceStatus(PARTIAL_STANCE_EXPLANATION_STATUS);
        }
        setStanceChoiceError(msg);
      } finally {
        setStanceVerifyBusy(false);
      }
      return;
    }

    setStanceChoiceOpen(false);
  }

  function suppressNodePublicExplanation(handleNorm, nextStance) {
    const target = normalizeHandle(handleNorm);
    if (!target) return;
    const nodes = nodesRef.current || [];
    let changed = false;
    for (const n of nodes) {
      if (normalizeHandle(n.handle) !== target) continue;
      const nextExp = publicExplanationForStance(n.stanceExplanation, nextStance);
      if (n.stanceExplanation !== nextExp) {
        n.stanceExplanation = nextExp;
        changed = true;
      }
    }
    const hover = hoverRef.current;
    if (hover && normalizeHandle(hover.handle) === target) {
      hover.stanceExplanation = publicExplanationForStance(hover.stanceExplanation, nextStance);
      updateHoverOverlay(hover);
    }
    if (changed) scheduleDraw();
  }

  /** Request body: verified Add for the Add flow, member edit otherwise. */
  function manualSaveBody(target, proposalAtSubmit) {
    return target.isManualAdd
      ? buildAdminAddBody({
          handle: target.handle,
          expectedXUserId: target.x_user_id,
          stance: manualEditChoice,
          proposal: proposalAtSubmit,
          tweetUrl: manualAddTweetUrl,
          restoreRemoved: Boolean(target.moderationRemoved) && manualAddRestore,
        })
      : {
          mode: "edit",
          handle: target.handle,
          x_user_id: target.x_user_id || null,
          stance: manualEditChoice,
          proposal: proposalAtSubmit,
        };
  }

  async function saveManualStanceEdit() {
    if (!isPrivilegedEditor || !manualEditTarget || manualEditBusy) return;
    if (!manualEditChoice) {
      setManualEditError("Choose a position first.");
      return;
    }
    const target = manualEditTarget;
    const proposalAtSubmit = target.proposalId || activeProposalId;
    if (proposalAtSubmit !== activeProposalId) {
      closeManualEditor();
      return;
    }
    if (target.isManualAdd && target.moderationRemoved && !manualAddRestore) {
      setManualEditError("Confirm the restore option to add this removed account to this question.");
      return;
    }
    const { token, signal } = beginManualRequest();
    setManualEditBusy(true);
    setManualEditError("");
    try {
      const body = manualSaveBody(target, proposalAtSubmit);
      const res = await fetch(`${API_BASE}/api/admin/stance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (!isManualRequestCurrent(token)) return;
        throw Object.assign(new Error(adminErrorText(res.status, data)), { code: data?.error });
      }
      // Saved for proposalAtSubmit. A stale response (dialog closed, question or
      // identity switched) only invalidates cached rosters; it never changes the
      // galaxy now on screen.
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      const next = normalizedStance(data?.stance || manualEditChoice);
      const handleNorm = normalizeHandle(data?.handle || target.handle);
      const id = String(data?.x_user_id ?? target.x_user_id ?? "").trim();
      const hasExplanationField = Boolean(data) && Object.prototype.hasOwnProperty.call(data, "stance_explanation");
      setLabels((prev) => ({ ...prev, [handleNorm]: next }));
      // Stance-aware: hides only an explanation that no longer matches.
      suppressNodePublicExplanation(handleNorm, next);
      setAccounts((prev) => {
        const match = (a) =>
          (id && String(a?.x_user_id ?? "").trim() === id) || normalizeHandle(a?.handle) === handleNorm;
        // Shared rule: a stance-matching explanation stays, a mismatched one is hidden.
        const updated = applyManualStanceUpdate(prev, handleNorm, next);
        const profile = {
          ...data,
          handle: handleNorm,
          stance: next,
          position: next,
          followers_known: data?.followers_count != null,
          followers_count: data?.followers_count == null ? 0 : Math.max(0, Number(data.followers_count) || 0),
          accountCreatedAt: data?.account_created_at ?? data?.accountCreatedAt ?? null,
        };
        if (updated.some(match)) {
          return updated.map((a) =>
            match(a)
              ? {
                  ...a,
                  ...profile,
                  avatar_path: profile.avatar_path ?? a.avatar_path,
                  // Use the server's explanation when it sent one; otherwise keep
                  // what the shared rule left (never drop a still-valid badge).
                  stance_explanation: hasExplanationField ? data.stance_explanation : a.stance_explanation,
                }
              : a
          );
        }
        return [...updated, { ...profile, stance_explanation: hasExplanationField ? data.stance_explanation : null }];
      });
      if (manualEditTargetIsSelf) {
        setMe((prev) => {
          const prevExp = prev?.proposal_explanations?.[activeProposalId] || null;
          return {
            ...prev,
            proposal_stances: {
              ...(prev?.proposal_stances || {}),
              [activeProposalId]: next,
            },
            proposal_explanations: {
              ...(prev?.proposal_explanations || {}),
              [activeProposalId]: prevExp
                ? {
                    ...prevExp,
                    matches_current_stance: prevExp.stance_at_verification === next,
                  }
                : null,
            },
          };
        });
      }
      await refreshStatsNow();
      // Re-check after the await: a question switch or a newly opened dialog
      // while stats were loading must not be closed or changed by this response.
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      const avatar = data?.admin_result?.avatar;
      if (target.isManualAdd && avatar?.status === "failed") {
        // Partial success is shown, not hidden: added, picture not stored.
        setManualAddResult({ handle: normalizeHandle(data?.handle), x_user_id: data?.x_user_id, reason: avatar.reason });
        return;
      }
      closeManualEditor();
    } catch (e) {
      if (e?.name === "AbortError" || !isManualRequestCurrent(token)) return;
      const msg = String(e?.message || e);
      setManualEditError(isRetryableAdminError(e?.code) ? `${msg}` : msg);
    } finally {
      // Any attempted write may have committed on the server (even if this fetch
      // was aborted or its response lost), so cached rosters are always invalidated.
      noteLocalRosterWrite();
      setManualEditBusy(false);
    }
  }

  /** "Retry avatar": profile-only refresh; never touches stances. */
  async function retryManualAddAvatar() {
    const result = manualAddResult;
    if (!result || manualEditBusy) return;
    const proposalAtSubmit = activeProposalId;
    const { token, signal } = beginManualRequest();
    setManualEditBusy(true);
    setManualEditError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/profile-refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal,
        body: JSON.stringify({ x_user_id: result.x_user_id }),
      });
      const data = await res.json().catch(() => null);
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      if (!res.ok) {
        setManualEditError(adminErrorText(res.status, data));
        return;
      }
      const id = String(data?.x_user_id ?? "");
      setAccounts((prev) =>
        prev.map((a) =>
          String(a?.x_user_id ?? "") === id
            ? {
                ...a,
                avatar_path: data.avatar_path ?? a.avatar_path,
                avatar_url: data.avatar_url ?? a.avatar_url,
                name: data.name ?? a.name,
                bio: data.bio ?? a.bio,
                followers_known: data.followers_count != null || a.followers_known,
                followers_count: data.followers_count ?? a.followers_count,
              }
            : a
        )
      );
      if (data?.admin_result?.avatar?.status === "stored") {
        closeManualEditor();
      } else {
        setManualAddResult({ ...result, reason: data?.admin_result?.avatar?.reason });
      }
    } catch (e) {
      if (e?.name === "AbortError" || !isManualRequestCurrent(token)) return;
      setManualEditError("Could not reach the server. Try again.");
    } finally {
      // The profile may have changed on the server even if this was aborted.
      noteLocalRosterWrite();
      setManualEditBusy(false);
    }
  }

  /** Remove the selected account from THIS question only (account and other galaxies kept). */
  async function removeManualEditUserFromGalaxy() {
    if (!isPrivilegedEditor || !manualEditTarget || manualEditBusy) return;
    const target = manualEditTarget;
    const handle = normalizeHandle(target.handle);
    const proposalAtSubmit = target.proposalId || activeProposalId;
    if (!handle || !target.x_user_id || proposalAtSubmit !== activeProposalId) return;
    const { token, signal } = beginManualRequest();
    setManualEditBusy(true);
    setManualEditError("");
    try {
      const res = await fetch(`${API_BASE}/api/admin/galaxy-removal`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        signal,
        body: JSON.stringify({ handle, x_user_id: target.x_user_id, proposal: proposalAtSubmit }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        if (!isManualRequestCurrent(token)) return;
        throw new Error(adminErrorText(res.status, data));
      }
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      setAccounts((prev) => removeAccountFromList(prev, { handle, x_user_id: String(target.x_user_id) }));
      setLabels((prev) => {
        if (!(handle in prev)) return prev;
        const next = { ...prev };
        delete next[handle];
        return next;
      });
      if (normalizeHandle(selectedHandle) === handle) setSelectedHandle(null);
      await refreshStatsNow();
      if (!isManualRequestCurrent(token) || activeProposalRef.current?.id !== proposalAtSubmit) return;
      closeManualEditor();
    } catch (e) {
      if (e?.name === "AbortError" || !isManualRequestCurrent(token)) return;
      setManualEditError(String(e?.message || e));
    } finally {
      // Possibly removed on the server: cached rosters of this question are
      // stale even if the response arrived (or was aborted) after a switch.
      noteLocalRosterWrite();
      setManualEditBusy(false);
    }
  }


  useEffect(() => {
    if (isPrivilegedEditor) return;
    setManualEditMode(false);
    setManualEditTarget(null);
    setManualEditChoice("neutral");
    setManualEditError("");
  }, [isPrivilegedEditor]);

  // The admin overlap filter never stays applied (or hidden but active) after
  // leaving Coin freeze, opening the overview, signing out or switching identity.
  useEffect(() => {
    if (showStanceOverlapFilter) return;
    setStanceOverlapPreference(false);
  }, [showStanceOverlapFilter]);
  useEffect(() => {
    setStanceOverlapPreference(false);
  }, [stanceOverlapIdentity]);

  // Load the current public BIP110 roster once per enable (and per Retry). A
  // response is applied only while this exact request is still the live one:
  // disabling, leaving Coin freeze, changing identity or unmounting aborts it
  // and discards anything that arrives later. Never requested unless the admin
  // turned the filter on.
  useEffect(() => {
    if (!stanceOverlapMode) {
      setStanceOverlapData((prev) => (prev.status === "idle" ? prev : { status: "idle", index: null }));
      return undefined;
    }
    const controller = new AbortController();
    let live = true;
    setStanceOverlapData({ status: "loading", index: null });
    fetchCommunityUsersResult({ proposal: OVERLAP_SOURCE_PROPOSAL_ID, signal: controller.signal }).then((result) => {
      if (!live || controller.signal.aborted) return;
      if (!result?.ok) {
        setStanceOverlapData({ status: "error", index: null });
        return;
      }
      setStanceOverlapData({ status: "ok", index: buildBip110StanceIndex(result.users) });
    });
    return () => {
      live = false;
      controller.abort();
    };
  }, [stanceOverlapMode, stanceOverlapIdentity, stanceOverlapRetry]);

  useEffect(() => {
    if (isStanceAnalystUser) return;
    setSeedOnlyMode(false);
    setSelfReportedMode(false);
    setHistoryPanel(null);
  }, [isStanceAnalystUser]);

  useEffect(() => {
    if (manualEditMode) return;
    setManualEditTarget(null);
    setManualEditChoice("neutral");
    setManualEditError("");
  }, [manualEditMode]);

  // Header menus (Options, search, profile): a pointer/touch outside closes them
  // (pointerdown in capture also sees taps on the canvas, whose touch handlers
  // cancel the compatibility mousedown); Escape closes the open one, returns focus
  // to its own button and consumes the key (preventDefault), so it never also
  // deselects an avatar.
  useEffect(() => {
    if (!adminOptionsOpen) return undefined;
    const onDocPointerDown = (e) => {
      const root = adminOptionsRef.current;
      if (!root) return;
      if (root.contains(e.target)) return;
      setAdminOptionsOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setAdminOptionsOpen(false);
      adminOptionsRef.current?.querySelector("button")?.focus?.();
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [adminOptionsOpen]);

  // Keep the Options menu fully inside the viewport (it hangs from the Options
  // button's right edge, which on phones can sit mid-screen): measure before
  // paint and on resize, nudge horizontally, cap height. Adapted from contributor
  // PR #3 (w-s-bitcoin).
  useLayoutEffect(() => {
    if (!adminOptionsOpen) return undefined;
    const fit = () => {
      const el = optionsMenuRef.current;
      if (!el) return;
      el.style.transform = "";
      el.style.maxHeight = "";
      const r = el.getBoundingClientRect();
      const margin = 8;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      const vh = document.documentElement.clientHeight || window.innerHeight;
      const dx = clampIntoViewportDx(r.left, r.right, vw, margin);
      if (dx) el.style.transform = `translateX(${Math.round(dx)}px)`;
      // Short landscape phones: never run past the bottom edge; scroll instead.
      if (r.bottom > vh - margin) el.style.maxHeight = `${Math.max(120, Math.floor(vh - margin - r.top))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    window.addEventListener("orientationchange", fit);
    return () => {
      window.removeEventListener("resize", fit);
      window.removeEventListener("orientationchange", fit);
    };
  }, [adminOptionsOpen]);

  function closeSearch({ restoreFocus = false } = {}) {
    setSearchOpen(false);
    setSearch("");
    setDropdownHoverHandle(null);
    if (restoreFocus) queueMicrotask(() => searchToggleRef.current?.focus?.());
  }

  useEffect(() => {
    if (!searchOpen) return undefined;
    const id = window.requestAnimationFrame(() => searchInputRef.current?.focus());
    const onDocPointerDown = (e) => {
      const root = searchWrapRef.current;
      if (!root || root.contains(e.target)) return;
      closeSearch({ restoreFocus: false });
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      closeSearch({ restoreFocus: true });
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(id);
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [searchOpen]);

  // (Escape-to-deselect is registered below, after the hover/history state it consults.)

  useEffect(() => {
    if (!joinDateFilterActive) return;
    const el = canvasWrapPulseRef.current;
    if (!el) return;
    el.classList.add("canvasWrap--joinDatePulse", "is-fading");
    const t = window.setTimeout(() => {
      el.classList.remove("is-fading");
    }, 180);
    return () => window.clearTimeout(t);
  }, [joinDateFilterActive, joinDateCommittedMin, joinDateCommittedMax, visibleAccounts.length]);

  function enableJoinDateFilter(nextEnabled) {
    if (nextEnabled) {
      stopHistoryPlayback();
      if (!joinDateRangeInitializedRef.current || joinDateMinYear == null || joinDateMaxYear == null) {
        const range = defaultJoinDateRange(accounts);
        setJoinDateBoundMin(range.boundMin);
        setJoinDateBoundMax(range.boundMax);
        setJoinDateMinYear(range.minYear);
        setJoinDateMaxYear(range.maxYear);
        setJoinDateCommittedMin(range.minYear);
        setJoinDateCommittedMax(range.maxYear);
        joinDateRangeInitializedRef.current = true;
      } else if (joinDateCommittedMin == null || joinDateCommittedMax == null) {
        setJoinDateCommittedMin(joinDateMinYear);
        setJoinDateCommittedMax(joinDateMaxYear);
      }
      setJoinDateFilterEnabled(true);
      return;
    }
    setJoinDateFilterEnabled(false);
  }

  function onJoinDateRangeChange({ minYear, maxYear }) {
    const next = normalizeJoinYearRange(
      minYear,
      maxYear,
      joinDateBoundMin,
      joinDateBoundMax
    );
    setJoinDateMinYear(next.minYear);
    setJoinDateMaxYear(next.maxYear);
  }

  function onJoinDateRangeCommit({ minYear, maxYear }) {
    const next = normalizeJoinYearRange(
      minYear,
      maxYear,
      joinDateBoundMin,
      joinDateBoundMax
    );
    setJoinDateMinYear(next.minYear);
    setJoinDateMaxYear(next.maxYear);
    if (next.minYear === joinDateCommittedMin && next.maxYear === joinDateCommittedMax) return;
    setJoinDateCommittedMin(next.minYear);
    setJoinDateCommittedMax(next.maxYear);
  }

  useEffect(() => {
    if (!profileMenuOpen) return;
    const onDocPointerDown = (e) => {
      const root = profileMenuRef.current;
      if (!root) return;
      if (root.contains(e.target)) return;
      setProfileMenuOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      e.preventDefault();
      setProfileMenuOpen(false);
      profileMenuButtonRef.current?.focus?.();
    };
    document.addEventListener("pointerdown", onDocPointerDown, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onDocPointerDown, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [profileMenuOpen]);

  useEffect(() => {
    if (!selectedHandle) return;
    const selectedNorm = normalizeHandle(selectedHandle);
    const visible = visibleAccounts.some((a) => normalizeHandle(a.handle) === selectedNorm);
    if (!visible) setSelectedHandle(null);
  }, [visibleAccounts, selectedHandle]);

  useEffect(() => {
    if (!manualEditTarget) return;
    if (manualEditTarget.allowAbsentFromGalaxy) return;
    const targetNorm = normalizeHandle(manualEditTarget.handle);
    const visible = visibleAccounts.some((a) => normalizeHandle(a.handle) === targetNorm);
    if (!visible) setManualEditTarget(null);
  }, [visibleAccounts, manualEditTarget]);

  useEffect(() => {
    if (!pulseSelectedEnabled || !selectedHandle) return;
    let raf = 0;
    const tick = () => {
      drawRef.current();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, [pulseSelectedEnabled, selectedHandle]);

  // Gentle cluster / breathing halo idle redraws — single throttled scheduler.
  // Interaction (drag/pan/zoom/hover) continues to use scheduleDraw at full rate.
  useEffect(() => {
    const needsIdleHalo =
      !stanceListsViewEnabled &&
      (showClusterHalo || (useBreathingHalo && !readReducedMotionPreference()));
    if (!needsIdleHalo) return undefined;

    const scheduler = createGraphIdleScheduler({
      shouldAnimate: () =>
        !stanceListsViewEnabled &&
        (showClusterHalo || (useBreathingHalo && !readReducedMotionPreference())),
      isCameraInteracting: () => cameraInteractingRef.current,
      isIntroFrozen: () => Boolean(newStancesIntroRef.current.graphFrozen),
      scheduleDraw: () => cameraInteractApiRef.current.scheduleDraw(),
    });
    scheduler.start();
    return () => scheduler.stop();
  }, [showClusterHalo, useBreathingHalo, stanceListsViewEnabled]);

  // Opt-in performance overlay (?debugPerformance=1).
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!initPerfDebug(window.location.search)) return;
    setAvatarLoadConcurrency(12);
    let raf = 0;
    const tick = () => {
      updatePerfOverlay([
        `settling=${layoutSettlingRef.current ? 1 : 0} camDrag=${cameraInteractingRef.current ? 1 : 0}`,
        `panLayer=${panLayerRef.current.valid ? 1 : 0} dpr=${resolveCanvasDpr(window.devicePixelRatio || 1)}`,
      ]);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      if (raf) cancelAnimationFrame(raf);
    };
  }, []);

  // Load canonical accounts from public/data + /api/community at mount.
  // Both sources are awaited before the first paint so the graph does not
  // briefly show seed-only accounts and then expand to the full live set.
  useEffect(() => {
    if (!proposalAccessReady) return undefined;
    if (showOverview) {
      setLoading(false);
      setErr("");
      setErrProposalId(null);
      setHasLoadedOnce(true);
      return undefined;
    }
    let dead = false;
    const proposalId = normalizeIncomingProposalId(activeProposalId, adminGalaxiesEnabled, proposalCatalog);
    if (proposalId !== activeProposalId) {
      setActiveProposalId(proposalId);
      writeProposalIdToLocation(proposalId, true, proposalCatalog);
      return undefined;
    }
    if (proposalReloadAbortRef.current) proposalReloadAbortRef.current.abort();
    const controller = new AbortController();
    proposalReloadAbortRef.current = controller;
    // Switching questions with the shell kept: drop the source question's roster
    // and scene now. The render guards (awaitingQuestionData) already keep it off
    // screen in the switch commit; this makes sure nothing of it is left to paint
    // or select once they lift. Same-question reloads keep the current roster.
    if (accountsProposalRef.current && accountsProposalRef.current !== proposalId) {
      accountsProposalRef.current = "";
      setAccounts([]);
      setLabels({});
      setSelectedHandle(null);
      setHistoryPanel(null);
      interruptFilterTransition();
      if (simRef.current) {
        simRef.current.stop();
        simRef.current = null;
      }
      nodesRef.current = [];
      prevFilterMembershipKeyRef.current = null;
      forceClearHoverUi();
      onNodeRosterRebuilt();
      clearCanvasNow();
    }
    (async () => {
      try {
        setLoading(true);
        setErr("");
        setErrProposalId(null);
        setErrRequestId("");
        // Popup-blocked login fallback: on the FIRST load only, reuse the dataset
        // saved before a verified OAuth return — and only for this exact proposal
        // and only when non-empty. Cleared regardless, so it can never paint later.
        const restored = reusableLoginReturnAccounts(loginReturnAppliedRef.current, proposalId);
        loginReturnAppliedRef.current = null;
        if (restored) {
          if (dead) return;
          accountsProposalRef.current = proposalId;
          setAccountsProposalId(proposalId);
          setAccounts(restored.accounts.filter((r) => (r?.handle ?? "").toString().trim().length > 0));
          if (restored.selectedHandle) setSelectedHandle(restored.selectedHandle);
          // A restored roster is a completed first load: keep the shell from now on.
          setHasLoadedOnce(true);
          return;
        }
        const apiStarted = performance.now();
        perfMark("accounts-load-start");
        const applyRoster = (cleanedAccounts) => {
          if (dead || controller.signal.aborted) return;
          const accountsFiltered = cleanedAccounts.filter((r) => (r.handle ?? "").toString().trim().length > 0);
          perfSetMs("lastApiMs", performance.now() - apiStarted);
          accountsProposalRef.current = proposalId;
          setAccountsProposalId(proposalId);
          setAccounts(accountsFiltered);
          setLabels({});
          setHasLoadedOnce(true);
        };
        // The early public roster is only a candidate: validate it with ONE
        // conditional request now that access, identity and ownership are
        // resolved (304 = still the current representation; 200 = use the new
        // body). Pending/failed/unvalidatable copies are dropped here, and the
        // normal load below runs immediately.
        const early = earlyRosterRef.current;
        earlyRosterRef.current = null;
        const candidate = early
          ? early.takeCandidate({
              proposalId,
              meVerified: meVerifiedRef.current,
              catalogVerified: catalogVerifiedRef.current,
              catalogEntry: proposalCatalog.find((p) => p.id === proposalId) || null,
              write: rosterPrefetchRef.current.generations().write,
            })
          : null;
        if (candidate) {
          const gens = rosterPrefetchRef.current.generations();
          const intentEpoch = navEpochRef.current.current();
          let validated = null;
          try {
            validated = await loadRosterResult(proposalId, controller.signal, { ifNoneMatch: candidate.etag });
          } catch {
            validated = null;
          }
          if (dead || controller.signal.aborted) return;
          // Applied only if no navigation intent, write or identity change
          // happened while the validation was pending.
          if (
            validated &&
            rosterPrefetchRef.current.sameGenerations(gens) &&
            navEpochRef.current.isCurrent(intentEpoch)
          ) {
            applyRoster(validated.notModified ? candidate.value : validated.accounts);
            return;
          }
        }
        await loadRosterWithPrefetch(
          rosterPrefetchRef.current,
          proposalId,
          loadAccounts,
          controller.signal,
          applyRoster
        );
      } catch (e) {
        if (!dead && !controller.signal.aborted) {
          console.error("[ConsensusHealth] accounts load failed", {
            code: e?.code || null,
            message: String(e?.message || e || "load_failed").slice(0, 160),
            requestId: e?.requestId || null,
          });
          setErr("unavailable");
          setErrProposalId(proposalId);
          setErrRequestId(String(e?.requestId || "").trim());
        }
      } finally {
        if (!dead && !controller.signal.aborted) setLoading(false);
      }
    })();
    return () => {
      dead = true;
      controller.abort();
    };
    // Scene helpers (interruptFilterTransition, forceClearHoverUi, onNodeRosterRebuilt,
    // clearCanvasNow) only touch refs; re-running the load to track them would refetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProposalId, adminGalaxiesEnabled, proposalAccessReady, proposalCatalog, dataReloadToken, showOverview]);

  useEffect(() => {
    function onPopState() {
      // Back/forward always wins over an in-flight travel, whichever kind of page
      // it lands on (information page, Overview or a galaxy): the travel's queued
      // frames stop and its mid-travel swap can no longer push or switch routes.
      beginNavigationIntent();
      const info = parseInfoPagePath(window.location.pathname);
      setInfoPagePath(info);
      if (info) return;
      // Back/forward onto an old fork-name history entry: rewrite it to `/` and
      // show the landing galaxy (the page itself no longer exists).
      retireNameTheForkLocation();
      if (readShowOverviewFromLocation()) {
        setShowOverview(true);
        setStanceChoiceOpen(false);
        return;
      }
      setShowOverview(false);
      const fromPath = readProposalIdFromLocation(proposalCatalog);
      const next = normalizeIncomingProposalId(fromPath, adminGalaxiesEnabled, proposalCatalog);
      // Mirror travelToGalaxy: never carry an avatar selection across questions.
      if (next !== activeProposalIdRef.current) setSelectedHandle(null);
      setActiveProposalId(next);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
    // beginNavigationIntent only touches refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminGalaxiesEnabled, proposalCatalog]);

  const goToOverview = useCallback(() => {
    // A pick made during a travel wins: cancel the travel, then go.
    beginNavigationIntent();
    if (showOverview) return;
    setStanceChoiceOpen(false);
    setShowStatsModal(false);
    setSelectedHandle(null);
    setShowOverview(true);
    writeOverviewToLocation(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- beginNavigationIntent only touches refs
  }, [showOverview]);

  const travelToGalaxy = useCallback((nextId) => {
    if (!adminGalaxiesEnabled && !showOverview) return;
    const target = normalizeIncomingProposalId(nextId, true, proposalCatalog);
    // Latest pick wins: a travel already in flight is cancelled (before its
    // mid-travel swap it has written nothing), then we go to the new target. A
    // pick of the question already shown just ends the travel there.
    const epoch = beginNavigationIntent();
    if (!showOverview && target === activeProposalId) return;
    galaxyTravelLockRef.current = true;
    // Start the destination's roster now rather than at the mid-travel swap.
    requestRosterPrefetch(target);
    const from = showOverview ? null : activeProposalId;
    const duration = prefersGalaxyReducedMotion ? 280 : 700;
    const t0 = performance.now();
    travelProgressRef.current = 0;
    setGalaxyTravel({ from, to: target });
    let midSwapped = false;
    let rafId = 0;
    const tick = (now) => {
      rafId = 0;
      // A newer intent (back/forward, Overview, info page, another pick) owns the
      // route now: a frame that was already queued must not act.
      if (!navEpochRef.current.isCurrent(epoch)) return;
      const p = Math.min(1, (now - t0) / duration);
      // Progress drives the overlay's style only: no App render per frame.
      travelProgressRef.current = p;
      applyGalaxyTravelProgress(travelOverlayElRef.current, p, prefersGalaxyReducedMotion);
      if (!midSwapped && p >= 0.45) {
        midSwapped = true;
        setShowOverview(false);
        writeProposalIdToLocation(target, false, proposalCatalog);
        setActiveProposalId(target);
        setSelectedHandle(null);
      }
      if (p < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        travelCleanupRef.current = null;
        setGalaxyTravel(null);
        galaxyTravelLockRef.current = false;
      }
    };
    rafId = requestAnimationFrame(tick);
    // Cancellation (newer intent or unmount): stop frames and release the lock.
    travelCleanupRef.current = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      galaxyTravelLockRef.current = false;
      setGalaxyTravel(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- beginNavigationIntent only touches refs
  }, [activeProposalId, adminGalaxiesEnabled, prefersGalaxyReducedMotion, proposalCatalog, showOverview]);

  useEffect(() => () => cancelGalaxyTravel(), []);

  // Defer the mentions CSV (462 KB) + PapaParse: it is only needed to show a
  // selected user's tweets, not for first paint. Dynamically import PapaParse so
  // it stays out of the initial bundle, and fetch/parse on idle (or immediately
  // once a handle is selected). Runs at most once.
  useEffect(() => {
    if (mentionsRequestedRef.current) return;
    if (!accounts.length && !selectedHandle) return;
    let cancelled = false;

    const run = async () => {
      if (mentionsRequestedRef.current || cancelled) return;
      mentionsRequestedRef.current = true;
      try {
        const base = getBase();
        const text = await fetch(`${base}/data/mentions_bip110.csv?v=${DATA_REV}`).then((r) =>
          r.ok ? r.text() : ""
        );
        if (cancelled) return;
        if (!text) {
          mentionsRequestedRef.current = false;
          return;
        }
        const { default: Papa } = await import("papaparse");
        const parsed = await new Promise((resolve, reject) => {
          Papa.parse(text, {
            header: true,
            skipEmptyLines: true,
            complete: (res) => resolve(res.data || []),
            error: (err) => reject(err),
          });
        });
        if (cancelled) return;
        const cleanedMentions = parsed
          .map((r) => ({
            handle: (r.handle ?? "").trim().toLowerCase(),
            tweet_id: (r.tweet_id ?? "").trim(),
            created_at: (r.created_at ?? "").trim(),
            tweet_url: (r.tweet_url ?? "").trim(),
            text_snippet: (r.text_snippet ?? "").trim(),
          }))
          .filter((r) => r.handle.length > 0 && (r.tweet_url.length > 0 || r.tweet_id.length > 0));
        setMentions(cleanedMentions);
      } catch {
        // Allow a later retry (e.g. on selection) if the deferred load failed.
        mentionsRequestedRef.current = false;
      }
    };

    let idleId = 0;
    let timeoutId = 0;
    const hasIdle = typeof window !== "undefined" && "requestIdleCallback" in window;
    if (selectedHandle) {
      run();
    } else if (hasIdle) {
      idleId = window.requestIdleCallback(run, { timeout: 3000 });
    } else {
      timeoutId = window.setTimeout(run, 1200);
    }

    return () => {
      cancelled = true;
      if (idleId && "cancelIdleCallback" in window) window.cancelIdleCallback(idleId);
      if (timeoutId) clearTimeout(timeoutId);
    };
  }, [accounts.length, selectedHandle]);

  // Index mentions by handle, plus counts
  const mentionsByHandle = useMemo(() => {
    const map = new Map();
    for (const t of mentions) {
      const key = t.handle;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(t);
    }
    // sort per handle by created_at desc when possible (string sort ok for ISO-ish)
    for (const [, arr] of map.entries()) {
      arr.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    }
    return map;
  }, [mentions]);

  const tweetCountByHandle = useMemo(() => {
    const map = new Map();
    for (const a of visibleAccounts) map.set(a.handle, 0);
    for (const [h, arr] of mentionsByHandle.entries()) map.set(h, arr.length);
    return map;
  }, [visibleAccounts, mentionsByHandle]);

  const stanceListRowsByStance = useMemo(() => {
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const included = visibleAccounts.filter((a) => {
      const tweetCount = tweetCountByHandle.get(a.handle) || 0;
      const seedStance = String(a.stance ?? a.position ?? "").trim()
        ? normalizedStance(a.stance ?? a.position)
        : "";
      const hasManualStance = Boolean(getStanceForHandle(labels, a.handle) || seedStance);
      return tweetCount > 0 || hasManualStance;
    });
    const mkRow = (a) => {
      const info = getFollowersFromUser(a);
      return {
        handle: a.handle,
        normHandle: normalizeHandle(a.handle) || String(a.handle ?? "").replace(/^@+/, ""),
        name: String(a.name ?? "").trim(),
        followers: info.followers,
        avatarSrc: resolveAvatarUrlForAccount(a, baseNoSlash, missingSrc),
      };
    };
    const out = {
      [STANCE.AGAINST]: [],
      [STANCE.NEUTRAL]: [],
      [STANCE.APPROVE]: [],
    };
    for (const a of included) {
      const stance = getAccountStanceValue(a, labels);
      const row = mkRow(a);
      if (stance === STANCE.AGAINST) out[STANCE.AGAINST].push(row);
      else if (stance === STANCE.APPROVE) out[STANCE.APPROVE].push(row);
      else out[STANCE.NEUTRAL].push(row);
    }
    const sortDesc = (x, y) => y.followers - x.followers;
    out[STANCE.AGAINST].sort(sortDesc);
    out[STANCE.NEUTRAL].sort(sortDesc);
    out[STANCE.APPROVE].sort(sortDesc);
    return out;
  }, [visibleAccounts, tweetCountByHandle, labels]);

  /**
   * Multi-column grid per stance: small avatar + @handle; min row height for legibility.
   * Adds columns until rows fit; if still too tight, min row + scroll. Three stance panels stay equal width/height.
   */
  const stanceListLayout = useMemo(() => {
    if (!stanceListsViewEnabled) return null;
    const na = stanceListRowsByStance[STANCE.AGAINST].length;
    const nn = stanceListRowsByStance[STANCE.NEUTRAL].length;
    const nap = stanceListRowsByStance[STANCE.APPROVE].length;
    const maxN = Math.max(na, nn, nap);
    const isNarrow = w < 720;

    const listRootPad = Math.min(36, Math.max(14, Math.min(h, w) * 0.022)) * 2;
    const innerH = Math.max(80, h - listRootPad);
    const innerW = Math.max(100, w - listRootPad);
    const flexGap = Math.min(14, Math.max(8, innerW * 0.012));
    const gap = Math.min(12, Math.max(6, innerH * 0.012));

    const colHeader = Math.max(26, Math.min(44, innerH * (isNarrow ? 0.062 : 0.072)));
    const scrollPad = Math.max(4, Math.min(10, innerH * 0.012));

    let bodyH;
    if (isNarrow) {
      const bandH = (innerH - gap * 2) / 3;
      bodyH = Math.max(48, bandH - colHeader - scrollPad);
    } else {
      bodyH = Math.max(60, innerH - colHeader - scrollPad);
    }

    const panelW = isNarrow ? innerW - scrollPad : Math.max(70, (innerW - flexGap * 2) / 3 - scrollPad);

    const MIN_ROW = 30;
    const MIN_CELL_W = 104;
    const maxColsByWidth = Math.max(1, Math.min(24, Math.floor(panelW / MIN_CELL_W)));

    let gridCols = 1;
    let rowsNeeded = maxN <= 0 ? 1 : Math.ceil(maxN / gridCols);
    let rowH = bodyH / Math.max(1, rowsNeeded);

    while (rowH < MIN_ROW && gridCols < maxColsByWidth && maxN > 0) {
      gridCols += 1;
      rowsNeeded = Math.ceil(maxN / gridCols);
      rowH = bodyH / Math.max(1, rowsNeeded);
    }

    let scrollOverflow = "hidden";
    if (maxN > 0 && rowH < MIN_ROW) {
      rowH = MIN_ROW;
      scrollOverflow = "auto";
    }

    const cellGap = Math.max(4, Math.min(10, rowH * 0.22));
    const fontSize = Math.max(11, Math.min(14, rowH * 0.48));
    const avatarPx = Math.max(16, Math.min(34, Math.floor(rowH - 8)));
    const headerFont = Math.max(11, Math.min(22, colHeader * 0.46));

    return {
      gridCols,
      rowH,
      cellGap,
      fontSize,
      avatarPx,
      colHeader,
      headerFont,
      isNarrow,
      scrollOverflow,
      bodyH,
      scrollPad,
    };
  }, [stanceListsViewEnabled, stanceListRowsByStance, h, w]);

  const filteredHandlesSet = useMemo(() => {
    const q = normalizeHandleToken(search);
    if (!q) return null;
    const s = new Set();
    for (const a of visibleAccounts) {
      if (normalizeHandleToken(a.handle).includes(q)) s.add(a.handle);
    }
    return s;
  }, [visibleAccounts, search]);

  const searchDropdownResults = useMemo(() => {
    const q = normalizeHandleToken(search);
    if (!q) return [];
    // Results only ever come from the active question's own roster.
    if (accountsProposalId !== activeProposalId) return [];
    const out = [];
    for (const a of visibleAccounts) {
      const hasMatch = normalizeHandleToken(a.handle).includes(q);
      const inBlob =
        (tweetCountByHandle.get(a.handle) || 0) > 0 ||
        Boolean(getStanceForHandle(labels, a.handle)) ||
        Boolean(String(a.stance ?? a.position ?? "").trim());
      if (hasMatch && inBlob) {
        out.push(a.handle);
        if (out.length >= 12) break;
      }
    }
    return out;
  }, [visibleAccounts, search, tweetCountByHandle, labels, accountsProposalId, activeProposalId]);

  // Preload the missing-portrait placeholder once accounts are available. The
  // portraits themselves are requested at graph size by the layout (below) and
  // by draw() for the viewport — never as a bulk list of original files.
  useEffect(() => {
    if (!visibleAccounts.length) return;
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    preloadAvatarUrls([missingSrc], { priority: 0 });
  }, [visibleAccounts]);

  // Build nodes for simulation
  const nodesRef = useRef([]);
  const simRef = useRef(null);
  const avatarCacheRef = useRef(new Map());
  const glowCacheRef = useRef(new Map());
  const drawRef = useRef(() => {});
  // Coalesces bursty redraws (e.g. hundreds of cached avatar `load` events firing
  // in the same frame) into a single repaint per animation frame.
  const drawRafRef = useRef(0);
  // Avatar-load dirty flag: many images may finish in one frame; coalesce to one redraw.
  const avatarGraphDirtyRef = useRef(false);
  const avatarRedrawScheduledRef = useRef(false);
  // True while the user is actively panning/pinching — skips continuous halo RAF,
  // freezes fit, and enables the fast pan-layer blit path.
  const cameraInteractingRef = useRef(false);
  // World-only snapshot (halos, portraits; no screen-space overlay) captured by
  // the first full draw of a camera gesture, with the view it was drawn at and
  // its avatar boxes. Pan, wheel and pinch blit it with an anchored transform.
  const panLayerRef = useRef({
    canvas: null,
    valid: false,
    view: null,
    avatars: [],
    margin: 0,
    dpr: 1,
    cw: 0,
    ch: 0,
    builtAt: 0,
    // Portraits the capture wanted but could not paint as wanted (canonical
    // key → URL): only their load/error can change what the layer shows.
    lacking: new Map(),
    // Throttled re-capture after a relevant load during a gesture.
    refreshTimer: 0,
  });
  /** True while draw() is painting a world-layer capture (records lacking portraits). */
  const layerCaptureActiveRef = useRef(false);
  /** True while the fit is held for selection or filter motion (not recomputed per zoom). */
  const fitHeldForMotionRef = useRef(false);
  /** True while a wheel zoom (rather than a drag or touch) owns the camera interaction. */
  const wheelInteractionRef = useRef(false);
  /** Badges painted in the last full frame: [{ node, circle }] in canvas CSS px. */
  const badgeHitsRef = useRef([]);
  /** Normalized handle of the keyboard-focused avatar (drawn focus ring), or null. */
  const kbFocusHandleRef = useRef(null);
  /** Visible keyboard-focus hint chip; draw() flags when the avatar is off screen. */
  const kbHintRef = useRef(null);
  const canvasRectRef = useRef(null);
  const worldLayerVersionRef = useRef(0);
  const cameraInteractApiRef = useRef({
    begin: () => {},
    end: () => {},
    scheduleDraw: () => {},
    invalidatePanLayer: () => {},
    noteZoomStep: () => {},
    fitForCamera: () => ({ scale: 1, tx: 0, ty: 0 }),
  });

  const camRef = useRef({ scaleMul: 1, panX: 0, panY: 0 });
  const zoomQuietAtRef = useRef(0);
  const zoomQuietTimerRef = useRef(0);
  useEffect(
    () => () => {
      if (zoomQuietTimerRef.current) clearTimeout(zoomQuietTimerRef.current);
    },
    []
  );
  const fitRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const viewRef = useRef({ scale: 1, tx: 0, ty: 0 });
  const isPanningRef = useRef(false);
  const zoomCuePlayedRef = useRef(false);
  const zoomCueRafRef = useRef(0);
  // Async layout settle bookkeeping. While `layoutSettlingRef` is true the graph
  // computes its final positions across animation frames (so the main thread
  // stays responsive and the Stats button opens instantly). Drawing is suppressed
  // during this window so avatars do NOT visibly fly in — they appear once, settled.
  const layoutSettlingRef = useRef(false);
  const settleRafRef = useRef(0);
  /** Cold first-visit settle runs as yielded tasks (utils/yieldedTask). */
  const settleTaskRef = useRef(null);
  /** Stop any settle step still queued, whichever scheduler queued it. */
  function cancelSettleStep() {
    if (settleRafRef.current) {
      cancelAnimationFrame(settleRafRef.current);
      settleRafRef.current = 0;
    }
    if (settleTaskRef.current) {
      settleTaskRef.current.cancel();
      settleTaskRef.current = null;
    }
  }
  /** Filter enter/exit transition engine (imperative; no per-avatar React state). */
  const filterTransitionRef = useRef({
    active: false,
    rafId: 0,
    startedAt: 0,
    entersStartedAt: 0,
    durationMs: 0,
    tierId: "full",
    reducedMotion: false,
    simplifyGlow: false,
    frameCount: 0,
    interrupted: false,
    canceled: false,
    debug: false,
    allowDrawDuringSettle: false,
    haloFrozen: false,
    prevCount: 0,
    nextCount: 0,
    enteringCount: 0,
    exitingCount: 0,
    retainedCount: 0,
    exiting: [],
    entering: new Map(),
  });
  const prevFilterMembershipKeyRef = useRef(null);
  const filterMembershipPrevNodesRef = useRef([]);
  const panStartRef = useRef({ x: 0, y: 0, panX: 0, panY: 0 });
  // Touch gesture state (mobile). Integrates with the same camRef transform used
  // by desktop mouse/wheel — no separate camera system.
  const touchStateRef = useRef({
    mode: "none", // "pan" | "pinch"
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
    startDist: 0,
    startScaleMul: 1,
    midWorldX: 0,
    midWorldY: 0,
    moved: false,
  });
  // Always-latest tap handler so once-mounted native touch listeners can open the
  // correct popup (and honor manual-edit mode) without stale closures.
  const selectAtPointRef = useRef(null);
  // View reset (double-click / double-tap on empty background). One owned
  // animation: every start or cancel takes a new epoch, so a frame queued before
  // a cancel can never move the camera afterwards.
  const viewResetRef = useRef({ rafId: 0, epoch: 0 });
  const lastPointerTapRef = useRef(null);
  const mouseDraggedRef = useRef(false);
  const tapAtPointRef = useRef(null);
  // Selection animation frames reuse a cached static portrait layer (see
  // utils/selectionStaticLayer). Its key includes the world-layer version, which
  // every avatar load, resize or roster change bumps, plus the scene state.
  const selectionStaticCacheRef = useRef(null);
  const selectionStaticCanvasRef = useRef(null);
  const selectionStaticPendingRef = useRef(null);
  // Admin-only selection highlight FX state (enlarge selected + push neighbors).
  const selectionFxRef = useRef({
    handle: null,
    node: null,
    targetScale: 1,
    scale: 1,
    u: 0,
    fromU: 0,
    toU: 0,
    dur: 0,
    startAt: 0,
    rafId: 0,
    displaced: [],
  });
  // Cached fit transform, frozen while the selection FX runs so the whole graph
  // does not visibly rescale as neighbors are nudged.
  const frozenFitRef = useRef(null);

  // Fresh camera for each proposal — never inherit pan/zoom that would shove a
  // sparse galaxy into the bottom-right of the next viewport.
  useEffect(() => {
    camRef.current = defaultUserCamera();
    frozenFitRef.current = null;
  }, [activeProposalId]);
  const labelsRef = useRef({});
  const selectedHandleRef = useRef(null);
  const hoverRef = useRef(null);
  const regionRef = useRef(null);
  const hoverRafScheduledRef = useRef(false);
  const hoverDrawHandleRef = useRef(null);
  const tooltipRef = useRef(null);
  const tooltipHandleRef = useRef(null);
  const tooltipFollowersRef = useRef(null);
  const tooltipAgeRef = useRef(null);
  const tooltipBioRef = useRef(null);
  const tooltipExplanationRef = useRef(null);
  const tooltipExplanationLabelRef = useRef(null);
  const tooltipSelfRef = useRef(null);
  const historyCacheRef = useRef(new Map());
  const historyDelayTimerRef = useRef(0);
  const historyHideTimerRef = useRef(0);
  const historyAbortRef = useRef(null);
  const historyTargetKeyRef = useRef(null);
  const historyPanelHoveredRef = useRef(false);
  const [historyPanel, setHistoryPanel] = useState(null);

  // Escape deselects the selected avatar only when nothing else owns the key:
  // dialogs, menus, the question info / dropdown, search, the hover/history card
  // and text controls handle (and consume) Escape first. Registered on window
  // (after document-level owners) AND checked against open state, so the outcome
  // never depends on listener order.
  useEffect(() => {
    if (!selectedHandle) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== "Escape") return;
      const domOwner =
        typeof document !== "undefined" &&
        Boolean(
          document.querySelector(
            'details.galaxyHeaderNav__topicInfo[open], .galaxyHeaderNav__trigger[aria-expanded="true"], [role="dialog"], [aria-modal="true"]'
          )
        );
      const mayDeselect = escapeMayDeselect({
        defaultPrevented: e.defaultPrevented,
        targetIsTextControl: isTextControl(e.target),
        ownersOpen: [
          domOwner,
          searchOpen,
          adminOptionsOpen,
          profileMenuOpen,
          stanceChoiceOpen,
          showStatsModal,
          showDonateModal,
          haloAvatarOpen,
          deleteAccountOpen,
          Boolean(infoPagePath),
          Boolean(manualUserPickerFor),
          Boolean(historyPanel),
          Boolean(hoverRef.current),
          footerInfoOpen,
        ],
      });
      if (!mayDeselect) return;
      e.preventDefault();
      setSelectedHandle(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    selectedHandle,
    searchOpen,
    adminOptionsOpen,
    profileMenuOpen,
    stanceChoiceOpen,
    showStatsModal,
    showDonateModal,
    haloAvatarOpen,
    deleteAccountOpen,
    infoPagePath,
    manualUserPickerFor,
    historyPanel,
    footerInfoOpen,
  ]);
  const avatarHookedRef = useRef(new WeakSet());
  const stanceZoneCacheRef = useRef(new Map());
  const clusterHaloCacheRef = useRef(new Map());
  const clusterHaloSmoothRef = useRef({});
  const clusterHaloBreathEpochRef = useRef(null);
  const clusterHaloResumeSnapRef = useRef(false);
  const breathingHaloHandlesRef = useRef(new Set());
  const introBandLiftReleasePendingRef = useRef(false);
  labelsRef.current = labels;
  selectedHandleRef.current = selectedHandle;

  // --- Selection highlight FX (enlarge selected + push neighbors into orbit) ---
  // A SelectionTransitions controller owns one incoming layer (the selection) and
  // any outgoing layers (previous selections still shrinking), so switching is
  // smooth in both directions. `fx.handle/node/scale/u/targetScale/displaced`
  // mirror the incoming layer for the draw pass and fit freeze.
  function selectionTransitions() {
    const fx = selectionFxRef.current;
    if (!fx.tr) fx.tr = new SelectionTransitions();
    // Untouched avatars are fixed obstacles for in-flight separation.
    fx.tr.population = nodesRef.current || null;
    return fx.tr;
  }

  function syncSelectionFxMirror() {
    const fx = selectionFxRef.current;
    const tr = selectionTransitions();
    const inc = tr.incoming;
    fx.handle = inc ? inc.node.handle : null;
    fx.node = inc ? inc.node : null;
    fx.u = inc ? inc.u : 0;
    fx.targetScale = inc ? inc.targetScale : 1;
    fx.scale = inc ? tr.scaleOf(inc.node) : 1;
    fx.displaced = inc ? inc.displaced : [];
  }

  function cancelSelectionFxFrame() {
    const fx = selectionFxRef.current;
    if (fx.rafId) {
      cancelAnimationFrame(fx.rafId);
      fx.rafId = 0;
    }
  }

  // Selected avatar grows to `targetSide`; nearby avatars ease outward to leave a
  // round orbit of empty space around it (as the original selection did), with no
  // rendered overlaps and neighbour order kept. Deterministic and pure: offsets
  // are relative to base positions (no drift).
  function computeSelectionDisplacement(node, targetSide = SELECTED_TARGET_SIDE) {
    return computeLocalSelectionDisplacement(nodesRef.current || [], node, {
      selectedSide: Math.max(1, targetSide),
      selectedGap: SELECTED_GAP_PX,
      neighborGap: SELECTION_NEIGHBOR_GAP_PX,
      // Round breathing space: the force-sim collision radius, as the original orbit.
      orbitMultiplier: collisionRadiusMultiplier(1),
    });
  }

  /** Target scale + displacement for `node` (called with base positions in place). */
  function selectionLayerBuilder(node) {
    return () => {
      const nodes = nodesRef.current || [];
      const fit = fitRef.current?.scale || 1;
      const shortSide = Math.min(w || 800, h || 600);
      const selectedTarget = Math.max(node.side || 1, sparseSelectedTargetSide(
        nodes.length, shortSide, fit, SELECTED_TARGET_SIDE, node.side || 1
      ));
      return {
        targetScale: Math.max(1, selectedTarget / Math.max(1, node.side || 1)),
        displaced: computeSelectionDisplacement(node, selectedTarget),
      };
    };
  }

  function selectionTiming() {
    // Size-aware durations (selectionMotion) use on-screen px, so pass the view scale.
    return {
      growMs: SELECTED_FX_GROW_MS,
      shrinkMs: SELECTED_FX_SHRINK_MS,
      worldToScreen: viewRef.current?.scale || 1,
    };
  }

  function selectionFxTick() {
    const fx = selectionFxRef.current;
    fx.rafId = 0;
    const tr = selectionTransitions();
    tr.tick(performance.now());
    syncSelectionFxMirror();
    drawRef.current();
    // Stop scheduling as soon as every layer has settled (no idle animation work).
    if (tr.animating) fx.rafId = requestAnimationFrame(selectionFxTick);
  }

  function ensureSelectionFxRunning() {
    const fx = selectionFxRef.current;
    if (!fx.rafId && selectionTransitions().animating) {
      fx.rafId = requestAnimationFrame(selectionFxTick);
    }
  }

  function beginSelectionGrow(node) {
    // Switching keeps the previous avatar as a shrinking layer (no snap); clicking
    // an avatar that is still shrinking promotes it from its current size. New
    // offsets are always computed from base positions (no drift).
    selectionTransitions().select(node, performance.now(), selectionTiming(), selectionLayerBuilder(node));
    syncSelectionFxMirror();
    ensureSelectionFxRunning();
  }

  // Re-apply the highlight after the layout rebuilds or resizes (common on mobile
  // where the viewport/address bar changes `w`/`h`, which rebuilds the node array
  // and would otherwise drop the enlarge + neighbor orbit). Idempotent: restores
  // any prior displacement first, then recomputes against the current nodes and
  // snaps straight to the grown state (no re-pop). Outgoing layers belong to the
  // old node objects and are dropped here.
  function reapplySelectionFxAfterLayout() {
    cancelSelectionFxFrame();
    const tr = selectionTransitions();
    tr.clear();
    syncSelectionFxMirror();
    const handle = selectedHandleRef.current;
    if (!handle) return;
    if (layoutSettlingRef.current || historyPlaybackRef.current?.active) {
      // Keep `selectedHandle`; the next layout-complete/resize pass re-applies.
      return;
    }
    const nodes = nodesRef.current || [];
    const node = nodes.find((n) => normalizeHandle(n.handle) === normalizeHandle(handle));
    if (!node) return;
    tr.select(node, performance.now(), selectionTiming(), selectionLayerBuilder(node));
    tr.settleIncoming();
    syncSelectionFxMirror();
    drawRef.current();
  }

  function beginSelectionShrink() {
    const tr = selectionTransitions();
    if (!tr.incoming) return;
    tr.deselect(performance.now(), selectionTiming());
    syncSelectionFxMirror();
    ensureSelectionFxRunning();
  }

  function clearSelectionFxImmediate() {
    cancelSelectionFxFrame();
    const tr = selectionTransitions();
    if (tr.active) {
      tr.clear();
      syncSelectionFxMirror();
      drawRef.current();
    }
  }

  // Never leave a selection animation frame scheduled after unmount.
  useEffect(() => () => cancelSelectionFxFrame(), []);

  // A view reset never outlives what it was resetting: selection changes
  // (mouse, touch or keyboard), question/Overview changes, resizes and unmount
  // cancel it (the camera stays where the last applied frame left it).
  useEffect(() => {
    cancelViewReset();
  }, [selectedHandle, activeProposalId, showOverview, w, h]);
  useEffect(() => () => cancelViewReset(), []);

  useEffect(() => {
    // Avoid fighting the playback/settle animations for node positions.
    if (layoutSettlingRef.current || historyPlaybackRef.current?.active) {
      return;
    }
    const norm = (h) => normalizeHandle(h);
    if (selectedHandle) {
      const nodes = nodesRef.current || [];
      const target = norm(selectedHandle);
      const node = nodes.find((n) => norm(n.handle) === target);
      if (node) beginSelectionGrow(node);
      else clearSelectionFxImmediate();
    } else {
      beginSelectionShrink();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedHandle]);

  // (Re)create simulation when size/data/shake changes
  useEffect(() => {
    if (loading || err) return;
    if (stanceListsViewEnabled) {
      if (simRef.current) {
        simRef.current.stop();
        simRef.current = null;
      }
      nodesRef.current = [];
      interruptFilterTransition();
      prevFilterMembershipKeyRef.current = null;
      return;
    }
    if (!visibleAccounts.length) {
      // Empty filter range: drop nodes immediately (no Options filter exit animation).
      interruptFilterTransition();
      if (simRef.current) {
        simRef.current.stop();
        simRef.current = null;
      }
      nodesRef.current = [];
      prevFilterMembershipKeyRef.current = visibleMembershipKey;
      onNodeRosterRebuilt();
      scheduleDraw();
      return;
    }
    if (w < 10 || h < 10) return;

    const base = getBase();
    const baseNoSlash = base.replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const avatarSrc = (a) => resolveAvatarUrlForAccount(a, baseNoSlash, missingSrc);

    const prevNodes = nodesRef.current || [];
    const prevMembership = prevFilterMembershipKeyRef.current;
    const membershipChanged = prevMembership != null && prevMembership !== visibleMembershipKey;
    const isFirstMembership = prevMembership == null;

    // Build nodes: accounts that tweeted about bip110, plus manually stance-labeled accounts
    const nodes = visibleAccounts
      .map((a) => {
        const tweetCount = tweetCountByHandle.get(a.handle) || 0;
        const seedStance = String(a.stance ?? a.position ?? "").trim()
          ? normalizedStance(a.stance ?? a.position)
          : "";
        const hasManualStance = Boolean(getStanceForHandle(labelsRef.current, a.handle) || seedStance);
        return { a, tweetCount, hasManualStance, seedStance };
      })
      .filter(({ tweetCount, hasManualStance }) => tweetCount > 0 || hasManualStance)
      .map(({ a, tweetCount, seedStance }) => {
        const followerInfo = getFollowersFromUser(a);
        const followersForSize = followersForAvatarSize(followerInfo, Boolean(seedStance));
        const side = equalAvatarSizeEnabled ? EQUAL_AVATAR_SIDE : sideFromFollowers(followersForSize);
        const resolvedAvatar = avatarSrc(a);
        const hasStance = Boolean(seedStance);
        if (hasStance && resolvedAvatar === missingSrc && !import.meta.env.PROD) {
          const dbgFields = collectAvatarFieldValues(a);
          console.log("[avatar-missing][stance-node]", {
            handle: normalizeHandle(a.handle),
            matchedAccountKey: String(a.x_user_id || normalizeHandle(a.handle) || ""),
            stance: seedStance,
            avatarFieldsInspected: dbgFields,
            reason: "No avatar_path or known avatar URL fields present",
          });
        }
        return {
          handle: a.handle,
          x_user_id: String(a.x_user_id ?? a.xUserId ?? "").trim() || null,
          seedStance,
          followers: followerInfo.followers,
          followersKnown: a.followers_known !== false,
          bio: String(a.bio ?? "").trim() || null,
          accountCreatedAt: a.accountCreatedAt ?? a.account_created_at ?? null,
          stanceExplanation: a.stance_explanation || null,
          hasUserStanceChange: Boolean(a.hasUserStanceChange),
          side,
          half: side / 2,
          tweetCount,
          avatarUrl: resolvedAvatar,
          x: w / 2 + (Math.random() - 0.5) * w * 0.6,
          y: h / 2 + (Math.random() - 0.5) * h * 0.6,
          vx: 0,
          vy: 0,
        };
      });

    const prevKeys = prevNodes.map(nodeStableKey).filter(Boolean);
    const nextKeys = nodes.map(nodeStableKey).filter(Boolean);
    // Options filter changes (join-date / Plebs / Influencers) update membership
    // instantly — no enter/exit flights. New Stances intro keeps its own animation.
    const runFilterTransition = false;
    if (membershipChanged && !isFirstMembership) {
      interruptFilterTransition();
    }

    if (!isFirstMembership) {
      // Keep retained node positions when possible (resize, equal-size, or filter roster change).
      const prevByKey = new Map();
      for (const n of prevNodes) {
        const k = nodeStableKey(n);
        if (k) prevByKey.set(k, n);
      }
      for (const n of nodes) {
        const prev = prevByKey.get(nodeStableKey(n));
        if (prev) {
          n.x = prev.x;
          n.y = prev.y;
          n.vx = 0;
          n.vy = 0;
        }
      }
    }
    // Retain key diffs for layout seeding below (retained roster stability).
    const membershipDiff = diffAccountKeySets(prevKeys, nextKeys);
    prevFilterMembershipKeyRef.current = visibleMembershipKey;
    filterMembershipPrevNodesRef.current = nodes;

    if (useInfluenceLayout && !equalAvatarSizeEnabled) {
      const regionsPreview = computeStanceRegions(nodes, labelsRef.current, w);
      const previewCenterX = regionsPreview
        ? (d) => regionsPreview.stanceCenterX[getNodeStance(d, labelsRef.current)] ?? w / 2
        : () => w / 2;
      for (const n of nodes) {
        seedInfluenceLayoutPosition(n, previewCenterX(n), h);
      }
    }

    nodesRef.current = nodes;
    onNodeRosterRebuilt();
    hoverDrawHandleRef.current = null;

    if (useInfluenceLayout && !equalAvatarSizeEnabled) {
      breathingHaloHandlesRef.current = selectTopBreathingHaloHandles(
        nodes,
        (n) => getNodeStance(n, labelsRef.current)
      );
    } else {
      breathingHaloHandlesRef.current = new Set();
    }

    // Portraits are requested by draw() for the nodes it projects into the live
    // viewport (plus a small ring), at the size it paints them — not here for the
    // whole roster on an assumed fit. Only the shared placeholder is primed.
    const hooked = avatarHookedRef.current;
    // Exception: with the camera at its default fit the whole scene is the
    // viewport, so the largest nodes' smallest thumbnails can start while the
    // layout settles (they also stand in for any larger size draw() wants).
    // Zoomed or panned (e.g. a filter change mid-zoom): draw() decides alone.
    const cam = camRef.current;
    if (cam.scaleMul === 1 && cam.panX === 0 && cam.panY === 0) {
      [...nodes]
        .filter((n) => n.avatarUrl)
        .sort((a, b) => (b.side || 0) - (a.side || 0))
        .slice(0, SETTLE_PRIME_COUNT)
        .forEach((n) => {
          const url = resolveDrawAvatarUrl(n);
          if (hasAvatarThumbs(url)) getGraphAvatar(avatarVariantUrl(url, 64), 15);
        });
    }
    const missingImg = getAvatarPrioritized(missingSrc, 0);
    if (!hooked.has(missingImg)) {
      hooked.add(missingImg);
      missingImg.addEventListener("load", () => {
        notifyAvatarLoaded(missingImg);
      });
    }
    // Stop old sim
    if (simRef.current) simRef.current.stop();

    // "Equal avatar size" mode: skip the force simulation entirely and pack the
    // avatars into a screen-filling grid (uniform size, per-stance columns). The
    // starfield background, fit, and zoom/pan pipeline are all preserved by draw().
    if (equalAvatarSizeEnabled) {
      cancelSettleStep();
      layoutSettlingRef.current = false;
      simRef.current = null;
      regionRef.current = layoutEqualSizeGrid(nodes, labelsRef.current, w, h);
      invalidatePanLayer();
      if (runFilterTransition) {
        armFilterEnterAnimations(nodes, labelsRef.current);
        scheduleDraw();
      } else {
        draw();
        reapplySelectionFxAfterLayout();
        tryStartNewStancesIntro();
      }
      return () => {};
    }

    // Proportional stance regions (weight = sum sqrt(followers) per stance)
    const regions = computeStanceRegions(nodes, labelsRef.current, w);
    regionRef.current = regions;

    const stanceCenterX = regions
      ? (d) => regions.stanceCenterX[getNodeStance(d, labelsRef.current)] ?? w / 2
      : () => w / 2;

    const influenceBounds = useInfluenceLayout
      ? computeFollowerInfluenceBounds(nodes)
      : null;
    const getNodeInfluence = (d) =>
      influenceBounds
        ? followerInfluence(d.followers ?? 0, influenceBounds.minLog, influenceBounds.maxLog)
        : 0;
    const baseAnchorStrength = plebsMode
      ? (isFirefoxBrowser ? 0.01 : 0.013)
      : (isFirefoxBrowser ? 0.012 : 0.016);
    const anchorStrength = useInfluenceLayout
      ? baseAnchorStrength * INFLUENCE_LAYOUT_STANCE_ANCHOR_MUL
      : baseAnchorStrength;

    const sim = forceSimulation(nodes)
      .alpha(1)
      .alphaDecay(0.08)
      .velocityDecay(0.4)
      .force("center", forceCenter(w / 2, h / 2))
      // Plebs mode uses denser per-stance blobs by relaxing hard X bounds and using slightly stronger packing.
      .force("stanceX", forceX(stanceCenterX).strength(plebsMode ? 0.075 : 0.11))
      .force("stanceAnchor", forceStanceAnchor(regionRef, labelsRef, anchorStrength))
      .force("stanceBounds", plebsMode ? null : forceStanceBounds(regionRef, labelsRef, 0.07))
      .force("pullY", forceY(h / 2).strength(plebsMode ? 0.06 : 0.03))
      .force("charge", forceManyBody().strength(plebsMode ? -6 : -4))
      .force(
        "collide",
        forceCollide((d) => {
          const base = Math.sqrt(2) * d.half + 0.6;
          if (!useInfluenceLayout || !influenceBounds) return base;
          const inf = getNodeInfluence(d);
          return base * collisionRadiusMultiplier(inf);
        }).iterations(plebsMode ? 3 : 2)
      );

    if (useInfluenceLayout) {
      sim.force(
        "influenceCenter",
        createForceInfluenceCenterBias(
          () => regionRef.current,
          () => labelsRef.current,
          (node, labelsMap) => getNodeStance(node, labelsMap),
          getNodeInfluence,
          h
        )
      );
    } else {
      sim.force("influenceCenter", null);
    }

    simRef.current = sim;
    sim.stop(); // static layout: we compute final positions once, then never move

    sim.on("tick", () => {
      draw();
      if (sim.alpha() < 0.01) sim.stop();
    });

    // Fast path: restore the previously settled positions from cache so the graph
    // appears in its FINAL layout immediately on reload — no simulation at all.
    const layoutSig = computeLayoutSignature(
      nodes,
      labelsRef.current,
      w,
      h,
      plebsMode,
      equalAvatarSizeEnabled
    );
    // A private (admin-only) question never reads or writes the shared, global
    // layout cache: its participants' handles and positions stay in memory only.
    const layoutCacheAllowed = !privateProposalIdsRef.current.has(activeProposalIdRef.current);
    const cachedPos = layoutCacheAllowed ? loadLayoutPositions(layoutSig) : null;
    const restored = cachedPos ? applyLayoutPositions(nodes, cachedPos) : 0;
    const cacheHit = nodes.length > 0 && restored >= Math.floor(nodes.length * 0.8);

    // Cancel any settle still in flight from a previous effect run so we never
    // have two simulations driving the same nodes at once.
    cancelSettleStep();

    if (cacheHit) {
      // Previously settled positions restored from cache: paint the final layout
      // immediately. No simulation, no delay.
      layoutSettlingRef.current = false;
      invalidatePanLayer();
      if (runFilterTransition) {
        armFilterEnterAnimations(nodes, labelsRef.current);
        scheduleDraw();
      } else {
        draw();
        reapplySelectionFxAfterLayout();
        tryStartNewStancesIntro();
      }
      return () => {
        sim.stop();
      };
    }

    // Cache miss (first visit / resize / roster or stance change): seed each node
    // near its stance region so the layout converges quickly, then compute the
    // FINAL positions across animation frames. Drawing is suppressed until the
    // layout has fully settled, so avatars appear ONCE in their final spots (no
    // fly-in). Because the work is time-sliced, the main thread stays responsive
    // and UI like the Stats button opens instantly instead of freezing.
    // Filter transitions are an exception: exits animate immediately and drawing
    // stays enabled via filterTransitionRef.allowDrawDuringSettle.
    for (const n of nodes) {
      const key = nodeStableKey(n);
      // Preserve settled positions for accounts that remain visible across filter changes.
      const retained = membershipDiff.retained.includes(key);
      if (retained) {
        n.vx = 0;
        n.vy = 0;
        continue;
      }
      if (useInfluenceLayout) {
        seedInfluenceLayoutPosition(n, stanceCenterX(n), h);
      } else {
        n.x = stanceCenterX(n) + (Math.random() - 0.5) * 60;
        n.y = h / 2 + (Math.random() - 0.5) * Math.min(h * 0.5, 400);
        n.vx = 0;
        n.vy = 0;
      }
    }
    sim.alpha(1);
    layoutSettlingRef.current = !runFilterTransition;

    const TOTAL_TICKS = runFilterTransition ? 90 : 180;
    let ticksDone = 0;
    // The cold settle paints nothing until done, so it need not wait for frames:
    // yielded tasks (input and rendering still run between chunks) finish it
    // sooner. Filter transitions animate and keep frame-paced chunks.
    const scheduleChunk = (fn) => {
      if (runFilterTransition) settleRafRef.current = requestAnimationFrame(fn);
      else settleTaskRef.current = scheduleYieldedTask(fn);
    };
    const settleChunk = () => {
      settleRafRef.current = 0;
      settleTaskRef.current = null;
      const budgetEnd = performance.now() + 8; // ~8ms per chunk keeps the UI responsive
      while (ticksDone < TOTAL_TICKS && performance.now() < budgetEnd) {
        sim.tick();
        ticksDone++;
      }
      if (ticksDone < TOTAL_TICKS) {
        scheduleChunk(settleChunk);
        if (runFilterTransition) scheduleDraw();
        return;
      }
      if (!plebsMode) {
        normalizeIslandEdgeGaps(nodes, labelsRef.current, Math.max(16, (regions?.gapPx || 12) * 0.85), 0.5);
      }
      sim.stop();
      if (layoutCacheAllowed) saveLayoutPositions(layoutSig, nodes);
      settleRafRef.current = 0;
      layoutSettlingRef.current = false;
      invalidatePanLayer();
      if (runFilterTransition) {
        armFilterEnterAnimations(nodes, labelsRef.current);
        scheduleDraw();
      } else {
        draw(); // single paint of the fully-settled layout
        reapplySelectionFxAfterLayout();
        tryStartNewStancesIntro();
      }
    };
    scheduleChunk(settleChunk);

    return () => {
      cancelSettleStep();
      layoutSettlingRef.current = false;
      sim.stop();
    };

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, err, visibleMembershipKey, w, h, plebsMode, equalAvatarSizeEnabled, stanceListsViewEnabled, useInfluenceLayout]);

  // Filter transition RAF must not leak across unmount or get killed by layout rebuilds.
  useEffect(() => {
    return () => {
      stopFilterTransitionRaf();
      clearFilterTransitionState();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // On resize: recompute stance regions and update forces
  useEffect(() => {
    if (stanceListsViewEnabled) return;
    const sim = simRef.current;
    const nodes = nodesRef.current;
    if (!sim || !nodes || nodes.length === 0) return;
    const regions = computeStanceRegions(nodes, labelsRef.current, w);
    regionRef.current = regions;
    const stanceCenterX = regions
      ? (d) => regions.stanceCenterX[getNodeStance(d, labelsRef.current)] ?? w / 2
      : () => w / 2;
    sim.force("center", forceCenter(w / 2, h / 2));
    sim.force("stanceX", forceX(stanceCenterX).strength(0.11));
    sim.force("pullY", forceY(h / 2).strength(0.03));
    normalizeIslandEdgeGaps(nodes, labelsRef.current, Math.max(16, (regions?.gapPx || 12) * 0.85), 0.4);
    drawRef.current();
    reapplySelectionFxAfterLayout();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, h, stanceListsViewEnabled]);

  // On stance change: recompute regions, update forces, run short reflow then stop (keeps layout static, no lag)
  useEffect(() => {
    labelsRef.current = labels;
    const sim = simRef.current;
    const nodes = nodesRef.current;
    // Equal-size grid mode: re-pack the grid so nodes move to their new stance
    // column when a stance changes (no force sim involved).
    if (equalAvatarSizeEnabled) {
      if (nodes && nodes.length > 0) {
        regionRef.current = layoutEqualSizeGrid(nodes, labels, w, h);
      }
      draw();
      return;
    }
    if (!sim || !nodes || nodes.length === 0) {
      draw();
      return;
    }
    // The initial layout is still computing (it already uses the current labels).
    // Don't start a competing settle; the mount effect will paint when done.
    if (layoutSettlingRef.current) return;

    const regions = computeStanceRegions(nodes, labels, w);
    regionRef.current = regions;
    const stanceCenterX = regions
      ? (d) => regions.stanceCenterX[getNodeStance(d, labels)] ?? w / 2
      : () => w / 2;
    sim.force("stanceX", forceX(stanceCenterX).strength(0.11));

    // Reflow after a stance change across animation frames (no fly-in: drawing is
    // suppressed until the reflow settles, then painted once).
    cancelSettleStep();
    sim.alpha(0.8);
    layoutSettlingRef.current = true;
    const TOTAL_TICKS = 90;
    let ticksDone = 0;
    const settleChunk = () => {
      const budgetEnd = performance.now() + 8;
      while (ticksDone < TOTAL_TICKS && performance.now() < budgetEnd) {
        sim.tick();
        ticksDone++;
      }
      if (ticksDone < TOTAL_TICKS) {
        settleRafRef.current = requestAnimationFrame(settleChunk);
        return;
      }
      normalizeIslandEdgeGaps(nodes, labels, Math.max(16, (regions?.gapPx || 12) * 0.85), 0.5);
      sim.stop();
      settleRafRef.current = 0;
      layoutSettlingRef.current = false;
      draw();
    };
    settleRafRef.current = requestAnimationFrame(settleChunk);

    return () => {
      cancelSettleStep();
      layoutSettlingRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labels]);

  // The canvas stays mounted across question switches: before the browser paints
  // the switch commit, wipe the previous question's pixels so they never show
  // under the new title (draw() also refuses to paint an unowned scene).
  useLayoutEffect(() => {
    if (sceneOwnedByActiveQuestion()) return;
    clearCanvasNow();
    // Every other source-owned overlay goes before paint too: the new-stances
    // intro (flight DOM, staging panel, heading, aria labels, intro canvas) and
    // the imperative hover tooltip / history card. Landed arrivals stay seen,
    // the rest stay unseen (interruptNewStancesIntro).
    const intro = newStancesIntroRef.current;
    if (intro.active && (showOverview || intro.proposalId !== activeProposalId)) interruptNewStancesIntro();
    const introCanvas = introCanvasRef.current;
    const ictx = introCanvas?.getContext?.("2d");
    if (introCanvas && ictx) clearCanvasBitmap(ictx, introCanvas);
    forceClearHoverUi();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- helpers only touch refs / reset state
  }, [activeProposalId, showOverview]);

  // Leaving a galaxy (another question or the overview) cancels its pending fetch
  // and interrupts its running intro without marking anything seen.
  useEffect(() => {
    const pending = introFetchRef.current;
    if (pending.controller && (showOverview || pending.proposalId !== activeProposalId)) {
      pending.controller.abort();
      // Free that galaxy now so a quick return can fetch again; the stale request's
      // own later release is a no-op (token no longer current).
      releaseIntroSessionLock(pending.proposalId, pending.lockToken);
      introFetchRef.current = { proposalId: "", controller: null, lockToken: null };
    }
    const intro = newStancesIntroRef.current;
    if (intro.active && (showOverview || intro.proposalId !== activeProposalId)) {
      interruptNewStancesIntro();
    }
    // Outgoing question's selection, hover/history and selection animation layers
    // end here; they can never be shown or hit under the destination question.
    if (lastSceneQuestionRef.current !== null && lastSceneQuestionRef.current !== activeProposalId) {
      clearSelectionFxImmediate();
      forceClearHoverUi();
      setSelectedHandle(null);
      badgeHitsRef.current = [];
      kbFocusHandleRef.current = null;
    }
    lastSceneQuestionRef.current = activeProposalId;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- interruptNewStancesIntro declared later
  }, [activeProposalId, showOverview]);

  useEffect(() => {
    if (loading || err || layoutSettlingRef.current) return;
    if (stanceListsViewEnabled || !nodesRef.current?.length) return;
    tryStartNewStancesIntro();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me, loading, err]);

  useEffect(() => {
    refreshIntroStagingPositions();
    if (newStancesIntroRef.current.active) scheduleDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w, h, headerHeightPx]);

  useEffect(() => {
    // Explanation badges are paint-only; account metadata changes must not
    // rebuild the layout, but must discard a cached pre-edit bitmap.
    invalidatePanLayer();
    draw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedHandle, accountByHandle]);

  useEffect(() => {
    const intro = newStancesIntroRef.current;
    return () => {
      if (zoomCueRafRef.current) cancelAnimationFrame(zoomCueRafRef.current);
      if (drawRafRef.current) cancelAnimationFrame(drawRafRef.current);
      cancelSettleStep();
      if (intro?.rafId) cancelAnimationFrame(intro.rafId);
      if (intro) {
        intro.rafId = 0;
        intro.active = false;
      }
    };
  }, []);

  useEffect(() => {
    if (zoomCuePlayedRef.current) return;
    if (loading || err) return;
    if (stanceListsViewEnabled) return;
    if (!visibleAccounts.length || w < 10 || h < 10) return;

    zoomCuePlayedRef.current = true;
    const baselinePanX = Number.isFinite(camRef.current.panX) ? camRef.current.panX : 0;
    const baselinePanY = Number.isFinite(camRef.current.panY) ? camRef.current.panY : 0;
    const baseline = Number.isFinite(camRef.current.scaleMul) && camRef.current.scaleMul > 0
      ? camRef.current.scaleMul
      : 1;
    const zoomOutMul = baseline * 0.96; // subtle ~4% zoom-out cue
    const startDelayMs = 180;
    const durationMs = 560;
    const startAt = performance.now() + startDelayMs;
    const centerX = w / 2;
    const centerY = h / 2;
    const fitAtStart = fitRef.current || { scale: 1, tx: 0, ty: 0 };
    const viewAtStart = viewRef.current || {
      scale: fitAtStart.scale * baseline,
      tx: fitAtStart.tx + baselinePanX,
      ty: fitAtStart.ty + baselinePanY,
    };
    const worldAnchorX = (centerX - viewAtStart.tx) / (viewAtStart.scale || 1);
    const worldAnchorY = (centerY - viewAtStart.ty) / (viewAtStart.scale || 1);

    const step = (now) => {
      if (now < startAt) {
        zoomCueRafRef.current = requestAnimationFrame(step);
        return;
      }
      const t = Math.min(1, (now - startAt) / durationMs);
      // 0 -> 1 -> 0 curve so we zoom out then return smoothly.
      const wave = Math.sin(Math.PI * t);
      const nextScaleMul = baseline - (baseline - zoomOutMul) * wave;
      const fit = fitRef.current || fitAtStart;
      const nextWorldScale = (fit.scale || 1) * nextScaleMul;
      const nextPanX = centerX - fit.tx - worldAnchorX * nextWorldScale;
      const nextPanY = centerY - fit.ty - worldAnchorY * nextWorldScale;
      camRef.current = { ...camRef.current, scaleMul: nextScaleMul, panX: nextPanX, panY: nextPanY };
      drawRef.current();
      if (t < 1) {
        zoomCueRafRef.current = requestAnimationFrame(step);
      } else {
        camRef.current = { ...camRef.current, scaleMul: baseline, panX: baselinePanX, panY: baselinePanY };
        drawRef.current();
        zoomCueRafRef.current = 0;
      }
    };

    zoomCueRafRef.current = requestAnimationFrame(step);
    return () => {
      if (zoomCueRafRef.current) cancelAnimationFrame(zoomCueRafRef.current);
      zoomCueRafRef.current = 0;
    };
  }, [loading, err, visibleAccounts.length, w, h, stanceListsViewEnabled]);

  useEffect(() => {
    function onKeyDown(e) {
      if (e.key !== "Escape") return;
      if (!hoverRef.current && !historyPanel) return;
      forceClearHoverUi();
      drawRef.current?.();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- forceClearHoverUi declared later
  }, [historyPanel]);

  useEffect(
    () => () => {
      clearHistoryDelayTimer();
      clearHistoryHideTimer();
      abortHistoryFetch();
    },
    []
  );

  function clearHistoryDelayTimer() {
    if (historyDelayTimerRef.current) {
      window.clearTimeout(historyDelayTimerRef.current);
      historyDelayTimerRef.current = 0;
    }
  }

  function clearHistoryHideTimer() {
    if (historyHideTimerRef.current) {
      window.clearTimeout(historyHideTimerRef.current);
      historyHideTimerRef.current = 0;
    }
  }

  function abortHistoryFetch() {
    if (historyAbortRef.current) {
      historyAbortRef.current.abort();
      historyAbortRef.current = null;
    }
  }

  function forceClearHoverUi() {
    clearHistoryDelayTimer();
    clearHistoryHideTimer();
    abortHistoryFetch();
    historyTargetKeyRef.current = null;
    historyPanelHoveredRef.current = false;
    setHistoryPanel(null);
    const tip = tooltipRef.current;
    if (tip) tip.style.display = "none";
    hoverRef.current = null;
    hoverDrawHandleRef.current = null;
  }

  function scheduleHideHoverAndHistory() {
    clearHistoryHideTimer();
    historyHideTimerRef.current = window.setTimeout(() => {
      if (historyPanelHoveredRef.current) return;
      forceClearHoverUi();
      drawRef.current?.();
    }, 120);
  }

  function positionHistoryPanelUnderTooltip(handle) {
    const tip = tooltipRef.current;
    const wrap = tip?.parentElement;
    if (!tip || !wrap || tip.style.display === "none") return null;
    const tipRect = tip.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    const width = tip.offsetWidth || 220;
    let left = tipRect.left - wrapRect.left;
    let top = tipRect.bottom - wrapRect.top + 7;
    left = clamp(left, 8, Math.max(8, wrapRect.width - width - 8));
    top = clamp(top, 8, Math.max(8, wrapRect.height - 40));
    return { handle, left, top, width };
  }

  async function openHistoryPanelForHover(hover) {
    if (!canViewAvatarStanceHistoryRef.current) return;
    if (!hover?.handle) return;
    const key = historyCacheKey({ xUserId: hover.xUserId, handle: hover.handle });
    if (!key) return;
    if (normalizeHandle(hoverRef.current?.handle) !== normalizeHandle(hover.handle)) return;

    const placed = positionHistoryPanelUnderTooltip(hover.handle);
    if (!placed) return;

    const cached = historyCacheRef.current.get(key);
    if (cached) {
      setHistoryPanel({
        ...placed,
        loading: false,
        view: buildHistoryPanelView(cached, hover.stance, stanceLabels(activeProposalRef.current)),
      });
      return;
    }

    setHistoryPanel({ ...placed, loading: true, view: null });
    abortHistoryFetch();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    try {
      const events = await fetchAvatarStanceHistory({
        apiBase: API_BASE,
        handle: hover.handle,
        xUserId: hover.xUserId,
        proposalId: activeProposalId,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (normalizeHandle(hoverRef.current?.handle) !== normalizeHandle(hover.handle)) return;
      historyCacheRef.current.set(key, events);
      const again = positionHistoryPanelUnderTooltip(hover.handle);
      if (!again) return;
      setHistoryPanel({
        ...again,
        loading: false,
        view: buildHistoryPanelView(events, hover.stance, stanceLabels(activeProposalRef.current)),
      });
    } catch {
      if (controller.signal.aborted) return;
      if (normalizeHandle(hoverRef.current?.handle) !== normalizeHandle(hover.handle)) return;
      const again = positionHistoryPanelUnderTooltip(hover.handle);
      if (!again) return;
      setHistoryPanel({
        ...again,
        loading: false,
        view: buildHistoryPanelView([], hover.stance, stanceLabels(activeProposalRef.current)),
      });
    } finally {
      if (historyAbortRef.current === controller) historyAbortRef.current = null;
    }
  }

  function syncHistoryHoverDelay(nextHover) {
    if (!canViewAvatarStanceHistoryRef.current) {
      clearHistoryDelayTimer();
      abortHistoryFetch();
      if (historyPanelHoveredRef.current) return;
      setHistoryPanel(null);
      historyTargetKeyRef.current = null;
      return;
    }
    const key = historyCacheKey({ xUserId: nextHover.xUserId, handle: nextHover.handle });
    if (!key) {
      clearHistoryDelayTimer();
      abortHistoryFetch();
      setHistoryPanel(null);
      historyTargetKeyRef.current = null;
      return;
    }

    if (historyTargetKeyRef.current === key) return;

    clearHistoryDelayTimer();
    abortHistoryFetch();
    historyTargetKeyRef.current = key;
    setHistoryPanel(null);
    historyDelayTimerRef.current = window.setTimeout(() => {
      historyDelayTimerRef.current = 0;
      const current = hoverRef.current;
      if (!current?.handle) return;
      if (!canViewAvatarStanceHistoryRef.current) return;
      if (historyCacheKey({ xUserId: current.xUserId, handle: current.handle }) !== key) return;
      openHistoryPanelForHover(current);
    }, 700);
  }

  function updateHoverOverlay(nextHover) {
    const tip = tooltipRef.current;
    if (!tip) return;
    if (!nextHover) {
      scheduleHideHoverAndHistory();
      return;
    }
    clearHistoryHideTimer();
    const left = clamp(nextHover.x + 12, 8, Math.max(8, w - 260));
    const top = clamp(nextHover.y + 12, 8, Math.max(8, h - 160));
    tip.style.display = "block";
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    const isSelfHover = safeLower(nextHover.handle) === meHandleLower;
    if (tooltipHandleRef.current) tooltipHandleRef.current.textContent = `@${nextHover.handle}`;
    if (tooltipFollowersRef.current) {
      tooltipFollowersRef.current.textContent = `followers: ${followersDisplay(nextHover.followers, nextHover.followersKnown)}`;
    }
    const joinDate = formatXJoinDate(nextHover.accountCreatedAt);
    if (tooltipAgeRef.current) {
      tooltipAgeRef.current.style.display = joinDate ? "block" : "none";
      tooltipAgeRef.current.textContent = joinDate;
    }
    const bio = String(nextHover.bio ?? "").trim();
    if (tooltipBioRef.current) {
      tooltipBioRef.current.style.display = bio ? "block" : "none";
      tooltipBioRef.current.textContent = bio;
    }
    const explanationSnippet = snippetStanceExplanation(
      nextHover.stanceExplanation?.tweet_text,
      160
    );
    if (tooltipExplanationLabelRef.current) {
      tooltipExplanationLabelRef.current.style.display = explanationSnippet ? "block" : "none";
    }
    if (tooltipExplanationRef.current) {
      tooltipExplanationRef.current.style.display = explanationSnippet ? "block" : "none";
      tooltipExplanationRef.current.textContent = explanationSnippet;
    }
    if (tooltipSelfRef.current) {
      tooltipSelfRef.current.style.display = isSelfHover ? "inline-block" : "none";
    }
    syncHistoryHoverDelay(nextHover);
  }

  // Drawing
  // Batches redraw requests to at most one per frame. Use this (instead of
  // calling draw() directly) for events that can fire in large bursts, such as
  // cached avatar images all resolving their `load` handlers at once — and for
  // pointermove pan/pinch so we never draw more than once per animation frame.
  // Repaint once a pending identity check settles (the scene was not owned meanwhile).
  useEffect(() => {
    if (!identityCheckPending) scheduleDraw();
  }, [identityCheckPending]);

  function scheduleDraw() {
    if (drawRafRef.current) return;
    drawRafRef.current = requestAnimationFrame(() => {
      drawRafRef.current = 0;
      drawRef.current();
    });
  }

  function stopFilterTransitionRaf() {
    const ft = filterTransitionRef.current;
    if (ft.rafId) {
      cancelAnimationFrame(ft.rafId);
      ft.rafId = 0;
    }
  }

  function logFilterTransitionDebug(extra = {}) {
    const ft = filterTransitionRef.current;
    if (!ft.debug) return;
    console.info(
      formatFilterTransitionDebug({
        previousVisibleCount: ft.prevCount,
        nextVisibleCount: ft.nextCount,
        enteringCount: ft.enteringCount,
        exitingCount: ft.exitingCount,
        retainedCount: ft.retainedCount,
        tier: ft.tierId,
        transitionDurationMs: ft.durationMs,
        animationFrames: ft.frameCount,
        canceled: ft.canceled,
        interrupted: ft.interrupted,
        finalSimulationNodeCount: (nodesRef.current || []).length,
        exitingRemoved: ft.exiting.length === 0 || !ft.active,
        ...extra,
      })
    );
  }

  function clearFilterTransitionState() {
    const ft = filterTransitionRef.current;
    stopFilterTransitionRaf();
    ft.active = false;
    ft.allowDrawDuringSettle = false;
    ft.haloFrozen = false;
    ft.entersStartedAt = 0;
    ft.exiting = [];
    ft.entering = new Map();
  }

  function interruptFilterTransition() {
    const ft = filterTransitionRef.current;
    if (!ft.active && ft.exiting.length === 0 && ft.entering.size === 0) return;
    ft.interrupted = true;
    ft.canceled = true;
    logFilterTransitionDebug();
    const now = performance.now();
    if (ft.entersStartedAt > 0) {
      const elapsed = now - ft.entersStartedAt;
      for (const n of nodesRef.current || []) {
        const key = nodeStableKey(n);
        const ent = ft.entering.get(key);
        if (!ent) continue;
        const sample = sampleEnterMotion({
          elapsedMs: elapsed,
          delayMs: ent.delayMs,
          durationMs: ent.durationMs,
          startX: ent.startX,
          startY: ent.startY,
          targetX: n.x,
          targetY: n.y,
          startScale: ent.startScale,
          reducedMotion: ft.reducedMotion,
        });
        n.x = sample.x;
        n.y = sample.y;
        n.vx = 0;
        n.vy = 0;
      }
    }
    clearFilterTransitionState();
  }

  function filterTransitionTick() {
    const ft = filterTransitionRef.current;
    if (!ft.active) return;
    ft.rafId = 0;
    ft.frameCount += 1;
    const now = performance.now();
    let exitsDone = true;
    const nextExiting = [];
    for (const item of ft.exiting) {
      const sample = sampleExitMotion({
        elapsedMs: now - ft.startedAt,
        delayMs: item.delayMs,
        durationMs: item.durationMs,
        startX: item.startX,
        startY: item.startY,
        driftX: item.driftX,
        driftY: item.driftY,
        endScale: item.endScale,
        reducedMotion: ft.reducedMotion,
      });
      item.opacity = sample.opacity;
      item.scale = sample.scale;
      item.x = sample.x;
      item.y = sample.y;
      item.progress = sample.t;
      if (!sample.done) {
        exitsDone = false;
        nextExiting.push(item);
      }
    }
    ft.exiting = nextExiting;

    let entersDone = true;
    if (ft.entersStartedAt > 0) {
      const elapsed = now - ft.entersStartedAt;
      for (const [, ent] of ft.entering) {
        const sample = sampleEnterMotion({
          elapsedMs: elapsed,
          delayMs: ent.delayMs,
          durationMs: ent.durationMs,
          startX: ent.startX,
          startY: ent.startY,
          targetX: ent.targetX,
          targetY: ent.targetY,
          startScale: ent.startScale,
          reducedMotion: ft.reducedMotion,
        });
        ent.progress = sample.t;
        ent.opacity = sample.opacity;
        ent.scale = sample.scale;
        ent.x = sample.x;
        ent.y = sample.y;
        if (!sample.done) entersDone = false;
        else {
          ent.opacity = 1;
          ent.scale = 1;
          ent.progress = 1;
        }
      }
    } else {
      entersDone = ft.entering.size === 0;
    }

    const timedOut = now - ft.startedAt >= ft.durationMs + 48;
    scheduleDraw();
    if ((exitsDone && entersDone && ft.entersStartedAt > 0) || (exitsDone && ft.entering.size === 0) || timedOut) {
      ft.exiting = [];
      ft.entering = new Map();
      ft.active = false;
      ft.allowDrawDuringSettle = false;
      ft.haloFrozen = false;
      clusterHaloResumeSnapRef.current = true;
      logFilterTransitionDebug({ exitingRemoved: true });
      scheduleDraw();
      return;
    }
    ft.rafId = requestAnimationFrame(filterTransitionTick);
  }

  function armFilterEnterAnimations(nodes, labelsMap) {
    const ft = filterTransitionRef.current;
    if (!ft.active || ft.entering.size === 0) {
      if (ft.active && ft.exiting.length === 0) {
        ft.active = false;
        ft.allowDrawDuringSettle = false;
      }
      return;
    }
    const retainedForBounds = nodes.filter((n) => !ft.entering.has(nodeStableKey(n)));
    const bounds = computeStanceClusterBounds(retainedForBounds.length ? retainedForBounds : nodes, (n) =>
      getNodeStance(n, labelsMap)
    );
    let idx = 0;
    for (const n of nodes) {
      const key = nodeStableKey(n);
      const ent = ft.entering.get(key);
      if (!ent) continue;
      const stance = getNodeStance(n, labelsMap);
      const staging = enterStagingPosition({
        stance,
        key,
        targetX: n.x,
        targetY: n.y,
        bounds: bounds[String(stance || "neutral").toLowerCase()] || null,
      });
      ent.startX = staging.x;
      ent.startY = staging.y;
      ent.targetX = n.x;
      ent.targetY = n.y;
      ent.delayMs = staggerDelayMs(idx, {
        staggerMs: ent.staggerMs,
        maxStaggerMs: ent.maxStaggerMs,
      });
      idx += 1;
    }
    ft.entersStartedAt = performance.now();
    if (!ft.rafId) ft.rafId = requestAnimationFrame(filterTransitionTick);
  }

  function beginFilterMembershipTransition(opts) {
    const { prevNodes, nextNodes, diff, labelsMap, reducedMotion, debug } = opts;
    if (!diff.changedCount) return false;

    if (newStancesIntroRef.current?.active) {
      interruptNewStancesIntro();
    }

    interruptFilterTransition();

    const tier = selectFilterTransitionTier(diff.changedCount, reducedMotion);
    const durationMs = transitionTotalDurationMs(diff.entering.length, diff.exiting.length, tier);
    const prevByKey = new Map();
    for (const n of prevNodes || []) {
      const k = nodeStableKey(n);
      if (k) prevByKey.set(k, n);
    }

    if (hoverRef.current) {
      const hoverNorm = normalizeHandle(hoverRef.current.handle);
      const hoverGone = diff.exiting.some((k) => {
        const n = prevByKey.get(k);
        return n && normalizeHandle(n.handle) === hoverNorm;
      });
      if (hoverGone) {
        hoverRef.current = null;
        hoverDrawHandleRef.current = null;
        updateHoverOverlay(null);
      }
    }
    if (selectedHandleRef.current) {
      const selNorm = normalizeHandle(selectedHandleRef.current);
      const selGone = diff.exiting.some((k) => {
        const n = prevByKey.get(k);
        return n && normalizeHandle(n.handle) === selNorm;
      });
      if (selGone) setSelectedHandle(null);
    }

    const exiting = [];
    diff.exiting.forEach((key, i) => {
      const n = prevByKey.get(key);
      if (!n) return;
      const stance = getNodeStance(n, labelsMap);
      const drift = exitDriftDelta(stance, key, tier.driftPx);
      exiting.push({
        key,
        handle: n.handle,
        x_user_id: n.x_user_id,
        side: n.side,
        half: n.half,
        avatarUrl: n.avatarUrl,
        tweetCount: n.tweetCount,
        seedStance: n.seedStance,
        followers: n.followers,
        bio: n.bio,
        accountCreatedAt: n.accountCreatedAt,
        startX: n.x,
        startY: n.y,
        x: n.x,
        y: n.y,
        driftX: drift.x,
        driftY: drift.y,
        delayMs: staggerDelayMs(i, tier),
        durationMs: tier.exitMs,
        endScale: tier.exitEndScale,
        opacity: 1,
        scale: 1,
        progress: 0,
      });
    });

    const entering = new Map();
    diff.entering.forEach((key, i) => {
      entering.set(key, {
        key,
        delayMs: staggerDelayMs(i, tier),
        durationMs: tier.enterMs,
        staggerMs: tier.staggerMs,
        maxStaggerMs: tier.maxStaggerMs,
        startScale: tier.enterStartScale,
        startX: 0,
        startY: 0,
        targetX: 0,
        targetY: 0,
        x: 0,
        y: 0,
        opacity: 0,
        scale: tier.enterStartScale,
        progress: 0,
      });
    });

    const ft = filterTransitionRef.current;
    ft.active = true;
    ft.allowDrawDuringSettle = true;
    ft.haloFrozen = false;
    ft.startedAt = performance.now();
    ft.entersStartedAt = 0;
    ft.durationMs = durationMs;
    ft.tierId = tier.id;
    ft.reducedMotion = reducedMotion;
    ft.simplifyGlow = Boolean(reducedMotion || isFirefoxBrowser || diff.changedCount > 40);
    ft.frameCount = 0;
    ft.interrupted = false;
    ft.canceled = false;
    ft.debug = debug;
    ft.prevCount = diff.previousCount;
    ft.nextCount = diff.nextCount;
    ft.enteringCount = diff.entering.length;
    ft.exitingCount = diff.exiting.length;
    ft.retainedCount = diff.retained.length;
    ft.exiting = exiting;
    ft.entering = entering;

    const nextByKey = new Map();
    for (const n of nextNodes || []) {
      const k = nodeStableKey(n);
      if (k) nextByKey.set(k, n);
    }
    for (const key of diff.retained) {
      const prev = prevByKey.get(key);
      const next = nextByKey.get(key);
      if (prev && next) {
        next.x = prev.x;
        next.y = prev.y;
        next.vx = 0;
        next.vy = 0;
      }
    }

    if (exiting.length || entering.size) {
      if (!ft.rafId) ft.rafId = requestAnimationFrame(filterTransitionTick);
    }
    if (debug) {
      console.info(
        `[filterTransitions] start tier=${tier.id} enter=${diff.entering.length} exit=${diff.exiting.length} retained=${diff.retained.length} durationMs=${durationMs}`
      );
    }
    setFilterAriaStatus(
      filterTransitionAnnouncement({
        joinDateActive: joinDateFilterActive,
        plebs: plebsMode,
        influencers: influencersMode,
        visibleCount: diff.nextCount,
      })
    );
    return true;
  }

  function invalidatePanLayer() {
    panLayerRef.current.valid = false;
    worldLayerVersionRef.current += 1;
  }

  /**
   * The node array was rebuilt (filter roster, data, resize, layout mode). Never
   * draw it with the previous roster's frozen fit or pan bitmap. If the visitor
   * changed a membership filter, also drop stale user pan/zoom so the new group
   * is centred and fitted. Ordinary clicks/hover never rebuild nodes, so they
   * never reach this.
   */
  function onNodeRosterRebuilt() {
    // A running intro targets the previous layout's positions: interrupt it (landed
    // avatars stay seen, the rest stay unseen and can animate on the new layout).
    if (newStancesIntroRef.current.active) interruptNewStancesIntro();
    // A view reset targets the previous layout's camera: stop it.
    cancelViewReset();
    lastPointerTapRef.current = null;
    nodesProposalRef.current = accountsProposalRef.current;
    frozenFitRef.current = null;
    badgeHitsRef.current = [];
    invalidatePanLayer();
    const sig = membershipFilterSignatureRef.current;
    const applied = appliedFilterSignatureRef.current;
    if (applied !== null && applied !== sig) camRef.current = defaultUserCamera();
    appliedFilterSignatureRef.current = sig;
  }

  /**
   * Coalesce avatar load/error paints: mark dirty, redraw at most once per frame.
   * During a camera gesture the world layer is only re-captured for a portrait
   * it actually lacked (at most once per GESTURE_LAYER_REFRESH_MS); any other
   * load cannot change the snapshot, and the settle repaint follows anyway.
   */
  function notifyAvatarLoaded(img) {
    const layer = panLayerRef.current;
    if (cameraInteractingRef.current && layer.valid) {
      const key = img?.src ? canonicalAvatarSrc(img.src) : "";
      if (key && !layer.lacking.has(key)) return;
      if (layer.refreshTimer) return;
      const wait = Math.max(0, layer.builtAt + GESTURE_LAYER_REFRESH_MS - performance.now());
      layer.refreshTimer = setTimeout(() => {
        layer.refreshTimer = 0;
        invalidatePanLayer();
        scheduleDraw();
      }, wait);
      return;
    }
    avatarGraphDirtyRef.current = true;
    if (avatarRedrawScheduledRef.current) return;
    avatarRedrawScheduledRef.current = true;
    requestAnimationFrame(() => {
      avatarRedrawScheduledRef.current = false;
      if (!avatarGraphDirtyRef.current) return;
      avatarGraphDirtyRef.current = false;
      invalidatePanLayer();
      scheduleDraw();
    });
  }

  function refreshCanvasRect() {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    canvasRectRef.current = canvas.getBoundingClientRect();
    return canvasRectRef.current;
  }

  /** Paints the world pass with overscan into the gesture layer (see draw). */
  function captureWorldLayer() {
    const layer = panLayerRef.current;
    layer.valid = false;
    if (!layer.canvas) layer.canvas = document.createElement("canvas");
    layer.lacking = new Map();
    const dpr = resolveCanvasDpr(window.devicePixelRatio || 1);
    const live = sizeFromContainerRect(canvasRef.current?.parentElement?.getBoundingClientRect());
    const cw = Math.max(1, live?.w ?? w);
    const ch = Math.max(1, live?.h ?? h);
    layerCaptureActiveRef.current = true;
    try {
      draw({ canvas: layer.canvas, margin: overscanMargin(cw, ch, dpr) });
    } finally {
      layerCaptureActiveRef.current = false;
    }
    return layer.valid;
  }

  /**
   * The automatic fit the next full draw would use for `scaleMul`: recomputed
   * from the current scene's fit inputs (the sparse cap depends on zoom), or the
   * held fit during selection / filter motion. Gestures anchor with it.
   */
  function fitForCamera(scaleMul) {
    const frozen = frozenFitRef.current;
    if (!frozen || !frozen.inputs || frozen.cw !== Math.max(1, w) || frozen.ch !== Math.max(1, h)) {
      return fitRef.current;
    }
    if (fitHeldForMotionRef.current || frozen.scaleMul === scaleMul) {
      return { scale: frozen.scale, tx: frozen.tx, ty: frozen.ty };
    }
    return fitForInputs(frozen.inputs, scaleMul);
  }

  function beginCameraInteraction() {
    if (cameraInteractingRef.current) return;
    refreshCanvasRect();
    cameraInteractingRef.current = true;
    hoverRef.current = null;
    hoverDrawHandleRef.current = null;
    forceClearHoverUi();
    // The next draw captures the world layer (with overscan) at this view.
    invalidatePanLayer();
    draw();
  }

  function endCameraInteraction() {
    wheelInteractionRef.current = false;
    if (!cameraInteractingRef.current) return;
    cameraInteractingRef.current = false;
    const layer = panLayerRef.current;
    if (layer.refreshTimer) {
      clearTimeout(layer.refreshTimer);
      layer.refreshTimer = 0;
    }
    // Settle: one complete, sharp repaint at full DPR from live scene data
    // (it also paints every portrait that loaded during the gesture).
    invalidatePanLayer();
    scheduleDraw();
  }

  cameraInteractApiRef.current = {
    begin: beginCameraInteraction,
    end: endCameraInteraction,
    scheduleDraw,
    invalidatePanLayer,
    noteZoomStep,
    fitForCamera,
    // Stops a running reset animation only; a valid first tap is kept so the
    // second tap of a double tap can still complete the gesture.
    cancelViewReset,
    /** Pinch / drag / navigation: the next tap cannot be half of a double tap. */
    clearTapHistory: () => {
      lastPointerTapRef.current = null;
    },
  };

  function resolveDrawAvatarUrl(n) {
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const account = accountByHandleRef.current.get(normalizeHandle(n.handle));
    if (account) return resolveAvatarUrlForAccount(account, baseNoSlash, missingSrc);
    const fallback = String(n?.avatarUrl ?? "").trim();
    return fallback ? canonicalAvatarSrc(fallback) : missingSrc;
  }

  function resolveDrawExplanation(n) {
    // Read current presentation data, not the snapshot captured by the layout.
    const account = accountByHandleRef.current.get(normalizeHandle(n.handle));
    return explanationForDisplay(
      account?.stance_explanation,
      getNodeStance(n, labelsRef.current),
      activeProposalRef.current?.id
    );
  }


  function resolveIntroAvatarUrl(item) {
    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    const account = accountByHandleRef.current.get(normalizeHandle(item.handle));
    if (account) return resolveAvatarUrlForAccount(account, baseNoSlash, missingSrc);
    const fallback = String(item?.avatarUrl ?? "").trim();
    return fallback ? canonicalAvatarSrc(fallback) : missingSrc;
  }

  function getGraphAvatar(url, priority = 50) {
    const key = canonicalAvatarSrc(String(url ?? "").trim());
    if (!key) return null;
    const cache = avatarCacheRef.current;
    let img = cache.get(key);
    // Never keep a handle that cannot paint: the failure-window sentinel or an
    // errored element. Ask again (the cache returns the sentinel during the
    // failure window and a fresh load after it), and only cache real elements.
    if (img && priority < 50 && !img.complete) {
      // Still queued: let a viewport request move it forward (same element).
      getAvatarPrioritized(key, priority);
    }
    if (!img || avatarLoadFailed(img)) {
      const next = getAvatarPrioritized(key, priority);
      if (next !== img) {
        img = next;
        if (isAvatarSentinel(img)) cache.delete(key);
        else cache.set(key, img);
      }
    }
    const hooked = avatarHookedRef.current;
    if (!hooked.has(img)) {
      hooked.add(img);
      img.addEventListener("load", () => notifyAvatarLoaded(img));
      img.addEventListener("error", () => notifyAvatarLoaded(img));
      if (img.complete) notifyAvatarLoaded(img);
    }
    return img;
  }

  /**
   * The image to paint for `url`: the portrait once loaded; the existing
   * `_missing` placeholder when the portrait FAILED (error or failure window) —
   * never an indefinitely blank box; null while it is still loading (the box is
   * filled, and its load event repaints).
   */
  function drawableAvatar(url) {
    const img = getGraphAvatar(url);
    if (img && img.complete && img.naturalWidth > 0) return img;
    if (!avatarLoadFailed(img)) return null;
    const baseNoSlash = getBase().replace(/\/$/, "");
    const placeholder = getGraphAvatar(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
    return placeholder && placeholder.complete && placeholder.naturalWidth > 0 ? placeholder : null;
  }

  /**
   * Wheel / pinch steps pass through many intermediate sizes; a larger portrait
   * variant is only requested once zooming has paused briefly (a ready smaller
   * one stays on screen meanwhile), then one redraw requests what is needed.
   */
  function noteZoomStep() {
    zoomQuietAtRef.current = performance.now() + ZOOM_VARIANT_QUIET_MS;
    if (zoomQuietTimerRef.current) clearTimeout(zoomQuietTimerRef.current);
    zoomQuietTimerRef.current = setTimeout(() => {
      zoomQuietTimerRef.current = 0;
      // A wheel zoom has no "end" event: quiet ends it (sharp settle repaint).
      if (wheelInteractionRef.current) {
        endCameraInteraction();
        return;
      }
      const layer = panLayerRef.current;
      if (cameraInteractingRef.current && layer.valid) {
        // Mid-pinch pause: request the variants the snapshot deferred; each one
        // re-captures the layer when it lands (notifyAvatarLoaded). Discarding
        // the layer here would re-capture on every slow touch move.
        for (const wantedUrl of layer.lacking.values()) {
          if (!loadedGraphAvatar(wantedUrl)) getGraphAvatar(wantedUrl, 20);
        }
        return;
      }
      invalidatePanLayer();
      scheduleDraw();
    }, ZOOM_VARIANT_QUIET_MS + 16);
  }

  /**
   * Screen-space layer over the world pass: explanation badges (and their hit
   * circles), the keyboard focus ring and the once-only cloud captions, all in CSS
   * px from the frame's avatar boxes. Painted live on every frame — full draws and
   * gesture blits alike — so they keep their size, placement and hit semantics
   * while the world layer is scaled.
   */
  function paintScreenOverlay(ctx, frameAvatars, { cw, ch, dpr, labels, captionsAllowed }) {
    {
      // Explanation badges + keyboard focus ring, in screen px.
      const placed = placeExplanationBadges(frameAvatars);
      const hits = [];
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      for (const a of frameAvatars) {
        const c = placed.get(a.key);
        if (!c || !a.node) continue;
        ctx.globalAlpha = a.alpha;
        paintExplanationBadge(ctx, c);
        if (a.alpha > 0.5) hits.push({ node: a.node, circle: c });
      }
      badgeHitsRef.current = hits;
      const focusKey = kbFocusHandleRef.current;
      if (focusKey) {
        const f = frameAvatars.find((a) => a.key === focusKey && a.node);
        const onScreen = Boolean(f) && f.x < cw && f.y < ch && f.x + f.side > 0 && f.y + f.side > 0;
        const hint = kbHintRef.current;
        if (hint && hint.dataset.offscreen !== (onScreen ? "0" : "1")) hint.dataset.offscreen = onScreen ? "0" : "1";
        if (f) {
          const pad = 4;
          ctx.globalAlpha = 1;
          ctx.lineWidth = 4;
          ctx.strokeStyle = "rgba(2,6,23,0.95)";
          ctx.strokeRect(f.x - pad, f.y - pad, f.side + pad * 2, f.side + pad * 2);
          ctx.lineWidth = 2;
          ctx.strokeStyle = "#facc15";
          ctx.strokeRect(f.x - pad, f.y - pad, f.side + pad * 2, f.side + pad * 2);
        }
      }
      ctx.restore();
    }

    // Coin freeze captions are paint-only, in CSS pixels. They never participate
    // in the simulation, fitting or selection displacement. Shown once per viewer
    // (4 s on screen, then faded and hidden for good: cloudTitleIntro.ts).
    const comparison = activeProposalRef.current?.id === "hashstone-waystone";
    if (comparison || cloudTitleIntroRef.current.wantsCaptions()) {
      if (comparison || (activeProposalRef.current?.id === "quantum-freeze" && captionsAllowed)) {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.font = CLOUD_LABEL_FONT;
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const captions = placeCloudLabels(
          frameAvatars.filter((a) => a.node).map((a) => ({
            x: a.x, y: a.y, side: a.side, stance: getNodeStance(a.node, labels),
          })),
          cw, ch, stanceShortLabels(activeProposalRef.current), (text) => ctx.measureText(text).width,
          comparison ? COMPARISON_LABEL_STANCES : undefined
        );
        const onScreen = captions.length > 0 && document.visibilityState !== "hidden";
        const alpha = comparison ? 1 : stepCloudTitles(onScreen);
        if (alpha > 0) {
          ctx.globalAlpha = 0.85 * alpha;
          for (const caption of captions) {
            ctx.fillStyle = presentationStanceColor(activeProposalRef.current, caption.stance, "header");
            ctx.fillText(caption.text, caption.x, caption.y);
          }
        }
        ctx.restore();
      } else {
        stepCloudTitles(false);
      }
    }
  }

  /** An already-decoded portrait for `url`, without starting a request. */
  function loadedGraphAvatar(url) {
    const img = avatarCacheRef.current.get(canonicalAvatarSrc(url));
    return img && img.complete && img.naturalWidth > 0 ? img : null;
  }

  /**
   * The image to paint for a portrait drawn `devicePx` device pixels wide: the
   * smallest thumbnail that covers it (the original above 128 px). While that
   * variant loads, any already-loaded variant stands in; if it fails, the
   * original and then the `_missing` placeholder are used exactly as before.
   */
  function drawableGraphAvatar(url, devicePx, priority = 20) {
    const img = pickDrawableGraphAvatar(url, devicePx, priority);
    const capturing = layerCaptureActiveRef.current;
    if (capturing && url) {
      // Record what a world-layer capture lacked: the wanted variant when a
      // stand-in or nothing was painted, plus the placeholder when blank.
      const wantedUrl = hasAvatarThumbs(url) ? avatarVariantUrl(url, variantForDevicePx(devicePx)) : url;
      if (!img || img !== loadedGraphAvatar(wantedUrl)) {
        const lacking = panLayerRef.current.lacking;
        lacking.set(canonicalAvatarSrc(wantedUrl), wantedUrl);
        if (!img) {
          const missing = `${getBase().replace(/\/$/, "")}/avatars/_missing.svg?v=${AVATAR_REV}`;
          lacking.set(canonicalAvatarSrc(missing), missing);
        }
      }
    }
    return img;
  }

  function pickDrawableGraphAvatar(url, devicePx, priority) {
    if (!hasAvatarThumbs(url)) return drawableAvatar(url);
    const wanted = variantForDevicePx(devicePx);
    if (performance.now() < zoomQuietAtRef.current) {
      // Mid-zoom: keep any portrait already loaded for this node.
      const ready = loadedGraphAvatar(avatarVariantUrl(url, wanted));
      if (ready) return ready;
      for (const v of standInOrder(wanted)) {
        const standIn = loadedGraphAvatar(avatarVariantUrl(url, v));
        if (standIn) return standIn;
      }
    }
    const img = getGraphAvatar(avatarVariantUrl(url, wanted), priority);
    if (img && img.complete && img.naturalWidth > 0) return img;
    const failed = avatarLoadFailed(img);
    // A failed thumbnail falls back to the original (then its placeholder).
    if (failed && wanted !== "original") return drawableAvatar(url);
    // While the wanted size loads — or if the original itself failed — keep a
    // portrait that is already on screen rather than blanking it.
    for (const v of standInOrder(wanted)) {
      const standIn = loadedGraphAvatar(avatarVariantUrl(url, v));
      if (standIn) return standIn;
    }
    return failed ? drawableAvatar(url) : null;
  }

  /** Start (low priority) the portrait a node just outside the viewport will need. */
  function prefetchGraphAvatar(url, devicePx) {
    if (!url || performance.now() < zoomQuietAtRef.current) return;
    const wanted = variantForDevicePx(devicePx);
    const target = wanted === "original" ? url : avatarVariantUrl(url, wanted);
    if (loadedGraphAvatar(target)) return;
    getGraphAvatar(target, 40);
  }

  function getNewStancesStagingView() {
    const fit = fitRef.current;
    const view = viewRef.current;
    const r = regionRef.current;
    return {
      cw: Math.max(1, w),
      ch: Math.max(1, h),
      headerHeight: headerHeightPx,
      scale: view?.scale ?? fit?.scale ?? 1,
      tx: view?.tx ?? fit?.tx ?? 0,
      ty: view?.ty ?? fit?.ty ?? 0,
      stanceCenterX: {
        [STANCE.AGAINST]: r?.stanceCenterX?.[STANCE.AGAINST] ?? w * 0.33,
        [STANCE.NEUTRAL]: r?.stanceCenterX?.[STANCE.NEUTRAL] ?? w * 0.5,
        [STANCE.APPROVE]: r?.stanceCenterX?.[STANCE.APPROVE] ?? w * 0.67,
      },
    };
  }

  function refreshIntroStagingPositions() {
    const intro = newStancesIntroRef.current;
    if (!intro.active || !intro.items.length) return;
    const layouts = computeStagingLayouts(intro.items, getNewStancesStagingView());
    intro.items = intro.items.map((it) => {
      const lay = layouts.get(it.xUserId);
      return lay
        ? { ...it, stagingSx: lay.sx, stagingSy: lay.sy, stagingSidePx: lay.stagingSidePx }
        : it;
    });
  }

  function syncHeadingOpacity(opacity) {
    const intro = newStancesIntroRef.current;
    const clamped = Math.max(0, Math.min(1, opacity));
    if (intro.headingOpacityCached === clamped) return;
    intro.headingOpacityCached = clamped;
    const el = introHeadingRef.current;
    if (el) el.style.opacity = String(clamped);
  }

  function releaseGraphSnapshot() {
    const snap = introGraphSnapshotRef.current;
    snap.active = false;
    const intro = newStancesIntroRef.current;
    intro.graphFrozen = false;
    clusterHaloResumeSnapRef.current = true;
  }

  function captureGraphSnapshot(cw, ch, dpr) {
    clusterHaloBreathEpochRef.current = performance.now();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const snap = introGraphSnapshotRef.current;
    if (!snap.canvas) snap.canvas = document.createElement("canvas");
    const sw = Math.floor(cw * dpr);
    const sh = Math.floor(ch * dpr);
    if (snap.canvas.width !== sw || snap.canvas.height !== sh) {
      snap.canvas.width = sw;
      snap.canvas.height = sh;
    }
    snap.cw = cw;
    snap.ch = ch;
    snap.dpr = dpr;
    const sctx = snap.canvas.getContext("2d");
    if (!sctx) return;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    // The snapshot canvas is reused across intros (and galaxies): clear it so
    // transparent areas of this frame never keep an earlier galaxy's pixels.
    sctx.clearRect(0, 0, snap.canvas.width, snap.canvas.height);
    sctx.drawImage(canvas, 0, 0);
    snap.active = true;
    newStancesIntroRef.current.graphFrozen = true;
  }

  function cleanupFlightDom() {
    const intro = newStancesIntroRef.current;
    if (intro.waapiHandles?.length) {
      cancelWaapiFlight(intro.waapiHandles);
      intro.waapiHandles = [];
    }
    const layer = introFlightLayerRef.current;
    if (layer) layer.replaceChildren();
    intro.flightDomActive = false;
    intro.motionProfiler = null;
  }

  /** `batchId` = the intro the flight belonged to; stale batches never land in a newer intro. */
  function onFlightAvatarLanded(xUserId, batchId) {
    const intro = newStancesIntroRef.current;
    if (!intro.active || batchId !== intro.batchId) return;
    const item = intro.items.find((it) => it.xUserId === xUserId);
    if (!item || item.landed) return;
    item.landed = true;
    intro.landedIds.add(xUserId);
    if (item.handle) intro.landedHandles.add(normalizeHandle(item.handle));
    scheduleDraw();
    if (intro.items.every((it) => it.landed)) {
      cleanupFlightDom();
      releaseGraphSnapshot();
      finishNewStancesIntro();
    }
  }

  function beginFlightDomAnimations(viewIntro) {
    const intro = newStancesIntroRef.current;
    const layer = introFlightLayerRef.current;
    if (!layer || intro.flightDomActive) return;

    // Targets were captured when the intro started (several seconds earlier).
    // Land on each avatar's CURRENT layout spot in this question's scene: the
    // base position, never a spot a selection is temporarily pushing it to
    // (idea from contributor PR #3, w-s-bitcoin). If the scene is not the
    // intro's question or any target has gone, no flight starts: the intro is
    // interrupted (landed items stay seen, the rest stay unseen for later).
    const tr = selectionFxRef.current.tr;
    const targetsOk = refreshIntroLandingTargets(
      intro.items,
      nodesRef.current || [],
      (n) => (tr ? tr.basePositionOf(n) : { x: n.x, y: n.y }),
      sceneOwnedByActiveQuestion() && nodesProposalRef.current === intro.proposalId
    );
    if (!targetsOk) {
      interruptNewStancesIntro();
      return;
    }

    intro.waapiHandles = [];
    layer.replaceChildren();
    const flightBatchId = intro.batchId;

    const baseNoSlash = getBase().replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);

    intro.items.forEach((item, itemIndex) => {
      if (item.landed) return;
      const baseSide = item.stagingSidePx || Math.max(8, item.finalSide * viewIntro.scale);
      const shell = document.createElement("div");
      shell.className = `newStancesFlightAvatar newStancesFlightAvatar--${item.stance}`;
      const aura = intro.auras[item.stance];
      shell.style.setProperty("--intro-border", aura.border);
      shell.style.setProperty("--intro-glow", aura.glow);
      shell.style.width = `${baseSide}px`;
      shell.style.height = `${baseSide}px`;
      shell.dataset.xUserId = item.xUserId;

      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      const url = resolveIntroAvatarUrl(item);
      const cached = getGraphAvatar(url);
      img.src =
        cached?.complete && cached.naturalWidth > 0 ? cached.src : url || missingSrc;
      shell.appendChild(img);
      layer.appendChild(shell);

      const handle = startWaapiFlightAnimation({
        element: shell,
        item,
        view: viewIntro,
        reducedMotion: intro.reducedMotion,
        itemIndex,
        onFinished: (landedId) => onFlightAvatarLanded(landedId, flightBatchId),
      });
      if (handle) intro.waapiHandles.push(handle);
    });

    if (!intro.waapiHandles.length) {
      layer.replaceChildren();
      scheduleDraw();
      return;
    }

    intro.flightDomActive = true;
    scheduleDraw();

    requestAnimationFrame(() => {
      if (!intro.active || !intro.flightDomActive) return;
      const live = intro.waapiHandles.filter(
        (h) => h.animation.playState === "running" || h.animation.playState === "pending"
      );
      if (live.length > 0) return;
      intro.flightDomActive = false;
      cancelWaapiFlight(intro.waapiHandles);
      intro.waapiHandles = [];
      layer.replaceChildren();
      scheduleDraw();
    });

    if (intro.motionProfiler && intro.motionDebug) {
      setTimeout(() => {
        if (!intro.motionProfiler || !intro.motionDebug) return;
        if (intro.motionProfiler.shouldSimplifyEffects(INTRO_FLIGHT_PERF_SAMPLE_MS)) {
          intro.simplifiedEffects = true;
          for (const child of layer.children) {
            child.classList.add("newStancesFlightAvatar--simplified");
          }
        }
        const report = intro.motionProfiler.buildReport({
          flightDurationMs: flightDurationMs(intro.reducedMotion),
          flyingAvatarCount: intro.items.length,
          simplifiedEffects: intro.simplifiedEffects,
          reducedMotion: intro.reducedMotion,
        });
        const debugEl = introMotionDebugRef.current;
        if (debugEl) {
          debugEl.textContent = [
            `FPS (250ms): ${report.measuredFps}`,
            `Long frames >32ms: ${report.longFramesAbove32Ms}`,
            `Flight: ${report.flightDurationMs}ms`,
            `Avatars: ${report.flyingAvatarCount}`,
            `Simplified: ${report.simplifiedEffects ? "yes" : "no"}`,
            `Reduced motion: ${report.reducedMotion ? "yes" : "no"}`,
          ].join("\n");
        }
        if (typeof console !== "undefined" && console.info) {
          console.info("[newStances motion]", report);
        }
      }, INTRO_FLIGHT_PERF_SAMPLE_MS + 40);
    }
  }

  /**
   * Interrupted intro (left its galaxy, or its roster/layout was rebuilt): clean up
   * overlays/frozen state. Only avatars that fully LANDED count as seen; unlanded and
   * filter-hidden events stay unseen (the marker never passes them), and the lock is
   * released so the galaxy can animate the rest when it is next ready.
   */
  function interruptNewStancesIntro() {
    const intro = newStancesIntroRef.current;
    if (!intro.active) return;
    const introProposalId = intro.proposalId;
    const lockToken = intro.lockToken;
    const landed = intro.items.filter((it) => it.landed);
    const unlanded = intro.items.filter((it) => !it.landed);
    intro.markerEvents = markerEventsFromIntroItems(landed);
    intro.deferredEvents = [...(intro.deferredEvents || []), ...markerEventsFromIntroItems(unlanded)];
    finishNewStancesIntro();
    releaseIntroSessionLock(introProposalId, lockToken);
  }

  function finishNewStancesIntro() {
    const intro = newStancesIntroRef.current;
    if (!intro.active) return;
    cleanupFlightDom();
    releaseGraphSnapshot();
    if (intro.rafId) cancelAnimationFrame(intro.rafId);
    intro.rafId = 0;
    intro.active = false;
    // Panel exit fade has completed with the final landing; clear it so the
    // element is reset for the next intro (opacity already ~0, so no visible jump).
    intro.panelExiting = false;
    const panelEl = introPanelRef.current;
    if (panelEl) {
      panelEl.style.transition = "none";
      panelEl.style.opacity = "0";
      panelEl.style.display = "none";
    }
    const markerEvents = intro.markerEvents;
    const deferredEvents = intro.deferredEvents || [];
    const introProposalId = intro.proposalId;
    intro.deferredEvents = [];
    intro.proposalId = "";
    intro.lockToken = null;
    intro.items = [];
    intro.hiddenIds = new Set();
    intro.hiddenHandles = new Set();
    intro.landedIds = new Set();
    intro.landedHandles = new Set();
    intro.markerEvents = [];
    intro.phase = "done";

    // Decided when this intro started — never from the current URL (debug →
    // normal navigation must not make a debug intro persist anything).
    const persistMarker = intro.persistMarker;
    if (intro.ownsPlayingSession) clearPlayingSession(sessionStorage, introProposalId);
    intro.persistMarker = false;
    intro.ownsPlayingSession = false;
    if (persistMarker && markerEvents.length && introProposalId) {
      const marker = resolveIntroMarker({ displayed: markerEvents, deferred: deferredEvents });
      if (marker) writeLastSeenMarker(localStorage, introProposalId, marker);
    }
    setNewStancesUi((prev) => ({
      headingOpacity: 0,
      debug: false,
      debugMotion: false,
      bandActive: prev.bandActive,
      ariaLabels: [],
    }));
    introBandLiftReleasePendingRef.current = true;
    syncHeadingOpacity(0);
    scheduleDraw();
  }

  function newStancesIntroTick() {
    const intro = newStancesIntroRef.current;
    if (!intro.active) return;
    const now = performance.now();
    const elapsed = now - intro.startedAt;
    const prevPhase = intro.lastPhase || "fade-in";
    const phase = getIntroPhase(elapsed, intro.reducedMotion);
    intro.phase = phase;

    if (prevPhase !== phase) {
      intro.lastPhase = phase;
      if (phase === "flying" && !intro.flightDomActive) {
        intro.captureSnapshotPending = true;
        // Keep the glass panel visible and start its GPU-composited exit fade so
        // it only fully disappears once the last avatar has landed (title first).
        startPanelFlightExit(intro);
        syncHeadingOpacity(headingOpacityForPhase(phase, elapsed, intro.reducedMotion, intro.items.length));
        scheduleDraw();
      }
    }

    if (phase === "flying") {
      if (intro.motionProfiler) intro.motionProfiler.tick(now);
      for (const item of intro.items) {
        if (!item.landed && now >= item.flightEnd) {
          onFlightAvatarLanded(item.xUserId, intro.batchId);
        }
      }
      if (!intro.flightDomActive) {
        scheduleDraw();
      }
      if (elapsed < INTRO_TIMING.holdMs + INTRO_TIMING.headingFadeOutMs) {
        syncHeadingOpacity(
          headingOpacityForPhase(phase, elapsed, intro.reducedMotion, intro.items.length)
        );
      } else if (intro.headingOpacityCached !== 0) {
        syncHeadingOpacity(0);
      }
      if (intro.items.every((it) => it.landed)) {
        finishNewStancesIntro();
        return;
      }
      intro.rafId = requestAnimationFrame(newStancesIntroTick);
      return;
    }

    if (phase === "done") {
      finishNewStancesIntro();
      return;
    }

    syncHeadingOpacity(headingOpacityForPhase(phase, elapsed, intro.reducedMotion, intro.items.length));
    scheduleDraw();
    intro.rafId = requestAnimationFrame(newStancesIntroTick);
  }

  async function tryStartNewStancesIntro() {
    const intro = newStancesIntroRef.current;
    if (intro.active) return;
    if (stanceListsViewEnabled || historyPlaybackRef.current.active) return;
    if (layoutSettlingRef.current) return;

    const debug = parseDebugNewStancesParams(typeof window !== "undefined" ? window.location.search : "");
    const decision = resolveShowIntroDecision({
      publicEnabled: NEW_STANCES_PUBLIC_ENABLED,
      debug,
    });
    if (!decision.show) return;

    // Only the galaxy on screen, once its own accounts are laid out (never the
    // overview, and never another galaxy's still-visible nodes).
    const proposalId = activeProposalIdRef.current;
    if (!proposalId || showOverviewRef.current || nodesProposalRef.current !== proposalId) return;
    // No intro for a private (admin-only) question: it would have to persist
    // last-seen markers and a playing session for it in browser storage.
    if (privateProposalIdsRef.current.has(proposalId)) return;

    const playing = readPlayingSession(sessionStorage, proposalId);
    if (shouldDeferIntroForPlayingSession(playing, decision)) {
      return;
    }
    const lockToken = lockIntroSession(proposalId);
    if (!lockToken) return;

    const marker =
      decision.publicEnabled && !decision.debug.enabled ? readLastSeenMarker(localStorage, proposalId) : null;
    const afterEventId = resolveFetchAfterEventId({
      publicEnabled: decision.publicEnabled,
      debug: decision.debug,
      marker,
    });
    const limit = decision.debug.enabled ? debug.limit : 9;

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    introFetchRef.current = { proposalId, controller, lockToken };
    const stillCurrent = () =>
      activeProposalIdRef.current === proposalId &&
      nodesProposalRef.current === proposalId &&
      !showOverviewRef.current &&
      !(controller && controller.signal.aborted);

    let events = [];
    try {
      events = await fetchNewStanceEvents({ proposal: proposalId, afterEventId, limit, signal: controller?.signal });
    } catch {
      // Failed or aborted: nothing was shown, so allow a later legitimate retry.
      releaseIntroSessionLock(proposalId, lockToken);
      return;
    } finally {
      if (introFetchRef.current.controller === controller) {
        introFetchRef.current = { proposalId: "", controller: null, lockToken: null };
      }
    }
    if (!stillCurrent() || newStancesIntroRef.current.active) {
      releaseIntroSessionLock(proposalId, lockToken);
      return;
    }
    events = normalizeIntroEvents(events, limit);
    if (!events.length) return;

    const nodes = nodesRef.current;
    if (!nodes?.length) {
      releaseIntroSessionLock(proposalId, lockToken);
      return;
    }

    const base = getBase();
    const baseNoSlash = base.replace(/\/$/, "");
    const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);

    const items = matchEventsToIntroItems(events, nodes, (e, nodeUrl) => {
      const path = String(e.avatarPath ?? "").trim();
      if (path) {
        const rel = path.startsWith("/") ? path : `/${path}`;
        return canonicalAvatarSrc(`${baseNoSlash}${rel}?v=${AVATAR_REV}`);
      }
      return nodeUrl ? canonicalAvatarSrc(nodeUrl) : missingSrc;
    });
    // In this galaxy's roster but hidden by a display filter: not drawn, not seen.
    const deferredEvents = deferredIntroEvents(events, items, accountsRef.current || []);
    if (!items.length) {
      // Nothing drawable now; if only filters hid them, allow a later retry.
      if (deferredEvents.length) releaseIntroSessionLock(proposalId, lockToken);
      return;
    }

    for (const it of items) {
      it.avatarUrl = resolveIntroAvatarUrl(it);
    }

    const cache = avatarCacheRef.current;
    const hooked = avatarHookedRef.current;
    for (const it of items) {
      const url = it.avatarUrl;
      if (!url) continue;
      const key = canonicalAvatarSrc(url);
      const img = getAvatar(key);
      cache.set(key, img);
      if (!hooked.has(img)) {
        hooked.add(img);
        img.addEventListener("load", () => notifyAvatarLoaded(img));
        img.addEventListener("error", () => notifyAvatarLoaded(img));
      }
    }
    preloadAvatarUrls(
      items.map((it) => it.avatarUrl),
      { eager: true }
    );

    const layouts = computeStagingLayouts(items, getNewStancesStagingView());
    for (const it of items) {
      const lay = layouts.get(it.xUserId);
      if (lay) {
        it.stagingSx = lay.sx;
        it.stagingSy = lay.sy;
        it.stagingSidePx = lay.stagingSidePx;
      }
    }

    const reducedMotion = prefersReducedMotion();
    const motionDebug = parseDebugNewStancesMotionParams(
      typeof window !== "undefined" ? window.location.search : ""
    );
    if (motionDebug.enabled && typeof console !== "undefined" && console.info) {
      console.info("[newStances motion] reduced-motion preference:", readReducedMotionPreference());
    }
    // The intro freezes the graph at the current camera: stop any view reset first.
    cancelViewReset();
    intro.active = true;
    intro.auras = Object.fromEntries(["against", "neutral", "approve"].map((stance) =>
      [stance, introStanceAura(stance, activeProposalRef.current)]));
    intro.startedAt = performance.now();
    intro.lastPhase = "fade-in";
    intro.flightDomActive = false;
    intro.graphFrozen = false;
    intro.captureSnapshotPending = false;
    intro.simplifiedEffects = false;
    intro.motionDebug = motionDebug.enabled;
    intro.motionProfiler = motionDebug.enabled ? new IntroFlightMotionProfiler(intro.startedAt) : null;
    intro.waapiHandles = [];
    intro.headingOpacityCached = -1;
    intro.panelExiting = false;
    // Reset the panel element so per-frame fade-in works crisply and the CSS
    // entrance animation re-triggers on this fresh appearance.
    const panelElReset = introPanelRef.current;
    if (panelElReset) {
      for (const [stance, aura] of Object.entries(intro.auras)) {
        panelElReset.style.setProperty(`--intro-${stance}`, aura.border);
      }
      panelElReset.style.transition = "none";
      panelElReset.style.opacity = "0";
      panelElReset.style.display = "none";
    }
    const flightBase = intro.startedAt + INTRO_TIMING.holdMs;
    const scheduled = scheduleFlightTimes(items, flightBase, reducedMotion);

    intro.items = scheduled;
    intro.hiddenIds = new Set(scheduled.map((it) => it.xUserId));
    intro.hiddenHandles = new Set(scheduled.map((it) => normalizeHandle(it.handle)).filter(Boolean));
    intro.landedIds = new Set();
    intro.reducedMotion = reducedMotion;
    intro.batchId = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
    intro.markerEvents = markerEventsFromIntroItems(scheduled);
    intro.deferredEvents = deferredEvents;
    intro.proposalId = proposalId;
    intro.lockToken = lockToken;
    intro.persistMarker = shouldPersistMarker(decision);
    intro.ownsPlayingSession = false;
    intro.phase = "fade-in";

    if (decision.publicEnabled && !decision.debug.enabled) {
      intro.ownsPlayingSession = true;
      writePlayingSession(sessionStorage, proposalId, {
        batchId: intro.batchId,
        eventIds: scheduled.map((it) => it.eventId),
        startedAt: new Date().toISOString(),
      });
    }

    // Discard a release still queued by an earlier (finished or interrupted) intro.
    introBandLiftReleasePendingRef.current = false;
    setNewStancesUi({
      headingOpacity: 0,
      debug: debug.enabled,
      debugMotion: motionDebug.enabled,
      bandActive: true,
      // Existing galaxies keep their historical wording; a preference question names its answers.
      ariaLabels: scheduled.map((it) =>
        introAvatarAriaLabel(it.handle, it.stance, preferenceProposalOrUndefined(activeProposalRef.current))
      ),
    });
    if (intro.rafId) cancelAnimationFrame(intro.rafId);
    intro.rafId = requestAnimationFrame(newStancesIntroTick);
    scheduleDraw();
  }

  function drawNewStancesOverlay(cw, ch, dpr) {
    const introCanvas = introCanvasRef.current;
    const intro = newStancesIntroRef.current;
    if (!introCanvas) return;
    const ictx = introCanvas.getContext("2d");
    if (!ictx) return;

    const sized = syncWrapperCanvas(introCanvas, cw, ch, dpr);
    if (sized.changed) ictx.setTransform(dpr, 0, 0, dpr, 0, 0);

    clearCanvasBitmap(ictx, introCanvas);
    ictx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!intro.active || !intro.items.length) {
      syncIntroOverlayDom({ x: 0, y: 0, w: 0, h: 0 }, 0, intro, 0, "idle");
      return;
    }

    const nowIntro = performance.now();
    const elapsedIntro = nowIntro - intro.startedAt;
    const phase = getIntroPhase(elapsedIntro, intro.reducedMotion);
    const viewIntro = getNewStancesStagingView();

    if (intro.flightDomActive) {
      syncIntroOverlayDom({ x: 0, y: 0, w: 0, h: 0 }, 0, intro, elapsedIntro, phase);
      return;
    }

    const stagingSide = intro.items[0]?.stagingSidePx || 48;
    const panelBounds = computeStagingPanelBounds(intro.items.length, stagingSide, viewIntro);
    const panelAlpha = stagingPanelOpacityForPhase(
      phase,
      elapsedIntro,
      intro.items.length,
      intro.reducedMotion
    );
    if (phase === "flying") {
      syncIntroOverlayDom({ x: 0, y: 0, w: 0, h: 0 }, 0, intro, elapsedIntro, phase);
    } else {
      syncIntroOverlayDom(panelBounds, panelAlpha, intro, elapsedIntro, phase);
    }

    const simpleFlightStroke = phase === "flying" && (intro.simplifiedEffects || isFirefoxBrowser);

    let itemIndex = 0;
    for (const item of intro.items) {
      if (item.landed) continue;
      const pos = computeFlightScreenPos(item, nowIntro, viewIntro, intro.reducedMotion);
      const inFlight = nowIntro >= item.flightStart;
      const entrance =
        inFlight || phase === "hold"
          ? { opacity: 1, scale: 1 }
          : introAvatarEntrance(itemIndex, elapsedIntro, intro.reducedMotion);
      const sidePx = Math.max(8, pos.sidePx * entrance.scale);
      const drawX = pos.sx - sidePx / 2;
      const drawY = pos.sy - sidePx / 2;
      const rOv = Math.min(14, sidePx * 0.22);
      const aura = intro.auras[item.stance];
      ictx.save();
      ictx.globalAlpha = entrance.opacity;
      const img = drawableAvatar(resolveIntroAvatarUrl(item));
      if (img?.complete && img.naturalWidth > 0) {
        ictx.save();
        ictx.beginPath();
        if (typeof ictx.roundRect === "function") {
          ictx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
        } else {
          ictx.rect(drawX, drawY, sidePx, sidePx);
        }
        ictx.clip();
        ictx.imageSmoothingQuality = "high";
        ictx.drawImage(img, drawX, drawY, sidePx, sidePx);
        ictx.restore();
      } else {
        ictx.fillStyle = aura.fill;
        ictx.beginPath();
        if (typeof ictx.roundRect === "function") {
          ictx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
        } else {
          ictx.rect(drawX, drawY, sidePx, sidePx);
        }
        ictx.fill();
      }
      ictx.strokeStyle = aura.border;
      ictx.lineWidth = 2;
      if (!simpleFlightStroke) {
        ictx.shadowColor = aura.glow;
        ictx.shadowBlur = item.stance === "neutral" ? 9 : 10;
      }
      ictx.beginPath();
      if (typeof ictx.roundRect === "function") {
        ictx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
      } else {
        ictx.rect(drawX, drawY, sidePx, sidePx);
      }
      ictx.stroke();
      ictx.shadowBlur = 0;
      ictx.restore();
      itemIndex += 1;
    }
  }

  // One-time: begin the panel's flight-exit fade. A single CSS opacity
  // transition (duration = full flight span) owns the disappearance from here,
  // so there are no extra per-frame renders while avatars fly.
  function startPanelFlightExit(intro) {
    const panelEl = introPanelRef.current;
    if (!panelEl) return;
    intro.panelExiting = true;
    const durMs = panelFlightExitDurationMs(intro.items.length, intro.reducedMotion);
    panelEl.style.transition = `opacity ${durMs}ms cubic-bezier(0.55, 0, 1, 0.45)`;
    panelEl.style.opacity = "0";
  }

  function syncIntroOverlayDom(panelBounds, panelAlpha, intro, elapsedIntro, phase) {
    const panelEl = introPanelRef.current;
    const countdownEl = introCountdownRef.current;
    const panelOpacity = Math.min(1, panelAlpha / 0.94);
    if (panelEl && !intro.panelExiting) {
      if (panelAlpha > 0.01) {
        panelEl.style.display = "block";
        panelEl.style.left = `${panelBounds.x}px`;
        panelEl.style.top = `${panelBounds.y}px`;
        panelEl.style.width = `${panelBounds.w}px`;
        panelEl.style.height = `${panelBounds.h}px`;
        panelEl.style.opacity = String(panelOpacity);
      } else {
        panelEl.style.display = "none";
      }
    }
    if (countdownEl) {
      let showCountdown = false;
      for (let d = 0; d < 3; d++) {
        const op = introCountdownDotOpacity(d, phase, elapsedIntro, intro.reducedMotion);
        const dot = countdownEl.children[d];
        if (dot) dot.style.opacity = String(op);
        if (op > 0.13) showCountdown = true;
      }
      if (showCountdown && panelAlpha > 0.01) {
        countdownEl.style.display = "flex";
        countdownEl.style.left = `${panelBounds.x + panelBounds.w / 2}px`;
        countdownEl.style.top = `${panelBounds.y + panelBounds.h - 14}px`;
        countdownEl.style.transform = "translateX(-50%)";
      } else {
        countdownEl.style.display = "none";
      }
    }
  }

  function drawIntroLandedNodesOnly(ctx) {
    const intro = newStancesIntroRef.current;
    if (!intro.landedIds.size) return;
    const nodes = nodesRef.current;
    const view = viewRef.current;
    if (!nodes?.length || !view) return;
    const { scale, tx, ty } = view;
    const labels = labelsRef.current;
    const radius = (side) => Math.min(14, side * 0.22);

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    for (const n of nodes) {
      const xid = String(n.x_user_id ?? "").trim();
      if (!xid || !intro.landedIds.has(xid)) continue;
      const drawHalf = n.side / 2;
      const drawX = n.x - drawHalf;
      const drawY = n.y - drawHalf;
      const drawSide = n.side;
      const devicePx = drawSide * scale * resolveCanvasDpr(window.devicePixelRatio || 1);
      const r = radius(drawSide);
      const stance = getNodeStance(n, labels);
      const aura = stanceColor(stance, activeProposalRef.current);
      const baseFill =
        aura && n.tweetCount > 0
          ? aura.replace(/[\d.]+\)$/, "0.16)")
          : n.tweetCount > 0
            ? "rgba(40,45,55,0.16)"
            : "rgba(70,75,85,0.16)";
      const baseStroke = aura ? aura.replace(/[\d.]+\)$/, "0.72)") : "rgba(120,130,150,0.72)";
      const img = drawableGraphAvatar(resolveDrawAvatarUrl(n), devicePx);
      if (img?.complete && img.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(drawX, drawY, drawSide, drawSide, r);
        } else {
          ctx.rect(drawX, drawY, drawSide, drawSide);
        }
        ctx.clip();
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, drawX, drawY, drawSide, drawSide);
        ctx.restore();
      } else {
        ctx.fillStyle = baseFill;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(drawX, drawY, drawSide, drawSide, r);
        } else {
          ctx.rect(drawX, drawY, drawSide, drawSide);
        }
        ctx.fill();
      }
      ctx.strokeStyle = baseStroke;
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(drawX, drawY, drawSide, drawSide, r);
      } else {
        ctx.rect(drawX, drawY, drawSide, drawSide);
      }
      ctx.stroke();
      // No badge on transient intro avatars: they bypass collision placement.
    }
    ctx.restore();
  }

  /**
   * Paints the frame. With `capture` ({ canvas, margin }), paints ONLY the world
   * pass into the gesture layer canvas instead: the viewport plus `margin` CSS px
   * of overscan on every side, at the current camera, and records the layer. A
   * capture never touches the main canvas, the view refs or the screen overlay.
   */
  function draw(capture = null) {
    drawRef.current = draw;
    const isCapture = Boolean(capture && capture.canvas);
    const dragFrameStart = cameraInteractingRef.current ? performance.now() : 0;
    if (isPerfDebugEnabled() && !isCapture) perfInc("drawCalls");

    const mainCanvas = canvasRef.current;
    if (!mainCanvas) return;
    const canvas = isCapture ? capture.canvas : mainCanvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = resolveCanvasDpr(window.devicePixelRatio || 1);
    // Live wrapper rect is authoritative — never let a stale window fallback
    // leave the bitmap/CSS larger than the mounted graph wrap.
    const live = sizeFromContainerRect(mainCanvas.parentElement?.getBoundingClientRect());
    const viewCw = Math.max(1, live?.w ?? w);
    const viewCh = Math.max(1, live?.h ?? h);
    // Overscan of a capture: the world pass covers [-margin, view + margin].
    const margin = isCapture ? Math.max(0, capture.margin | 0) : 0;
    const cw = viewCw + margin * 2;
    const ch = viewCh + margin * 2;
    // Keep React size in sync when RO/window events miss a layout change.
    if (!isCapture && live && (live.w !== w || live.h !== h)) applyMeasuredRef.current?.(live);

    // Size every full-wrapper canvas before paint/early-return so overlay/intro
    // never keeps the default 300×150 backing store stretched to the viewport.
    if (isCapture) {
      const bw = Math.floor(cw * dpr);
      const bh = Math.floor(ch * dpr);
      if (canvas.width !== bw || canvas.height !== bh) {
        canvas.width = bw;
        canvas.height = bh;
      }
    } else {
      const mainSized = syncWrapperCanvas(canvas, cw, ch, dpr);
      if (mainSized.changed) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        invalidatePanLayer();
      }
      const introCanvas = introCanvasRef.current;
      if (introCanvas) syncWrapperCanvas(introCanvas, cw, ch, dpr);
    }

    // Suppress intermediate paints while the layout is settling off the main
    // thread. This prevents avatar `load` events and simulation ticks from
    // showing nodes mid-flight; we paint exactly once when settling completes.
    // Avatar loads still schedule draws that no-op here, then paint progressively
    // after settle without waiting for the full image set.
    // Filter transitions keep drawing enabled so exits remain visible mid-settle.
    // Only the active question's own laid-out scene may paint. Until its roster
    // is rebuilt (async load, remount after the loading screen), show an empty
    // frame rather than the previous question's avatars under the new header.
    if (!sceneOwnedByActiveQuestion()) {
      clearCanvasBitmap(ctx, canvas);
      cloudTitleIntroRef.current.suppress();
      return;
    }

    const ftDraw = filterTransitionRef.current;
    if (layoutSettlingRef.current && !ftDraw.allowDrawDuringSettle && !ftDraw.active) {
      cloudTitleIntroRef.current.suppress();
      return;
    }

    const introEarly = newStancesIntroRef.current;
    const snap = introGraphSnapshotRef.current;
    const useFrozenIntroGraph =
      introEarly.active && introEarly.graphFrozen && snap.active && snap.canvas;

    if (useFrozenIntroGraph) {
      clearCanvasBitmap(ctx, canvas);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(snap.canvas, 0, 0, cw, ch);
      drawIntroLandedNodesOnly(ctx);
      drawNewStancesOverlay(cw, ch, dpr);
      cloudTitleIntroRef.current.suppress();
      return;
    }

    // Fast camera path (pan, wheel, pinch): blit the overscanned world layer
    // with the anchored transform from the view it was captured at to the
    // current view, then paint the screen-space overlay live. When the layer is
    // missing, no longer covers the viewport, or would be scaled up too far to
    // stay sharp, it is re-captured at the current view first; the scene's
    // animations (selection, filters, intro, playback) always use full draws.
    const panLayer = panLayerRef.current;
    const camUser = camRef.current;
    if (
      !isCapture &&
      cameraInteractingRef.current &&
      !historyPlaybackRef.current.active &&
      !newStancesIntroRef.current.active &&
      !filterTransitionRef.current.active &&
      !filterTransitionRef.current.exiting.length &&
      !selectionFxRef.current.tr?.animating
    ) {
      const fit = fitForCamera(camUser.scaleMul);
      const view = { scale: fit.scale * camUser.scaleMul, tx: fit.tx + camUser.panX, ty: fit.ty + camUser.panY };
      const usableLayer = () => {
        if (!panLayer.valid || panLayer.dpr !== dpr || panLayer.cw !== cw || panLayer.ch !== ch) return null;
        const t = layerTransform(panLayer.view, view);
        return t.r <= LAYER_MAX_UPSCALE && layerCoversViewport(t, cw, ch, panLayer.margin) ? t : null;
      };
      let t = usableLayer();
      if (!t) {
        invalidatePanLayer();
        captureWorldLayer();
        t = usableLayer();
      }
      if (t) {
        clearCanvasBitmap(ctx, canvas);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.imageSmoothingQuality = "high";
        const m = panLayer.margin;
        ctx.drawImage(panLayer.canvas, t.dx - m * t.r, t.dy - m * t.r, (cw + 2 * m) * t.r, (ch + 2 * m) * t.r);
        fitRef.current = fit;
        viewRef.current = view;
        paintScreenOverlay(ctx, transformScreenRects(panLayer.avatars, t), {
          cw, ch, dpr,
          labels: labelsRef.current,
          captionsAllowed: true,
        });
        if (isPerfDebugEnabled()) {
          perfInc("fastPanDrawCalls");
          if (dragFrameStart) perfRecordDragFrame(performance.now() - dragFrameStart);
        }
        return;
      }
      // The scene could not be captured (e.g. still settling): draw it fully.
    }

    // Full-bitmap clear in device pixels (identity transform). Avoids Chrome
    // HiDPI trails when the ambient transform is identity or a leftover world
    // scale — CSS-pixel clearRect would only wipe a fraction of the canvas.
    clearCanvasBitmap(ctx, canvas);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (isPerfDebugEnabled() && !isCapture) {
      perfSetMs("firstBackgroundPaintMs", perfNowSinceNav());
    }
    if (isPerfDebugEnabled()) perfInc(isCapture ? "worldLayerBuilds" : "fullDrawCalls");

    const nodes = nodesRef.current || [];
    const qset = filteredHandlesSet;
    const pb = historyPlaybackRef.current;
    const playbackActive = Boolean(pb.active);
    const intro = newStancesIntroRef.current;
    const introActive = Boolean(intro.active);

    if (nodes.length === 0 && !filterTransitionRef.current.exiting.length) {
      cloudTitleIntroRef.current.suppress();
      return;
    }

    const introShowsWorldNode = (n) => {
      if (!introActive) return true;
      const xid = String(n.x_user_id ?? "").trim();
      const nh = normalizeHandle(n.handle);
      if (xid && isIntroNodeHidden(xid, intro.hiddenIds, intro.landedIds)) return false;
      if (nh && intro.hiddenHandles.has(nh) && !intro.landedHandles.has(nh)) return false;
      return true;
    };

    const contributesToPlaybackFit = (n) => {
      if (!playbackActive) return true;
      if (!n.hasUserStanceChange) return true;
      const h = normalizeHandle(n.handle);
      return pb.played.has(h);
    };

    const playbackShowsWorldNode = (n) => {
      if (!playbackActive) return true;
      if (!n.hasUserStanceChange) return true;
      const h = normalizeHandle(n.handle);
      if (pb.played.has(h)) return true;
      const cur = pb.currentHandle ? normalizeHandle(pb.currentHandle) : "";
      if (cur === h && (pb.phase === "hold" || pb.phase === "move")) return false;
      return false;
    };

    // Includes outgoing (shrinking) layers after a switch or deselect.
    const selectionFxActive =
      selectionFxRef.current.handle != null || Boolean(selectionFxRef.current.tr?.active);
    const ftEarly = filterTransitionRef.current;
    const filterMotionActive = Boolean(
      ftEarly.active || ftEarly.exiting.length || ftEarly.entering.size
    );
    // Freeze fit during selection FX, camera drag, and filter enter/exit so
    // translucent stance backgrounds do not reproject every frame mid-flight.
    const reuseFit =
      (selectionFxActive ||
        cameraInteractingRef.current ||
        filterMotionActive) &&
      frozenFitRef.current &&
      frozenFitRef.current.cw === cw && frozenFitRef.current.ch === ch;

    if (!isCapture) fitHeldForMotionRef.current = Boolean(selectionFxActive || filterMotionActive);
    let fitScale;
    let fitTx;
    let fitTy;
    if (isCapture) {
      // Same fit the gesture blits with (the enlarged capture size must not refit).
      ({ scale: fitScale, tx: fitTx, ty: fitTy } = fitForCamera(camRef.current.scaleMul));
    } else if (reuseFit) {
      const frozen = frozenFitRef.current;
      // A camera gesture alone keeps the scene's fit inputs but may change the
      // zoom (wheel / pinch): use the fit for the current zoom from those inputs.
      const cameraOnly = !fitHeldForMotionRef.current;
      if (cameraOnly && frozen.inputs && frozen.scaleMul !== camRef.current.scaleMul) {
        ({ scale: fitScale, tx: fitTx, ty: fitTy } = fitForInputs(frozen.inputs, camRef.current.scaleMul));
      } else {
        ({ scale: fitScale, tx: fitTx, ty: fitTy } = frozen);
      }
    } else {
      const maxDrawScale = 2;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const fitNodes = nodes;
      for (const n of fitNodes) {
        if (playbackActive && !contributesToPlaybackFit(n)) continue;
        const half = (n.side * maxDrawScale) / 2;
        const x0 = n.x - half, y0 = n.y - half, x1 = n.x + half, y1 = n.y + half;
        if (x0 < minX) minX = x0;
        if (y0 < minY) minY = y0;
        if (x1 > maxX) maxX = x1;
        if (y1 > maxY) maxY = y1;
      }
      for (const item of filterTransitionRef.current.exiting) {
        const half = (item.side * maxDrawScale) / 2;
        const x0 = item.x - half, y0 = item.y - half, x1 = item.x + half, y1 = item.y + half;
        if (x0 < minX) minX = x0;
        if (y0 < minY) minY = y0;
        if (x1 > maxX) maxX = x1;
        if (y1 > maxY) maxY = y1;
      }
      if (!Number.isFinite(minX)) {
        minX = 0;
        minY = 0;
        maxX = w;
        maxY = h;
      }

      const blobW = Math.max(1, maxX - minX);
      const blobH = Math.max(1, maxY - minY);
      // Fill the canvas below fixed card clearance, leaving a small footer margin;
      // this area never changes when an avatar/card/explanation is selected.
      const cloudViewport = cloudFitViewport(ch, cw);
      const pad = 28;
      let nextFitScale = Math.min((cw - pad * 2) / blobW, (cloudViewport.height - pad * 2) / blobH) * 0.96;
      let maxNodeSide = 1;
      let visibleFitCount = 0;
      for (const n of fitNodes) {
        if (playbackActive && !contributesToPlaybackFit(n)) continue;
        visibleFitCount += 1;
        if (n.side > maxNodeSide) maxNodeSide = n.side;
      }
      // Sparse-scene cap, centring and the phone top-alignment (scale and layout
      // unchanged) all depend on the user zoom; fitForInputs is the one place
      // that combines them, so gestures can recompute the fit for a new zoom.
      const inputs = {
        minX, minY, maxX, maxY, cw, ch,
        baseFitScale: nextFitScale,
        maxNodeSide,
        visibleFitCount,
        viewportTop: cloudViewport.top,
        viewportHeight: cloudViewport.height,
        pad,
      };
      const userScaleMul = Number(camRef.current?.scaleMul);
      ({ scale: fitScale, tx: fitTx, ty: fitTy } = fitForInputs(inputs, userScaleMul));
      frozenFitRef.current = { scale: fitScale, tx: fitTx, ty: fitTy, cw, ch, inputs, scaleMul: userScaleMul };
    }

    if (!isCapture) fitRef.current = { scale: fitScale, tx: fitTx, ty: fitTy };

    const user = camRef.current;
    const scale = fitScale * user.scaleMul;
    const tx = fitTx + user.panX + margin;
    const ty = fitTy + user.panY + margin;

    if (!isCapture) viewRef.current = { scale, tx, ty };

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    // Ambient cluster halos — world-space pass before avatars.
    // During filter enter/exit, freeze halo geometry so translucent backgrounds
    // stay in stable positions while avatars fly (avoids Chrome ring trails).
    if (showClusterHalo) {
      const resolveClusterStance = (n) => getNodeStance(n, labels);
      const haloPalette = stancePaletteId(activeProposalRef.current) === "preference" ? "preference" : "default";
      if (clusterHaloResumeSnapRef.current) {
        clusterHaloSmoothRef.current = snapClusterHaloState(nodes, resolveClusterStance);
        clusterHaloResumeSnapRef.current = false;
      }
      if (filterMotionActive && !ftEarly.haloFrozen) {
        const retained = nodes.filter((n) => !ftEarly.entering.has(nodeStableKey(n)));
        clusterHaloSmoothRef.current = snapClusterHaloState(
          retained.length ? retained : nodes,
          resolveClusterStance
        );
        ftEarly.haloFrozen = true;
      }
      const breathEpoch = clusterHaloBreathEpochRef.current;
      const haloNowMs = breathEpoch != null ? breathEpoch : performance.now();
      if (breathEpoch != null) clusterHaloBreathEpochRef.current = null;
      clusterHaloSmoothRef.current = drawClusterHalos(
        ctx,
        nodes,
        resolveClusterStance,
        haloNowMs,
        clusterHaloCacheRef.current,
        clusterHaloSmoothRef.current,
        filterMotionActive ? { freeze: true, palette: haloPalette } : { palette: haloPalette }
      );
    }

    ctx.restore();

    // Legacy stance anchor zones (production default when cluster halos are off).
    if (!showClusterHalo) {
      const r = regionRef.current;
      const againstCx = r?.stanceCenterX?.[STANCE.AGAINST] ?? (w * 0.33);
      const neutralCx = r?.stanceCenterX?.[STANCE.NEUTRAL] ?? (w * 0.5);
      const approveCx = r?.stanceCenterX?.[STANCE.APPROVE] ?? (w * 0.67);
      const zoneCyWorld = h / 2;
      const againstX = againstCx * scale + tx;
      const neutralX = neutralCx * scale + tx;
      const approveX = approveCx * scale + tx;
      const zoneY = zoneCyWorld * scale + ty;
      // Viewport size (not the overscanned capture size) so captures match.
      const baseRadius = Math.min(viewCw, viewCh) * (isFirefoxBrowser ? 0.28 : 0.31);
      const zoneRadius = Math.max(120, Math.min(420, baseRadius));
      const getZone = (key, rgb, alpha) => {
        const cacheKey = `${key}|${rgb.join(",")}|${Math.round(zoneRadius)}|${alpha}|${glowProfile.id}`;
        const cache = stanceZoneCacheRef.current;
        if (cache.has(cacheKey)) return cache.get(cacheKey);
        const sprite = createStanceZoneSprite(rgb, zoneRadius, alpha);
        if (cache.size > 24) cache.clear();
        cache.set(cacheKey, sprite);
        return sprite;
      };
      const zoneAlphaMul = glowProfile.zoneAlphaMultiplier;
      const zoneProposal = activeProposalRef.current;
      const redZone = getZone("red", stanceZoneRgb(zoneProposal, "against"), (isFirefoxBrowser ? 0.055 : 0.07) * zoneAlphaMul);
      const neutralZone = getZone("neutral", stanceZoneRgb(zoneProposal, "neutral"), (isFirefoxBrowser ? 0.032 : 0.042) * zoneAlphaMul);
      const greenZone = getZone("green", stanceZoneRgb(zoneProposal, "approve"), (isFirefoxBrowser ? 0.055 : 0.07) * zoneAlphaMul);
      const drawZone = (sprite, cx, cy) => {
        const rad = sprite.width / 2;
        ctx.drawImage(sprite, cx - rad, cy - rad);
      };
      drawZone(redZone, againstX, zoneY);
      drawZone(neutralZone, neutralX, zoneY);
      drawZone(greenZone, approveX, zoneY);
    }

    ctx.save();
    ctx.translate(tx, ty);
    ctx.scale(scale, scale);

    const radius = (side) => Math.min(14, side * 0.22);
    const ft = filterTransitionRef.current;
    // filterMotionActive already computed above for fit/halo freezing.
    const glowQuality =
      ft.simplifyGlow && filterMotionActive
        ? Math.min(glowProfile.quality, isFirefoxBrowser ? 0.4 : 0.55)
        : glowProfile.quality;
    const nonEmphasizedGlowPasses =
      ft.simplifyGlow && filterMotionActive ? 1 : glowProfile.nonEmphasizedPasses;
    const sparseNodeCount = Array.isArray(nodes) ? nodes.length : 0;
    const sparseGlowMul = sparseGlowFootprintMultiplier(sparseNodeCount);
    const getGlow = (aura, drawSide, emphasize) => {
      const bucketSide = Math.max(6, Math.round(drawSide));
      const key = `${aura}|${bucketSide}|${emphasize ? "1" : "0"}|${glowProfile.id}|${glowQuality}|g${sparseGlowMul}`;
      const cacheKey = `${GLOW_CACHE_VERSION}|${key}`;
      const cache = glowCacheRef.current;
      if (cache.has(cacheKey)) return cache.get(cacheKey);
      const sprite = createGlowSprite(aura, bucketSide, emphasize, glowQuality, {
        blurMultiplier: (glowProfile.blurMultiplier || 1) * sparseGlowMul,
        opacityMultiplier: glowProfile.opacityMultiplier,
        padMultiplier: sparseGlowMul,
      });
      if (cache.size > 420) cache.clear();
      cache.set(cacheKey, sprite);
      return sprite;
    };
    // Paint target of drawNode: the main canvas, or a static selection run
    // surface; `dskipGlow` paints a run's coverage (avatars and strokes only).
    let dctx = ctx;
    let dskipGlow = false;
    const drawNode = (n, scaleFactor, emphasize = false, motionOverride = null) => {
      const shouldDim =
        !playbackActive &&
        dimOthersEnabled &&
        Boolean(curSelected) &&
        n.handle !== curSelected;
      dctx.save();
      if (shouldDim) {
        dctx.globalAlpha *= 0.6;
      }
      let nodeX = n.x;
      let nodeY = n.y;
      let motionScale = 1;
      let motionOpacity = 1;
      if (motionOverride) {
        nodeX = motionOverride.x;
        nodeY = motionOverride.y;
        motionScale = motionOverride.scale ?? 1;
        motionOpacity = motionOverride.opacity ?? 1;
      } else if (filterMotionActive) {
        const key = nodeStableKey(n);
        const ent = ft.entering.get(key);
        if (ent) {
          if (ft.entersStartedAt <= 0) {
            dctx.restore();
            return;
          }
          if (ent.opacity <= 0.01 && ent.progress < 0.01) {
            dctx.restore();
            return;
          }
          nodeX = ent.x;
          nodeY = ent.y;
          motionScale = ent.scale ?? 1;
          motionOpacity = ent.opacity ?? 1;
        }
      }
      if (motionOpacity < 1) dctx.globalAlpha *= Math.max(0, motionOpacity);
      const drawScale = scaleFactor * motionScale;
      const drawHalf = (n.side * drawScale) / 2;
      const drawX = nodeX - drawHalf;
      const drawY = nodeY - drawHalf;
      const drawSide = n.side * drawScale;
      const r = radius(drawSide);
      const isSelected = curSelected && n.handle === curSelected;
      const isHovered = curHover && n.handle === curHover.handle;
      const isInSearch = qset ? qset.has(n.handle) : true;
      const alpha = playbackActive || isInSearch ? 1 : 0.12;
      const stance = getNodeStance(n, labels);
      const aura = stanceColor(stance, activeProposalRef.current);
      const baseFill =
        aura && n.tweetCount > 0
          ? aura.replace(/[\d.]+\)$/, `${0.16 * alpha})`)
          : n.tweetCount > 0
            ? "rgba(40,45,55," + alpha + ")"
            : "rgba(70,75,85," + alpha + ")";
      const baseStroke = aura
        ? aura.replace(/[\d.]+\)$/, `${0.72 * alpha})`)
        : "rgba(120,130,150," + alpha + ")";
      if (aura && !dskipGlow && !(ft.simplifyGlow && filterMotionActive && !emphasize)) {
        const hasBreathingHalo =
          useBreathingHalo &&
          breathingHaloHandlesRef.current.has(normalizeHandle(n.handle));
        if (!hasBreathingHalo) {
          const glow = getGlow(aura, drawSide, emphasize);
          if (glow && glow.canvas) {
            dctx.save();
            dctx.globalCompositeOperation = "lighter";
            dctx.globalAlpha = emphasize ? 1 : 1;
            dctx.drawImage(glow.canvas, drawX - glow.pad, drawY - glow.pad);
            if (!emphasize) {
              // Multi-pass only on non-Firefox profile.
              for (let p = 1; p < nonEmphasizedGlowPasses; p++) {
                dctx.drawImage(glow.canvas, drawX - glow.pad, drawY - glow.pad);
              }
            }
            dctx.restore();
          }
        }
      }

      const img = drawableGraphAvatar(resolveDrawAvatarUrl(n), drawSide * scale * dpr);
      if (img && img.complete && img.naturalWidth > 0) {
        if (isPerfDebugEnabled()) {
          perfSetMs("firstAvatarPaintMs", perfNowSinceNav());
        }
        dctx.save();
        dctx.beginPath();
        if (typeof dctx.roundRect === "function") {
          dctx.roundRect(drawX, drawY, drawSide, drawSide, r);
        } else {
          dctx.rect(drawX, drawY, drawSide, drawSide);
        }
        dctx.clip();
        // Preserve photo detail when a large source is reduced to an avatar.
        // Keep this inside the avatar save/restore: glows and layers are unchanged.
        dctx.imageSmoothingQuality = "high";
        dctx.drawImage(img, drawX, drawY, drawSide, drawSide);
        dctx.restore();
      } else {
        dctx.fillStyle = baseFill;
        dctx.beginPath();
        if (typeof dctx.roundRect === "function") {
          dctx.roundRect(drawX, drawY, drawSide, drawSide, r);
        } else {
          dctx.rect(drawX, drawY, drawSide, drawSide);
        }
        dctx.fill();
      }
      dctx.strokeStyle = baseStroke;
      dctx.lineWidth = (isSelected ? 3 : isHovered ? 2 : 1) / scale;
      dctx.beginPath();
      if (typeof dctx.roundRect === "function") {
        dctx.roundRect(drawX, drawY, drawSide, drawSide, r);
      } else {
        dctx.rect(drawX, drawY, drawSide, drawSide);
      }
      dctx.stroke();
      dctx.restore();
      // Badges are placed and painted after every avatar, in screen space, so a
      // badge can be rejected when it would touch any neighbour's current extent.
      const handleKey = normalizeHandle(n.handle);
      frameAvatars.push({
        key: handleKey,
        node: motionOverride ? null : n,
        x: drawX * scale + tx,
        y: drawY * scale + ty,
        side: drawSide * scale,
        eligible: !motionOverride && Boolean(resolveDrawExplanation(n)),
        priority: isSelected ? 3e6 : handleKey === kbFocusHandleRef.current ? 2e6 : isHovered ? 1e6 : drawSide,
        alpha: alpha * (shouldDim ? 0.6 : 1) * Math.max(0, motionOpacity),
      });
    };
    const frameAvatars = [];

    const curHover = hoverRef.current;
    const curSelected = selectedHandleRef.current;

    // Selection animation frame eligible for the cached static layer: nothing
    // but the selection layers (and the time-animated breathing halos) changes.
    const selTr = selectionFxRef.current.tr;
    const selCacheEligible =
      !isCapture &&
      Boolean(selTr?.animating) &&
      !filterMotionActive &&
      !playbackActive &&
      !introActive &&
      !cameraInteractingRef.current &&
      ft.exiting.length === 0 &&
      // Comparison switch for ?debugPerformance=1 sessions only (pixel tests).
      !(isPerfDebugEnabled() && window.__chSelectionStaticLayer === false);
    if (!isCapture && !selCacheEligible && selectionStaticCacheRef.current) {
      // Animation over (or interrupted): drop the cache and free its surfaces.
      selectionStaticCacheRef.current = null;
      selectionStaticPendingRef.current = null;
      for (const c of selectionStaticCanvasRef.current || []) {
        c.width = 0;
        c.height = 0;
      }
      selectionStaticCanvasRef.current = null;
    }
    // Halos (cluster and breathing) stay live and in place: the static layer is
    // a transparent portrait layer composited above them.

    const drawBreathingHalos = () => {
      if (useBreathingHalo && breathingHaloHandlesRef.current.size > 0) {
        const breathingReducedMotion = readReducedMotionPreference();
        const breathNowMs = performance.now();
        for (const n of nodes) {
          const handleKey = normalizeHandle(n.handle);
          if (!breathingHaloHandlesRef.current.has(handleKey)) continue;
          if (!playbackShowsWorldNode(n)) continue;
          if (!introShowsWorldNode(n)) continue;
          const stance = getNodeStance(n, labels);
          const aura = stanceColor(stance, activeProposalRef.current);
          if (!aura) continue;
          const glow = getGlow(aura, n.side, false);
          if (!glow?.canvas) continue;
          const breathAlpha = breathingHaloAlpha(
            breathNowMs,
            breathingHaloPhaseOffsetMs(n.handle),
            breathingReducedMotion
          );
          const drawHalf = n.side / 2;
          ctx.save();
          ctx.globalCompositeOperation = "lighter";
          ctx.globalAlpha = breathAlpha;
          ctx.drawImage(glow.canvas, n.x - drawHalf - glow.pad, n.y - drawHalf - glow.pad);
          for (let p = 1; p < nonEmphasizedGlowPasses; p++) {
            ctx.drawImage(glow.canvas, n.x - drawHalf - glow.pad, n.y - drawHalf - glow.pad);
          }
          ctx.globalAlpha = 1;
          ctx.globalCompositeOperation = "source-over";
          ctx.restore();
        }
      }
    };
    drawBreathingHalos();

    const base = [], hovered = [], selected = [];
    const hoverScale = 1.14;
    const selectedScaleBase = isFirefoxBrowser ? 1.72 : 2;
    const selectedPulseScale =
      pulseSelectedEnabled && curSelected
        ? 1 + Math.sin(performance.now() * 0.005) * 0.06
        : 1;
    const selectedScale = selectedScaleBase * selectedPulseScale;
    const cullMargin = 28;
    const isVisible = (n, scaleFactor) => {
      const halfPx = (n.side * scaleFactor * scale) / 2;
      const sx = n.x * scale + tx;
      const sy = n.y * scale + ty;
      return (
        sx + halfPx >= -cullMargin &&
        sx - halfPx <= cw + cullMargin &&
        sy + halfPx >= -cullMargin &&
        sy - halfPx <= ch + cullMargin
      );
    };
    // A small ring beyond the viewport whose portraits are fetched (not drawn), so
    // a short pan reveals loaded portraits rather than empty boxes.
    const prefetchMargin = Math.round(Math.max(cw, ch) * 0.15);
    const isNearViewport = (n) => {
      const halfPx = (n.side * scale) / 2;
      const sx = n.x * scale + tx;
      const sy = n.y * scale + ty;
      return (
        sx + halfPx >= -prefetchMargin &&
        sx - halfPx <= cw + prefetchMargin &&
        sy + halfPx >= -prefetchMargin &&
        sy - halfPx <= ch + prefetchMargin
      );
    };
    const selFx = selectionFxRef.current;
    const adminSelFxOn = selFx.handle != null;
    // Previously selected avatars still shrinking back after a switch/deselect.
    const shrinkingScale = new Map(
      (selFx.tr ? selFx.tr.shrinkingNodes() : []).map(({ node, scale }) => [node, scale])
    );
    const shrinking = [];
    for (const n of nodes) {
      if (!playbackShowsWorldNode(n)) continue;
      if (!introShowsWorldNode(n)) continue;
      if (curSelected && n.handle === curSelected) {
        // Selected node always draws (it may be enlarged well past the cull box).
        selected.push(n);
      } else if (shrinkingScale.has(n)) {
        // Drawn above neighbours at its current (shrinking) size; always drawn.
        shrinking.push(n);
      } else if (curHover && n.handle === curHover.handle) {
        if (isVisible(n, hoverScale)) hovered.push(n);
      } else if (isVisible(n, 1)) {
        base.push(n);
      } else if (isNearViewport(n)) {
        prefetchGraphAvatar(resolveDrawAvatarUrl(n), n.side * scale * dpr);
      }
    }
    /**
     * Base avatar pass of a selection animation frame (utils/selectionStaticLayer):
     * the longest runs of consecutive unmoved avatars are painted once into
     * transparent layers and blitted in their own slot of the original order;
     * moving avatars (and any run that fails revalidation) are drawn plainly.
     * Badge placement sees the same avatar list in the same order.
     */
    function paintSelectionFrameBase() {
      const MAX_RUNS = 8;
      const MIN_RUN = 6;
      const layers = selTr.layers();
      // Paint inputs of unselected base avatars. Selection layers are NOT part of
      // it: a run whose member moves, is selected or hovered fails the per-frame
      // check below and is painted plainly, so runs survive rapid switches.
      const key = [
        nodes, labels, qset, Boolean(curSelected), curHover?.handle ?? null, kbFocusHandleRef.current,
        scale, tx, ty, cw, ch, dpr, canvas.width, canvas.height,
        glowProfile.id, glowQuality, nonEmphasizedGlowPasses, dimOthersEnabled,
        activeProposalRef.current, worldLayerVersionRef.current, accountByHandleRef.current,
      ];
      let cache = selectionStaticCacheRef.current;
      if (
        !cache ||
        cache.key.length !== key.length ||
        !cache.key.every((v, i) => Object.is(v, key[i]))
      ) {
        cache = null;
      }
      const indexOf = new Map(base.map((n, i) => [n, i]));
      const entryOf = new Map();
      const drawPlain = (n) => {
        const before = frameAvatars.length;
        drawNode(n, 1, false);
        if (frameAvatars.length > before) entryOf.set(n, frameAvatars[frameAvatars.length - 1]);
      };
      // Valid cached runs at their current slot.
      const runAt = new Map();
      if (cache) {
        for (const run of cache.runs) {
          const at = locateRun(base, indexOf, run.members);
          if (at == null || !run.members.every((n, k) => n.x === run.xs[k] && n.y === run.ys[k])) continue;
          runAt.set(at, run);
        }
        // Rebuild (next frame, see below) once most cached coverage is lost.
        let covered = 0;
        for (const run of runAt.values()) covered += run.members.length;
        if (covered * 2 < cache.coverage) {
          cache = null;
          runAt.clear();
          selectionStaticCacheRef.current = null;
          selectionStaticPendingRef.current = null;
        }
      }
      // Build only when the same scene state repeats for a second frame: a rapid
      // switch whose state changes every frame never pays for unused surfaces.
      const pending = selectionStaticPendingRef.current;
      const keyRepeated =
        pending && pending.length === key.length && pending.every((v, i) => Object.is(v, key[i]));
      selectionStaticPendingRef.current = cache ? null : key;
      let built = null;
      if (!cache && keyRepeated) {
        // New runs: avatars a selection layer displaces never join a run. A
        // bystander nudged in flight fails its run's per-frame position check
        // and is then painted plainly with its run (never from a stale layer).
        const moving = new Set();
        for (const l of layers) for (const d of l.displaced) moving.add(d.node);
        const isMoving = (n) => moving.has(n);
        // Peak pixel budget of a build: the full-canvas scratch copy plus every
        // run surface (two per run). Retained after the build: run surfaces only.
        // Above the budget nothing is cached (fail closed: plain drawing).
        const graphPixels = canvas.width * canvas.height;
        const pixelCap = Math.min(graphPixels * 3, 12_000_000);
        let pixels = graphPixels;
        const runs = graphPixels * 2 <= pixelCap ? longestStaticRuns(base, isMoving, MIN_RUN, MAX_RUNS) : [];
        built = { key, runs: [] };
        const m = ctx.getTransform();
        let pool = selectionStaticCanvasRef.current;
        if (!pool) pool = selectionStaticCanvasRef.current = [];
        runs.forEach((r) => {
          const members = base.slice(r.start, r.end);
          // Device-pixel crop of everything the run paints (avatars + glows).
          let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
          for (const n of members) {
            const aura = stanceColor(getNodeStance(n, labels), activeProposalRef.current);
            const glow = aura ? getGlow(aura, n.side, false) : null;
            const half = n.side / 2;
            const pad = Math.max(glow?.pad || 0, 3 / Math.max(1e-6, scale));
            const ext = glow?.canvas ? Math.max(glow.canvas.width, glow.canvas.height) : n.side + pad * 2;
            const wx0 = n.x - half - pad, wy0 = n.y - half - pad;
            const wx1 = Math.max(n.x + half + pad, wx0 + ext), wy1 = Math.max(n.y + half + pad, wy0 + ext);
            bx0 = Math.min(bx0, wx0 * m.a + m.e);
            by0 = Math.min(by0, wy0 * m.d + m.f);
            bx1 = Math.max(bx1, wx1 * m.a + m.e);
            by1 = Math.max(by1, wy1 * m.d + m.f);
          }
          const cx = Math.max(0, Math.floor(bx0)), cy = Math.max(0, Math.floor(by0));
          const cw2 = Math.min(canvas.width, Math.ceil(bx1)) - cx, ch2 = Math.min(canvas.height, Math.ceil(by1)) - cy;
          // Two surfaces per run (see blit).
          if (cw2 <= 0 || ch2 <= 0 || pixels + 2 * cw2 * ch2 > pixelCap) return;
          pixels += 2 * cw2 * ch2;
          const surfaceAt = (slot) => {
            let surface = pool[slot];
            if (!surface) {
              surface = pool[slot] = document.createElement("canvas");
              surface.dataset.selectionRun = "1";
            }
            if (surface.width !== cw2 || surface.height !== ch2) {
              surface.width = cw2;
              surface.height = ch2;
            } else {
              surface.getContext("2d")?.clearRect(0, 0, cw2, ch2);
            }
            return surface;
          };
          const surface = surfaceAt(built.runs.length * 2);
          const cover = surfaceAt(built.runs.length * 2 + 1);
          const lctx = surface.getContext("2d");
          const cctx = cover.getContext("2d");
          if (!lctx || !cctx) return;
          built.runs.push({
            members,
            xs: members.map((n) => n.x),
            ys: members.map((n) => n.y),
            surface,
            lctx,
            cover,
            cctx,
            cx,
            cy,
            m,
            entries: null,
          });
        });
        // Release pool surfaces this build does not use (earlier selections,
        // previous sizes): only the surfaces of the current runs stay retained.
        for (let k = built.runs.length * 2; k < pool.length; k++) {
          pool[k].width = 0;
          pool[k].height = 0;
        }
        pool.length = built.runs.length * 2;
        for (const run of built.runs) runAt.set(indexOf.get(run.members[0]), run);
        built.coverage = built.runs.reduce((sum, run) => sum + run.members.length, 0);
        // Rasterize every run ON THE GRAPH CANVAS (the same raster path as a
        // plain draw; a detached canvas resamples portraits differently) and
        // copy the pixels out exactly. The frame so far is saved and restored
        // with pixel copies; nothing here is ever presented.
        if (built.runs.length) {
          const saved = document.createElement("canvas");
          saved.width = canvas.width;
          saved.height = canvas.height;
          const sctx = saved.getContext("2d");
          const copyInto = (target, source, sx, sy, w2, h2) => {
            target.save();
            target.setTransform(1, 0, 0, 1, 0, 0);
            target.globalAlpha = 1;
            target.globalCompositeOperation = "copy";
            target.drawImage(source, sx, sy, w2, h2, 0, 0, w2, h2);
            target.restore();
          };
          const clearGraph = () => {
            ctx.save();
            ctx.setTransform(1, 0, 0, 1, 0, 0);
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            ctx.restore();
          };
          let ok = false;
          if (sctx) {
            copyInto(sctx, canvas, 0, 0, canvas.width, canvas.height);
            try {
              for (const run of built.runs) {
                clearGraph();
                run.entries = [];
                for (const n of run.members) {
                  const before = frameAvatars.length;
                  drawNode(n, 1, false);
                  run.entries.push(frameAvatars.length > before ? frameAvatars[frameAvatars.length - 1] : null);
                  frameAvatars.length = before;
                }
                copyInto(run.lctx, canvas, run.cx, run.cy, run.surface.width, run.surface.height);
                // Coverage: avatars and strokes only (only its alpha is used).
                clearGraph();
                const keep = frameAvatars.length;
                dskipGlow = true;
                try {
                  for (const n of run.members) drawNode(n, 1, false);
                } finally {
                  dskipGlow = false;
                  frameAvatars.length = keep;
                }
                copyInto(run.cctx, canvas, run.cx, run.cy, run.cover.width, run.cover.height);
              }
              ok = true;
            } catch {
              ok = false; // fail closed: this frame and later ones draw plainly
            } finally {
              // Always put the frame back and release the scratch copy.
              copyInto(ctx, saved, 0, 0, canvas.width, canvas.height);
              saved.width = 0;
              saved.height = 0;
            }
          }
          if (!ok) {
            built.runs = [];
            built.coverage = 0;
            runAt.clear();
            for (const c of pool) {
              c.width = 0;
              c.height = 0;
            }
            pool.length = 0;
          }
        }
      }
      // Painting a run over D gives D·k + C per premultiplied pixel, alpha
      // included (additive glows add; an avatar/stroke of alpha a scales what is
      // below by 1 − a). `cover` holds alpha 1 − k (the run's avatars and
      // strokes alone); `surface` holds C (the run painted on transparent).
      // destination-out the cover (D·k), then add C: the same result as
      // painting the run, over the live halos.
      // ?debugPerformance=1 test hook: lets a test compare this cached base pass
      // with a same-frame replay of the plain pass (no analysis in the app).
      const refHook =
        isPerfDebugEnabled() && window.__chSelectionReference && typeof window.__chSelectionReference.after === "function"
          ? window.__chSelectionReference
          : null;
      refHook?.before?.(canvas);
      const blit = (run) => {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "destination-out";
        ctx.drawImage(run.cover, run.cx, run.cy);
        ctx.globalCompositeOperation = "lighter";
        ctx.drawImage(run.surface, run.cx, run.cy);
        ctx.restore();
      };
      let reused = 0;
      for (let i = 0; i < base.length; ) {
        const run = runAt.get(i);
        if (!run) {
          drawPlain(base[i]);
          i += 1;
          continue;
        }
        // Reuse = a run from an existing cache (not one built this frame).
        if (!built) reused += 1;
        run.members.forEach((n, k) => {
          if (run.entries[k]) entryOf.set(n, run.entries[k]);
        });
        blit(run);
        i += run.members.length;
      }
      if (built) selectionStaticCacheRef.current = built;
      if (refHook) {
        const m = ctx.getTransform();
        const replay = (rctx) => {
          rctx.setTransform(m);
          const keep = frameAvatars.length;
          dctx = rctx;
          try {
            for (const n of base) drawNode(n, 1, false);
          } finally {
            dctx = ctx;
            frameAvatars.length = keep;
          }
        };
        const faces = [];
        for (const n of base) {
          const e = entryOf.get(n);
          if (!e) continue;
          // Device px: the square, its corner radius and the (1 CSS px) border.
          const sideWorld = e.side / scale;
          faces.push({
            x: e.x * dpr,
            y: e.y * dpr,
            side: e.side * dpr,
            radius: radius(sideWorld) * scale * dpr,
            stroke: dpr,
          });
        }
        refHook.after(canvas, replay, { runs: runAt.size, reused, built: Boolean(built), faces });
      }
      // Same avatar list, same order as a full draw (badge placement).
      frameAvatars.length = 0;
      for (const n of base) {
        const e = entryOf.get(n);
        if (e) frameAvatars.push(e);
      }
    }
    if (selCacheEligible) {
      paintSelectionFrameBase();
    } else {
      for (const n of base) drawNode(n, 1, false);
    }
    for (const n of hovered) drawNode(n, hoverScale, true);
    for (const n of shrinking) {
      const sc = shrinkingScale.get(n) || 1;
      drawNode(n, curHover && n.handle === curHover.handle ? Math.max(sc, hoverScale) : sc, false);
    }
    for (const n of selected) {
      const useFx = adminSelFxOn && normalizeHandle(n.handle) === normalizeHandle(selFx.handle);
      drawNode(n, useFx ? selFx.scale : selectedScale, true);
    }

    // Temporary exit layer: filtered-out avatars fade/drift here, then drop out.
    if (ft.exiting.length) {
      for (const item of ft.exiting) {
        if (item.opacity <= 0.01) continue;
        drawNode(
          {
            handle: item.handle,
            x_user_id: item.x_user_id,
            side: item.side,
            half: item.half,
            avatarUrl: item.avatarUrl,
            tweetCount: item.tweetCount,
            seedStance: item.seedStance,
            followers: item.followers,
            bio: item.bio,
            accountCreatedAt: item.accountCreatedAt,
            x: item.x,
            y: item.y,
          },
          1,
          false,
          { x: item.x, y: item.y, scale: item.scale, opacity: item.opacity }
        );
      }
    }

    ctx.restore();

    if (isCapture) {
      // World layer for camera gestures: record the screen view it was drawn at
      // (without the overscan offset) and its avatar boxes in screen px.
      const layer = panLayerRef.current;
      layer.view = { scale, tx: tx - margin, ty: ty - margin };
      layer.avatars = frameAvatars.map((a) => ({ ...a, x: a.x - margin, y: a.y - margin }));
      layer.margin = margin;
      layer.dpr = dpr;
      layer.cw = viewCw;
      layer.ch = viewCh;
      layer.builtAt = performance.now();
      layer.valid = true;
      return;
    }
    paintScreenOverlay(ctx, frameAvatars, { cw, ch, dpr, labels, captionsAllowed: !introActive && !playbackActive });

    if (playbackActive && pb.currentHandle && (pb.phase === "hold" || pb.phase === "move")) {
      const nowOv = performance.now();
      const nh = normalizeHandle(pb.currentHandle);
      const nin = nodes.find((nn) => normalizeHandle(nn.handle) === nh);
      if (nin) {
        const stanceOv = getNodeStance(nin, labels);
        const auraOv = stanceColor(stanceOv, activeProposalRef.current);
        const finalCx = nin.x * scale + tx;
        const finalCy = nin.y * scale + ty;
        const finalSide = nin.side * scale;
        const bigMult = 2.45;
        const centerCx = cw / 2;
        const centerCy = ch / 2;
        const bigSide = Math.max(finalSide * bigMult, Math.min(cw, ch) * 0.2);
        let cx = centerCx;
        let cy = centerCy;
        let sidePx = bigSide;
        if (pb.phase === "move") {
          const tm = pb.moveMs > 0 ? clamp((nowOv - pb.phaseStart) / pb.moveMs, 0, 1) : 1;
          const e = tm < 0.5 ? 2 * tm * tm : 1 - (-2 * tm + 2) ** 2 / 2;
          cx = centerCx + (finalCx - centerCx) * e;
          cy = centerCy + (finalCy - centerCy) * e;
          sidePx = bigSide + (finalSide - bigSide) * e;
        }
        const drawX = cx - sidePx / 2;
        const drawY = cy - sidePx / 2;
        const rOv = Math.min(14, sidePx * 0.22);
        if (auraOv) {
          const glow = getGlow(auraOv, sidePx, true);
          if (glow?.canvas) {
            ctx.save();
            ctx.globalCompositeOperation = "lighter";
            ctx.drawImage(glow.canvas, drawX - glow.pad, drawY - glow.pad);
            ctx.restore();
          }
        }
        const img = drawableAvatar(resolveDrawAvatarUrl(nin));
        if (img?.complete && img.naturalWidth > 0) {
          ctx.save();
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
          } else {
            ctx.rect(drawX, drawY, sidePx, sidePx);
          }
          ctx.clip();
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(img, drawX, drawY, sidePx, sidePx);
          ctx.restore();
        } else {
          ctx.fillStyle = auraOv ? auraOv.replace(/[\d.]+\)$/, "0.22)") : "rgba(70,75,85,0.35)";
          ctx.beginPath();
          if (typeof ctx.roundRect === "function") {
            ctx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
          } else {
            ctx.rect(drawX, drawY, sidePx, sidePx);
          }
          ctx.fill();
        }
        ctx.strokeStyle = auraOv ? auraOv.replace(/[\d.]+\)$/, "0.85)") : "rgba(120,130,150,0.9)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(drawX, drawY, sidePx, sidePx, rOv);
        } else {
          ctx.rect(drawX, drawY, sidePx, sidePx);
        }
        ctx.stroke();
        // No badge on the transient playback avatar (not collision-placed).
      }
    }

    drawNewStancesOverlay(cw, ch, dpr);

    if (intro.captureSnapshotPending) {
      captureGraphSnapshot(cw, ch, dpr);
      intro.captureSnapshotPending = false;
      beginFlightDomAnimations(getNewStancesStagingView());
    }

    if (introBandLiftReleasePendingRef.current) {
      introBandLiftReleasePendingRef.current = false;
      requestAnimationFrame(() => {
        // A newer intro may have started since the previous one finished; never
        // clear its heading/labels with the old intro's release.
        if (newStancesIntroRef.current.active) return;
        setNewStancesUi((prev) => (prev.bandActive ? { ...prev, bandActive: false } : prev));
      });
    }
  }

  function historyPlaybackResolvePlayable() {
    const raw = stancePlaybackItemsRef.current;
    const nodeList = nodesRef.current || [];
    if (!raw?.length || !nodeList.length) return [];
    const out = [];
    const seen = new Set();
    for (const it of raw) {
      const h = normalizeHandle(it.handle);
      if (!h || seen.has(h)) continue;
      const n = nodeList.find((nn) => normalizeHandle(nn.handle) === h);
      if (!n || !n.hasUserStanceChange) continue;
      const stance = getNodeStance(n, labelsRef.current);
      if (!stance) continue;
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
      seen.add(h);
      out.push({ handle: n.handle });
    }
    return out;
  }

  function historyPlaybackAdvance(pb, now) {
    while (pb.index < pb.sequence.length) {
      const item = pb.sequence[pb.index];
      const h = normalizeHandle(item?.handle);
      const n = nodesRef.current.find((nn) => normalizeHandle(nn.handle) === h);
      pb.index += 1;
      if (!n || !n.hasUserStanceChange) continue;
      const stance = getNodeStance(n, labelsRef.current);
      if (!stance || !Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
      pb.currentHandle = n.handle;
      pb.phase = "hold";
      pb.phaseStart = now;
      return true;
    }
    return false;
  }

  function historyPlaybackTick() {
    const pb = historyPlaybackRef.current;
    if (!pb.active) return;
    const now = performance.now();
    const elapsed = now - pb.phaseStart;
    if (pb.phase === "hold") {
      if (elapsed >= pb.holdMs) {
        pb.phase = "move";
        pb.phaseStart = now;
      }
    } else if (pb.phase === "move") {
      if (elapsed >= pb.moveMs) {
        const ch = pb.currentHandle;
        if (ch) pb.played.add(normalizeHandle(ch));
        pb.phase = "gap";
        pb.phaseStart = now;
      }
    } else if (pb.phase === "gap") {
      if (elapsed >= pb.gapMs) {
        if (!historyPlaybackAdvance(pb, now)) {
          if (pb.rafId) cancelAnimationFrame(pb.rafId);
          pb.rafId = 0;
          pb.active = false;
          pb.currentHandle = null;
          pb.phase = "idle";
          pb.played = new Set();
          pb.sequence = [];
          setHistoryPlaybackHasFinishedOnce(true);
          setHistoryPlaybackPlaying(false);
          drawRef.current();
          return;
        }
      }
    }
    drawRef.current();
    pb.rafId = requestAnimationFrame(historyPlaybackTick);
  }

  function stopHistoryPlayback() {
    const pb = historyPlaybackRef.current;
    if (pb.rafId) cancelAnimationFrame(pb.rafId);
    pb.rafId = 0;
    pb.active = false;
    pb.currentHandle = null;
    pb.phase = "idle";
    pb.played = new Set();
    pb.sequence = [];
    pb.index = 0;
    setHistoryPlaybackPlaying(false);
    drawRef.current();
  }

  function applyStanceListsView(on) {
    if (on) {
      stopHistoryPlayback();
      setPlebsMode(false);
      setInfluencersMode(false);
      setManualEditMode(false);
      void setEqualAvatarSizePreference(false);
      setStanceListsViewEnabled(true);
    } else {
      setStanceListsViewEnabled(false);
    }
  }

  // Retained for optional re-enable of filter flights / stance-lists chrome / debug hooks.
  void beginFilterMembershipTransition;
  void applyStanceListsView;
  void parseDebugFilterTransitions;
  void prefersFilterReducedMotion;

  function beginHistoryPlayback() {
    cancelViewReset();
    const pb = historyPlaybackRef.current;
    if (pb.rafId) cancelAnimationFrame(pb.rafId);
    pb.rafId = 0;
    pb.active = false;
    pb.currentHandle = null;
    pb.phase = "idle";
    pb.played = new Set();
    pb.sequence = [];
    pb.index = 0;

    const sequence = historyPlaybackResolvePlayable();
    if (!sequence.length) return;

    const count = sequence.length;
    const totalBudget = 60000;
    const stepDuration = clamp(Math.round(totalBudget / count), 200, 520);
    const holdMs = clamp(Math.round(stepDuration * 0.24), 80, 120);
    const moveMs = clamp(Math.round(stepDuration * 0.62), 200, 340);
    const gapMs = Math.max(12, stepDuration - holdMs - moveMs);

    pb.active = true;
    pb.sequence = sequence;
    pb.index = 0;
    pb.holdMs = holdMs;
    pb.moveMs = moveMs;
    pb.gapMs = gapMs;
    setHistoryPlaybackPlaying(true);

    const t0 = performance.now();
    if (!historyPlaybackAdvance(pb, t0)) {
      pb.active = false;
      setHistoryPlaybackPlaying(false);
      drawRef.current();
      return;
    }
    pb.rafId = requestAnimationFrame(historyPlaybackTick);
    drawRef.current();
  }

  // Hit test squares (screen -> world using current view)
  /** The laid-out nodes belong to the question now on screen (never a previous one). */
  function sceneOwnedByActiveQuestion() {
    // A private question's scene is not owned (drawn, hit-tested, animated)
    // while the session's identity is being re-checked.
    if (identityCheckPendingRef.current && privateProposalIdsRef.current.has(activeProposalIdRef.current)) return false;
    return Boolean(activeProposalIdRef.current) && nodesProposalRef.current === activeProposalIdRef.current;
  }

  /** Wipe the main canvas bitmap now (the shell, and so the canvas, stays mounted across switches). */
  function clearCanvasNow() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext?.("2d");
    if (canvas && ctx) clearCanvasBitmap(ctx, canvas);
  }

  function hitTest(mx, my) {
    // A previous question's nodes are never interactive under another question.
    if (!sceneOwnedByActiveQuestion()) return null;
    // A visible badge protrudes past its avatar's corner; it selects that avatar.
    // Placement guarantees it never overlaps a neighbour, so no neighbour is stolen.
    if (!cameraInteractingRef.current) {
      const hits = badgeHitsRef.current;
      for (let i = hits.length - 1; i >= 0; i--) {
        if (badgeContains(hits[i].circle, mx, my) && nodesRef.current.includes(hits[i].node)) return hits[i].node;
      }
    }
    const v = viewRef.current || { scale: 1, tx: 0, ty: 0 };
    const wx = (mx - v.tx) / v.scale;
    const wy = (my - v.ty) / v.scale;
    const nodes = nodesRef.current;
    const ft = filterTransitionRef.current;
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const key = nodeStableKey(n);
      const ent = ft.entering.get(key);
      if (ent) {
        if (ft.entersStartedAt <= 0 || !isEnterHoverable(ent.progress || 0)) continue;
        const hx = ent.x;
        const hy = ent.y;
        const half = (n.side * (ent.scale || 1)) / 2;
        if (wx >= hx - half && wx <= hx + half && wy >= hy - half && wy <= hy + half) return n;
        continue;
      }
      const x = n.x - n.half;
      const y = n.y - n.half;
      if (wx >= x && wx <= x + n.side && wy >= y && wy <= y + n.side) return n;
    }
    return null;
  }

  function cancelViewReset() {
    const vr = viewResetRef.current;
    vr.epoch += 1;
    if (vr.rafId) cancelAnimationFrame(vr.rafId);
    vr.rafId = 0;
  }

  /** Ease the camera back to the default fit (zoom 1, no pan); reduced motion jumps. */
  function resetViewToDefault() {
    cancelViewReset();
    const from = { ...camRef.current };
    const target = defaultUserCamera();
    if (isAtCamera(from, target)) return;
    const vr = viewResetRef.current;
    const epoch = vr.epoch;
    const finish = () => {
      if (vr.epoch !== epoch) return;
      vr.rafId = 0;
      camRef.current = target;
      invalidatePanLayer();
      drawRef.current?.();
    };
    if (prefersGalaxyReducedMotion) {
      finish();
      return;
    }
    hoverRef.current = null;
    forceClearHoverUi();
    const t0 = performance.now();
    const step = (now) => {
      if (vr.epoch !== epoch) return;
      const t = Math.min(1, (now - t0) / VIEW_RESET_MS);
      if (t >= 1) {
        finish();
        return;
      }
      camRef.current = { ...camRef.current, ...interpolateCamera(from, target, easeOutCubic(t)) };
      invalidatePanLayer();
      drawRef.current?.();
      vr.rafId = requestAnimationFrame(step);
    };
    vr.rafId = requestAnimationFrame(step);
  }

  /**
   * Record a click/tap on the canvas; a second one on empty background, close in
   * time and space and not part of a drag, resets the view.
   */
  function noteCanvasTap(mx, my, dragged) {
    const tap = { t: performance.now(), x: mx, y: my, background: !hitTest(mx, my), dragged: Boolean(dragged) };
    const prev = lastPointerTapRef.current;
    if (isBackgroundDoubleGesture(prev, tap)) {
      lastPointerTapRef.current = null;
      resetViewToDefault();
      return;
    }
    lastPointerTapRef.current = tap;
  }
  tapAtPointRef.current = noteCanvasTap;

  function onMouseDown(e) {
    if (e.button !== 0) return;
    cancelViewReset();
    mouseDraggedRef.current = false;
    isPanningRef.current = true;
    panStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: camRef.current.panX,
      panY: camRef.current.panY,
    };
    refreshCanvasRect();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* pointer capture optional for mouse events */
    }
  }

  function onMouseUp() {
    isPanningRef.current = false;
    endCameraInteraction();
  }

  function onWheel(e) {
    e.preventDefault();
    cancelViewReset();
    lastPointerTapRef.current = null;
    // A wheel zoom is a camera interaction: it blits the world layer with an
    // anchored scale and ends with a sharp settle repaint after a short quiet.
    if (!cameraInteractingRef.current) {
      wheelInteractionRef.current = true;
      beginCameraInteraction();
    }
    const rect = canvasRectRef.current || e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const v = viewRef.current || { scale: 1, tx: 0, ty: 0 };
    const user = camRef.current;
    const wx = (mx - v.tx) / v.scale;
    const wy = (my - v.ty) / v.scale;
    const delta = -e.deltaY;
    const zoom = delta > 0 ? 1.08 : 1 / 1.08;
    user.scaleMul = clamp(user.scaleMul * zoom, 0.35, 6);
    // Keep the world point under the cursor fixed, using the fit at the new zoom.
    Object.assign(user, anchoredPan(fitForCamera(user.scaleMul), user.scaleMul, wx, wy, mx, my));
    camRef.current = user;
    noteZoomStep();
    scheduleDraw();
  }

  function onMouseMove(e) {
    if (isPanningRef.current) {
      const dx = e.clientX - panStartRef.current.x;
      const dy = e.clientY - panStartRef.current.y;
      if (!cameraInteractingRef.current && (Math.abs(dx) > 2 || Math.abs(dy) > 2)) {
        mouseDraggedRef.current = true;
        beginCameraInteraction();
      }
      camRef.current = {
        ...camRef.current,
        panX: panStartRef.current.panX + dx,
        panY: panStartRef.current.panY + dy,
      };
      // One draw per animation frame; no React state; no hover hit-test while dragging.
      scheduleDraw();
      return;
    }
    const rect = canvasRectRef.current || e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const n = hitTest(mx, my);
    const nextHover = n
      ? {
          x: mx,
          y: my,
          handle: n.handle,
          xUserId: n.x_user_id || null,
          stance: getNodeStance(n, labelsRef.current),
          followers: n.followers,
          followersKnown: n.followersKnown !== false,
          tweetCount: n.tweetCount,
          bio: n.bio,
          accountCreatedAt: n.accountCreatedAt,
          stanceExplanation: n.stanceExplanation || null,
        }
      : null;
    hoverRef.current = nextHover;
    if (!hoverRafScheduledRef.current) {
      hoverRafScheduledRef.current = true;
      requestAnimationFrame(() => {
        hoverRafScheduledRef.current = false;
        const nextHandle = hoverRef.current ? hoverRef.current.handle : null;
        if (hoverDrawHandleRef.current !== nextHandle) {
          hoverDrawHandleRef.current = nextHandle;
          drawRef.current();
        }
        updateHoverOverlay(hoverRef.current);
      });
    }
  }

  // Shared selection used by both desktop click and mobile tap so behavior
  // (popup open/close + manual-edit) stays identical across input types.
  function selectAtCanvasPoint(mx, my) {
    selectNode(hitTest(mx, my));
  }

  /** Same selection for mouse, touch and keyboard. */
  function selectNode(n) {
    if (!n) {
      setSelectedHandle(null);
      return;
    }
    setSelectedHandle(n.handle);
    if (manualEditMode && isPrivilegedEditor) {
      const targetHandle = normalizeHandle(n.handle);
      if (targetHandle && targetHandle === meHandleLower) {
        setManualEditError("Self-edit disabled in manual mode");
        return;
      }
      const account = accountByHandle.get(targetHandle) || null;
      const currentStance = normalizedStance(
        getStanceForHandle(labelsRef.current, targetHandle) || account?.stance || account?.position || n.seedStance || "neutral"
      );
      const base = getBase();
      const baseNoSlash = base.replace(/\/$/, "");
      const missingSrc = canonicalAvatarSrc(`${baseNoSlash}/avatars/_missing.svg?v=${AVATAR_REV}`);
      setManualEditTarget({
        proposalId: activeProposalId,
        handle: targetHandle || n.handle,
        x_user_id: String(account?.x_user_id ?? "").trim(),
        followers_count: Number(account?.followers_count ?? n.followers ?? 0) || 0,
        avatar_url: account?.avatar_url || account?.profile_image_url || "",
        avatar_path: account?.avatar_path || "",
        avatarSrc: resolveAvatarUrlForAccount(account || { ...n, handle: targetHandle }, baseNoSlash, missingSrc),
        currentStance,
      });
      setManualEditChoice(currentStance);
      setManualEditError("");
      if (!import.meta.env.PROD) {
        console.log("[manual-edit] selected", {
          handle: targetHandle || n.handle,
          x_user_id: String(account?.x_user_id ?? ""),
          currentStance,
        });
      }
    }
  }

  selectAtPointRef.current = selectAtCanvasPoint;

  function activateAvatarFromKeyboard(key) {
    if (!sceneOwnedByActiveQuestion()) return;
    const n = nodesRef.current.find((nn) => normalizeHandle(nn.handle) === key);
    if (n) selectNode(n);
  }

  function onClick(e) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    // Classify before selecting (selection may grow/move avatars).
    noteCanvasTap(mx, my, mouseDraggedRef.current);
    selectAtCanvasPoint(mx, my);
  }

  // Native touch listeners (attached non-passive so preventDefault stops page
  // scroll/pinch-zoom). One finger pans, two fingers pinch-zoom about the
  // midpoint — both feed the existing camRef transform. Desktop mouse/wheel
  // handlers are untouched.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const st = touchStateRef.current;
    const ZOOM_MIN = 0.35;
    const ZOOM_MAX = 6;
    const TAP_MOVE_TOLERANCE_PX = 8;

    function beginGesture(touches) {
      const rect = canvasRectRef.current || canvas.getBoundingClientRect();
      canvasRectRef.current = rect;
      if (touches.length >= 2) {
        const t0 = touches[0];
        const t1 = touches[1];
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
        const v = viewRef.current || { scale: 1, tx: 0, ty: 0 };
        st.mode = "pinch";
        st.startDist = dist;
        st.startScaleMul = camRef.current.scaleMul;
        st.midWorldX = (midX - v.tx) / v.scale;
        st.midWorldY = (midY - v.ty) / v.scale;
      } else if (touches.length === 1) {
        const t = touches[0];
        st.mode = "pan";
        st.startX = t.clientX;
        st.startY = t.clientY;
        st.startPanX = camRef.current.panX;
        st.startPanY = camRef.current.panY;
      } else {
        st.mode = "none";
      }
    }

    function onTouchStart(e) {
      e.preventDefault();
      cameraInteractApiRef.current.cancelViewReset?.();
      if (e.touches.length >= 2) cameraInteractApiRef.current.clearTapHistory?.();
      st.moved = false;
      beginGesture(e.touches);
      if (e.touches.length >= 2) {
        // Pinch blits the world layer with an anchored scale (captured now if a
        // one-finger pan has not already started the interaction).
        cameraInteractApiRef.current.begin();
      }
    }

    function onTouchMove(e) {
      e.preventDefault();
      if (st.mode === "pinch" && e.touches.length >= 2) {
        const rect = canvasRectRef.current || canvas.getBoundingClientRect();
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const midX = (t0.clientX + t1.clientX) / 2 - rect.left;
        const midY = (t0.clientY + t1.clientY) / 2 - rect.top;
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY) || 1;
        const nextScaleMul = clamp(st.startScaleMul * (dist / st.startDist), ZOOM_MIN, ZOOM_MAX);
        // Keep the world point under the initial midpoint locked to the current
        // midpoint → smooth pinch-zoom + two-finger pan in one gesture.
        const fit = cameraInteractApiRef.current.fitForCamera(nextScaleMul);
        camRef.current = {
          ...camRef.current,
          scaleMul: nextScaleMul,
          ...anchoredPan(fit, nextScaleMul, st.midWorldX, st.midWorldY, midX, midY),
        };
        st.moved = true;
        cameraInteractApiRef.current.noteZoomStep();
        cameraInteractApiRef.current.scheduleDraw();
      } else if (st.mode === "pan" && e.touches.length === 1) {
        const t = e.touches[0];
        const dx = t.clientX - st.startX;
        const dy = t.clientY - st.startY;
        if (Math.abs(dx) > TAP_MOVE_TOLERANCE_PX || Math.abs(dy) > TAP_MOVE_TOLERANCE_PX) {
          st.moved = true;
          if (!cameraInteractingRef.current) {
            cameraInteractApiRef.current.begin();
          }
        }
        // Panning preserves the current zoom level (scaleMul untouched).
        camRef.current = {
          ...camRef.current,
          panX: st.startPanX + dx,
          panY: st.startPanY + dy,
        };
        hoverRef.current = null;
        hoverDrawHandleRef.current = null;
        cameraInteractApiRef.current.scheduleDraw();
      }
    }

    function onTouchEnd(e) {
      if (st.mode === "pan" && !st.moved && e.touches.length === 0) {
        const t = e.changedTouches[0];
        if (t) {
          const rect = canvasRectRef.current || canvas.getBoundingClientRect();
          const mx = t.clientX - rect.left;
          const my = t.clientY - rect.top;
          // Classify before selecting (selection may grow/move avatars).
          if (tapAtPointRef.current) tapAtPointRef.current(mx, my, false);
          if (selectAtPointRef.current) selectAtPointRef.current(mx, my);
        }
      } else if (e.touches.length === 0) {
        // A pan or pinch is never half of a double tap.
        cameraInteractApiRef.current.clearTapHistory?.();
      }
      if (e.touches.length > 0) {
        // Fingers remain (e.g. lifting one of two) — re-init with what's left and
        // suppress a stray tap.
        beginGesture(e.touches);
        st.moved = true;
      } else {
        st.mode = "none";
        cameraInteractApiRef.current.end();
      }
    }

    canvas.addEventListener("touchstart", onTouchStart, { passive: false });
    canvas.addEventListener("touchmove", onTouchMove, { passive: false });
    canvas.addEventListener("touchend", onTouchEnd, { passive: false });
    canvas.addEventListener("touchcancel", onTouchEnd, { passive: false });
    return () => {
      canvas.removeEventListener("touchstart", onTouchStart);
      canvas.removeEventListener("touchmove", onTouchMove);
      canvas.removeEventListener("touchend", onTouchEnd);
      canvas.removeEventListener("touchcancel", onTouchEnd);
    };
  }, [stanceListsViewEnabled, loading, err]);

  const infoPagesOverlay = infoPagePath ? (
    <InfoPages
      page={infoPagePath}
      contactEmail={contactEmail}
      sessionTtlDays={sessionTtlDays}
      backupRetentionDays={backupRetentionDays}
      onClose={closeInfoPage}
    />
  ) : null;

  const brandTitle = (
    <div className="appHeader__brand" style={styles.brandWrap}>
      <img src={`${getBase()}/favicon.svg`} width="20" height="20" alt="" aria-hidden="true" style={{ flexShrink: 0 }} />
      <div className="appHeader__brandText" style={styles.title}>Consensus Health</div>
    </div>
  );

  // Synchronous, same-commit guard: the moment the question changes, the previous
  // question's canvas bitmap, selected card and details are not rendered under the
  // new header (effects that reset them run only after paint).
  // A load error is shown only for the question it belongs to.
  const questionErr = !showOverview && err && errProposalId === activeProposalId ? err : "";
  // A private question under a pending identity check is treated exactly like
  // data that does not belong to the active question: canvas hidden, list and
  // pointer input off, selection/history/overlays suppressed.
  const privateViewGated =
    identityCheckPending && !showOverview && privateProposalIdsRef.current.has(activeProposalId);
  const awaitingQuestionData =
    !showOverview && !questionErr && (accountsProposalId !== activeProposalId || privateViewGated);
  // Render-only stand-in: nothing below names or describes a gated private question.
  const shownProposal = privateViewGated ? null : activeProposal;
  const retryQuestionLoad = () => {
    noteLocalRosterWrite();
    setErr("");
    setErrProposalId(null);
    setErrRequestId("");
    setLoading(true);
    setDataReloadToken((n) => n + 1);
  };

  // Full-page loading and error screens are for the very first load only. Later
  // question changes keep the shell mounted with a destination-scoped status in
  // the galaxy area (see galaxyStatus below).
  if ((loading || awaitingQuestionData) && !hasLoadedOnce) {
    return (
      <div style={styles.page}>
        <div style={styles.header}>
          {brandTitle}
          <div style={styles.sub}>Loading data…</div>
        </div>
        {infoPagesOverlay}
      </div>
    );
  }

  const loadErrorBody = (
    <>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Consensus Health is having trouble loading</div>
      <div style={{ whiteSpace: "pre-wrap", marginBottom: 10 }}>
        The community map or readiness check failed. This is usually temporary — try again in a
        moment.
      </div>
      {errRequestId ? (
        <div style={{ whiteSpace: "pre-wrap", opacity: 0.75, marginBottom: 12, fontSize: 12 }}>
          Reference: {errRequestId}
        </div>
      ) : null}
      <button type="button" className="toolbarBtn" onClick={retryQuestionLoad}>
        Retry
      </button>
    </>
  );

  if (questionErr && !hasLoadedOnce) {
    return (
      <div style={styles.page}>
        <div style={styles.header}>
          {brandTitle}
          <div style={styles.sub}>Temporarily unavailable</div>
        </div>
        <div style={styles.errBox} role="alert">
          {loadErrorBody}
        </div>
        {infoPagesOverlay}
      </div>
    );
  }

  // In-shell status for the active question only (after the first load).
  // Current question / view explanation: inline footer on desktop, info panel on
  // mobile — the same content either way.
  const footerNoteContent = (
    <>
      <div style={styles.footerNoteLine}>
        <span>
          {isFinalProposal(activeProposal)
            ? "Final positions are self-reported or curated and are now read-only."
            : activeProposal?.bipNumber == null
              ? "Answers are self-reported by authenticated accounts for this open question. Not a binding vote."
              : "Positions are self-reported by authenticated accounts for this ongoing proposal."}
        </span>
        {isFinalProposal(activeProposal) ? <CuratedStanceInfo /> : null}
      </div>
      {stanceListsViewEnabled ? (
        <div>Within each stance: avatar + @username, multi-column grid, followers (highest first).</div>
      ) : equalAvatarSizeEnabled ? (
        <div>
          Equal-size avatars packed to fill the screen; within each stance, highest followers fill
          left-to-right, then down.
        </div>
      ) : (
        <div>Size of avatars is proportional to number of followers.</div>
      )}
    </>
  );

  const galaxyStatus = showOverview ? null : questionErr ? (
    <div className="galaxyLoadState galaxyLoadState--error" style={{ ...styles.errBox, margin: 0 }} role="alert">
      {loadErrorBody}
    </div>
  ) : !galaxyTravel && (awaitingQuestionData || (loading && accounts.length === 0)) ? (
    <div className="galaxyLoadState" role="status" data-testid="galaxy-loading">
      <span className="galaxyLoadState__spinner" aria-hidden="true" />
      Loading {shownProposal?.shortName || "galaxy"}…
    </div>
  ) : null;
  const questionDataHidden = awaitingQuestionData || Boolean(questionErr);
  // While the overlap is loading or failed, its status is the ONE message over
  // the galaxy: other filters' empty states (explanations, join date, empty
  // galaxy) wait until it is ready, so messages never stack on each other.
  const stanceOverlapStatusShown =
    !loading && !questionDataHidden && stanceOverlapMode && stanceOverlapData.status !== "ok";

  return (
    <div
      style={{
        ...styles.page,
        ...(showOverview
          ? {
              background:
                "radial-gradient(ellipse 85% 38% at 50% -8%, rgba(30, 41, 59, 0.35) 0%, rgba(2, 6, 23, 0.85) 42%, #000 72%)",
            }
          : adminGalaxiesEnabled && activeProposal?.visualTheme
            ? {
                background: `radial-gradient(ellipse 85% 38% at 50% -8%, ${activeProposal.visualTheme.nebulaFrom} 0%, ${activeProposal.visualTheme.nebulaTo} 42%, #000 72%)`,
              }
            : null),
      }}
      onPointerMove={
        adminGalaxiesEnabled && !showOverview && !prefersGalaxyReducedMotion
          ? (e) => {
              if (e.pointerType === "touch") return;
              if (cameraInteractingRef.current) return;
              const nx = (e.clientX / window.innerWidth - 0.5) * 2;
              const ny = (e.clientY / window.innerHeight - 0.5) * 2;
              parallaxNearRef.current = { x: -nx * 6, y: -ny * 4 };
              const root = e.currentTarget;
              if (parallaxRafRef.current) return;
              parallaxRafRef.current = requestAnimationFrame(() => {
                parallaxRafRef.current = 0;
                const { x, y } = parallaxNearRef.current;
                root.style.setProperty("--gx-par-nx", `${x.toFixed(2)}px`);
                root.style.setProperty("--gx-par-ny", `${y.toFixed(2)}px`);
              });
            }
          : undefined
      }
    >
      <div ref={headerRef} className="appHeader" style={styles.header}>
        {brandTitle}
        <div
          ref={searchWrapRef}
          className={`appHeader__search${searchOpen ? " is-open" : ""}`}
          style={styles.searchWrap}
        >
          {/* The toggle stays in place while search is open and becomes its close
              control (idea from contributor PR #3, w-s-bitcoin). */}
          <button
            ref={searchToggleRef}
            type="button"
            className="searchToggleBtn"
            onClick={() => (searchOpen ? closeSearch({ restoreFocus: true }) : setSearchOpen(true))}
            title={searchOpen ? "Close search" : "Search @handle"}
            aria-label={searchOpen ? "Close search" : "Search @handle"}
            aria-expanded={searchOpen}
          >
            {searchOpen ? (
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  d="M6 6l12 12M18 6 6 18"
                />
              </svg>
            ) : (
              <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                <path
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m21 21-4.3-4.3M11 18a7 7 0 1 1 0-14 7 7 0 0 1 0 14Z"
                />
              </svg>
            )}
          </button>
          {searchOpen ? (
            <>
              <input
                ref={searchInputRef}
                className="appInput appHeader__searchInput"
                style={styles.search}
                placeholder="Search @handle..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setDropdownHoverHandle(null);
                }}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  // Enter selects only a result in the CURRENT list: the hovered one
                  // if it is still listed, else the first. Nothing while loading.
                  const pick = pickSearchEnterResult(dropdownHoverHandle, searchDropdownResults);
                  if (!pick) return;
                  e.preventDefault();
                  setSelectedHandle(pick);
                  closeSearch({ restoreFocus: false });
                }}
                aria-label="Search @handle"
              />
              {search.trim() !== "" && searchDropdownResults.length === 0 && (
                <div style={styles.searchDropdown} className="appHeader__searchDropdown" role="status">
                  <div style={{ ...styles.searchDropdownItem, cursor: "default", opacity: 0.66 }}>
                    {awaitingQuestionData
                      ? "Loading…"
                      : `No matching @handle in ${shownProposal?.shortName || "this galaxy"}`}
                  </div>
                </div>
              )}
              {search.trim() !== "" && searchDropdownResults.length > 0 && (
                <div style={styles.searchDropdown} className="appHeader__searchDropdown">
                  {searchDropdownResults.map((handle) => (
                    <button
                      key={handle}
                      type="button"
                      style={{
                        ...styles.searchDropdownItem,
                        background: dropdownHoverHandle === handle ? "rgba(255,255,255,0.1)" : undefined,
                      }}
                      onClick={() => {
                        setSelectedHandle(handle);
                        closeSearch({ restoreFocus: false });
                      }}
                      onMouseEnter={() => setDropdownHoverHandle(handle)}
                      onMouseLeave={() => setDropdownHoverHandle(null)}
                    >
                      @{handle}
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
        <div className="appHeader__center" style={styles.headerCenter}>
          {showOverview ? (
            <div className="consensusOverviewHeader">
              <div className="consensusOverviewHeader__title">
                {overviewHeading(listOverviewOngoingProposals(proposalCatalog).length)}
              </div>
              <div className="consensusOverviewHeader__meta">Consensus Overview</div>
            </div>
          ) : adminGalaxiesEnabled ? (
            <Suspense fallback={<div className="galaxyHeaderNav" aria-hidden="true" />}>
              <ConsensusUniverseChrome
                slot="header"
                proposalId={activeProposalId}
                catalog={viewProposalCatalog}
                // Stays usable during a travel: the latest pick wins (navIntent).
                disabled={false}
                onNavigate={travelToGalaxy}
                onPrefetch={requestRosterPrefetch}
                onOverview={goToOverview}
              />
            </Suspense>
          ) : null}
          {!showOverview && selectedHandle && !questionDataHidden ? (
            <div
              className={`selectedUserCard${selectedHeaderExplanation ? " selectedUserCard--withExplanation" : ""}`}
              role="status"
              aria-live="polite"
            >
              <div className="selectedUserCard__identity">
                <img
                  src={selectedHeaderAvatarSrc}
                  alt=""
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    const fallback = missingAvatarSrcUrl();
                    if (canonicalAvatarSrc(e.currentTarget.src) !== fallback) e.currentTarget.src = fallback;
                  }}
                  className="selectedUserCard__avatar"
                />
                <div className="selectedUserCard__meta">
                  <a
                    href={`https://x.com/${encodeURIComponent(selectedHandle)}`}
                    target="_blank"
                    rel="noreferrer"
                    className="selectedUserCard__handle"
                    title="Open profile on X"
                  >
                    @{selectedHandle}
                  </a>
                  <span
                    className="selectedUserCard__stance"
                    style={{
                      color: stanceHeaderColor(selectedHeaderStance, activeProposal),
                      textTransform: activeProposal?.bipNumber == null ? "none" : undefined,
                    }}
                  >
                    {stanceLabel(activeProposal, selectedHeaderStance) || selectedHeaderStance || "unlabeled"}
                  </span>
                </div>
              </div>
              {selectedHeaderExplanation ? (
                <div className="selectedUserCard__explanation">
                  <div className="selectedUserCard__explanationLabel">
                    {capitalizeWord(answerNoun(shownProposal))} explanation
                  </div>
                  {selectedHeaderExplanation.text ? (
                    <div className="selectedUserCard__explanationText">{selectedHeaderExplanation.text}</div>
                  ) : null}
                  {selectedHeaderExplanation.url ? (
                    <a
                      className="selectedUserCard__explanationLink"
                      href={selectedHeaderExplanation.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      View post on X
                    </a>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
        <div className="appHeader__controls" style={styles.controls}>
          <div style={styles.accountBar}>
          <div ref={adminOptionsRef} style={styles.optionsWrap}>
            <button
              type="button"
              className="toolbarBtn"
              onClick={() => setAdminOptionsOpen((v) => !v)}
              disabled={Boolean(me?.authenticated) && authBusy}
              title="Options"
              aria-haspopup="menu"
              aria-expanded={adminOptionsOpen}
            >
              Options
            </button>
            {adminOptionsOpen && (
              <div ref={optionsMenuRef} style={styles.optionsMenu}>
                {!showOverview ? (
                  <label style={styles.optionsItem}>
                    <input
                      type="checkbox"
                      checked={explanationsOnly}
                      onChange={(e) => setExplanationsOnly(e.target.checked)}
                      aria-label="With explanations"
                    />
                    <span>With explanations</span>
                    <span style={styles.optionsState}>{explanationsOnly ? "ON" : "OFF"}</span>
                  </label>
                ) : null}
                <label style={styles.optionsItem}>
                  <input
                    type="checkbox"
                    checked={equalAvatarSizeEnabled}
                    onChange={(e) => {
                      const v = e.target.checked;
                      if (v) {
                        stopHistoryPlayback();
                      }
                      setEqualAvatarSizePreference(v);
                    }}
                  />
                  <span>Equal avatar size</span>
                  <span style={styles.optionsState}>{equalAvatarSizeEnabled ? "ON" : "OFF"}</span>
                </label>
                <label style={styles.optionsItem}>
                  <input
                    type="checkbox"
                    checked={plebsMode}
                    onChange={(e) => {
                      const v = e.target.checked;
                      if (v) {
                        stopHistoryPlayback();
                        setInfluencersMode(false);
                      }
                      setPlebsMode(v);
                    }}
                  />
                  <span>Plebs (&lt;3k followers)</span>
                  <span style={styles.optionsState}>{plebsMode ? "ON" : "OFF"}</span>
                </label>
                <label style={styles.optionsItem}>
                  <input
                    type="checkbox"
                    checked={influencersMode}
                    onChange={(e) => {
                      const v = e.target.checked;
                      if (v) {
                        stopHistoryPlayback();
                        setPlebsMode(false);
                      }
                      setInfluencersMode(v);
                    }}
                  />
                  <span>Influencers (&gt;3k followers)</span>
                  <span style={styles.optionsState}>{influencersMode ? "ON" : "OFF"}</span>
                </label>
                {showStanceSourceFilters ? (
                  <>
                    <label style={styles.optionsItem}>
                      <input
                        type="checkbox"
                        checked={seedOnlyMode}
                        onChange={(e) => {
                          const v = e.target.checked;
                          if (v) {
                            stopHistoryPlayback();
                            setSelfReportedMode(false);
                          }
                          setSeedOnlyMode(v);
                        }}
                      />
                      <span>Seeded only (never self-set)</span>
                      <span style={styles.optionsState}>{seedOnlyMode ? "ON" : "OFF"}</span>
                    </label>
                    <label style={styles.optionsItem}>
                      <input
                        type="checkbox"
                        checked={selfReportedMode}
                        onChange={(e) => {
                          const v = e.target.checked;
                          if (v) {
                            stopHistoryPlayback();
                            setSeedOnlyMode(false);
                          }
                          setSelfReportedMode(v);
                        }}
                      />
                      <span>Self-set stances only</span>
                      <span style={styles.optionsState}>{selfReportedMode ? "ON" : "OFF"}</span>
                    </label>
                  </>
                ) : null}
                {showStanceOverlapFilter ? (
                  <label style={styles.optionsItem} data-testid="stance-overlap-option">
                    <input
                      type="checkbox"
                      checked={stanceOverlapMode}
                      onChange={(e) => {
                        const v = e.target.checked;
                        if (v) stopHistoryPlayback();
                        setStanceOverlapPreference(v);
                      }}
                    />
                    <span>Never freeze + BIP110 approve</span>
                    <span style={styles.optionsState}>{stanceOverlapMode ? "ON" : "OFF"}</span>
                  </label>
                ) : null}
                <label style={styles.optionsItem}>
                  <input
                    type="checkbox"
                    checked={joinDateFilterEnabled}
                    onChange={(e) => enableJoinDateFilter(e.target.checked)}
                  />
                  <span>X join date</span>
                  <span style={styles.optionsState}>{joinDateFilterEnabled ? "ON" : "OFF"}</span>
                </label>
                {joinDateFilterEnabled && joinDateMinYear != null && joinDateMaxYear != null ? (
                  <XJoinDateRangeSlider
                    boundMin={joinDateBoundMin}
                    boundMax={joinDateBoundMax}
                    minYear={joinDateMinYear}
                    maxYear={joinDateMaxYear}
                    onChange={onJoinDateRangeChange}
                    onCommit={onJoinDateRangeCommit}
                    showingCount={joinDateFilterStats.showingCount}
                    totalCount={joinDateFilterStats.totalCount}
                  />
                ) : null}
              </div>
            )}
          </div>
          {!me?.authenticated ? (
            <>
              <div style={styles.barDivider} aria-hidden="true" />
              <button type="button" className="toolbarBtn toolbarBtn--primary" onClick={beginLogin}>
                <span style={styles.btnInline}>
                  <span>Login with</span>
                  <svg viewBox="0 0 24 24" aria-hidden="true" style={styles.xLogoIcon}>
                    <path
                      fill="currentColor"
                      d="M18.244 2h3.308l-7.227 8.26L22.82 22h-6.648l-5.204-6.807L4.99 22H1.68l7.73-8.835L1 2h6.816l4.704 6.231L18.244 2Zm-1.16 18h1.833L6.82 3.894H4.853L17.084 20Z"
                    />
                  </svg>
                </span>
              </button>
            </>
          ) : (
            <>
              {!showOverview && !privateViewGated ? (
                <>
                  <div style={styles.barDivider} aria-hidden="true" />
                  {canChooseOwnStance ? (
                    <div
                      style={{ ...styles.stanceSegment, gridTemplateColumns: "1fr" }}
                      aria-label={
                        meHasStance && meStanceToolbar
                          ? `Your ${shownProposal?.title || "proposal"} position: ${meStanceToolbar.fullLabel}`
                          : `Choose your ${shownProposal?.title || "proposal"} position`
                      }
                    >
                      <button
                        type="button"
                        className={`stanceSeg stanceSeg--solo ${meStanceToolbar?.className || ""} ${
                          meHasStance ? "is-active" : ""
                        }`}
                        title={meHasStance ? "Change your position" : "Choose your position"}
                        onClick={openOwnStanceChoice}
                      >
                        {meHasStance && meStanceToolbar ? meStanceToolbar.label : "Choose position"}
                      </button>
                    </div>
                  ) : meHasStance && meStanceToolbar ? (
                    <div
                      style={{ ...styles.stanceSegment, gridTemplateColumns: "1fr" }}
                      aria-label={`Your recorded ${shownProposal?.title || "proposal"} position: ${meStanceToolbar.fullLabel}`}
                    >
                      <button
                        type="button"
                        className={`stanceSeg stanceSeg--solo stanceSeg--locked ${meStanceToolbar.className} is-active`}
                        title={
                          isFinalProposal(activeProposal)
                            ? `Your recorded ${shownProposal?.title || "proposal"} position: ${meStanceToolbar.fullLabel}. Manage your stance explanation.`
                            : `Your recorded ${shownProposal?.title || "proposal"} position: ${meStanceToolbar.fullLabel}.`
                        }
                        onClick={canManageOwnExplanation ? openOwnStanceChoice : undefined}
                        disabled={!canManageOwnExplanation}
                      >
                        <span aria-hidden="true">🔒</span>
                        {meStanceToolbar.label}
                      </button>
                    </div>
                  ) : (
                    <span
                      className="stanceArchiveEmpty"
                      title={`No ${shownProposal?.title || "proposal"} position was recorded for this account.`}
                    >
                      No position recorded
                    </span>
                  )}
                </>
              ) : null}
              <div style={styles.barDivider} aria-hidden="true" />
              <div ref={profileMenuRef} style={styles.profileWrap}>
                <button
                  ref={profileMenuButtonRef}
                  type="button"
                  className="avatarButton"
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={profileMenuOpen}
                  aria-label={`Account menu for @${me.handle}`}
                  title={`@${me.handle}`}
                >
                  <img
                    src={meChipAvatarSrc}
                    alt={`@${me.handle}`}
                    loading="eager"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const fallback = missingAvatarSrcUrl();
                      if (canonicalAvatarSrc(e.currentTarget.src) !== fallback) e.currentTarget.src = fallback;
                      if (!import.meta.env.PROD) {
                        console.warn("[avatar-load-failed]", {
                          handle: normalizeHandle(me.handle),
                          avatarUrl: me.avatar_url || "",
                          userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
                          onErrorFired: true,
                          placeholderFallbackUsed: true,
                        });
                      }
                    }}
                    style={styles.userChipAvatar}
                  />
                </button>
                {profileMenuOpen && (
                  <div style={styles.profileMenu} role="menu" aria-label="Account">
                    <div style={styles.profileMenuHandle}>@{me.handle}</div>
                    <div style={styles.optionsDivider} role="separator" />
                    {isPrivilegedEditor && !showOverview ? (
                      <button
                        type="button"
                        className="optionsMenuAction"
                        role="menuitem"
                        onClick={openManualUserPicker}
                      >
                        <span>Set user position…</span>
                      </button>
                    ) : null}
                    {SELF_SERVICE_ACCOUNT_DELETION_ENABLED ? (
                      <button
                        type="button"
                        className="optionsMenuAction"
                        role="menuitem"
                        onClick={() => {
                          deleteAccountInvokerRef.current = profileMenuButtonRef.current;
                          setProfileMenuOpen(false);
                          setDeleteAccountError("");
                          setDeleteAccountOpen(true);
                        }}
                      >
                        <span>Delete my account and data</span>
                      </button>
                    ) : null}
                    {canDownloadHaloAvatar ? (
                      <button
                        type="button"
                        className="optionsMenuAction"
                        role="menuitem"
                        onClick={() => {
                          try {
                            assertHaloAvatarAdmin(me);
                          } catch {
                            return;
                          }
                          setProfileMenuOpen(false);
                          setHaloAvatarOpen(true);
                        }}
                        title="Download Halo Avatar"
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" style={styles.logoutIcon}>
                          <path
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14"
                          />
                        </svg>
                        <span>Download Halo Avatar</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="optionsMenuAction"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        logout();
                      }}
                      disabled={authBusy}
                      title="Log out"
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true" style={styles.logoutIcon}>
                        <path
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M15 12H4m0 0 4-4m-4 4 4 4M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"
                        />
                      </svg>
                      <span>Log out</span>
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
          </div>
        </div>
      </div>

      <div style={styles.main}>
        <div
          ref={setCanvasWrapRef}
          className={!showOverview && !stanceListsViewEnabled ? "galaxySpaceBackdrop" : undefined}
          style={styles.canvasWrap}
        >
          {showOverview ? (
            <>
              <ConsensusOverview
                catalog={viewProposalCatalog}
                apiBase={API_BASE}
                reducedMotion={prefersGalaxyReducedMotion}
                onEnterProposal={travelToGalaxy}
                authenticated={me?.authenticated === true}
                proposalStances={me?.authenticated === true ? me?.proposal_stances || null : null}
              />
              {galaxyTravel ? (
                <Suspense fallback={null}>
                  <ConsensusUniverseChrome
                    slot="overlays"
                    proposalId={activeProposalId}
                    catalog={viewProposalCatalog}
                    disabled
                    onNavigate={travelToGalaxy}
                    reducedMotion={prefersGalaxyReducedMotion}
                    parallaxRef={parallaxLayerRef}
                    travel={galaxyTravel ? { ...galaxyTravel, progress: travelProgressRef.current } : null}
                    travelOverlayRef={travelOverlayElRef}
                    fromProposal={getProposalById(galaxyTravel?.from, proposalCatalog)}
                    toProposal={getProposalById(galaxyTravel?.to, proposalCatalog)}
                  />
                </Suspense>
              ) : null}
            </>
          ) : !stanceListsViewEnabled ? (
            <>
              <canvas
                ref={canvasRef}
                onWheel={onWheel}
                onMouseDown={onMouseDown}
                onMouseUp={onMouseUp}
                onMouseLeave={() => {
                  onMouseUp();
                  scheduleHideHoverAndHistory();
                }}
                onMouseMove={onMouseMove}
                onClick={onClick}
                style={{
                  ...styles.canvas,
                  touchAction: "none",
                  cursor: manualEditMode && isPrivilegedEditor ? "crosshair" : "default",
                  pointerEvents: historyPlaybackPlaying || questionDataHidden ? "none" : "auto",
                  // Same-commit guard: never show the source question's bitmap.
                  visibility: awaitingQuestionData ? "hidden" : undefined,
                }}
              />
              {galaxyStatus}
              <AvatarKeyboardNav
                label={`Avatars in ${shownProposal?.shortName || "this galaxy"}`}
                options={questionDataHidden ? EMPTY_AVATAR_OPTIONS : avatarKeyboardOptions}
                selectedKey={selectedHandle ? normalizeHandle(selectedHandle) : null}
                onActivate={activateAvatarFromKeyboard}
                onActiveChange={onAvatarKeyboardActiveChange}
                hintRef={kbHintRef}
              />
              {!questionDataHidden && !stanceOverlapStatusShown && joinDateFilterActive && filterBaseAccounts.length === 0 ? (
                <div className="joinDateEmptyMsg" role="status">
                  No accounts joined X in this range.
                </div>
              ) : null}
              {stanceOverlapStatusShown ? (
                <div className="galaxyEmptyState" role="status" data-testid="stance-overlap-status">
                  {stanceOverlapData.status === "error" ? (
                    <>
                      <div className="galaxyEmptyState__title">Couldn’t load BIP110 stances</div>
                      <div className="galaxyEmptyState__msg">
                        The “Never freeze + BIP110 approve” view needs the current BIP110 roster.{" "}
                        <button
                          type="button"
                          className="toolbarBtn"
                          // The status overlay ignores pointer events (it sits over
                          // the canvas); its one action must still be clickable.
                          style={{ pointerEvents: "auto" }}
                          onClick={() => setStanceOverlapRetry((n) => n + 1)}
                        >
                          Retry
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="galaxyEmptyState__title">Loading BIP110 stances…</div>
                  )}
                </div>
              ) : null}
              {!loading &&
              !questionDataHidden &&
              stanceOverlapReady &&
              explanationFilteredAccounts.length > 0 &&
              visibleAccounts.length === 0 ? (
                <div className="galaxyEmptyState" role="status" data-testid="stance-overlap-empty">
                  <div className="galaxyEmptyState__title">No matching accounts</div>
                  <div className="galaxyEmptyState__msg">
                    No “Never freeze” response here also approves BIP110. Turn off “Never freeze + BIP110 approve” to see all.
                  </div>
                </div>
              ) : null}
              {!loading &&
              !questionDataHidden &&
              !stanceOverlapStatusShown &&
              explanationsOnly &&
              filterBaseAccounts.length > 0 &&
              explanationFilteredAccounts.length === 0 ? (
                <div className="galaxyEmptyState" role="status" data-testid="explanations-empty">
                  <div className="galaxyEmptyState__title">No stance explanations yet</div>
                  <div className="galaxyEmptyState__msg">
                    {filterBaseAccounts.length === 1
                      ? "1 response is hidden"
                      : `${filterBaseAccounts.length} responses are hidden`}{" "}
                    because none include an explanation. Turn off “With explanations” to see them.
                  </div>
                </div>
              ) : null}
              {!loading &&
              !questionDataHidden &&
              !stanceOverlapStatusShown &&
              !joinDateFilterActive &&
              filterBaseAccounts.length === 0 &&
              activeProposalId !== DEFAULT_PROPOSAL_ID ? (
                <div className="galaxyEmptyState" role="status">
                  <div className="galaxyEmptyState__title">{shownProposal?.shortName || "Galaxy"}</div>
                  <div className="galaxyEmptyState__msg">
                    {activeProposal?.emptyMessage || "Be the first to map this consensus galaxy."}
                  </div>
                </div>
              ) : null}
              {adminGalaxiesEnabled ? (
                <Suspense fallback={null}>
                  <ConsensusUniverseChrome
                    slot="overlays"
                    proposalId={activeProposalId}
                    catalog={viewProposalCatalog}
                    disabled={Boolean(galaxyTravel)}
                    onNavigate={travelToGalaxy}
                    onOverview={goToOverview}
                    reducedMotion={prefersGalaxyReducedMotion}
                    parallaxRef={parallaxLayerRef}
                    travel={galaxyTravel ? { ...galaxyTravel, progress: travelProgressRef.current } : null}
                    travelOverlayRef={travelOverlayElRef}
                    fromProposal={getProposalById(galaxyTravel?.from, proposalCatalog)}
                    toProposal={getProposalById(galaxyTravel?.to, proposalCatalog)}
                  />
                </Suspense>
              ) : null}
              <div className="sr-only" aria-live="polite">
                {filterAriaStatus}
              </div>
              <div ref={introPanelRef} className="newStancesPanel" aria-hidden="true" />
              <canvas ref={introCanvasRef} style={styles.introCanvas} aria-hidden="true" />
              <div ref={introFlightLayerRef} className="newStancesFlightLayer" aria-hidden="true" />
              {(newStancesUi.headingOpacity > 0.01 || newStancesUi.bandActive) && (
                <div
                  ref={introHeadingRef}
                  className="newStancesHeading"
                  style={{ opacity: newStancesUi.headingOpacity }}
                  aria-live="polite"
                >
                  {NEW_STANCES_HEADING}
                </div>
              )}
              {newStancesUi.bandActive && newStancesUi.ariaLabels.length > 0 && (
                <div className="sr-only" aria-live="polite">
                  {newStancesUi.ariaLabels.join("; ")}
                </div>
              )}
              <div ref={introCountdownRef} className="newStancesCountdown" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
              {newStancesUi.debug && (
                <div className="newStancesDebugLabel">Debug new stances</div>
              )}
              {newStancesUi.debugMotion && (
                <div ref={introMotionDebugRef} className="newStancesMotionDebug" aria-hidden="true" />
              )}
              <div ref={tooltipRef} data-hover-tooltip="" style={{ ...styles.tooltip, display: "none" }}>
                <div ref={tooltipHandleRef} style={{ fontWeight: 700 }} />
                <div ref={tooltipSelfRef} style={styles.tooltipSelf}>You</div>
                <div ref={tooltipFollowersRef} style={{ opacity: 0.9 }} />
                <div ref={tooltipAgeRef} style={styles.tooltipAge} />
                <div ref={tooltipBioRef} style={styles.tooltipBio} />
                <div ref={tooltipExplanationLabelRef} style={styles.tooltipExplanationLabel}>
                  {capitalizeWord(answerNoun(shownProposal))} explanation
                </div>
                <div ref={tooltipExplanationRef} style={styles.tooltipExplanation} />
              </div>
              {historyPanel && canViewAvatarStanceHistory && !questionDataHidden ? (
                <div
                  className={`avatarHistoryCard${historyPanel.loading || historyPanel.view ? " is-open" : ""}`}
                  style={{ left: historyPanel.left, top: historyPanel.top, width: historyPanel.width }}
                  onMouseEnter={() => {
                    historyPanelHoveredRef.current = true;
                    clearHistoryHideTimer();
                  }}
                  onMouseLeave={() => {
                    historyPanelHoveredRef.current = false;
                    scheduleHideHoverAndHistory();
                  }}
                >
                  <div className="avatarHistoryCard__title">{capitalizeWord(answerNoun(shownProposal))} history</div>
                  {historyPanel.loading ? (
                    <div className="avatarHistoryCard__loading">Loading...</div>
                  ) : historyPanel.view?.kind === "initial" ? (
                    <>
                      <div className="avatarHistoryCard__initialRow">
                        <span className="avatarHistoryCard__label">Current</span>
                        <span className="avatarHistoryCard__value">{historyPanel.view.currentLabel}</span>
                      </div>
                      <div className="avatarHistoryCard__initialRow">
                        <span className="avatarHistoryCard__label">Initial {answerNoun(shownProposal)}</span>
                        <span className="avatarHistoryCard__muted">Curated</span>
                      </div>
                    </>
                  ) : historyPanel.view?.kind === "timeline" ? (
                    historyPanel.view.rows.map((row, idx) => (
                      <div className="avatarHistoryCard__row" key={`${row.label}-${row.dateLabel}-${idx}`}>
                        <span
                          className={`avatarHistoryCard__stance avatarHistoryCard__stance--${row.stance}`}
                          style={
                            preferenceProposalOrUndefined(activeProposal)
                              ? { color: presentationStanceColor(activeProposal, row.stance, "word") }
                              : undefined
                          }
                        >
                          {row.label}
                        </span>
                        <span className="avatarHistoryCard__date">{row.dateLabel}</span>
                        <span className="avatarHistoryCard__prov">{row.provenance}</span>
                      </div>
                    ))
                  ) : (
                    <div className="avatarHistoryCard__muted">Current {answerNoun(shownProposal)}</div>
                  )}
                </div>
              ) : null}
            </>
          ) : questionDataHidden ? (
            galaxyStatus
          ) : stanceListLayout ? (
            <div
              style={{
                ...styles.stanceListsRoot,
                flexDirection: stanceListLayout.isNarrow ? "column" : "row",
              }}
            >
              {[STANCE.AGAINST, STANCE.NEUTRAL, STANCE.APPROVE].map((key) => ({
                key,
                title: stanceShortLabels(activeProposal)[key],
                color: stanceHeaderColor(key, activeProposal),
              })).map(({ key, title, color }) => {
                const rows = stanceListRowsByStance[key] || [];
                const sel = selectedHandle ? normalizeHandle(selectedHandle) : "";
                const L = stanceListLayout;
                return (
                  <div
                    key={key}
                    style={{
                      ...styles.stanceListColumn,
                      flex: "1 1 0",
                      minWidth: 0,
                      minHeight: 0,
                    }}
                  >
                    <div
                      style={{
                        ...styles.stanceListHeader,
                        color,
                        minHeight: L.colHeader,
                        maxHeight: L.colHeader,
                        fontSize: L.headerFont,
                        padding: "4px 6px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxSizing: "border-box",
                      }}
                    >
                      {title}
                    </div>
                    <div
                      style={{
                        ...styles.stanceListScroll,
                        padding: `${Math.max(4, L.scrollPad * 0.5)}px ${L.scrollPad}px`,
                        overflowY: L.scrollOverflow,
                        display: "grid",
                        gridTemplateColumns: `repeat(${L.gridCols}, minmax(0, 1fr))`,
                        gridAutoRows: `${L.rowH}px`,
                        gap: L.cellGap,
                        alignContent: "start",
                      }}
                    >
                      {rows.map((row) => (
                        <button
                          key={row.normHandle}
                          type="button"
                          style={{
                            ...styles.stanceListHandleBtn,
                            height: L.rowH,
                            minHeight: L.rowH,
                            maxHeight: L.rowH,
                            fontSize: L.fontSize,
                            background:
                              sel === row.normHandle ? "rgba(255,255,255,0.14)" : "rgba(255,255,255,0.05)",
                            borderColor: sel === row.normHandle ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.12)",
                          }}
                          title={`Open @${row.normHandle}`}
                          onClick={() => setSelectedHandle(row.handle)}
                        >
                          <img
                            src={row.avatarSrc}
                            alt=""
                            style={{
                              width: L.avatarPx,
                              height: L.avatarPx,
                              borderRadius: 999,
                              objectFit: "cover",
                              flexShrink: 0,
                              border: "1px solid rgba(255,255,255,0.2)",
                            }}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={(e) => {
                              const fb = missingAvatarSrcUrl();
                              if (canonicalAvatarSrc(e.currentTarget.src) !== fb) e.currentTarget.src = fb;
                            }}
                          />
                          <span style={styles.stanceListHandleText}>@{row.normHandle}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
      {!showOverview && !compactFooter ? <div className="footerNote" style={styles.footerNote}>
        {footerNoteContent}
      </div> : null}
      {!showOverview && compactFooter ? (
        <>
          {/* Outside taps close the panel without reaching the graph (no pan,
              selection or reset underneath). */}
          {footerInfoOpen ? (
            // Covers only the graph area (below the header, under the bottom
            // bar) and swallows the WHOLE tap: it closes on click, so the tap's
            // later events never reach the canvas (no pan/select/deselect/reset).
            <div
              className="footerInfoBackdrop"
              aria-hidden="true"
              style={{ top: headerHeightPx }}
              onPointerDown={(e) => e.preventDefault()}
              onClick={() => setFooterInfoOpen(false)}
            />
          ) : null}
          <button
            ref={footerInfoButtonRef}
            type="button"
            className="footerInfoButton"
            aria-label="About these positions"
            aria-expanded={footerInfoOpen}
            aria-controls={footerInfoPanelId}
            onClick={() => setFooterInfoOpen((v) => !v)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <circle cx="12" cy="12" r="9.25" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M12 10.6v6" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
              <circle cx="12" cy="7.6" r="1.15" fill="currentColor" />
            </svg>
          </button>
          {footerInfoOpen ? (
            <div id={footerInfoPanelId} className="footerInfoPanel" role="region" aria-label="About these positions">
              <button
                type="button"
                className="footerInfoPanel__close"
                aria-label="Close"
                onClick={() => {
                  setFooterInfoOpen(false);
                  footerInfoButtonRef.current?.focus?.();
                }}
              >
                ×
              </button>
              {footerNoteContent}
            </div>
          ) : null}
        </>
      ) : null}
      <div ref={bottomControlsRef} style={styles.bottomControls}>
        {!showOverview ? (
          <>
            <button type="button" className="toolbarBtn" onClick={openStatsModal}>
              {statsActionLabel}
            </button>
            <div style={styles.barDivider} aria-hidden="true" />
          </>
        ) : null}
        <button type="button" className="toolbarBtn" onClick={() => setShowDonateModal(true)}>
          Donate
        </button>
        {!showOverview && stancePlaybackSequenceCount > 0 && !stanceListsViewEnabled ? (
          <>
            <div style={styles.barDivider} aria-hidden="true" />
            <button
              type="button"
              className="toolbarBtn"
              onClick={() => (historyPlaybackPlaying ? stopHistoryPlayback() : beginHistoryPlayback())}
            >
              {historyPlaybackPlaying ? "Stop" : historyPlaybackHasFinishedOnce ? "Replay History" : "Play History"}
            </button>
          </>
        ) : null}
      </div>
      {showStatsModal && !privateViewGated && (
        <Suspense fallback={null}>
          <StatisticsModal
            open={showStatsModal}
            onClose={() => setShowStatsModal(false)}
            data={statsData && statsForProposalId === activeProposalId ? statisticsData : null}
            loading={statsLoading || (showStatsModal && statsForProposalId !== activeProposalId)}
            error={statsError}
            apiBase={API_BASE}
            proposalId={activeProposalId}
            proposal={activeProposal}
            heading={statsModalCopy.heading}
            subtitle={statsModalCopy.subtitle}
            escapeEnabled={!infoPagePath}
            inertWhileCovered={Boolean(infoPagePath)}
            onOpenInfoPage={(page) => {
              // Keep Statistics open underneath so Escape restores focus to the
              // Privacy/Terms invoker (InfoPages captures that active element).
              openInfoPage(page);
            }}
            onRetryHistory={() => {
              statsFetchStartedAtRef.current = performance.now();
              fetchStats({ forceLoading: true });
            }}
          />
        </Suspense>
      )}
      {stanceChoiceOpen && canManageOwnExplanation && !showOverview && !privateViewGated ? (
        <StanceChoiceCard
          key={`stance-card:${stanceChoiceSession}:${activeProposalId}`}
          open={stanceChoiceOpen}
          mode={meHasStance ? "change" : "choose"}
          currentStance={meStance || ""}
          busy={stanceChoiceBusy}
          verifyBusy={stanceVerifyBusy}
          stanceFrozen={isFinalProposal(activeProposal)}
          existingExplanation={meExplanation}
          statusMessage={stanceChoiceStatus}
          errorMessage={stanceChoiceError}
          proposalLabel={shownProposal?.title || "proposal"}
          proposal={activeProposal}
          proposalGithubUrl={activeProposalGithubUrl}
          proposalAbout={activeProposalAbout}
          onSave={saveOwnStanceChoice}
          onRemoveExplanation={removeOwnExplanation}
          onDismiss={() => {
            if (stanceChoiceBusy || stanceVerifyBusy) return;
            stancePromptVisitRef.current = {
              ...stancePromptVisitRef.current,
              proposalId: activeProposalId,
              dismissed: true,
              prompted: true,
            };
            setStanceChoiceOpen(false);
            setStanceChoiceError("");
            setStanceChoiceStatus("");
          }}
        />
      ) : null}
      {infoPagesOverlay}
      {SELF_SERVICE_ACCOUNT_DELETION_ENABLED ? (
        <DeleteAccountDialog
          key={deleteAccountOpen ? `delete:${normalizeHandle(me?.handle || "")}` : "delete:closed"}
          open={deleteAccountOpen}
          handle={me?.handle || ""}
          busy={deleteAccountBusy}
          errorMessage={deleteAccountError}
          returnFocusRef={deleteAccountInvokerRef}
          onConfirm={confirmDeleteAccount}
          onCancel={() => {
            if (deleteAccountBusy) return;
            setDeleteAccountOpen(false);
            setDeleteAccountError("");
          }}
        />
      ) : null}
      {manualUserPickerOpen && !privateViewGated ? (
        <div style={styles.modalBackdrop} onClick={closeManualUserPicker}>
          <div
            style={{ ...styles.manualEditCard, width: "min(440px, calc(100vw - 32px))" }}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="manualPickerTitle"
            data-testid="manual-user-picker"
          >
            <div id="manualPickerTitle" style={styles.manualEditTitle}>
              Set user position · {shownProposal?.title || "proposal"}
            </div>
            <div className="manualPickerTabs" role="tablist" aria-label="Choose how to pick a user">
              {[
                ["existing", "Existing users in this galaxy"],
                ["add", "Add user"],
              ].map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="tab"
                  id={`manualPickerTab-${mode}`}
                  aria-selected={manualPickerMode === mode}
                  aria-controls={`manualPickerPanel-${mode}`}
                  className={`manualPickerTab${manualPickerMode === mode ? " is-active" : ""}`}
                  onClick={() => {
                    setManualPickerMode(mode);
                    setManualAddError("");
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            {manualPickerMode === "existing" ? (
              <div role="tabpanel" id="manualPickerPanel-existing" aria-labelledby="manualPickerTab-existing">
                <input
                  className="appInput"
                  style={{ ...styles.search, width: "100%" }}
                  autoFocus
                  aria-label="Search users in this galaxy"
                  placeholder="Search @handle or name…"
                  value={manualUserQuery}
                  onChange={(e) => setManualUserQuery(e.target.value)}
                />
                <div style={styles.manualUserPickerList} aria-live="polite">
                  {loading ? (
                    <div style={styles.manualUserPickerStatus}>Loading this galaxy’s users…</div>
                  ) : err ? (
                    <div style={styles.manualUserPickerStatus}>
                      Couldn’t load this galaxy’s users. Close and try again, or use Add user.
                    </div>
                  ) : manualUserPickerResults.length ? (
                    manualUserPickerResults.map((row) => {
                      const handle = normalizeHandle(row?.handle);
                      const stance = getAccountStanceValue(row, labels);
                      return (
                        <button
                          key={String(row?.x_user_id || handle)}
                          type="button"
                          className="optionsMenuAction"
                          style={styles.manualUserPickerRow}
                          onClick={() => selectManualUser(row)}
                        >
                          <span style={{ fontWeight: 850 }}>@{handle}</span>
                          <span style={styles.manualUserPickerName}>
                            {[String(row?.name || ""), stanceLabel(activeProposal, stance) || stance]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </button>
                      );
                    })
                  ) : manualUserQuery.trim() ? (
                    <div style={styles.manualUserPickerStatus}>
                      No one in this galaxy matches “{manualUserQuery.trim()}”. Use Add user to add them.
                    </div>
                  ) : (
                    <div style={styles.manualUserPickerStatus}>
                      No other users have a position on this question yet. Use Add user to add one.
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <form
                role="tabpanel"
                id="manualPickerPanel-add"
                aria-labelledby="manualPickerTab-add"
                onSubmit={continueManualAdd}
                noValidate
              >
                <label style={styles.manualAddLabel} htmlFor="manualAddHandle">
                  X handle
                </label>
                <input
                  id="manualAddHandle"
                  className="appInput"
                  style={{ ...styles.search, width: "100%" }}
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="@handle"
                  value={manualAddInput}
                  aria-invalid={Boolean(manualAddError)}
                  aria-describedby="manualAddHelp"
                  onChange={(e) => {
                    setManualAddInput(e.target.value);
                    setManualAddError("");
                  }}
                />
                {manualAddError ? (
                  <div role="alert" style={styles.manualEditErr}>
                    {manualAddError}
                  </div>
                ) : null}
                <p id="manualAddHelp" style={styles.manualAddHelp}>
                  Looks the account up on X first. Adds an admin-entered position for this question only; existing
                  site accounts keep their profile.
                </p>
                <button type="submit" className="toolbarBtn" disabled={manualAddBusy} aria-busy={manualAddBusy}>
                  {manualAddBusy ? "Looking up on X…" : "Find account"}
                </button>
              </form>
            )}
            <button type="button" className="toolbarBtn" onClick={closeManualUserPicker}>
              Cancel
            </button>
          </div>
        </div>
      ) : null}
      {manualEditOpen && !privateViewGated && (
        <div style={styles.modalBackdrop} onClick={() => (manualEditBusy ? null : closeManualEditor())}>
          <div
            style={styles.manualEditCard}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Set user position"
            data-testid="manual-edit-dialog"
          >
            <div style={styles.manualEditTitle}>
              {manualEditTargetIsSelf ? "Choose your position" : "Set user position"} · {shownProposal?.title || "proposal"}
            </div>
            <div style={styles.manualEditRow}>
              <img
                src={manualEditTarget.avatarSrc}
                alt={`@${manualEditTarget.handle}`}
                loading="eager"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={(e) => {
                  const fallback = missingAvatarSrcUrl();
                  if (canonicalAvatarSrc(e.currentTarget.src) !== fallback) e.currentTarget.src = fallback;
                }}
                style={styles.manualEditAvatar}
              />
              <div style={{ minWidth: 0 }} data-testid="manual-edit-profile">
                {manualEditTarget.name ? <div style={styles.manualEditHandle}>{manualEditTarget.name}</div> : null}
                <div style={manualEditTarget.name ? styles.manualEditMeta : styles.manualEditHandle}>@{manualEditTarget.handle}</div>
                <div style={styles.manualEditMeta}>
                  Current: {manualEditTarget.currentStance
                    ? stanceLabel(activeProposal, manualEditTarget.currentStance) || manualEditTarget.currentStance
                    : "Not set for this question"}
                </div>
                <div style={styles.manualEditMeta}>
                  Followers:{" "}
                  {followersDisplay(
                    manualEditTarget.followers_count,
                    manualEditTarget.followers_known ?? manualEditTarget.followers_count != null
                  )}
                </div>
                {manualEditTarget.isManualAdd && manualEditTarget.accountCreatedAt ? (
                  <div style={styles.manualEditMeta}>
                    On X since {new Date(manualEditTarget.accountCreatedAt).toLocaleDateString()}
                  </div>
                ) : null}
              </div>
            </div>
            {manualEditTarget.isManualAdd && manualEditTarget.bio ? (
              <p style={styles.manualAddHelp} data-testid="manual-add-bio">
                {manualEditTarget.bio}
              </p>
            ) : null}
            {manualEditTarget.isManualAdd ? (
              <p style={styles.manualAddHelp} data-testid="manual-add-state" role="status">
                X account found.{" "}
                {manualEditTarget.addState === "member_here"
                  ? "Already in this galaxy — saving updates their position."
                  : manualEditTarget.addState === "known_elsewhere"
                    ? "Already on the site in another galaxy; their profile is kept."
                    : "New on the site."}
                {manualEditTarget.previouslyRemovedAt
                  ? ` Removed from this galaxy on ${new Date(manualEditTarget.previouslyRemovedAt).toLocaleDateString()}.`
                  : ""}
              </p>
            ) : null}
            {manualAddResult ? (
              <div role="status" data-testid="manual-add-result" style={styles.manualAddHelp}>
                Added @{manualAddResult.handle}. The profile picture could not be saved ({avatarFailureText(manualAddResult.reason)}).
              </div>
            ) : (
              <>
                <div style={styles.manualEditChoices} role="group" aria-label="Position">
                  {(["against", "neutral", "approve"]).map((stanceKey) => (
                    <button
                      key={stanceKey}
                      className={
                        preferenceProposalOrUndefined(activeProposal)
                          ? "stanceGlow"
                          : `stanceGlow ${
                              stanceKey === "against" ? "stance-red" : stanceKey === "neutral" ? "stance-gray" : "stance-green"
                            } ${manualEditChoice === stanceKey ? (stanceKey === "against" ? "aura aura-red" : stanceKey === "neutral" ? "aura aura-gray" : "aura aura-green") : ""}`
                      }
                      data-stance={stanceKey}
                      style={{
                        ...styles.pill,
                        opacity: manualEditChoice === stanceKey ? 1 : 0.72,
                        ...(preferenceProposalOrUndefined(activeProposal)
                          ? preferencePillStyle(activeProposal, stanceKey, manualEditChoice === stanceKey)
                          : manualEditChoice === stanceKey
                            ? pillActiveStyle(stanceKey === "approve" ? "support" : stanceKey)
                            : null),
                      }}
                      onClick={() => setManualEditChoice(stanceKey)}
                      disabled={manualEditBusy}
                      aria-pressed={manualEditChoice === stanceKey}
                    >
                      {stanceLabels(activeProposal)[stanceKey]}
                    </button>
                  ))}
                </div>
                {manualEditTarget.isManualAdd ? (
                  <div>
                    <label style={styles.manualAddLabel} htmlFor="manualAddTweetUrl">
                      Explanation post on X (optional)
                    </label>
                    <input
                      id="manualAddTweetUrl"
                      className="appInput"
                      style={{ ...styles.search, width: "100%" }}
                      type="url"
                      inputMode="url"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={`https://x.com/${manualEditTarget.handle}/status/…`}
                      value={manualAddTweetUrl}
                      disabled={manualEditBusy}
                      aria-describedby="manualAddTweetHelp"
                      onChange={(e) => {
                        // A pending "Check post" for the previous URL must never
                        // report its result under the new one.
                        cancelManualRequests();
                        setManualAddTweetUrl(e.target.value);
                        setManualAddPostCheck(null);
                        // An error about the previous URL no longer applies.
                        setManualEditError("");
                      }}
                    />
                    <p id="manualAddTweetHelp" style={styles.manualAddHelp}>
                      A post by @{manualEditTarget.handle} explaining this position. It is checked on X before saving.
                    </p>
                    {manualAddTweetUrl.trim() ? (
                      <button
                        type="button"
                        className="toolbarBtn"
                        onClick={checkManualAddPost}
                        disabled={manualEditBusy || manualAddPostCheck?.status === "checking"}
                      >
                        {manualAddPostCheck?.status === "checking" ? "Checking post…" : "Check post"}
                      </button>
                    ) : null}
                    {manualAddPostCheck && manualAddPostCheck.status !== "checking" ? (
                      <div
                        role={manualAddPostCheck.status === "error" ? "alert" : "status"}
                        data-testid="manual-add-post-check"
                        style={manualAddPostCheck.status === "error" ? styles.manualEditErr : styles.manualAddHelp}
                      >
                        {manualAddPostCheck.status === "ok" ? `Post found: “${manualAddPostCheck.text}”` : manualAddPostCheck.text}
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {manualEditTarget.isManualAdd && manualEditTarget.moderationRemoved ? (
                  manualEditTarget.moderationRemoved.restorable ? (
                    <label style={styles.manualAddHelp} data-testid="manual-add-restore">
                      <input
                        type="checkbox"
                        checked={manualAddRestore}
                        disabled={manualEditBusy}
                        onChange={(e) => setManualAddRestore(e.target.checked)}
                      />{" "}
                      This account was removed from the website on{" "}
                      {new Date(manualEditTarget.moderationRemoved.removed_at).toLocaleDateString()}. Add it back to “
                      {shownProposal?.title || "this question"}” only. Earlier answers are not brought back.
                    </label>
                  ) : (
                    <div role="alert" style={styles.manualEditErr} data-testid="manual-add-restore-blocked">
                      A removal record for this handle belongs to a different X account, so it can’t be restored here.
                    </div>
                  )
                ) : null}
                {manualEditTarget.isManualAdd ? (
                  <p style={styles.manualAddHelp} data-testid="manual-add-note">
                    Admin-entered position for this question — not a self-reported answer.
                  </p>
                ) : null}
              </>
            )}
            {manualEditError ? (
              <div role="alert" style={styles.manualEditErr}>
                {manualEditError}
              </div>
            ) : null}
            {manualAddResult ? (
              <div style={styles.manualEditFooter}>
                <button style={styles.btn} onClick={closeManualEditor} disabled={manualEditBusy}>
                  Done
                </button>
                <button style={styles.btn} onClick={retryManualAddAvatar} disabled={manualEditBusy} aria-busy={manualEditBusy}>
                  {manualEditBusy ? "Retrying…" : "Retry avatar"}
                </button>
              </div>
            ) : (
              <div style={styles.manualEditFooter}>
                <button style={styles.btn} onClick={closeManualEditor} disabled={manualEditBusy}>
                  Cancel
                </button>
                <button
                  style={styles.btn}
                  onClick={saveManualStanceEdit}
                  disabled={
                    manualEditBusy ||
                    !manualEditChoice ||
                    (manualEditTarget.isManualAdd &&
                      Boolean(manualEditTarget.moderationRemoved) &&
                      (!manualEditTarget.moderationRemoved.restorable || !manualAddRestore))
                  }
                  aria-busy={manualEditBusy}
                >
                  {manualEditBusy
                    ? manualEditTarget.isManualAdd
                      ? `Checking @${manualEditTarget.handle} on X…`
                      : "Saving..."
                    : manualEditError
                      ? "Try again"
                      : manualEditTarget.isManualAdd
                        ? "Confirm and add"
                        : "Save"}
                </button>
              </div>
            )}
            {!manualEditTargetIsSelf && !manualEditTarget.isManualAdd && manualEditTarget.x_user_id ? (
              manualRemoveConfirm ? (
                <div role="alertdialog" aria-label="Remove from this galaxy" data-testid="galaxy-removal-confirm" style={styles.manualAddHelp}>
                  <p style={{ margin: "0 0 8px" }}>
                    Remove @{manualEditTarget.handle} from “{shownProposal?.title || "this question"}”? Their position and
                    explanation for this question are removed. Their account, profile and positions in other galaxies are
                    kept. This is not a ban.
                  </p>
                  <div style={styles.manualEditFooter}>
                    <button style={styles.btn} onClick={() => setManualRemoveConfirm(false)} disabled={manualEditBusy} autoFocus>
                      Cancel
                    </button>
                    <button style={styles.btn} onClick={removeManualEditUserFromGalaxy} disabled={manualEditBusy} aria-busy={manualEditBusy}>
                      {manualEditBusy ? "Removing…" : "Remove"}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  style={styles.manualEditRemoveBtn}
                  onClick={() => setManualRemoveConfirm(true)}
                  disabled={manualEditBusy}
                >
                  Remove from this galaxy…
                </button>
              )
            ) : null}
          </div>
        </div>
      )}
      {showDonateModal && (
        <div style={styles.modalBackdrop} onClick={() => setShowDonateModal(false)}>
          <div style={styles.modalCard} onClick={(e) => e.stopPropagation()}>
            <img
              src={donateAvatarSrc}
              alt="@zndtoshi"
              loading="eager"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={(e) => {
                const fallback = missingAvatarSrcUrl();
                if (canonicalAvatarSrc(e.currentTarget.src) !== fallback) e.currentTarget.src = fallback;
                if (!import.meta.env.PROD) {
                  console.warn("[avatar-load-failed]", {
                    handle: "zndtoshi",
                    avatarUrl: donateAvatarSrc,
                    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "unknown",
                    onErrorFired: true,
                    placeholderFallbackUsed: true,
                  });
                }
              }}
              style={styles.donateProfileAvatar}
            />
            <a href="https://x.com/zndtoshi" target="_blank" rel="noreferrer" style={styles.donateHandleLink}>
              @zndtoshi
            </a>
            {donationAddress ? (
              <div style={{ display: "flex", justifyContent: "center", marginBottom: 14 }}>
                <Suspense fallback={<div style={{ width: 220, height: 220 }} />}>
                  <BitcoinQr value={`bitcoin:${donationAddress}`} size={220} />
                </Suspense>
              </div>
            ) : null}
            <div style={styles.donateAddr}>{donationAddress}</div>
            <button style={{ ...styles.btn, marginTop: 10 }} onClick={() => setShowDonateModal(false)}>
              Close
            </button>
          </div>
        </div>
      )}
      {haloAvatarOpen && canDownloadHaloAvatar ? (
        <HaloAvatarModal
          open={haloAvatarOpen}
          onClose={() => setHaloAvatarOpen(false)}
          user={me}
          avatarSrc={meHaloAvatarSrc || meChipAvatarSrc}
          stance={meStance || labels[normalizeHandle(me?.handle)] || "neutral"}
          proposal={activeProposal}
        />
      ) : null}
    </div>
  );
}

const styles = {
  page: {
    height: "100vh",
    width: "100vw",
    display: "flex",
    flexDirection: "column",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
    background: "radial-gradient(ellipse 120% 100% at 50% 0%, #0f172a 0%, #020617 50%, #000 100%)",
    color: "#e2e8f0",
    overflow: "hidden",
  },
  header: {
    position: "relative",
    zIndex: 11,
    padding: "12px 16px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    flexWrap: "wrap",
    background: "rgba(15,23,42,0.85)",
    borderBottom: "1px solid rgba(255,255,255,0.08)",
    minHeight: 60,
    boxSizing: "border-box",
  },
  headerLeft: { display: "flex", alignItems: "center", gap: 16 },
  brandWrap: { display: "flex", alignItems: "center", gap: 8 },
  searchWrap: { position: "relative" },
  searchDropdown: {
    position: "absolute",
    top: "100%",
    left: 0,
    marginTop: 4,
    minWidth: 260,
    maxHeight: 280,
    overflowY: "auto",
    background: "rgba(15,23,42,0.98)",
    border: "1px solid rgba(255,255,255,0.15)",
    borderRadius: 10,
    boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
    zIndex: 100,
    display: "flex",
    flexDirection: "column",
  },
  searchDropdownItem: {
    padding: "10px 12px",
    border: "none",
    background: "none",
    color: "#e2e8f0",
    fontSize: 13,
    fontWeight: 600,
    textAlign: "left",
    cursor: "pointer",
  },
  headerCenter: {
    position: "absolute",
    left: "50%",
    transform: "translateX(-50%)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: 0,
    pointerEvents: "none",
    zIndex: 20,
  },
  selectedMetaBlock: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "4px 8px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(15,23,42,0.62)",
  },
  selectedHeaderAvatar: {
    width: 30,
    height: 30,
    borderRadius: 999,
    objectFit: "cover",
    border: "1px solid rgba(255,255,255,0.24)",
  },
  selectedHandle: { fontWeight: 800, fontSize: 14, color: "#e2e8f0" },
  selectedHandleLink: {
    ...{
      fontWeight: 900,
      fontSize: 15,
      color: "#f1f5f9",
    },
    textDecoration: "none",
    cursor: "pointer",
  },
  selectedStanceBadge: { fontWeight: 850, fontSize: 17, letterSpacing: 0.25, lineHeight: 1, textTransform: "capitalize" },
  title: { fontSize: 16, fontWeight: 900, letterSpacing: 0.2, color: "#e2e8f0" },
  stanceRow: { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" },
  stanceLabel: { fontSize: 12, opacity: 0.9, marginRight: 4 },
  userChip: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    padding: "4px 8px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.2)",
    background: "rgba(30,41,59,0.65)",
  },
  userChipAvatar: {
    width: 22,
    height: 22,
    borderRadius: 999,
    objectFit: "cover",
    border: "1px solid rgba(255,255,255,0.28)",
  },
  userChipStance: {
    fontSize: 11,
    fontWeight: 800,
    letterSpacing: 0.3,
    color: "#cbd5e1",
  },
  controls: {
    position: "absolute",
    right: 16,
    top: "50%",
    transform: "translateY(-50%)",
    zIndex: 30,
    display: "flex",
    gap: 8,
    alignItems: "center",
    flexWrap: "nowrap",
    justifyContent: "flex-end",
    maxWidth: "calc(100vw - 32px)",
  },
  // One cohesive floating toolbar surface that groups all account controls.
  // Height/radius match the left search field so both header chips feel congruent.
  accountBar: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 36,
    boxSizing: "border-box",
    padding: "2px 8px",
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(17,24,39,0.72)",
    backdropFilter: "blur(8px)",
    WebkitBackdropFilter: "blur(8px)",
    boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
    flexWrap: "nowrap",
    justifyContent: "flex-end",
    maxWidth: "calc(100vw - 32px)",
  },
  // Subtle vertical separator between toolbar groups.
  barDivider: {
    width: 1,
    alignSelf: "center",
    height: 18,
    minHeight: 18,
    margin: "0 2px",
    background: "rgba(255,255,255,0.08)",
  },
  // Profile group: avatar + handle, no heavy outline of its own.
  profileGroup: {
    display: "inline-flex",
    alignItems: "center",
    gap: 10,
    padding: "0 6px",
  },
  profileHandle: {
    fontSize: 12,
    fontWeight: 700,
    color: "#f1f5f9",
    whiteSpace: "nowrap",
    maxWidth: 140,
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  // Clickable avatar + its account dropdown, anchored at the far right.
  profileWrap: {
    position: "relative",
    display: "inline-flex",
  },
  profileMenu: {
    position: "absolute",
    top: "calc(100% + 6px)",
    right: 0,
    minWidth: 220,
    padding: 8,
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.18)",
    background: "rgba(15,23,42,0.98)",
    boxShadow: "0 8px 22px rgba(0,0,0,0.35)",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    zIndex: 120,
  },
  profileMenuHandle: {
    fontSize: 12,
    fontWeight: 800,
    color: "#f1f5f9",
    padding: "2px 6px",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  // Segmented stance control track (three equal-width cells).
  stanceSegment: {
    display: "inline-grid",
    gridTemplateColumns: "repeat(3, 1fr)",
    gap: 2,
    padding: 2,
    borderRadius: 8,
    background: "rgba(0,0,0,0.28)",
    border: "1px solid rgba(255,255,255,0.06)",
  },
  optionsDivider: {
    height: 1,
    margin: "4px 2px",
    background: "rgba(255,255,255,0.08)",
  },
  search: {
    width: 260,
    height: 36,
    boxSizing: "border-box",
    padding: "0 12px",
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(17,24,39,0.72)",
    backdropFilter: "blur(8px)",
    WebkitBackdropFilter: "blur(8px)",
    color: "#e2e8f0",
  },
  btn: {
    padding: "8px 12px",
    borderRadius: 8,
    border: "1px solid rgba(255,255,255,0.2)",
    background: "rgba(30,41,59,0.8)",
    color: "#e2e8f0",
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 12,
  },
  optionsWrap: {
    position: "relative",
    display: "inline-flex",
  },
  optionsMenu: {
    position: "absolute",
    top: "calc(100% + 6px)",
    right: 0,
    minWidth: 240,
    maxWidth: "min(320px, calc(100vw - 16px))",
    padding: 8,
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.18)",
    background: "rgba(15,23,42,0.98)",
    boxShadow: "0 8px 22px rgba(0,0,0,0.35)",
    display: "flex",
    flexDirection: "column",
    gap: 6,
    zIndex: 120,
    boxSizing: "border-box",
    overflowY: "auto",
  },
  optionsItem: {
    display: "grid",
    gridTemplateColumns: "16px 1fr auto",
    alignItems: "center",
    gap: 8,
    fontSize: 12,
    color: "#e2e8f0",
    padding: "6px 6px",
    borderRadius: 8,
    background: "rgba(255,255,255,0.02)",
  },
  optionsState: {
    fontSize: 11,
    fontWeight: 800,
    color: "rgba(255,255,255,0.75)",
  },
  manualEditBtnOff: {
    borderColor: "rgba(255,255,255,0.22)",
    background: "rgba(30,41,59,0.8)",
  },
  manualEditBtnOn: {
    borderColor: "rgba(251,191,36,0.85)",
    background: "rgba(251,191,36,0.18)",
    boxShadow: "0 0 0 1px rgba(251,191,36,0.35), 0 0 14px rgba(251,191,36,0.35)",
  },
  btnInline: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
  },
  xLogoIcon: {
    width: 12,
    height: 12,
    display: "inline-block",
  },
  logoutIcon: {
    width: 15,
    height: 15,
    display: "inline-block",
    flexShrink: 0,
    opacity: 0.85,
  },
  main: {
    flex: 1,
    minHeight: 0,
    width: "100vw",
    position: "relative",
    overflow: "hidden",
  },
  canvasWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: "100%",
    height: "100%",
    minWidth: 0,
    minHeight: 0,
    background: "transparent",
    overflow: "hidden",
    isolation: "isolate",
  },
  canvas: {
    width: "100%",
    height: "100%",
    display: "block",
    cursor: "pointer",
    position: "relative",
    zIndex: 2,
  },
  introCanvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    display: "block",
    pointerEvents: "none",
    zIndex: 15,
  },
  stanceListsRoot: {
    position: "absolute",
    inset: 0,
    display: "flex",
    flexDirection: "row",
    gap: "clamp(6px, 1vmin, 14px)",
    padding: "clamp(6px, 1.2vmin, 16px)",
    boxSizing: "border-box",
    overflow: "hidden",
  },
  stanceListColumn: {
    flex: "1 1 0",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.12)",
    background: "rgba(15,23,42,0.55)",
    overflow: "hidden",
  },
  stanceListHeader: {
    fontWeight: 900,
    letterSpacing: 0.02,
    textAlign: "center",
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    flexShrink: 0,
  },
  stanceListScroll: {
    flex: 1,
    minHeight: 0,
    overflowX: "hidden",
  },
  stanceListHandleBtn: {
    boxSizing: "border-box",
    margin: 0,
    borderRadius: 6,
    border: "1px solid rgba(255,255,255,0.12)",
    color: "#e2e8f0",
    fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
    fontWeight: 700,
    lineHeight: 1.2,
    cursor: "pointer",
    overflow: "hidden",
    padding: "0 5px 0 4px",
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
    textAlign: "left",
  },
  stanceListHandleText: {
    minWidth: 0,
    flex: 1,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  tooltip: {
    position: "absolute",
    width: 220,
    padding: "10px 10px",
    borderRadius: 12,
    background: "rgba(15,23,42,0.92)",
    color: "#e2e8f0",
    border: "1px solid rgba(255,255,255,0.15)",
    pointerEvents: "none",
    fontSize: 12,
    zIndex: 25,
  },
  tooltipSelf: {
    display: "none",
    marginTop: 4,
    marginBottom: 2,
    fontSize: 11,
    fontWeight: 800,
    color: "#ffffff",
    padding: "2px 6px",
    borderRadius: 999,
    border: "1px solid rgba(255,255,255,0.75)",
    background: "rgba(255,255,255,0.12)",
  },
  tooltipAge: {
    display: "none",
    marginTop: 4,
    opacity: 0.86,
  },
  tooltipBio: {
    display: "none",
    marginTop: 4,
    lineHeight: 1.3,
    opacity: 0.92,
    maxHeight: "3.9em",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  tooltipExplanationLabel: {
    display: "none",
    marginTop: 6,
    fontSize: 10,
    fontWeight: 700,
    letterSpacing: "0.04em",
    textTransform: "uppercase",
    opacity: 0.72,
  },
  tooltipExplanation: {
    display: "none",
    marginTop: 2,
    lineHeight: 1.3,
    opacity: 0.92,
    maxHeight: "3.9em",
    overflow: "hidden",
  },
  side: {
    borderLeft: "1px solid rgba(0,0,0,0.08)",
    background: "#fff",
    minHeight: 0,
    display: "flex",
  },
  sideEmpty: { padding: 16, fontSize: 13 },
  sideInner: { flex: 1, display: "flex", flexDirection: "column", minHeight: 0 },
  sideTitle: {
    padding: 16,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    borderBottom: "1px solid rgba(0,0,0,0.08)",
  },
  xLink: { textDecoration: "none", fontWeight: 800, color: "#111" },
  tweets: { padding: 16, overflow: "auto", display: "flex", flexDirection: "column", gap: 10 },
  tweetCard: {
    border: "1px solid rgba(0,0,0,0.10)",
    borderRadius: 14,
    padding: 12,
    background: "#fff",
  },
  tweetMeta: { display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 },
  tweetLink: { textDecoration: "none", fontWeight: 800, color: "#111" },
  tweetText: { marginTop: 8, fontSize: 13, lineHeight: 1.35 },
  footer: {
    padding: "10px 16px",
    fontSize: 12,
    opacity: 0.75,
    borderTop: "1px solid rgba(0,0,0,0.08)",
    background: "#fff",
  },
  errBox: {
    margin: 16,
    padding: 16,
    borderRadius: 14,
    border: "1px solid rgba(255,255,255,0.14)",
    background: "rgba(15,23,42,0.92)",
    color: "#e2e8f0",
    fontSize: 13,
    maxWidth: 520,
  },
  pill: {
    padding: "6px 10px",
    borderRadius: 999,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "rgba(255,255,255,0.2)",
    background: "rgba(30,41,59,0.8)",
    color: "#e2e8f0",
    cursor: "pointer",
    fontWeight: 800,
    fontSize: 11,
  },
  textarea: {
    width: "100%",
    minHeight: 90,
    marginTop: 6,
    padding: 10,
    borderRadius: 12,
    border: "1px solid rgba(0,0,0,0.15)",
    outline: "none",
    resize: "vertical",
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace",
    fontSize: 12,
  },
  footerNote: {
    position: "fixed",
    left: 12,
    bottom: 10,
    fontSize: 11,
    opacity: 0.65,
    pointerEvents: "none",
    zIndex: 20,
  },
  footerNoteLine: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
  },
  // Same floating toolbar surface as the header accountBar (shared pill, ghost buttons).
  bottomControls: {
    position: "fixed",
    right: 18,
    bottom: 18,
    zIndex: 40,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 36,
    boxSizing: "border-box",
    padding: "2px 8px",
    borderRadius: 10,
    border: "1px solid rgba(255,255,255,0.1)",
    background: "rgba(17,24,39,0.72)",
    boxShadow: "0 6px 20px rgba(0,0,0,0.35)",
    backdropFilter: "blur(8px)",
    WebkitBackdropFilter: "blur(8px)",
    flexWrap: "nowrap",
  },
  modalBackdrop: {
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,0.55)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 200,
  },
  modalCard: {
    width: "min(380px, 92vw)",
    padding: 14,
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.2)",
    background: "rgba(15,23,42,0.97)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 8,
  },
  manualEditCard: {
    width: "min(360px, 92vw)",
    padding: 14,
    borderRadius: 12,
    border: "1px solid rgba(255,255,255,0.2)",
    background: "rgba(15,23,42,0.97)",
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  manualEditTitle: {
    fontSize: 14,
    fontWeight: 900,
    color: "#e2e8f0",
  },
  manualEditRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
  },
  manualEditAvatar: {
    width: 48,
    height: 48,
    borderRadius: 999,
    objectFit: "cover",
    border: "1px solid rgba(255,255,255,0.24)",
  },
  manualEditHandle: {
    fontSize: 13,
    fontWeight: 900,
    color: "#e2e8f0",
  },
  manualEditMeta: {
    fontSize: 12,
    color: "rgba(255,255,255,0.76)",
  },
  manualUserPickerList: {
    maxHeight: 320,
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: 4,
    borderRadius: 8,
    border: "1px solid rgba(255,255,255,0.08)",
    background: "rgba(2,6,23,0.55)",
  },
  manualUserPickerRow: {
    display: "grid",
    gridTemplateColumns: "minmax(110px, auto) 1fr",
    gap: 10,
    alignItems: "center",
    textAlign: "left",
  },
  manualUserPickerName: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: "rgba(226,232,240,0.68)",
  },
  manualAddLabel: {
    display: "block",
    fontSize: 12,
    fontWeight: 700,
    color: "#cbd5e1",
    margin: "4px 0 6px",
  },
  manualAddHelp: {
    fontSize: 12,
    lineHeight: 1.45,
    color: "rgba(226,232,240,0.78)",
    margin: "8px 0",
  },
  manualUserPickerStatus: {
    padding: "18px 10px",
    textAlign: "center",
    color: "rgba(226,232,240,0.68)",
    fontSize: 12,
  },
  manualEditChoices: {
    display: "flex",
    gap: 8,
    flexWrap: "wrap",
  },
  manualEditFooter: {
    display: "flex",
    justifyContent: "flex-end",
    gap: 8,
  },
  manualEditRemoveBtn: {
    alignSelf: "stretch",
    marginTop: 2,
    padding: "8px 10px",
    borderRadius: 8,
    border: "1px solid rgba(248,113,113,0.45)",
    background: "rgba(127,29,29,0.35)",
    color: "#fecaca",
    fontWeight: 800,
    fontSize: 12,
    cursor: "pointer",
  },
  manualEditErr: {
    fontSize: 12,
    color: "#fca5a5",
    fontWeight: 700,
  },
  donateProfileAvatar: {
    width: 64,
    height: 64,
    borderRadius: 999,
    objectFit: "cover",
    border: "1px solid rgba(255,255,255,0.3)",
  },
  donateHandleLink: {
    color: "#93c5fd",
    fontWeight: 800,
    textDecoration: "none",
    fontSize: 13,
  },
  donateQr: {
    width: 260,
    maxWidth: "86vw",
    borderRadius: 8,
    border: "1px solid rgba(255,255,255,0.2)",
    background: "#fff",
  },
  donateAddr: {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace",
    fontSize: 12,
    textAlign: "center",
    wordBreak: "break-all",
    color: "#e2e8f0",
  },
};
