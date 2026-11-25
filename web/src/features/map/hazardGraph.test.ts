import { describe, expect, it } from "vitest";
import { normalizeStreetName } from "../../lib/address.ts";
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
} from "../../lib/mapdata.ts";
import swannanoaRaw from "../../lib/__fixtures__/swannanoa-overpass.json";
import type { CardDoc, CardHazardBlockage } from "../../lib/types.ts";
import {
  analyzeTopology,
  applyHazardsToGraph,
  buildAttributedStreetGraph,
  computeHazardAwareRoute,
  type PlacedHazardCard,
} from "./hazardGraph.ts";
import { buildStreetGraph } from "./routing";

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
  options: {
    status?: CardDoc["status"];
    urgency?: CardDoc["urgency"];
    blockage?: CardHazardBlockage;
    quote?: string;
  } = {},
): CardDoc {
  return {
    id,
    postId: `p-${id}`,
    rawText: options.quote ?? "Road hazard reported",
    kind: options.blockage ? "info" : "need",
    category: options.blockage ? "transport" : "medical",
    urgency: options.urgency ?? "high",
    summary: `Card ${id}`,
    peopleCount: null,
    locationHint: null,
    status: options.status ?? "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "test",
    fallbackReason: null,
    latencyMs: 120,
    modelVersion: "test",
    authorUid: "u1",
    authorName: "Tester",
    clientCreatedAt: 1_764_000_000_000,
    createdAtMs: 1_764_000_000_000,
    hasPendingWrites: false,
    hazard: options.blockage
      ? { blockage: options.blockage, quote: options.quote ?? "Road hazard reported" }
      : null,
  };
}

/**
 * Builds a synthetic neighborhood graph with:
 * - Main loop (North Ave, West St, South Ave, East St) around [0, 0]..[200, 100]
 * - Single bridge (Creek Bridge Rd) from (200, 50) -> (320, 50)
 * - Isolated island loop on the far side of the bridge (Island Rd) with 6 houses.
 */
function makeBridgeLoopMap(): DecodedMap {
  const encoded: EncodedMapV1 = {
    streets: [
      {
        id: "st-north",
        name: "North Ave",
        normalizedKey: normalizeStreetName("North Ave"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [200, 0]])],
      },
      {
        id: "st-east",
        name: "East St",
        normalizedKey: normalizeStreetName("East St"),
        roadClass: "residential",
        polylines: [encodeCoords([[200, 0], [200, 50], [200, 100]])],
      },
      {
        id: "st-south",
        name: "South Ave",
        normalizedKey: normalizeStreetName("South Ave"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 100], [200, 100]])],
      },
      {
        id: "st-west",
        name: "West St",
        normalizedKey: normalizeStreetName("West St"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [0, 100]])],
      },
      {
        id: "st-bridge",
        name: "Creek Bridge Rd",
        normalizedKey: normalizeStreetName("Creek Bridge Rd"),
        roadClass: "secondary",
        polylines: [encodeCoords([[200, 50], [320, 50]])],
      },
      {
        id: "st-island",
        name: "Island Rd",
        normalizedKey: normalizeStreetName("Island Rd"),
        roadClass: "residential",
        polylines: [encodeCoords([[320, 50], [370, 50]])],
      },
    ],
    buildings: [
      {
        id: "b-hub-nw",
        ring: encodeCoords(rectRing(15, 12)),
        cx: 15,
        cy: 12,
        areaM2: 100,
        houseNumber: 10,
        houseNumberText: "10",
        addrStreet: "North Ave",
        streetId: "st-north",
        distToStreetM: 12,
        side: 1,
        streetPosM: 15,
      },
      {
        id: "b-hub-ne",
        ring: encodeCoords(rectRing(185, 12)),
        cx: 185,
        cy: 12,
        areaM2: 100,
        houseNumber: 190,
        houseNumberText: "190",
        addrStreet: "North Ave",
        streetId: "st-north",
        distToStreetM: 12,
        side: 1,
        streetPosM: 185,
      },
      {
        id: "b-island-1",
        ring: encodeCoords(rectRing(330, 35)),
        cx: 330,
        cy: 35,
        areaM2: 100,
        houseNumber: 1,
        houseNumberText: "1",
        addrStreet: "Island Rd",
        streetId: "st-island",
        distToStreetM: 15,
        side: -1,
        streetPosM: 10,
      },
      {
        id: "b-island-2",
        ring: encodeCoords(rectRing(345, 35)),
        cx: 345,
        cy: 35,
        areaM2: 100,
        houseNumber: 2,
        houseNumberText: "2",
        addrStreet: "Island Rd",
        streetId: "st-island",
        distToStreetM: 15,
        side: -1,
        streetPosM: 25,
      },
      {
        id: "b-island-3",
        ring: encodeCoords(rectRing(360, 35)),
        cx: 360,
        cy: 35,
        areaM2: 100,
        houseNumber: 3,
        houseNumberText: "3",
        addrStreet: "Island Rd",
        streetId: "st-island",
        distToStreetM: 15,
        side: -1,
        streetPosM: 40,
      },
      {
        id: "b-island-4",
        ring: encodeCoords(rectRing(330, 65)),
        cx: 330,
        cy: 65,
        areaM2: 100,
        houseNumber: 4,
        houseNumberText: "4",
        addrStreet: "Island Rd",
        streetId: "st-island",
        distToStreetM: 15,
        side: 1,
        streetPosM: 10,
      },
      {
        id: "b-island-5",
        ring: encodeCoords(rectRing(355, 65)),
        cx: 355,
        cy: 65,
        areaM2: 100,
        houseNumber: 5,
        houseNumberText: "5",
        addrStreet: "Island Rd",
        streetId: "st-island",
        distToStreetM: 15,
        side: 1,
        streetPosM: 35,
      },
    ],
    addresses: [],
    bounds: { minX: -20, minY: -20, maxX: 400, maxY: 140 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };
  return decodeMapV1(encoded);
}

