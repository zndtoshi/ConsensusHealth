import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  RESIZER_UNAVAILABLE,
  createAvatarThumbnails,
  createSharpResizer,
  isValidThumbSourceName,
  parseThumbSize,
  thumbCacheControl,
  thumbSourceNameFromPublicPath,
  type ThumbResizer,
} from "./avatarThumbnails.js";

function tmpDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ch-thumbs-test-"));
  const runtime = path.join(root, "runtime");
  const seed = path.join(root, "seed");
  const cache = path.join(root, "cache");
  fs.mkdirSync(runtime);
  fs.mkdirSync(seed);
  return { root, runtime, seed, cache, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** Fake resizer: output records the input bytes and size so tests can tell sources apart. */
function fakeResizer(calls: string[] = []): ThumbResizer {
  return async (input, size) => {
    calls.push(`${size}:${input.toString()}`);
    return Buffer.from(`thumb${size}:${input.toString()}`);
  };
}

test("thumb inputs: only fixed sizes and bare raster filenames", () => {
  assert.equal(parseThumbSize("64"), 64);
  assert.equal(parseThumbSize("128"), 128);
  for (const bad of ["32", "256", "064", "64.0", "", "abc", undefined]) assert.equal(parseThumbSize(bad), null);
  assert.equal(isValidThumbSourceName("adam3us.jpg"), true);
  assert.equal(isValidThumbSourceName("1861017169158410240-abcdef0123.png"), true);
  for (const bad of ["_missing.svg", "../x.jpg", "a/b.jpg", ".hidden.jpg", "x.jpg.webp.exe", "x", "x.html", ""]) {
    assert.equal(isValidThumbSourceName(bad), false, bad);
  }
  assert.equal(thumbSourceNameFromPublicPath("/avatars/abc.jpg"), "abc.jpg");
  assert.equal(thumbSourceNameFromPublicPath("/avatars/../abc.jpg"), null);
  assert.equal(thumbSourceNameFromPublicPath(null), null);
});

test("thumb cache headers: immutable only for versioned URLs", () => {
  assert.match(thumbCacheControl("1861017169158410240-abcdef0123.jpg", undefined), /immutable/);
  assert.match(thumbCacheControl("adam3us.jpg", "20260305d"), /immutable/);
  assert.equal(thumbCacheControl("adam3us.jpg", undefined), "no-cache");
  assert.equal(thumbCacheControl("adam3us.jpg", ""), "no-cache");
  assert.equal(thumbCacheControl("adam3us.jpg", ["a", "b"]), "no-cache");
  assert.equal(thumbCacheControl("adam3us.jpg", "<script>"), "no-cache");
});

test("thumbs: source lookup follows static precedence and never reads outside the roots", async () => {
  const d = tmpDirs();
  try {
    fs.writeFileSync(path.join(d.seed, "a.jpg"), "seed-a");
    fs.writeFileSync(path.join(d.runtime, "a.jpg"), "runtime-a");
    fs.writeFileSync(path.join(d.seed, "b.jpg"), "seed-b");
    fs.writeFileSync(path.join(d.root, "outside.jpg"), "secret");
    const t = createAvatarThumbnails({ sourceRoots: [d.runtime, d.seed], cacheDir: d.cache, resize: fakeResizer() });
    const a = await t.get("a.jpg", 64);
    assert.equal(a.kind, "file");
    assert.equal(fs.readFileSync((a as { path: string }).path, "utf8"), "thumb64:runtime-a");
    const b = await t.get("b.jpg", 128);
    assert.equal(fs.readFileSync((b as { path: string }).path, "utf8"), "thumb128:seed-b");
    assert.equal((await t.get("../outside.jpg", 64)).kind, "not_found");
    assert.equal((await t.get("missing.jpg", 64)).kind, "not_found");
    // Generated files live in the private cache dir, never beside the sources.
    assert.ok((a as { path: string }).path.startsWith(d.cache + path.sep));
    assert.deepEqual(fs.readdirSync(d.runtime), ["a.jpg"]);
  } finally {
    d.cleanup();
  }
});

test("thumbs: cache hit does not regenerate; changed source bytes get a fresh variant", async () => {
  const d = tmpDirs();
  try {
    const calls: string[] = [];
    const src = path.join(d.seed, "s.jpg");
    fs.writeFileSync(src, "v1");
    const t = createAvatarThumbnails({ sourceRoots: [d.seed], cacheDir: d.cache, resize: fakeResizer(calls) });
    const first = (await t.get("s.jpg", 64)) as { path: string };
    await t.get("s.jpg", 64);
    assert.deepEqual(calls, ["64:v1"]);
    // An upgrade replaces the seed file under the same name.
    fs.writeFileSync(src, "v2-longer");
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(src, later, later);
    const second = (await t.get("s.jpg", 64)) as { path: string };
    assert.notEqual(second.path, first.path);
    assert.equal(fs.readFileSync(second.path, "utf8"), "thumb64:v2-longer");
    assert.deepEqual(calls, ["64:v1", "64:v2-longer"]);
    // The stale variant is pruned (within that source's own directory).
    assert.equal(fs.existsSync(first.path), false);
  } finally {
    d.cleanup();
  }
});

test("thumbs: a deleted source stops being served even if its thumbnail remains; removeFor cleans up", async () => {
  const d = tmpDirs();
  try {
    const src = path.join(d.runtime, "1-abcdef0123.jpg");
    fs.writeFileSync(src, "x");
    const t = createAvatarThumbnails({ sourceRoots: [d.runtime], cacheDir: d.cache, resize: fakeResizer() });
    const r64 = (await t.get("1-abcdef0123.jpg", 64)) as { path: string };
    const r128 = (await t.get("1-abcdef0123.jpg", 128)) as { path: string };
    fs.rmSync(src);
    assert.equal((await t.get("1-abcdef0123.jpg", 64)).kind, "not_found");
    assert.equal(fs.existsSync(r64.path), true);
    await t.removeFor("1-abcdef0123.jpg");
    assert.equal(fs.existsSync(r64.path), false);
    assert.equal(fs.existsSync(r128.path), false);
    await t.removeFor("../etc"); // ignored
  } finally {
    d.cleanup();
  }
});

test("thumbs: generation is bounded; overflow fails fast and identical requests share one job", async () => {
  const d = tmpDirs();
  try {
    for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(d.seed, `f${i}.jpg`), `f${i}`);
    let active = 0;
    let peak = 0;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const calls: string[] = [];
    const resize: ThumbResizer = async (input, size) => {
      calls.push(input.toString());
      active++;
      peak = Math.max(peak, active);
      await gate;
      active--;
      return Buffer.from(`t${size}`);
    };
    const t = createAvatarThumbnails({ sourceRoots: [d.seed], cacheDir: d.cache, resize, maxConcurrent: 1, maxQueued: 2 });
    // Three requests for f0 (one shared job) plus five other files: 6 distinct jobs
    // against 1 running + 2 queued. Which files are admitted depends on filesystem
    // callback order, so only counts and the dedup invariant are asserted.
    const names = ["f0", "f0", "f0", "f1", "f2", "f3", "f4", "f5"];
    const jobs = names.map((n) => t.get(`${n}.jpg`, 64));
    await new Promise((r) => setTimeout(r, 50));
    release();
    const results = await Promise.all(jobs);
    const byName = new Map<string, string[]>();
    results.forEach((r, i) => byName.set(names[i]!, [...(byName.get(names[i]!) ?? []), r.kind]));
    assert.equal(peak, 1);
    // Shared job: every f0 request has the same outcome, and f0 was resized at most once.
    assert.equal(new Set(byName.get("f0")).size, 1);
    assert.ok(calls.filter((c) => c === "f0").length <= 1);
    const distinct = [...byName.values()].map((kinds) => kinds[0]);
    assert.equal(distinct.filter((k) => k === "file").length, 3);
    assert.equal(distinct.filter((k) => k === "busy").length, 3);
    // Each resize happened once per admitted file; rejected files were never read or resized.
    assert.equal(calls.length, 3);
    assert.equal(new Set(calls).size, 3);
  } finally {
    d.cleanup();
  }
});

