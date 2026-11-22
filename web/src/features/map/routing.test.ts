import { describe, expect, it } from "vitest";
import { normalizeStreetName } from "../../lib/address";
import {
  decodeMapV1,
  encodeCoords,
  MAP_ATTRIBUTION,
  MAP_ENCODING_VERSION,
  type EncodedMapV1,
  type XY,
} from "../../lib/mapdata";
import { buildStreetGraph, computeMatchRoute } from "./routing";

function rectRing(cx: number, cy: number): XY[] {
  return [
    [cx - 5, cy - 5],
    [cx + 5, cy - 5],
    [cx + 5, cy + 5],
    [cx - 5, cy + 5],
  ];
}

function makeGridMap(): ReturnType<typeof decodeMapV1> {
  const encoded: EncodedMapV1 = {
    streets: [
      {
        id: "st-elm",
        name: "Elm Road",
        normalizedKey: normalizeStreetName("Elm Road"),
        roadClass: "residential",
        polylines: [encodeCoords([[0, 0], [100, 0]])],
      },
      {
        id: "st-oak",
        name: "Oak Street",
        normalizedKey: normalizeStreetName("Oak Street"),
        roadClass: "residential",
        // Starts 1.5 m from Elm Road end (within 3 m intersection snap)
        polylines: [encodeCoords([[101.5, 0], [101.5, 100]])],
      },
      {
        id: "st-island",
        name: "Island Lane",
        normalizedKey: normalizeStreetName("Island Lane"),
        roadClass: "residential",
        polylines: [encodeCoords([[500, 500], [600, 500]])],
      },
    ],
    buildings: [
      {
        id: "b-elm",
        ring: encodeCoords(rectRing(20, 15)),
        cx: 20,
        cy: 15,
        areaM2: 100,
        houseNumber: 22,
        houseNumberText: "22",
        addrStreet: "Elm Road",
        streetId: "st-elm",
        distToStreetM: 15,
        side: 1,
        streetPosM: 20,
      },
      {
        id: "b-oak",
        ring: encodeCoords(rectRing(86, 70)),
        cx: 86,
        cy: 70,
        areaM2: 100,
        houseNumber: 14,
        houseNumberText: "14",
        addrStreet: "Oak Street",
        streetId: "st-oak",
        distToStreetM: 15.5,
        side: 1,
        streetPosM: 70,
      },
      {
        id: "b-island",
        ring: encodeCoords(rectRing(550, 515)),
        cx: 550,
        cy: 515,
        areaM2: 100,
        houseNumber: 1,
        houseNumberText: "1",
        addrStreet: "Island Lane",
        streetId: "st-island",
        distToStreetM: 15,
        side: 1,
        streetPosM: 50,
      },
    ],
    addresses: [],
    bounds: { minX: -20, minY: -20, maxX: 620, maxY: 540 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };
  return decodeMapV1(encoded);
}

describe("street routing", () => {
  it("routes along connected street intersections within 3 m and rounds to 10 m", () => {
    const map = makeGridMap();
    const graph = buildStreetGraph(map);
    const route = computeMatchRoute(
      { kind: "house", buildingId: "b-elm", precision: "address" },
      { kind: "house", buildingId: "b-oak", precision: "address" },
      map,
      graph,
    );

    expect(route).not.toBeNull();
    if (!route) return;
    expect(route.usedStreetGraph).toBe(true);
    // Walk: 15 m to Elm + 80 m along Elm + 70 m down Oak + 15.5 m to house ~= 180 m
    expect(route.rawDistanceM).toBeGreaterThan(165);
    expect(route.distanceM % 10).toBe(0);
    expect(route.label).toBe(`${route.distanceM} m walk`);
    expect(route.points.length).toBeGreaterThanOrEqual(4);
  });

  it("falls back to straight line when placements are on disconnected street islands", () => {
    const map = makeGridMap();
    const route = computeMatchRoute(
      { kind: "house", buildingId: "b-elm", precision: "address" },
      { kind: "house", buildingId: "b-island", precision: "address" },
      map,
    );

    expect(route).not.toBeNull();
    if (!route) return;
    expect(route.usedStreetGraph).toBe(false);
    expect(route.points).toHaveLength(2);
    expect(route.distanceM).toBeGreaterThan(700);
  });
});
