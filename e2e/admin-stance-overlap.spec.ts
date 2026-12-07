import type { Page, Route } from "@playwright/test";
import { expect, test } from "./fixtures";
import { mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";
import { cloudFitViewport } from "../src/utils/galaxyViewport";

/**
 * CH-ADMIN-STANCE-OVERLAP: admin-only "Never freeze + BIP110 approve" filter on
 * Coin freeze. Fixed fixture rosters are routed for both galaxies (read-only: no
 * stance or explanation is written). The BIP110 roster route counts requests and
 * can delay or fail them.
 */

const BIG = "1879123456789012345"; // > 2^53

/** Coin freeze roster. Matches: ov_big, ov_renamed_new, ov_manual. */
const FREEZE = [
  { x_user_id: BIG, handle: "ov_big", stance: "against", followers_count: 120 },
  { x_user_id: "900001", handle: "ov_renamed_new", stance: "against", followers_count: 50_000 },
  { x_user_id: "900002", handle: "ov_shared", stance: "against", followers_count: 200 }, // conflicting real id
  { x_user_id: "manual:ov_manual", handle: "ov_manual", stance: "against", followers_count: 300 },
  { x_user_id: "900004", handle: "ov_bip_against", stance: "against", followers_count: 400 },
  { x_user_id: "900005", handle: "ov_freeze_approve", stance: "approve", followers_count: 500 },
  { x_user_id: "900006", handle: "ov_neutral", stance: "neutral", followers_count: 600 },
  { x_user_id: "900007", handle: "ov_absent", stance: "against", followers_count: 700 },
].map((a) => ({ ...a, name: a.handle, has_user_stance_change: false }));
const MATCHES = ["@ov_big", "@ov_manual", "@ov_renamed_new"];

/** Current BIP110 roster. */
const BIP110 = [
  { x_user_id: BIG, handle: "ov_big", stance: "approve" },
  { x_user_id: "900001", handle: "ov_renamed_old", stance: "approve" }, // same id, old handle
  { x_user_id: "900003", handle: "ov_shared", stance: "approve" }, // same handle, different person
  { x_user_id: "manual:ov_manual", handle: "ov_manual", stance: "approve" },
  { x_user_id: "900004", handle: "ov_bip_against", stance: "against" },
  { x_user_id: "900005", handle: "ov_freeze_approve", stance: "approve" },
  { x_user_id: "900006", handle: "ov_neutral", stance: "approve" },
].map((a) => ({ ...a, name: a.handle, followers_count: 100, has_user_stance_change: false }));

type Bip110Mode = { kind: "ok"; users: unknown[] } | { kind: "fail" } | { kind: "hold" };

/** Routes both rosters; returns a controller for the BIP110 route. */
async function routeRosters(page: Page) {
  const state = { mode: { kind: "ok", users: BIP110 } as Bip110Mode, requests: 0, held: [] as Array<() => Promise<void>> };
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (route) => route.fulfill({ json: FREEZE }));
  await page.route(/\/api\/community\?proposal=bip110(&|$)/, async (route: Route) => {
    state.requests++;
    const mode = state.mode;
    if (mode.kind === "fail") return route.fulfill({ status: 500, json: { error: "boom" } });
    if (mode.kind === "hold") {
      await new Promise<void>((resolve) => {
        state.held.push(async () => {
          await route.fulfill({ json: BIP110 }).catch(() => undefined);
          resolve();
        });
      });
      return;
    }
    return route.fulfill({ json: mode.users });
  });
  return {
    state,
    set(mode: Bip110Mode) {
      state.mode = mode;
    },
    async releaseHeld() {
      const held = state.held.splice(0);
      for (const r of held) await r();
    },
  };
}

async function dismissPrompt(page: Page) {
  const dialog = stanceChoiceDialog(page);
  try {
    await dialog.waitFor({ state: "visible", timeout: 2500 });
  } catch {
    return;
  }
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toHaveCount(0);
}

