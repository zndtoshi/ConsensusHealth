/**
 * Admin-only private draft against the real API, real built frontend and a
 * disposable Postgres (X OAuth mocked). Uses the strict-test-mode fixture seed
 * (E2E_PRIVATE_DRAFT_FIXTURE, server/src/proposalCatalog.ts) with server-held
 * wording: never a production seed.
 *
 * - Anonymous and ordinary sessions: a direct link never fetches or shows the
 *   draft; every protected route denies it; /api/me does not name it.
 * - The privileged editor discovers it (menu + private overview tile), opens the
 *   direct link, records a preference and sees preference wording/colours.
 * - Logout leaves the draft immediately and drops it from menu/overview.
 */
import type { Page, Request } from "@playwright/test";
import pg from "pg";
import { expect, test } from "./fixtures";
import { e2eHandleForUser, fetchMe, mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";

const DRAFT = "fixture-private-draft";
const DRAFT_PATH = `/topic/${DRAFT}`;
const TITLE = "Fixture draft question";
const PRIVATE_TEXT = /Fixture draft|fixture option|Fixture left|Fixture right|Fixture undecided|Fixture scope/i;
const dbUrl = () =>
  String(process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "");

/** Record a draft answer for an account directly in the disposable database. */
async function recordDraftAnswer(handle: string, stance: "against" | "neutral" | "approve"): Promise<string> {
  const pool = new pg.Pool({ connectionString: dbUrl(), max: 1 });
  try {
    const r = await pool.query(`SELECT x_user_id FROM community_users WHERE lower(handle) = lower($1) LIMIT 1`, [handle]);
    const id = String(r.rows[0]?.x_user_id || "");
    if (!id) throw new Error(`no account ${handle}`);
    await pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, $2, $3)
       ON CONFLICT (x_user_id, proposal_id) DO UPDATE SET stance = EXCLUDED.stance`,
      [id, DRAFT, stance]
    );
    return id;
  } finally {
    await pool.end();
  }
}

/** Raw /api/me reply from the page's own session (body + caching headers). */
async function rawMe(page: Page) {
  return page.evaluate(async () => {
    const r = await fetch("/api/me", { credentials: "include" });
    return { status: r.status, cacheControl: r.headers.get("cache-control"), vary: r.headers.get("vary"), body: await r.json() };
  });
}

/** Every key and value in local/session storage, as one string. */
async function storageDump(page: Page): Promise<string> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const st of [localStorage, sessionStorage]) {
      for (let i = 0; i < st.length; i += 1) {
        const k = st.key(i)!;
        out.push(`${k}=${st.getItem(k)}`);
      }
    }
    return out.join("\n");
  });
}

/** Simulate returning to the tab (focus revalidates the session). */
async function returnToTab(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

/**
 * Return to the tab and, in the SAME task as the focus event (before any
 * paint or network reply), capture what private content is still exposed.
 */
async function returnToTabAndSnapshot(page: Page) {
  return page.evaluate((title) => {
    window.dispatchEvent(new Event("focus"));
    const canvas = document.querySelector<HTMLCanvasElement>("canvas[style*='touch-action: none']");
    const list = document.querySelector('[role="listbox"][aria-label^="Avatars in "]');
    return {
      canvasVisibility: canvas ? getComputedStyle(canvas).visibility : "absent",
      canvasPointer: canvas ? getComputedStyle(canvas).pointerEvents : "absent",
      listOptions: list ? list.querySelectorAll('[role="option"]').length : 0,
      listLabel: list?.getAttribute("aria-label") || "",
      headerHasTitle: (document.querySelector(".galaxyHeaderNav__current")?.textContent || "").includes(title),
      bodyHasPrivate: /Fixture draft|fixture option|Fixture left|Fixture right|Fixture undecided/i.test(document.body.innerText),
      ownChip: Boolean(document.querySelector(".stanceSeg--solo")),
    };
  }, TITLE);
}

/** Hold /api/me replies: each request is answered by the server at once, but delivered on release. */
async function holdMe(page: Page) {
  const pending: Array<() => Promise<void>> = [];
  let seen = 0;
  await page.route("**/api/me", async (route) => {
    const response = await route.fetch();
    seen += 1;
    await new Promise<void>((resolve) => {
      pending.push(async () => {
        await route.fulfill({ response }).catch(() => undefined);
        resolve();
      });
    });
  });
  return {
    seen: () => seen,
    releaseAll: async () => {
      while (pending.length) await pending.shift()!();
    },
    releaseLatestFirst: async () => {
      while (pending.length) await pending.pop()!();
    },
    stop: () => page.unroute("**/api/me"),
  };
}

/** Owner on the draft with two members so the private scene has real content. */
async function ownerOnDraftWithMembers(page: Page, members: string[]) {
  for (const u of members) {
    await mockOAuthLogin(page, { e2eUser: u, path: "/bip/54" });
    await recordDraftAnswer(e2eHandleForUser(u), "neutral");
    await page.context().clearCookies();
  }
  await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: DRAFT_PATH });
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
  await dismissPrompt(page);
  await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
  const list = page.getByRole("listbox", { name: /^Avatars in / });
  for (const u of members) await expect(list).toContainText(e2eHandleForUser(u));
}

function expectPrivateHidden(snap: Awaited<ReturnType<typeof returnToTabAndSnapshot>>) {
  expect(snap.canvasVisibility).toBe("hidden");
  expect(snap.canvasPointer).toBe("none");
  expect(snap.listOptions).toBe(0);
  expect(snap.listLabel).not.toMatch(/Fixture/);
  expect(snap.headerHasTitle).toBe(false);
  expect(snap.bodyHasPrivate).toBe(false);
  expect(snap.ownChip).toBe(false);
}

/** Record every request that names the draft (query, path or body). */
function watchDraftRequests(page: Page): string[] {
  const hits: string[] = [];
  page.on("request", (req: Request) => {
    const url = req.url();
    if (url.includes(DRAFT) && !url.endsWith(DRAFT_PATH)) hits.push(url);
    const body = req.postData();
    if (body && body.includes(DRAFT)) hits.push(`${req.method()} ${url} ${body}`);
  });
  return hits;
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

async function openMenu(page: Page) {
  await page.locator(".galaxyHeaderNav__trigger").click();
  return page.getByRole("listbox", { name: "Proposals and questions" });
}

/** Every protected read and the write for the draft, from this page's session. */
async function protectedStatuses(page: Page) {
  return page.evaluate(async (draft) => {
    const paths = [
      `/api/community?proposal=${draft}`,
      `/api/stats?proposal=${draft}`,
      `/api/stance-history?proposal=${draft}&limit=5`,
      `/api/stance-playback-sequence?proposal=${draft}`,
      `/api/stances/new?proposal=${draft}&limit=5`,
      `/api/stances/export-approve.csv?proposal=${draft}`,
      `/api/community?proposal=${draft.toUpperCase()}`,
    ];
    const out: Record<string, number> = {};
    for (const p of paths) out[p] = (await fetch(p, { credentials: "include" })).status;
    const w = await fetch("/api/stance", {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ proposal: draft, stance: "approve" }),
    });
    out["POST /api/stance"] = w.status;
    return out;
  }, DRAFT);
}

test.describe("private comparison draft", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
    await skipNewStancesIntro(page);
  });

  test("anonymous direct link: no draft fetch, no flash, denied everywhere, absent from catalog/overview", async ({ page }) => {
    const hits = watchDraftRequests(page);
    const seenTitles: string[] = [];
    await page.exposeFunction("__chNoteTitle", (t: string) => seenTitles.push(t));
    await page.addInitScript(() => {
      // Record every header title the shell ever paints (a flash would show here).
      new MutationObserver(() => {
        const t = document.querySelector(".galaxyHeaderNav__current")?.textContent;
        if (t) (window as unknown as { __chNoteTitle: (t: string) => void }).__chNoteTitle(t);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });

    await page.goto(DRAFT_PATH);
    await expect(page.locator(".galaxyHeaderNav__current")).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    expect(seenTitles.filter((t) => PRIVATE_TEXT.test(t))).toEqual([]);

    const listbox = await openMenu(page);
    await expect(listbox.getByRole("option")).not.toHaveCount(0);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
    await page.keyboard.press("Escape");
    // The app itself never asked for the draft (the probes below are explicit).
    expect(hits).toEqual([]);

    const catalog = await page.request.get("/api/proposals");
    expect(catalog.headers()["cache-control"]).toBe("private, no-store");
    expect(String(catalog.headers()["vary"])).toMatch(/Cookie/i);
    const items = ((await catalog.json()) as { items: Array<{ id: string }> }).items;
    expect(items.map((i) => i.id)).not.toContain(DRAFT);
    expect(JSON.stringify(items)).not.toMatch(PRIVATE_TEXT);

    const statuses = await protectedStatuses(page);
    expect(statuses["POST /api/stance"]).toBe(401);
    for (const [path, status] of Object.entries(statuses)) {
      if (path.startsWith("/api/")) expect(status, path).toBe(403);
    }

    await page.goto("/overview");
    await expect(page.getByRole("region", { name: "Consensus Overview" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Private drafts")).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    const overview = await page.request.get("/api/consensus-overview");
    expect(JSON.stringify(await overview.json())).not.toContain(DRAFT);
  });

  test("ordinary signed-in account: no discovery, no /api/me key, every protected route denied", async ({ page }) => {
    const user = "pd_ordinary_viewer";
    const appHits = watchDraftRequests(page);
    await mockOAuthLogin(page, { e2eUser: user, path: DRAFT_PATH });
    await expect(page.getByRole("button", { name: `Account menu for @${e2eHandleForUser(user)}` })).toBeVisible();
    await dismissPrompt(page);
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.locator(".galaxyHeaderNav__current")).not.toHaveText(TITLE);
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    expect(appHits).toEqual([]);

    // Even with a draft answer recorded for this account (as the editor's tool
    // would), its own /api/me never names the draft, and is never cached.
    await recordDraftAnswer(e2eHandleForUser(user), "approve");
    const me = await rawMe(page);
    expect(me.status).toBe(200);
    expect(me.cacheControl).toBe("private, no-store");
    expect(String(me.vary)).toMatch(/Cookie/i);
    const body = me.body as { proposal_stances?: Record<string, unknown>; proposal_explanations?: Record<string, unknown> };
    expect(Object.keys(body.proposal_stances || {}).length).toBeGreaterThan(0);
    expect(Object.keys(body.proposal_stances || {})).not.toContain(DRAFT);
    expect(Object.keys(body.proposal_explanations || {})).not.toContain(DRAFT);
    expect(JSON.stringify(body)).not.toContain(DRAFT);
    // Anonymous /api/me is null and equally uncached.
    const anon = await page.request.get("/api/me", { headers: { cookie: "" } });
    expect(anon.headers()["cache-control"]).toBe("private, no-store");

    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
    await page.keyboard.press("Escape");

    const statuses = await protectedStatuses(page);
    for (const [path, status] of Object.entries(statuses)) expect(status, path).toBe(403);
  });

  for (const viewport of [
    { width: 1280, height: 900, name: "desktop" },
    { width: 390, height: 844, name: "mobile" },
  ]) {
    test(`editor: direct link, menu + private tile, preference picker and recorded preference (${viewport.name})`, async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: DRAFT_PATH });
      await expect(page.getByRole("button", { name: "Account menu for @zndtoshi" })).toBeVisible();

      // The direct link resolves from the server catalog to the draft itself.
      await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`${DRAFT_PATH}$`));

      // The picker asks for a preference with three recorded answers. It opens by
      // itself on a first visit; with an answer already recorded (the other
      // viewport's run), it opens from the toolbar chip.
      const dialog = stanceChoiceDialog(page);
      await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
      if (!(await dialog.isVisible().catch(() => false))) {
        await page.locator(".stanceSeg--solo").first().click();
      }
      await expect(dialog).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByRole("heading", { name: /Choose your preference|Change your preference/ })).toBeVisible();
      await expect(dialog).toContainText("Which fixture option do you prefer?");
      const options = dialog.getByRole("group", { name: "Answer options" }).getByRole("button");
      await expect(options).toHaveText(["Fixture left", "Fixture undecided", "Fixture right"]);
      await expect(dialog).not.toContainText(/\b(Approve|Against|Neutral|Both)\b/);
      // Equal-sized options, each with its own impartial accent, no red/green.
      const boxes = await options.evaluateAll((els) =>
        els.map((el) => {
          const r = el.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), color: getComputedStyle(el).color };
        })
      );
      expect(new Set(boxes.map((b) => b.h)).size).toBe(1);
      expect(Math.abs(boxes[0]!.w - boxes[2]!.w)).toBeLessThanOrEqual(1);
      expect(new Set(boxes.map((b) => b.color)).size).toBe(3);
      for (const b of boxes) expect(b.color).not.toMatch(/rgb\((239, 68, 68|34, 197, 94|220, 38, 38)\)/);
      // Marks for the two drafts only: nothing for the centre answer.
      await expect(options.nth(0).locator("svg[data-mark='hash-stone']")).toHaveCount(1);
      await expect(options.nth(1).locator("svg")).toHaveCount(0);
      await expect(options.nth(2).locator("svg[data-mark='waymarker']")).toHaveCount(1);

      // Sourced info card: shared paragraph, paired headings, the two sources only.
      await dialog.getByText("About this question").click();
      await expect(dialog.locator(".proposalContext__pairItem")).toHaveCount(2);
      await expect(dialog.locator(".proposalContext__pairHeading")).toHaveText(["Fixture left", "Fixture right"]);
      await expect(dialog.locator(".proposalContext__scope")).toContainText("Fixture scope");
      const hrefs = await dialog.locator(".proposalContext__sources a").evaluateAll((as) =>
        as.map((a) => (a as HTMLAnchorElement).href)
      );
      expect(hrefs).toEqual(["https://example.org/fixture"]);

      const meBefore = (await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> };
      const otherBefore = Object.fromEntries(
        Object.entries(meBefore.proposal_stances || {}).filter(([id]) => id !== DRAFT)
      );

      // Saving is exercised once (desktop): E2E caps each account at
      // E2E_STANCE_WRITE_MAX=3 writes per window, exactly the three answers.
      if (viewport.name === "desktop") {
        // Keyboard: pick the centre answer explicitly, then save it.
        await options.nth(1).focus();
        await page.keyboard.press("Enter");
        await expect(options.nth(1)).toHaveAttribute("aria-pressed", "true");
        await dialog.getByRole("button", { name: "Save", exact: true }).click();
        await expect(dialog).toHaveCount(0, { timeout: 15_000 });
        await expect
          .poll(async () => ((await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> }).proposal_stances?.[DRAFT])
          .toBe("neutral");
        const chip = page.locator(".stanceSeg--solo");
        await expect(chip).toHaveText("Fixture undecided");
        await expect(chip).toHaveClass(/stanceSeg--silver/);

        // The owner can change to each draft answer in turn (all three recorded).
        for (const [label, api, chipClass] of [
          ["Fixture left", "against", /stanceSeg--periwinkle/],
          ["Fixture right", "approve", /stanceSeg--teal/],
        ] as const) {
          await chip.click();
          await expect(dialog).toBeVisible({ timeout: 15_000 });
          await expect(dialog.getByRole("heading", { name: "Change your preference" })).toBeVisible();
          await options.filter({ hasText: label }).click();
          await expect(options.filter({ hasText: label })).toHaveAttribute("aria-pressed", "true");
          await dialog.getByRole("button", { name: "Save", exact: true }).click();
          await expect(dialog).toHaveCount(0, { timeout: 15_000 });
          await expect
            .poll(async () => ((await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> }).proposal_stances?.[DRAFT])
            .toBe(api);
          await expect(chip).toHaveText(label);
          await expect(chip).toHaveClass(chipClass);
        }
        const history = await page.evaluate(
          async (d) => (await (await fetch(`/api/stance-history?proposal=${d}&limit=50`, { credentials: "include" })).json()) as { items: Array<{ handle: string; new_stance: string }> },
          DRAFT
        );
        expect(history.items.filter((i) => i.handle === "zndtoshi").map((i) => i.new_stance)).toEqual(["approve"]);

        // Every other galaxy's answer for this account is unchanged by the draft answer.
        const meAfter = (await fetchMe(page)).body as { proposal_stances?: Record<string, unknown> };
        expect(
          Object.fromEntries(Object.entries(meAfter.proposal_stances || {}).filter(([id]) => id !== DRAFT))
        ).toEqual(otherBefore);

      } else {
        await expect(options.nth(1)).toBeEnabled();
        await dialog.getByRole("button", { name: /^(Not now|Keep current preference)$/ }).click();
        await expect(dialog).toHaveCount(0, { timeout: 15_000 });
      }

      // Discovery: menu option with marks and preview status; private overview tile.
      const listbox = await openMenu(page);
      const option = listbox.getByRole("option", { name: new RegExp(TITLE.replace("?", "\\?")) });
      await expect(option).toBeVisible();
      await expect(option).toContainText("ADMIN PREVIEW");
      await expect(option.locator(".proposalMarkPair svg")).toHaveCount(2);
      await listbox.getByRole("option", { name: /All proposals/ }).click();
      await expect(page.getByRole("region", { name: "Consensus Overview" })).toBeVisible({ timeout: 30_000 });
      const tile = page.getByRole("button", { name: new RegExp(`^Enter private draft ${TITLE.replace("?", "\\?")}`) });
      await expect(tile).toBeVisible();
      await expect(tile).toContainText(
        viewport.name === "desktop" ? "Your preference: Fixture right" : /Your preference: (Fixture left|Fixture undecided|Fixture right|Not chosen)/
      );
      await expect(tile).toContainText("not included in public totals");
      // Public aggregates still exclude it.
      const overview = await page.request.get("/api/consensus-overview");
      expect(JSON.stringify(await overview.json())).not.toContain(DRAFT);
      await tile.click();
      await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`${DRAFT_PATH}$`));
    });
  }

  test("editor logout leaves the draft at once and drops it from menu and overview", async ({ page }) => {
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: DRAFT_PATH });
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });

    const afterLogout: string[] = [];
    let loggedOut = false;
    page.on("request", (req) => {
      if (loggedOut && req.url().includes(DRAFT)) afterLogout.push(req.url());
    });
    await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
    loggedOut = true;
    await page.getByRole("menuitem", { name: /Log out/ }).click();
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".galaxyHeaderNav__current")).not.toHaveText(TITLE);
    await expect(page).not.toHaveURL(new RegExp(DRAFT));
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);

    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
    await listbox.getByRole("option", { name: /All proposals/ }).click();
    await expect(page.getByRole("region", { name: "Consensus Overview" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Private drafts")).toHaveCount(0);

    // Back/forward to the old address cannot reopen it for the signed-out session.
    await page.goBack();
    await page.goBack();
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    expect(afterLogout).toEqual([]);
  });

  test("private graph and its participants never reach browser storage", async ({ page }) => {
    // Two members: a one-account roster counts as a layout-cache hit and would
    // never settle/save, which would make this check vacuous.
    const user = "pd_storage_member";
    const user2 = "pd_storage_member_b";
    for (const [u, st] of [[user, "against"], [user2, "approve"]] as const) {
      await mockOAuthLogin(page, { e2eUser: u, path: "/bip/54" });
      await recordDraftAnswer(e2eHandleForUser(u), st);
      await page.context().clearCookies();
    }
    // BIP110 starts from its seeded public roster, so its layout settles and is cached.
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/bip/110" });
    await dismissPrompt(page);
    // Non-vacuous: a public galaxy does write the global layout cache in this session.
    const layoutStamp = () =>
      page.evaluate(() => {
        const raw = localStorage.getItem("consensushealth:layout:v3");
        return raw ? (JSON.parse(raw) as { ts: number; pos: Record<string, unknown> }) : null;
      });
    await expect.poll(async () => (await layoutStamp())?.ts ?? 0, { timeout: 30_000 }).toBeGreaterThan(0);
    const publicStamp = (await layoutStamp())!;

    const listbox = await openMenu(page);
    await listbox.getByRole("option", { name: new RegExp(TITLE.replace("?", "\\?")) }).click();
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("listbox", { name: /^Avatars in / })).toContainText(e2eHandleForUser(user));
    // Negative check over the settle window: the cache keeps the public layout.
    await page.waitForTimeout(2500);
    expect((await layoutStamp())?.ts).toBe(publicStamp.ts);
    const dump = await storageDump(page);
    expect(dump).not.toContain(DRAFT);
    expect(dump.toLowerCase()).not.toContain(e2eHandleForUser(user).toLowerCase());
    expect(dump.toLowerCase()).not.toContain(e2eHandleForUser(user2).toLowerCase());
  });

  test("cross-tab logout: returning to a draft tab leaves it and forgets the draft", async ({ page, context }) => {
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: DRAFT_PATH });
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    // Another tab of the same browser logs out.
    const other = await context.newPage();
    await other.goto("/bip/54");
    const out = await other.evaluate(async () => (await fetch("/auth/logout", { method: "POST", credentials: "include" })).status);
    expect(out).toBeLessThan(400);
    await other.close();
    await page.bringToFront();
    await returnToTab(page);
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".galaxyHeaderNav__current")).not.toHaveText(TITLE);
    await expect(page).not.toHaveURL(new RegExp(DRAFT));
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
  });

  test("a failed /api/me on return hides the draft at once (stale catalog never trusted)", async ({ page }) => {
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: DRAFT_PATH });
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 30_000 });
    await dismissPrompt(page);
    await page.route("**/api/me", (route) => route.fulfill({ status: 503, body: "{}" }));
    await returnToTab(page);
    await expect(page.locator(".galaxyHeaderNav__current")).not.toHaveText(TITLE, { timeout: 20_000 });
    await expect(page).not.toHaveURL(new RegExp(DRAFT));
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
  });

  test("a delayed draft roster reply after logout is discarded", async ({ page }) => {
    const user = "pd_delayed_member";
    await mockOAuthLogin(page, { e2eUser: user, path: "/bip/54" });
    await recordDraftAnswer(e2eHandleForUser(user), "approve");
    await page.context().clearCookies();
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/bip/54" });
    await dismissPrompt(page);
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 30_000 });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    let held = 0;
    let authorizedStatus = 0;
    await page.route(new RegExp(`/api/community\\?proposal=${DRAFT}`), async (route) => {
      // The request reaches the server while the owner is signed in and is
      // answered (authorized); only its DELIVERY to the page is held.
      const response = await route.fetch();
      authorizedStatus = response.status();
      held += 1;
      await gate;
      await route.fulfill({ response }).catch(() => undefined);
    });
    const listbox = await openMenu(page);
    await listbox.getByRole("option", { name: new RegExp(TITLE.replace("?", "\\?")) }).click();
    await expect.poll(() => held).toBeGreaterThan(0);
    expect(authorizedStatus).toBe(200);
    await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
    await page.getByRole("menuitem", { name: /Log out/ }).click();
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
    release();
    await expect(page.getByTestId("galaxy-loading")).toHaveCount(0, { timeout: 20_000 });
    await page.waitForTimeout(1000);
    await expect(page.locator(".galaxyHeaderNav__current")).not.toHaveText(TITLE);
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    await expect(page.getByRole("listbox", { name: /^Avatars in / })).not.toContainText(e2eHandleForUser(user));
  });

  test("held return check after another tab signs out: private view hidden at once, then left", async ({ page, context }) => {
    await ownerOnDraftWithMembers(page, ["pd_held_a", "pd_held_b"]);
    const other = await context.newPage();
    await other.goto("/bip/54");
    expect(await other.evaluate(async () => (await fetch("/auth/logout", { method: "POST", credentials: "include" })).status)).toBeLessThan(400);
    await other.close();
    const me = await holdMe(page);
    expectPrivateHidden(await returnToTabAndSnapshot(page));
    await expect.poll(() => me.seen()).toBe(1);
    // Still pending: nothing private, nothing interactive, no picker or menu entry.
    await page.waitForTimeout(500);
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    await expect(page.getByRole("listbox", { name: /^Avatars in / }).getByRole("option")).toHaveCount(0);
    await expect(stanceChoiceDialog(page)).toHaveCount(0);
    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
    await page.keyboard.press("Escape");
    await me.releaseAll();
    await me.stop();
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
    await expect(page).not.toHaveURL(new RegExp(DRAFT));
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
  });

  test("valid return check: hidden while pending, owner keeps the draft route and content", async ({ page }) => {
    await ownerOnDraftWithMembers(page, ["pd_valid_a", "pd_valid_b"]);
    const me = await holdMe(page);
    expectPrivateHidden(await returnToTabAndSnapshot(page));
    await expect.poll(() => me.seen()).toBe(1);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(new RegExp(`${DRAFT_PATH}$`));
    await me.releaseAll();
    await me.stop();
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(TITLE, { timeout: 20_000 });
    await expect(page).toHaveURL(new RegExp(`${DRAFT_PATH}$`));
    const list = page.getByRole("listbox", { name: /^Avatars in / });
    await expect(list).toContainText(e2eHandleForUser("pd_valid_a"));
    await expect(list).toContainText(e2eHandleForUser("pd_valid_b"));
    await expect(page.locator("canvas[style*='touch-action: none']")).toHaveCSS("visibility", "visible");
    await expect(page.locator("canvas[style*='touch-action: none']")).toHaveCSS("pointer-events", "auto");
  });

  test("an older owner /api/me reply arriving after a newer signed-out reply cannot restore the draft", async ({ page, context }) => {
    await ownerOnDraftWithMembers(page, ["pd_race_a", "pd_race_b"]);
    const me = await holdMe(page);
    // 1st check: answered by the server while the owner is still signed in; delivery held.
    await returnToTab(page);
    await expect.poll(() => me.seen()).toBe(1);
    // Another tab signs out; a 2nd (newer) check is answered "signed out".
    const other = await context.newPage();
    await other.goto("/bip/54");
    expect(await other.evaluate(async () => (await fetch("/auth/logout", { method: "POST", credentials: "include" })).status)).toBeLessThan(400);
    await other.close();
    await page.waitForTimeout(1100); // past the return-check throttle
    await returnToTab(page);
    await expect.poll(() => me.seen()).toBe(2);
    // Deliver the newer (signed-out) reply first, then the older owner reply.
    await me.releaseLatestFirst();
    await me.stop();
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    await expect(page.getByRole("button", { name: /Login with/i })).toBeVisible();
    await expect(page).not.toHaveURL(new RegExp(DRAFT));
    await expect(page.locator("body")).not.toContainText(PRIVATE_TEXT);
    const listbox = await openMenu(page);
    await expect(listbox).not.toContainText(PRIVATE_TEXT);
  });
});
