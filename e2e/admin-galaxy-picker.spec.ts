/**
 * Privileged "Set user position" picker: account-menu entry, Existing users in this
 * galaxy (full current-question roster), provider-verified Add user (preview,
 * optional explanation post, local avatar, moderation restore for one galaxy) and
 * Remove from this galaxy, plus the server guards against privacy-deleted /
 * removed identities and stale responses (CH-ADMIN-VERIFIED-X-ADD). Provider,
 * post and image data come from strict-test fixtures only.
 * Real API + built dist + disposable Postgres; admin via the strict-test-only
 * reserved mock identity.
 */
import pg from "pg";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { e2eHandleForUser, ensureStanceChoiceDialogOpen, mockOAuthLogin, stanceChoiceDialog } from "./helpers";
import { e2eFixtureAccount } from "../server/src/adminXAccount";

/** The strict-test provider fixture's numeric id for a handle. */
const fixtureId = (handle: string) => {
  const r = e2eFixtureAccount(handle);
  if (!r.ok) throw new Error(`no fixture account for ${handle}`);
  return r.account.x_user_id;
};

const ADMIN_KEY = "privileged_admin";
const dbUrl = () =>
  String(process.env.E2E_DATABASE_URL || process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || "");
const xid = (i: number) => `884000000000${String(i).padStart(4, "0")}`;

type Seed = { h: string; name: string; f: number; stances: Record<string, string>; id?: string };
const SEEDS: Seed[] = [
  { h: "fadm_big", name: "Big Influencer", f: 50000, stances: { bip460: "against" } },
  { h: "fadm_pleb", name: "Small Pleb", f: 500, stances: { bip460: "neutral" } },
  { h: "fadm_mid", name: "Middle Person", f: 9000, stances: { bip460: "approve" } },
  // Known elsewhere: same real id as the provider fixture returns for this handle.
  { h: "fadm_other", name: "Other Galaxy Person", f: 12345, stances: { bip54: "approve" }, id: fixtureId("fadm_other") },
  { h: "fadm_b110", name: "Legacy Only", f: 7000, stances: { bip110: "against" } },
];

test.beforeEach(() => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
});

