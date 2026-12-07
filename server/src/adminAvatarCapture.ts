/**
 * Hardened avatar capture for admin-added accounts (CH-ADMIN-VERIFIED-X-ADD).
 *
 * Download (no database, no lock): https only, allowed twimg hosts only, no
 * credentials/port, redirects rejected, one deadline over headers AND body,
 * Content-Length and streamed size capped, header type AND magic bytes must
 * agree (jpeg/png/webp/gif; never SVG/HTML). No cookies or provider key sent.
 *
 * Store (called inside the commit transaction under the identity lock): the
 * existing content-hashed, owner-prefixed naming and atomic temp+rename write.
 * Files are NEVER deleted on rollback: an unreferenced content-addressed file is
 * harmless, while deleting it could race another request committing the same
 * bytes under the same name.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isAllowedTwitterAvatarHost, highestResTwitterAvatarUrl } from "./avatarRecovery.js";
import { avatarPublicPath, avatarRevisionFromBytes, MAX_AVATAR_BYTES } from "./avatarStorage.js";
import { isConsensusHealthE2E } from "./e2eMockIdentity.js";
import { BodyTooLargeError, DeadlineExceededError, fetchBodyWithDeadline } from "./fetchWithDeadline.js";

export const ADMIN_AVATAR_TIMEOUT_MS = 5_000;

export type AvatarFailureReason =
  | "no_profile_image"
  | "fetch_failed"
  | "timeout"
  | "redirect_rejected"
  | "unsupported_type"
  | "too_large"
  | "write_failed";

export type DownloadedAvatar = { ok: true; bytes: Uint8Array; ext: "jpg" | "png" | "webp" | "gif"; sourceUrl: string };
export type AvatarDownloadResult = DownloadedAvatar | { ok: false; reason: AvatarFailureReason };

const HEADER_EXT: Record<string, DownloadedAvatar["ext"]> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/pjpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** Image type from leading magic bytes (null when not an allowed raster type). */
export function sniffImageExt(bytes: Uint8Array): DownloadedAvatar["ext"] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (bytes.length >= 6) {
    const sig = Buffer.from(bytes.subarray(0, 6)).toString("latin1");
    if (sig === "GIF87a" || sig === "GIF89a") return "gif";
  }
  if (
    bytes.length >= 12 &&
    Buffer.from(bytes.subarray(0, 4)).toString("latin1") === "RIFF" &&
    Buffer.from(bytes.subarray(8, 12)).toString("latin1") === "WEBP"
  ) {
    return "webp";
  }
  return null;
}

/** Validate the source URL: https, allowed twimg host, no credentials/port. */
export function checkAvatarSourceUrl(raw: unknown): string | null {
  let u: URL;
  try {
    u = new URL(String(raw ?? "").trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  if (u.username || u.password || u.port) return null;
  if (!isAllowedTwitterAvatarHost(u.hostname)) return null;
  return highestResTwitterAvatarUrl(u.toString());
}

/** Smallest valid PNG (1×1), used only by strict-test fixtures. */
const E2E_FIXTURE_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
    "0000000d49444154789c63f8dfc0f01f000680027f104c1be10000000049454e44ae426082",
  "hex"
);

export async function downloadAvatarImage(
  rawUrl: unknown,
  opts: { fetchImpl?: typeof fetch; signal?: AbortSignal; timeoutMs?: number; maxBytes?: number } = {}
): Promise<AvatarDownloadResult> {
  if (rawUrl == null || String(rawUrl).trim() === "") return { ok: false, reason: "no_profile_image" };
  const url = checkAvatarSourceUrl(rawUrl);
  if (!url) return { ok: false, reason: "fetch_failed" };
  if (!opts.fetchImpl && isConsensusHealthE2E(process.env)) {
    if (/_imgfail/.test(url)) return { ok: false, reason: "fetch_failed" };
    return { ok: true, bytes: new Uint8Array(E2E_FIXTURE_PNG), ext: "png", sourceUrl: url };
  }
  const maxBytes = opts.maxBytes ?? MAX_AVATAR_BYTES;
  let res;
  try {
    res = await fetchBodyWithDeadline(
      opts.fetchImpl ?? fetch,
      url,
      {
        method: "GET",
        credentials: "omit",
        headers: { "user-agent": "ConsensusHealthAvatarFetcher/1.0", accept: "image/*" },
      },
      { timeoutMs: opts.timeoutMs ?? ADMIN_AVATAR_TIMEOUT_MS, maxBytes, signal: opts.signal }
    );
  } catch (err) {
    if (err instanceof DeadlineExceededError) return { ok: false, reason: "timeout" };
    if (err instanceof BodyTooLargeError) return { ok: false, reason: "too_large" };
    return { ok: false, reason: "fetch_failed" };
  }
  if (res.status >= 300 && res.status < 400) return { ok: false, reason: "redirect_rejected" };
  if (!res.ok) return { ok: false, reason: "fetch_failed" };
  const headerType = String(res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const headerExt = HEADER_EXT[headerType];
  const sniffed = sniffImageExt(res.bytes);
  if (!headerExt || !sniffed || headerExt !== sniffed) return { ok: false, reason: "unsupported_type" };
  if (res.bytes.length === 0) return { ok: false, reason: "fetch_failed" };
  return { ok: true, bytes: res.bytes, ext: sniffed, sourceUrl: url };
}

/**
 * Write the bytes as `<digit id>-<content hash>.<ext>` (atomic temp+rename) and
 * return the public path. Refuses non-numeric ids (never derives a filename from
 * untrusted text). Never deletes anything.
 */
export async function storeAvatarFile(
  avatarsDir: string,
  xUserId: string,
  image: DownloadedAvatar
): Promise<string> {
  const id = String(xUserId ?? "").trim();
  if (!/^\d{1,30}$/.test(id)) throw new Error("avatar store requires a numeric x_user_id");
  const rev = avatarRevisionFromBytes(image.bytes);
  const filename = `${id}-${rev}.${image.ext}`;
  await fs.promises.mkdir(avatarsDir, { recursive: true });
  const finalPath = path.join(avatarsDir, path.basename(filename));
  const tmpPath = path.join(avatarsDir, `.tmp-${filename}-${crypto.randomBytes(6).toString("hex")}`);
  await fs.promises.writeFile(tmpPath, image.bytes);
  try {
    await fs.promises.rename(tmpPath, finalPath);
  } catch (err) {
    await fs.promises.rm(tmpPath, { force: true }).catch(() => {});
    throw err;
  }
  return avatarPublicPath(id, image.ext, rev);
}
