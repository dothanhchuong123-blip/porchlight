import { matchStreet, normalizeStreetName } from "./address.ts";

export const MAP_RADIUS_M = 600;
export const MIN_MAP_RADIUS_M = 300;
export const MAX_MAP_BYTES = 700 * 1024;
export const MAP_ENCODING_VERSION = "q0.5-delta-v1" as const;
export const MAP_ATTRIBUTION = "© OpenStreetMap contributors" as const;

export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
] as const;
export const OVERPASS_INTERPRETER_URL = OVERPASS_ENDPOINTS[0];
const OVERPASS_RETRY_DELAYS_MS = [2000, 5000] as const;
const OVERPASS_ATTEMPT_TIMEOUT_MS = 28_000;
const RETRYABLE_OVERPASS_STATUSES = new Set([429, 502, 503, 504]);

export interface FetchOverpassOptions {
  endpoints?: readonly string[];
  retryDelaysMs?: readonly number[];
  attemptTimeoutMs?: number;
  fetchFn?: typeof fetch;
  onProgress?: (message: string) => void;
}

export type RoadClass =
  | "primary"
  | "secondary"
  | "tertiary"
  | "residential"
  | "unclassified"
  | "living_street"
  | "service";

const ROAD_CLASS_PRIORITY: Record<RoadClass, number> = {
  primary: 0,
  secondary: 1,
  tertiary: 2,
  residential: 3,
  unclassified: 4,
  living_street: 5,
  service: 6,
};

export interface LatLng {
  lat: number;
  lng: number;
}

export type XY = [number, number];

export interface MapBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface OverpassLatLng {
  lat: number;
  lon: number;
}

export interface OverpassElement {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  geometry?: OverpassLatLng[];
  center?: OverpassLatLng;
  tags?: Record<string, string>;
}

export interface OverpassResponse {
  version?: number;
  generator?: string;
  elements: OverpassElement[];
}

export interface EncodedStreet {
  id: string;
  name: string;
  normalizedKey: string;
  roadClass: RoadClass;
  polylines: string[];
  unnamed?: boolean;
}

export interface EncodedBuilding {
  id: string;
  ring: string;
  cx: number;
  cy: number;
  areaM2: number;
  houseNumber: number | null;
  houseNumberText: string | null;
  addrStreet: string | null;
  streetId: string | null;
  distToStreetM: number | null;
  side: 1 | -1 | null;
  streetPosM: number | null;
}

export interface EncodedAddress {
  id: string;
  x: number;
  y: number;
  houseNumber: number;
  houseNumberText: string;
  addrStreet: string | null;
  streetId: string | null;
  distToStreetM: number | null;
  side: 1 | -1 | null;
  streetPosM: number | null;
}

export interface EncodedMapV1 {
  streets: EncodedStreet[];
  buildings: EncodedBuilding[];
  addresses: EncodedAddress[];
  bounds: MapBounds;
  encoding: typeof MAP_ENCODING_VERSION;
  attribution: typeof MAP_ATTRIBUTION;
}

export interface DecodedStreet {
  id: string;
  name: string;
  normalizedKey: string;
  roadClass: RoadClass;
  polylines: XY[][];
  polylineOffsets: number[];
  totalLengthM: number;
  unnamed: boolean;
}

export interface DecodedBuilding {
  id: string;
  ring: XY[];
  centroid: XY;
  areaM2: number;
  bbox: MapBounds;
  houseNumber: number | null;
  houseNumberText: string | null;
  addrStreet: string | null;
  streetId: string | null;
  distToStreetM: number | null;
  side: 1 | -1 | null;
  streetPosM: number | null;
}

export interface DecodedAddress {
  id: string;
  point: XY;
  houseNumber: number;
  houseNumberText: string;
  addrStreet: string | null;
  streetId: string | null;
  distToStreetM: number | null;
  side: 1 | -1 | null;
  streetPosM: number | null;
}

export interface DecodedMap {
  streets: DecodedStreet[];
  namedStreets: DecodedStreet[];
  streetById: Map<string, DecodedStreet>;
  buildings: DecodedBuilding[];
  buildingById: Map<string, DecodedBuilding>;
  addresses: DecodedAddress[];
  bounds: MapBounds;
  encoding: string;
  attribution: string;
}

export interface ProcessOverpassResult {
  encoded: EncodedMapV1;
  streetNames: string[];
  serializedBytes: number;
  radiusM: number;
}

const DEG_TO_RAD = Math.PI / 180;

/** Local equirectangular projection in metres centred on `center` (+x east, +y south). */
export function projectLatLng(lat: number, lng: number, center: LatLng): XY {
  const cosLat = Math.cos(center.lat * DEG_TO_RAD);
  const x = (lng - center.lng) * cosLat * 111320;
  const y = -(lat - center.lat) * 110540;
  return [x, y];
}

