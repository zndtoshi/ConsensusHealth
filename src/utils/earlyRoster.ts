/**
 * Early startup roster: overlap ONE strictly public roster request with the
 * startup `/api/me` + catalog requests, without ever painting or consuming data
 * before access, identity and ownership are resolved — and never as proof of
 * current membership.
 *
 * Started only for the explicit root or a recognized galaxy route whose built-in
 * catalog entry is enabled and public, never for Overview, information pages,
 * unknown routes or an OAuth return. The request is credentialless
 * (`credentials: "omit"`), so it can never carry or reveal private data and the
 * server decides access for an anonymous caller.
 *
 * Neither "settled" nor "still pending" shows the rows are current (the server
 * may have selected them before a removal elsewhere). So once the gate opens the
 * copy is only a CANDIDATE: the caller must validate it with one conditional
 * request against the current server (304 = identical current representation,
 * 200 = use the new body). A candidate exists only when ALL hold:
 * - same proposal as the route now resolves to;
 * - `/api/me` really succeeded (not the synthetic anonymous-on-error state);
 * - the server catalog (not the built-in fallback) lists it enabled, not admin-only;
 * - identity unchanged after its first resolution, no local write/logout since;
 * - the response already succeeded and carries a validator (ETag).
 * Anything else — including a response still in flight — is aborted at once and
 * the normal load runs immediately; it never waits for the early request.
 *
 * Owned per App (a ref); the owner aborts it on navigation intent, route change,
 * write, identity change/logout and unmount.
 */
import {
  getProposalById,
  recognizeProposalPath,
  resolveLandingProposalId,
  type ProposalConfig,
  type ProposalId,
} from "../config/proposals";

export type EarlyRosterBoot = {
  pathname: string;
  overview: boolean;
  infoPage: boolean;
  /** An OAuth return snapshot/route is being applied at boot. */
  loginReturn: boolean;
  catalog: ProposalConfig[];
};

/** The proposal an early public roster may be requested for, or null. */
export function earlyRosterTarget(boot: EarlyRosterBoot): ProposalId | null {
  if (boot.overview || boot.infoPage || boot.loginReturn) return null;
  const raw = String(boot.pathname || "").split("?")[0].split("#")[0];
  if (!raw.startsWith("/")) return null; // no address: never the implicit root
  const path = raw.replace(/\/+$/, "") || "/";
  const id = path === "/" ? resolveLandingProposalId(boot.catalog) : recognizeProposalPath(path, boot.catalog);
  if (!id) return null;
  const p = getProposalById(id, boot.catalog);
  if (!p || !p.enabled || p.adminOnly) return null;
  return id;
}

export type EarlyRosterGate = {
  proposalId: ProposalId;
  /** `/api/me` answered successfully (identity known from the server). */
  meVerified: boolean;
  /** The catalog came from the server, not the built-in fallback. */
  catalogVerified: boolean;
  /** The server catalog's entry for `proposalId` (null when absent). */
  catalogEntry: { enabled?: boolean; adminOnly?: boolean } | null | undefined;
  /** Current local roster write generation. */
  write: number;
};

export type EarlyRosterCandidate<T> = { value: T; etag: string };
export type EarlyRosterLoaded<T> = { value: T; etag: string | null };

export type EarlyRosterOptions<T> = {
  loader: (proposalId: ProposalId, signal: AbortSignal) => Promise<EarlyRosterLoaded<T>>;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  /** Hard pending timeout (aborts the request). */
  timeoutMs?: number;
};

export function createEarlyRoster<T>(proposalId: ProposalId, write: number, opts: EarlyRosterOptions<T>) {
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const timeoutMs = opts.timeoutMs ?? 8_000;

  const controller = new AbortController();
  let status: "pending" | "ok" | "failed" | "discarded" = "pending";
  let loaded: EarlyRosterLoaded<T> | null = null;
  let firstIdentity: string | null = null;
  let lastReason = "";

  let timer: unknown = setTimer(() => {
    timer = null;
    if (status === "pending") discard("timeout");
  }, timeoutMs);

  function discard(reason = "discarded") {
    if (status === "discarded") return;
    if (status === "pending") {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    status = "discarded";
    loaded = null;
    lastReason = reason;
    if (timer != null) clearTimer(timer);
    timer = null;
  }

  void (async () => {
    try {
      const v = await opts.loader(proposalId, controller.signal);
      if (status !== "pending" || controller.signal.aborted) return;
      loaded = v;
      status = "ok";
    } catch {
      if (status === "pending") status = "failed";
    } finally {
      if (timer != null) clearTimer(timer);
      timer = null;
    }
  })();

  return {
    proposalId,
    /** Session identity key from the app: null (unknown), "anon" or "u:<id>". */
    noteIdentity(key: string | null) {
      if (status === "discarded") return;
      if (firstIdentity === null) {
        if (key !== null) firstIdentity = key;
        return;
      }
      // Any change after the first resolution (incl. back to unknown on logout).
      if (key !== firstIdentity) discard("identity");
    },
    discard,
    isLive() {
      return status === "pending" || status === "ok";
    },
    /** True while the request is still in flight (for tests/diagnostics). */
    isPending() {
      return status === "pending";
    },
    /**
     * Single use, synchronous: the candidate to validate, or null (and the
     * request aborted / copy dropped). Never waits for the early request.
     */
    takeCandidate(gate: EarlyRosterGate): EarlyRosterCandidate<T> | null {
      const miss = (reason: string) => {
        discard(reason);
        return null;
      };
      if (status === "discarded") return null;
      if (gate.proposalId !== proposalId) return miss("route");
      if (!gate.meVerified) return miss("identity_unverified");
      if (!gate.catalogVerified) return miss("catalog_unverified");
      if (!gate.catalogEntry || gate.catalogEntry.enabled === false || gate.catalogEntry.adminOnly) {
        return miss("not_public");
      }
      if (gate.write !== write) return miss("write");
      if (status === "pending") return miss("pending_at_gate");
      if (status !== "ok" || !loaded) return miss("failed");
      if (!loaded.etag) return miss("no_validator");
      const candidate = { value: loaded.value, etag: loaded.etag };
      discard("taken");
      return candidate;
    },
    debugState() {
      return { status, firstIdentity, lastReason, signalAborted: controller.signal.aborted };
    },
  };
}

export type EarlyRoster<T> = ReturnType<typeof createEarlyRoster<T>>;
