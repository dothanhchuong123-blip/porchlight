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
  processOverpassData,
  type DecodedMap,
  type EncodedMapV1,
  type OverpassResponse,
  type XY,
} from "./mapdata.ts";
import swannanoaRaw from "./__fixtures__/swannanoa-overpass.json";
import {
  computeStreetDtnGain,
  createMulberry32,
  solveVolunteerOrienteering,
} from "./orienteering.ts";
import type { CardDoc, Category, Kind, Urgency } from "./types.ts";

const SWANNANOA_CENTER = { lat: 35.601, lng: -82.3985 };

function rectRing(cx: number, cy: number): XY[] {
  return [
    [cx - 5, cy - 5],
    [cx + 5, cy - 5],
    [cx + 5, cy + 5],
    [cx - 5, cy + 5],
  ];
}

function makeCard(
  id: string,
  kind: Kind,
  category: Category,
  urgency: Urgency,
  summary: string,
  extra: Partial<CardDoc> = {},
): CardDoc {
  return {
    id,
    postId: `p-${id}`,
    rawText: summary,
    kind,
    category,
    urgency,
    summary,
    peopleCount: null,
    locationHint: null,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "test",
    fallbackReason: null,
    latencyMs: 100,
    modelVersion: "test",
    authorUid: "u1",
    authorName: "Volunteer",
    clientCreatedAt: 1_764_000_000_000,
    createdAtMs: 1_764_000_000_000,
    hasPendingWrites: false,
    ...extra,
  };
}

function makeDtnChoiceMap(): DecodedMap {
  const encoded: EncodedMapV1 = {
    streets: [
      {
        id: "st-hub",
        name: "Hub Ave",
        normalizedKey: normalizeStreetName("Hub Ave"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [100, 0]])],
      },
      {
        id: "st-fresh",
        name: "Fresh St",
        normalizedKey: normalizeStreetName("Fresh St"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [0, 120]])],
      },
      {
        id: "st-stale",
        name: "Bee Tree Rd",
        normalizedKey: normalizeStreetName("Bee Tree Rd"),
        roadClass: "residential",
        polylines: [encodeCoords([[100, 0], [220, 0]])],
      },
    ],
    buildings: [
      {
        id: "b-fresh-1",
        ring: encodeCoords(rectRing(15, 60)),
        cx: 15,
        cy: 60,
        areaM2: 100,
        houseNumber: 1,
        houseNumberText: "1",
        addrStreet: "Fresh St",
        streetId: "st-fresh",
        distToStreetM: 15,
        side: 1,
        streetPosM: 60,
      },
      ...Array.from({ length: 6 }, (_, k) => ({
        id: `b-stale-${k}`,
        ring: encodeCoords(rectRing(120 + k * 15, 15)),
        cx: 120 + k * 15,
        cy: 15,
        areaM2: 100,
        houseNumber: 10 + k,
        houseNumberText: String(10 + k),
        addrStreet: "Bee Tree Rd",
        streetId: "st-stale",
        distToStreetM: 15,
        side: 1 as const,
        streetPosM: 20 + k * 15,
      })),
    ],
    addresses: [],
    bounds: { minX: -30, minY: -30, maxX: 250, maxY: 160 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };
  return decodeMapV1(encoded);
}

