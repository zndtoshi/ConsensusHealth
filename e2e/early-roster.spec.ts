/**
 * Early startup roster (utils/earlyRoster): one credentialless public request
 * overlaps /api/me + catalog, but its copy is only ever shown after ONE
 * conditional request to the real server confirms it is the current
 * representation (304). A changed roster (200), an early request still in
 * flight, a failed /api/me or a non-galaxy route never show the early copy.
 *
 * The early (cookie-less) request is answered by a route mock so it can carry a
 * sentinel account standing for pre-removal data; every credentialed request
 * goes to the real server. The sentinel must never reach the DOM or request a
 * portrait — not in the first frame and not once settled.
 */
import type { Page, Request } from "@playwright/test";
import { expect, test } from "./fixtures";
import { skipNewStancesIntro } from "./helpers";

const GHOST = "ghost_sentinel";

type Seen = { early: number; conditional: Array<{ status: number }>; plain: number; ghostRequest: boolean };

/** A cookie the app's credentialed requests carry and the early request cannot. */
async function addProbeCookie(page: Page) {
  const origin = new URL(test.info().project.use.baseURL ?? "http://127.0.0.1:8787").origin;
  await page.context().addCookies([{ name: "ch_probe", value: "1", url: origin }]);
}

async function arm(page: Page, opts: { earlyBody: (real: { body: unknown[]; etag: string }) => { body: unknown[]; etag: string }; earlyDelayMs: number; meDelayMs?: number; meStatus?: number }) {
  await skipNewStancesIntro(page);
  // The real current representation of BIP110 (before the probe cookie exists).
  const realRes = await page.request.get("/api/community?proposal=bip110");
  const real = { body: (await realRes.json()) as unknown[], etag: realRes.headers()["etag"]! };
  await addProbeCookie(page);
  expect(real.etag, "server sends a validator").toMatch(/^"r-/);
  const early = opts.earlyBody(real);

  const seen: Seen = { early: 0, conditional: [], plain: 0, ghostRequest: false };
  await page.addInitScript((ghost) => {
    (window as unknown as { __ghostSeen: boolean }).__ghostSeen = false;
    const check = () => {
      if (document.documentElement.innerHTML.includes(ghost)) (window as unknown as { __ghostSeen: boolean }).__ghostSeen = true;
    };
    new MutationObserver(check).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  }, GHOST);
  page.on("request", (r: Request) => {
    if (r.url().includes(GHOST)) seen.ghostRequest = true;
  });
  await page.route(/\/api\/community\?proposal=bip110$/, async (route) => {
    const headers = await route.request().allHeaders();
    if (!headers["cookie"]) {
      seen.early += 1;
      await new Promise((r) => setTimeout(r, opts.earlyDelayMs));
      await route
        .fulfill({ status: 200, headers: { "content-type": "application/json", etag: early.etag, "cache-control": "private, no-store" }, body: JSON.stringify(early.body) })
        .catch(() => {}); // aborted by the app
      return;
    }
    if (headers["if-none-match"]) {
      const res = await route.fetch();
      seen.conditional.push({ status: res.status() });
      await route.fulfill({ response: res });
      return;
    }
    seen.plain += 1;
    await route.continue();
  });
  if (opts.meDelayMs || opts.meStatus) {
    await page.route(/\/api\/me$/, async (route) => {
      if (opts.meDelayMs) await new Promise((r) => setTimeout(r, opts.meDelayMs));
      if (opts.meStatus) await route.fulfill({ status: opts.meStatus, body: "{}" });
      else await route.continue();
    });
  }
  return { seen, real };
}

const options = (page: Page) => page.getByRole("listbox", { name: /^Avatars in / }).getByRole("option");
const ghostSeen = (page: Page) => page.evaluate(() => (window as unknown as { __ghostSeen: boolean }).__ghostSeen);
const withGhost = (real: { body: unknown[] }) => [
  ...real.body,
  { x_user_id: "7999999999999999999", handle: GHOST, name: "Removed meanwhile", followers_count: 99_999_999, stance: "approve", avatar_path: `/avatars/${GHOST}.jpg` },
];

test.describe("early public roster", () => {
  test("unchanged: the early copy is used after the server answers 304 to its validator", async ({ page }) => {
    const { seen, real } = await arm(page, { earlyBody: (r) => r, earlyDelayMs: 0, meDelayMs: 400 });
    await page.goto("/bip/110");
    await expect(options(page)).toHaveCount(real.body.length, { timeout: 20_000 });
    expect(seen.early).toBe(1);
    expect(seen.conditional).toEqual([{ status: 304 }]);
    expect(seen.plain, "no second full download").toBe(0);
  });

  test("delayed delivery of pre-removal data, then /api/me + catalog: server says 200, sentinel never shown", async ({ page }) => {
    const { seen, real } = await arm(page, {
      earlyBody: (r) => ({ body: withGhost(r), etag: '"r-pre-removal"' }),
      earlyDelayMs: 500, // the body arrives late…
      meDelayMs: 1200, // …but before identity/catalog resolve
    });
    await page.goto("/bip/110");
    await expect(options(page)).toHaveCount(real.body.length, { timeout: 20_000 });
    expect(seen.early).toBe(1);
    expect(seen.conditional).toEqual([{ status: 200 }]);
    await page.waitForTimeout(500);
    expect(await ghostSeen(page), "sentinel never in the DOM").toBe(false);
    expect(seen.ghostRequest, "sentinel portrait never requested").toBe(false);
  });

  test("short delay: early body delivered just before the gate is still validated (no sentinel)", async ({ page }) => {
    const { seen, real } = await arm(page, {
      earlyBody: (r) => ({ body: withGhost(r), etag: '"r-pre-removal"' }),
      earlyDelayMs: 0,
      meDelayMs: 100,
    });
    await page.goto("/bip/110");
    await expect(options(page)).toHaveCount(real.body.length, { timeout: 20_000 });
    expect(seen.conditional).toEqual([{ status: 200 }]);
    expect(await ghostSeen(page)).toBe(false);
  });

  test("still in flight when access resolves: aborted, the normal load runs at once (no waiting)", async ({ page }) => {
    const { seen, real } = await arm(page, { earlyBody: (r) => ({ body: withGhost(r), etag: '"r-x"' }), earlyDelayMs: 6_000 });
    const t0 = Date.now();
    await page.goto("/bip/110");
    await expect(options(page)).toHaveCount(real.body.length, { timeout: 20_000 });
    expect(Date.now() - t0, "did not wait for the slow early request").toBeLessThan(5_500);
    expect(seen.conditional).toEqual([]);
    expect(seen.plain).toBe(1);
    expect(await ghostSeen(page)).toBe(false);
  });

  test("failed /api/me (synthetic anonymous): the early copy is dropped, fresh load only", async ({ page }) => {
    const { seen, real } = await arm(page, {
      earlyBody: (r) => ({ body: withGhost(r), etag: '"r-x"' }),
      earlyDelayMs: 0,
      meDelayMs: 150,
      meStatus: 500,
    });
    await page.goto("/bip/110");
    await expect(options(page)).toHaveCount(real.body.length, { timeout: 20_000 });
    expect(seen.conditional).toEqual([]);
    expect(seen.plain).toBe(1);
    expect(await ghostSeen(page)).toBe(false);
  });
});

test("no early request for Overview, information pages or unknown routes", async ({ page }) => {
  await skipNewStancesIntro(page);
  await addProbeCookie(page);
  // Record the app's credentialless roster fetches directly (a request aborted by
  // the next navigation only exposes provisional headers, so Cookie is no signal).
  await page.addInitScript(() => {
    const w = window as unknown as { __omitRoster: string[] };
    w.__omitRoster = [];
    const orig = window.fetch.bind(window);
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/api/community") && init?.credentials === "omit") w.__omitRoster.push(url);
      return orig(input, init);
    };
  });
  for (const path of ["/overview", "/privacy", "/topic/does-not-exist", "/name-the-fork"]) {
    await page.goto(path);
    await page.waitForTimeout(1_200);
    const early = await page.evaluate(() => (window as unknown as { __omitRoster: string[] }).__omitRoster);
    expect(early, path).toEqual([]);
  }
  // Control: a galaxy route does start exactly one.
  await page.goto("/bip/110");
  await page.waitForTimeout(800);
  const control = await page.evaluate(() => (window as unknown as { __omitRoster: string[] }).__omitRoster);
  expect(control.length).toBe(1);
});
