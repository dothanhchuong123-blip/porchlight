import {
  pointAlongPolyline,
  pointAlongStreet,
  polylineLength,
  type DecodedMap,
  type DecodedStreet,
  type XY,
} from "../../lib/mapdata";
import type { Placement } from "../../lib/placement";

const SNAP_INTERSECTION_M = 3.0;

interface GraphEdge {
  to: number;
  weight: number;
}

export interface StreetGraph {
  nodes: XY[];
  adj: GraphEdge[][];
}

export interface MatchRoute {
  points: XY[];
  rawDistanceM: number;
  distanceM: number;
  label: string;
  labelPos: XY;
  usedStreetGraph: boolean;
}

function projectPointOnSegment(p: XY, a: XY, b: XY): { t: number; point: XY; dist: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return { t: 0, point: [a[0], a[1]], dist: Math.hypot(p[0] - a[0], p[1] - a[1]) };
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq));
  const q: XY = [a[0] + t * dx, a[1] + t * dy];
  return { t, point: q, dist: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}

function segmentIntersection(
  a1: XY,
  a2: XY,
  b1: XY,
  b2: XY,
): { ta: number; tb: number; point: XY } | null {
  const dax = a2[0] - a1[0];
  const day = a2[1] - a1[1];
  const dbx = b2[0] - b1[0];
  const dby = b2[1] - b1[1];
  const denom = dax * dby - day * dbx;
  if (Math.abs(denom) < 1e-7) return null;

  const dx = b1[0] - a1[0];
  const dy = b1[1] - a1[1];
  const ta = (dx * dby - dy * dbx) / denom;
  const tb = (dx * day - dy * dax) / denom;
  if (ta > 0.01 && ta < 0.99 && tb > 0.01 && tb < 0.99) {
    return { ta, tb, point: [a1[0] + ta * dax, a1[1] + ta * day] };
  }
  return null;
}

/**
 * Builds an undirected street graph from map polylines, splitting at crossings
 * and T-junctions / endpoints within 3 m.
 */
export function buildStreetGraph(map: DecodedMap): StreetGraph {
  const rawSegments: Array<{ a: XY; b: XY }> = [];
  for (const street of map.streets) {
    for (const line of street.polylines) {
      for (let i = 1; i < line.length; i += 1) {
        const a = line[i - 1];
        const b = line[i];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) >= 0.25) {
          rawSegments.push({ a, b });
        }
      }
    }
  }

  if (rawSegments.length === 0) {
    return { nodes: [], adj: [] };
  }

  const endpoints: XY[] = [];
  for (const seg of rawSegments) {
    endpoints.push(seg.a, seg.b);
  }

  // Collect split parameters along each segment (from crossings & nearby endpoints <= 3 m).
  const splits: number[][] = rawSegments.map(() => [0, 1]);

  for (let i = 0; i < rawSegments.length; i += 1) {
    const s1 = rawSegments[i];
    for (let j = i + 1; j < rawSegments.length; j += 1) {
      const s2 = rawSegments[j];
      const hit = segmentIntersection(s1.a, s1.b, s2.a, s2.b);
      if (hit) {
        splits[i].push(hit.ta);
        splits[j].push(hit.tb);
      }
    }
    for (const pt of endpoints) {
      const proj = projectPointOnSegment(pt, s1.a, s1.b);
      if (proj.dist <= SNAP_INTERSECTION_M && proj.t > 0.01 && proj.t < 0.99) {
        splits[i].push(proj.t);
      }
    }
  }

  // Cluster vertices within 3 m into canonical graph nodes.
  const nodes: XY[] = [];
  const adj: GraphEdge[][] = [];

  function internNode(pt: XY): number {
    for (let i = 0; i < nodes.length; i += 1) {
      if (Math.hypot(nodes[i][0] - pt[0], nodes[i][1] - pt[1]) <= SNAP_INTERSECTION_M) {
        return i;
      }
    }
    nodes.push([pt[0], pt[1]]);
    adj.push([]);
    return nodes.length - 1;
  }

  function addEdge(u: number, v: number): void {
    if (u === v) return;
    const w = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
    if (w <= 0.1) return;
    if (!adj[u].some((e) => e.to === v)) adj[u].push({ to: v, weight: w });
    if (!adj[v].some((e) => e.to === u)) adj[v].push({ to: u, weight: w });
  }

  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    const ts = [...splits[i]].sort((x, y) => x - y);
    let prevIdx = internNode(seg.a);
    let prevT = 0;
    for (let k = 1; k < ts.length; k += 1) {
      const t = ts[k];
      if (t - prevT < 1e-4) continue;
      const pt: XY = [
        seg.a[0] + (seg.b[0] - seg.a[0]) * t,
        seg.a[1] + (seg.b[1] - seg.a[1]) * t,
      ];
      const idx = internNode(pt);
      addEdge(prevIdx, idx);
      prevIdx = idx;
      prevT = t;
    }
  }

  return { nodes, adj };
}

