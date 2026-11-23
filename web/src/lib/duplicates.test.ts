import { describe, expect, it, vi } from "vitest";
import { normalizeStreetName } from "./address";
import {
  checkDuplicateForDraft,
  findDuplicateCandidates,
  validateDuplicateResult,
} from "./duplicates";
import {
  decodeMapV1,
  encodeCoords,
  MAP_ATTRIBUTION,
  MAP_ENCODING_VERSION,
  type EncodedBuilding,
  type EncodedMapV1,
  type XY,
} from "./mapdata";
import type { MapWithOptionalCenter } from "./placement";
import type { CardDoc, StructuredCardDraft } from "./types";

const CENTER = { lat: 35.601, lng: -82.3985 };

function rectRing(cx: number, cy: number, w = 12, h = 10): XY[] {
  return [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2],
  ];
}

function makeBuilding(
  id: string,
  cx: number,
  cy: number,
  opts: Partial<EncodedBuilding> = {},
): EncodedBuilding {
  return {
    id,
    ring: encodeCoords(rectRing(cx, cy)),
    cx,
    cy,
    areaM2: 120,
    houseNumber: null,
    houseNumberText: null,
    addrStreet: null,
    streetId: "st-oak-street",
    distToStreetM: Math.abs(cy),
    side: cy >= 0 ? 1 : -1,
    streetPosM: cx,
    ...opts,
  };
}

function makeSyntheticMap(): MapWithOptionalCenter {
  const encoded: EncodedMapV1 = {
    streets: [
      {
        id: "st-oak-street",
        name: "Oak Street",
        normalizedKey: normalizeStreetName("Oak Street"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [300, 0]])],
      },
      {
        id: "st-elm-road",
        name: "Elm Road",
        normalizedKey: normalizeStreetName("Elm Road"),
        roadClass: "tertiary",
        polylines: [encodeCoords([[0, 40], [300, 40]])],
      },
    ],
    buildings: [
      makeBuilding("b-oak-10", 30, 14, {
        houseNumber: 10,
        houseNumberText: "10",
        addrStreet: "Oak Street",
        streetId: "st-oak-street",
      }),
      makeBuilding("b-elm-12", 50, 52, {
        houseNumber: 12,
        houseNumberText: "12",
        addrStreet: "Elm Road",
        streetId: "st-elm-road",
      }),
      makeBuilding("b-elm-280", 280, 52, {
        houseNumber: 280,
        houseNumberText: "280",
        addrStreet: "Elm Road",
        streetId: "st-elm-road",
      }),
    ],
    addresses: [],
    bounds: { minX: -20, minY: -40, maxX: 320, maxY: 160 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };
  return { ...decodeMapV1(encoded), center: CENTER };
}

function makeCard(overrides: Partial<CardDoc> = {}): CardDoc {
  return {
    id: overrides.id ?? "c1",
    postId: "p1",
    rawText: "Two families at 210 Whitson Ave are out of drinking water.",
    kind: "need",
    category: "water",
    urgency: "high",
    summary: "Need drinking water for 2 families",
    peopleCount: 7,
    locationHint: "210 Whitson Ave",
    street: "Whitson Avenue",
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 3200,
    modelVersion: "gemini-nano",
    authorUid: "u1",
    authorName: "Ray",
    clientCreatedAt: 1000,
    createdAtMs: 1000,
    hasPendingWrites: false,
    ...overrides,
  };
}

function makeDraft(overrides: Partial<StructuredCardDraft> = {}): StructuredCardDraft {
  return {
    kind: "need",
    category: "water",
    urgency: "high",
    summary: "Out of drinking water on Whitson Ave",
    peopleCount: 7,
    locationHint: "210 Whitson Ave",
    street: "Whitson Avenue",
    ...overrides,
  };
}

