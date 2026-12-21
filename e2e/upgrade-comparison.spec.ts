/**
 * Published homepage question "Hashstone or Waystone?" against the real API,
 * real built frontend and a disposable Postgres (X OAuth mocked).
 *
 * - `/` shows it for anonymous, ordinary and admin visitors, including a slow
 *   startup, with no flash of another galaxy and no redirect.
 * - It is public: catalog, overview, roster and statistics are readable signed
 *   out; writes still need a session; ordinary accounts answer it.
 * - Neutral preference presentation: Hashstone / No preference yet / Waystone,
 *   marks on the two drafts only, sourced info card.
 * - Admin-only actions stay admin-only; other questions keep their deep links.
 */
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { e2eHandleForUser, fetchMe, mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";

const HOME = "hashstone-waystone";
const TITLE = "Hashstone or Waystone?";
const QUESTION = "Which Bitcoin signature upgrade do you prefer?";
const SOURCES = [
  "https://hashstone.org/",
  "https://delvingbitcoin.org/t/waystone-bitcoin-cryptography-upgrade-proposal/3789",
  "https://x.com/jamesob/status/2134370897813196885",
  "https://x.com/benthecarman/status/2134377476717785493",
  "https://x.com/TheBlueMatt/status/2133687846263492832",
  "https://x.com/darosior/status/2133693412654170486",
];

test.beforeEach(async ({ page }) => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
  await skipNewStancesIntro(page);
});

/** Every galaxy header title shown and every document title, from the first paint. */
async function recordTitles(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __titles: { headers: string[]; docs: string[]; overview: boolean } };
    w.__titles = { headers: [], docs: [], overview: false };
    const check = () => {
      const t = document.querySelector(".galaxyHeaderNav__current")?.textContent?.trim();
      if (t && !w.__titles.headers.includes(t)) w.__titles.headers.push(t);
      if (document.title && !w.__titles.docs.includes(document.title)) w.__titles.docs.push(document.title);
      if (document.querySelector(".consensusOverview")) w.__titles.overview = true;
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, characterData: true });
  });
}

async function titles(page: Page) {
  return page.evaluate(
    () => (window as unknown as { __titles: { headers: string[]; docs: string[]; overview: boolean } }).__titles
  );
}

const header = (page: Page) => page.locator(".galaxyHeaderNav__current");

async function openMenu(page: Page) {
  await page.locator(".galaxyHeaderNav__trigger").click();
  return page.getByRole("listbox", { name: "Proposals and questions" });
}

async function openPicker(page: Page) {
  const dialog = stanceChoiceDialog(page);
  await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
  if (!(await dialog.isVisible().catch(() => false))) {
    await page.locator(".stanceSeg--solo").first().click();
  }
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  return dialog;
}

