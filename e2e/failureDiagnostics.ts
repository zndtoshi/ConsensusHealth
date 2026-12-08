/**
 * Test-side failure diagnostics (no effect on passing tests).
 *
 * Why: a few CI failures after a (mock) login showed no signed-in UI, and CI kept
 * no trace or screenshot, so the page state at the failure was unknown (full-page
 * loading, in-shell error, signed-out shell, …). This records, for the test's own
 * page only and without extra requests, the LIFECYCLE of each /api/* and /auth/*
 * request the page already makes:
 *   - start (request), headers (response: status), finished (body complete) and
 *     failed (recognised browser error code only), each with ms since the test started;
 *   - every request gets its own sequence number, so concurrent requests to the
 *     same path stay distinguishable;
 *   - at failure, a bounded list of requests still pending, with the stage they
 *     reached (no headers yet, or headers received but body not finished);
 * and, only if the test failed, a snapshot of fixed app-state markers (booleans
 * and the current question title / pathname). Recorded data: method, PATH ONLY
 * (no query string), status, timings, browser error codes and fixed booleans. Never
 * bodies, cookies, tokens, headers, query strings, account ids or page text.
 * Output is bounded and printed once.
 */
import type { Page } from "@playwright/test";

export type NetEvent = "start" | "headers" | "finished" | "failed";
export type NetEntry = { n: number; t: number; e: NetEvent; m: string; p: string; s?: number | string };
export type PendingEntry = { n: number; m: string; p: string; startedAt: number; headersAt: number | null; s: number | null };

export const MAX_ENTRIES = 60;
export const MAX_PENDING = 40;
const TRACKED = /^\/(api|auth)\//;

export function trackedPath(url: string): string | null {
  try {
    const p = new URL(url).pathname;
    return TRACKED.test(p) ? p : null;
  } catch {
    return null;
  }
}

/**
 * Browser failure text may embed URLs or other request data, so only a
 * recognised error code is reported (Chromium net::ERR_*, Firefox NS_ERROR_*,
 * WebKit's fixed phrases are not recognised); anything else becomes "other".
 */
export function browserFailureCode(text: unknown): string {
  const m = /\b(net::ERR_[A-Z0-9_]{1,60}|NS_ERROR_[A-Z0-9_]{1,60})\b/.exec(String(text ?? ""));
  return m ? m[1]! : "other";
}

/** Minimal shapes of the Playwright objects used (so the recorder is testable without a browser). */
export type RequestLike = { url(): string; method(): string; failure(): { errorText: string } | null };
export type ResponseLike = { request(): RequestLike; status(): number };
export type PageEvents = {
  on(event: "request" | "requestfinished" | "requestfailed", cb: (r: RequestLike) => void): unknown;
  on(event: "response", cb: (r: ResponseLike) => void): unknown;
};

export type NetworkRecord = {
  /** Last MAX_ENTRIES lifecycle events (oldest dropped). */
  entries: NetEntry[];
  /** Requests started but neither finished nor failed (bounded; see droppedPending). */
  pending(): PendingEntry[];
  /** Pending requests evicted because more than MAX_PENDING were open at once. */
  droppedPending(): number;
};

