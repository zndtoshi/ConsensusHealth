/**
 * Bounded HTTP fetch for verification calls: ONE deadline covers connecting,
 * response headers AND reading the body (a timer cleared once headers arrive
 * would not bound a hanging body stream), the body is capped while streaming,
 * and redirects are never followed (any 3xx is returned as-is for the caller to
 * reject). An external AbortSignal (e.g. a whole-request budget) also aborts.
 */

export class DeadlineExceededError extends Error {
  kind = "timeout" as const;
  constructor(message = "request deadline exceeded") {
    super(message);
    this.name = "DeadlineExceededError";
  }
}

export class BodyTooLargeError extends Error {
  kind = "too_large" as const;
  constructor(message = "response body too large") {
    super(message);
    this.name = "BodyTooLargeError";
  }
}

export type BoundedResponse = {
  status: number;
  ok: boolean;
  headers: Headers;
  bytes: Uint8Array;
};

export type BoundedFetchOptions = {
  timeoutMs: number;
  maxBytes: number;
  /** Aborts too (e.g. a whole-request verification budget). */
  signal?: AbortSignal;
};

function isAbort(err: unknown): boolean {
  const name = String((err as { name?: unknown })?.name || "");
  return name === "AbortError" || name === "TimeoutError";
}

export async function fetchBodyWithDeadline(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  opts: BoundedFetchOptions
): Promise<BoundedResponse> {
  const controller = new AbortController();
  const external = opts.signal ?? (init.signal as AbortSignal | undefined);
  const onExternal = () => controller.abort();
  if (external) {
    if (external.aborted) controller.abort();
    else external.addEventListener("abort", onExternal, { once: true });
  }
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(1, opts.timeoutMs));
  try {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, redirect: "manual", signal: controller.signal });
    } catch (err) {
      if (timedOut || controller.signal.aborted || isAbort(err)) throw new DeadlineExceededError();
      throw err;
    }
    const declared = Number(res.headers?.get?.("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > opts.maxBytes) {
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      throw new BodyTooLargeError();
    }
    const bytes = await readCapped(res, opts.maxBytes, controller, () => timedOut);
    return { status: res.status, ok: res.ok, headers: res.headers, bytes };
  } finally {
    clearTimeout(timer);
    if (external) external.removeEventListener("abort", onExternal);
  }
}

async function readCapped(
  res: Response,
  maxBytes: number,
  controller: AbortController,
  timedOut: () => boolean
): Promise<Uint8Array> {
  const reader = res.body?.getReader?.();
  try {
    if (!reader) {
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.byteLength > maxBytes) throw new BodyTooLargeError();
      return buf;
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore
        }
        throw new BodyTooLargeError();
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  } catch (err) {
    if (err instanceof BodyTooLargeError) throw err;
    if (timedOut() || controller.signal.aborted || isAbort(err)) throw new DeadlineExceededError();
    throw err;
  }
}

/** Abort signal that fires after `ms` (whole-request verification budget). */
export function budgetSignal(ms: number): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, ms));
  return { signal: controller.signal, dispose: () => clearTimeout(timer) };
}

/** Wrap a fetch so every call also aborts with `signal` (budget). */
export function fetchWithSignal(fetchImpl: typeof fetch, signal: AbortSignal | undefined): typeof fetch {
  if (!signal) return fetchImpl;
  return ((input: RequestInfo | URL, init?: RequestInit) => {
    const own = init?.signal;
    if (!own) return fetchImpl(input, { ...init, signal });
    const c = new AbortController();
    const abort = () => c.abort();
    if (own.aborted || signal.aborted) c.abort();
    own.addEventListener("abort", abort, { once: true });
    signal.addEventListener("abort", abort, { once: true });
    return fetchImpl(input, { ...init, signal: c.signal });
  }) as typeof fetch;
}