async function switchQuestion(page: Page, path: string, title: string) {
  await page.evaluate((p) => {
    history.pushState({}, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(title);
  await dismissPrompt(page);
}

const options = (page: Page) => page.getByRole("button", { name: "Options", exact: true });
const overlapBox = (page: Page) => page.getByRole("checkbox", { name: "Never freeze + BIP110 approve" });
const avatars = (page: Page) => page.getByRole("listbox", { name: /^Avatars in / }).getByRole("option");

async function avatarHandles(page: Page): Promise<string[]> {
  const names = await avatars(page).allInnerTexts();
  return names.map((n) => (n.match(/@[a-z0-9_]+/i)?.[0] ?? n).toLowerCase()).sort();
}

async function statsText(page: Page) {
  await page.getByRole("button", { name: "Statistics" }).click();
  const dlg = page.getByRole("dialog");
  await expect(dlg).toBeVisible();
  await expect(dlg).not.toContainText(/Loading/i, { timeout: 15_000 });
  const text = (await dlg.innerText()).replace(/\s+/g, " ");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  return text;
}

async function loginAdminOnFreeze(page: Page) {
  await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/topic/quantum-freeze" });
  await expect(page.getByRole("button", { name: "Account menu for @zndtoshi" })).toBeVisible();
  await dismissPrompt(page);
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("Coin freeze");
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
}

test.beforeEach(async ({ page }) => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
  await skipNewStancesIntro(page);
});

for (const vp of [
  { name: "mobile", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 900 },
]) {
  test(`admin: off → exact intersection → off; keyboard; with Influencers; totals unchanged (${vp.name})`, async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: vp.width, height: vp.height });
    const bip = await routeRosters(page);
    await loginAdminOnFreeze(page);
    const totalsBefore = await statsText(page);
    // Nothing overlap-specific is requested before the admin enables it.
    expect(bip.state.requests).toBe(0);

    await options(page).click();
    await expect(overlapBox(page)).toBeVisible();
    await expect(overlapBox(page)).not.toBeChecked();
    // Keyboard: focus the checkbox and toggle it with Space.
    await overlapBox(page).focus();
    await page.keyboard.press("Space");
    await expect(overlapBox(page)).toBeChecked();
    // Options open with the new row (review of row fit, desktop and mobile).
    await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);
    await page.screenshot({ path: testInfo.outputPath(`options-open-${vp.name}.png`) });
    await options(page).click();
    await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);
    expect(bip.state.requests).toBe(1);
    await page.screenshot({ path: testInfo.outputPath(`overlap-on-${vp.name}.png`) });
    // Totals stay on the full response set.
    expect(await statsText(page)).toBe(totalsBefore);

    // Intersects with an existing display filter.
    await options(page).click();
    await page.getByRole("checkbox", { name: /^Influencers/ }).check();
    await options(page).click();
    await expect.poll(() => avatarHandles(page)).toEqual(["@ov_renamed_new"]);
    await options(page).click();
    await page.getByRole("checkbox", { name: /^Influencers/ }).uncheck();
    await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);

    // Off restores the full roster.
    await overlapBox(page).uncheck();
    await options(page).click();
    await expect(avatars(page)).toHaveCount(FREEZE.length);
    await page.screenshot({ path: testInfo.outputPath(`overlap-off-${vp.name}.png`) });
    expect(bip.state.requests).toBe(1);
  });
}

test("admin: empty overlap shows a clear empty state", async ({ page }) => {
  const bip = await routeRosters(page);
  bip.set({ kind: "ok", users: BIP110.map((u) => ({ ...u, stance: "against" })) });
  await loginAdminOnFreeze(page);
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect(page.getByTestId("stance-overlap-empty")).toBeVisible();
  await expect(avatars(page)).toHaveCount(0);
});

test("admin: failed BIP110 load shows an error (no roster) and Retry recovers", async ({ page }) => {
  const bip = await routeRosters(page);
  bip.set({ kind: "fail" });
  await loginAdminOnFreeze(page);
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  const status = page.getByTestId("stance-overlap-status");
  await expect(status).toContainText("Couldn’t load BIP110 stances");
  await expect(avatars(page)).toHaveCount(0); // never the unfiltered roster
  bip.set({ kind: "ok", users: BIP110 });
  await status.getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);
  await expect(status).toHaveCount(0);
});

test("admin: overlap loading/error never stacks over another filter's empty message", async ({ page }, testInfo) => {
  const bip = await routeRosters(page);
  bip.set({ kind: "hold" });
  await loginAdminOnFreeze(page);
  await options(page).click();
  await page.getByRole("checkbox", { name: "With explanations" }).check();
  await overlapBox(page).check();
  await options(page).click();
  const status = page.getByTestId("stance-overlap-status");
  await expect(status).toContainText("Loading BIP110 stances");
  await page.screenshot({ path: testInfo.outputPath("combined-filter-loading.png") });
  await expect(page.locator(".galaxyEmptyState:visible, .joinDateEmptyMsg:visible")).toHaveCount(1);
  await bip.releaseHeld();
  await expect(page.getByTestId("explanations-empty")).toBeVisible();

  await options(page).click();
  await overlapBox(page).uncheck();
  bip.set({ kind: "fail" });
  await overlapBox(page).check();
  await options(page).click();
  await expect(status).toContainText("Couldn’t load BIP110 stances");
  await expect(page.locator(".galaxyEmptyState:visible, .joinDateEmptyMsg:visible")).toHaveCount(1);
  await options(page).click();
  await overlapBox(page).uncheck();
  await options(page).click();
  await expect(page.getByTestId("explanations-empty")).toBeVisible();
});