describe("findDuplicateCandidates", () => {
  it("filters out different kind, resolved cards, and cards that are already duplicates", () => {
    const draft = makeDraft({ kind: "need", street: "Whitson Avenue" });
    const cards = [
      makeCard({ id: "offer-same-street", kind: "offer", street: "Whitson Avenue" }),
      makeCard({ id: "resolved-same-street", kind: "need", status: "resolved", street: "Whitson Avenue" }),
      makeCard({ id: "dup-same-street", kind: "need", duplicateOf: "orig-1", street: "Whitson Avenue" }),
      makeCard({ id: "valid-same-street", kind: "need", status: "open", street: "Whitson Avenue" }),
    ];

    const candidates = findDuplicateCandidates(draft, cards);
    expect(candidates.map((c) => c.id)).toEqual(["valid-same-street"]);
  });

  it("matches same snapped street case-insensitively and excludes other streets", () => {
    const draft = makeDraft({ street: "whitson avenue" });
    const cards = [
      makeCard({ id: "whitson", street: "Whitson Avenue" }),
      makeCard({ id: "park", street: "Park Street", locationHint: "14 Park St" }),
    ];

    const candidates = findDuplicateCandidates(draft, cards);
    expect(candidates.map((c) => c.id)).toEqual(["whitson"]);
  });

  it("matches cards placed within 80 m of each other even on different streets", () => {
    const map = makeSyntheticMap();
    // 10 Oak Street is at (30, 14); 12 Elm Road is at (50, 52) -> distance ~42.9 m (<= 80 m)
    // 280 Elm Road is at (280, 52) -> distance ~252.9 m (> 80 m)
    const draft = makeDraft({
      locationHint: "10 Oak Street",
      street: "Oak Street",
    });
    const nearOnElm = makeCard({
      id: "near-elm",
      locationHint: "12 Elm Road",
      street: "Elm Road",
    });
    const farOnElm = makeCard({
      id: "far-elm",
      locationHint: "280 Elm Road",
      street: "Elm Road",
    });

    const candidates = findDuplicateCandidates(draft, [nearOnElm, farOnElm], { map });
    expect(candidates.map((c) => c.id)).toEqual(["near-elm"]);
  });

  it("matches when neither has a place and the categories match", () => {
    const draft = makeDraft({
      category: "medical",
      locationHint: null,
      street: null,
    });
    const sameCatNoPlace = makeCard({
      id: "no-place-medical",
      category: "medical",
      locationHint: null,
      street: null,
    });
    const diffCatNoPlace = makeCard({
      id: "no-place-water",
      category: "water",
      locationHint: null,
      street: null,
    });
    const sameCatWithPlace = makeCard({
      id: "placed-medical",
      category: "medical",
      locationHint: "100 Whitson Ave",
      street: "Whitson Avenue",
    });

    const candidates = findDuplicateCandidates(draft, [
      sameCatNoPlace,
      diffCatNoPlace,
      sameCatWithPlace,
    ]);
    expect(candidates.map((c) => c.id)).toEqual(["no-place-medical"]);
  });

  it("ranks same category first, then newest, and caps results at 4", () => {
    const draft = makeDraft({
      category: "water",
      street: "Whitson Avenue",
    });
    const cards = [
      makeCard({ id: "other-new", category: "food", street: "Whitson Avenue", clientCreatedAt: 9000 }),
      makeCard({ id: "water-old", category: "water", street: "Whitson Avenue", clientCreatedAt: 1000 }),
      makeCard({ id: "water-mid", category: "water", street: "Whitson Avenue", clientCreatedAt: 2000 }),
      makeCard({ id: "water-new", category: "water", street: "Whitson Avenue", clientCreatedAt: 3000 }),
      makeCard({ id: "other-old", category: "power", street: "Whitson Avenue", clientCreatedAt: 500 }),
    ];

    const candidates = findDuplicateCandidates(draft, cards);
    expect(candidates).toHaveLength(4);
    expect(candidates.map((c) => c.id)).toEqual([
      "water-new",
      "water-mid",
      "water-old",
      "other-new",
    ]);
  });
});

describe("validateDuplicateResult", () => {
  const rawNote = "Still no drinking water for our two families at 210 Whitson Ave.";
  const candidate = makeCard({ id: "seed-ray-water_0" });

  it("accepts a known candidate id with a verbatim quote from the new note", () => {
    const json = JSON.stringify({
      sameAs: "seed-ray-water_0",
      quote: "no drinking water for our two families",
    });
    const res = validateDuplicateResult(json, rawNote, [candidate]);
    expect(res).toEqual({
      sameAs: "seed-ray-water_0",
      card: candidate,
      quote: "no drinking water for our two families",
    });
  });

  it("drops the result if sameAs is an unknown candidate id", () => {
    const json = JSON.stringify({
      sameAs: "unknown-card-id",
      quote: "no drinking water for our two families",
    });
    expect(validateDuplicateResult(json, rawNote, [candidate])).toBeNull();
  });

  it("drops the result if quote fails verifyQuote (paraphrased or missing)", () => {
    const paraphrased = JSON.stringify({
      sameAs: "seed-ray-water_0",
      quote: "families need bottled water urgently",
    });
    expect(validateDuplicateResult(paraphrased, rawNote, [candidate])).toBeNull();

    const emptyQuote = JSON.stringify({
      sameAs: "seed-ray-water_0",
      quote: null,
    });
    expect(validateDuplicateResult(emptyQuote, rawNote, [candidate])).toBeNull();
  });
});

describe("checkDuplicateForDraft", () => {
  const rawNote = "Still no drinking water for our two families at 210 Whitson Ave.";
  const candidate = makeCard({ id: "seed-ray-water_0" });

  it("makes zero model calls when there are no candidates", async () => {
    const runner = vi.fn();
    const res = await checkDuplicateForDraft({
      rawText: rawNote,
      draft: makeDraft({ street: "Park Street", locationHint: "14 Park St" }),
      cards: [candidate],
      onDeviceStatus: "available",
      isOnline: true,
      runModel: runner,
    });
    expect(res).toBeNull();
    expect(runner).not.toHaveBeenCalled();
  });

  it("skips cleanly with zero model calls when simulated offline and Nano is not available", async () => {
    const runner = vi.fn();
    const res = await checkDuplicateForDraft({
      rawText: rawNote,
      draft: makeDraft(),
      cards: [candidate],
      onDeviceStatus: "unavailable",
      isOnline: true,
      simulatedOffline: true,
      runModel: runner,
    });
    expect(res).toBeNull();
    expect(runner).not.toHaveBeenCalled();
  });

  it("runs on-device when simulated offline and Nano is available", async () => {
    const runner = vi.fn().mockResolvedValue({
      text: JSON.stringify({
        sameAs: "seed-ray-water_0",
        quote: "no drinking water for our two families",
      }),
      aiSource: "on_device" as const,
    });
    const res = await checkDuplicateForDraft({
      rawText: rawNote,
      draft: makeDraft(),
      cards: [candidate],
      onDeviceStatus: "available",
      isOnline: true,
      simulatedOffline: true,
      runModel: runner,
    });
    expect(runner).toHaveBeenCalledWith(expect.any(String), false);
    expect(res?.aiSource).toBe("on_device");
    expect(res?.sameAs).toBe("seed-ray-water_0");
  });
});
