import { matchStreet, parseAddress } from "./address.ts";
import {
  pointAlongStreet,
  pointInPolygon,
  projectLatLng,
  projectPointToStreet,
  type DecodedBuilding,
  type DecodedMap,
  type DecodedStreet,
  type LatLng,
  type XY,
} from "./mapdata.ts";
import type { GeoPoint } from "./types.ts";

export type Placement =
  | { kind: "house"; buildingId: string; precision: "gps" | "address" | "estimated" }
  | { kind: "street"; streetId: string; from: number; to: number }
  | { kind: "unplaced" };

export interface PlaceableCard {
  locationHint: string | null;
  street?: string | null;
  geo?: GeoPoint | null;
}

export type MapWithOptionalCenter = DecodedMap & {
  center?: LatLng | null;
};

interface KnownAddress {
  num: number;
  side: 1 | -1 | null;
  posM: number;
}

const MAX_GPS_ACCURACY_M = 40;
const MAX_GPS_CENTROID_DIST_M = 30;
const GPS_STREET_HALF_SPAN_M = 20;
const MAX_BUILDING_FROM_STREET_M = 25;
const ADDR_POINT_SNAP_RADIUS_M = 30;
const SINGLE_ADDR_HALF_SPAN_M = 40;

function resolveStreetForCard(
  card: PlaceableCard,
  streets: readonly DecodedStreet[],
): DecodedStreet | null {
  if (card.street) {
    const trimmed = card.street.trim();
    if (trimmed) {
      const exact = streets.find((s) => s.name.toLowerCase() === trimmed.toLowerCase());
      if (exact) return exact;
      const fuzzy = matchStreet(trimmed, streets);
      if (fuzzy) return fuzzy;
    }
  }
  const parsed = parseAddress(card.locationHint);
  if (parsed.streetText) {
    return matchStreet(parsed.streetText, streets);
  }
  return null;
}

function findContainingBuilding(point: XY, buildings: readonly DecodedBuilding[]): DecodedBuilding | null {
  const [px, py] = point;
  let best: DecodedBuilding | null = null;
  for (const b of buildings) {
    if (px < b.bbox.minX || px > b.bbox.maxX || py < b.bbox.minY || py > b.bbox.maxY) {
      continue;
    }
    if (pointInPolygon(point, b.ring)) {
      if (!best || b.areaM2 < best.areaM2) {
        best = b;
      }
    }
  }
  return best;
}

function findNearestBuilding(
  point: XY,
  buildings: readonly DecodedBuilding[],
  maxDistM: number,
): DecodedBuilding | null {
  let best: DecodedBuilding | null = null;
  let bestDistSq = maxDistM * maxDistM;
  for (const b of buildings) {
    const dx = b.centroid[0] - point[0];
    const dy = b.centroid[1] - point[1];
    const distSq = dx * dx + dy * dy;
    if (distSq <= bestDistSq) {
      bestDistSq = distSq;
      best = b;
    }
  }
  return best;
}

function isAddressOnStreet(
  addrStreet: string | null,
  streetId: string | null,
  target: DecodedStreet,
  namedStreets: readonly DecodedStreet[],
): boolean {
  if (streetId === target.id) return true;
  if (addrStreet) {
    const matched = matchStreet(addrStreet, namedStreets);
    if (matched?.id === target.id) return true;
  }
  return false;
}

function collectKnownAddresses(
  street: DecodedStreet,
  map: DecodedMap,
): KnownAddress[] {
  const list: KnownAddress[] = [];
  for (const b of map.buildings) {
    if (b.houseNumber === null) continue;
    if (!isAddressOnStreet(b.addrStreet, b.streetId, street, map.namedStreets)) continue;
    if (b.streetId === street.id && b.streetPosM !== null) {
      list.push({ num: b.houseNumber, side: b.side, posM: b.streetPosM });
    } else {
      const proj = projectPointToStreet(b.centroid, street);
      list.push({ num: b.houseNumber, side: proj.side, posM: proj.posM });
    }
  }
  for (const a of map.addresses) {
    if (!isAddressOnStreet(a.addrStreet, a.streetId, street, map.namedStreets)) continue;
    if (a.streetId === street.id && a.streetPosM !== null) {
      list.push({ num: a.houseNumber, side: a.side, posM: a.streetPosM });
    } else {
      const proj = projectPointToStreet(a.point, street);
      list.push({ num: a.houseNumber, side: proj.side, posM: proj.posM });
    }
  }
  return list;
}