/** Start recording the page's own API/auth request lifecycle. */
export function recordPageNetwork(page: Page | PageEvents, startedAt: number, now: () => number = Date.now): NetworkRecord {
  const events = page as PageEvents;
  const entries: NetEntry[] = [];
  const open = new Map<RequestLike, PendingEntry>();
  let seq = 0;
  let dropped = 0;
  const push = (e: NetEntry) => {
    entries.push(e);
    if (entries.length > MAX_ENTRIES) entries.shift();
  };
  const t = () => now() - startedAt;

  events.on("request", (r: RequestLike) => {
    const p = trackedPath(r.url());
    if (!p) return;
    const entry: PendingEntry = { n: ++seq, m: r.method(), p, startedAt: t(), headersAt: null, s: null };
    open.set(r, entry);
    if (open.size > MAX_PENDING) {
      const oldest = open.keys().next().value as RequestLike;
      open.delete(oldest);
      dropped += 1;
    }
    push({ n: entry.n, t: entry.startedAt, e: "start", m: entry.m, p });
  });
  events.on("response", (res: ResponseLike) => {
    const req = res.request();
    const p = trackedPath(req.url());
    if (!p) return;
    const entry = open.get(req);
    const status = res.status();
    if (entry) {
      entry.headersAt = t();
      entry.s = status;
    }
    push({ n: entry?.n ?? 0, t: t(), e: "headers", m: req.method(), p, s: status });
  });
  const settle = (r: RequestLike, e: "finished" | "failed") => {
    const p = trackedPath(r.url());
    if (!p) return;
    const entry = open.get(r);
    open.delete(r);
    const s = e === "failed" ? `failed:${browserFailureCode(r.failure()?.errorText)}` : entry?.s ?? undefined;
    push({ n: entry?.n ?? 0, t: t(), e, m: r.method(), p, ...(s != null ? { s } : {}) });
  };
  events.on("requestfinished", (r: RequestLike) => settle(r, "finished"));
  events.on("requestfailed", (r: RequestLike) => settle(r, "failed"));

  return {
    entries,
    pending: () => [...open.values()].sort((a, b) => a.n - b.n),
    droppedPending: () => dropped,
  };
}

export type ObservedState = {
  path: string;
  fullPageLoading: boolean;
  fullPageError: boolean;
  shell: boolean;
  questionTitle: string | null;
  inShellLoading: boolean;
  inShellError: boolean;
  loginButton: boolean;
  accountButton: boolean;
  stanceChooser: boolean;
  infoPage: boolean;
};

/** Fixed app-state markers only (runs in the page). */
export async function observeAppState(page: Page): Promise<ObservedState | { unavailable: string }> {
  try {
    return await page.evaluate(() => {
      const has = (sel: string) => Boolean(document.querySelector(sel));
      // Fixed marker strings only (full-page screens have no other hook);
      // the text itself is never reported.
      const bodyText = document.body?.innerText || "";
      const shell = has(".appHeader");
      const title = document.querySelector(".galaxyHeaderNav__current")?.textContent?.trim() || null;
      return {
        path: location.pathname,
        fullPageLoading: !shell && bodyText.includes("Loading data…"),
        fullPageError: !shell && bodyText.includes("Temporarily unavailable"),
        shell,
        questionTitle: title ? title.slice(0, 40) : null,
        inShellLoading: has("[data-testid='galaxy-loading']"),
        inShellError: has(".galaxyLoadState--error"),
        loginButton: Array.from(document.querySelectorAll("button")).some((b) => /^\s*Login with/.test(b.textContent || "")),
        accountButton: has('[aria-label^="Account menu for"]'),
        stanceChooser: has(".stanceChoiceOverlay"),
        infoPage: has(".infoPagesPanel"),
      };
    });
  } catch (err) {
    return { unavailable: String((err as Error)?.message || err).split("\n")[0]!.slice(0, 120) };
  }
}

export function formatFailureDiagnostics(
  title: string,
  state: unknown,
  net: NetworkRecord,
  nowMs: number
): string {
  const pending = net.pending();
  const lines = [
    `[e2e failure diagnostics] ${title}`,
    `  observed: ${JSON.stringify(state)}`,
    `  last ${net.entries.length} api/auth request events (#seq, ms, event, method, path, status):`,
    ...net.entries.map((e) => `    #${e.n} ${e.t} ${e.e} ${e.m} ${e.p}${e.s != null ? ` ${e.s}` : ""}`),
    `  ${pending.length} api/auth request(s) still pending at failure (+${net.droppedPending()} evicted):`,
    ...pending.map(
      (p) =>
        `    #${p.n} ${p.m} ${p.p} started ${p.startedAt} (${Math.max(0, nowMs - p.startedAt)} ms ago), ` +
        (p.headersAt == null ? "no response headers" : `headers ${p.s} at ${p.headersAt}, body not finished`)
    ),
  ];
  return lines.join("\n");
}
