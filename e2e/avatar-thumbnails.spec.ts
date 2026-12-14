import { expect, test } from "./fixtures";
import { skipNewStancesIntro } from "./helpers";
import type { Page } from "@playwright/test";

/**
 * Graph portraits use 64/128 px thumbnails of the local avatar files; originals
 * are only fetched when a portrait is drawn larger than 128 device px, and a
 * portrait already on screen is never blanked while a larger variant loads.
 */

const SEEDS = ["matteopelleg", "owenkemeys", "elinagar", "adam3us", "aantonop"];

const roster = Array.from({ length: 10 }, (_, i) => ({
  x_user_id: `thumb_probe_${i}`,
  handle: `thumb_probe_${i}`,
  name: `Thumb probe ${i}`,
  followers_count: 2000 + i * 40000,
  stance: ["against", "neutral", "approve"][i % 3],
  avatar_path: `/avatars/${SEEDS[i % SEEDS.length]}.jpg`,
}));

type Frame = { srcs: string[] };

async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __frame: string[]; __lastFrame: string[] };
    w.__frame = [];
    w.__lastFrame = [];
    const p = CanvasRenderingContext2D.prototype;
    const clear = p.clearRect;
    const draw = p.drawImage;
    const main = (c: HTMLCanvasElement) => c.isConnected && c.style.touchAction === "none";
    p.clearRect = function (...args: Parameters<typeof clear>) {
      if (main(this.canvas) && args[2] >= this.canvas.width / 4) {
        w.__lastFrame = w.__frame;
        w.__frame = [];
      }
      return clear.apply(this, args);
    };
    p.drawImage = function (...args: unknown[]) {
      const img = args[0];
      if (main(this.canvas) && img instanceof HTMLImageElement && args.length === 5) {
        w.__frame.push(img.src);
      }
      return (draw as (...a: unknown[]) => void).apply(this, args);
    };
  });
}

/** Portrait sources painted in the latest complete main-canvas frame. */
async function lastFrame(page: Page): Promise<Frame> {
  return page.evaluate(() => {
    const w = window as unknown as { __frame: string[]; __lastFrame: string[] };
    const f = w.__frame.length >= w.__lastFrame.length ? w.__frame : w.__lastFrame;
    return { srcs: f.filter((s) => /\/avatar-thumbs\/|\/avatars\/(?!_missing)/.test(s)) };
  });
}

async function openRoster(page: Page) {
  await skipNewStancesIntro(page);
  await instrument(page);
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (r) => r.fulfill({ json: roster }));
}

test("graph paints thumbnails at fit, never the original files", async ({ page }) => {
  await openRoster(page);
  const originals: string[] = [];
  const thumbs: string[] = [];
  page.on("request", (req) => {
    const u = new URL(req.url());
    if (u.pathname.startsWith("/avatar-thumbs/")) thumbs.push(u.pathname + u.search);
    else if (/^\/avatars\/(?!_missing)/.test(u.pathname)) originals.push(u.pathname);
  });
  await page.goto("/topic/quantum-freeze");
  await expect.poll(async () => (await lastFrame(page)).srcs.length, { timeout: 15_000 }).toBe(roster.length);
  const { srcs } = await lastFrame(page);
  for (const s of srcs) expect(s).toMatch(/\/avatar-thumbs\/(64|128)\/[a-z0-9_]+\.jpg\?v=/);
  expect(originals).toEqual([]);
  expect(thumbs.length).toBeGreaterThan(0);
  expect(thumbs.length).toBeLessThanOrEqual(roster.length * 2);
});

test("zooming past 128 px keeps the thumbnail on screen while a delayed original loads", async ({ page }) => {
  await openRoster(page);
  let releaseOriginals!: () => void;
  const originalsGate = new Promise<void>((r) => (releaseOriginals = r));
  const originalRequests: string[] = [];
  await page.route(/\/avatars\/(?!_missing)[^/]+\.jpg/, async (route) => {
    originalRequests.push(route.request().url());
    await originalsGate;
    await route.continue();
  });
  await page.goto("/topic/quantum-freeze");
  await expect.poll(async () => (await lastFrame(page)).srcs.length, { timeout: 15_000 }).toBe(roster.length);

  const canvas = page.locator('canvas[style*="touch-action: none"]');
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let i = 0; i < 16; i++) {
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(30);
  }
  // Zoom has settled and the originals are now wanted (and held back).
  await expect.poll(() => originalRequests.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const visibleWhileWaiting = (await lastFrame(page)).srcs;
  expect(visibleWhileWaiting.length).toBeGreaterThan(0);
  // Every node on screen still shows a portrait (a thumbnail stand-in), none blank.
  for (const s of visibleWhileWaiting) expect(s).toContain("/avatar-thumbs/");
  const countWhileWaiting = visibleWhileWaiting.length;

  releaseOriginals();
  await expect
    .poll(async () => (await lastFrame(page)).srcs.filter((s) => /\/avatars\//.test(s)).length, { timeout: 10_000 })
    .toBeGreaterThan(0);
  expect((await lastFrame(page)).srcs.length).toBe(countWhileWaiting);
});

test("a failed thumbnail falls back to the original file", async ({ page }) => {
  await openRoster(page);
  await page.route(/\/avatar-thumbs\/\d+\/adam3us\.jpg/, (route) => route.fulfill({ status: 404, body: "" }));
  await page.goto("/topic/quantum-freeze");
  await expect
    .poll(async () => (await lastFrame(page)).srcs.filter((s) => /\/avatars\/adam3us\.jpg/.test(s)).length, {
      timeout: 15_000,
    })
    .toBeGreaterThan(0);
  expect((await lastFrame(page)).srcs.length).toBe(roster.length);
});

test("thumbnail route: fixed sizes, bare raster names, versioned caching", async ({ request }) => {
  const ok = await request.get("/avatar-thumbs/64/adam3us.jpg?v=test1");
  expect(ok.status()).toBe(200);
  expect(ok.headers()["content-type"]).toBe("image/webp");
  expect(ok.headers()["cache-control"]).toContain("immutable");
  expect(ok.headers()["x-content-type-options"]).toBe("nosniff");
  expect((await ok.body()).byteLength).toBeLessThan(20_000);

  const unversioned = await request.get("/avatar-thumbs/128/adam3us.jpg");
  expect(unversioned.status()).toBe(200);
  expect(unversioned.headers()["cache-control"]).toBe("no-cache");

  for (const bad of [
    "/avatar-thumbs/32/adam3us.jpg",
    "/avatar-thumbs/64/_missing.svg",
    "/avatar-thumbs/64/..%2Fdata%2Faccounts_stanced.json",
    "/avatar-thumbs/64/nobody_here.jpg",
    "/avatar-thumbs/64/index.html",
  ]) {
    const res = await request.get(bad);
    expect(res.status(), bad).toBe(404);
    expect(res.headers()["content-type"] ?? "", bad).not.toContain("image/webp");
  }
});
