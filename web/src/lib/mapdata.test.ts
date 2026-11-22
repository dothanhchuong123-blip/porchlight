import { describe, expect, it } from "vitest";
import swannanoaFixtureRaw from "./__fixtures__/swannanoa-overpass.json";
import {
  buildOverpassQuery,
  decodeCoords,
  decodeMapV1,
  encodeCoords,
  MAX_MAP_BYTES,
  pointInPolygon,
  processOverpassData,
  projectLatLng,
  simplifyClosedRing,
  unprojectXY,
  type OverpassResponse,
} from "./mapdata.ts";

const SWANNANOA_CENTER = { lat: 35.6010, lng: -82.3985 };

function loadSwannanoaFixture(): OverpassResponse {
  return swannanoaFixtureRaw as unknown as OverpassResponse;
}

describe("projection & delta encoding", () => {
  it("projects and unprojects round-trip within 0.01 m", () => {
    const pt = { lat: 35.6041, lng: -82.3942 };
    const [x, y] = projectLatLng(pt.lat, pt.lng, SWANNANOA_CENTER);
    const back = unprojectXY(x, y, SWANNANOA_CENTER);
    expect(back.lat).toBeCloseTo(pt.lat, 6);
    expect(back.lng).toBeCloseTo(pt.lng, 6);
    expect(x).toBeGreaterThan(0); // east of center
    expect(y).toBeLessThan(0); // north of center
  });

  it("quantizes and delta-encodes coordinates within 0.5 m tolerance", () => {
    const pts: Array<[number, number]> = [
      [10.2, -25.4],
      [15.8, -25.1],
      [15.7, -12.6],
      [10.1, -12.8],
    ];
    const encoded = encodeCoords(pts);
    expect(encoded).toMatch(/^-?\d+(,-?\d+)*$/);
    const decoded = decodeCoords(encoded);
    expect(decoded.length).toBe(pts.length);
    for (let i = 0; i < pts.length; i += 1) {
      expect(Math.abs(decoded[i][0] - pts[i][0])).toBeLessThanOrEqual(0.25);
      expect(Math.abs(decoded[i][1] - pts[i][1])).toBeLessThanOrEqual(0.25);
    }
  });

  it("simplifies closed rings while keeping >= 3 vertices", () => {
    const rectWithCollinear: Array<[number, number]> = [
      [0, 0],
      [5, 0.1],
      [10, 0],
      [10, 8],
      [0, 8],
      [0, 0],
    ];
    const simplified = simplifyClosedRing(rectWithCollinear, 0.75);
    expect(simplified.length).toBe(4);
  });

  it("detects point-in-polygon accurately", () => {
    const square: Array<[number, number]> = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(pointInPolygon([5, 5], square)).toBe(true);
    expect(pointInPolygon([-1, 5], square)).toBe(false);
    expect(pointInPolygon([12, 12], square)).toBe(false);
  });

  it("builds Overpass query with 600 m bounding box", () => {
    const q = buildOverpassQuery(SWANNANOA_CENTER, 600);
    expect(q).toContain("[out:json][timeout:25];");
    expect(q).toContain('way["building"]');
    expect(q).toContain('nwr["addr:housenumber"]');
  });
});

describe("processOverpassData on Swannanoa fixture", () => {
  it("processes Swannanoa Overpass data cleanly under 700 KB", () => {
    const fixture = loadSwannanoaFixture();
    const result = processOverpassData(fixture, SWANNANOA_CENTER);

    expect(result.serializedBytes).toBeLessThan(MAX_MAP_BYTES);
    expect(result.encoded.encoding).toBe("q0.5-delta-v1");
    expect(result.encoded.attribution).toBe("© OpenStreetMap contributors");
    expect(result.streetNames.length).toBeGreaterThan(20);
    expect(result.encoded.buildings.length).toBeGreaterThan(400);

    // Every polyline and ring must be a string (no nested arrays, Firestore-safe).
    for (const s of result.encoded.streets) {
      expect(typeof s.id).toBe("string");
      for (const poly of s.polylines) {
        expect(typeof poly).toBe("string");
      }
    }

    const decoded = decodeMapV1(result.encoded);
    expect(decoded.namedStreets.length).toBe(result.streetNames.length);
    expect(decoded.buildings.length).toBe(result.encoded.buildings.length);

    // Check that Whitson Avenue merged multiple road classes into one named street
    const whitson = decoded.namedStreets.filter((s) => s.name === "Whitson Avenue");
    expect(whitson).toHaveLength(1);
    expect(whitson[0].totalLengthM).toBeGreaterThan(100);

    // Check that buildings have valid street assignments, side (-1/1), and posM
    const assigned = decoded.buildings.filter((b) => b.streetId !== null);
    expect(assigned.length).toBe(decoded.buildings.length);
    for (const b of assigned) {
      expect([1, -1]).toContain(b.side);
      expect(b.streetPosM).toBeGreaterThanOrEqual(0);
    }

    // Known addresses should exist across buildings and/or standalone address points
    const addressedBuildings = decoded.buildings.filter((b) => b.houseNumber !== null);
    expect(addressedBuildings.length + decoded.addresses.length).toBeGreaterThanOrEqual(20);
  });

  it("drops buildings < 15 m2 and simplifies further if a giant synthetic map exceeds 700 KB", () => {
    const elements: OverpassResponse["elements"] = [
      {
        type: "way",
        id: 1,
        tags: { highway: "residential", name: "Main St" },
        geometry: [
          { lat: 35.6010, lon: -82.402 },
          { lat: 35.6010, lon: -82.395 },
        ],
      },
    ];

    // Add 3500 tiny 2x2m sheds with noisy rings to push pass 700 KB on initial 0.75 m pass.
    for (let i = 0; i < 3500; i += 1) {
      const lat = 35.600 + (i % 70) * 0.00008;
      const lon = -82.401 + Math.floor(i / 70) * 0.00008;
      elements.push({
        type: "way",
        id: 1000 + i,
        tags: { building: "shed" },
        geometry: [
          { lat, lon },
          { lat, lon: lon + 0.000025 },
          { lat: lat + 0.000025, lon: lon + 0.000025 },
          { lat: lat + 0.000025, lon },
          { lat, lon },
        ],
      });
    }

    const result = processOverpassData({ elements }, SWANNANOA_CENTER);
    expect(result.serializedBytes).toBeLessThan(MAX_MAP_BYTES);
    expect(result.encoded.buildings.length).toBe(0);
  });
});
