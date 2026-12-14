/**
 * Small graph thumbnails (64 / 128 px WebP) of avatar files the public
 * `/avatars/` route already serves.
 *
 * Boundaries:
 * - Input is a fixed size and one bare filename. The source is looked up in the
 *   same roots, in the same order, as the static `/avatars/` route. Symlinks are
 *   refused (lstat + O_NOFOLLOW) and the file's directory must be the real root,
 *   so nothing else on disk and no URL can be read.
 * - Generated files live in a private cache directory (never a static root),
 *   one directory per source file, named by the source's exact identity
 *   (device, inode, size, mtime). A seed file that changes on upgrade or a
 *   replaced runtime file has a new identity, so an older variant is never
 *   answered for it; a cache hit needs only an lstat (no source read).
 * - Every request re-checks the source, so a deleted portrait's thumbnail stops
 *   being served even if cleanup failed. A generated file is only published if
 *   the source still has the identity that was read.
 * - All source reads and resizes run under one global bound (small concurrency,
 *   bounded wait queue). Waiting requests hold no buffers; when the queue is full
 *   the request fails fast and the client keeps using the original file.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Request, Response } from "express";

export const AVATAR_THUMB_SIZES = [64, 128] as const;
export type AvatarThumbSize = (typeof AVATAR_THUMB_SIZES)[number];

/** Same character set as seed and runtime avatar filenames; raster formats only. */
const SOURCE_FILENAME_RE = /^[A-Za-z0-9_-]{1,120}\.(?:jpe?g|png|webp|gif)$/i;
/** Runtime refreshes are written as `<x_user_id>-<rev>.<ext>`: the name is the version. */
const CONTENT_VERSIONED_RE = /^\d+-[0-9a-f]{6,64}\.[a-z]+$/i;
const VERSION_PARAM_RE = /^[A-Za-z0-9._-]{1,40}$/;

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 4096 * 4096;
const WEBP_QUALITY = 82;
/** Error code a resizer throws when it cannot run at all (vs. a bad input file). */
export const RESIZER_UNAVAILABLE = "THUMB_RESIZER_UNAVAILABLE";

export function parseThumbSize(raw: unknown): AvatarThumbSize | null {
  const n = Number(raw);
  return (AVATAR_THUMB_SIZES as readonly number[]).includes(n) && String(raw) === String(n)
    ? (n as AvatarThumbSize)
    : null;
}

export function isValidThumbSourceName(name: unknown): name is string {
  return typeof name === "string" && SOURCE_FILENAME_RE.test(name);
}

/** Immutable only when the URL itself names a version (content-hashed file or `?v=`). */
export function thumbCacheControl(filename: string, versionParam: unknown): string {
  const v = typeof versionParam === "string" ? versionParam : "";
  if (CONTENT_VERSIONED_RE.test(filename) || VERSION_PARAM_RE.test(v)) {
    return "public, max-age=31536000, immutable";
  }
  return "no-cache";
}

/** Default private cache dir: per avatar root, outside every static root. */
export function defaultThumbCacheDir(avatarsDir: string): string {
  const tag = crypto.createHash("sha256").update(path.resolve(avatarsDir)).digest("hex").slice(0, 12);
  return path.join(os.tmpdir(), `consensushealth-avatar-thumbs-${tag}`);
}

export type ThumbResizer = (input: Buffer, size: AvatarThumbSize) => Promise<Buffer>;