test("admin: overlap loading/error never stacks over the empty-galaxy message", async ({ page }) => {
  const bip = await routeRosters(page);
  // Registered later, so it takes precedence: Coin freeze has no responses.
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (route) => route.fulfill({ json: [] }));
  bip.set({ kind: "hold" });
  await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/topic/quantum-freeze" });
  await expect(page.getByRole("button", { name: "Account menu for @zndtoshi" })).toBeVisible();
  await dismissPrompt(page);
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("Coin freeze");
  const messages = page.locator(".galaxyEmptyState:visible, .joinDateEmptyMsg:visible");
  await expect(messages).toHaveCount(1); // the galaxy's own empty state
  await expect(page.getByTestId("stance-overlap-status")).toHaveCount(0);

  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  const status = page.getByTestId("stance-overlap-status");
  await expect(status).toContainText("Loading BIP110 stances");
  await expect(messages).toHaveCount(1);
  await bip.releaseHeld();
  await expect(status).toHaveCount(0);
  await expect(messages).toHaveCount(1); // ready: back to the galaxy's empty state
  await expect(page.getByTestId("stance-overlap-empty")).toHaveCount(0);

  await options(page).click();
  await overlapBox(page).uncheck();
  bip.set({ kind: "fail" });
  await overlapBox(page).check();
  await options(page).click();
  await expect(status).toContainText("Couldn’t load BIP110 stances");
  await expect(messages).toHaveCount(1);
});

test("admin: pending load shows loading; disabling or leaving Coin freeze discards the late response", async ({ page }) => {
  const bip = await routeRosters(page);
  bip.set({ kind: "hold" });
  await loginAdminOnFreeze(page);

  // Disable while pending: full roster immediately, late response ignored.
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect(page.getByTestId("stance-overlap-status")).toContainText("Loading BIP110 stances");
  await expect(avatars(page)).toHaveCount(0);
  await options(page).click();
  await overlapBox(page).uncheck();
  await options(page).click();
  await expect(avatars(page)).toHaveCount(FREEZE.length);
  await bip.releaseHeld();
  await page.waitForTimeout(500);
  await expect(avatars(page)).toHaveCount(FREEZE.length);
  await expect(page.getByTestId("stance-overlap-status")).toHaveCount(0);

  // Leave Coin freeze while pending: the filter is dropped and never re-applied.
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect(page.getByTestId("stance-overlap-status")).toBeVisible();
  await switchQuestion(page, "/bip/54", "BIP54");
  await bip.releaseHeld();
  await switchQuestion(page, "/topic/quantum-freeze", "Coin freeze");
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
  await options(page).click();
  await expect(overlapBox(page)).not.toBeChecked();
  await options(page).click();
  await expect(page.getByTestId("stance-overlap-status")).toHaveCount(0);
});

test("admin: other galaxies and overview have no overlap control; sign-out drops it", async ({ page }) => {
  const bip = await routeRosters(page);
  await loginAdminOnFreeze(page);
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);

  await switchQuestion(page, "/bip/54", "BIP54");
  await options(page).click();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();

  // Overview (same signed-in session): no control either.
  await page.evaluate(() => {
    history.pushState({}, "", "/overview");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect(page.getByRole("region", { name: "Consensus Overview" })).toBeVisible({ timeout: 30_000 });
  await options(page).click();
  await expect(page.getByRole("checkbox", { name: "Equal avatar size" })).toBeVisible();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();

  await switchQuestion(page, "/topic/quantum-freeze", "Coin freeze");
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });

  // Enable again, then sign out: control gone, full roster.
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);
  await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
  await page.getByRole("menuitem", { name: /Log out/ }).click();
  await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
  await options(page).click();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();
  expect(bip.state.requests).toBe(2);
});

test("signed-out visitor, ordinary user and another stance analyst never get the control or its request", async ({ page }) => {
  const bip = await routeRosters(page);
  // Signed out.
  await page.goto("/topic/quantum-freeze");
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
  await options(page).click();
  await expect(page.getByRole("checkbox", { name: "With explanations" })).toBeVisible();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();

  // Ordinary signed-in user.
  await mockOAuthLogin(page, { e2eUser: "ov_plain", path: "/topic/quantum-freeze" });
  await dismissPrompt(page);
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
  await options(page).click();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();

  // Another stance analyst (session view simulated client-side; the gate is UI only).
  await page.route(/\/api\/me(\?|$)/, (route) =>
    route.fulfill({ json: { x_user_id: "900999", handle: "tonevays", name: "Analyst", proposal_stances: {} } })
  );
  await page.goto("/topic/quantum-freeze");
  await dismissPrompt(page);
  await expect(avatars(page)).toHaveCount(FREEZE.length, { timeout: 30_000 });
  await options(page).click();
  await expect(overlapBox(page)).toHaveCount(0);
  await options(page).click();
  expect(bip.state.requests).toBe(0);
});