test("thumbs: symlinked sources are never followed", async () => {
  const d = tmpDirs();
  try {
    fs.writeFileSync(path.join(d.root, "secret.jpg"), "secret");
    fs.symlinkSync(path.join(d.root, "secret.jpg"), path.join(d.seed, "link.jpg"));
    const calls: string[] = [];
    const t = createAvatarThumbnails({ sourceRoots: [d.seed], cacheDir: d.cache, resize: fakeResizer(calls) });
    assert.equal((await t.get("link.jpg", 64)).kind, "not_found");
    assert.deepEqual(calls, []);
  } finally {
    d.cleanup();
  }
});

test("thumbs: a source replaced or deleted during resizing is not published", async () => {
  const d = tmpDirs();
  try {
    const src = path.join(d.runtime, "r.jpg");
    fs.writeFileSync(src, "old");
    let hook: () => void = () => {};
    const resize: ThumbResizer = async (input, size) => {
      hook();
      return Buffer.from(`t${size}:${input.toString()}`);
    };
    const t = createAvatarThumbnails({ sourceRoots: [d.runtime], cacheDir: d.cache, resize });
    hook = () => {
      fs.rmSync(src);
      fs.writeFileSync(src, "new-bytes");
    };
    assert.equal((await t.get("r.jpg", 64)).kind, "not_found");
    hook = () => fs.rmSync(src);
    fs.writeFileSync(src, "again");
    assert.equal((await t.get("r.jpg", 64)).kind, "not_found");
    assert.deepEqual(fs.existsSync(path.join(d.cache, "64", "r.jpg")) ? fs.readdirSync(path.join(d.cache, "64", "r.jpg")) : [], []);
    hook = () => {};
    fs.writeFileSync(src, "stable");
    const ok = (await t.get("r.jpg", 64)) as { path: string };
    assert.equal(fs.readFileSync(ok.path, "utf8"), "t64:stable");
  } finally {
    d.cleanup();
  }
});