/** Inverse of `projectLatLng`. */
export function unprojectXY(x: number, y: number, center: LatLng): LatLng {
  const cosLat = Math.cos(center.lat * DEG_TO_RAD);
  const lat = center.lat - y / 110540;
  const lng = center.lng + x / (cosLat * 111320);
  return { lat, lng };
}

export function buildOverpassQuery(center: LatLng, radiusM: number = MAP_RADIUS_M): string {
  const dLat = radiusM / 110540;
  const cosLat = Math.max(0.01, Math.cos(center.lat * DEG_TO_RAD));
  const dLng = radiusM / (111320 * cosLat);
  const south = (center.lat - dLat).toFixed(6);
  const west = (center.lng - dLng).toFixed(6);
  const north = (center.lat + dLat).toFixed(6);
  const east = (center.lng + dLng).toFixed(6);
  const bbox = `${south},${west},${north},${east}`;

  return `[out:json][timeout:25];
(
  way["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street|service)$"]["name"](${bbox});
  way["highway"~"^(residential|unclassified|living_street)$"][!"name"](${bbox});
  way["building"](${bbox});
  nwr["addr:housenumber"](${bbox});
);
out geom tags;`;
}

function createAbortError(): DOMException {
  return new DOMException("Aborted", "AbortError");
}

function isAbortError(err: unknown): boolean {
  return err instanceof DOMException
    ? err.name === "AbortError"
    : typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError";
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Fetches OSM streets, buildings, and addresses from Overpass API once per board creation.
 * Retries on 429, 502, 503, 504, timeouts, and network errors with backoff and mirror fallback.
 */
export async function fetchOverpassMap(
  center: LatLng,
  radiusM: number = MAP_RADIUS_M,
  signal?: AbortSignal,
  options?: FetchOverpassOptions,
): Promise<OverpassResponse> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  const query = buildOverpassQuery(center, radiusM);
  const body = new URLSearchParams({ data: query });
  const endpoints = options?.endpoints?.length ? options.endpoints : OVERPASS_ENDPOINTS;
  const retryDelaysMs = options?.retryDelaysMs ?? OVERPASS_RETRY_DELAYS_MS;
  const attemptTimeoutMs = options?.attemptTimeoutMs ?? OVERPASS_ATTEMPT_TIMEOUT_MS;
  const fetchFn = options?.fetchFn ?? fetch;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
  };
  if (typeof window === "undefined") {
    headers["User-Agent"] = "Porchlight/1.0";
  }

  const maxAttempts = Math.max(endpoints.length, retryDelaysMs.length + 1);
  let lastError: Error = new Error("Overpass API request failed.");

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    const endpoint = endpoints[attempt % endpoints.length];
    if (attempt > 0) {
      options?.onProgress?.("Map server busy — trying backup OpenStreetMap mirror…");
    }

    const attemptController = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => attemptController.abort();
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    const timeoutId = setTimeout(() => {
      timedOut = true;
      attemptController.abort();
    }, attemptTimeoutMs);

    try {
      const res = await fetchFn(endpoint, {
        method: "POST",
        headers,
        body,
        signal: attemptController.signal,
      });

      if (res.ok) {
        const parsed = (await res.json()) as OverpassResponse;
        if (parsed && Array.isArray(parsed.elements)) {
          return parsed;
        }
        lastError = new Error("Overpass API returned an unexpected payload.");
      } else {
        lastError = new Error(`Overpass API request failed (${res.status}).`);
        const retryable = RETRYABLE_OVERPASS_STATUSES.has(res.status) || res.status >= 500;
        if (!retryable) {
          throw lastError;
        }
      }
    } catch (err) {
      if (signal?.aborted) {
        throw createAbortError();
      }
      if (isAbortError(err) && timedOut) {
        lastError = new Error("Overpass API request timed out.");
      } else if (err instanceof Error && err.message.startsWith("Overpass API request failed (4")) {
        throw err;
      } else {
        lastError = err instanceof Error ? err : new Error("Overpass network error.");
      }
    } finally {
      clearTimeout(timeoutId);
      signal?.removeEventListener("abort", onCallerAbort);
    }

    if (attempt < maxAttempts - 1) {
      const delayMs = retryDelaysMs[Math.min(attempt, retryDelaysMs.length - 1)] ?? 2000;
      await sleep(delayMs, signal);
    }
  }

  throw lastError;
}

/** Quantizes coordinates to 0.5 m integers and encodes as flat comma-separated deltas. */
export function encodeCoords(points: readonly XY[]): string {
  if (points.length === 0) return "";
  const ints: number[] = [];
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < points.length; i += 1) {
    const qx = Math.round(points[i][0] * 2);
    const qy = Math.round(points[i][1] * 2);
    if (i === 0) {
      ints.push(qx, qy);
    } else {
      const dx = qx - prevX;
      const dy = qy - prevY;
      // Drop redundant zero-length steps created by quantization.
      if (dx === 0 && dy === 0) continue;
      ints.push(dx, dy);
    }
    prevX = qx;
    prevY = qy;
  }
  return ints.join(",");
}

