/**
 * Paused question "Hashstone or Waystone?" (`hashstone-waystone`, seed disabled)
 * against the real API, real built frontend and a disposable Postgres (X OAuth
 * mocked).
 *
 * - `/` is Coin freeze again for anonymous, ordinary and admin visitors, from
 *   the first paint, on a slow startup and after a refresh.
 * - The paused question is hidden from everyone, the admin included: catalog,
 *   menu, overview, /api/me and sitemap. A stale bookmark opens Coin freeze and
 *   never requests the paused galaxy.
 * - The server refuses every proposal-scoped read and write for it exactly as
 *   for an unknown id. Already stored preferences stay untouched.
 */
import type { Page } from "@playwright/test";
import pg from "pg";
import { expect, test } from "./fixtures";
import { fetchMe, mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";

const PAUSED = "hashstone-waystone";
const UNKNOWN = "no-such-question";
const HOME_TITLE = "Coin freeze";
const PAUSED_TEXT = /Hashstone|Waystone|No preference yet|signature upgrade/i;

const dbUrl = () =>
  String(process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "").trim();

test.beforeEach(async ({ page }) => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
  await skipNewStancesIntro(page);
});

/** Every header title, document title and request that mentions the paused id, from the first paint. */
async function record(page: Page) {
  const pausedRequests: string[] = [];
  page.on("request", (r) => {
    // The visitor's own navigation to a stale bookmark is not a fetch of the
    // paused galaxy; every other request (API, asset, prefetch) must avoid it.
    if (r.isNavigationRequest() && r.frame() === page.mainFrame()) return;
    if (decodeURIComponent(r.url()).includes(PAUSED)) pausedRequests.push(`${r.method()} ${r.url()}`);
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __seen: { headers: string[]; docs: string[]; overview: boolean } };
    w.__seen = { headers: [], docs: [], overview: false };
    const check = () => {
      const t = document.querySelector(".galaxyHeaderNav__current")?.textContent?.trim();
      if (t && !w.__seen.headers.includes(t)) w.__seen.headers.push(t);
      if (document.title && !w.__seen.docs.includes(document.title)) w.__seen.docs.push(document.title);
      if (document.querySelector(".consensusOverview")) w.__seen.overview = true;
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true });
  });
  return pausedRequests;
}

const seen = (page: Page) =>
  page.evaluate(() => (window as unknown as { __seen: { headers: string[]; docs: string[]; overview: boolean } }).__seen);
const header = (page: Page) => page.locator(".galaxyHeaderNav__current");

/** A signed-in account without a Coin freeze answer gets the own-answer prompt: dismiss it (no write). */
async function dismissPrompt(page: Page) {
  await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
  const dialog = stanceChoiceDialog(page);
  if (await dialog.isVisible().catch(() => false)) await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toHaveCount(0);
}

/** The menu lists exactly the active questions, in catalog order. */
async function expectMenuWithoutPaused(page: Page, editor = false) {
  await page.locator(".galaxyHeaderNav__trigger").click();
  const listbox = page.getByRole("listbox", { name: "Proposals and questions" });
  const texts = await listbox.getByRole("option").evaluateAll((els) => els.map((e) => e.querySelector("strong")?.textContent));
  expect(texts).toEqual([
    "All proposals", "Coin freeze", "BIP110", "BIP54", "BIP448", "BIP460",
    ...(editor ? ["Fixture draft question"] : []),
  ]);
  await expect(listbox).not.toContainText(PAUSED_TEXT);
  await page.keyboard.press("Escape");
}

/** A stale bookmark: Coin freeze, no paused text, no paused request. */
async function expectStaleBookmark(page: Page, pausedRequests: string[]) {
  await page.goto(`/topic/${PAUSED}`);
  await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
  await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator("body")).not.toContainText(PAUSED_TEXT);
  expect((await seen(page)).headers).toEqual([HOME_TITLE]);
  expect(pausedRequests).toEqual([]);
}

/**
 * Catalog, overview and /me: the paused id is absent for this session. The
 * privileged editor additionally sees only the strict-test-mode private fixture.
 */