test("thumbs: unreadable image is a 404-style miss; an unavailable resizer disables thumbnails", async () => {
  const d = tmpDirs();
  try {
    fs.writeFileSync(path.join(d.seed, "bad.jpg"), "not an image");
    fs.writeFileSync(path.join(d.seed, "ok.jpg"), "fine");
    const bad = createAvatarThumbnails({ sourceRoots: [d.seed], cacheDir: d.cache, resize: createSharpResizer() });
    assert.equal((await bad.get("bad.jpg", 64)).kind, "not_found");
    const warnings: unknown[] = [];
    const broken = createAvatarThumbnails({
      sourceRoots: [d.seed],
      cacheDir: d.cache + "-2",
      resize: async () => {
        throw Object.assign(new Error("x"), { code: RESIZER_UNAVAILABLE });
      },
      logger: { warn: (...a: unknown[]) => warnings.push(a) },
    });
    assert.equal((await broken.get("ok.jpg", 64)).kind, "unavailable");
    assert.equal((await broken.get("ok.jpg", 128)).kind, "unavailable");
    assert.equal(warnings.length, 1);
  } finally {
    d.cleanup();
  }
});

test("thumbs: real resize produces a small WebP within the requested size and never upscales", async () => {
  const d = tmpDirs();
  try {
    const sharp = (await import("sharp")).default;
    const big = await sharp({ create: { width: 400, height: 300, channels: 3, background: "#3366cc" } }).jpeg().toBuffer();
    const small = await sharp({ create: { width: 40, height: 40, channels: 3, background: "#cc6633" } }).png().toBuffer();
    fs.writeFileSync(path.join(d.seed, "big.jpg"), big);
    fs.writeFileSync(path.join(d.seed, "small.png"), small);
    const t = createAvatarThumbnails({ sourceRoots: [d.seed], cacheDir: d.cache });
    const r = (await t.get("big.jpg", 64)) as { path: string };
    const meta = await sharp(r.path).metadata();
    assert.equal(meta.format, "webp");
    assert.equal(meta.width, 64);
    assert.equal(meta.height, 64);
    assert.ok(fs.statSync(r.path).size < big.length);
    const s = (await t.get("small.png", 128)) as { path: string };
    const smeta = await sharp(s.path).metadata();
    assert.equal(smeta.width, 40);
  } finally {
    d.cleanup();
  }
});