/** Decodes a flat 0.5 m delta-encoded string back into `[x, y]` metre points. */
export function decodeCoords(encoded: string): XY[] {
  if (!encoded) return [];
  const parts = encoded.split(",");
  if (parts.length < 2) return [];
  const out: XY[] = [];
  let qx = 0;
  let qy = 0;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const dx = Number.parseInt(parts[i], 10);
    const dy = Number.parseInt(parts[i + 1], 10);
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
    qx += dx;
    qy += dy;
    out.push([qx * 0.5, qy * 0.5]);
  }
  return out;
}

function pointToSegmentDistanceSq(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    const ex = p[0] - a[0];
    const ey = p[1] - a[1];
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const projX = a[0] + t * dx;
  const projY = a[1] + t * dy;
  const ex = p[0] - projX;
  const ey = p[1] - projY;
  return ex * ex + ey * ey;
}

/** Douglas–Peucker polyline simplification in metres. */
export function simplifyPolyline(points: readonly XY[], toleranceM: number): XY[] {
  if (points.length <= 2 || toleranceM <= 0) return points.map((p) => [p[0], p[1]]);
  const tolSq = toleranceM * toleranceM;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start <= 1) continue;
    let maxDistSq = 0;
    let maxIdx = -1;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i += 1) {
      const distSq = pointToSegmentDistanceSq(points[i], a, b);
      if (distSq > maxDistSq) {
        maxDistSq = distSq;
        maxIdx = i;
      }
    }
    if (maxDistSq > tolSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out: XY[] = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push([points[i][0], points[i][1]]);
  }
  return out;
}

/** Simplifies a closed ring while keeping at least 3 vertices and no duplicate closing vertex. */
export function simplifyClosedRing(ring: readonly XY[], toleranceM: number): XY[] {
  if (ring.length < 3) return [];
  const first = ring[0];
  const last = ring[ring.length - 1];
  const open =
    Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05 ? ring.slice(0, -1) : [...ring];
  if (open.length < 3) return [];

  if (toleranceM <= 0 || open.length <= 4) {
    return open.map((p) => [p[0], p[1]]);
  }

  // Split at the two farthest vertices across the ring so Douglas–Peucker respects closure.
  let anchorB = 1;
  let maxDistSq = -1;
  for (let i = 1; i < open.length; i += 1) {
    const dx = open[i][0] - open[0][0];
    const dy = open[i][1] - open[0][1];
    const dSq = dx * dx + dy * dy;
    if (dSq > maxDistSq) {
      maxDistSq = dSq;
      anchorB = i;
    }
  }

  const half1 = simplifyPolyline(open.slice(0, anchorB + 1), toleranceM);
  const half2 = simplifyPolyline([...open.slice(anchorB), open[0]], toleranceM);
  const combined = [...half1.slice(0, -1), ...half2.slice(0, -1)];
  return combined.length >= 3 ? combined : open.map((p) => [p[0], p[1]]);
}

export function polygonAreaAndCentroid(ring: readonly XY[]): { areaM2: number; centroid: XY } {
  if (ring.length < 3) {
    return { areaM2: 0, centroid: [0, 0] };
  }
  let signedArea2 = 0;
  let cxSum = 0;
  let cySum = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % ring.length];
    const cross = x0 * y1 - x1 * y0;
    signedArea2 += cross;
    cxSum += (x0 + x1) * cross;
    cySum += (y0 + y1) * cross;
  }
  const areaM2 = Math.abs(signedArea2) * 0.5;
  if (Math.abs(signedArea2) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (const [x, y] of ring) {
      sx += x;
      sy += y;
    }
    return { areaM2: 0, centroid: [sx / ring.length, sy / ring.length] };
  }
  return {
    areaM2,
    centroid: [cxSum / (3 * signedArea2), cySum / (3 * signedArea2)],
  };
}

export function pointInPolygon(point: XY, ring: readonly XY[]): boolean {
  if (ring.length < 3) return false;
  const [px, py] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const intersects = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function polylineLength(pts: readonly XY[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i += 1) {
    len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  return len;
}

export function pointAlongPolyline(pts: readonly XY[], distM: number): XY {
  if (pts.length === 0) return [0, 0];
  if (pts.length === 1 || distM <= 0) return [pts[0][0], pts[0][1]];
  let remaining = distM;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (segLen <= 1e-9) continue;
    if (remaining <= segLen) {
      const t = remaining / segLen;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= segLen;
  }
  const last = pts[pts.length - 1];
  return [last[0], last[1]];
}

export function pointAlongStreet(street: DecodedStreet, posM: number): XY {
  if (street.polylines.length === 0) return [0, 0];
  const clamped = Math.max(0, Math.min(street.totalLengthM, posM));
  for (let i = street.polylines.length - 1; i >= 0; i -= 1) {
    const offset = street.polylineOffsets[i] ?? 0;
    if (clamped >= offset || i === 0) {
      return pointAlongPolyline(street.polylines[i], clamped - offset);
    }
  }
  return street.polylines[0][0] ?? [0, 0];
}

function clipSegmentToSquare(a: XY, b: XY, limit: number): [XY, XY] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const p = [-dx, dx, -dy, dy];
  const q = [a[0] + limit, limit - a[0], a[1] + limit, limit - a[1]];

  for (let i = 0; i < 4; i += 1) {
    if (Math.abs(p[i]) < 1e-9) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }

  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ];
}

