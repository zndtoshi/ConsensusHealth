/**
 * Graph portrait variants: the galaxy paints small portraits, so it asks for a
 * 64 or 128 px thumbnail of a locally hosted avatar and only uses the original
 * file when a portrait is drawn larger than that (close zoom, enlarged
 * selection). Detail views keep using the original URL directly.
 *
 * Only `/avatars/<file>` raster files have thumbnails; proxied remote images,
 * the `_missing.svg` placeholder and anything else map to the original.
 */

export type AvatarVariant = 64 | 128 | "original";

export const GRAPH_THUMB_SIZES = [64, 128] as const;

/** Device pixels a 64 / 128 px thumbnail may cover before the next size is used. */
const VARIANT_LIMITS: ReadonlyArray<readonly [number, AvatarVariant]> = [
  [64, 64],
  [128, 128],
];

/** Smallest variant that covers `devicePx` without upscaling. */
export function variantForDevicePx(devicePx: number): AvatarVariant {
  const px = Number.isFinite(devicePx) && devicePx > 0 ? devicePx : 0;
  for (const [limit, v] of VARIANT_LIMITS) {
    if (px <= limit) return v;
  }
  return "original";
}

const LOCAL_AVATAR_RE = /^(.*)\/avatars\/([A-Za-z0-9_-]{1,120}\.(?:jpe?g|png|webp|gif))$/i;

/**
 * `<base>/avatars/<file>?v=…` → `<base>/avatar-thumbs/<size>/<file>?v=…`, or null
 * when the URL has no thumbnail. The query (the cache version) is kept; the hash
 * is dropped. Works for absolute and root-relative URLs.
 */
export function avatarThumbUrl(originalUrl: string, size: 64 | 128): string | null {
  const raw = String(originalUrl ?? "").trim();
  if (!raw) return null;
  const hashAt = raw.indexOf("#");
  const noHash = hashAt >= 0 ? raw.slice(0, hashAt) : raw;
  const qAt = noHash.indexOf("?");
  const pathPart = qAt >= 0 ? noHash.slice(0, qAt) : noHash;
  const query = qAt >= 0 ? noHash.slice(qAt) : "";
  const m = LOCAL_AVATAR_RE.exec(pathPart);
  if (!m) return null;
  const prefix = m[1] ?? "";
  // Absolute URLs must be same-origin as the page: a foreign host's /avatars/
  // path is not ours to rewrite.
  if (/^[a-z][a-z0-9+.-]*:/i.test(prefix)) {
    const origin = typeof window !== "undefined" ? window.location?.origin || "" : "";
    let urlOrigin = "";
    try {
      urlOrigin = new URL(pathPart).origin;
    } catch {
      return null;
    }
    if (!origin || urlOrigin !== origin) return null;
  } else if (prefix.startsWith("//")) {
    return null;
  }
  return `${prefix}/avatar-thumbs/${size}/${m[2]}${query}`;
}

/**
 * Per-original memo of both thumbnail URLs (null = no thumbnail). draw() asks for
 * these per node per frame, so the parse/regex runs once per original URL. The
 * page origin is part of the key because absolute URLs are only rewritten when
 * same-origin. Bounded: cleared when full.
 */
const VARIANT_MEMO_MAX = 6000;
const variantMemo = new Map<string, readonly [string | null, string | null]>();
let variantMemoOrigin = "";

function thumbUrls(originalUrl: string): readonly [string | null, string | null] {
  const origin = typeof window !== "undefined" ? window.location?.origin || "" : "";
  if (origin !== variantMemoOrigin) {
    variantMemo.clear();
    variantMemoOrigin = origin;
  }
  let hit = variantMemo.get(originalUrl);
  if (!hit) {
    hit = [avatarThumbUrl(originalUrl, 64), avatarThumbUrl(originalUrl, 128)];
    if (variantMemo.size >= VARIANT_MEMO_MAX) variantMemo.clear();
    variantMemo.set(originalUrl, hit);
  }
  return hit;
}

/** True when `originalUrl` has graph thumbnails (memoized). */
export function hasAvatarThumbs(originalUrl: string): boolean {
  return thumbUrls(originalUrl)[0] !== null;
}

/** URL to request for `variant`: the thumbnail when one exists, else the original (memoized). */
export function avatarVariantUrl(originalUrl: string, variant: AvatarVariant): string {
  if (variant === "original") return originalUrl;
  const [t64, t128] = thumbUrls(originalUrl);
  return (variant === 64 ? t64 : t128) ?? originalUrl;
}

/** Test hook: memo size (bounded by VARIANT_MEMO_MAX). */
export function avatarVariantMemoSizeForTests(): number {
  return variantMemo.size;
}

/**
 * Order in which already-loaded variants may stand in while the wanted one
 * loads: larger first (downscaling stays sharp), then smaller.
 */
export function standInOrder(wanted: AvatarVariant): AvatarVariant[] {
  switch (wanted) {
    case 64:
      return [128, "original"];
    case 128:
      return ["original", 64];
    default:
      return [128, 64];
  }
}
