import {
  pointAlongPolyline,
  pointAlongStreet,
  polylineLength,
  projectPointToStreet,
  type DecodedBuilding,
  type DecodedMap,
  type DecodedStreet,
  type MapBounds,
  type RoadClass,
  type XY,
} from "../../lib/mapdata";

const ROAD_SCREEN_WIDTH_PX: Record<RoadClass, number> = {
  primary: 15,
  secondary: 15,
  tertiary: 10,
  residential: 10,
  unclassified: 10,
  living_street: 10,
  service: 10,
};

const ROAD_MAX_WORLD_M: Record<RoadClass, number> = {
  primary: 14,
  secondary: 14,
  tertiary: 12,
  residential: 10,
  unclassified: 10,
  living_street: 10,
  service: 6.5,
};

const ROAD_DRAW_ORDER: Record<RoadClass, number> = {
  service: 0,
  living_street: 1,
  unclassified: 2,
  residential: 3,
  tertiary: 4,
  secondary: 5,
  primary: 6,
};

export interface ViewBoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StreetLabelPlacement {
  streetId: string;
  text: string;
  x: number;
  y: number;
  angleDeg: number;
}

export function polylineToSvgPath(pts: readonly XY[]): string {
  if (pts.length === 0) return "";
  let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
  for (let i = 1; i < pts.length; i += 1) {
    d += ` L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`;
  }
  return d;
}

export function ringToSvgPath(ring: readonly XY[]): string {
  if (ring.length < 3) return "";
  return `${polylineToSvgPath(ring)} Z`;
}

export function combineBuildingPaths(buildings: readonly DecodedBuilding[]): string {
  const parts: string[] = [];
  for (const b of buildings) {
    const d = ringToSvgPath(b.ring);
    if (d) parts.push(d);
  }
  return parts.join(" ");
}

export function sortStreetsForDraw(streets: readonly DecodedStreet[]): DecodedStreet[] {
  return [...streets].sort(
    (a, b) => ROAD_DRAW_ORDER[a.roadClass] - ROAD_DRAW_ORDER[b.roadClass],
  );
}

export function roadWorldWidthM(roadClass: RoadClass, defaultMetresPerPx: number): number {
  const scaled = ROAD_SCREEN_WIDTH_PX[roadClass] * defaultMetresPerPx;
  return Math.max(3.5, Math.min(ROAD_MAX_WORLD_M[roadClass], scaled));
}

/** Computes a viewBox matching the container aspect ratio that encloses `bounds` + `paddingM`. */
export function fitBoundsToViewBox(
  bounds: MapBounds,
  aspectRatio: number,
  paddingM: number,
): ViewBoxRect {
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0 ? aspectRatio : 1;
  const rawW = Math.max(40, bounds.maxX - bounds.minX + paddingM * 2);
  const rawH = Math.max(40, bounds.maxY - bounds.minY + paddingM * 2);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cy = (bounds.minY + bounds.maxY) * 0.5;

  let w = rawW;
  let h = rawH;
  if (w / h < safeAspect) {
    w = h * safeAspect;
  } else {
    h = w / safeAspect;
  }

  return {
    x: cx - w * 0.5,
    y: cy - h * 0.5,
    w,
    h,
  };
}

export function computeBuildingBounds(map: DecodedMap): MapBounds {
  if (map.buildings.length === 0) return map.bounds;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of map.buildings) {
    if (b.bbox.minX < minX) minX = b.bbox.minX;
    if (b.bbox.minY < minY) minY = b.bbox.minY;
    if (b.bbox.maxX > maxX) maxX = b.bbox.maxX;
    if (b.bbox.maxY > maxY) maxY = b.bbox.maxY;
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Places italic street labels inside roads along each street's longest straight-ish segment,
 * anchored on the curve itself so labels sit centered inside curved roads and never read upside down.
 */
export function computeStreetLabels(
  map: DecodedMap,
  metresPerPx: number,
): StreetLabelPlacement[] {
  const mPerPx = Math.max(0.1, metresPerPx);
  const placed: StreetLabelPlacement[] = [];
  const boxes: MapBounds[] = [];

  // Prefer higher road classes first so main roads win intersection space.
  const candidates = [...map.namedStreets].sort(
    (a, b) => ROAD_DRAW_ORDER[b.roadClass] - ROAD_DRAW_ORDER[a.roadClass],
  );

  for (const street of candidates) {
    const labelPx = street.name.length * 6.3 + 10;
    const minWorldLenM = labelPx * mPerPx;

    let bestLen = 0;
    let bestSlice: XY[] | null = null;

    for (const line of street.polylines) {
      if (line.length < 2) continue;

      let runStartIdx = 0;
      while (runStartIdx < line.length - 1) {
        let runEndIdx = runStartIdx + 1;
        let baseAngle = Math.atan2(
          line[runEndIdx][1] - line[runStartIdx][1],
          line[runEndIdx][0] - line[runStartIdx][0],
        );

        while (runEndIdx < line.length - 1) {
          const p0 = line[runEndIdx];
          const p1 = line[runEndIdx + 1];
          const segDx = p1[0] - p0[0];
          const segDy = p1[1] - p0[1];
          const segLen = Math.hypot(segDx, segDy);
          if (segLen < 0.5) {
            runEndIdx += 1;
            continue;
          }
          const segAngle = Math.atan2(segDy, segDx);
          let diff = Math.abs(segAngle - baseAngle);
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff > (16 * Math.PI) / 180) {
            break;
          }
          runEndIdx += 1;
          baseAngle = Math.atan2(
            line[runEndIdx][1] - line[runStartIdx][1],
            line[runEndIdx][0] - line[runStartIdx][0],
          );
        }

        const slice = line.slice(runStartIdx, runEndIdx + 1);
        const runLen = polylineLength(slice);
        if (runLen >= minWorldLenM && runLen > bestLen) {
          bestLen = runLen;
          bestSlice = slice;
        }

        runStartIdx = runEndIdx;
      }
    }

    if (!bestSlice || bestSlice.length < 2) continue;

    // Anchor on the exact curve midpoint and tangent around that midpoint.
    const midPt = pointAlongPolyline(bestSlice, bestLen * 0.5);
    const pBefore = pointAlongPolyline(bestSlice, Math.max(0, bestLen * 0.5 - 6));
    const pAfter = pointAlongPolyline(bestSlice, Math.min(bestLen, bestLen * 0.5 + 6));
    const mx = midPt[0];
    const my = midPt[1];
    let angleDeg = (Math.atan2(pAfter[1] - pBefore[1], pAfter[0] - pBefore[0]) * 180) / Math.PI;
    if (angleDeg > 90) angleDeg -= 180;
    if (angleDeg < -90) angleDeg += 180;

    // Approximate axis-aligned footprint in world metres to prevent intersecting labels.
    const rad = (angleDeg * Math.PI) / 180;
    const halfW = (labelPx * mPerPx) * 0.5 + 4 * mPerPx;
    const halfH = 7 * mPerPx;
    const spanX = Math.abs(Math.cos(rad)) * halfW + Math.abs(Math.sin(rad)) * halfH;
    const spanY = Math.abs(Math.sin(rad)) * halfW + Math.abs(Math.cos(rad)) * halfH;
    const box: MapBounds = {
      minX: mx - spanX,
      minY: my - spanY,
      maxX: mx + spanX,
      maxY: my + spanY,
    };

    const overlaps = boxes.some(
      (b) => !(box.maxX < b.minX || box.minX > b.maxX || box.maxY < b.minY || box.minY > b.maxY),
    );
    if (overlaps) continue;

    boxes.push(box);
    placed.push({
      streetId: street.id,
      text: street.name,
      x: mx,
      y: my,
      angleDeg,
    });
  }

  return placed;
}

