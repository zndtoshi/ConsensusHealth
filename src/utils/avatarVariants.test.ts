import test from "node:test";
import assert from "node:assert/strict";
import {
  avatarThumbUrl,
  avatarVariantMemoSizeForTests,
  avatarVariantUrl,
  hasAvatarThumbs,
  standInOrder,
  variantForDevicePx,
} from "./avatarVariants.js";

test("variant: smallest size that covers the device pixels, original above 128", () => {
  assert.equal(variantForDevicePx(0), 64);
  assert.equal(variantForDevicePx(NaN), 64);
  assert.equal(variantForDevicePx(20), 64);
  assert.equal(variantForDevicePx(64), 64);
  assert.equal(variantForDevicePx(64.5), 128);
  assert.equal(variantForDevicePx(128), 128);
  assert.equal(variantForDevicePx(129), "original");
});

test("thumb url: local raster avatars map to the thumbnail route, keeping the version query", () => {
  assert.equal(avatarThumbUrl("/avatars/adam3us.jpg?v=20260305d", 64), "/avatar-thumbs/64/adam3us.jpg?v=20260305d");
  assert.equal(
    avatarThumbUrl("/app/avatars/1861017169158410240-abcdef0123.png", 128),
    "/app/avatar-thumbs/128/1861017169158410240-abcdef0123.png"
  );
  assert.equal(avatarThumbUrl("/avatars/x.webp?v=1#frag", 64), "/avatar-thumbs/64/x.webp?v=1");
});

test("thumb url: placeholder, proxy, remote, foreign-origin and odd names have no thumbnail", () => {
  assert.equal(avatarThumbUrl("/avatars/_missing.svg?v=1", 64), null);
  assert.equal(avatarThumbUrl("/api/avatar-proxy?url=https%3A%2F%2Fpbs.twimg.com%2Fa.jpg", 64), null);
  assert.equal(avatarThumbUrl("https://pbs.twimg.com/avatars/a.jpg", 64), null);
  assert.equal(avatarThumbUrl("//evil.example/avatars/a.jpg", 64), null);
  assert.equal(avatarThumbUrl("/avatars/../secret.jpg", 64), null);
  assert.equal(avatarThumbUrl("/avatars/sub/a.jpg", 64), null);
  assert.equal(avatarThumbUrl("", 64), null);
});

test("thumb url: absolute URLs only when same-origin as the page", () => {
  const g = globalThis as unknown as { window?: unknown };
  const prev = g.window;
  g.window = { location: { origin: "https://consensus.health", href: "https://consensus.health/" } };
  try {
    assert.equal(
      avatarThumbUrl("https://consensus.health/avatars/a.jpg?v=2", 128),
      "https://consensus.health/avatar-thumbs/128/a.jpg?v=2"
    );
    assert.equal(avatarThumbUrl("https://other.example/avatars/a.jpg", 128), null);
  } finally {
    g.window = prev;
  }
});

test("variant url: original stays the original; unmappable URLs fall back to the original", () => {
  assert.equal(avatarVariantUrl("/avatars/a.jpg?v=1", "original"), "/avatars/a.jpg?v=1");
  assert.equal(avatarVariantUrl("/avatars/a.jpg?v=1", 128), "/avatar-thumbs/128/a.jpg?v=1");
  assert.equal(avatarVariantUrl("/avatars/_missing.svg", 64), "/avatars/_missing.svg");
});

test("stand-ins prefer a larger loaded variant, then a smaller one", () => {
  assert.deepEqual(standInOrder(64), [128, "original"]);
  assert.deepEqual(standInOrder(128), ["original", 64]);
  assert.deepEqual(standInOrder("original"), [128, 64]);
});

test("variant urls are memoized per original and bounded", () => {
  const before = avatarVariantMemoSizeForTests();
  for (let i = 0; i < 3; i++) {
    assert.equal(avatarVariantUrl("/avatars/memo.jpg?v=1", 64), "/avatar-thumbs/64/memo.jpg?v=1");
    assert.equal(hasAvatarThumbs("/avatars/memo.jpg?v=1"), true);
  }
  assert.equal(avatarVariantMemoSizeForTests(), before + 1);
  assert.equal(hasAvatarThumbs("/avatars/_missing.svg"), false);
  for (let i = 0; i < 7000; i++) avatarVariantUrl(`/avatars/m${i}.jpg`, 64);
  assert.ok(avatarVariantMemoSizeForTests() <= 6000);
});
