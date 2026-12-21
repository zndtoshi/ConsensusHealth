import { parse } from "node-html-parser";
import { createHash } from "node:crypto";
import { expect, test } from "./fixtures";
import { FALLBACK_PROPOSALS, proposalPath, resolveLandingProposalId } from "../src/config/proposals";

test("a crawler sees the public landing debate and its versioned PNG without JavaScript", async ({ request }) => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires the built server");
  const catalog = FALLBACK_PROPOSALS.filter(p => p.enabled && !p.adminOnly && p.status !== "draft");
  const home = catalog.find(p => p.id === resolveLandingProposalId(catalog))!;
  const other = catalog.find(p => p.id !== home.id)!;
  const get = (path: string) => request.get(path, { headers: { "User-Agent": "Twitterbot/1.0" } });
  let image = "";
  for (const path of ["/?from=x", proposalPath(home.id)]) {
    const response = await get(path);
    expect(response.status()).toBe(200);
    const html = parse(await response.text());
    for (const [network, attr] of [["og", "property"], ["twitter", "name"]]) {
      const meta = (name: string) => html.querySelector(`meta[${attr}="${network}:${name}"]`)?.getAttribute("content");
      expect(meta("title")).toBe(home.title);
      expect(meta("description")).toBe(home.description);
      expect(meta("image:alt")).toContain(home.title);
      const url = meta("image")!;
      expect(url).toMatch(/^https:\/\/consensus\.health\/assets\/share-[a-z0-9-]+-[a-f0-9]{16}\.png$/);
      expect(!image || image === url).toBe(true);
      image = url;
    }
  }
  const response = await get(new URL(image).pathname);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("image/png");
  const png = await response.body();
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  expect(image).toContain(createHash("sha256").update(png).digest("hex").slice(0, 16));
  for (const path of [proposalPath(other.id), "/overview"]) {
    const html = parse(await (await get(path)).text());
    expect(html.querySelector('meta[name="twitter:image"]')?.getAttribute("content")).toBe("https://consensus.health/og-card.png");
  }
});