function clipPolylineToSquare(pts: readonly XY[], limit: number): XY[][] {
  const pieces: XY[][] = [];
  let current: XY[] = [];

  for (let i = 1; i < pts.length; i += 1) {
    const clipped = clipSegmentToSquare(pts[i - 1], pts[i], limit);
    if (!clipped) {
      if (current.length >= 2) pieces.push(current);
      current = [];
      continue;
    }
    const [ca, cb] = clipped;
    if (current.length === 0) {
      current.push(ca, cb);
    } else {
      const last = current[current.length - 1];
      if (Math.hypot(last[0] - ca[0], last[1] - ca[1]) <= 0.5) {
        current.push(cb);
      } else {
        if (current.length >= 2) pieces.push(current);
        current = [ca, cb];
      }
    }
  }
  if (current.length >= 2) pieces.push(current);
  return pieces;
}

function stitchPolylines(rawLines: readonly XY[][]): XY[][] {
  const pool: XY[][] = rawLines
    .filter((line) => line.length >= 2)
    .map((line) => line.map((p) => [p[0], p[1]] as XY));
  if (pool.length <= 1) return pool;

  const JOIN_TOL_M = 2.0;
  const stitched: XY[][] = [];

  while (pool.length > 0) {
    const current = pool.shift()!;
    let merged = true;

    while (merged) {
      merged = false;
      const head = current[0];
      const tail = current[current.length - 1];

      for (let i = 0; i < pool.length; i += 1) {
        const cand = pool[i];
        const cHead = cand[0];
        const cTail = cand[cand.length - 1];

        if (Math.hypot(tail[0] - cHead[0], tail[1] - cHead[1]) <= JOIN_TOL_M) {
          current.push(...cand.slice(1));
          pool.splice(i, 1);
          merged = true;
          break;
        }
        if (Math.hypot(tail[0] - cTail[0], tail[1] - cTail[1]) <= JOIN_TOL_M) {
          const rev = [...cand].reverse();
          current.push(...rev.slice(1));
          pool.splice(i, 1);
          merged = true;
          break;
        }
        if (Math.hypot(head[0] - cTail[0], head[1] - cTail[1]) <= JOIN_TOL_M) {
          current.unshift(...cand.slice(0, -1));
          pool.splice(i, 1);
          merged = true;
          break;
        }
        if (Math.hypot(head[0] - cHead[0], head[1] - cHead[1]) <= JOIN_TOL_M) {
          const rev = [...cand].reverse();
          current.unshift(...rev.slice(0, -1));
          pool.splice(i, 1);
          merged = true;
          break;
        }
      }
    }

    stitched.push(current);
  }

  // Orient the longest polyline west-to-east (or north-to-south if mostly vertical),
  // then align any secondary pieces along the same general direction for consistent side signs.
  stitched.sort((a, b) => polylineLength(b) - polylineLength(a));
  const primary = stitched[0];
  const pStart = primary[0];
  const pEnd = primary[primary.length - 1];
  const pDx = pEnd[0] - pStart[0];
  const pDy = pEnd[1] - pStart[1];
  if (Math.abs(pDx) >= Math.abs(pDy)) {
    if (pDx < 0) primary.reverse();
  } else if (pDy < 0) {
    primary.reverse();
  }

  const refDx = primary[primary.length - 1][0] - primary[0][0];
  const refDy = primary[primary.length - 1][1] - primary[0][1];
  for (let i = 1; i < stitched.length; i += 1) {
    const seg = stitched[i];
    const sDx = seg[seg.length - 1][0] - seg[0][0];
    const sDy = seg[seg.length - 1][1] - seg[0][1];
    if (sDx * refDx + sDy * refDy < 0) {
      seg.reverse();
    }
  }

  return stitched;
}

function asRoadClass(raw: string | undefined): RoadClass | null {
  switch (raw) {
    case "primary":
    case "secondary":
    case "tertiary":
    case "residential":
    case "unclassified":
    case "living_street":
    case "service":
      return raw;
    default:
      return null;
  }
}

function parseHouseNumber(raw: string | undefined): { num: number; text: string } | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const match = trimmed.match(/^(\d{1,6})/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  if (!Number.isFinite(num) || num <= 0) return null;
  return { num, text: trimmed };
}

export interface StreetProjection {
  streetId: string;
  distM: number;
  side: 1 | -1;
  posM: number;
}

