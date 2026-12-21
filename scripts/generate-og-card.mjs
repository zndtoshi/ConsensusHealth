/** Build the public homepage preview from the same catalog as the landing view.
 * Runs after Vite; no browser, live API, account data or network access needed. */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { ProposalMark } from "../src/components/ProposalMark.jsx";
import { FALLBACK_PROPOSALS, proposalPath, resolveLandingProposalId } from "../src/config/proposals.ts";
import { stanceColor, stanceMark, stanceShortLabels } from "../src/config/proposalPresentation.ts";

const dist = new URL("../dist/", import.meta.url);
const origin = "https://consensus.health";
const fontfile = fileURLToPath(new URL("./assets/share-card/DejaVuSans-Bold.ttf", import.meta.url));
const xml = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const publicCatalog = FALLBACK_PROPOSALS.filter(p => p.enabled && !p.adminOnly && p.status !== "draft");
const proposal = publicCatalog.find(p => p.id === resolveLandingProposalId(publicCatalog));
if (!proposal) throw new Error("No public landing galaxy to share");
const { title, description } = proposal;
// The card wears the landing question's own answer colours (e.g. Coin freeze:
// red / white / green), never another galaxy's theme.
const inks = ["against", "approve"].map(side => stanceColor(proposal, side));
const marked = ["against", "approve"].every(side => stanceMark(proposal, side));

// Render and measure real text with the bundled font; long future titles and
// subtitles wrap and shrink to stay inside their own box.
async function label(value, color, size, box, align = "center") {
  for (; size >= 12; size -= 2) {
    const { data, info } = await sharp({ text: {
      text: `<span foreground="${color}">${xml(value)}</span>`, fontfile,
      font: `DejaVu Sans Bold ${size}`, dpi: 72, width: box.w,
      align, wrap: "word-char", rgba: true,
    } }).png().toBuffer({ resolveWithObject: true });
    if (info.height <= box.h && info.width <= box.w) return {
      input: data, left: box.x + (align === "left" ? 0 : Math.floor((box.w - info.width) / 2)),
      top: box.y + Math.floor((box.h - info.height) / 2),
    };
  }
  throw new Error("Share card text does not fit: " + value);
}

function emblem(side, x, ink) {
  const key = stanceMark(proposal, side);
  if (!key) return "";
  const mark = renderToStaticMarkup(createElement(ProposalMark, { mark: key, size: 106 }));
  return `<g transform="translate(${x} 260)" color="${ink}">
    <circle cx="53" cy="53" r="66" fill="${ink}" fill-opacity=".06" stroke="${ink}" stroke-opacity=".26"/>
    ${mark}</g>`;
}
const logo = (await readFile(new URL("../public/favicon.svg", import.meta.url), "utf8"))
  .replace('width="64" height="64"', 'width="34" height="34"');
const stars = Array.from({ length: 80 }, (_, i) =>
  `<circle cx="${(i * 391 + i*i*3) % 1200}" cy="${(i * 163 + i*i*7) % 630}" r="${i % 5 ? 1 : 1.7}" opacity="${i % 3 ? ".24" : ".46"}"/>`).join("");
