import { describe, expect, it } from "vitest";
import { briefPairKey, buildSituationBriefPrompt, validateSituationBrief } from "./brief";
import type { CardDoc } from "./types";

function makeCard(overrides: Partial<CardDoc> & { id: string }): CardDoc {
  return {
    postId: `post-${overrides.id}`,
    rawText: "Need water on Elm Rd",
    kind: "need",
    category: "water",
    urgency: "normal",
    summary: "Needs water on Elm Rd",
    peopleCount: null,
    locationHint: "Elm Rd",
    street: "Elm Rd",
    duplicateOf: null,
    geo: null,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 900,
    modelVersion: "gemini-nano",
    authorUid: "u-1",
    authorName: "Ray",
    clientCreatedAt: 1_732_440_000_000,
    createdAtMs: 1_732_440_000_000,
    hasPendingWrites: false,
    ...overrides,
  };
}

describe("situation brief prompt & honest quote verification", () => {
  const rayNeed = makeCard({
    id: "need-ray",
    kind: "need",
    category: "medical",
    urgency: "critical",
    rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
    summary: "Insulin needs cold storage",
    authorName: "Ray",
  });
  const anaOffer = makeCard({
    id: "offer-ana",
    kind: "offer",
    category: "power",
    urgency: "normal",
    rawText: "I have a generator and an extension cord, Ana at 14 Elm",
    summary: "Generator available at 14 Elm",
    authorName: "Ana",
  });
  const resolvedNeed = makeCard({
    id: "need-resolved",
    kind: "need",
    status: "resolved",
    rawText: "Already fixed",
    summary: "Already fixed",
  });

  it("excludes resolved and folded duplicate cards and includes walking distances", () => {
    const dup = makeCard({
      id: "need-dup",
      duplicateOf: "need-ray",
      rawText: "Same water/insulin note",
    });
    const distances = new Map([[briefPairKey("need-ray", "offer-ana"), 60]]);
    const prompt = buildSituationBriefPrompt([rayNeed, anaOffer, resolvedNeed, dup], {
      boardName: "Swannanoa Demo",
      pairDistancesM: distances,
    });

    expect(prompt).toContain("Board: Swannanoa Demo");
    expect(prompt).toContain("[need-ray]");
    expect(prompt).toContain("[offer-ana]");
    expect(prompt).not.toContain("need-resolved");
    expect(prompt).not.toContain("need-dup");
    expect(prompt).toContain("need-ray <-> offer-ana: 60 m walk");
  });

  it("keeps verified verbatim matches and drops hallucinated quotes, wrong kinds, and duplicates", () => {
    const distances = new Map([[briefPairKey("need-ray", "offer-ana"), 60]]);
    const rawJson = JSON.stringify({
      headline: "1 critical medical need on Elm Rd with nearby power offer",
      summary: "Ray needs insulin refrigeration on Elm Rd. Ana has a generator 60 m away.",
      matches: [
        {
          needId: "need-ray",
          offerId: "offer-ana",
          quoteNeed: "insulin needs a fridge",
          quoteOffer: "I have a generator",
          reason: "Ana's generator can power Ray's insulin fridge",
        },
        {
          needId: "need-ray",
          offerId: "offer-ana",
          quoteNeed: "insulin needs a fridge",
          quoteOffer: "I have a generator",
          reason: "Duplicate pair should be dropped",
        },
        {
          needId: "need-ray",
          offerId: "offer-ana",
          quoteNeed: "paraphrased quote not in raw text",
          quoteOffer: "I have a generator",
          reason: "Unverified quote should be dropped",
        },
        {
          needId: "need-resolved",
          offerId: "offer-ana",
          quoteNeed: "Already fixed",
          quoteOffer: "I have a generator",
          reason: "Resolved card should be dropped",
        },
        {
          needId: "offer-ana",
          offerId: "need-ray",
          quoteNeed: "I have a generator",
          quoteOffer: "insulin needs a fridge",
          reason: "Reversed kinds should be dropped",
        },
      ],
    });

    const validated = validateSituationBrief(
      rawJson,
      [rayNeed, anaOffer, resolvedNeed],
      distances,
    );
    expect(validated).not.toBeNull();
    expect(validated?.postCount).toBe(2);
    expect(validated?.matches).toEqual([
      {
        needId: "need-ray",
        offerId: "offer-ana",
        quoteNeed: "insulin needs a fridge",
        quoteOffer: "I have a generator",
        reason: "Ana's generator can power Ray's insulin fridge",
        distanceM: 60,
      },
    ]);
  });

  it("returns null on invalid JSON or blank headline/summary", () => {
    expect(validateSituationBrief("not json", [rayNeed])).toBeNull();
    expect(
      validateSituationBrief(JSON.stringify({ headline: "   ", summary: "ok", matches: [] }), [
        rayNeed,
      ]),
    ).toBeNull();
  });
});
