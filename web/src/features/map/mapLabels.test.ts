import { describe, expect, it } from "vitest";
import { placeMapLabels, rectsIntersect, type MapLabelCandidate } from "./mapLabels";

describe("placeMapLabels", () => {
  it("keeps higher-priority labels and drops colliding lower-priority labels", () => {
    const candidates: MapLabelCandidate<string>[] = [
      {
        id: "street-whitson",
        kind: "street",
        priority: 200,
        rect: { x: 100, y: 100, w: 96, h: 16 },
        data: "Whitson Avenue",
      },
      {
        id: "island-asheville",
        kind: "island",
        priority: 400,
        rect: { x: 96, y: 98, w: 108, h: 18 },
        data: "Cut off · 3 homes",
      },
      {
        id: "house-101",
        kind: "house_number",
        priority: 80,
        rect: { x: 110, y: 102, w: 28, h: 14 },
        data: "101",
      },
    ];

    const res = placeMapLabels(candidates, [], { w: 400, h: 400 });
    expect(res.placed.map((p) => p.id)).toEqual(["island-asheville"]);
    expect(res.hiddenIds).toEqual(["street-whitson", "house-101"]);
    expect(res.hiddenCount).toBe(2);
  });

  it("nudges a colliding label using cardinal offsets rather than overlapping a marker", () => {
    const markerObstacle = { x: 100, y: 100, w: 14, h: 14 };
    const candidates: MapLabelCandidate<string>[] = [
      {
        id: "haz-1",
        kind: "hazard",
        priority: 300,
        rect: { x: 90, y: 100, w: 72, h: 16 },
        offsets: [
          [0, -22],
          [0, 22],
        ],
        data: "Road closed",
      },
    ];

    const res = placeMapLabels(candidates, [markerObstacle], { w: 400, h: 400 });
    expect(res.placed).toHaveLength(1);
    expect(res.placed[0].dy).toBe(-22);
    expect(rectsIntersect(res.placed[0].rect, markerObstacle, 3)).toBe(false);
  });
});