let pool: pg.Pool;
test.beforeAll(async () => {
  if (process.env.E2E_REAL_BACKEND !== "1") return;
  pool = new pg.Pool({ connectionString: dbUrl(), max: 2 });
  for (const [i, s] of SEEDS.entries()) {
    await pool.query(
      `INSERT INTO community_users (x_user_id, handle, name, followers_count) VALUES ($1, $2, $3, $4) ON CONFLICT (x_user_id) DO NOTHING`,
      [s.id ?? xid(i), s.h, s.name, s.f]
    );
    for (const [p, st] of Object.entries(s.stances)) {
      await pool.query(
        `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [s.id ?? xid(i), p, st]
      );
    }
  }
});

test.afterAll(async () => {
  if (process.env.E2E_REAL_BACKEND !== "1") return;
  const own = `SELECT x_user_id FROM community_users WHERE handle LIKE 'fadm\\_%'`;
  await pool.query(`DELETE FROM removed_community_users WHERE handle LIKE 'fadm\\_%'`);
  await pool.query(`DELETE FROM user_proposal_stance_explanations WHERE x_user_id IN (${own})`);
  await pool.query(`DELETE FROM user_proposal_stance_history WHERE x_user_id IN (${own})`);
  await pool.query(`DELETE FROM user_proposal_stances WHERE x_user_id IN (${own})`);
  await pool.query(`DELETE FROM community_users WHERE handle LIKE 'fadm\\_%'`);
  await pool.end();
});

const q = (sql: string, params: unknown[] = []) => pool.query(sql, params).then((r) => r.rows);
const stanceOf = async (handle: string, proposal: string) =>
  (
    await q(
      `SELECT ups.stance FROM user_proposal_stances ups JOIN community_users cu USING (x_user_id)
       WHERE lower(cu.handle) = $1 AND ups.proposal_id = $2`,
      [handle, proposal]
    )
  )[0]?.stance ?? null;
const adminHistory = (handle: string) =>
  q(
    `SELECT h.proposal_id, h.previous_stance, h.new_stance, h.changed_by FROM user_proposal_stance_history h
     JOIN community_users cu USING (x_user_id) WHERE lower(cu.handle) = $1 ORDER BY h.id`,
    [handle]
  );

/** A signed-in account without a stance gets the own-stance prompt; dismiss it (no write). */
async function dismissOwnStancePrompt(page: Page) {
  const dialog = stanceChoiceDialog(page);
  try {
    await dialog.waitFor({ state: "visible", timeout: 4_000 });
  } catch {
    return; // no prompt for this account/question
  }
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect(dialog).toHaveCount(0);
}

/** In-app question switch (keeps the session; same path the app's back/forward uses). */
async function switchQuestion(page: Page, path: string) {
  await page.evaluate((p) => {
    history.pushState({}, "", p);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, path);
  await expect(page.locator(".galaxyHeaderNav__current")).toHaveText(path === "/bip/54" ? "BIP54" : "BIP460");
  await dismissOwnStancePrompt(page);
}

async function loginAdmin(page: Page, path = "/bip/460") {
  await mockOAuthLogin(page, { e2eUser: ADMIN_KEY, path });
  await dismissOwnStancePrompt(page);
  await expect(page.getByRole("button", { name: "Account menu for @zndtoshi" })).toBeVisible({ timeout: 30_000 });
}

async function openPicker(page: Page) {
  await page.getByRole("button", { name: "Account menu for @zndtoshi" }).click();
  const item = page.getByRole("menuitem", { name: "Set user position…" });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.getByRole("menu", { name: "Account" })).toHaveCount(0); // menu closed
  const picker = page.getByTestId("manual-user-picker");
  await expect(picker).toBeVisible();
  return picker;
}

const editor = (page: Page) => page.getByTestId("manual-edit-dialog");

function countAdminPosts(page: Page) {
  const seen = { n: 0 };
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/api/admin/stance")) seen.n += 1;
  });
  return seen;
}

test.describe("admin galaxy picker", () => {
  // Fail fast on a blocked control instead of waiting out the whole test.
  test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });

  test("not available to anonymous or ordinary users; API still rejects them", async ({ page }) => {
    await page.goto("/bip/460");
    await expect(page.locator(".galaxyHeaderNav__current")).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "Options" }).click();
    await expect(page.getByText("Set user position…")).toHaveCount(0);
    const post = (body: unknown) =>
      page.evaluate(async (b) => {
        const r = await fetch("/api/admin/stance", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(b),
        });
        return r.status;
      }, body);
    expect(await post({ handle: "fadm_pleb", stance: "approve", proposal: "bip460" })).toBe(403);
    await mockOAuthLogin(page, { e2eUser: "adm_plain", path: "/bip/460" });
    await dismissOwnStancePrompt(page);
    await page.getByRole("button", { name: `Account menu for @${e2eHandleForUser("adm_plain")}` }).click();
    await expect(page.getByRole("menuitem", { name: "Set user position…" })).toHaveCount(0);
    expect(await post({ handle: "fadm_pleb", stance: "approve", proposal: "bip460" })).toBe(403);
    expect(await stanceOf("fadm_pleb", "bip460")).toBe("neutral");
  });

  test("menu location, current-galaxy roster, existing edit is question-scoped", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await loginAdmin(page);
    // Not in Options anymore; the explanations filter is.
    await page.getByRole("button", { name: "Options" }).click();
    await expect(page.getByRole("checkbox", { name: "With explanations" })).toBeVisible();
    await expect(page.getByText("Set user position…")).toHaveCount(0);
    await expect(page.getByRole("checkbox", { name: /Edit positions on graph/ })).toHaveCount(0);
    // Display filter hides the pleb from the graph; the picker still lists them.
    await page.getByRole("checkbox", { name: /^Influencers/ }).check();
    await page.getByRole("button", { name: "Options" }).click();

    const picker = await openPicker(page);
    await expect(picker.getByRole("tab", { name: "Existing users in this galaxy" })).toHaveAttribute("aria-selected", "true");
    const rows = picker.locator("button.optionsMenuAction");
    await expect(rows.filter({ hasText: "@fadm_pleb" })).toHaveCount(1);
    await expect(rows.filter({ hasText: "@fadm_big" })).toContainText("Big Influencer");
    // Other questions' / legacy-only users are not in this galaxy's list.
    await expect(rows.filter({ hasText: "@fadm_other" })).toHaveCount(0);
    await expect(rows.filter({ hasText: "@fadm_b110" })).toHaveCount(0);
    await picker.getByRole("textbox", { name: "Search users in this galaxy" }).fill("middle");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("@fadm_mid");
    await picker.getByRole("textbox", { name: "Search users in this galaxy" }).fill("zz_nobody");
    await expect(picker).toContainText("No one in this galaxy matches");
    await picker.getByRole("textbox", { name: "Search users in this galaxy" }).fill("@FADM_BIG");
    await page.screenshot({ path: testInfo.outputPath("picker-existing.png") });
    await rows.filter({ hasText: "@fadm_big" }).click();

    const ed = editor(page);
    await expect(ed).toContainText("@fadm_big");
    await expect(ed).toContainText("Current: Against");
    await expect(ed.getByRole("button", { name: "Against" })).toHaveAttribute("aria-pressed", "true");
    await ed.getByRole("button", { name: "Neutral" }).click();
    await ed.getByRole("button", { name: "Save" }).click();
    await expect(ed).toHaveCount(0);
    expect(await stanceOf("fadm_big", "bip460")).toBe("neutral");
    expect(await adminHistory("fadm_big")).toEqual([
      { proposal_id: "bip460", previous_stance: "against", new_stance: "neutral", changed_by: "admin" },
    ]);
    // Roster updated in place (accessible avatar list reflects the new stance).
    await expect(page.getByRole("option", { name: /^@fadm_big, Neutral/ })).toHaveCount(1);
  });

  /** Picker → Add user → handle → Find account; returns the editor dialog. */
  async function findAccount(page: Page, handle: string) {
    const picker = await openPicker(page);
    await picker.getByRole("tab", { name: "Add user" }).click();
    await picker.getByRole("textbox", { name: "X handle" }).fill(handle);
    await picker.getByRole("button", { name: "Find account" }).click();
    return picker;
  }

  test("add user: verified preview, existing account kept, new account with explanation and local avatar", async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    await loginAdmin(page);
    const posts = countAdminPosts(page);
    let picker = await openPicker(page);
    await picker.getByRole("tab", { name: "Add user" }).click();
    const input = picker.getByRole("textbox", { name: "X handle" });
    const go = picker.getByRole("button", { name: "Find account" });
    await go.click();
    await expect(picker.getByRole("alert")).toHaveText("Enter an X handle.");
    await input.fill("bad handle!");
    await go.click();
    await expect(picker.getByRole("alert")).toContainText("valid X handle");
    await input.fill("@zndtoshi");
    await go.click();
    await expect(picker.getByRole("alert")).toContainText("your own account");
    // Provider failures are shown in the picker; nothing is written.
    await input.fill("fadm_nf");
    await go.click();
    await expect(picker.getByRole("alert")).toContainText("No X account exists");
    await input.fill("fadm_rl");
    await go.click();
    await expect(picker.getByRole("alert")).toContainText("rate-limited");
    expect(posts.n).toBe(0);

    // Known elsewhere: verified preview, existing profile kept, explicit choice.
    await input.fill("  @FADM_Other ");
    await go.click();
    let ed = editor(page);
    await expect(ed.getByTestId("manual-add-state")).toContainText("Already on the site in another galaxy");
    await expect(ed).toContainText("Current: Not set for this question");
    await expect(ed.getByTestId("manual-add-note")).toContainText("not a self-reported answer");
    const confirm = ed.getByRole("button", { name: "Confirm and add" });
    await expect(confirm).toBeDisabled(); // explicit choice required
    // Escape, backdrop and Cancel never write.
    await ed.getByRole("button", { name: "Against" }).click();
    await page.keyboard.press("Escape");
    await expect(ed).toHaveCount(0);
    await findAccount(page, "fadm_other");
    ed = editor(page);
    await ed.getByRole("button", { name: "Against" }).click();
    await page.mouse.click(5, 450); // backdrop
    await expect(ed).toHaveCount(0);
    await findAccount(page, "fadm_other");
    ed = editor(page);
    await ed.getByRole("button", { name: "Cancel" }).click();
    expect(posts.n).toBe(0);

    await findAccount(page, "fadm_other");
    ed = editor(page);
    await ed.getByRole("button", { name: "Against" }).click();
    await page.screenshot({ path: testInfo.outputPath("picker-add-editor.png") });
    await ed.getByRole("button", { name: "Confirm and add" }).click();
    await expect(ed).toHaveCount(0);
    expect(posts.n).toBe(1);
    const otherRows = await q(`SELECT x_user_id, name, followers_count FROM community_users WHERE lower(handle) = 'fadm_other'`);
    expect(otherRows).toEqual([{ x_user_id: fixtureId("fadm_other"), name: "Other Galaxy Person", followers_count: 12345 }]);
    expect(await stanceOf("fadm_other", "bip460")).toBe("against");
    expect(await stanceOf("fadm_other", "bip54")).toBe("approve"); // other question untouched
    await expect(page.getByRole("option", { name: /^@fadm_other, Against/ })).toHaveCount(1);

    // New account: full public profile, wrong-author post refused, then a valid post.
    await findAccount(page, "fadm_vnew");
    ed = editor(page);
    await expect(ed.getByTestId("manual-add-state")).toContainText("New on the site");
    await expect(ed.getByTestId("manual-edit-profile")).toContainText("Fixture fadm_vnew");
    await expect(ed.getByTestId("manual-edit-profile")).toContainText("Followers: 4,321");
    await expect(ed.getByTestId("manual-edit-profile")).toContainText("On X since");
    await expect(ed.getByTestId("manual-add-bio")).toHaveText("Public bio of @fadm_vnew");
    // The preview portrait actually loads (strict-test fixture via the avatar proxy).
    await expect
      .poll(() => ed.getByRole("img", { name: "@fadm_vnew" }).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await ed.getByRole("button", { name: "Approve" }).click();
    const url = ed.getByRole("textbox", { name: "Explanation post on X (optional)" });
    await url.fill("https://x.com/fadm_vnew/status/9990000000000000003");
    await ed.getByRole("button", { name: "Confirm and add" }).click();
    await expect(ed.getByRole("alert")).toContainText("not published by @fadm_vnew");
    expect(await q(`SELECT 1 FROM community_users WHERE lower(handle) = 'fadm_vnew'`)).toEqual([]);
    await url.fill("https://x.com/fadm_vnew/status/1234567890123456789");
    await expect(ed.getByRole("alert")).toHaveCount(0); // the old error no longer applies
    await ed.getByRole("button", { name: "Check post" }).click();
    await expect(ed.getByTestId("manual-add-post-check")).toContainText("E2E mock explanation from @fadm_vnew");
    await expect(ed.getByRole("alert")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath("picker-add-verified.png") });
    await ed.getByRole("button", { name: /Try again|Confirm and add/ }).click();
    await expect(ed).toHaveCount(0);
    const [created] = await q(
      `SELECT x_user_id, name, bio, followers_count, account_created_at, avatar_path FROM community_users WHERE lower(handle) = 'fadm_vnew'`
    );
    expect(created.x_user_id).toBe(fixtureId("fadm_vnew"));
    expect(created.name).toBe("Fixture fadm_vnew");
    expect(created.followers_count).toBe(4321);
    expect(String(created.avatar_path)).toMatch(new RegExp(`^/avatars/${created.x_user_id}-[0-9a-f]{10}\\.png$`));
    expect(await adminHistory("fadm_vnew")).toEqual([
      { proposal_id: "bip460", previous_stance: null, new_stance: "approve", changed_by: "admin" },
    ]);
    const avatarRes = await page.request.get(String(created.avatar_path));
    expect(avatarRes.status()).toBe(200);
    expect(avatarRes.headers()["content-type"]).toContain("image/png");
    const option = page.getByRole("option", { name: /^@fadm_vnew, Approve/ });
    await expect(option).toHaveCount(1);
    // Explanation is public now and after reload (badge/details/filter read this field).
    const roster = async () =>
      page.evaluate(async () => {
        const r = await fetch("/api/community?proposal=bip460", { credentials: "include" });
        const j = await r.json();
        const rows = (Array.isArray(j) ? j : j.accounts) as Array<Record<string, any>>;
        return rows.find((x) => x.handle === "fadm_vnew") ?? null;
      });
    expect((await roster())?.stance_explanation?.tweet_text).toBe("E2E mock explanation from @fadm_vnew");
    await page.reload();
    await dismissOwnStancePrompt(page);
    await expect(page.getByRole("option", { name: /^@fadm_vnew, Approve/ })).toHaveCount(1);
    expect((await roster())?.avatar_path).toBe(created.avatar_path);
    // The stored local avatar is what the site now shows for this account.
    const member = await openPicker(page);
    await member.locator("button.optionsMenuAction", { hasText: "@fadm_vnew" }).click();
    const memberImg = editor(page).getByRole("img", { name: "@fadm_vnew" });
    await expect(memberImg).toHaveAttribute("src", new RegExp(`/avatars/${created.x_user_id}-`));
    await expect.poll(() => memberImg.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("picker-added-local-avatar.png") });
    await editor(page).getByRole("button", { name: "Cancel" }).click();

    // A reported zero follower count is shown as 0, not "unknown".
    await findAccount(page, "fadm_v_zero");
    ed = editor(page);
    await expect(ed.getByTestId("manual-edit-profile")).toContainText("Followers: 0");
    await ed.getByRole("button", { name: "Cancel" }).click();

    // Picture capture failure is reported (account still added), with Retry avatar.
    await findAccount(page, "fadm_v_imgfail");
    ed = editor(page);
    await ed.getByRole("button", { name: "Neutral" }).click();
    await ed.getByRole("button", { name: "Confirm and add" }).click();
    await expect(ed.getByTestId("manual-add-result")).toContainText("profile picture could not be saved");
    expect(await stanceOf("fadm_v_imgfail", "bip460")).toBe("neutral");
    const stanceRows = await q(`SELECT * FROM user_proposal_stance_history WHERE x_user_id = $1`, [fixtureId("fadm_v_imgfail")]);
    await ed.getByRole("button", { name: "Retry avatar" }).click();
    await expect(ed.getByTestId("manual-add-result")).toContainText("could not be saved");
    expect(await q(`SELECT * FROM user_proposal_stance_history WHERE x_user_id = $1`, [fixtureId("fadm_v_imgfail")])).toEqual(stanceRows);
    await ed.getByRole("button", { name: "Done" }).click();
    await expect(ed).toHaveCount(0);

    // Re-add an account already in this galaxy: same identity, explicit choice again.
    await findAccount(page, "fadm_vnew");
    ed = editor(page);
    await expect(ed.getByTestId("manual-add-state")).toContainText("Already in this galaxy");
    await expect(ed).toContainText("Current: Approve");
    await ed.getByRole("button", { name: "Against" }).click();
    await ed.getByRole("button", { name: "Confirm and add" }).click();
    await expect(ed).toHaveCount(0);
    expect((await q(`SELECT count(*)::int AS n FROM community_users WHERE lower(handle) = 'fadm_vnew'`))[0].n).toBe(1);
    expect(await stanceOf("fadm_vnew", "bip460")).toBe("against");
  });

  // (The verified re-add "previously removed" notice is covered by the integration suite.)
  test("remove from this galaxy only: confirmation, isolation, switching and reload", async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    // Own member in two galaxies (other tests rely on the shared seeds).
    await pool.query(
      `INSERT INTO community_users (x_user_id, handle, name, followers_count) VALUES ($1, 'fadm_rm1', 'Removable', 900) ON CONFLICT DO NOTHING`,
      [xid(91)]
    );
    for (const [p, st] of [["bip460", "against"], ["bip54", "neutral"]]) {
      await pool.query(
        `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
        [xid(91), p, st]
      );
    }
    await loginAdmin(page);
    const removedStance = await stanceOf("fadm_rm1", "bip460");
    const picker = await openPicker(page);
    await picker.locator("button.optionsMenuAction", { hasText: "@fadm_rm1" }).click();
    const ed = editor(page);
    await expect(ed.getByRole("button", { name: "Remove from website" })).toHaveCount(0);
    await ed.getByRole("button", { name: "Remove from this galaxy…" }).click();
    const confirm = ed.getByTestId("galaxy-removal-confirm");
    const dialogTitle = (await ed.locator("div").first().innerText()).split("·").pop()!.trim();
    await expect(confirm).toContainText("@fadm_rm1");
    await expect(confirm).toContainText(`“${dialogTitle}”`);
    await expect(confirm).toContainText("This is not a ban");
    await page.screenshot({ path: testInfo.outputPath("galaxy-removal-confirm.png") });
    await confirm.getByRole("button", { name: "Remove" }).click();
    await expect(ed).toHaveCount(0);
    await expect(page.getByRole("option", { name: /^@fadm_rm1,/ })).toHaveCount(0);
    expect(await stanceOf("fadm_rm1", "bip460")).toBe(null);
    expect(await stanceOf("fadm_rm1", "bip54")).toBe("neutral");
    expect(await q(`SELECT 1 FROM community_users WHERE x_user_id = $1`, [xid(91)])).toHaveLength(1);
    expect(await q(`SELECT 1 FROM removed_community_users WHERE x_user_id = $1`, [xid(91)])).toEqual([]);
    expect(await q(`SELECT removed_stance FROM proposal_stance_removals WHERE x_user_id = $1`, [xid(91)])).toEqual([
      { removed_stance: removedStance },
    ]);
    // Switching away and back, and a reload, do not bring the stale entry back.
    await switchQuestion(page, "/bip/54");
    await expect(page.getByRole("option", { name: /^@fadm_rm1,/ })).toHaveCount(1);
    await switchQuestion(page, "/bip/460");
    await expect(page.getByRole("option", { name: /^@fadm_rm1,/ })).toHaveCount(0);
    await page.reload();
    await dismissOwnStancePrompt(page);
    await expect(page.getByRole("option", { name: /^@fadm_rm1,/ })).toHaveCount(0);
  });

  test("stale admin responses never change the galaxy now on screen", async ({ page }) => {
    test.setTimeout(150_000);
    // Own member (other tests rely on the shared seeds staying put).
    await pool.query(
      `INSERT INTO community_users (x_user_id, handle, name, followers_count) VALUES ($1, 'fadm_stale1', 'Stale One', 800) ON CONFLICT DO NOTHING`,
      [xid(90)]
    );
    await pool.query(
      `INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'bip460', 'approve') ON CONFLICT DO NOTHING`,
      [xid(90)]
    );
    await loginAdmin(page);
    // Lookup in flight, then switch question: no editor opens anywhere.
    await page.route("**/api/admin/x-account/lookup", async (route) => {
      await new Promise((r) => setTimeout(r, 900));
      await route.continue();
    });
    await findAccount(page, "fadm_vstale");
    await switchQuestion(page, "/bip/54");
    await page.waitForTimeout(1500);
    await expect(editor(page)).toHaveCount(0);
    await page.unroute("**/api/admin/x-account/lookup");

    // Removal committed on the server while the stats refresh is slow; the admin
    // switches question meanwhile: the new galaxy and any new dialog are untouched,
    // and the old galaxy's cached roster is not reused.
    await switchQuestion(page, "/bip/460");
    const picker = await openPicker(page);
    await picker.locator("button.optionsMenuAction", { hasText: "@fadm_stale1" }).click();
    let ed = editor(page);
    await page.route("**/api/stats*", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await ed.getByRole("button", { name: "Remove from this galaxy…" }).click();
    await ed.getByTestId("galaxy-removal-confirm").getByRole("button", { name: "Remove" }).click();
    await expect.poll(() => stanceOf("fadm_stale1", "bip460")).toBe(null);
    await switchQuestion(page, "/bip/54");
    const p2 = await openPicker(page);
    await p2.locator("button.optionsMenuAction", { hasText: "@fadm_other" }).click();
    ed = editor(page);
    await page.waitForTimeout(2000); // past the delayed stats response
    await expect(ed).toBeVisible(); // the new dialog was not closed by the old completion
    await ed.getByRole("button", { name: "Cancel" }).click();
    await page.unroute("**/api/stats*");
    await switchQuestion(page, "/bip/460");
    await expect(page.getByRole("option", { name: /^@fadm_stale1,/ })).toHaveCount(0);

    // "Check post" for URL A still in flight when URL B is typed: A's result is
    // never shown under B.
    await findAccount(page, "fadm_vpost");
    ed = editor(page);
    await page.route("**/api/admin/x-account/lookup", async (route) => {
      await new Promise((r) => setTimeout(r, 900));
      await route.continue();
    });
    const url = ed.getByRole("textbox", { name: "Explanation post on X (optional)" });
    await url.fill("https://x.com/fadm_vpost/status/111");
    await ed.getByRole("button", { name: "Check post" }).click();
    await url.fill("https://x.com/fadm_vpost/status/9990000000000000004");
    await page.waitForTimeout(1500);
    await expect(ed.getByTestId("manual-add-post-check")).toHaveCount(0);
    await ed.getByRole("button", { name: "Check post" }).click();
    await expect(ed.getByTestId("manual-add-post-check")).toContainText("could not be found");
    await page.unroute("**/api/admin/x-account/lookup");
    await ed.getByRole("button", { name: "Cancel" }).click();
  });

  test("moderation-removed account: restore for this galaxy only after explicit confirmation", async ({ page }) => {
    test.setTimeout(150_000);
    const vid = fixtureId("fadm_vmod");
    // Removed site-wide earlier; signed in again later and answered BIP54 (hidden).
    await pool.query(`INSERT INTO removed_community_users (handle, removed_by) VALUES ('fadm_vmod', 'zndtoshi')`);
    await pool.query(`INSERT INTO community_users (x_user_id, handle, name, followers_count) VALUES ($1, 'fadm_vmod', 'Mod', 10)`, [vid]);
    await pool.query(`INSERT INTO user_proposal_stances (x_user_id, proposal_id, stance) VALUES ($1, 'bip54', 'against')`, [vid]);
    await loginAdmin(page);
    // Member edit of a hidden answer is refused server-side.
    const direct = await page.evaluate(async (id) => {
      const r = await fetch("/api/admin/stance", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "edit", x_user_id: id, handle: "fadm_vmod", stance: "approve", proposal: "bip54" }),
      });
      return { s: r.status, b: await r.json() };
    }, vid);
    expect(direct).toEqual({ s: 409, b: expect.objectContaining({ error: "identity_removed" }) });

    await findAccount(page, "fadm_vmod");
    const ed = editor(page);
    const restore = ed.getByTestId("manual-add-restore");
    await expect(restore).toContainText("removed from the website");
    await expect(restore).toContainText("Earlier answers are not brought back");
    await ed.getByRole("button", { name: "Approve" }).click();
    const confirm = ed.getByRole("button", { name: "Confirm and add" });
    await expect(confirm).toBeDisabled();
    await restore.getByRole("checkbox").check();
    await confirm.click();
    await expect(ed).toHaveCount(0);
    await expect(page.getByRole("option", { name: /^@fadm_vmod, Approve/ })).toHaveCount(1);
    // The earlier hidden answer elsewhere stays hidden.
    await switchQuestion(page, "/bip/54");
    await expect(page.getByRole("option", { name: /^@fadm_vmod,/ })).toHaveCount(0);
    expect(await q(`SELECT proposal_id FROM moderation_restorations WHERE x_user_id = $1`, [vid])).toEqual([
      { proposal_id: "bip460" },
    ]);
  });

  test("errors are visible with retry, double-save sends once, and privacy/removal guards hold", async ({ page }) => {
    test.setTimeout(150_000);
    // A real account deletion first (privacy tombstone).
    const goneUser = "adm_gone";
    const gone = e2eHandleForUser(goneUser);
    await mockOAuthLogin(page, { e2eUser: goneUser, path: "/bip/54" });
    const chooser = await ensureStanceChoiceDialogOpen(page);
    await chooser.getByRole("button", { name: "Against", exact: true }).click();
    await chooser.getByRole("button", { name: "Save", exact: true }).click();
    await expect(chooser).toHaveCount(0);
    const del = await page.evaluate(async (h) => {
      const r = await fetch("/api/me/delete", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm_handle: h }),
      });
      return r.status;
    }, gone);
    expect(del).toBe(200);
    await page.context().clearCookies();

    await loginAdmin(page);
    const posts = countAdminPosts(page);
    // Transient server failure → visible error, then retry succeeds; slow save → one request.
    let calls = 0;
    await page.route("**/api/admin/stance", async (route) => {
      calls += 1;
      if (calls === 1) return route.fulfill({ status: 500, json: { error: "internal" } });
      await new Promise((r) => setTimeout(r, 700));
      return route.continue();
    });
    let picker = await openPicker(page);
    await picker.locator("button.optionsMenuAction", { hasText: "@fadm_mid" }).click();
    let ed = editor(page);
    await ed.getByRole("button", { name: "Against" }).click();
    await ed.getByRole("button", { name: "Save" }).click();
    await expect(ed.getByRole("alert")).toContainText("Could not save");
    expect(await stanceOf("fadm_mid", "bip460")).toBe("approve");
    const retry = ed.getByRole("button", { name: "Try again" });
    await retry.dblclick();
    await expect(ed).toHaveCount(0);
    expect(calls).toBe(2);
    expect(posts.n).toBe(2);
    expect(await stanceOf("fadm_mid", "bip460")).toBe("against");
    await page.unroute("**/api/admin/stance");

    // Privacy-deleted identity: refused at lookup (before any provider call) with a
    // truthful message; nothing written.
    picker = await openPicker(page);
    await picker.getByRole("tab", { name: "Add user" }).click();
    await picker.getByRole("textbox", { name: "X handle" }).fill(`@${gone}`);
    await picker.getByRole("button", { name: "Find account" }).click();
    await expect(picker.getByRole("alert")).toContainText("deleted for privacy");
    await expect(editor(page)).toHaveCount(0);
    expect(await q(`SELECT 1 FROM community_users WHERE lower(handle) = $1`, [gone])).toEqual([]);
    await picker.getByRole("button", { name: "Cancel" }).click();

    // Moderation-removed identity: refused, no silent hidden write.
    const removed = await page.evaluate(async () => {
      const r = await fetch("/api/admin/remove-user", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ handle: "fadm_pleb" }),
      });
      return r.status;
    });
    expect(removed).toBe(200);
    const histBefore = (await adminHistory("fadm_pleb")).length;
    const stanceBefore = await stanceOf("fadm_pleb", "bip460");
    // Neither a forged edit nor a forged add can write it: an edit needs a current
    // member, an add needs the provider preview, and this removal record names a
    // DIFFERENT numeric X account than the provider's (not restorable).
    const forged = await page.evaluate(async () => {
      const post = async (body: Record<string, unknown>) => {
        const r = await fetch("/api/admin/stance", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        return { s: r.status, e: (await r.json()).error };
      };
      return [
        await post({ handle: "fadm_pleb", stance: "approve", proposal: "bip460" }),
        await post({ mode: "add", handle: "fadm_pleb", stance: "approve", proposal: "bip460" }),
      ];
    });
    expect(forged).toEqual([
      { s: 400, e: "target_required" },
      { s: 400, e: "preview_required" },
    ]);
    picker = await openPicker(page);
    await picker.getByRole("tab", { name: "Add user" }).click();
    await picker.getByRole("textbox", { name: "X handle" }).fill("fadm_pleb");
    await picker.getByRole("button", { name: "Find account" }).click();
    ed = editor(page);
    await expect(ed.getByTestId("manual-add-restore-blocked")).toBeVisible();
    await ed.getByRole("button", { name: "Approve" }).click();
    await expect(ed.getByRole("button", { name: "Confirm and add" })).toBeDisabled();
    await ed.getByRole("button", { name: "Cancel" }).click();
    expect(await stanceOf("fadm_pleb", "bip460")).toBe(stanceBefore);
    expect((await adminHistory("fadm_pleb")).length).toBe(histBefore);
  });

  test("question changes close stale picker/editor so they cannot write to another galaxy", async ({ page }) => {
    test.setTimeout(90_000);
    await loginAdmin(page);
    const posts = countAdminPosts(page);
    await openPicker(page);
    await switchQuestion(page, "/bip/54");
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("BIP54");
    await expect(page.getByTestId("manual-user-picker")).toHaveCount(0);
    await switchQuestion(page, "/bip/460");
    await expect(page.locator(".galaxyHeaderNav__current")).toHaveText("BIP460");
    await expect(page.getByTestId("manual-user-picker")).toHaveCount(0); // not resurrected
    const picker = await openPicker(page);
    const before460 = await stanceOf("fadm_big", "bip460");
    await picker.locator("button.optionsMenuAction", { hasText: "@fadm_big" }).click();
    await editor(page).getByRole("button", { name: before460 === "approve" ? "Neutral" : "Approve" }).click();
    await switchQuestion(page, "/bip/54");
    await expect(editor(page)).toHaveCount(0);
    await switchQuestion(page, "/bip/460");
    await expect(editor(page)).toHaveCount(0);
    expect(posts.n).toBe(0);
    expect(await stanceOf("fadm_big", "bip54")).toBe(null);
    expect(await stanceOf("fadm_big", "bip460")).toBe(before460);
  });
});

