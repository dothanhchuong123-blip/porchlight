import { describe, expect, it } from "vitest";
import { normalizeStreetName } from "./address";
import {
  decodeMapV1,
  encodeCoords,
  MAP_ATTRIBUTION,
  MAP_ENCODING_VERSION,
  unprojectXY,
  type EncodedBuilding,
  type EncodedMapV1,
  type XY,
} from "./mapdata";
import { placeCard, type MapWithOptionalCenter } from "./placement";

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
        polylines: [encodeCoords([[0, 120], [200, 120]])],
      },
    ],
    buildings: [
      // Even side (side 1, y > 0): 100, (unnumbered 104-ish), (unnumbered 110-ish), 120
      makeBuilding("b-100", 50, 16, { houseNumber: 100, houseNumberText: "100", side: 1, streetPosM: 50 }),
      makeBuilding("b-mid-even", 100, 16, { side: 1, streetPosM: 100 }),
      makeBuilding("b-120", 150, 16, { houseNumber: 120, houseNumberText: "120", side: 1, streetPosM: 150 }),
      // Extra building on side -1 with an even house number (edge-case OSM anomaly)
      makeBuilding("b-odd-105", 80, -16, { houseNumber: 105, houseNumberText: "105", side: -1, streetPosM: 80 }),
      makeBuilding("b-side-neg-even", 100, -16, { side: -1, streetPosM: 100 }),
      // Building far off road (> 25 m) so it should be skipped by estimated step
      makeBuilding("b-far", 100, 60, { side: 1, streetPosM: 100, distToStreetM: 60 }),
      // Elm Road building with no house numbers on Elm Road
      makeBuilding("b-elm-only", 90, 136, {
        streetId: "st-elm-road",
        side: 1,
        streetPosM: 90,
        distToStreetM: 16,
      }),
    ],
    addresses: [
      {
        id: "a-130",
        x: 200,
        y: 12,
        houseNumber: 130,
        houseNumberText: "130",
        addrStreet: "Oak Street",
        streetId: "st-oak-street",
        distToStreetM: 12,
        side: 1,
        streetPosM: 200,
      },
    ],
    bounds: { minX: -20, minY: -40, maxX: 320, maxY: 160 },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };

  return { ...decodeMapV1(encoded), center: CENTER };
}

describe("placeCard", () => {
  const map = makeSyntheticMap();

  it("places GPS point inside a building with precision gps", () => {
    const inside = unprojectXY(50, 16, CENTER);
    expect(
      placeCard({ locationHint: null, geo: { ...inside, accuracyM: 12 } }, map),
    ).toEqual({ kind: "house", buildingId: "b-100", precision: "gps" });
  });

  it("snaps GPS point within 30 m of a centroid to nearest building", () => {
    const nearCentroid = unprojectXY(50, 32, CENTER); // 16 m south of b-100 centroid (outside ring)
    expect(
      placeCard({ locationHint: null, geo: { ...nearCentroid, accuracyM: 25 } }, map),
    ).toEqual({ kind: "house", buildingId: "b-100", precision: "gps" });
  });

  it("places GPS point in the road (no building within 30 m) on the street ±20 m", () => {
    const inRoad = unprojectXY(260, 1, CENTER);
    const res = placeCard({ locationHint: null, geo: { ...inRoad, accuracyM: 15 } }, map);
    expect(res.kind).toBe("street");
    if (res.kind !== "street") return;
    expect(res.streetId).toBe("st-oak-street");
    expect(res.from).toBeCloseTo(240, 4);
    expect(res.to).toBeCloseTo(280, 4);
  });

  it("ignores low-accuracy GPS (> 40 m) and falls back to address parsing", () => {
    const farPoint = unprojectXY(260, 1, CENTER);
    expect(
      placeCard(
        { locationHint: "100 Oak St", geo: { ...farPoint, accuracyM: 65 } },
        map,
      ),
    ).toEqual({ kind: "house", buildingId: "b-100", precision: "address" });
  });

  it("uses exact address match (including standalone address points snapping to nearest building)", () => {
    expect(placeCard({ locationHint: "no. 120 Oak Street" }, map)).toEqual({
      kind: "house",
      buildingId: "b-120",
      precision: "address",
    });
  });

  it("prefers AI-snapped street over messy locationHint text", () => {
    expect(
      placeCard({ locationHint: "100 by the old mill", street: "Oak Street" }, map),
    ).toEqual({ kind: "house", buildingId: "b-100", precision: "address" });
  });

  it("estimates house position using same-parity and side filtering", () => {
    // 110 is even, halfway between 100 (x=50, side=1) and 120 (x=150, side=1) -> x=100, side=1 -> b-mid-even
    expect(placeCard({ locationHint: "110 Oak St" }, map)).toEqual({
      kind: "house",
      buildingId: "b-mid-even",
      precision: "estimated",
    });
  });

  it("does not cross parities when fewer than 2 same-parity addresses bracket the number", () => {
    // Odd side only has 105 (at posM=80); even 100 & 120 must NOT be used for 111 Oak St.
    expect(placeCard({ locationHint: "111 Oak St" }, map)).toEqual({
      kind: "street",
      streetId: "st-oak-street",
      from: 40,
      to: 120,
    });
  });

  it("places street-only hints along the middle 40% of the street", () => {
    expect(placeCard({ locationHint: "Elm Rd near the creek" }, map)).toEqual({
      kind: "street",
      streetId: "st-elm-road",
      from: 60,
      to: 140,
    });
  });

  it("returns unplaced for unknown street names or empty hints", () => {
    expect(placeCard({ locationHint: "22 Maple Blvd" }, map)).toEqual({ kind: "unplaced" });
    expect(placeCard({ locationHint: null }, map)).toEqual({ kind: "unplaced" });
  });

  it("breaks ties deterministically when street suffixes match or GPS centroids compete", () => {
    const tieMap = makeSyntheticMap();
    tieMap.namedStreets.push({
      id: "st-oak-lane",
      name: "Oak Lane",
      normalizedKey: normalizeStreetName("Oak Lane"),
      roadClass: "residential",
      polylines: [[[0, 220], [200, 220]]],
      polylineOffsets: [0],
      totalLengthM: 200,
      unnamed: false,
    });
    tieMap.streetById.set("st-oak-lane", tieMap.namedStreets[tieMap.namedStreets.length - 1]);

    // "Oak Ln" ties in core token with "Oak Street", broken by exact suffix -> st-oak-lane
    expect(placeCard({ locationHint: "Oak Ln" }, tieMap)).toEqual({
      kind: "street",
      streetId: "st-oak-lane",
      from: 60,
      to: 140,
    });

    // GPS between two buildings picks the strictly closer centroid
    const closerTo100 = unprojectXY(72, 16, CENTER);
    expect(placeCard({ locationHint: null, geo: { ...closerTo100, accuracyM: 10 } }, tieMap)).toEqual({
      kind: "house",
      buildingId: "b-100",
      precision: "gps",
    });
  });
});
