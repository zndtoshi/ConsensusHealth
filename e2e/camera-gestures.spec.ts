/**
 * Camera gestures on the world layer: pan, wheel and pinch blit an overscanned
 * world snapshot with an anchored transform; screen-space badges, the keyboard
 * focus ring and captions are painted live at their CSS size; avatars entering
 * the viewport mid-gesture are never blank; and a sharp full repaint follows the
 * gesture. Controlled Coin freeze roster of real seed portraits.
 */
import type { CDPSession, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { skipNewStancesIntro } from "./helpers";

const SEEDS = [
  "adam3us", "aantonop", "achow101", "matteopelleg", "owenkemeys", "elinagar", "1914ad", "2140data",
  "21milinfinity", "_checkmatey_", "_pyblock_", "adamsimecka", "adelgary", "aeonbtc", "arshbot",
  "arthur_van_pelt", "asanoha_gold", "bamskki", "bankydatanky", "beautyon_", "ben_dewaal", "benjustman",
  "bigseanharris", "bill_fowler_", "bitbello", "bitcoin_bugle", "bitcoinallcaps", "bitcoinapolis55",
  "bitcoinbeachbr", "bitcoinbombadil", "bitcoinmotorist", "bitcoinscoresby", "bitmexresearch", "bitschmidty",
];
const roster = SEEDS.map((seed, i) => ({
  x_user_id: `77100000000${String(i).padStart(5, "0")}`,
  handle: `camg_${i}`,
  name: `Camera ${i}`,
  followers_count: 1500 + ((i * 7919) % SEEDS.length) * 9000,
  stance: (["against", "neutral", "approve"] as const)[i % 3],
  avatar_path: `/avatars/${seed}.jpg`,
  stance_explanation:
    i % 4 === 0
      ? { proposal_id: "quantum-freeze", stance_at_verification: (["against", "neutral", "approve"] as const)[i % 3], tweet_text: `Reason ${i}`, canonical_url: "" }
      : null,
}));
const handleOfSrc = (src: string) => {
  const file = src.split("/").pop()!.split("?")[0]!.replace(/\.jpg$/, "");
  return roster[SEEDS.indexOf(file)]!.handle;
};

type Img = { src: string; x: number; y: number; w: number };
type Frame = { imgs: Img[]; blits: number; arcs: number[]; fonts: string[]; strokes: number[] };

async function instrument(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __frames: Frame[]; __cur: Frame | null; __captures: number };
    w.__frames = [];
    w.__cur = null;
    w.__captures = 0;
    const main = (c: HTMLCanvasElement) => c.isConnected && c.style.touchAction === "none";
    const css = (ctx: CanvasRenderingContext2D) => {
      const t = ctx.getTransform();
      const dpr = ctx.canvas.width / ctx.canvas.getBoundingClientRect().width;
      return { t, dpr };
    };
    const P = CanvasRenderingContext2D.prototype;
    const clear = P.clearRect;
    const draw = P.drawImage as unknown as (this: CanvasRenderingContext2D, ...a: unknown[]) => void;
    const arc = P.arc;
    const fillText = P.fillText;
    const strokeRect = P.strokeRect;
    P.clearRect = function (...a: Parameters<typeof clear>) {
      const mainCanvas = document.querySelector('canvas[style*="touch-action: none"]') as HTMLCanvasElement | null;
      // A world-layer capture: full clear of a detached, overscanned canvas.
      if (
        mainCanvas &&
        !this.canvas.isConnected &&
        a[0] === 0 &&
        a[1] === 0 &&
        this.canvas.width >= mainCanvas.width &&
        this.canvas.height >= mainCanvas.height
      ) {
        w.__captures += 1;
      }
      if (main(this.canvas) && a[0] === 0 && a[1] === 0 && a[2] >= this.canvas.width) {
        if (w.__cur) w.__frames.push(w.__cur);
        if (w.__frames.length > 600) w.__frames.splice(0, w.__frames.length - 600);
        w.__cur = { imgs: [], blits: 0, arcs: [], fonts: [], strokes: [] };
      }
      return clear.apply(this, a);
    };
    (P as unknown as { drawImage: unknown }).drawImage = function (this: CanvasRenderingContext2D, ...a: unknown[]) {
      if (w.__cur && main(this.canvas)) {
        // World-layer blit: a detached canvas covering at least the viewport in
        // both dimensions (glow/halo sprites are smaller canvases drawn in full
        // draws too; on a phone a halo can be wider than the viewport).
        if (
          a[0] instanceof HTMLCanvasElement &&
          !a[0].isConnected &&
          a[0].width >= this.canvas.width &&
          a[0].height >= this.canvas.height
        ) {
          w.__cur.blits += 1;
        }
        else if (a[0] instanceof HTMLImageElement && a.length === 5) {
          const { t, dpr } = css(this);
          const src = new URL(a[0].src).pathname.replace(/^\/avatar-thumbs\/\d+\//, "/avatars/");
          if (!src.includes("_missing")) {
            w.__cur.imgs.push({
              src,
              x: ((a[1] as number) * t.a + t.e) / dpr,
              y: ((a[2] as number) * t.d + t.f) / dpr,
              w: ((a[3] as number) * t.a) / dpr,
            });
          }
        }
      }
      return draw.apply(this, a);
    };
    P.arc = function (...a: Parameters<typeof arc>) {
      if (w.__cur && main(this.canvas)) w.__cur.arcs.push(+((a[2] * css(this).t.a) / css(this).dpr).toFixed(2));
      return arc.apply(this, a);
    };
    P.fillText = function (...a: Parameters<typeof fillText>) {
      if (w.__cur && main(this.canvas)) w.__cur.fonts.push(this.font);
      return fillText.apply(this, a);
    };
    P.strokeRect = function (...a: Parameters<typeof strokeRect>) {
      if (w.__cur && main(this.canvas)) w.__cur.strokes.push(+((this.lineWidth * css(this).t.a) / css(this).dpr).toFixed(2));
      return strokeRect.apply(this, a);
    };
  });
}

