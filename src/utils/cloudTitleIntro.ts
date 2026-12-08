/**
 * Once-only introduction of the paint-only cloud captions (Coin freeze's
 * "Never freeze / Undecided / Freeze coins"): shown for 4 s of real, continuous
 * on-screen time, then faded out (~400 ms; instantly with reduced motion) and
 * hidden from then on.
 *
 * Pure state machine driven by the canvas draw loop: every frame reports whether
 * captions were actually drawn on screen (`eligible`). Time only counts while
 * consecutive frames stay eligible; any interruption (ineligible frame, hidden
 * tab, navigation) restarts the full 4 s next time. Completion is reported once,
 * when the full duration has been seen; the caller persists it. While the
 * viewer's state is unknown (session/preferences loading) captions stay hidden,
 * so already-dismissed captions never flash.
 */

export const CLOUD_TITLE_VISIBLE_MS = 4000;
export const CLOUD_TITLE_FADE_MS = 400;

export type CloudTitlePhase = "unknown" | "showing" | "fading" | "done";

export type CloudTitleFrame = {
  /** Multiplier for the captions' opacity this frame (0 = do not draw). */
  alpha: number;
  /** True exactly once: the full visible duration has just been seen. */
  completed: boolean;
  /** Redraw needed after this many ms even if nothing else changes (null = none). */
  wakeInMs: number | null;
};

export function createCloudTitleIntro(opts: { visibleMs?: number; fadeMs?: number } = {}) {
  const visibleMs = opts.visibleMs ?? CLOUD_TITLE_VISIBLE_MS;
  const fadeMs = opts.fadeMs ?? CLOUD_TITLE_FADE_MS;
  let identity: string | null = null;
  let phase: CloudTitlePhase = "unknown";
  let since: number | null = null;
  let fadeStart = 0;

  return {
    /**
     * Viewer identity (null while unknown) and whether it has already seen the
     * captions. A new identity starts over from its own state; the same identity
     * only ever moves forward (seen -> done), never back to showing.
     */
    configure(nextIdentity: string | null, seen: boolean) {
      if (nextIdentity !== identity) {
        identity = nextIdentity;
        since = null;
        phase = nextIdentity == null ? "unknown" : seen ? "done" : "showing";
        return;
      }
      if (seen && phase !== "done") {
        phase = "done";
        since = null;
      }
    },
    /** Captions stopped being on screen (hidden tab, navigation): restart the full duration later. */
    interrupt() {
      if (phase === "showing") since = null;
    },
    /**
     * A frame painted without live captions (cached snapshot, settling, empty
     * scene): time does not count, and a fade in progress (already completed and
     * reported) ends immediately so no cached caption can outlive it.
     */
    suppress() {
      if (phase === "showing") since = null;
      else if (phase === "fading") phase = "done";
    },
    identity: () => identity,
    phase: () => phase,
    /** Whether captions may be drawn at all (used to skip placement work). */
    wantsCaptions: () => phase === "showing" || phase === "fading",
    frame(now: number, eligible: boolean, reducedMotion: boolean): CloudTitleFrame {
      if (phase === "showing") {
        if (!eligible) {
          since = null;
          return { alpha: 0, completed: false, wakeInMs: null };
        }
        if (since == null) since = now;
        const elapsed = now - since;
        if (elapsed < visibleMs) return { alpha: 1, completed: false, wakeInMs: visibleMs - elapsed };
        since = null;
        if (reducedMotion || fadeMs <= 0) {
          phase = "done";
          return { alpha: 0, completed: true, wakeInMs: null };
        }
        phase = "fading";
        fadeStart = now;
        return { alpha: 1, completed: true, wakeInMs: 0 };
      }
      if (phase === "fading") {
        const t = (now - fadeStart) / fadeMs;
        if (!eligible || reducedMotion || t >= 1) {
          phase = "done";
          return { alpha: 0, completed: false, wakeInMs: eligible ? 0 : null };
        }
        return { alpha: 1 - t, completed: false, wakeInMs: 0 };
      }
      return { alpha: 0, completed: false, wakeInMs: null };
    },
  };
}

export type CloudTitleIntro = ReturnType<typeof createCloudTitleIntro>;

/** Signed-out browsers only; signed-in accounts use their server-side preference. */
export const ANON_CLOUD_TITLES_SEEN_KEY = "ch.cloudTitlesSeen.v1";

export function readAnonCloudTitlesSeen(storage: Pick<Storage, "getItem"> | null): boolean {
  try {
    return storage?.getItem(ANON_CLOUD_TITLES_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeAnonCloudTitlesSeen(storage: Pick<Storage, "setItem"> | null): void {
  try {
    storage?.setItem(ANON_CLOUD_TITLES_SEEN_KEY, "1");
  } catch {
    // Best effort: blocked storage just means the captions may show again.
  }
}

/**
 * Signed-in completion not yet confirmed by the server, kept per account (the
 * key names that account only) so a failed save survives a reload and is
 * retried on that account's next visit. Never read for another account or for
 * signed-out browsing; removed once saved or when the account is deleted.
 */
export const ACCOUNT_CLOUD_TITLES_PENDING_PREFIX = "ch.cloudTitlesPending.v1:";

function pendingKey(xUserId: string): string | null {
  const id = String(xUserId ?? "").trim();
  return id ? `${ACCOUNT_CLOUD_TITLES_PENDING_PREFIX}${id}` : null;
}

export function readAccountCloudTitlesPending(storage: Pick<Storage, "getItem"> | null, xUserId: string): boolean {
  const key = pendingKey(xUserId);
  try {
    return Boolean(key) && storage?.getItem(key!) === "1";
  } catch {
    return false;
  }
}

export function writeAccountCloudTitlesPending(storage: Pick<Storage, "setItem"> | null, xUserId: string): void {
  const key = pendingKey(xUserId);
  try {
    if (key) storage?.setItem(key, "1");
  } catch {
    // Best effort: the in-tab retry still runs.
  }
}

export function clearAccountCloudTitlesPending(storage: Pick<Storage, "removeItem"> | null, xUserId: string): void {
  const key = pendingKey(xUserId);
  try {
    if (key) storage?.removeItem(key);
  } catch {
    // ignore
  }
}

/** Abortable sleep: resolves early (false) when the signal aborts. */
export function abortableSleep(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Save an account's completion with bounded retries. The caller aborts `signal`
 * on unmount or as soon as the signed-in identity changes, which stops pending
 * timers and requests; the request also names the account, so the server
 * refuses it for any other session. Resolves true once saved.
 */
export async function saveAccountCloudTitlesSeen(args: {
  xUserId: string;
  post: (
    body: { cloud_titles_seen: true; x_user_id: string },
    signal: AbortSignal
  ) => Promise<{ ok: boolean; status: number }>;
  /** Aborted on unmount or when the signed-in identity changes: stops timers and requests. */
  signal: AbortSignal;
  sleep?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  delaysMs?: readonly number[];
}): Promise<boolean> {
  const delays = args.delaysMs ?? [0, 2_000, 8_000, 30_000];
  const sleep = args.sleep ?? abortableSleep;
  for (const delay of delays) {
    if (delay > 0) await sleep(delay, args.signal);
    if (args.signal.aborted) return false;
    try {
      const res = await args.post({ cloud_titles_seen: true, x_user_id: args.xUserId }, args.signal);
      if (args.signal.aborted) return false;
      if (res.ok) return true;
      // Permanent refusals (signed out, different account, bad request): stop.
      if (res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 409) {
        return false;
      }
    } catch {
      // network error: retry
    }
  }
  return false;
}
