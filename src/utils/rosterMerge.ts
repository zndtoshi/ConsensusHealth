/**
 * Roster normalization for a question's graph (moved verbatim from App.jsx's
 * loadAccounts so it can be compared and tested).
 *
 * `/api/community` is authoritative: on success the graph is exactly its rows,
 * normalized. The legacy client-side BIP110 seed re-enrichment (seed rows
 * overwriting name / followers / avatar / id of rows matched by handle OR id)
 * is available only behind `seedEnrichment` for comparison: it re-applied seed
 * fields the server had deliberately dropped (moderation-restored identities,
 * reassigned handles) and replaced fresher database profile values with older
 * seed ones. There is no seed fallback: a failed or denied roster read fails
 * closed in the caller.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { coerceXUserIdKey, coerceXUserIdToDigitString } from "./xUserId";

const STANCE = { AGAINST: "against", NEUTRAL: "neutral", APPROVE: "approve" } as const;

function toInt(v: any) {
  const n = Number(String(v ?? "").replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : 0;
}
function normalizeAccountCreatedAt(value: any) {
  if (!value) return null;
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return null;
  return d.toISOString();
}
export function normalizeHandle(handle: any) {
  return String(handle ?? "").trim().toLowerCase().replace(/^@+/, "");
}
function toFiniteNumber(v: any) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function normalizeTwitterAvatarUrl(url: any) {
  const u = String(url ?? "").trim();
  if (!u) return "";
  return u.includes("_normal") ? u.replace("_normal", "") : u;
}
function firstNonEmptyAvatarField(obj: any) {
  if (!obj || typeof obj !== "object") return "";
  const candidates = [obj.profile_image_url, obj.profileImageUrl, obj.avatar_url, obj.avatarUrl, obj.image, obj.photo_url];
  for (const c of candidates) {
    const s = String(c ?? "").trim();
    if (s) return normalizeTwitterAvatarUrl(s);
  }
  return "";
}
function collectAvatarFieldValues(obj: any) {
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
function normalizedStance(value: any) {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === STANCE.AGAINST) return STANCE.AGAINST;
  if (v === STANCE.NEUTRAL) return STANCE.NEUTRAL;
  if (v === "support" || v === STANCE.APPROVE) return STANCE.APPROVE;
  return STANCE.NEUTRAL;
}

export type MergeRosterOptions = {
  community: any[];
  seeded?: any[];
  /** Legacy BIP110 seed re-enrichment of server rows (comparison only). */
  seedEnrichment?: boolean;
  devLog?: (tag: string, details: unknown) => void;
};