function getPlacementAnchor(placement: Placement, map: DecodedMap): XY | null {
  if (placement.kind === "house") {
    return map.buildingById.get(placement.buildingId)?.centroid ?? null;
  }
  if (placement.kind === "street") {
    const street: DecodedStreet | undefined = map.streetById.get(placement.streetId);
    if (!street) return null;
    return pointAlongStreet(street, (placement.from + placement.to) * 0.5);
  }
  return null;
}

function attachTemporaryPoint(
  pt: XY,
  nodes: XY[],
  adj: GraphEdge[][],
): number | null {
  if (nodes.length === 0) return null;

  let bestEdge: { u: number; v: number; proj: XY; dist: number } | null = null;
  for (let u = 0; u < adj.length; u += 1) {
    for (const edge of adj[u]) {
      if (edge.to <= u) continue;
      const proj = projectPointOnSegment(pt, nodes[u], nodes[edge.to]);
      if (!bestEdge || proj.dist < bestEdge.dist) {
        bestEdge = { u, v: edge.to, proj: proj.point, dist: proj.dist };
      }
    }
  }

  if (bestEdge) {
    const idx = nodes.length;
    nodes.push(bestEdge.proj);
    adj.push([]);
    const wu = Math.hypot(bestEdge.proj[0] - nodes[bestEdge.u][0], bestEdge.proj[1] - nodes[bestEdge.u][1]);
    const wv = Math.hypot(bestEdge.proj[0] - nodes[bestEdge.v][0], bestEdge.proj[1] - nodes[bestEdge.v][1]);
    adj[idx].push({ to: bestEdge.u, weight: wu }, { to: bestEdge.v, weight: wv });
    adj[bestEdge.u].push({ to: idx, weight: wu });
    adj[bestEdge.v].push({ to: idx, weight: wv });
    return idx;
  }

  let nearestIdx = 0;
  let nearestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < nodes.length; i += 1) {
    const d = Math.hypot(nodes[i][0] - pt[0], nodes[i][1] - pt[1]);
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }
  return nearestIdx;
}

function dijkstra(nodes: readonly XY[], adj: readonly GraphEdge[][], start: number, goal: number): XY[] | null {
  const n = nodes.length;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prev = new Int32Array(n).fill(-1);
  const visited = new Uint8Array(n);
  dist[start] = 0;

  for (let iter = 0; iter < n; iter += 1) {
    let u = -1;
    let bestD = Number.POSITIVE_INFINITY;
    for (let i = 0; i < n; i += 1) {
      if (!visited[i] && dist[i] < bestD) {
        bestD = dist[i];
        u = i;
      }
    }
    if (u === -1 || u === goal) break;
    visited[u] = 1;

    for (const edge of adj[u]) {
      const alt = dist[u] + edge.weight;
      if (alt < dist[edge.to]) {
        dist[edge.to] = alt;
        prev[edge.to] = u;
      }
    }
  }

  if (!Number.isFinite(dist[goal])) return null;
  const path: XY[] = [];
  let cur = goal;
  while (cur !== -1) {
    path.push(nodes[cur]);
    cur = prev[cur];
  }
  path.reverse();
  return path;
}

function dedupePolyline(pts: readonly XY[]): XY[] {
  const out: XY[] = [];
  for (const pt of pts) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 0.3) {
      out.push(pt);
    }
  }
  return out;
}

/**
 * Computes a walking route along the street network between two placements,
 * falling back to a straight line if the street graph is disconnected.
 */
export function computeMatchRoute(
  from: Placement,
  to: Placement,
  map: DecodedMap,
  prebuiltGraph?: StreetGraph,
): MatchRoute | null {
  const fromAnchor = getPlacementAnchor(from, map);
  const toAnchor = getPlacementAnchor(to, map);
  if (!fromAnchor || !toAnchor) return null;

  const graph = prebuiltGraph ?? buildStreetGraph(map);
  let points: XY[] | null = null;
  let usedStreetGraph = false;

  if (graph.nodes.length > 0) {
    const tempNodes = graph.nodes.map((p): XY => [p[0], p[1]]);
    const tempAdj = graph.adj.map((edges) => edges.map((e) => ({ ...e })));
    const startIdx = attachTemporaryPoint(fromAnchor, tempNodes, tempAdj);
    const goalIdx = attachTemporaryPoint(toAnchor, tempNodes, tempAdj);

    if (startIdx !== null && goalIdx !== null) {
      const streetPath = dijkstra(tempNodes, tempAdj, startIdx, goalIdx);
      if (streetPath && streetPath.length >= 1) {
        points = dedupePolyline([fromAnchor, ...streetPath, toAnchor]);
        usedStreetGraph = true;
      }
    }
  }

  if (!points || points.length < 2) {
    points = [fromAnchor, toAnchor];
    usedStreetGraph = false;
  }

  const rawDistanceM = polylineLength(points);
  const distanceM = Math.max(10, Math.round(rawDistanceM / 10) * 10);
  const labelPos = pointAlongPolyline(points, rawDistanceM * 0.5);

  return {
    points,
    rawDistanceM,
    distanceM,
    label: `${distanceM} m walk`,
    labelPos,
    usedStreetGraph,
  };
}
