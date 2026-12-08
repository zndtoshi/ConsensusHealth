/**
 * Once-only cloud captions: 4 s of real on-screen time, a brief fade, then
 * hidden for good — per signed-out browser, or per signed-in account (server).
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { e2eHandleForUser, fetchMe, mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";

const NAMES = ["Never freeze", "Undecided", "Freeze coins"];
type Frame = { t: number; texts: string[]; alpha: number[] };

/** Records, per main-canvas frame, which captions were painted and their opacity. */
async function instrumentCaptions(page: Page) {
  await skipNewStancesIntro(page);
  await page.addInitScript((names: string[]) => {
    const w = window as unknown as { __capFrames: Frame[]; __capCurrent: Frame | null };
    w.__capFrames = [];
    w.__capCurrent = null;
    const p = CanvasRenderingContext2D.prototype;
    const clear = p.clearRect;
    const fill = p.fillText;
    const main = (c: HTMLCanvasElement) => c.isConnected && c.style.touchAction === "none";
    p.clearRect = function (...args) {
      if (main(this.canvas)) {
        w.__capCurrent = { t: performance.now(), texts: [], alpha: [] };
        w.__capFrames.push(w.__capCurrent);
        if (w.__capFrames.length > 4000) w.__capFrames.splice(0, 1000);
      }
      return clear.apply(this, args);
    };
    p.fillText = function (text, x, y, maxWidth) {
      if (main(this.canvas) && names.includes(String(text)) && w.__capCurrent) {
        w.__capCurrent.texts.push(String(text));
        w.__capCurrent.alpha.push(this.globalAlpha);
      }
      if (maxWidth === undefined) return fill.call(this, text, x, y);
      return fill.call(this, text, x, y, maxWidth);
    };
  }, NAMES);
  const roster = Array.from({ length: 11 }, (_, i) => ({
    x_user_id: `cloud_fade_${i}`, handle: `cloud_fade_${i}`, name: `Cloud fade ${i}`,
    followers_count: i < 8 ? 1000 + i * 13000 : 1500,
    stance: i < 8 ? "against" : i === 8 ? "neutral" : "approve",
    avatar_path: `/avatars/${["matteopelleg", "owenkemeys", "elinagar"][i % 3]}.jpg`,
  }));
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (r) => r.fulfill({ json: { accounts: roster } }));
}

const frames = (page: Page) => page.evaluate(() => (window as unknown as { __capFrames: Frame[] }).__capFrames);
const resetFrames = (page: Page) => page.evaluate(() => void ((window as unknown as { __capFrames: Frame[] }).__capFrames = []));
const lastFrame = async (page: Page) => (await frames(page)).at(-1) ?? null;
const anonSeen = (page: Page) => page.evaluate(() => localStorage.getItem("ch.cloudTitlesSeen.v1"));

async function openCoinFreeze(page: Page) {
  await page.goto("/topic/quantum-freeze");
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("Coin freeze", { timeout: 30_000 });
}

/** Captions fully visible now; returns the page time they were first painted. */
async function captionsShown(page: Page): Promise<number> {
  await expect.poll(async () => (await lastFrame(page))?.texts ?? [], { timeout: 15_000 }).toEqual(NAMES);
  const first = (await frames(page)).find((f) => f.texts.length === 3)!;
  expect(first.alpha.every((a) => Math.abs(a - 0.85) < 0.01)).toBe(true);
  return first.t;
}

/** After completion, no caption is painted in any frame (the canvas still renders). */
async function expectNoCaptionsFor(page: Page, ms: number) {
  await resetFrames(page);
  await page.waitForTimeout(ms);
  const fs = await frames(page);
  expect(fs.filter((f) => f.texts.length > 0)).toEqual([]);
}