export function projectPointToStreet(point: XY, street: DecodedStreet): StreetProjection {
  let bestDistSq = Number.POSITIVE_INFINITY;
  let bestSide: 1 | -1 = 1;
  let bestPosM = 0;

  for (let pIdx = 0; pIdx < street.polylines.length; pIdx += 1) {
    const line = street.polylines[pIdx];
    const baseOffset = street.polylineOffsets[pIdx] ?? 0;
    let runningM = 0;

    for (let i = 1; i < line.length; i += 1) {
      const a = line[i - 1];
      const b = line[i];
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const segLenSq = dx * dx + dy * dy;
      const segLen = Math.sqrt(segLenSq);

      let t = 0;
      if (segLenSq > 1e-9) {
        t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / segLenSq));
      }
      const projX = a[0] + t * dx;
      const projY = a[1] + t * dy;
      const ex = point[0] - projX;
      const ey = point[1] - projY;
      const distSq = ex * ex + ey * ey;

      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        const cross = dx * (point[1] - a[1]) - dy * (point[0] - a[0]);
        bestSide = cross >= 0 ? 1 : -1;
        bestPosM = baseOffset + runningM + t * segLen;
      }

      runningM += segLen;
    }
  }

  return {
    streetId: street.id,
    distM: Math.sqrt(bestDistSq),
    side: bestSide,
    posM: bestPosM,
  };
}

