import { describe, expect, it, vi } from "vitest";
import mapEncodeFixture from "../../../shared-vectors/map-encode-fixture.json";
import swannanoaFixtureRaw from "./__fixtures__/swannanoa-overpass.json";
import { buildBoardId } from "./geocoder.ts";
import {
  buildOverpassQuery,
  decodeCoords,
  decodeMapV1,
  encodeCoords,
  fetchOverpassMap,
  MAX_MAP_BYTES,
  MIN_MAP_RADIUS_M,
  pointInPolygon,
  processOverpassData,
  projectLatLng,
  simplifyClosedRing,
  unprojectXY,
  type OverpassResponse,
} from "./mapdata.ts";
import { placeCard } from "./placement.ts";
import type { CardDoc } from "./types.ts";
import { verifyStreet } from "./validator.ts";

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

  it("caps buildings nearest center and shrinks radius for huge dense city fixtures to stay <= 700 KB", () => {
    const elements: OverpassResponse["elements"] = [];
    // 40 dense streets
    for (let s = 0; s < 40; s += 1) {
      const offset = -0.0045 + s * 0.00022;
      elements.push({
        type: "way",
        id: 100 + s,
        tags: { highway: s % 5 === 0 ? "service" : "residential", name: s % 5 === 0 ? "" : `Rue ${s}` },
        geometry: [
          { lat: 48.8566 + offset, lon: 2.3522 - 0.006 },
          { lat: 48.8566 + offset, lon: 2.3522 + 0.006 },
        ],
      });
    }
    // 4500 multi-vertex buildings (~12x12m each, > 40 m2) exceeding 1.5 MB uncompressed
    for (let i = 0; i < 4500; i += 1) {
      const row = Math.floor(i / 68);
      const col = i % 68;
      const lat = 48.8515 + row * 0.00016;
      const lon = 2.345 + col * 0.00021;
      const pts = [];
      for (let v = 0; v < 8; v += 1) {
        const ang = (v / 8) * Math.PI * 2;
        pts.push({
          lat: lat + Math.sin(ang) * 0.00006,
          lon: lon + Math.cos(ang) * 0.00008,
        });
      }
      pts.push(pts[0]);
      elements.push({
        type: "way",
        id: 10_000 + i,
        tags: { building: "apartments", "addr:housenumber": String((i % 200) + 1) },
        geometry: pts,
      });
    }

    const result = processOverpassData({ elements }, { lat: 48.8566, lng: 2.3522 });
    expect(result.serializedBytes).toBeLessThanOrEqual(MAX_MAP_BYTES);
    expect(result.radiusM).toBeGreaterThanOrEqual(MIN_MAP_RADIUS_M);
    expect(result.radiusM).toBeLessThanOrEqual(600);
    // Kept buildings must stay near center
    for (const b of result.encoded.buildings) {
      expect(Math.hypot(b.cx, b.cy)).toBeLessThanOrEqual(result.radiusM * 1.05 + 1);
    }
  });

  it("matches shared cross-platform map-encode-fixture.json exactly", () => {
    const result = processOverpassData(
      mapEncodeFixture.osm as unknown as OverpassResponse,
      mapEncodeFixture.center,
    );
    expect(result.encoded).toEqual(mapEncodeFixture.expected);
    expect(result.streetNames).toEqual(mapEncodeFixture.expectedStreetNames);
    expect(result.radiusM).toBe(mapEncodeFixture.expectedRadiusM);
  });
});