for (const vp of [{ w: 1280, h: 800 }, { w: 390, h: 844 }]) {
  test(`${vp.w}px signed out: visible for 4 s while idle, fades, then hidden after reload and interaction`, async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: vp.w, height: vp.h });
    await instrumentCaptions(page);
    await openCoinFreeze(page);
    const shownAt = await captionsShown(page);
    expect(await anonSeen(page)).toBeNull();
    // Nothing else happens: the feature itself must redraw to start the fade.
    await expect.poll(async () => (await lastFrame(page))?.texts.length ?? -1, { timeout: 8_000 }).toBe(0);
    const fs = await frames(page);
    const full = fs.filter((f) => f.texts.length === 3 && f.alpha[0]! > 0.84);
    const lastFull = full.at(-1)!;
    expect(lastFull.t - shownAt).toBeGreaterThanOrEqual(3_900);
    const fading = fs.filter((f) => f.texts.length > 0 && f.alpha[0]! < 0.84);
    expect(fading.length, "an animated fade").toBeGreaterThan(0);
    const gone = fs.find((f) => f.t > lastFull.t && f.texts.length === 0)!;
    expect(gone.t - lastFull.t).toBeLessThan(1_500);
    expect(await anonSeen(page)).toBe("1");
    // Selection, zoom and navigation away/back never revive them; nor does a reload.
    const canvas = page.locator('canvas[style*="touch-action: none"]');
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -180);
    await expectNoCaptionsFor(page, 600);
    await page.goto("/bip/110");
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("BIP110");
    await page.reload();
    await openCoinFreeze(page);
    await expect.poll(async () => (await frames(page)).length, { timeout: 10_000 }).toBeGreaterThan(0);
    await expectNoCaptionsFor(page, 1_500);
  });
}

test("interrupted first visit is not marked; hidden-tab and away time do not count", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await instrumentCaptions(page);
  await openCoinFreeze(page);
  await captionsShown(page);
  // Leave after ~1 s, stay away longer than 4 s, come back: a full 4 s again.
  await page.waitForTimeout(1_000);
  await page.goto("/bip/110");
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("BIP110");
  await page.waitForTimeout(4_200);
  expect(await anonSeen(page)).toBeNull();
  await resetFrames(page);
  await openCoinFreeze(page);
  await captionsShown(page);
  // A hidden tab pauses and restarts the window.
  await page.waitForTimeout(1_500);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(4_000);
  await resetFrames(page);
  await page.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  const backAt = await captionsShown(page);
  expect(await anonSeen(page)).toBeNull();
  await expect.poll(() => anonSeen(page), { timeout: 8_000 }).toBe("1");
  const full = (await frames(page)).filter((f) => f.texts.length === 3 && f.alpha[0]! > 0.84);
  expect(full.at(-1)!.t - backAt).toBeGreaterThanOrEqual(3_900);
});

test("reduced motion: hidden at 4 s without an animated fade", async ({ page }) => {
  test.setTimeout(45_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await instrumentCaptions(page);
  await openCoinFreeze(page);
  await captionsShown(page);
  await expect.poll(async () => (await lastFrame(page))?.texts.length ?? -1, { timeout: 8_000 }).toBe(0);
  expect((await frames(page)).filter((f) => f.texts.length > 0 && f.alpha[0]! < 0.84)).toEqual([]);
  expect(await anonSeen(page)).toBe("1");
});

async function dismissOwnStancePrompt(page: Page) {
  const dialog = stanceChoiceDialog(page);
  try {
    await dialog.waitFor({ state: "visible", timeout: 2_500 });
  } catch {
    return;
  }
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toHaveCount(0);
}

const postPrefs = (page: Page, body: unknown) =>
  page.evaluate(async (b) => {
    const r = await fetch("/api/me/preferences", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(b),
    });
    return r.status;
  }, body);

