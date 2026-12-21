import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getProposalSeedById } from "../../server/src/proposalCatalog.js";
import {
  FALLBACK_PROPOSALS,
  LANDING_PROPOSAL_ID,
  mapApiProposal,
  resolveLandingProposalId,
  type ProposalApiItem,
} from "./proposals.js";
import {
  HASHSTONE_WAYSTONE_PRESENTATION_DTO,
  answerNoun,
  getProposalPresentation,
  sanitizeServerPresentation,
  stanceChipClass,
  stanceColor,
  stanceColors,
  stanceLabels,
  stanceMark,
  stancePaletteId,
  stanceZoneRgb,
} from "./proposalPresentation.js";
import { listOverviewPrivateDrafts } from "../utils/consensusOverview.js";
import { CLUSTER_HALO_PREFERENCE_GRADIENTS } from "../utils/clusterHalo.js";
import { toolbarStanceMeta } from "../utils/stanceChoice.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const seed = getProposalSeedById("hashstone-waystone");

/** The catalog item exactly as GET /api/proposals sends it (now to everyone). */
function serverItem(): ProposalApiItem {
  assert.ok(seed);
  return {
    id: seed.id,
    slug: seed.id,
    bip_number: null,
    kind: "topic",
    short_name: seed.shortName,
    title: seed.title,
    description: seed.description,
    order: seed.order,
    admin_only: seed.adminOnly,
    status: seed.status,
    theme_key: seed.themeKey,
    empty_message: seed.emptyMessage,
    presentation: JSON.parse(JSON.stringify(seed.presentation)),
  };
}

/**
 * A private-draft catalog item as the server sends it only to the privileged
 * editor (shape of the strict-test-mode fixture; not a production seed).
 */
function privateDraftItem(): ProposalApiItem {
  return {
    id: "fixture-private-draft",
    slug: "fixture-private-draft",
    bip_number: null,
    kind: "topic",
    short_name: "Fixture draft question",
    title: "Fixture draft question",
    description: "Which fixture option do you prefer?",
    order: 90,
    admin_only: true,
    status: "draft",
    theme_key: "nebula-silver",
    empty_message: "No fixture preferences recorded yet.",
    presentation: {
      ...JSON.parse(JSON.stringify(HASHSTONE_WAYSTONE_PRESENTATION_DTO)),
      question: "Which fixture option do you prefer?",
      labels: {
        against: { full: "Fixture left", short: "Fixture left" },
        neutral: { full: "Fixture undecided", short: "Fixture undecided" },
        approve: { full: "Fixture right", short: "Fixture right" },
      },
    },
  };
}

test("server seed: the comparison is published — enabled, public, ongoing, first, homepage", () => {
  assert.ok(seed);
  assert.equal(seed.enabled, true);
  assert.equal(seed.adminOnly, false);
  assert.equal(seed.status, "ongoing");
  assert.equal(seed.order, 0);
  assert.equal(LANDING_PROPOSAL_ID, "hashstone-waystone");
  assert.equal(seed.bipNumber, null);
  assert.equal(seed.title, "Hashstone or Waystone?");
  assert.equal(seed.description, "Which Bitcoin signature upgrade do you prefer?");
  assert.deepEqual(
    seed.presentation?.sources.map((s) => s.href),
    [
      "https://hashstone.org/",
      "https://delvingbitcoin.org/t/waystone-bitcoin-cryptography-upgrade-proposal/3789",
      "https://x.com/jamesob/status/2134370897813196885",
      "https://x.com/benthecarman/status/2134377476717785493",
      "https://x.com/TheBlueMatt/status/2133687846263492832",
      "https://x.com/darosior/status/2133693412654170486",
    ]
  );
});

test("frontend published wording equals the server seed exactly", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(HASHSTONE_WAYSTONE_PRESENTATION_DTO)), seed!.presentation);
});

test("the public startup fallback lists it first with its own wording (no generic flash)", () => {
  const fb = FALLBACK_PROPOSALS.find((p) => p.id === "hashstone-waystone");
  assert.ok(fb);
  assert.equal(FALLBACK_PROPOSALS[0]!.id, "hashstone-waystone");
  assert.equal(fb!.adminOnly, false);
  assert.equal(fb!.status, "ongoing");
  assert.equal(fb!.title, seed!.title);
  assert.equal(fb!.description, seed!.description);
  assert.equal(fb!.themeKey, seed!.themeKey);
  assert.equal(fb!.emptyMessage, seed!.emptyMessage);
  assert.equal(resolveLandingProposalId(FALLBACK_PROPOSALS), "hashstone-waystone");
  assert.equal(stancePaletteId(fb), "preference");
  assert.deepEqual(stanceLabels(fb), { against: "Hashstone", neutral: "No preference yet", approve: "Waystone" });
  assert.deepEqual(getProposalPresentation(fb), getProposalPresentation(mapApiProposal(serverItem())));
  // No private draft is ever in the public fallback.
  assert.equal(FALLBACK_PROPOSALS.some((p) => p.adminOnly), false);
});

