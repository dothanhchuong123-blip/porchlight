import { describe, expect, it } from "vitest";
import {
  applyHazardsToGraph,
  buildAttributedStreetGraph,
  type PlacedHazardCard,
} from "../features/map/hazardGraph.ts";
import { normalizeStreetName } from "./address.ts";
import {
  decodeMapV1,
  encodeCoords,
  MAP_ATTRIBUTION,
  MAP_ENCODING_VERSION,
  type DecodedMap,
  type EncodedMapV1,
  type XY,
} from "./mapdata.ts";
import { isCompatibleMatch, isRelevantPair, synthesizeSupplyChains } from "./supplyChain.ts";
import type { CardDoc, Category, Kind } from "./types.ts";

function rectRing(cx: number, cy: number): XY[] {
  return [
    [cx - 5, cy - 5],
    [cx + 5, cy - 5],
    [cx + 5, cy + 5],
    [cx - 5, cy + 5],
  ];
}

function makeNeighborhoodMap(): DecodedMap {
  const encoded: EncodedMapV1 = {
    streets: [
      {
        id: "st-oak",
        name: "Oak St",
        normalizedKey: normalizeStreetName("Oak St"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [450, 0]])],
      },
      {
        id: "st-elm",
        name: "Elm Rd",
        normalizedKey: normalizeStreetName("Elm Rd"),
        roadClass: "residential",
        polylines: [encodeCoords([[150, 0], [150, 200]])],
      },
    ],
    buildings: [
      {
        id: "b-gen",
        ring: encodeCoords(rectRing(20, 12)),
        cx: 20,
        cy: 12,
        areaM2: 100,
        houseNumber: 14,
        houseNumberText: "14",
        addrStreet: "Oak St",
        streetId: "st-oak",
        distToStreetM: 12,
        side: 1,
        streetPosM: 20,
      },
      {
        id: "b-cord",
        ring: encodeCoords(rectRing(140, 12)),
        cx: 140,
        cy: 12,
        areaM2: 100,
        houseNumber: 50,
        houseNumberText: "50",
        addrStreet: "Oak St",
        streetId: "st-oak",
        distToStreetM: 12,
        side: 1,
        streetPosM: 140,
      },
      {
        id: "b-need-1",
        ring: encodeCoords(rectRing(138, 60)),
        cx: 138,
        cy: 60,
        areaM2: 100,
        houseNumber: 10,
        houseNumberText: "10",
        addrStreet: "Elm Rd",
        streetId: "st-elm",
        distToStreetM: 12,
        side: 1,
        streetPosM: 60,
      },
      {
        id: "b-need-2",
        ring: encodeCoords(rectRing(138, 95)),
        cx: 138,
        cy: 95,
        areaM2: 100,
        houseNumber: 20,
        houseNumberText: "20",
        addrStreet: "Elm Rd",
        streetId: "st-elm",
        distToStreetM: 12,
        side: 1,
        streetPosM: 95,
      },
      {
        id: "b-need-3",
        ring: encodeCoords(rectRing(138, 130)),
        cx: 138,
        cy: 130,
        areaM2: 100,
        houseNumber: 30,
        houseNumberText: "30",
        addrStreet: "Elm Rd",
        streetId: "st-elm",
        distToStreetM: 12,
        side: 1,
        streetPosM: 130,
      },
      {
        id: "b-far-need",
        ring: encodeCoords(rectRing(420, 12)),
        cx: 420,
        cy: 12,
        areaM2: 100,
        houseNumber: 90,
        houseNumberText: "90",
        addrStreet: "Oak St",
        streetId: "st-oak",
        distToStreetM: 12,
        side: 1,
        streetPosM: 420,
      },
    ],
    addresses: [],
    bounds: { minX: -20, minY: -20, maxX: 480, maxY: 220 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };
  return decodeMapV1(encoded);
}