const captures = (page: Page) => page.evaluate(() => (window as unknown as { __captures: number }).__captures);
const frames = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { __frames: Frame[]; __cur: Frame | null };
    return w.__cur ? [...w.__frames, w.__cur] : [...w.__frames];
  });
const resetFrames = (page: Page) =>
  page.evaluate(() => {
    (window as unknown as { __frames: Frame[] }).__frames = [];
  });
/** Latest full draw (portraits painted individually, no layer blit). */
async function lastFull(page: Page): Promise<Frame> {
  const all = await frames(page);
  for (let i = all.length - 1; i >= 0; i--) if (all[i]!.imgs.length && !all[i]!.blits) return all[i]!;
  throw new Error("no full frame yet");
}
const center = (i: Img) => ({ x: i.x + i.w / 2, y: i.y + i.w / 2 });

async function open(page: Page) {
  await skipNewStancesIntro(page);
  await instrument(page);
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, (r) => r.fulfill({ json: roster }));
  await page.goto("/topic/quantum-freeze");
  await expect.poll(async () => (await lastFull(page).catch(() => ({ imgs: [] }))).imgs.length, { timeout: 20_000 }).toBe(roster.length);
  await page.waitForTimeout(300);
}

async function canvasBox(page: Page) {
  return (await page.locator('canvas[style*="touch-action: none"]').boundingBox())!;
}

// Use an unselected portrait: selecting it freezes the fit and masks the
// regression where the automatic sparse fit divided away the gesture zoom.
async function loneAvatar(page: Page) {
  await skipNewStancesIntro(page);
  await instrument(page);
  // A one-account galaxy (sparse fit) on an active public question.
  await page.route(/\/api\/community\?proposal=quantum-freeze(&|$)/, r => r.fulfill({
    json: { proposal_id: "quantum-freeze", accounts: [roster[0]] },
  }));
  await page.goto("/topic/quantum-freeze");
  await expect.poll(async () => (await lastFull(page).catch(() => ({ imgs: [] }))).imgs.length).toBe(1);
  const avatar = (await lastFull(page)).imgs[0]!;
  const box = await canvasBox(page);
  return { x: box.x + center(avatar).x, y: box.y + center(avatar).y, side: avatar.w };
}