test("the real server payload passes the client sanitizer as a preference question", () => {
  const p = mapApiProposal(serverItem());
  assert.equal(p.kind, "topic");
  assert.equal(p.adminOnly, false);
  assert.ok(p.presentation, "presentation accepted");
  assert.equal(stancePaletteId(p), "preference");
  assert.equal(answerNoun(p), "preference");
  // Alphabetical, left to right; the middle answer is a recorded answer of its own.
  assert.deepEqual(stanceLabels(p), {
    against: "Hashstone",
    neutral: "No preference yet",
    approve: "Waystone",
  });
  assert.equal(getProposalPresentation(p).question, "Which Bitcoin signature upgrade do you prefer?");
  assert.deepEqual(
    getProposalPresentation(p).comparison?.map((c) => [c.stance, c.heading]),
    [
      ["against", "Hashstone"],
      ["approve", "Waystone"],
    ]
  );
  assert.equal(stanceMark(p, "against"), "hash-stone");
  assert.equal(stanceMark(p, "support"), "waymarker");
  assert.equal(stanceMark(p, "neutral"), null);
});

test("preference wording never says approve/against or yes/no", () => {
  const p = mapApiProposal(serverItem());
  const labels = [
    ...Object.values(stanceLabels(p)),
    ...["against", "neutral", "approve"].map((k) => toolbarStanceMeta(k, p)?.fullLabel ?? ""),
  ];
  for (const label of labels) {
    assert.doesNotMatch(label, /^(approve|against|neutral|yes|no|support|don't know|undecided)$/i, label);
    assert.doesNotMatch(label, /\b(approve|against|support)\b/i, label);
  }
});

test("preference colours: equal-weight impartial accents, no red or green", () => {
  const p = mapApiProposal(serverItem());
  for (const surface of ["base", "ring", "header", "word", "overviewStar", "overviewSwatch", "overviewValue"] as const) {
    const c = stanceColors(p, surface);
    assert.notEqual(c.against, c.approve, surface);
    for (const v of Object.values(c)) {
      assert.doesNotMatch(v, /#(ef4444|22c55e|dc2626|16a34a)|220, ?38, ?38|34, ?197, ?94/i, `${surface}: ${v}`);
    }
  }
  const [ar, , ab] = stanceZoneRgb(p, "against");
  const [pr, , pb] = stanceZoneRgb(p, "approve");
  // Neither side is value-coded: both are blue-family hues, not red vs green.
  assert.ok(ar < ab && pr < pb, "both sides are blue-family hues");
  // Equal visual weight: WCAG relative luminance within 0.1, both readable on the dark sky.
  const lum = (rgb: readonly number[]) => {
    const [r, g, b] = rgb.map((c) => {
      const v = c / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const la = lum(stanceZoneRgb(p, "against"));
  const lp = lum(stanceZoneRgb(p, "approve"));
  assert.ok(Math.abs(la - lp) < 0.1, `comparable luminance ${la.toFixed(3)} vs ${lp.toFixed(3)}`);
  const sky = 0.01; // ≈ #0b1020
  for (const l of [la, lp]) assert.ok((l + 0.05) / (sky + 0.05) >= 4.5, "AA contrast on the sky");
  assert.deepEqual(
    ["against", "neutral", "approve"].map((k) => stanceChipClass(p, k as "against")),
    ["stanceSeg--periwinkle", "stanceSeg--silver", "stanceSeg--teal"]
  );
  for (const g of Object.values(CLUSTER_HALO_PREFERENCE_GRADIENTS)) {
    assert.doesNotMatch(g.center, /255, 40, 40|40, 255, 120/);
  }
});

test("existing galaxies keep their wording, colours and chips", () => {
  const coin = FALLBACK_PROPOSALS.find((p) => p.id === "quantum-freeze")!;
  const bip = FALLBACK_PROPOSALS.find((p) => p.id === "bip110")!;
  assert.equal(answerNoun(coin), "stance");
  assert.equal(answerNoun(bip), "stance");
  assert.equal(stancePaletteId(coin), "topic");
  assert.equal(stancePaletteId(bip), "bip");
  assert.equal(stanceColor(bip, "against"), stanceColor(null, "against"));
  assert.deepEqual(
    ["against", "neutral", "approve"].map((k) => stanceChipClass(coin, k as "against")),
    ["stanceSeg--red", "stanceSeg--white", "stanceSeg--green"]
  );
  assert.deepEqual(
    ["against", "neutral", "approve"].map((k) => stanceChipClass(bip, k as "against")),
    ["stanceSeg--red", "stanceSeg--gray", "stanceSeg--green"]
  );
  assert.deepEqual(stanceZoneRgb(bip, "approve"), [34, 197, 94]);
});

test("sanitizer rejects malformed or unsafe server wording as a whole", () => {
  const good = () => JSON.parse(JSON.stringify(seed!.presentation));
  assert.ok(sanitizeServerPresentation(good()));
  const cases: Array<[string, (x: Record<string, any>) => void]> = [
    ["unknown palette", (x) => (x.palette = "red")],
    ["javascript link", (x) => (x.sources[0].href = "javascript:alert(1)")],
    ["plain http link", (x) => (x.sources[0].href = "http://hashstone.org/")],
    ["credentials in link", (x) => (x.sources[0].href = "https://u:p@hashstone.org/")],
    ["unknown mark", (x) => (x.marks.against = "logo")],
    ["missing label", (x) => delete x.labels.neutral],
    ["non-string label", (x) => (x.labels.approve.full = { html: "<b>x</b>" })],
    ["oversized text", (x) => (x.scope = "x".repeat(5000))],
    ["neutral comparison", (x) => (x.comparison[0].stance = "neutral")],
    ["missing question", (x) => delete x.question],
  ];
  for (const [name, mutate] of cases) {
    const x = good();
    mutate(x);
    assert.equal(sanitizeServerPresentation(x), null, name);
  }
  assert.equal(sanitizeServerPresentation(null), null);
  assert.equal(sanitizeServerPresentation("text"), null);
});

test("a rejected or absent presentation falls back to generic topic wording, never another topic's", () => {
  // The published comparison keeps its own published wording.
  const published = serverItem();
  published.presentation = { palette: "nope" };
  assert.deepEqual(stanceLabels(mapApiProposal(published)), {
    against: "Hashstone",
    neutral: "No preference yet",
    approve: "Waystone",
  });
  // Any other topic (e.g. a private draft) falls back to generic wording.
  const item = privateDraftItem();
  item.presentation = { palette: "nope" };
  const p = mapApiProposal(item);
  assert.equal(p.presentation, null);
  assert.deepEqual(stanceLabels(p), { against: "No", neutral: "Don't know", approve: "Yes" });
  // A BIP never takes server-held wording.
  const bipItem = { ...serverItem(), id: "bip999", bip_number: 999 };
  assert.equal("presentation" in mapApiProposal(bipItem), false);
});

test("private draft wording is not bundled: the public fallback and sources never contain the fixture", () => {
  assert.equal(FALLBACK_PROPOSALS.some((p) => p.adminOnly), false);
  const srcRoot = path.resolve(here, "..");
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(t|j)sx?$/.test(e.name) && !/\.test\.(t|j)sx?$/.test(e.name)) {
        const text = fs.readFileSync(full, "utf8");
        if (/fixture-private-draft|Fixture draft question|Fixture left/i.test(text)) offenders.push(path.relative(srcRoot, full));
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(offenders, []);
});

test("overview lists admin-only drafts only from this session's catalog, apart from public sections", () => {
  const draft = mapApiProposal(privateDraftItem());
  assert.deepEqual(listOverviewPrivateDrafts(FALLBACK_PROPOSALS), []);
  assert.deepEqual(listOverviewPrivateDrafts([mapApiProposal(serverItem())]), []);
  assert.deepEqual(
    listOverviewPrivateDrafts([...FALLBACK_PROPOSALS, draft]).map((p) => p.id),
    ["fixture-private-draft"]
  );
});

test("own answers: ongoing proposals and admin-only drafts only (never final or public drafts)", async () => {
  const { acceptsOwnAnswers } = await import("./proposals.js");
  assert.equal(acceptsOwnAnswers({ status: "ongoing", adminOnly: false }), true);
  assert.equal(acceptsOwnAnswers({ status: "draft", adminOnly: true }), true);
  assert.equal(acceptsOwnAnswers({ status: "draft", adminOnly: false }), false);
  assert.equal(acceptsOwnAnswers({ status: "final", adminOnly: true }), false);
  assert.equal(acceptsOwnAnswers(null), false);
  assert.equal(acceptsOwnAnswers(mapApiProposal(serverItem())), true);
  assert.equal(acceptsOwnAnswers(mapApiProposal(privateDraftItem())), true);
});