describe("fetchOverpassMap", () => {
  it("retries on 502 and falls back to mirror endpoint", async () => {
    const calledUrls: string[] = [];
    const progressMessages: string[] = [];
    let callIdx = 0;
    const fetchMock = vi.fn(async (url: string | URL | Request) => {
      calledUrls.push(String(url));
      callIdx += 1;
      if (callIdx === 1) {
        return new Response("Bad Gateway", { status: 502 });
      }
      return new Response(JSON.stringify({ elements: [{ type: "way", id: 1 }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const data = await fetchOverpassMap(SWANNANOA_CENTER, 600, undefined, {
      endpoints: ["https://primary.example/api", "https://mirror.example/api"],
      retryDelaysMs: [1, 1],
      fetchFn: fetchMock as unknown as typeof fetch,
      onProgress: (msg) => progressMessages.push(msg),
    });

    expect(data.elements).toHaveLength(1);
    expect(calledUrls).toEqual(["https://primary.example/api", "https://mirror.example/api"]);
    expect(progressMessages.length).toBeGreaterThan(0);
  });

  it("respects AbortSignal during retry backoff", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn(async () => new Response("Service Unavailable", { status: 503 }));

    const promise = fetchOverpassMap(SWANNANOA_CENTER, 600, controller.signal, {
      endpoints: ["https://primary.example/api", "https://mirror.example/api"],
      retryDelaysMs: [5000, 5000],
      fetchFn: fetchMock as unknown as typeof fetch,
    });

    setTimeout(() => controller.abort(), 15);
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("global board pipelines (Paradise, dense city, non-English)", () => {
  it("builds valid board IDs, <=700 KB maps, street matches, and placements across scenarios", () => {
    const scenarios = [
      {
        label: "Paradise, CA",
        boardName: "Paradise, Pearson Rd area",
        expectedIdPrefix: "paradise-pearson-rd-area-",
        center: { lat: 39.7596, lng: -121.6219 },
        streetName: "Pearson Road",
        noteQuery: "Pearson Rd",
        withBuildings: true,
      },
      {
        label: "Paris Le Marais",
        boardName: "Paris, Rue de Rivoli area",
        expectedIdPrefix: "paris-rue-de-rivoli-area-",
        center: { lat: 48.8566, lng: 2.3579 },
        streetName: "Rue de Rivoli",
        noteQuery: "rue de Rivoli",
        withBuildings: true,
      },
      {
        label: "Hội An",
        boardName: "Hội An, Đường Anh Đức area",
        expectedIdPrefix: "hoi-an-duong-anh-duc-area-",
        center: { lat: 15.8801, lng: 108.338 },
        streetName: "Đường Anh Đức",
        noteQuery: "Anh Duc",
        withBuildings: false,
      },
    ];

    for (const sc of scenarios) {
      const id = buildBoardId(sc.boardName, "a1b2");
      expect(id).toBe(`${sc.expectedIdPrefix}a1b2`);

      const elements: OverpassResponse["elements"] = [
        {
          type: "way",
          id: 10,
          tags: { highway: "residential", name: sc.streetName },
          geometry: [
            { lat: sc.center.lat, lon: sc.center.lng - 0.0015 },
            { lat: sc.center.lat, lon: sc.center.lng + 0.0015 },
          ],
        },
      ];
      if (sc.withBuildings) {
        elements.push({
          type: "way",
          id: 20,
          tags: { building: "yes", "addr:street": sc.streetName, "addr:housenumber": "12" },
          geometry: [
            { lat: sc.center.lat + 0.0001, lon: sc.center.lng - 0.0001 },
            { lat: sc.center.lat + 0.0001, lon: sc.center.lng + 0.0001 },
            { lat: sc.center.lat + 0.00025, lon: sc.center.lng + 0.0001 },
            { lat: sc.center.lat + 0.00025, lon: sc.center.lng - 0.0001 },
            { lat: sc.center.lat + 0.0001, lon: sc.center.lng - 0.0001 },
          ],
        });
      }

      const processed = processOverpassData({ elements }, sc.center);
      expect(processed.serializedBytes).toBeLessThanOrEqual(MAX_MAP_BYTES);

      const decoded = decodeMapV1(processed.encoded);
      const matched = verifyStreet(sc.noteQuery, processed.streetNames);
      expect(matched).toBe(sc.streetName);

      const card: CardDoc = {
        id: "c-1",
        postId: "p-1",
        kind: "need",
        category: "water",
        urgency: "high",
        peopleCount: 1,
        street: matched,
        locationHint: sc.withBuildings ? `12 ${sc.streetName}` : sc.streetName,
        summary: "Need water",
        status: "open",
        aiSource: "cloud",
        routeCode: "remote_config_force_cloud",
        routeReason: "Cloud test",
        fallbackReason: null,
        latencyMs: 100,
        modelVersion: "test",
        rawText: `Need water on ${sc.noteQuery}`,
        authorUid: "u-1",
        authorName: "Neighbor",
        clientCreatedAt: 1_700_000_000_000,
        createdAtMs: 1_700_000_000_000,
        hasPendingWrites: false,
        statusUpdatedAt: 1_700_000_000_000,
      };
      const placement = placeCard(card, decoded);
      expect(placement.kind).toBe(sc.withBuildings ? "house" : "street");
    }
  });
});