export function mergeRoster(opts: MergeRosterOptions): any[] {
  const community = Array.isArray(opts.community) ? opts.community : [];
  const seeded = Array.isArray(opts.seeded) ? opts.seeded : [];
  const isDevRuntime = Boolean(opts.devLog);
  const devLog = opts.devLog || (() => {});
  const merged: any[] = [];
  const byHandle = new Map<string, any>();
  const byXid = new Map<string, any>();
  const richestByHandle = new Map<string, any>();

  const upsert = (raw: any, source: "community" | "seeded") => {
    const handleNorm = normalizeHandle(raw?.handle ?? raw?.username ?? raw?.screen_name);
    const xId =
      coerceXUserIdToDigitString(raw?.x_user_id ?? raw?.xUserId ?? raw?.id) ??
      coerceXUserIdKey(raw?.x_user_id ?? raw?.xUserId) ??
      "";
    if (!handleNorm && !xId) return;

    const matchedBy = xId && byXid.get(xId) ? "x_user_id" : (handleNorm && byHandle.get(handleNorm) ? "handle" : "new");
    let rec = (xId && byXid.get(xId)) || (handleNorm && byHandle.get(handleNorm)) || null;
    if (!rec) {
      rec = { ...raw };
      merged.push(rec);
    }

    if (handleNorm) rec.handle = handleNorm;
    if (xId) rec.x_user_id = xId;

    const incomingName = String(raw?.name ?? "").trim();
    if (incomingName) {
      if (!rec.name || source === "seeded") rec.name = incomingName;
    }
    const incomingBio = String(raw?.bio ?? "").trim();
    if (incomingBio) {
      const currentBio = String(rec?.bio ?? "").trim();
      if (!currentBio || source === "community") rec.bio = incomingBio;
    }
    const incomingAccountCreatedAt = normalizeAccountCreatedAt(
      raw?.accountCreatedAt ?? raw?.account_created_at
    );
    if (incomingAccountCreatedAt) {
      const currentAccountCreatedAt = normalizeAccountCreatedAt(
        rec?.accountCreatedAt ?? rec?.account_created_at
      );
      if (!currentAccountCreatedAt || source === "community") {
        rec.accountCreatedAt = incomingAccountCreatedAt;
      }
    }

    // Prefer any non-empty avatar value across known profile fields.
    const avatarCandidate = firstNonEmptyAvatarField(raw);
    if (avatarCandidate) {
      rec.avatar_url = avatarCandidate;
    } else if (!rec.avatar_url) {
      const existingCandidate = firstNonEmptyAvatarField(rec);
      if (existingCandidate) rec.avatar_url = existingCandidate;
    }

    const incomingPath = String(raw?.avatar_path ?? "").trim();
    if (incomingPath) {
      const currentPath = String(rec?.avatar_path ?? "").trim();
      if (!currentPath || source === "community") rec.avatar_path = incomingPath;
    }

    const followers = toFiniteNumber(raw?.followers_count);
    const currentFollowers = toFiniteNumber(rec?.followers_count);
    if (followers != null) {
      const safeFollowers = Math.max(0, followers);
      if (source === "seeded") {
        rec.followers_count = safeFollowers;
      } else if (safeFollowers > 0 || currentFollowers == null || currentFollowers <= 0) {
        // Avoid letting minimal stance rows (0/null followers) clobber richer profile records.
        rec.followers_count = safeFollowers;
      }
    }
    if (source === "community") rec.stance = normalizedStance(raw?.stance ?? rec?.stance);
    else if (rec.stance) rec.stance = normalizedStance(rec.stance);
    if (source === "community") {
      const hasUserStanceChange = Boolean(raw?.hasUserStanceChange ?? raw?.has_user_stance_change);
      if (hasUserStanceChange) rec.hasUserStanceChange = true;
      else if (typeof rec.hasUserStanceChange !== "boolean") rec.hasUserStanceChange = false;
    }

    if (handleNorm) {
      const prevRich = richestByHandle.get(handleNorm);
      const recFollowers = toFiniteNumber(rec?.followers_count) ?? 0;
      const prevFollowers = toFiniteNumber(prevRich?.followers_count) ?? 0;
      if (!prevRich || recFollowers > prevFollowers) {
        richestByHandle.set(handleNorm, {
          followers_count: recFollowers,
          avatar_url: firstNonEmptyAvatarField(rec) || rec.avatar_url || null,
          name: String(rec?.name ?? "").trim() || null,
        });
      }
    }

    if (isDevRuntime && source === "community") {
      const avatarFields = collectAvatarFieldValues(raw);
      const resolvedAvatar = firstNonEmptyAvatarField(raw) || firstNonEmptyAvatarField(rec) || "";
      devLog("[auth-merge]", {
        x_user_id: xId || null,
        handle: handleNorm || null,
        matchedBy,
        stance: rec.stance || null,
        avatarFieldsReceived: avatarFields,
        avatarPersistedForMerge: rec.avatar_url || null,
        resolvedAvatar,
      });
    }

    if (xId) byXid.set(xId, rec);
    if (handleNorm) byHandle.set(handleNorm, rec);
  };

  const finalizeMerged = () => {
    for (const rec of merged) {
      if (!rec.handle) continue;
      const handleNorm = normalizeHandle(rec.handle);
      const rich = richestByHandle.get(handleNorm);
      const currentFollowers = toFiniteNumber(rec.followers_count);
      if ((currentFollowers == null || currentFollowers <= 0) && rich?.followers_count > 0) {
        rec.followers_count = rich.followers_count;
        if (!rec.avatar_url && rich.avatar_url) rec.avatar_url = rich.avatar_url;
        if (!rec.name && rich.name) rec.name = rich.name;
        if (isDevRuntime && rec.stance) {
          devLog("[auth-merge][repair-backfill]", {
            handle: handleNorm,
            restoredFollowers: rich.followers_count,
            restoredAvatar: Boolean(rich.avatar_url),
            restoredName: Boolean(rich.name),
            reason: "Community stance row had missing/zero profile fields",
          });
        }
      }
      // Keep "unknown" distinct from a reported 0 for display (sizing and the
      // follower filters keep using the numeric value below, unchanged).
      rec.followers_known =
        rec.followers_count != null &&
        rec.followers_count !== "" &&
        Number.isFinite(Number(rec.followers_count));
      if (rec.followers_count == null || !Number.isFinite(Number(rec.followers_count))) {
        rec.followers_count = 0;
      } else {
        rec.followers_count = Math.max(0, toInt(rec.followers_count));
      }
      rec.avatar_url = firstNonEmptyAvatarField(rec) || rec.avatar_url || null;
      rec.bio = String(rec.bio ?? "").trim() || null;
      rec.accountCreatedAt = normalizeAccountCreatedAt(
        rec.accountCreatedAt ?? rec.account_created_at
      );
      rec.hasUserStanceChange = Boolean(rec.hasUserStanceChange);
      if (isDevRuntime && rec.stance && !rec.avatar_path && !rec.avatar_url) {
        devLog("[auth-merge][missing-avatar-after-merge]", {
          handle: normalizeHandle(rec.handle),
          x_user_id: String(rec.x_user_id ?? ""),
          stance: rec.stance,
          reason: "No avatar field available after merge",
        });
      }
    }
  };

  // /api/community already merges seed+DB, applies privacy suppressions, admin
  // removals and moderation restorations: it is the authority for membership,
  // identity, stance and profile fields.
  for (const c of community) upsert(c, "community");
  if (opts.seedEnrichment) {
    // Legacy BIP110 re-enrichment (kept only to compare against): seed rows
    // overwrite profile fields of rows matched by handle OR id.
    for (const a of seeded) {
      const handleNorm = normalizeHandle(a?.handle ?? a?.username ?? a?.screen_name);
      const xId =
        coerceXUserIdToDigitString(a?.x_user_id ?? a?.xUserId ?? a?.id) ??
        coerceXUserIdKey(a?.x_user_id ?? a?.xUserId) ??
        "";
      if ((handleNorm && byHandle.has(handleNorm)) || (xId && byXid.has(xId))) {
        upsert(a, "seeded");
      }
    }
  }
  finalizeMerged();
  return merged;
}