/** Alpha of the main canvas at a CSS point relative to the canvas. */
async function alphaAt(page: Page, x: number, y: number): Promise<number> {
  return page.evaluate(([px, py]) => {
    const c = document.querySelector('canvas[style*="touch-action: none"]') as HTMLCanvasElement;
    const dpr = c.width / c.getBoundingClientRect().width;
    return c.getContext("2d")!.getImageData(Math.round(px * dpr), Math.round(py * dpr), 1, 1).data[3]!;
  }, [x, y] as const);
}

test.describe("desktop", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("an unselected lone avatar zooms in and back out with the wheel", async ({ page }) => {
    const { x, y, side } = await loneAvatar(page);
    await page.mouse.move(x, y);
    for (const dy of [-100, 100]) {
      for (let i = 0; i < 14; i++) await page.mouse.wheel(0, dy);
      const ratio = dy < 0 ? 1.08 ** 14 : 1;
      await expect.poll(async () => Math.abs((await lastFull(page)).imgs[0]!.w / side - ratio)).toBeLessThan(.04);
    }
  });

  test("wheel zoom blits an anchored world layer; badges, captions and focus ring keep CSS size; sharp settle", async ({ page }) => {
    await open(page);
    // Keyboard focus on the avatar list draws the focus ring.
    await page.getByRole("listbox", { name: /^Avatars in / }).focus();
    await expect.poll(async () => (await lastFull(page)).strokes.length).toBeGreaterThan(0);
    const before = await lastFull(page);
    expect(before.arcs.length, "explanation badges painted").toBeGreaterThan(0);
    const ringWidths = new Set(before.strokes);
    const target = [...before.imgs].sort((a, b) => b.w - a.w)[0]!;
    const box = await canvasBox(page);
    const m = { x: center(target).x + 4, y: center(target).y + 3 };
    await page.mouse.move(box.x + m.x, box.y + m.y);
    await resetFrames(page);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(25);
    }
    const during = await frames(page);
    const blitFrames = during.filter((f) => f.blits > 0 && f.imgs.length === 0);
    expect(blitFrames.length, "gesture frames reuse the world layer").toBeGreaterThan(0);
    for (const f of blitFrames) {
      // Badges are screen-space: diameter clamp(side/2, 14, 17) CSS px, never
      // scaled with the snapshot.
      for (const r of f.arcs) expect(r >= 7 - 0.01 && r <= 8.5 + 0.01, `badge radius ${r} in CSS range`).toBe(true);
      for (const s of f.strokes) expect(ringWidths.has(s), `focus ring width ${s}`).toBe(true);
      for (const font of f.fonts) expect(font).toContain("12px");
    }
    expect(blitFrames.some((f) => f.arcs.length > 0), "badges painted during the gesture").toBe(true);
    expect(blitFrames.some((f) => f.strokes.length > 0), "focus ring painted during the gesture").toBe(true);

    // Settle: a full repaint (portraits drawn individually) with the cursor anchored.
    await expect.poll(async () => (await frames(page)).at(-1)!.blits, { timeout: 3_000 }).toBe(0);
    const after = await lastFull(page);
    const t1 = after.imgs.find((i) => i.src === target.src)!;
    expect(t1, "target still drawn").toBeTruthy();
    const k = t1.w / target.w;
    expect(k).toBeGreaterThan(1.3);
    const c0 = center(target);
    const c1 = center(t1);
    expect(Math.abs(c1.x - (m.x + (c0.x - m.x) * k))).toBeLessThan(1);
    expect(Math.abs(c1.y - (m.y + (c0.y - m.y) * k))).toBeLessThan(1);
  });

  test("pan starting zoomed: an offscreen avatar crossing into view mid-drag is painted, not a blank strip", async ({ page }) => {
    await open(page);
    const fit = await lastFull(page);
    const box = await canvasBox(page);
    // Zoom about a point right of centre so the left of the scene spreads far
    // beyond the viewport's left edge.
    const mid = { x: box.width * 0.75, y: box.height / 2 };
    await page.mouse.move(box.x + mid.x, box.y + mid.y);
    for (let i = 0; i < 12; i++) {
      await page.mouse.wheel(0, -100);
      await page.waitForTimeout(25);
    }
    await expect.poll(async () => (await frames(page)).at(-1)!.blits, { timeout: 3_000 }).toBe(0);
    const zoomed = await lastFull(page);
    // Zoom factor from any avatar seen at both zooms (same node, unselected).
    const both = zoomed.imgs.find((i) => fit.imgs.some((f) => f.src === i.src))!;
    const k = both.w / fit.imgs.find((f) => f.src === both.src)!.w;
    const project = (i: Img) => ({ x: mid.x + (center(i).x - mid.x) * k, y: mid.y + (center(i).y - mid.y) * k, w: i.w * k });
    // An avatar off the left edge BEYOND the snapshot's overscan (at 1280×800,
    // DPR 1 the margin is 0.35 × 1280 = 448 px), so the drag must uncover world
    // that the gesture-start snapshot never captured.
    const overscan = Math.floor(Math.max(box.width, box.height) * 0.35);
    const visible = new Set(zoomed.imgs.map((i) => i.src));
    const candidates = fit.imgs
      .filter((i) => !visible.has(i.src))
      .map((i) => ({ src: i.src, ...project(i) }))
      .filter((p) => p.x + p.w / 2 < -(overscan + 40) && p.x > -(box.width - 200) && p.y > p.w && p.y < box.height - p.w)
      .sort((a, b) => b.x - a.x);
    expect(
      candidates.length,
      `an avatar beyond the overscan, left of the viewport (k=${k.toFixed(2)}; x: ${fit.imgs.map((i) => Math.round(project(i).x)).join(",")})`
    ).toBeGreaterThan(0);
    const off = candidates[0]!;
    // Drag right until its centre is 120 px inside, then sample BEFORE release.
    const dx = 120 - off.x;
    const startX = 40;
    const settle = () => expect.poll(async () => (await frames(page)).at(-1)!.blits, { timeout: 3_000 }).toBe(0);
    const drag = async (fromX: number, by: number, release: boolean) => {
      await page.mouse.move(box.x + fromX, box.y + mid.y);
      await page.mouse.down();
      const steps = 8;
      for (let s = 1; s <= steps; s++) {
        await page.mouse.move(box.x + fromX + (by * s) / steps, box.y + mid.y, { steps: 1 });
        await page.waitForTimeout(20);
      }
      if (release) await page.mouse.up();
    };
    // Warm-up out and back: every portrait along the way loads at this zoom, so
    // the measured drag has nothing pending and only coverage can repaint it.
    await drag(startX, dx, true);
    await settle();
    await page.waitForTimeout(800);
    await drag(startX + dx, -dx, true);
    await settle();
    const settledBack = await lastFull(page);
    expect(settledBack.imgs.some((i) => i.src === off.src), "back at the zoomed view").toBe(false);

    const capsBefore = await captures(page);
    await drag(startX, dx, false);
    await page.waitForTimeout(80);
    const last = (await frames(page)).at(-1)!;
    expect(last.blits, "still a gesture frame (layer blit)").toBeGreaterThan(0);
    expect(await alphaAt(page, off.x + dx, off.y), "entering avatar painted mid-drag").toBeGreaterThan(200);
    // Its centre was beyond the gesture-start snapshot's overscan: a frame that
    // shows it must come from a coverage re-capture during the drag.
    expect(await captures(page), "coverage re-captured the layer mid-drag").toBeGreaterThan(capsBefore + 1);
    await page.mouse.up();
    await settle();
    expect((await lastFull(page)).imgs.some((i) => i.src === off.src), "same avatar after release").toBe(true);
  });

  test("selection right after a zoom picks the avatar under the cursor", async ({ page }) => {
    await open(page);
    const before = await lastFull(page);
    const target = [...before.imgs].sort((a, b) => b.w - a.w)[2]!;
    const box = await canvasBox(page);
    const p = { x: box.x + center(target).x, y: box.y + center(target).y };
    await page.mouse.move(p.x, p.y);
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
    await page.mouse.click(p.x, p.y);
    await expect(page.getByText(`@${handleOfSrc(target.src)}`).first()).toBeVisible({ timeout: 5_000 });
  });
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  async function touch(cdp: CDPSession, type: string, pts: Array<{ x: number; y: number }>) {
    await cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: pts.map((p, id) => ({ x: p.x, y: p.y, id, radiusX: 2, radiusY: 2, force: 1 })),
    });
  }

  test("pinch zoom blits the world layer, keeps the midpoint anchored and settles sharp", async ({ page }) => {
    await open(page);
    const fit = await lastFull(page);
    const box = await canvasBox(page);
    const target = [...fit.imgs].sort((a, b) => b.w - a.w)[0]!;
    const midC = { x: center(target).x + 6, y: center(target).y + 4 };
    const mid = { x: box.x + midC.x, y: box.y + midC.y };
    const cdp = await page.context().newCDPSession(page);
    await resetFrames(page);
    let d = 40;
    await touch(cdp, "touchStart", [{ x: mid.x - d, y: mid.y }, { x: mid.x + d, y: mid.y }]);
    for (let i = 0; i < 8; i++) {
      d += 12;
      await touch(cdp, "touchMove", [{ x: mid.x - d, y: mid.y }, { x: mid.x + d, y: mid.y }]);
      await page.waitForTimeout(30);
    }
    const during = await frames(page);
    expect(during.filter((f) => f.blits > 0 && f.imgs.length === 0).length, "pinch frames reuse the layer").toBeGreaterThan(0);
    await touch(cdp, "touchEnd", []);
    await expect.poll(async () => (await frames(page)).at(-1)!.blits, { timeout: 3_000 }).toBe(0);
    const after = await lastFull(page);
    const t1 = after.imgs.find((i) => i.src === target.src)!;
    const k = t1.w / target.w;
    expect(k).toBeGreaterThan(1.5);
    const c0 = center(target);
    expect(Math.abs(center(t1).x - (midC.x + (c0.x - midC.x) * k))).toBeLessThan(1.5);
    expect(Math.abs(center(t1).y - (midC.y + (c0.y - midC.y) * k))).toBeLessThan(1.5);
    // Settle repaint is at device resolution: portraits are drawn individually again.
    expect(after.imgs.length).toBeGreaterThan(0);
  });

  test("a threefold pinch enlarges an unselected lone avatar after settle", async ({ page }) => {
    const { x, y, side } = await loneAvatar(page);
    const cdp = await page.context().newCDPSession(page);
    for (const d of [30, 45, 60, 75, 90]) {
      await touch(cdp, d === 30 ? "touchStart" : "touchMove", [{ x: x - d, y }, { x: x + d, y }]);
      await page.waitForTimeout(30);
    }
    await touch(cdp, "touchEnd", []);
    await expect.poll(async () => Math.abs((await lastFull(page)).imgs[0]!.w / side - 3)).toBeLessThan(.04);
  });

  test("slow touch moves (slower than the zoom quiet window) do not re-capture the layer each move", async ({ page }) => {
    await open(page);
    const box = await canvasBox(page);
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const cdp = await page.context().newCDPSession(page);
    const c0 = await captures(page);
    // Slow one-finger pan, small steps inside the overscan.
    await touch(cdp, "touchStart", [mid]);
    for (let i = 1; i <= 6; i++) {
      await touch(cdp, "touchMove", [{ x: mid.x + i * 12, y: mid.y + i * 6 }]);
      await page.waitForTimeout(260);
    }
    const panFrames = (await frames(page)).filter((f) => f.blits > 0);
    expect(panFrames.length, "pan frames blit the layer").toBeGreaterThan(0);
    expect((await captures(page)) - c0, "one capture for the whole slow pan").toBeLessThanOrEqual(1);
    await touch(cdp, "touchEnd", []);
    await expect.poll(async () => (await frames(page)).at(-1)!.blits, { timeout: 3_000 }).toBe(0);
    // Slow pinch within the reuse band: quiet pauses between moves must not
    // discard the snapshot (only a portrait it lacked may refresh it).
    const c1 = await captures(page);
    let d = 60;
    await touch(cdp, "touchStart", [{ x: mid.x - d, y: mid.y }, { x: mid.x + d, y: mid.y }]);
    for (let i = 0; i < 6; i++) {
      d += 4;
      await touch(cdp, "touchMove", [{ x: mid.x - d, y: mid.y }, { x: mid.x + d, y: mid.y }]);
      await page.waitForTimeout(260);
    }
    const pinchCaptures = (await captures(page)) - c1;
    await touch(cdp, "touchEnd", []);
    expect(pinchCaptures, `slow pinch captures (${pinchCaptures})`).toBeLessThanOrEqual(2);
  });
});