// ---------------------------------------------------------------------------
// View-reset contract (as e2e/filter-camera.spec.ts for the other membership
// filters): turning the overlap on or off never keeps stale pan/zoom, including
// panning while the BIP110 roster is still loading.

type Rect = { x: number; y: number; w: number; h: number };

async function instrumentFrames(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __f: Rect[] };
    w.__f = [];
    const clear = CanvasRenderingContext2D.prototype.clearRect;
    const P = CanvasRenderingContext2D.prototype;
    const draw = P.drawImage as unknown as (this: CanvasRenderingContext2D, ...a: unknown[]) => void;
    CanvasRenderingContext2D.prototype.clearRect = function (...a) {
      if (this.canvas.isConnected && this.canvas.style.touchAction === "none") w.__f = [];
      return clear.apply(this, a);
    };
    (P as unknown as { drawImage: unknown }).drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
      if (this.canvas.isConnected && this.canvas.style.touchAction === "none" && a[0] instanceof HTMLImageElement && a.length === 5) {
        const t = this.getTransform();
        const v = a as unknown as [unknown, number, number, number, number];
        const r = this.canvas.getBoundingClientRect();
        const dpr = this.canvas.width / r.width;
        w.__f.push({ x: r.left + (v[1] * t.a + t.e) / dpr, y: r.top + (v[2] * t.d + t.f) / dpr, w: (v[3] * t.a) / dpr, h: (v[4] * t.d) / dpr });
      }
      return draw.apply(this, a);
    };
  });
}

const frameRects = (page: Page) => page.evaluate(() => (window as unknown as { __f: Rect[] }).__f.map((r) => ({ ...r })));
const canvasBox = async (page: Page) => (await page.locator('canvas[style*="touch-action: none"]').boundingBox())!;

async function settledRects(page: Page): Promise<Rect[]> {
  await page.waitForTimeout(600);
  let prev = JSON.stringify(await frameRects(page));
  for (let k = 0; k < 40; k++) {
    await page.waitForTimeout(150);
    const next = JSON.stringify(await frameRects(page));
    if (next === prev) return JSON.parse(next);
    prev = next;
  }
  return JSON.parse(prev);
}

async function expectCentred(page: Page, label: string, count: number) {
  const rects = await settledRects(page);
  expect(rects.length, `${label}: portraits drawn`).toBe(count);
  const box = await canvasBox(page);
  const minX = Math.min(...rects.map((r) => r.x));
  const maxX = Math.max(...rects.map((r) => r.x + r.w));
  const minY = Math.min(...rects.map((r) => r.y));
  const maxY = Math.max(...rects.map((r) => r.y + r.h));
  expect(Math.abs((minX + maxX) / 2 - box.x - box.width / 2), `${label}: horizontally centred`).toBeLessThan(box.width * 0.05);
  const fit = cloudFitViewport(box.height, box.width);
  expect(minY - box.y, `${label}: below the fit region top`).toBeGreaterThanOrEqual(fit.top - 2);
  expect(maxY - box.y, `${label}: above the fit region bottom`).toBeLessThanOrEqual(fit.top + fit.height + 2);
}

async function zoomAndDrag(page: Page) {
  const b = await canvasBox(page);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 300);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + Math.min(220, b.width / 3), b.y + b.height / 2 + 140, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(b.x + 3, b.y + b.height - 3);
}

test("admin: overlap on/off resets stale pan/zoom (also when panned while loading)", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  await instrumentFrames(page);
  const bip = await routeRosters(page);
  bip.set({ kind: "hold" });
  await loginAdminOnFreeze(page);
  await expectCentred(page, "initial", FREEZE.length);

  await zoomAndDrag(page);
  await options(page).click();
  await overlapBox(page).check();
  await options(page).click();
  await expect(page.getByTestId("stance-overlap-status")).toBeVisible();
  await zoomAndDrag(page); // pan/zoom the empty canvas while loading
  await bip.releaseHeld();
  await expect.poll(() => avatarHandles(page)).toEqual(MATCHES);
  await expectCentred(page, "overlap ready", MATCHES.length);

  await zoomAndDrag(page);
  await options(page).click();
  await overlapBox(page).uncheck();
  await options(page).click();
  await expectCentred(page, "overlap off", FREEZE.length);
});