async function expectAbsentFromCatalog(page: Page, signedIn: boolean, editor = false) {
  const extra = editor ? ["fixture-private-draft"] : [];
  const out = await page.evaluate(async () => {
    const catalog = await (await fetch("/api/proposals")).json();
    const overview = await (await fetch("/api/consensus-overview")).json();
    const me = await fetch("/api/me");
    return { ids: (catalog.items as Array<{ id: string }>).map((p) => p.id), overview, me: me.ok ? await me.json() : null };
  });
  expect(out.ids).toEqual(["quantum-freeze", "bip110", "bip54", "bip448", "bip460", ...extra]);
  expect(JSON.stringify(out.overview)).not.toContain(PAUSED);
  if (signedIn) {
    expect(Object.keys(out.me.proposal_stances).sort()).toEqual(
      ["bip110", "bip448", "bip460", "bip54", "quantum-freeze", ...extra].sort()
    );
    expect(PAUSED in (out.me.proposal_explanations || {})).toBe(false);
  }
}

/** Status and error code of a same-origin request made by the page (with its session, if any). */
async function probe(page: Page, method: string, url: string, body?: unknown): Promise<[number, string | null]> {
  return page.evaluate(
    async ({ method, url, body }) => {
      const r = await fetch(url, {
        method,
        credentials: "include",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = (await r.json().catch(() => null)) as { error?: string } | null;
      return [r.status, json?.error ?? null] as [number, string | null];
    },
    { method, url, body }
  );
}

/** The paused id is refused exactly like an unknown id; returns that shared outcome. */
async function sameAsUnknown(page: Page, method: string, url: (id: string) => string, body?: (id: string) => unknown) {
  const paused = await probe(page, method, url(PAUSED), body?.(PAUSED));
  expect(paused, `${method} ${url(PAUSED)}`).toEqual(await probe(page, method, url(UNKNOWN), body?.(UNKNOWN)));
  return paused;
}

test.describe("paused comparison: Coin freeze is the homepage again", () => {
  for (const vp of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    test(`anonymous / on a slow startup shows only Coin freeze (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const pausedRequests = await record(page);
      await page.route("**/api/proposals", async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      await page.goto("/");
      await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
      await expect(page.locator(".galaxyHeaderNav__description")).toHaveText("Freeze coins to prevent quantum theft?");
      await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
      expect(new URL(page.url()).pathname).toBe("/");
      await expect(page).toHaveTitle(`Consensus Health · ${HOME_TITLE}`);
      const s = await seen(page);
      expect(s.headers).toEqual([HOME_TITLE]);
      expect(s.overview).toBe(false);
      expect(s.docs.filter((d) => PAUSED_TEXT.test(d))).toEqual([]);
      await page.unrouteAll();
      await page.reload();
      await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
      expect((await seen(page)).headers).toEqual([HOME_TITLE]);
      expect(pausedRequests).toEqual([]);
    });
  }

  test("anonymous: hidden everywhere; stale bookmark opens Coin freeze; reads and writes refused like an unknown id", async ({
    page,
    request,
  }) => {
    const pausedRequests = await record(page);
    await page.goto("/");
    await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
    await expectAbsentFromCatalog(page, false);
    await expectMenuWithoutPaused(page);
    await page.goto("/overview");
    const overview = page.getByRole("region", { name: "Consensus Overview" });
    await expect(overview).toBeVisible({ timeout: 30_000 });
    await expect(overview.locator(".consensusOverviewCard").first()).toContainText(HOME_TITLE);
    await expect(overview).not.toContainText(PAUSED_TEXT);
    await expectStaleBookmark(page, pausedRequests);

    const sitemap = await (await request.get("/sitemap.xml")).text();
    expect(sitemap).toContain("https://consensus.health/topic/quantum-freeze");
    expect(sitemap).not.toContain(PAUSED);

    for (const path of [
      "/api/community?proposal=",
      "/api/stances/export-against.csv?proposal=",
      "/api/stances/export-neutral.csv?proposal=",
      "/api/stances/export-approve.csv?proposal=",
      "/api/stats?proposal=",
      "/api/stance-history?limit=5&proposal=",
      "/api/stances/new?proposal=",
      "/api/stance-playback-sequence?proposal=",
    ]) {
      expect(await sameAsUnknown(page, "GET", (id) => path + id)).toEqual([400, "unknown_proposal"]);
    }
    // Writes still need a session first.
    expect((await probe(page, "POST", "/api/stance", { proposal: PAUSED, stance: "approve" }))[0]).toBe(401);
  });

  test("ordinary account: hidden; a stored preference stays untouched and cannot be changed", async ({ page }) => {
    const pausedRequests = await record(page);
    await mockOAuthLogin(page, { e2eUser: "pc_ordinary", path: "/" });
    await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    const xUserId = ((await fetchMe(page)).body as { x_user_id: string }).x_user_id;

    // An answer recorded while the comparison was public (seeded directly).
    const pool = new pg.Pool({ connectionString: dbUrl(), max: 1 });
    try {
      await pool.query(
        `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, $2, 'approve')
         ON CONFLICT (x_user_id, proposal_id) DO UPDATE SET stance = 'approve'`,
        [xUserId, PAUSED]
      );
      const before = await pool.query(
        `SELECT stance, updated_at FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2`,
        [xUserId, PAUSED]
      );

      await expectAbsentFromCatalog(page, true);
      await expectMenuWithoutPaused(page);
      await expectStaleBookmark(page, pausedRequests);

      expect(await sameAsUnknown(page, "GET", (id) => `/api/community?proposal=${id}`)).toEqual([400, "unknown_proposal"]);
      expect(await sameAsUnknown(page, "GET", (id) => `/api/stats?proposal=${id}`)).toEqual([400, "unknown_proposal"]);
      expect(
        await sameAsUnknown(page, "POST", () => "/api/stance", (id) => ({ proposal: id, stance: "neutral" }))
      ).toEqual([400, "unknown_proposal"]);
      expect(
        await sameAsUnknown(page, "DELETE", (id) => `/api/stance-explanation?proposal=${id}`, (id) => ({ proposal: id }))
      ).toEqual([400, "unknown_proposal"]);
      // Admin tools stay admin-only.
      expect((await probe(page, "POST", "/api/admin/stance", { proposal: PAUSED, handle: "x", stance: "approve" }))[0]).toBe(403);

      const after = await pool.query(
        `SELECT stance, updated_at FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2`,
        [xUserId, PAUSED]
      );
      expect(after.rows).toEqual(before.rows);
    } finally {
      await pool.query(`DELETE FROM user_proposal_stances WHERE x_user_id = $1 AND proposal_id = $2`, [xUserId, PAUSED]);
      await pool.end();
    }
  });

  test("admin: hidden too; admin writes for it are refused like an unknown id", async ({ page }) => {
    const pausedRequests = await record(page);
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/" });
    await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe("/");
    await dismissPrompt(page);
    await expectAbsentFromCatalog(page, true, true);
    await expectMenuWithoutPaused(page, true);
    await expectStaleBookmark(page, pausedRequests);
    expect(await sameAsUnknown(page, "GET", (id) => `/api/community?proposal=${id}`)).toEqual([400, "unknown_proposal"]);
    expect(await sameAsUnknown(page, "GET", (id) => `/api/stance-history?limit=5&proposal=${id}`)).toEqual([
      400,
      "unknown_proposal",
    ]);
    expect(
      await sameAsUnknown(page, "POST", () => "/api/admin/stance", (id) => ({ proposal: id, handle: "x", stance: "approve" }))
    ).toEqual([400, "unknown_proposal"]);
    // Admin actions themselves remain available on active galaxies.
    await page.goto("/");
    await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
    await expect(page.getByRole("menuitem", { name: "Set user position…" })).toBeVisible();
  });

  test("other questions keep their deep links and back/forward", async ({ page }) => {
    await page.goto("/bip/54");
    await expect(header(page)).toHaveText("BIP54", { timeout: 30_000 });
    await page.goto("/bip/110");
    await expect(header(page)).toHaveText("BIP110", { timeout: 30_000 });
    await page.goto("/");
    await expect(header(page)).toHaveText(HOME_TITLE, { timeout: 30_000 });
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/bip/110");
    await expect(header(page)).toHaveText("BIP110");
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/bip/54");
    await expect(header(page)).toHaveText("BIP54");
    await page.goForward();
    await page.goForward();
    await page.waitForURL((u) => u.pathname === "/");
    await expect(header(page)).toHaveText(HOME_TITLE);
  });
});
