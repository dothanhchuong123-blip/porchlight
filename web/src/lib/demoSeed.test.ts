import { describe, expect, it } from "vitest";
import swannanoaFixtureRaw from "./__fixtures__/swannanoa-overpass.json";
import { buildDemoSeedPosts, selectDemoAnchorsFromMap } from "./demoSeed";
import { decodeMapV1, processOverpassData, type OverpassResponse } from "./mapdata";

describe("demoSeed generalization", () => {
  it("selects Swannanoa streets and Tarjan island cleanly", () => {
    const processed = processOverpassData(
      swannanoaFixtureRaw as unknown as OverpassResponse,
      { lat: 35.601, lng: -82.3985 },
    );
    const decoded = decodeMapV1(processed.encoded);
    const anchors = selectDemoAnchorsFromMap(decoded, { lat: 35.601, lng: -82.3985 });
    expect(anchors.primaryStreet).toBe("Whitson Avenue");
    expect(anchors.secondaryStreet).toBe("Park Street");
    expect(anchors.hasTarjanIsland).toBe(true);

    const posts = buildDemoSeedPosts(anchors, 1_764_000_000_000);
    expect(posts.length).toBeGreaterThanOrEqual(20);
  });

  it("uses real local streets and falls back gracefully on 0-building streets-only maps", () => {
    const hoiAnOsm: OverpassResponse = {
      elements: [
        {
          type: "way",
          id: 1,
          tags: { highway: "residential", name: "Đường Anh Đức" },
          geometry: [
            { lat: 15.8801, lon: 108.338 },
            { lat: 15.8801, lon: 108.342 },
          ],
        },
        {
          type: "way",
          id: 2,
          tags: { highway: "secondary", name: "Đường Trần Phú" },
          geometry: [
            { lat: 15.879, lon: 108.3395 },
            { lat: 15.8815, lon: 108.3395 },
          ],
        },
        {
          type: "way",
          id: 3,
          tags: { highway: "residential", name: "Đường Nguyễn Thái Học" },
          geometry: [
            { lat: 15.8795, lon: 108.3382 },
            { lat: 15.8795, lon: 108.3415 },
          ],
        },
      ],
    };
    const center = { lat: 15.8801, lng: 108.3395 };
    const decoded = decodeMapV1(processOverpassData(hoiAnOsm, center).encoded);
    expect(decoded.buildings).toHaveLength(0);

    const anchors = selectDemoAnchorsFromMap(decoded, center);
    expect(anchors.primaryStreet).toContain("Đường");
    expect(anchors.secondaryStreet).toContain("Đường");

    const posts = buildDemoSeedPosts(anchors, 1_764_000_000_000);
    expect(posts.some((p) => p.rawText.includes(anchors.primaryStreet))).toBe(true);
    expect(posts.some((p) => p.rawText.includes("Whitson"))).toBe(false);
  });
});