/** sharp is loaded lazily; if it cannot load, thumbnails are simply unavailable. */
export function createSharpResizer(): ThumbResizer {
  let mod: Promise<typeof import("sharp")> | null = null;
  return async (input, size) => {
    mod ??= import("sharp");
    let sharp: (typeof import("sharp"))["default"];
    try {
      sharp = (await mod).default;
    } catch {
      mod = null;
      throw Object.assign(new Error("image resizer unavailable"), { code: RESIZER_UNAVAILABLE });
    }
    return sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error", pages: 1 })
      .rotate()
      .resize(size, size, { fit: "cover", withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer();
  };
}

export type AvatarThumbnailOptions = {
  /** Lookup roots in static-route order (first existing file wins). */
  sourceRoots: string[];
  cacheDir: string;
  resize?: ThumbResizer;
  maxConcurrent?: number;
  maxQueued?: number;
  logger?: Pick<Console, "warn">;
};

export type ThumbResult =
  | { kind: "file"; path: string }
  | { kind: "not_found" }
  | { kind: "busy" }
  | { kind: "unavailable" };

type SourceStat = { path: string; identity: string };

function identityOf(st: fs.Stats): string {
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
}

export function createAvatarThumbnails(opts: AvatarThumbnailOptions) {
  const roots = [...new Set(opts.sourceRoots.map((r) => path.resolve(r)))];
  const cacheDir = path.resolve(opts.cacheDir);
  const resize = opts.resize ?? createSharpResizer();
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 2);
  const maxQueued = Math.max(0, opts.maxQueued ?? 64);
  const logger = opts.logger ?? console;

  /** Real path of each root (roots may be mounts/symlinks themselves); null = absent. */
  const realRoots = new Map<string, string | null>();
  const inFlight = new Map<string, Promise<ThumbResult>>();
  let running = 0;
  const waiting: Array<() => void> = [];
  let resizerBroken = false;

  async function realRoot(root: string): Promise<string | null> {
    if (realRoots.has(root)) return realRoots.get(root) ?? null;
    const real = await fs.promises.realpath(root).catch(() => null);
    // Only remember a root once it exists (it may be created after boot).
    if (real) realRoots.set(root, real);
    return real;
  }

  /** First root holding a regular, non-symlink file of that name (static-route order). */
  async function findSource(filename: string): Promise<SourceStat | null> {
    for (const root of roots) {
      const full = path.join(root, filename);
      if (path.dirname(full) !== root) return null;
      let st: fs.Stats;
      try {
        st = await fs.promises.lstat(full);
      } catch {
        continue; // not in this root: fall through like the static route
      }
      if (!st.isFile()) return null; // symlink, directory, device…: never followed
      if (st.size <= 0 || st.size > MAX_INPUT_BYTES) return null;
      const real = await realRoot(root);
      if (!real) return null;
      return { path: path.join(real, filename), identity: identityOf(st) };
    }
    return null;
  }

  function thumbDir(filename: string, size: AvatarThumbSize): string {
    return path.join(cacheDir, String(size), filename);
  }

  function thumbPath(filename: string, size: AvatarThumbSize, identity: string): string {
    const tag = crypto.createHash("sha256").update(identity).digest("hex").slice(0, 20);
    return path.join(thumbDir(filename, size), `${tag}.webp`);
  }

  async function acquire(): Promise<boolean> {
    if (running < maxConcurrent) {
      running++;
      return true;
    }
    if (waiting.length >= maxQueued) return false;
    await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    return true;
  }

  function release(): void {
    running--;
    waiting.shift()?.();
  }

  /** Read the exact file that was stat'ed: no symlink follow, same identity. */
  async function readSource(source: SourceStat): Promise<Buffer | null> {
    let fh: fs.promises.FileHandle | null = null;
    try {
      fh = await fs.promises.open(source.path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
      const st = await fh.stat();
      if (!st.isFile() || identityOf(st) !== source.identity) return null;
      return await fh.readFile();
    } catch {
      return null;
    } finally {
      await fh?.close().catch(() => {});
    }
  }

  async function pruneOthers(dir: string, keep: string): Promise<void> {
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    await Promise.all(
      names
        .map((n) => path.join(dir, n))
        .filter((p) => p !== keep)
        .map((p) => fs.promises.rm(p, { force: true }).catch(() => {}))
    );
  }

  async function generate(filename: string, size: AvatarThumbSize, source: SourceStat, out: string): Promise<ThumbResult> {
    if (!(await acquire())) return { kind: "busy" };
    try {
      if (fs.existsSync(out)) return { kind: "file", path: out };
      const input = await readSource(source);
      if (!input) return { kind: "not_found" };
      let webp: Buffer;
      try {
        webp = await resize(input, size);
      } catch (err) {
        if ((err as { code?: string })?.code === RESIZER_UNAVAILABLE) {
          if (!resizerBroken) logger.warn("[avatar-thumbs] resizer unavailable; serving originals only");
          resizerBroken = true;
          return { kind: "unavailable" };
        }
        return { kind: "not_found" };
      }
      // Publish only if the source is still exactly the file that was read.
      const now = await findSource(filename);
      if (!now || now.identity !== source.identity) return { kind: "not_found" };
      const dir = path.dirname(out);
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = path.join(dir, `.tmp-${crypto.randomBytes(6).toString("hex")}`);
      await fs.promises.writeFile(tmp, webp);
      await fs.promises.rename(tmp, out);
      // Older variants of this one source (a small per-file directory).
      await pruneOthers(dir, out);
      return { kind: "file", path: out };
    } finally {
      release();
    }
  }

  async function get(filename: string, size: AvatarThumbSize): Promise<ThumbResult> {
    if (resizerBroken) return { kind: "unavailable" };
    if (!isValidThumbSourceName(filename)) return { kind: "not_found" };
    const source = await findSource(filename);
    if (!source) return { kind: "not_found" };
    const out = thumbPath(filename, size, source.identity);
    if (fs.existsSync(out)) return { kind: "file", path: out };

    const pending = inFlight.get(out);
    if (pending) return pending;
    const job = generate(filename, size, source, out).finally(() => inFlight.delete(out));
    inFlight.set(out, job);
    return job;
  }

  /** Best-effort removal of every cached variant of a source file. */
  async function removeFor(filename: string): Promise<void> {
    if (!isValidThumbSourceName(filename)) return;
    await Promise.all(
      AVATAR_THUMB_SIZES.map((size) =>
        fs.promises.rm(thumbDir(filename, size), { recursive: true, force: true }).catch(() => {})
      )
    );
  }

  async function handle(req: Request, res: Response): Promise<void> {
    const size = parseThumbSize(req.params.size);
    const filename = String(req.params.file ?? "");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!size || !isValidThumbSourceName(filename)) {
      res.status(404).end();
      return;
    }
    const result = await get(filename, size);
    if (result.kind === "busy") {
      res.setHeader("Retry-After", "2");
      res.setHeader("Cache-Control", "no-store");
      res.status(503).end();
      return;
    }
    if (result.kind !== "file") {
      res.setHeader("Cache-Control", "no-store");
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", "image/webp");
    res.setHeader("Cache-Control", thumbCacheControl(filename, req.query.v));
    res.sendFile(result.path, { cacheControl: false, lastModified: false, dotfiles: "allow" }, (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }

  return { get, removeFor, handle, cacheDir };
}

export type AvatarThumbnails = ReturnType<typeof createAvatarThumbnails>;

/** `/avatars/<file>` (or a bare filename) → `<file>` when it is a thumbnail source name. */
export function thumbSourceNameFromPublicPath(publicPath: string | null | undefined): string | null {
  const raw = String(publicPath ?? "").trim().replace(/\\/g, "/");
  const name = raw.startsWith("/avatars/") ? raw.slice("/avatars/".length) : raw;
  return isValidThumbSourceName(name) ? name : null;
}