test("signed in: completion is saved for that account only; equal-size preserved; other account still sees them", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await instrumentCaptions(page);
  // Unauthorized writes are rejected.
  await openCoinFreeze(page);
  expect(await postPrefs(page, { cloud_titles_seen: true, x_user_id: "1" })).toBe(401);
  await mockOAuthLogin(page, { e2eUser: "cloud_a", path: "/topic/quantum-freeze" });
  await dismissOwnStancePrompt(page);
  const meA = (await fetchMe(page)).body as { x_user_id: string; cloud_titles_seen: boolean };
  expect(meA.cloud_titles_seen).toBe(false);
  // Another account's id is refused; equal size saved before completion is kept.
  expect(await postPrefs(page, { cloud_titles_seen: true, x_user_id: "someone_else" })).toBe(409);
  expect(await postPrefs(page, { equal_avatar_size: true })).toBe(200);
  await resetFrames(page);
  await captionsShown(page);
  await expect
    .poll(async () => ((await fetchMe(page)).body as { cloud_titles_seen: boolean }).cloud_titles_seen, { timeout: 12_000 })
    .toBe(true);
  expect(((await fetchMe(page)).body as { equal_avatar_size: boolean }).equal_avatar_size).toBe(true);
  // An unrelated later save never re-enables them.
  expect(await postPrefs(page, { equal_avatar_size: false })).toBe(200);
  expect(((await fetchMe(page)).body as { cloud_titles_seen: boolean }).cloud_titles_seen).toBe(true);
  // The signed-in completion did not mark this browser's signed-out state.
  expect(await anonSeen(page)).toBeNull();

  // Same account, fresh browser storage: hidden from the first frame.
  const ctxA2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const pageA2 = await ctxA2.newPage();
  try {
    await instrumentCaptions(pageA2);
    await mockOAuthLogin(pageA2, { e2eUser: "cloud_a", path: "/topic/quantum-freeze" });
    await dismissOwnStancePrompt(pageA2);
    await expect(pageA2.getByRole("button", { name: `Account menu for @${e2eHandleForUser("cloud_a")}` })).toBeVisible();
    await expect.poll(async () => (await frames(pageA2)).length, { timeout: 10_000 }).toBeGreaterThan(0);
    await page.waitForTimeout(1_000);
    expect((await frames(pageA2)).filter((f) => f.texts.length > 0)).toEqual([]);
  } finally {
    await ctxA2.close();
  }

  // A different account in the original browser (shared storage) is still unseen.
  await page.goto("/topic/quantum-freeze");
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("Coin freeze", { timeout: 30_000 });
  await dismissOwnStancePrompt(page);
  await page.getByRole("button", { name: `Account menu for @${e2eHandleForUser("cloud_a")}` }).click();
  await page.getByRole("menuitem", { name: "Log out" }).or(page.getByRole("button", { name: "Log out" })).first().click();
  await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 15_000 });
  await mockOAuthLogin(page, { e2eUser: "cloud_b", path: "/topic/quantum-freeze" });
  await dismissOwnStancePrompt(page);
  expect(((await fetchMe(page)).body as { cloud_titles_seen: boolean }).cloud_titles_seen).toBe(false);
  await resetFrames(page);
  await captionsShown(page);
});

test("signed in: a failed save keeps this account's captions hidden after reload and is retried later", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await instrumentCaptions(page);
  await mockOAuthLogin(page, { e2eUser: "cloud_retry", path: "/topic/quantum-freeze" });
  await dismissOwnStancePrompt(page);
  let failSaves = true;
  let saveAttempts = 0;
  await page.route("**/api/me/preferences", (route) => {
    if (!failSaves) return route.fallback();
    saveAttempts += 1;
    return route.fulfill({ status: 503, json: { error: "unavailable" } });
  });
  await resetFrames(page);
  await captionsShown(page);
  await expect.poll(() => saveAttempts, { timeout: 12_000 }).toBeGreaterThan(0);
  expect(((await fetchMe(page)).body as { cloud_titles_seen: boolean }).cloud_titles_seen).toBe(false);
  // Reload while the server still has nothing: hidden from the first frame.
  await resetFrames(page);
  await page.reload();
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("Coin freeze", { timeout: 30_000 });
  await dismissOwnStancePrompt(page);
  await expect.poll(async () => (await frames(page)).length, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1_000);
  expect((await frames(page)).filter((f) => f.texts.length > 0)).toEqual([]);
  // Once saves work again, the next visit by this account stores it server-side.
  failSaves = false;
  await page.reload();
  await expect
    .poll(async () => ((await fetchMe(page)).body as { cloud_titles_seen: boolean }).cloud_titles_seen, { timeout: 15_000 })
    .toBe(true);
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("ch.cloudTitlesPending.v1:")).length))
    .toBe(0);
});