describe("orienteering solver", () => {
  const nowMs = 1_764_000_000_000;

  it("enforces precedence, budget (15/20/30/45), zero-hazard-edge, determinism, and < 15 ms best-of-5 runtime on 30-stop Swannanoa", () => {
    const processed = processOverpassData(
      swannanoaRaw as unknown as OverpassResponse,
      SWANNANOA_CENTER,
    );
    const swanMap = decodeMapV1(processed.encoded);
    const baseGraph = buildAttributedStreetGraph(swanMap);

    // Pick 30 buildings distributed across Swannanoa and 2 hazards on central streets.
    const rng = createMulberry32(42);
    const buildings = [...swanMap.buildings];
    for (let i = buildings.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = buildings[i];
      buildings[i] = buildings[j];
      buildings[j] = tmp;
    }

    const placed: PlacedHazardCard[] = [];
    for (let i = 0; i < 10; i += 1) {
      const offB = buildings[i * 2];
      const needB = buildings[i * 2 + 1];
      const cat: Category = i % 3 === 0 ? "medical" : i % 3 === 1 ? "water" : "power";
      const offCat: Category = cat === "medical" ? "power" : cat;
      placed.push({
        card: makeCard(`off-${i}`, "offer", offCat, "normal", `Offer ${i}`),
        placement: { kind: "house", buildingId: offB.id, precision: "address" },
      });
      placed.push({
        card: makeCard(`need-${i}`, "need", cat, i < 3 ? "critical" : "high", `Need ${i}`, {
          deadline:
            i < 5
              ? {
                  hoursRemaining: 2 + i * 0.5,
                  deadlineAtMs: nowMs + Math.round((2 + i * 0.5) * 3_600_000),
                  resourceLabel: "oxygen",
                  quote: "oxygen tank has 2 hours left",
                }
              : null,
        }),
        placement: { kind: "house", buildingId: needB.id, precision: "address" },
      });
    }
    for (let i = 20; i < 30; i += 1) {
      placed.push({
        card: makeCard(`chk-${i}`, "need", "medical", "high", `Check-in ${i}`, {
          needsSecondCheck: i % 2 === 0,
        }),
        placement: { kind: "house", buildingId: buildings[i].id, precision: "address" },
      });
    }

    // Add 2 impassable hazards on two non-degenerate edges.
    const hazardEdgeA = baseGraph.edges[Math.floor(baseGraph.edges.length / 4)];
    const hazardEdgeB = baseGraph.edges[Math.floor(baseGraph.edges.length / 2)];
    placed.push(
      {
        card: makeCard("haz-a", "info", "transport", "high", "Downed wire", {
          hazard: { blockage: "live_wire_avoid", quote: "Downed wire" },
        }),
        placement: {
          kind: "street",
          streetId: hazardEdgeA.streetId,
          from: hazardEdgeA.arcFromM,
          to: hazardEdgeA.arcToM,
        },
      },
      {
        card: makeCard("haz-b", "info", "transport", "high", "Landslide", {
          hazard: { blockage: "impassable_all", quote: "Landslide" },
        }),
        placement: {
          kind: "street",
          streetId: hazardEdgeB.streetId,
          from: hazardEdgeB.arcFromM,
          to: hazardEdgeB.arcToM,
        },
      },
    );

    const { graph: hazGraph } = applyHazardsToGraph(baseGraph, swanMap, placed);

    let startNodeIdx = 0;
    let bestOriginDist = Number.POSITIVE_INFINITY;
    for (let u = 0; u < hazGraph.nodes.length; u += 1) {
      const d = Math.hypot(hazGraph.nodes[u][0], hazGraph.nodes[u][1]);
      if (d < bestOriginDist && hazGraph.adj[u].some((e) => hazGraph.edges[e.edgeId].passableFoot)) {
        bestOriginDist = d;
        startNodeIdx = u;
      }
    }

    const streetLastHeard = new Map<string, number>();
    for (let i = 0; i < swanMap.streets.length; i += 1) {
      streetLastHeard.set(
        swanMap.streets[i].id,
        nowMs - ((i % 10) + 1) * 3_600_000,
      );
    }

    // Warm V8 JIT once so parallel worker startup does not skew solverRuntimeMs.
    solveVolunteerOrienteering(placed, swanMap, hazGraph, {
      startNodeIdx,
      budgetMinutes: 15,
      nowMs,
      beta: 0.35,
      streetLastHeardMs: streetLastHeard,
    });

    for (const budgetMinutes of [15, 20, 30, 45]) {
      const tour = solveVolunteerOrienteering(placed, swanMap, hazGraph, {
        startNodeIdx,
        budgetMinutes,
        nowMs,
        beta: 0.35,
        streetLastHeardMs: streetLastHeard,
      });

      // Budget invariant
      expect(tour.totalMinutes).toBeLessThanOrEqual(budgetMinutes + 1e-6);

      // No-hazard invariant: zero stitched edges are foot-impassable
      for (const eid of tour.stitchedEdgeIds) {
        expect(hazGraph.edges[eid].passableFoot).toBe(true);
      }

      // Precedence invariant: every pickup appears strictly before its paired dropoff
      const indexByCard = new Map<string, number>();
      tour.stops.forEach((s, idx) => {
        if (s.cardId) indexByCard.set(s.cardId, idx);
      });
      for (const stop of tour.stops) {
        if (stop.kind === "dropoff" && stop.pairedWithCardId) {
          const pIdx = indexByCard.get(stop.pairedWithCardId);
          const dIdx = indexByCard.get(stop.cardId!);
          expect(pIdx).toBeDefined();
          expect(dIdx).toBeDefined();
          expect(pIdx!).toBeLessThan(dIdx!);
        }
        if (stop.kind === "pickup" && stop.pairedWithCardId) {
          const dIdx = indexByCard.get(stop.pairedWithCardId);
          expect(dIdx).toBeDefined();
        }
      }

      // Runtime budget check. A single wall-clock sample is noisy when 30+ vitest workers share
      // the CPU (isolated runs take ~4 ms, but contended single runs spike past 20 ms), so take
      // the fastest of several runs: it filters scheduler noise but still catches a real slowdown.
      let fastestMs = tour.solverRuntimeMs;
      for (let rep = 0; rep < 4; rep += 1) {
        const again = solveVolunteerOrienteering(placed, swanMap, hazGraph, {
          startNodeIdx,
          budgetMinutes,
          nowMs,
          beta: 0.35,
          streetLastHeardMs: streetLastHeard,
        });
        fastestMs = Math.min(fastestMs, again.solverRuntimeMs);
      }
      expect(fastestMs).toBeLessThan(15);
    }

    // Deterministic seed repeatability
    const run1 = solveVolunteerOrienteering(placed, swanMap, hazGraph, {
      startNodeIdx,
      budgetMinutes: 30,
      nowMs,
      beta: 0.35,
      streetLastHeardMs: streetLastHeard,
    });
    const run2 = solveVolunteerOrienteering(placed, swanMap, hazGraph, {
      startNodeIdx,
      budgetMinutes: 30,
      nowMs,
      beta: 0.35,
      streetLastHeardMs: streetLastHeard,
    });
    expect(run1.stops.map((s) => `${s.kind}:${s.cardId ?? s.streetId}`)).toEqual(
      run2.stops.map((s) => `${s.kind}:${s.cardId ?? s.streetId}`),
    );
    expect(run1.totalDistanceM).toBe(run2.totalDistanceM);
    expect(run1.objectiveScore).toBe(run2.objectiveScore);
  });

  it("prioritizes stale unvisited street clusters over fresh clusters when beta = 0.7", () => {
    const map = makeDtnChoiceMap();
    const graph = buildAttributedStreetGraph(map);

    expect(computeStreetDtnGain(6, 10)).toBeGreaterThan(computeStreetDtnGain(1, 0.1));

    const lastHeard = new Map<string, number>([
      ["st-hub", nowMs],
      ["st-fresh", nowMs - 5 * 60_000], // 5 min fresh
      ["st-stale", nowMs - 10 * 3_600_000], // 10 hours silent
    ]);

    const tour = solveVolunteerOrienteering([], map, graph, {
      startNodeIdx: 0,
      budgetMinutes: 15,
      nowMs,
      beta: 0.7,
      streetLastHeardMs: lastHeard,
    });

    const sweptIds = tour.sweptStreets.map((s) => s.streetId);
    expect(sweptIds).toContain("st-stale");
    expect(sweptIds).not.toContain("st-fresh");
    expect(tour.dtnUtility).toBeGreaterThan(0);
  });

  it("reports cut-off critical needs in unreachableCriticalCardIds", () => {
    const map = makeDtnChoiceMap();
    const base = buildAttributedStreetGraph(map);
    const placed: PlacedHazardCard[] = [
      {
        card: makeCard("haz-bee", "info", "transport", "critical", "Bridge out on Bee Tree Rd", {
          hazard: { blockage: "impassable_all", quote: "Bridge out on Bee Tree Rd" },
        }),
        placement: { kind: "street", streetId: "st-stale", from: 0, to: 120 },
      },
      {
        card: makeCard("crit-cut", "need", "medical", "critical", "Oxygen running out", {
          deadline: {
            hoursRemaining: 1.5,
            deadlineAtMs: nowMs + 5_400_000,
            resourceLabel: "oxygen",
            quote: "Oxygen running out",
          },
        }),
        placement: { kind: "house", buildingId: "b-stale-2", precision: "address" },
      },
    ];
    const { graph: hazGraph } = applyHazardsToGraph(base, map, placed);
    const tour = solveVolunteerOrienteering(placed, map, hazGraph, {
      startNodeIdx: 0,
      budgetMinutes: 30,
      nowMs,
    });
    expect(tour.unreachableCriticalCardIds).toContain("crit-cut");
    expect(tour.unreachableCardIds).toContain("crit-cut");
    expect(tour.servedNeedIds).not.toContain("crit-cut");
  });

  it("prioritizes pinnedCardIds including pinned matched cards when within walking budget", () => {
    const map = makeDtnChoiceMap();
    const graph = buildAttributedStreetGraph(map);
    const placed: PlacedHazardCard[] = [
      {
        card: makeCard("pinned-open", "need", "water", "normal", "Spare bottle refill check", {}),
        placement: { kind: "house", buildingId: "b-fresh-1", precision: "address" },
      },
      {
        card: makeCard("pinned-matched", "need", "medical", "high", "Check insulin battery status", {
          status: "matched",
        }),
        placement: { kind: "house", buildingId: "b-stale-1", precision: "address" },
      },
    ];
    const tour = solveVolunteerOrienteering(placed, map, graph, {
      startNodeIdx: 0,
      budgetMinutes: 20,
      nowMs,
      pinnedCardIds: new Set(["pinned-open", "pinned-matched"]),
    });
    const stopCardIds = tour.stops.map((s) => s.cardId).filter(Boolean);
    expect(stopCardIds).toContain("pinned-open");
    expect(stopCardIds).toContain("pinned-matched");
  });
});