function makeCard(
  id: string,
  kind: Kind,
  category: Category,
  summary: string,
  extra: Partial<CardDoc> = {},
): CardDoc {
  return {
    id,
    postId: `post-${id}`,
    rawText: extra.rawText ?? summary,
    kind,
    category,
    urgency: extra.urgency ?? "high",
    summary,
    peopleCount: null,
    locationHint: null,
    status: extra.status ?? "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "test",
    fallbackReason: null,
    latencyMs: 100,
    modelVersion: "test",
    authorUid: "u1",
    authorName: "Tester",
    clientCreatedAt: 1_764_000_000_000,
    createdAtMs: 1_764_000_000_000,
    hasPendingWrites: false,
    ...extra,
  };
}

describe("supplyChain solver", () => {
  const nowMs = 1_764_000_000_000;

  it("discovers capacitated 1-to-3 allocation and 2-offer power-bridge chains while rejecting incompatible pairs", () => {
    const map = makeNeighborhoodMap();
    const graph = buildAttributedStreetGraph(map);

    expect(isCompatibleMatch("medical", "power")).toBe(true);
    expect(isCompatibleMatch("transport", "power")).toBe(false);
    expect(isCompatibleMatch("other", "supplies")).toBe(false);

    const placed: PlacedHazardCard[] = [
      {
        card: makeCard("off-gen", "offer", "power", "Honda generator", {
          rawText: "Honda generator at 14 Oak St can power 3 fridges",
          supplyCapability: {
            item: "generator power",
            capacityCount: 3,
            quote: "can power 3 fridges",
          },
        }),
        placement: { kind: "house", buildingId: "b-gen", precision: "address" },
      },
      {
        card: makeCard("off-cord", "offer", "supplies", "100 ft heavy extension cord", {
          rawText: "Have 100 ft heavy extension cord on Oak St",
          supplyCapability: {
            item: "extension cord",
            capacityCount: 1,
            quote: "100 ft heavy extension cord",
          },
        }),
        placement: { kind: "house", buildingId: "b-cord", precision: "address" },
      },
      {
        card: makeCard("need-med-1", "need", "medical", "Insulin fridge outage", {
          urgency: "critical",
        }),
        placement: { kind: "house", buildingId: "b-need-1", precision: "address" },
      },
      {
        card: makeCard("need-med-2", "need", "medical", "CPAP battery backup", {
          urgency: "high",
        }),
        placement: { kind: "house", buildingId: "b-need-2", precision: "address" },
      },
      {
        card: makeCard("need-med-3", "need", "medical", "Nebulizer power", {
          urgency: "high",
        }),
        placement: { kind: "house", buildingId: "b-need-3", precision: "address" },
      },
      {
        card: makeCard("need-incompat", "need", "rescue", "Tree removal help", {
          urgency: "normal",
        }),
        placement: { kind: "house", buildingId: "b-need-1", precision: "address" },
      },
    ];

    const proposals = synthesizeSupplyChains(placed, map, graph, nowMs);

    const cap = proposals.find((p) => p.kind === "capacitated" && p.offerIds[0] === "off-gen");
    expect(cap).toBeDefined();
    expect(cap?.needIds).toHaveLength(3);
    expect(cap?.needIds).not.toContain("need-incompat");
    expect(cap?.verifiedQuotesSummary).toContain("can power 3 fridges");

    const chain = proposals.find(
      (p) =>
        p.kind === "compound_chain" &&
        p.offerIds.includes("off-gen") &&
        p.offerIds.includes("off-cord") &&
        p.needIds[0] === "need-med-1",
    );
    expect(chain).toBeDefined();
  });

  it("discovers mobility-bridge chains and excludes cut-off needs behind impassable hazards", () => {
    const map = makeNeighborhoodMap();
    const base = buildAttributedStreetGraph(map);

    const placed: PlacedHazardCard[] = [
      {
        card: makeCard("off-water", "offer", "water", "20 gallons clean water", {
          supplyCapability: {
            item: "clean water",
            capacityCount: 4,
            quote: "20 gallons clean water",
          },
        }),
        placement: { kind: "house", buildingId: "b-gen", precision: "address" },
      },
      {
        card: makeCard("off-cart", "offer", "transport", "4WD utility cart available", {
          rawText: "4WD utility cart ready for hauling",
        }),
        placement: { kind: "house", buildingId: "b-cord", precision: "address" },
      },
      {
        card: makeCard("need-far-med", "need", "medical", "Dialysis clinic needs water", {
          urgency: "critical",
        }),
        placement: { kind: "house", buildingId: "b-far-need", precision: "address" },
      },
      {
        card: makeCard("need-elm-med", "need", "medical", "Elderly hydration check", {
          urgency: "high",
        }),
        placement: { kind: "house", buildingId: "b-need-2", precision: "address" },
      },
      {
        card: makeCard("haz-elm", "info", "transport", "Downed live wire on Elm Rd", {
          hazard: { blockage: "live_wire_avoid", quote: "Downed live wire on Elm Rd" },
        }),
        placement: { kind: "street", streetId: "st-elm", from: 10, to: 180 },
      },
    ];

    const mutated = applyHazardsToGraph(base, map, placed);
    const proposals = synthesizeSupplyChains(placed, map, mutated.graph, nowMs);

    const mobChain = proposals.find(
      (p) =>
        p.kind === "compound_chain" &&
        p.offerIds.includes("off-water") &&
        p.offerIds.includes("off-cart") &&
        p.needIds.includes("need-far-med"),
    );
    expect(mobChain).toBeDefined();

    // Elm Rd need was cut off by live_wire_avoid -> must NOT appear in any proposal.
    for (const prop of proposals) {
      expect(prop.needIds).not.toContain("need-elm-med");
    }
  });

  it("filters unrelated supplies from medical needs in isRelevantPair while preserving isCompatibleMatch", () => {
    expect(isCompatibleMatch("medical", "supplies")).toBe(true);

    const map = makeNeighborhoodMap();
    const graph = buildAttributedStreetGraph(map);
    const medNeed = makeCard("need-med", "need", "medical", "Need oxygen concentrator backup", {
      urgency: "critical",
    });
    const foldingChairs = makeCard("off-chairs", "offer", "supplies", "6 folding chairs and tote bags", {
      rawText: "Have 6 folding chairs and canvas tote bags to share",
      supplyCapability: { item: "folding chairs", capacityCount: 2, quote: "6 folding chairs" },
    });
    const medicalCooler = makeCard("off-cooler", "offer", "supplies", "Insulated cooler with ice packs", {
      rawText: "Spare insulated cooler with ice packs for insulin storage",
      supplyCapability: { item: "cooler", capacityCount: 1, quote: "cooler with ice packs" },
    });

    expect(isRelevantPair(medNeed, foldingChairs)).toBe(false);
    expect(isRelevantPair(medNeed, medicalCooler)).toBe(true);

    const powerNeed = makeCard("need-pwr", "need", "power", "Need backup power for home oxygen", {
      urgency: "critical",
    });
    const campStove = makeCard("off-stove", "offer", "supplies", "Camp stove available to share", {
      rawText: "Spare camp stove available to share",
    });
    const cordOffer = makeCard("off-cord", "offer", "supplies", "100 ft heavy extension cord", {
      rawText: "Have 100 ft heavy extension cord",
    });
    expect(isRelevantPair(powerNeed, foldingChairs)).toBe(false);
    expect(isRelevantPair(powerNeed, campStove)).toBe(false);
    expect(isRelevantPair(powerNeed, cordOffer)).toBe(true);

    const placed: PlacedHazardCard[] = [
      { card: medNeed, placement: { kind: "house", buildingId: "b-need-1", precision: "address" } },
      { card: foldingChairs, placement: { kind: "house", buildingId: "b-gen", precision: "address" } },
      { card: medicalCooler, placement: { kind: "house", buildingId: "b-cord", precision: "address" } },
    ];
    const proposals = synthesizeSupplyChains(placed, map, graph, nowMs);
    expect(proposals.some((p) => p.offerIds.includes("off-chairs"))).toBe(false);
    expect(proposals.some((p) => p.offerIds.includes("off-cooler") && p.needIds.includes("need-med"))).toBe(
      true,
    );
  });
});