function assignPointToNamedStreet(
  point: XY,
  addrStreet: string | null,
  namedStreets: readonly DecodedStreet[],
): StreetProjection | null {
  if (namedStreets.length === 0) return null;

  if (addrStreet) {
    const matched = matchStreet(addrStreet, namedStreets);
    if (matched) {
      const proj = projectPointToStreet(point, matched);
      if (proj.distM <= 150) {
        return proj;
      }
    }
  }

  let best: StreetProjection | null = null;
  for (const street of namedStreets) {
    const proj = projectPointToStreet(point, street);
    if (!best || proj.distM < best.distM) {
      best = proj;
    }
  }
  return best;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function slugStreetId(normalizedKey: string, fallbackIndex: number): string {
  const slug = normalizedKey.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug ? `st-${slug}` : `st-${fallbackIndex}`;
}

function buildDecodedStreet(encoded: EncodedStreet): DecodedStreet {
  const polylines = encoded.polylines.map(decodeCoords).filter((pts) => pts.length >= 2);
  const polylineOffsets: number[] = [];
  let totalLengthM = 0;
  for (const line of polylines) {
    polylineOffsets.push(totalLengthM);
    totalLengthM += polylineLength(line);
  }
  return {
    id: encoded.id,
    name: encoded.name,
    normalizedKey: encoded.normalizedKey,
    roadClass: encoded.roadClass,
    polylines,
    polylineOffsets,
    totalLengthM,
    unnamed: Boolean(encoded.unnamed) || !encoded.name,
  };
}

function computeBbox(points: readonly XY[]): MapBounds {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

interface BuildMapAttemptOptions {
  simplifyToleranceM: number;
  minBuildingAreaM2: number;
  dropUnnamedRoads: boolean;
  dropServiceRoads: boolean;
  maxBuildings: number | null;
  radiusM: number;
  includeAddresses: boolean;
  maxStreets: number | null;
}

function minDistSqToOrigin(polylines: readonly XY[][]): number {
  let best = Number.POSITIVE_INFINITY;
  for (const line of polylines) {
    for (const [x, y] of line) {
      const d = x * x + y * y;
      if (d < best) best = d;
    }
  }
  return best;
}

function buildMapAttempt(
  osm: OverpassResponse,
  center: LatLng,
  opts: BuildMapAttemptOptions,
): ProcessOverpassResult {
  const {
    simplifyToleranceM,
    minBuildingAreaM2,
    dropUnnamedRoads,
    dropServiceRoads,
    maxBuildings,
    radiusM,
    includeAddresses,
    maxStreets,
  } = opts;

  const streetBuckets = new Map<
    string,
    {
      name: string;
      normalizedKey: string;
      roadClass: RoadClass;
      rawPolylines: XY[][];
      unnamed: boolean;
    }
  >();

  interface RawBuilding {
    id: string;
    ring: XY[];
    centroid: XY;
    areaM2: number;
    bbox: MapBounds;
    houseNumber: number | null;
    houseNumberText: string | null;
    addrStreet: string | null;
  }

  let rawBuildings: RawBuilding[] = [];
  const buildingWayIds = new Set<number>();

  interface RawAddressPoint {
    id: string;
    point: XY;
    houseNumber: number;
    houseNumberText: string;
    addrStreet: string | null;
  }

  const rawAddrPoints: RawAddressPoint[] = [];
  const clipToRadius = radiusM < MAP_RADIUS_M;
  const buildingRadiusLimit = radiusM * 1.05;

  for (const el of osm.elements) {
    const tags = el.tags ?? {};

    if (el.type === "way" && tags.highway && el.geometry && el.geometry.length >= 2) {
      const roadClass = asRoadClass(tags.highway);
      if (!roadClass) continue;
      const rawName = tags.name?.trim() ?? "";
      if (roadClass === "service" && (!rawName || dropServiceRoads)) continue;
      if (!rawName && dropUnnamedRoads) continue;

      const pts = el.geometry.map((g) => projectLatLng(g.lat, g.lon, center));
      const clippedPieces = clipPolylineToSquare(pts, radiusM * 1.25);
      if (clippedPieces.length === 0) continue;

      if (rawName) {
        const key = normalizeStreetName(rawName);
        if (!key) continue;
        const existing = streetBuckets.get(key);
        if (!existing) {
          streetBuckets.set(key, {
            name: rawName,
            normalizedKey: key,
            roadClass,
            rawPolylines: [...clippedPieces],
            unnamed: false,
          });
        } else {
          existing.rawPolylines.push(...clippedPieces);
          if (ROAD_CLASS_PRIORITY[roadClass] < ROAD_CLASS_PRIORITY[existing.roadClass]) {
            existing.roadClass = roadClass;
          }
          if (rawName.length > existing.name.length) {
            existing.name = rawName;
          }
        }
      } else if (
        roadClass === "residential" ||
        roadClass === "unclassified" ||
        roadClass === "living_street"
      ) {
        streetBuckets.set(`unnamed-${el.id}`, {
          name: "",
          normalizedKey: "",
          roadClass,
          rawPolylines: [...clippedPieces],
          unnamed: true,
        });
      }
      continue;
    }

    if (el.type === "way" && tags.building && el.geometry && el.geometry.length >= 3) {
      if (maxBuildings === 0) continue;
      buildingWayIds.add(el.id);
      const projected = el.geometry.map((g) => projectLatLng(g.lat, g.lon, center));
      const simplified = simplifyClosedRing(projected, simplifyToleranceM);
      if (simplified.length < 3) continue;
      const { areaM2, centroid } = polygonAreaAndCentroid(simplified);
      if (areaM2 < minBuildingAreaM2) continue;
      if (clipToRadius && Math.hypot(centroid[0], centroid[1]) > buildingRadiusLimit) continue;
      const parsedNum = parseHouseNumber(tags["addr:housenumber"]);
      rawBuildings.push({
        id: `b-${el.id}`,
        ring: simplified,
        centroid,
        areaM2,
        bbox: computeBbox(simplified),
        houseNumber: parsedNum?.num ?? null,
        houseNumberText: parsedNum?.text ?? null,
        addrStreet: tags["addr:street"]?.trim() || null,
      });
    }
  }

  if (maxBuildings !== null && rawBuildings.length > maxBuildings) {
    rawBuildings = [...rawBuildings]
      .sort(
        (a, b) =>
          a.centroid[0] * a.centroid[0] +
          a.centroid[1] * a.centroid[1] -
          (b.centroid[0] * b.centroid[0] + b.centroid[1] * b.centroid[1]),
      )
      .slice(0, maxBuildings);
  }

  if (includeAddresses) {
    for (const el of osm.elements) {
      const tags = el.tags ?? {};
      if (!tags["addr:housenumber"]) continue;
      if (el.type === "way" && buildingWayIds.has(el.id)) continue;

      const parsedNum = parseHouseNumber(tags["addr:housenumber"]);
      if (!parsedNum) continue;

      let point: XY | null = null;
      if (el.lat !== undefined && el.lon !== undefined) {
        point = projectLatLng(el.lat, el.lon, center);
      } else if (el.center) {
        point = projectLatLng(el.center.lat, el.center.lon, center);
      } else if (el.geometry && el.geometry.length > 0) {
        const projected = el.geometry.map((g) => projectLatLng(g.lat, g.lon, center));
        point = polygonAreaAndCentroid(projected).centroid;
      }

      if (!point) continue;
      if (clipToRadius && Math.hypot(point[0], point[1]) > buildingRadiusLimit) continue;

      rawAddrPoints.push({
        id: `a-${el.type}-${el.id}`,
        point,
        houseNumber: parsedNum.num,
        houseNumberText: parsedNum.text,
        addrStreet: tags["addr:street"]?.trim() || null,
      });
    }
  }

  // Attach address points that fall inside a building; keep the rest standalone.
  const standaloneAddrPoints: RawAddressPoint[] = [];
  for (const addr of rawAddrPoints) {
    const [ax, ay] = addr.point;
    let attached = false;
    for (const b of rawBuildings) {
      if (ax < b.bbox.minX || ax > b.bbox.maxX || ay < b.bbox.minY || ay > b.bbox.maxY) {
        continue;
      }
      if (pointInPolygon(addr.point, b.ring)) {
        if (b.houseNumber === null) {
          b.houseNumber = addr.houseNumber;
          b.houseNumberText = addr.houseNumberText;
          b.addrStreet = b.addrStreet ?? addr.addrStreet;
        }
        attached = true;
        break;
      }
    }
    if (!attached) {
      standaloneAddrPoints.push(addr);
    }
  }

  let streetEntries: Array<{ encoded: EncodedStreet; distSq: number }> = [];
  let streetIdx = 0;
  for (const [bucketKey, bucket] of streetBuckets) {
    const stitched = stitchPolylines(bucket.rawPolylines);
    const simplifiedLines = stitched
      .map((line) => simplifyPolyline(line, Math.min(0.75, simplifyToleranceM)))
      .filter((line) => line.length >= 2);
    if (simplifiedLines.length === 0) continue;

    const polylines = simplifiedLines.map(encodeCoords).filter(Boolean);
    if (polylines.length === 0) continue;

    const id = bucket.unnamed ? bucketKey : slugStreetId(bucket.normalizedKey, streetIdx);
    streetIdx += 1;

    const entry: EncodedStreet = {
      id,
      name: bucket.name,
      normalizedKey: bucket.normalizedKey,
      roadClass: bucket.roadClass,
      polylines,
    };
    if (bucket.unnamed) {
      entry.unnamed = true;
    }
    streetEntries.push({ encoded: entry, distSq: minDistSqToOrigin(simplifiedLines) });
  }

  if (maxStreets !== null && streetEntries.length > maxStreets) {
    streetEntries = [...streetEntries]
      .sort((a, b) => {
        if (Boolean(a.encoded.unnamed) !== Boolean(b.encoded.unnamed)) {
          return a.encoded.unnamed ? 1 : -1;
        }
        return a.distSq - b.distSq;
      })
      .slice(0, maxStreets);
  }

  const encodedStreets = streetEntries.map((item) => item.encoded);
  encodedStreets.sort((a, b) => {
    if (Boolean(a.unnamed) !== Boolean(b.unnamed)) return a.unnamed ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  const decodedNamedStreets = encodedStreets
    .filter((s) => !s.unnamed && s.name.length > 0)
    .map(buildDecodedStreet);

  const encodedBuildings: EncodedBuilding[] = rawBuildings.map((b) => {
    const proj = assignPointToNamedStreet(b.centroid, b.addrStreet, decodedNamedStreets);
    return {
      id: b.id,
      ring: encodeCoords(b.ring),
      cx: round1(b.centroid[0]),
      cy: round1(b.centroid[1]),
      areaM2: Math.round(b.areaM2),
      houseNumber: b.houseNumber,
      houseNumberText: b.houseNumberText,
      addrStreet: b.addrStreet,
      streetId: proj?.streetId ?? null,
      distToStreetM: proj ? round1(proj.distM) : null,
      side: proj?.side ?? null,
      streetPosM: proj ? round1(proj.posM) : null,
    };
  });

  const encodedAddresses: EncodedAddress[] = standaloneAddrPoints.map((a) => {
    const proj = assignPointToNamedStreet(a.point, a.addrStreet, decodedNamedStreets);
    return {
      id: a.id,
      x: round1(a.point[0]),
      y: round1(a.point[1]),
      houseNumber: a.houseNumber,
      houseNumberText: a.houseNumberText,
      addrStreet: a.addrStreet,
      streetId: proj?.streetId ?? null,
      distToStreetM: proj ? round1(proj.distM) : null,
      side: proj?.side ?? null,
      streetPosM: proj ? round1(proj.posM) : null,
    };
  });

  // Compute global map bounds from decoded geometry.
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  for (const s of encodedStreets) {
    for (const poly of s.polylines) {
      for (const [x, y] of decodeCoords(poly)) expand(x, y);
    }
  }
  for (const b of encodedBuildings) {
    for (const [x, y] of decodeCoords(b.ring)) expand(x, y);
  }
  if (!Number.isFinite(minX)) {
    minX = -radiusM;
    minY = -radiusM;
    maxX = radiusM;
    maxY = radiusM;
  }

  const encoded: EncodedMapV1 = {
    streets: encodedStreets,
    buildings: encodedBuildings,
    addresses: encodedAddresses,
    bounds: {
      minX: Math.floor(minX),
      minY: Math.floor(minY),
      maxX: Math.ceil(maxX),
      maxY: Math.ceil(maxY),
    },
    encoding: MAP_ENCODING_VERSION,
    attribution: MAP_ATTRIBUTION,
  };

  const streetNames = decodedNamedStreets.map((s) => s.name);
  const serializedBytes = new TextEncoder().encode(JSON.stringify(encoded)).length;

  return { encoded, streetNames, serializedBytes, radiusM };
}

/**
 * Converts raw Overpass elements into a compact `q0.5-delta-v1` map guaranteed ≤ 700 KB.
 * Steps down in order: drop small buildings -> drop unnamed/service roads ->
 * cap buildings nearest center -> shrink radius toward 300 m -> cap streets if still over.
 */
export function processOverpassData(
  osm: OverpassResponse,
  center: LatLng,
  initialRadiusM: number = MAP_RADIUS_M,
): ProcessOverpassResult {
  const startRadius = Math.max(MIN_MAP_RADIUS_M, initialRadiusM);
  const shrunk480 = Math.max(MIN_MAP_RADIUS_M, Math.min(startRadius, 480));
  const shrunk380 = Math.max(MIN_MAP_RADIUS_M, Math.min(startRadius, 380));
  const shrunk300 = Math.min(startRadius, MIN_MAP_RADIUS_M);

  const attempts: BuildMapAttemptOptions[] = [
    // 1. Standard passes + dropping small buildings
    { simplifyToleranceM: 0.75, minBuildingAreaM2: 0, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: null, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 1.25, minBuildingAreaM2: 15, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: null, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 2.0, minBuildingAreaM2: 25, dropUnnamedRoads: false, dropServiceRoads: false, maxBuildings: null, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    // 2. Drop unnamed & service roads
    { simplifyToleranceM: 2.5, minBuildingAreaM2: 30, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: null, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    // 3. Cap buildings nearest centre
    { simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 1500, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 1000, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 3.0, minBuildingAreaM2: 35, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 600, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 350, radiusM: startRadius, includeAddresses: true, maxStreets: null },
    // 4. Shrink radius from 600 m toward 300 m
    { simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 500, radiusM: shrunk480, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 3.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 350, radiusM: shrunk380, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 4.0, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 250, radiusM: shrunk300, includeAddresses: true, maxStreets: null },
    { simplifyToleranceM: 4.0, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 100, radiusM: shrunk300, includeAddresses: false, maxStreets: null },
    { simplifyToleranceM: 4.5, minBuildingAreaM2: 40, dropUnnamedRoads: true, dropServiceRoads: true, maxBuildings: 0, radiusM: shrunk300, includeAddresses: false, maxStreets: null },
  ];

  let finalResult: ProcessOverpassResult | null = null;
  for (const attempt of attempts) {
    finalResult = buildMapAttempt(osm, center, attempt);
    if (finalResult.serializedBytes <= MAX_MAP_BYTES) {
      break;
    }
  }

  // 5. Hard guarantee fallback: cap streets nearest centre if streets alone exceed MAX_MAP_BYTES.
  if (finalResult && finalResult.serializedBytes > MAX_MAP_BYTES) {
    for (const maxStreets of [250, 120, 60, 30, 10, 0]) {
      finalResult = buildMapAttempt(osm, center, {
        simplifyToleranceM: 5.0,
        minBuildingAreaM2: 40,
        dropUnnamedRoads: true,
        dropServiceRoads: true,
        maxBuildings: 0,
        radiusM: shrunk300,
        includeAddresses: false,
        maxStreets,
      });
      if (finalResult.serializedBytes <= MAX_MAP_BYTES) {
        break;
      }
    }
  }

  const out = finalResult!;
  console.info(
    `[mapdata] serialized map: ${(out.serializedBytes / 1024).toFixed(1)} KB (${out.encoded.buildings.length} buildings, ${out.encoded.streets.length} streets, r=${out.radiusM}m)`,
  );
  return out;
}

/** Decodes a persisted `boards/{id}/map/v1` document into ready-to-render metre geometry. */
export function decodeMapV1(encoded: EncodedMapV1): DecodedMap {
  const streets = encoded.streets.map(buildDecodedStreet);
  const namedStreets = streets.filter((s) => !s.unnamed && s.name.length > 0);
  const streetById = new Map<string, DecodedStreet>(streets.map((s) => [s.id, s]));

  const buildings: DecodedBuilding[] = encoded.buildings
    .map((b) => {
      const ring = decodeCoords(b.ring);
      if (ring.length < 3) return null;
      return {
        id: b.id,
        ring,
        centroid: [b.cx, b.cy] as XY,
        areaM2: b.areaM2,
        bbox: computeBbox(ring),
        houseNumber: b.houseNumber,
        houseNumberText: b.houseNumberText,
        addrStreet: b.addrStreet,
        streetId: b.streetId,
        distToStreetM: b.distToStreetM,
        side: b.side,
        streetPosM: b.streetPosM,
      };
    })
    .filter((b): b is DecodedBuilding => b !== null);

  const buildingById = new Map<string, DecodedBuilding>(buildings.map((b) => [b.id, b]));

  const addresses: DecodedAddress[] = encoded.addresses.map((a) => ({
    id: a.id,
    point: [a.x, a.y],
    houseNumber: a.houseNumber,
    houseNumberText: a.houseNumberText,
    addrStreet: a.addrStreet,
    streetId: a.streetId,
    distToStreetM: a.distToStreetM,
    side: a.side,
    streetPosM: a.streetPosM,
  }));

  return {
    streets,
    namedStreets,
    streetById,
    buildings,
    buildingById,
    addresses,
    bounds: encoded.bounds,
    encoding: encoded.encoding,
    attribution: encoded.attribution,
  };
}