describe("hazardGraph & Tarjan analyzer", () => {
  it("matches buildStreetGraph nodes and undirected edge connectivity on Swannanoa OSM extract", () => {
    const processed = processOverpassData(
      swannanoaRaw as unknown as OverpassResponse,
      SWANNANOA_CENTER,
    );
    const decoded = decodeMapV1(processed.encoded);

    const legacyGraph = buildStreetGraph(decoded);
    const attrGraph = buildAttributedStreetGraph(decoded);

    expect(attrGraph.nodes.length).toBe(legacyGraph.nodes.length);
    const legacyUndirectedEdges =
      legacyGraph.adj.reduce((sum, list) => sum + list.length, 0) / 2;
    expect(attrGraph.edges.length).toBe(legacyUndirectedEdges);

    for (let u = 0; u < attrGraph.nodes.length; u += 1) {
      expect(attrGraph.nodes[u][0]).toBeCloseTo(legacyGraph.nodes[u][0], 6);
      expect(attrGraph.nodes[u][1]).toBeCloseTo(legacyGraph.nodes[u][1], 6);
      const attrNeighbors = attrGraph.adj[u].map((e) => e.to).sort((a, b) => a - b);
      const legacyNeighbors = legacyGraph.adj[u].map((e) => e.to).sort((a, b) => a - b);
      expect(attrNeighbors).toEqual(legacyNeighbors);
    }
  });

  it("reroutes around impassable hazards and heals automatically when resolved", () => {
    const map = makeBridgeLoopMap();
    const base = buildAttributedStreetGraph(map);

    const from = { kind: "house" as const, buildingId: "b-hub-nw", precision: "address" as const };
    const to = { kind: "house" as const, buildingId: "b-hub-ne", precision: "address" as const };

    const openRoute = computeHazardAwareRoute(from, to, map, base, "foot");
    expect(openRoute?.reachable).toBe(true);
    expect(openRoute?.detourDeltaM).toBe(0);

    // Block North Ave mid-span; traffic must detour via West St -> South Ave -> East St.
    const hazardCard = makeCard("haz-north", {
      blockage: "impassable_all",
      quote: "Landslide buried North Ave",
    });
    const blocked = applyHazardsToGraph(base, map, [
      {
        card: hazardCard,
        placement: { kind: "street", streetId: "st-north", from: 80, to: 120 },
      },
    ]);

    const detourRoute = computeHazardAwareRoute(from, to, map, blocked.graph, "foot");
    expect(detourRoute).not.toBeNull();
    expect(detourRoute?.reachable).toBe(true);
    expect(detourRoute?.detourDeltaM).toBeGreaterThan(150);
    expect(detourRoute?.avoidedHazardCardIds).toContain("haz-north");

    // Resolve the hazard -> route heals back to original North Ave shortest path.
    const healed = applyHazardsToGraph(base, map, [
      {
        card: { ...hazardCard, status: "resolved" },
        placement: { kind: "street", streetId: "st-north", from: 80, to: 120 },
      },
    ]);
    const healedRoute = computeHazardAwareRoute(from, to, map, healed.graph, "foot");
    expect(healedRoute?.reachable).toBe(true);
    expect(healedRoute?.detourDeltaM).toBe(0);
    expect(healedRoute?.rawDistanceM).toBeCloseTo(openRoute!.rawDistanceM, 3);
  });

  it("respects vehicle_only vs foot mode and live_wire_avoid cross-street radius", () => {
    const map = makeBridgeLoopMap();
    const base = buildAttributedStreetGraph(map);

    // vehicle_only on Creek Bridge Rd blocks vehicles to Island Rd while foot remains passable.
    const vehOnlyCard = makeCard("haz-bridge-veh", {
      blockage: "vehicle_only",
      quote: "Bridge washed out, passable only on foot",
    });
    const applied = applyHazardsToGraph(base, map, [
      {
        card: vehOnlyCard,
        placement: { kind: "street", streetId: "st-bridge", from: 0, to: 120 },
      },
    ]);

    const from = { kind: "house" as const, buildingId: "b-hub-ne", precision: "address" as const };
    const to = { kind: "house" as const, buildingId: "b-island-1", precision: "address" as const };

    const footRoute = computeHazardAwareRoute(from, to, map, applied.graph, "foot");
    const vehRoute = computeHazardAwareRoute(from, to, map, applied.graph, "vehicle");
    expect(footRoute?.reachable).toBe(true);
    expect(vehRoute?.reachable).toBe(false);
    expect(vehRoute?.isIsolatedIsland).toBe(true);

    // Unplaced hazard produces warning without mutating any graph edge.
    const unplacedRes = applyHazardsToGraph(base, map, [
      {
        card: makeCard("haz-unplaced", {
          blockage: "impassable_all",
          quote: "Tree down somewhere",
        }),
        placement: { kind: "unplaced" },
      },
    ]);
    expect(unplacedRes.warnings).toContain(
      "Unplaced hazard — cannot locate on street map",
    );
    expect(unplacedRes.graph.edges.every((e) => e.passableFoot && e.passableVehicle)).toBe(
      true,
    );
  });

  it("runs Tarjan O(V+E) bridge & cut-island detection on lollipop graph and swannanoa-overpass.json", () => {
    // 1. Synthetic bridge-island graph
    const synthMap = makeBridgeLoopMap();
    const synthBase = buildAttributedStreetGraph(synthMap);
    const critIslandNeed = makeCard("need-island-crit", { urgency: "critical" });

    const preTopo = analyzeTopology(synthBase, synthMap, [
      {
        card: critIslandNeed,
        placement: { kind: "house", buildingId: "b-island-2", precision: "address" },
      },
    ]);
    const bridgeHit = preTopo.criticalBridges.find((b) => b.streetId === "st-bridge");
    expect(bridgeHit).toBeDefined();
    expect(bridgeHit?.cutBuildingCount).toBe(5);
    expect(bridgeHit?.cutCriticalCount).toBe(1);
    expect(preTopo.isolatedIslands).toHaveLength(0);

    // Sever the bridge -> Island Rd becomes an IsolatedIsland with 5 buildings and 1 critical card.
    const severed = applyHazardsToGraph(synthBase, synthMap, [
      {
        card: makeCard("haz-bridge-cut", {
          blockage: "impassable_all",
          quote: "Creek Bridge Rd washed out",
        }),
        placement: { kind: "street", streetId: "st-bridge", from: 20, to: 100 },
      },
      {
        card: critIslandNeed,
        placement: { kind: "house", buildingId: "b-island-2", precision: "address" },
      },
    ]);
    const postTopo = analyzeTopology(severed.graph, synthMap, [
      {
        card: critIslandNeed,
        placement: { kind: "house", buildingId: "b-island-2", precision: "address" },
      },
    ]);
    expect(postTopo.isolatedIslands).toHaveLength(1);
    expect(postTopo.isolatedIslands[0].buildingCount).toBe(5);
    expect(postTopo.isolatedIslands[0].criticalCardIds).toContain("need-island-crit");
    expect(postTopo.isolatedIslands[0].streetNames).toContain("Island Rd");

    // 2. Real Swannanoa Overpass OSM extract
    const processed = processOverpassData(
      swannanoaRaw as unknown as OverpassResponse,
      SWANNANOA_CENTER,
    );
    const swanMap = decodeMapV1(processed.encoded);
    const swanBase = buildAttributedStreetGraph(swanMap);
    const swanTopo = analyzeTopology(swanBase, swanMap, []);

    expect(swanTopo.criticalBridges.length).toBeGreaterThan(0);
    const targetBridge = swanTopo.criticalBridges[0];
    expect(targetBridge.cutBuildingCount).toBeGreaterThanOrEqual(5);

    const targetEdge = swanBase.edges[targetBridge.edgeId];
    const swanCritCard = makeCard("swan-crit", { urgency: "critical" });
    const bridgeHaz = makeCard("swan-haz", {
      blockage: "impassable_all",
      quote: `${targetBridge.streetName} bridge washed out`,
    });

    const hazardPlacement = {
      kind: "street" as const,
      streetId: targetEdge.streetId,
      from: targetEdge.arcFromM,
      to: targetEdge.arcToM,
    };
    const previewSevered = applyHazardsToGraph(swanBase, swanMap, [
      { card: bridgeHaz, placement: hazardPlacement },
    ]);
    const previewTopo = analyzeTopology(previewSevered.graph, swanMap, []);
    const newIsland = previewTopo.isolatedIslands.find(
      (isl) => !swanTopo.isolatedIslands.some((old) => old.buildingCount === isl.buildingCount && old.streetNames.join("|") === isl.streetNames.join("|")),
    ) ?? previewTopo.isolatedIslands[0];
    expect(newIsland).toBeDefined();

    // Pick a building inside the newly isolated component so we verify criticalCardIds too.
    const isolatedNodeIndices = new Set<number>();
    for (let i = 0; i < previewTopo.componentByNode.length; i += 1) {
      if (previewTopo.componentByNode[i] === newIsland.componentId) {
        isolatedNodeIndices.add(i);
      }
    }
    let nearestBuilding = swanMap.buildings[0];
    let bestBDist = Number.POSITIVE_INFINITY;
    for (const b of swanMap.buildings) {
      for (const ni of isolatedNodeIndices) {
        const d = Math.hypot(
          b.centroid[0] - swanBase.nodes[ni][0],
          b.centroid[1] - swanBase.nodes[ni][1],
        );
        if (d < bestBDist) {
          bestBDist = d;
          nearestBuilding = b;
        }
      }
    }

    const swanPlaced: PlacedHazardCard[] = [
      { card: bridgeHaz, placement: hazardPlacement },
      {
        card: swanCritCard,
        placement: {
          kind: "house",
          buildingId: nearestBuilding.id,
          precision: "address",
        },
      },
    ];

    const swanSevered = applyHazardsToGraph(swanBase, swanMap, swanPlaced);
    const swanAfter = analyzeTopology(swanSevered.graph, swanMap, swanPlaced);

    expect(swanAfter.isolatedIslands.length).toBeGreaterThan(
      swanTopo.isolatedIslands.length,
    );
    const matchedIsland = swanAfter.isolatedIslands.find((isl) =>
      isl.criticalCardIds.includes("swan-crit"),
    );
    expect(matchedIsland).toBeDefined();
    expect(matchedIsland!.buildingCount).toBeGreaterThanOrEqual(
      targetBridge.cutBuildingCount,
    );
  });
});