function clampSpan(centerM: number, halfSpanM: number, totalLengthM: number): { from: number; to: number } {
  const from = Math.max(0, centerM - halfSpanM);
  const to = Math.min(totalLengthM, centerM + halfSpanM);
  return to >= from ? { from, to } : { from: 0, to: totalLengthM };
}

function inBoundsLimitFromMap(bounds: DecodedMap["bounds"]): number {
  const maxExtent = Math.max(
    Math.abs(bounds.minX),
    Math.abs(bounds.maxX),
    Math.abs(bounds.minY),
    Math.abs(bounds.maxY),
  );
  if (!Number.isFinite(maxExtent) || maxExtent <= 0) return 650;
  return Math.max(300, Math.min(650, maxExtent));
}

function inBoundsStreetRange(street: DecodedStreet, limitM: number): { start: number; end: number } {
  let minPos = Number.POSITIVE_INFINITY;
  let maxPos = Number.NEGATIVE_INFINITY;

  for (let pIdx = 0; pIdx < street.polylines.length; pIdx += 1) {
    const line = street.polylines[pIdx];
    let running = street.polylineOffsets[pIdx] ?? 0;
    for (let i = 0; i < line.length; i += 1) {
      if (i > 0) {
        running += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      }
      const [x, y] = line[i];
      if (Math.abs(x) <= limitM && Math.abs(y) <= limitM) {
        if (running < minPos) minPos = running;
        if (running > maxPos) maxPos = running;
      }
    }
  }

  if (Number.isFinite(minPos) && Number.isFinite(maxPos) && maxPos - minPos >= 20) {
    return { start: minPos, end: maxPos };
  }
  return { start: 0, end: street.totalLengthM };
}

/**
 * Places a notice card onto the neighborhood map honestly, in priority order:
 * GPS -> exact address -> interpolated estimate -> street segment -> unplaced.
 */