const backdrop = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
  <defs><radialGradient id="h"><stop stop-color="${inks[0]}" stop-opacity=".17"/><stop offset="1" stop-color="${inks[0]}" stop-opacity="0"/></radialGradient>
  <radialGradient id="w"><stop stop-color="${inks[1]}" stop-opacity=".17"/><stop offset="1" stop-color="${inks[1]}" stop-opacity="0"/></radialGradient></defs>
  <rect width="1200" height="630" fill="#0b1120"/>
  <ellipse cx="68" cy="330" rx="532" ry="400" fill="url(#h)"/><ellipse cx="1132" cy="330" rx="532" ry="400" fill="url(#w)"/>
  <g fill="#c9d2ee">${stars}</g><g transform="translate(56 46)">${logo}</g>
  <path d="M56 107H1144 M56 525H1144" stroke="#adb9d3" stroke-opacity=".18"/>
  ${emblem("against", 88, inks[0])}${emblem("approve", 1006, inks[1])}</svg>`;
// A question without identity marks shows its three answers instead, each in
// its own colour, so the card reads as that question at a glance.
async function answerRow() {
  if (marked) return { outlines: "", labels: [] };
  const words = stanceShortLabels(proposal);
  const sides = ["against", "neutral", "approve"];
  const texts = await Promise.all(sides.map(async side => {
    const { data, info } = await sharp({ text: {
      text: `<span foreground="${stanceColor(proposal, side)}">${xml(words[side])}</span>`, fontfile,
      font: "DejaVu Sans Bold 22", dpi: 72, rgba: true,
    } }).png().toBuffer({ resolveWithObject: true });
    return { side, data, w: info.width, h: info.height };
  }));
  const padX = 22, gap = 18, height = 46, top = 466;
  const total = texts.reduce((n, t) => n + t.w + padX * 2, 0) + gap * (texts.length - 1);
  if (total > 1088) throw new Error("Share card answers do not fit");
  let x = Math.round((1200 - total) / 2);
  let outlines = "";
  const labels = [];
  for (const t of texts) {
    const w = t.w + padX * 2, ink = stanceColor(proposal, t.side);
    outlines += `<rect x="${x}" y="${top}" width="${w}" height="${height}" rx="23" fill="${ink}" fill-opacity=".1" stroke="${ink}" stroke-opacity=".7" stroke-width="2"/>`;
    labels.push({ input: t.data, left: x + padX, top: top + Math.floor((height - t.h) / 2) });
    x += w + gap;
  }
  return { outlines, labels };
}
const answers = await answerRow();
// Before the card's own closing tag (the embedded logo has one of its own).
const end = backdrop.lastIndexOf("</svg>");
const card = backdrop.slice(0, end) + answers.outlines + backdrop.slice(end);
const png = await sharp(Buffer.from(card)).composite(await Promise.all([
  label("Consensus Health", "#e7edf8", 23, { x: 102, y: 44, w: 450, h: 38 }, "left"),
  label("BITCOIN DEBATE", "#bccbe0", 17, { x: 270, y: 175, w: 660, h: 38 }),
  label(title, "#f8faff", 54, { x: 222, y: 215, w: 756, h: 134 }),
  label(description, "#c7d4e5", 26, { x: 208, y: 355, w: 784, h: marked ? 102 : 100 }),
  label("consensus.health", "#aebed4", 19, { x: 270, y: 547, w: 660, h: 32 }),
]).then(parts => [...parts, ...answers.labels])).png().toBuffer();

const digest = createHash("sha256").update(png).digest("hex").slice(0, 16);
const file = `assets/share-${proposal.id}-${digest}.png`;
const image = `${origin}/${file}`;
const alt = `${title} ${description} — Consensus Health`;
const tags = Object.entries({
  "og:title": title, "og:description": description, "og:url": origin + "/",
  "og:image": image, "og:image:width": "1200", "og:image:height": "630",
  "og:image:type": "image/png", "og:image:alt": alt,
  "twitter:card": "summary_large_image", "twitter:title": title,
  "twitter:description": description, "twitter:image": image, "twitter:image:alt": alt,
}).map(([k, v]) => `<meta ${k.startsWith("og:") ? "property" : "name"}="${k}" content="${xml(v)}" />`).join("\n    ");
const index = new URL("index.html", dist);
const generic = new URL("spa.html", dist);
// Vite empties dist for every build. Keep the generic shell for other links;
// don't overwrite it when regenerating the preview against an existing build.
await copyFile(index, generic, constants.COPYFILE_EXCL).catch(e => { if (e.code !== "EEXIST") throw e; });
const template = await readFile(generic, "utf8");
const slot = /<!-- share-card:start -->[\s\S]*?<!-- share-card:end -->/;
if (!slot.test(template)) throw new Error("Missing share card slot in built HTML");
await mkdir(new URL("assets/", dist), { recursive: true });
await writeFile(new URL(file, dist), png);
await writeFile(index, template.replace(slot, () => tags));
await writeFile(new URL("landing-share-path.txt", dist), proposalPath(proposal.id, publicCatalog));
console.log(`Homepage share card: ${title} → /${file}`);