test.describe("homepage: Hashstone or Waystone?", () => {
  for (const vp of [
    { name: "desktop", width: 1280, height: 800 },
    { name: "mobile", width: 390, height: 844 },
  ]) {
    test(`anonymous / on a slow startup shows only this question, no redirect (${vp.name})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await recordTitles(page);
      // Slow catalog and roster: the startup fallback must already name this question.
      await page.route("**/api/proposals", async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      await page.route(new RegExp(`/api/community\\?proposal=${HOME}`), async (route) => {
        await new Promise((r) => setTimeout(r, 1500));
        await route.continue();
      });
      await page.goto("/");
      await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
      await expect(page.locator(".galaxyHeaderNav__description")).toHaveText(QUESTION);
      await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
      expect(new URL(page.url()).pathname).toBe("/");
      await expect(page).toHaveTitle(`Consensus Health · ${TITLE}`);
      const seen = await titles(page);
      expect(seen.headers).toEqual([TITLE]);
      expect(seen.overview).toBe(false);
      expect(seen.docs.filter((d) => /Coin freeze|BIP/.test(d))).toEqual([]);
      expect((await fetchMe(page)).body).toBeNull();

      await page.unrouteAll();
      await page.reload();
      await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
      expect(new URL(page.url()).pathname).toBe("/");
      expect((await titles(page)).headers).toEqual([TITLE]);

      // Public info card: shared paragraph, paired headings with marks, the two sources.
      const toggle = page.locator(".galaxyHeaderNav__topicInfoToggle");
      await expect(toggle).toHaveAttribute("aria-label", `About this question: ${TITLE}`);
      await toggle.click();
      const panel = page.locator(".galaxyHeaderNav__topicInfoPanel");
      await expect(panel).toBeVisible();
      await expect(panel.locator(".proposalContext__pairHeading")).toHaveText(["Hashstone", "Waystone"]);
      await expect(panel.locator(".proposalContext__pairHeading svg[data-mark]")).toHaveCount(2);
      await expect(panel.locator(".proposalContext__scope")).toContainText("P2MR");
      expect(
        await panel.locator(".proposalContext__sources a").evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).href))
      ).toEqual(SOURCES);
      await expect(panel).not.toContainText(/\b(Approve|Against|Both)\b/);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("anonymous: public catalog, overview, roster and stats; writes need a session", async ({ page }) => {
    await page.goto("/");
    await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
    const out = await page.evaluate(async (id) => {
      const catalog = await (await fetch("/api/proposals")).json();
      const overview = await (await fetch("/api/consensus-overview")).json();
      const community = await fetch(`/api/community?proposal=${id}`);
      const stats = await fetch(`/api/stats?proposal=${id}`);
      const history = await fetch(`/api/stance-history?proposal=${id}&limit=5`);
      const write = await fetch("/api/stance", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposal: id, stance: "approve" }),
      });
      return {
        first: catalog.items?.[0],
        overviewIds: overview.ongoing_proposal_ids,
        community: community.status,
        stats: stats.status,
        history: history.status,
        write: write.status,
      };
    }, HOME);
    expect(out.first).toMatchObject({ id: HOME, admin_only: false, status: "ongoing", order: 0 });
    expect(out.first.presentation?.labels?.neutral?.full).toBe("No preference yet");
    expect(out.overviewIds).toContain(HOME);
    expect([out.community, out.stats, out.history]).toEqual([200, 200, 200]);
    expect(out.write).toBe(401);

    // Menu: listed first among the questions, as an ordinary public entry.
    const listbox = await openMenu(page);
    const option = listbox.getByRole("option", { name: /Hashstone or Waystone\?/ });
    await expect(option).toBeVisible();
    await expect(option).not.toContainText("ADMIN PREVIEW");
    await expect(option.locator(".proposalMarkPair svg")).toHaveCount(2);
    const texts = await listbox.getByRole("option").evaluateAll((els) => els.map((e) => e.querySelector("strong")?.textContent));
    expect(texts.slice(0, 3)).toEqual(["All proposals", TITLE, "Coin freeze"]);
    await listbox.getByRole("option", { name: /All proposals/ }).click();

    // Overview: an ordinary public tile (no private section).
    const overview = page.getByRole("region", { name: "Consensus Overview" });
    await expect(overview).toBeVisible({ timeout: 30_000 });
    await expect(overview.locator(".consensusOverviewCard").first()).toContainText(TITLE);
    await expect(page.getByText("PRIVATE DRAFT")).toHaveCount(0);
    await overview.locator(".consensusOverviewCard").first().click();
    await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe(`/topic/${HOME}`);
  });

  test("ordinary account on /: neutral preference picker, records and changes a preference", async ({ page }) => {
    const user = "uc_ordinary";
    await mockOAuthLogin(page, { e2eUser: user, path: "/" });
    await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
    const dialog = await openPicker(page);
    await expect(dialog.getByRole("heading", { name: "Choose your preference" })).toBeVisible();
    await expect(dialog).toContainText(QUESTION);
    const options = dialog.getByRole("group", { name: "Answer options" }).getByRole("button");
    await expect(options).toHaveText(["Hashstone", "No preference yet", "Waystone"]);
    await expect(dialog).not.toContainText(/\b(Approve|Against|Neutral|Both)\b/);
    await expect(options.nth(0).locator("svg[data-mark='hash-stone']")).toHaveCount(1);
    await expect(options.nth(1).locator("svg")).toHaveCount(0);
    await expect(options.nth(2).locator("svg[data-mark='waymarker']")).toHaveCount(1);
    for (const o of await options.all()) await expect(o).toHaveAttribute("aria-pressed", "false");
    const colors = await options.evaluateAll((els) => els.map((el) => getComputedStyle(el).color));
    expect(new Set(colors).size).toBe(3);
    for (const c of colors) expect(c).not.toMatch(/rgb\((239, 68, 68|34, 197, 94|220, 38, 38)\)/);

    // Keyboard: the explicit centre answer is a recorded preference.
    await options.nth(1).focus();
    await page.keyboard.press("Enter");
    await expect(options.nth(1)).toHaveAttribute("aria-pressed", "true");
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect
      .poll(async () => ((await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> }).proposal_stances?.[HOME])
      .toBe("neutral");
    const chip = page.locator(".stanceSeg--solo");
    await expect(chip).toHaveText("No preference yet");
    await expect(chip).toHaveClass(/stanceSeg--silver/);

    // Change to Waystone.
    await chip.click();
    await expect(dialog.getByRole("heading", { name: "Change your preference" })).toBeVisible({ timeout: 15_000 });
    await options.filter({ hasText: "Waystone" }).click();
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toHaveCount(0, { timeout: 15_000 });
    await expect
      .poll(async () => ((await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> }).proposal_stances?.[HOME])
      .toBe("approve");
    await expect(chip).toHaveText("Waystone");
    await expect(chip).toHaveClass(/stanceSeg--teal/);
    await page.reload();
    await expect(page.locator(".stanceSeg--solo")).toHaveText("Waystone", { timeout: 30_000 });

    // Public roster and history (read signed out) carry the answer.
    const handle = e2eHandleForUser(user);
    const pub = await page.request.get(`/api/community?proposal=${HOME}`, { headers: { cookie: "" } });
    expect(pub.status()).toBe(200);
    const row = ((await pub.json()).accounts as Array<{ handle: string; stance: string }>).find((a) => a.handle === handle);
    expect(row?.stance).toBe("approve");
    const hist = await page.evaluate(
      async (id) => (await (await fetch(`/api/stance-history?proposal=${id}&limit=50`)).json()) as { items: Array<{ handle: string; new_stance: string }> },
      HOME
    );
    expect(hist.items.filter((i) => i.handle === handle).map((i) => i.new_stance)).toEqual(["approve"]);
    // Admin actions are not available to an ordinary account.
    await page.getByRole("button", { name: `Account menu for @${handle}` }).click();
    await expect(page.getByRole("menuitem", { name: "Set user position…" })).toHaveCount(0);
  });

  test("admin on /: same homepage, admin-only actions remain", async ({ page }) => {
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/" });
    await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe("/");
    const dialog = stanceChoiceDialog(page);
    if (await dialog.isVisible().catch(() => false)) {
      await dialog.getByRole("button", { name: /^(Not now|Keep current preference)$/ }).click();
    }
    await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
    await expect(page.getByRole("menuitem", { name: "Set user position…" })).toBeVisible();
  });

  test("other questions keep their deep links and back/forward", async ({ page }) => {
    await page.goto("/topic/quantum-freeze");
    await expect(header(page)).toHaveText("Coin freeze", { timeout: 30_000 });
    expect(new URL(page.url()).pathname).toBe("/topic/quantum-freeze");
    await page.goto("/bip/110");
    await expect(header(page)).toHaveText("BIP110", { timeout: 30_000 });
    await page.goto("/");
    await expect(header(page)).toHaveText(TITLE, { timeout: 30_000 });
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/bip/110");
    await expect(header(page)).toHaveText("BIP110");
    await page.goBack();
    await page.waitForURL((u) => u.pathname === "/topic/quantum-freeze");
    await expect(header(page)).toHaveText("Coin freeze");
    await page.goForward();
    await page.goForward();
    await page.waitForURL((u) => u.pathname === "/");
    await expect(header(page)).toHaveText(TITLE);
  });
});
