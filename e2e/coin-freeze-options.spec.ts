import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { mockOAuthLogin, skipNewStancesIntro, stanceChoiceDialog } from "./helpers";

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

for (const width of [390, 1280]) {
  test(`Coin freeze hides and bypasses source filters, other galaxies retain them (${width}px)`, async ({ page }) => {
    test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires disposable Postgres");
    await page.setViewportSize({ width, height: 900 });
    await skipNewStancesIntro(page);
    // Fixed mixed-provenance roster: no production or test stance records written.
    await page.route(/\/api\/community\?proposal=(bip54|quantum-freeze)(&|$)/, (route) =>
      route.fulfill({ json: [false, true].map((selfSet, i) => ({
        x_user_id: `source_filter_${i}`,
        handle: selfSet ? "source_self" : "source_seed",
        name: selfSet ? "Self-set account" : "Seeded account",
        followers_count: 1000,
        stance: "against",
        has_user_stance_change: selfSet,
      })) })
    );
    await mockOAuthLogin(page, { e2eUser: "privileged_admin", path: "/bip/54" });
    await expect(page.getByRole("button", { name: "Account menu for @zndtoshi" })).toBeVisible();
    await dismissPrompt(page);
    const options = page.getByRole("button", { name: "Options", exact: true });
    const seed = page.getByRole("checkbox", { name: /^Seeded only/ });
    const self = page.getByRole("checkbox", { name: /^Self-set stances only/ });
    const avatars = page.getByRole("listbox", { name: /^Avatars in / }).getByRole("option");
    await expect(avatars).toHaveCount(2);

    for (const [filter, handle] of [[seed, "source_seed"], [self, "source_self"]] as const) {
      await options.click();
      await expect(seed).toBeVisible();
      await expect(self).toBeVisible();
      await filter.check();
      await expect(avatars).toHaveCount(1);
      await expect(avatars).toContainText(`@${handle}`);
      await options.click();

      await switchQuestion(page, "/topic/quantum-freeze", "Coin freeze");
      await expect(avatars).toHaveCount(2);
      await options.click();
      await expect(seed).toHaveCount(0);
      await expect(self).toHaveCount(0);
      await expect(page.getByRole("checkbox", { name: "With explanations" })).toBeVisible();
      await options.click();

      await switchQuestion(page, "/bip/54", "BIP54");
      await expect(avatars).toHaveCount(1);
      await expect(avatars).toContainText(`@${handle}`);
      await options.click();
      await expect(filter).toBeChecked();
      await filter.uncheck();
      await expect(avatars).toHaveCount(2);
      await options.click();
    }
  });
}