test.describe("admin picker on mobile", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, actionTimeout: 10_000 });

  test("verified add on mobile: preview fits, explanation, local avatar", async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await loginAdmin(page);
    const picker = await openPicker(page);
    await picker.getByRole("tab", { name: "Add user" }).click();
    await picker.getByRole("textbox", { name: "X handle" }).fill("fadm_vmob");
    await picker.getByRole("button", { name: "Find account" }).click();
    const ed = editor(page);
    await expect(ed.getByTestId("manual-add-state")).toContainText("New on the site");
    await expect
      .poll(() => ed.getByRole("img", { name: "@fadm_vmob" }).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    const box = (await ed.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await ed.getByRole("button", { name: "Neutral" }).click();
    await ed.getByRole("textbox", { name: "Explanation post on X (optional)" }).fill("https://x.com/fadm_vmob/status/42");
    await page.screenshot({ path: testInfo.outputPath("picker-add-mobile.png") });
    await ed.getByRole("button", { name: "Confirm and add" }).click();
    await expect(ed).toHaveCount(0);
    const [row] = await q(`SELECT avatar_path FROM community_users WHERE lower(handle) = 'fadm_vmob'`);
    expect(String(row.avatar_path)).toMatch(/^\/avatars\/\d+-[0-9a-f]{10}\.png$/);
    expect((await page.request.get(String(row.avatar_path))).status()).toBe(200);
    await expect(page.getByRole("option", { name: /^@fadm_vmob, Neutral/ })).toHaveCount(1);
  });

  test("account-menu entry, picker usable, 20px logo", async ({ page }, testInfo) => {
    await loginAdmin(page);
    const logo = (await page.locator(".appHeader__brand img").boundingBox())!;
    expect([Math.round(logo.width), Math.round(logo.height)]).toEqual([20, 20]);
    const picker = await openPicker(page);
    const box = (await picker.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);
    await page.screenshot({ path: testInfo.outputPath("picker-mobile.png") });
  });
});
