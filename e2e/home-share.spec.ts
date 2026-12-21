import { parse } from "node-html-parser";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { expect, test } from "./fixtures";
import { FALLBACK_PROPOSALS, proposalPath, resolveLandingProposalId } from "../src/config/proposals";

test("a crawler sees the public landing debate and its versioned PNG without JavaScript", async ({ request }) => {
  test.skip(process.env.E2E_REAL_BACKEND !== "1", "Requires the built server");
  const catalog = FALLBACK_PROPOSALS.filter(p => p.enabled && !p.adminOnly && p.status !== "draft");
  const home = catalog.find(p => p.id === resolveLandingProposalId(catalog))!;
  // The default galaxy is Coin freeze; the paused comparison is never advertised.
  expect(home.id).toBe("quantum-freeze");
  expect(home.title).toBe("Coin freeze");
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
      expect(url).toMatch(/^https:\/\/consensus\.health\/assets\/share-quantum-freeze-[a-f0-9]{16}\.png$/);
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
  // Representative colours: Coin freeze's red "never" side on the left and green
  // "freeze" side on the right (not the comparison's periwinkle/teal pair).
  const mean = async (left: number) => {
    // Average the region's own pixels (sharp's stats() would ignore extract()).
    const { data, info } = await sharp(png).extract({ left, top: 300, width: 60, height: 60 }).raw()
      .toBuffer({ resolveWithObject: true });
    const sum = [0, 0, 0];
    for (let i = 0; i < data.length; i += info.channels) for (let c = 0; c < 3; c++) sum[c] += data[i + c]!;
    return sum.map(v => v / (info.width * info.height));
  };
  const [lr, lg, lb] = await mean(20);
  const [rr, rg, rb] = await mean(1120);
  expect(lr).toBeGreaterThan(lg + 8);
  expect(lr).toBeGreaterThan(lb + 4);
  expect(rg).toBeGreaterThan(rr + 8);
  expect(rg).toBeGreaterThan(rb);
  for (const path of [proposalPath(other.id), "/overview", "/topic/hashstone-waystone"]) {
    const html = parse(await (await get(path)).text());
    expect(html.querySelector('meta[name="twitter:image"]')?.getAttribute("content")).toBe("https://consensus.health/og-card.png");
    expect(html.toString()).not.toMatch(/Hashstone|Waystone|signature upgrade/i);
  }
});