export function placeCard(
  card: PlaceableCard,
  map: MapWithOptionalCenter,
  centerOverride?: LatLng | null,
): Placement {
  const origin = centerOverride ?? map.center ?? null;

  // 1. GPS (must have accuracyM <= 40 and map origin to project WGS84 -> metres).
  if (card.geo && card.geo.accuracyM <= MAX_GPS_ACCURACY_M && origin) {
    const pt = projectLatLng(card.geo.lat, card.geo.lng, origin);
    const inside = findContainingBuilding(pt, map.buildings);
    if (inside) {
      return { kind: "house", buildingId: inside.id, precision: "gps" };
    }
    const nearBuilding = findNearestBuilding(pt, map.buildings, MAX_GPS_CENTROID_DIST_M);
    if (nearBuilding) {
      return { kind: "house", buildingId: nearBuilding.id, precision: "gps" };
    }

    const streetPool = map.streets.length > 0 ? map.streets : map.namedStreets;
    let bestStreet: DecodedStreet | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    let bestPosM = 0;
    for (const s of streetPool) {
      const proj = projectPointToStreet(pt, s);
      if (proj.distM < bestDist) {
        bestDist = proj.distM;
        bestStreet = s;
        bestPosM = proj.posM;
      }
    }
    if (bestStreet) {
      const span = clampSpan(bestPosM, GPS_STREET_HALF_SPAN_M, bestStreet.totalLengthM);
      return { kind: "street", streetId: bestStreet.id, from: span.from, to: span.to };
    }
  }

  const parsed = parseAddress(card.locationHint);
  const matchedStreet = resolveStreetForCard(card, map.namedStreets);
  if (!matchedStreet) {
    return { kind: "unplaced" };
  }

  // 2. Exact house number match on the street (building first, then standalone address point).
  if (parsed.number !== null) {
    const exactBuilding = map.buildings.find(
      (b) =>
        b.houseNumber === parsed.number &&
        isAddressOnStreet(b.addrStreet, b.streetId, matchedStreet, map.namedStreets),
    );
    if (exactBuilding) {
      return { kind: "house", buildingId: exactBuilding.id, precision: "address" };
    }

    const exactAddr = map.addresses.find(
      (a) =>
        a.houseNumber === parsed.number &&
        isAddressOnStreet(a.addrStreet, a.streetId, matchedStreet, map.namedStreets),
    );
    if (exactAddr) {
      const near = findNearestBuilding(exactAddr.point, map.buildings, ADDR_POINT_SNAP_RADIUS_M);
      if (near) {
        return { kind: "house", buildingId: near.id, precision: "address" };
      }
      const posM = exactAddr.streetPosM ?? projectPointToStreet(exactAddr.point, matchedStreet).posM;
      const span = clampSpan(posM, GPS_STREET_HALF_SPAN_M, matchedStreet.totalLengthM);
      return { kind: "street", streetId: matchedStreet.id, from: span.from, to: span.to };
    }

    // 3. Estimated interpolation from same-parity bracketing known addresses on the street.
    const knownAll = collectKnownAddresses(matchedStreet, map);
    const sameParity = knownAll.filter((a) => a.num % 2 === parsed.number! % 2);

    const sidePos = sameParity.filter((a) => a.side === 1);
    const sideNeg = sameParity.filter((a) => a.side === -1);
    let candidates = sameParity;
    let targetSide: 1 | -1 | null = null;
    if (sidePos.length >= 2 && sideNeg.length < 2) {
      candidates = sidePos;
      targetSide = 1;
    } else if (sideNeg.length >= 2 && sidePos.length < 2) {
      candidates = sideNeg;
      targetSide = -1;
    }

    let lo: KnownAddress | null = null;
    let hi: KnownAddress | null = null;
    for (const entry of candidates) {
      if (entry.num <= parsed.number && (!lo || entry.num > lo.num)) {
        lo = entry;
      }
      if (entry.num >= parsed.number && (!hi || entry.num < hi.num)) {
        hi = entry;
      }
    }

    if (candidates.length >= 2 && lo && hi && hi.num > lo.num) {
      const ratio = (parsed.number - lo.num) / (hi.num - lo.num);
      const targetPosM = lo.posM + ratio * (hi.posM - lo.posM);
      if (targetSide === null && lo.side !== null && lo.side === hi.side) {
        targetSide = lo.side;
      }
      const targetPoint = pointAlongStreet(matchedStreet, targetPosM);

      let bestBuilding: DecodedBuilding | null = null;
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (const b of map.buildings) {
        const proj =
          b.streetId === matchedStreet.id && b.distToStreetM !== null && b.side !== null && b.streetPosM !== null
            ? { distM: b.distToStreetM, side: b.side, posM: b.streetPosM }
            : projectPointToStreet(b.centroid, matchedStreet);

        if (proj.distM > MAX_BUILDING_FROM_STREET_M) continue;
        if (targetSide !== null && proj.side !== targetSide) continue;

        const dx = b.centroid[0] - targetPoint[0];
        const dy = b.centroid[1] - targetPoint[1];
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestBuilding = b;
        }
      }

      if (bestBuilding) {
        return { kind: "house", buildingId: bestBuilding.id, precision: "estimated" };
      }
    }

    // Fallback inside step 4 when only one known address (or unbracketed single side) is available.
    if (sameParity.length >= 1) {
      let nearestKnown = sameParity[0];
      let minDiff = Math.abs(nearestKnown.num - parsed.number);
      for (const entry of sameParity) {
        const diff = Math.abs(entry.num - parsed.number);
        if (diff < minDiff) {
          minDiff = diff;
          nearestKnown = entry;
        }
      }
      const span = clampSpan(nearestKnown.posM, SINGLE_ADDR_HALF_SPAN_M, matchedStreet.totalLengthM);
      return { kind: "street", streetId: matchedStreet.id, from: span.from, to: span.to };
    }
  }

  // 4. Street only: highlight middle 40% of the in-bounds street length.
  const range = inBoundsStreetRange(matchedStreet, inBoundsLimitFromMap(map.bounds));
  const span = range.end - range.start;
  return {
    kind: "street",
    streetId: matchedStreet.id,
    from: range.start + span * 0.3,
    to: range.start + span * 0.7,
  };
}
