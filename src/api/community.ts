export type CommunityUser = {
  handle: string;
  name?: string | null;
  avatar_url?: string | null;
  followers_count?: number | null;
  stance?: string | null;
  x_user_id?: string | null;
  bio?: string | null;
  accountCreatedAt?: string | null;
  account_created_at?: string | null;
  hasUserStanceChange?: boolean;
};

export type FetchCommunityUsersOptions = {
  proposal?: string;
  signal?: AbortSignal;
  /** "omit" = strictly public request (no cookies), e.g. the early startup roster. */
  credentials?: RequestCredentials;
  /** Validate a copy held in memory: the server answers 304 only if it is still current. */
  ifNoneMatch?: string;
};

export async function fetchCommunityUsers(opts?: FetchCommunityUsersOptions): Promise<CommunityUser[]> {
  const { users } = await fetchCommunityUsersResult(opts);
  return users;
}

export async function fetchCommunityUsersResult(opts?: FetchCommunityUsersOptions): Promise<{
  ok: boolean;
  users: CommunityUser[];
  requestId?: string | null;
  /** The server's validator for this exact representation (absent if not exposed). */
  etag?: string | null;
  /** 304: the copy validated with `ifNoneMatch` is the current representation. */
  notModified?: boolean;
}> {
  try {
    const base = ((import.meta as any).env?.VITE_API_BASE || "").replace(/\/$/, "");
    const params = new URLSearchParams();
    if (opts?.proposal) params.set("proposal", opts.proposal);
    const qs = params.toString();
    const headers: Record<string, string> = {};
    if (opts?.ifNoneMatch) headers["If-None-Match"] = opts.ifNoneMatch;
    const res = await fetch(`${base}/api/community${qs ? `?${qs}` : ""}`, {
      credentials: opts?.credentials ?? "include",
      signal: opts?.signal,
      headers,
      // Never satisfy a roster from, or store it in, the browser's HTTP cache.
      cache: "no-store",
    });
    const requestId = res.headers.get("x-request-id") || res.headers.get("X-Request-Id") || null;
    const etag = res.headers.get("etag");
    if (res.status === 304 && opts?.ifNoneMatch && etag === opts.ifNoneMatch) {
      return { ok: true, users: [], requestId, etag, notModified: true };
    }
    if (!res.ok) return { ok: false, users: [], requestId };
    const data = await res.json();
    const users = Array.isArray(data) ? data : Array.isArray(data?.accounts) ? data.accounts : [];
    return { ok: true, users, requestId, etag };
  } catch (err) {
    if ((err as { name?: string })?.name === "AbortError") return { ok: false, users: [] };
    console.warn("[ConsensusHealth] failed to load community users:", err);
    return { ok: false, users: [] };
  }
}
