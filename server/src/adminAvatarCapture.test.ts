import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkAvatarSourceUrl, downloadAvatarImage, sniffImageExt, storeAvatarFile } from "./adminAvatarCapture.js";

const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
    "0000000d49444154789c63f8dfc0f01f000680027f104c1be10000000049454e44ae426082",
  "hex"
);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const URL_OK = "https://pbs.twimg.com/profile_images/1/a_normal.png";

function serve(body: Uint8Array | string, headers: Record<string, string>, status = 200) {
  const calls: RequestInit[] = [];
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
    calls.push(init ?? {});
    return new Response(body, { status, headers });
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

test("source URL allowlist: https twimg only, no credentials or port", () => {
  assert.equal(checkAvatarSourceUrl(URL_OK), "https://pbs.twimg.com/profile_images/1/a.png");
  for (const bad of [
    "http://pbs.twimg.com/a.png",
    "https://evil.test/a.png",
    "https://pbs.twimg.com.evil.test/a.png",
    "https://u:p@pbs.twimg.com/a.png",
    "https://pbs.twimg.com:8443/a.png",
    "javascript:alert(1)",
  ]) {
    assert.equal(checkAvatarSourceUrl(bad), null, bad);
  }
});

test("magic bytes identify raster types only", () => {
  assert.equal(sniffImageExt(PNG), "png");
  assert.equal(sniffImageExt(JPG), "jpg");
  assert.equal(sniffImageExt(Buffer.from("GIF89a....")), "gif");
  assert.equal(sniffImageExt(Buffer.from("RIFF0000WEBPVP8 ")), "webp");
  assert.equal(sniffImageExt(Buffer.from("<svg xmlns=")), null);
  assert.equal(sniffImageExt(Buffer.from("<html>")), null);
});

test("download accepts a real image and refuses mismatches, redirects, size and bad hosts", async () => {
  const ok = serve(PNG, { "content-type": "image/png" });
  const r = await downloadAvatarImage(URL_OK, { fetchImpl: ok.fetchImpl });
  assert.ok(r.ok && r.ext === "png");
  assert.equal(ok.calls[0]!.redirect, "manual");
  assert.equal(ok.calls[0]!.credentials, "omit");

  const cases: Array<[ReturnType<typeof serve>, string]> = [
    [serve("<svg/>", { "content-type": "image/png" }), "unsupported_type"],
    [serve("<html></html>", { "content-type": "text/html" }), "unsupported_type"],
    [serve(PNG, { "content-type": "image/jpeg" }), "unsupported_type"],
    [serve(PNG, { "content-type": "image/svg+xml" }), "unsupported_type"],
    [serve("", { location: "https://evil.test/a.png" }, 302), "redirect_rejected"],
    [serve(PNG, { "content-type": "image/png" }, 404), "fetch_failed"],
    [serve(PNG, { "content-type": "image/png", "content-length": "99999999" }), "too_large"],
  ];
  for (const [srv, reason] of cases) {
    const res = await downloadAvatarImage(URL_OK, { fetchImpl: srv.fetchImpl });
    assert.deepEqual(res, { ok: false, reason });
  }
  const big = serve(new Uint8Array(2048), { "content-type": "image/png" });
  assert.deepEqual(await downloadAvatarImage(URL_OK, { fetchImpl: big.fetchImpl, maxBytes: 1024 }), {
    ok: false,
    reason: "too_large",
  });
  assert.deepEqual(await downloadAvatarImage("https://evil.test/a.png", { fetchImpl: ok.fetchImpl }), {
    ok: false,
    reason: "fetch_failed",
  });
  assert.deepEqual(await downloadAvatarImage(null, { fetchImpl: ok.fetchImpl }), { ok: false, reason: "no_profile_image" });
});

test("a hanging image body times out", async () => {
  const fetchImpl = (async (_u: unknown, init?: RequestInit) =>
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(PNG.subarray(0, 8));
          init?.signal?.addEventListener("abort", () => c.error(Object.assign(new Error("x"), { name: "AbortError" })));
        },
      }),
      { headers: { "content-type": "image/png" } }
    )) as unknown as typeof fetch;
  assert.deepEqual(await downloadAvatarImage(URL_OK, { fetchImpl, timeoutMs: 100 }), { ok: false, reason: "timeout" });
});

test("store writes <numeric id>-<hash>.<ext> atomically and refuses non-numeric ids", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "avcap-"));
  try {
    const image = { ok: true as const, bytes: new Uint8Array(PNG), ext: "png" as const, sourceUrl: URL_OK };
    const p1 = await storeAvatarFile(dir, "1879123456789012345", image);
    assert.match(p1, /^\/avatars\/1879123456789012345-[0-9a-f]{10}\.png$/);
    assert.ok(fs.existsSync(path.join(dir, path.basename(p1))));
    // Same bytes → same name (idempotent, nothing to clean up).
    assert.equal(await storeAvatarFile(dir, "1879123456789012345", image), p1);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith(".tmp")), []);
    for (const id of ["manual:x", "../etc", "", "12a"]) {
      await assert.rejects(storeAvatarFile(dir, id, image));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