/**
 * Extracts polyline segments covering `[fromM, toM]` along a street for street-only highlights.
 */
export function extractStreetSubpath(
  street: DecodedStreet,
  fromM: number,
  toM: number,
): XY[][] {
  const startM = Math.max(0, Math.min(street.totalLengthM, Math.min(fromM, toM)));
  const endM = Math.max(0, Math.min(street.totalLengthM, Math.max(fromM, toM)));
  if (endM <= startM + 0.5) {
    const pt = pointAlongStreet(street, startM);
    return [[[pt[0] - 2, pt[1]], [pt[0] + 2, pt[1]]]];
  }

  const out: XY[][] = [];
  for (let pIdx = 0; pIdx < street.polylines.length; pIdx += 1) {
    const line = street.polylines[pIdx];
    const base = street.polylineOffsets[pIdx] ?? 0;
    const lineLen = polylineLength(line);
    const lineEnd = base + lineLen;
    if (lineEnd < startM || base > endM) continue;

    const localStart = Math.max(0, startM - base);
    const localEnd = Math.min(lineLen, endM - base);
    const segPts: XY[] = [pointAlongPolyline(line, localStart)];

    let running = 0;
    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      running += segLen;
      if (running > localStart + 0.1 && running < localEnd - 0.1) {
        segPts.push(b);
      }
    }
    segPts.push(pointAlongPolyline(line, localEnd));
    if (segPts.length >= 2) {
      out.push(segPts);
    }
  }
  return out;
}

/**
 * Computes where a 3x3px porch marker sits on the street-facing wall of a building polygon.
 */
export function computePorchPosition(
  building: DecodedBuilding,
  street: DecodedStreet | undefined,
): XY {
  const [cx, cy] = building.centroid;
  let target: XY = [cx, cy + 20];

  if (street && street.polylines.length > 0) {
    const posM =
      building.streetId === street.id && building.streetPosM !== null
        ? building.streetPosM
        : projectPointToStreet(building.centroid, street).posM;
    target = pointAlongStreet(street, posM);
  }

  const rdx = target[0] - cx;
  const rdy = target[1] - cy;
  const rLen = Math.hypot(rdx, rdy);
  if (rLen < 1e-6) {
    return [cx, building.bbox.maxY];
  }

  const ring = building.ring;
  let bestT = Number.POSITIVE_INFINITY;
  let bestHit: XY | null = null;

  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const sdx = b[0] - a[0];
    const sdy = b[1] - a[1];
    const denom = rdx * sdy - rdy * sdx;
    if (Math.abs(denom) < 1e-6) continue;
    const t = ((a[0] - cx) * sdy - (a[1] - cy) * sdx) / denom;
    const u = ((a[0] - cx) * rdy - (a[1] - cy) * rdx) / denom;
    if (t > 0 && u >= -0.02 && u <= 1.02 && t < bestT) {
      bestT = t;
      bestHit = [cx + t * rdx, cy + t * rdy];
    }
  }

  if (bestHit) {
    // Nudge slightly outside the wall by 1.2 m along the street vector so it sits on the edge.
    return [bestHit[0] + (rdx / rLen) * 1.1, bestHit[1] + (rdy / rLen) * 1.1];
  }
  return [cx, building.bbox.maxY];
}
