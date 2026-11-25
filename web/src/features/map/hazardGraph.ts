import {
  pointAlongPolyline,
  pointAlongStreet,
  polylineLength,
  type DecodedMap,
  type DecodedStreet,
  type XY,
} from "../../lib/mapdata.ts";
import type { Placement } from "../../lib/placement.ts";
import type { CardDoc, CardHazardBlockage } from "../../lib/types.ts";

export const SNAP_INTERSECTION_M = 3.0;
const BUILDING_SNAP_MAX_M = 60.0;
const HOUSE_HAZARD_RADIUS_M = 40.0;
const LIVE_WIRE_CROSS_STREET_RADIUS_M = 25.0;
const STRANDED_PASSABLE_FALLBACK_M = 30.0;

export interface PlacedHazardCard {
  card: CardDoc;
  placement: Placement;
}

export interface StreetEdge {
  edgeId: number;
  u: number;
  v: number;
  lengthM: number;
  streetId: string;
  streetName: string;
  arcFromM: number;
  arcToM: number;
  midpoint: XY;
  polyline: [XY, XY];
  passableFoot: boolean;
  passableVehicle: boolean;
  hazardCardIds: string[];
}

export interface AttributedAdjEntry {
  to: number;
  edgeId: number;
  weight: number;
}

export interface AttributedStreetGraph {
  nodes: XY[];
  edges: StreetEdge[];
  adj: AttributedAdjEntry[][];
}

export interface IsolatedIsland {
  componentId: number;
  streetNames: string[];
  buildingCount: number;
  cardIds: string[];
  criticalCardIds: string[];
  nearestSeveredEdgeMidpoint: XY | null;
}

export interface CriticalBridge {
  edgeId: number;
  streetId: string;
  streetName: string;
  midpoint: XY;
  cutBuildingCount: number;
  cutCriticalCount: number;
}

export interface TopologyAnalysis {
  hubNodeIdx: number;
  componentByNode: number[];
  isolatedIslands: IsolatedIsland[];
  criticalBridges: CriticalBridge[];
  allBridges: CriticalBridge[];
}

export type HazardRouteMode = "foot" | "vehicle";

export interface HazardAwareRoute {
  points: XY[];
  rawDistanceM: number;
  distanceM: number;
  label: string;
  labelPos: XY;
  reachable: boolean;
  isIsolatedIsland: boolean;
  detourDeltaM: number;
  baselineDistanceM: number | null;
  avoidedHazardCardIds: string[];
  straightLineFallbackPoints: XY[];
}

export interface SingleSourceDijkstraResult {
  dist: Float64Array;
  prevNode: Int32Array;
  prevEdge: Int32Array;
}

function projectPointOnSegment(
  p: XY,
  a: XY,
  b: XY,
): { t: number; point: XY; dist: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-9) {
    return { t: 0, point: [a[0], a[1]], dist: Math.hypot(p[0] - a[0], p[1] - a[1]) };
  }
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / lenSq),
  );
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

export function getPlacementAnchor(
  placement: Placement,
  map: DecodedMap,
): XY | null {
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

/**
 * Builds an attributed undirected street graph matching `buildStreetGraph`
 * vertex snapping (`SNAP_INTERSECTION_M = 3.0`) and edge splitting exactly.
 */
export function buildAttributedStreetGraph(map: DecodedMap): AttributedStreetGraph {
  interface RawSegment {
    a: XY;
    b: XY;
    streetId: string;
    streetName: string;
    arcStartM: number;
    segLenM: number;
  }

  const rawSegments: RawSegment[] = [];
  for (const street of map.streets) {
    for (let pIdx = 0; pIdx < street.polylines.length; pIdx += 1) {
      const line = street.polylines[pIdx];
      const baseOffset = street.polylineOffsets[pIdx] ?? 0;
      let runningM = 0;
      for (let i = 1; i < line.length; i += 1) {
        const a = line[i - 1];
        const b = line[i];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (segLen >= 0.25) {
          rawSegments.push({
            a,
            b,
            streetId: street.id,
            streetName: street.name,
            arcStartM: baseOffset + runningM,
            segLenM: segLen,
          });
        }
        runningM += segLen;
      }
    }
  }

  if (rawSegments.length === 0) {
    return { nodes: [], edges: [], adj: [] };
  }

  const endpoints: XY[] = [];
  for (const seg of rawSegments) {
    endpoints.push(seg.a, seg.b);
  }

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

  const nodes: XY[] = [];
  const edges: StreetEdge[] = [];
  const adj: AttributedAdjEntry[][] = [];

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

  function addEdge(
    u: number,
    v: number,
    seg: RawSegment,
    prevT: number,
    curT: number,
  ): void {
    if (u === v) return;
    const w = Math.hypot(nodes[u][0] - nodes[v][0], nodes[u][1] - nodes[v][1]);
    if (w <= 0.1) return;
    if (adj[u].some((e) => e.to === v)) return;

    const edgeId = edges.length;
    const arcFromM = seg.arcStartM + seg.segLenM * prevT;
    const arcToM = seg.arcStartM + seg.segLenM * curT;
    const edge: StreetEdge = {
      edgeId,
      u,
      v,
      lengthM: w,
      streetId: seg.streetId,
      streetName: seg.streetName,
      arcFromM: Math.min(arcFromM, arcToM),
      arcToM: Math.max(arcFromM, arcToM),
      midpoint: [(nodes[u][0] + nodes[v][0]) * 0.5, (nodes[u][1] + nodes[v][1]) * 0.5],
      polyline: [
        [nodes[u][0], nodes[u][1]],
        [nodes[v][0], nodes[v][1]],
      ],
      passableFoot: true,
      passableVehicle: true,
      hazardCardIds: [],
    };
    edges.push(edge);
    adj[u].push({ to: v, edgeId, weight: w });
    adj[v].push({ to: u, edgeId, weight: w });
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
      addEdge(prevIdx, idx, seg, prevT, t);
      prevIdx = idx;
      prevT = t;
    }
  }

  return { nodes, edges, adj };
}

function cloneGraphWithResetPassability(
  baseGraph: AttributedStreetGraph,
): AttributedStreetGraph {
  return {
    nodes: baseGraph.nodes.map((p): XY => [p[0], p[1]]),
    edges: baseGraph.edges.map((e) => ({
      ...e,
      midpoint: [e.midpoint[0], e.midpoint[1]],
      polyline: [
        [e.polyline[0][0], e.polyline[0][1]],
        [e.polyline[1][0], e.polyline[1][1]],
      ],
      passableFoot: true,
      passableVehicle: true,
      hazardCardIds: [],
    })),
    adj: baseGraph.adj.map((list) => list.map((entry) => ({ ...entry }))),
  };
}

function markEdgeWithHazard(
  edge: StreetEdge,
  blockage: CardHazardBlockage,
  cardId: string,
): void {
  edge.passableVehicle = false;
  if (blockage === "impassable_all" || blockage === "live_wire_avoid") {
    edge.passableFoot = false;
  }
  if (!edge.hazardCardIds.includes(cardId)) {
    edge.hazardCardIds.push(cardId);
  }
}

function distToEdge(pt: XY, edge: StreetEdge): number {
  const segDist = projectPointOnSegment(pt, edge.polyline[0], edge.polyline[1]).dist;
  const midDist = Math.hypot(pt[0] - edge.midpoint[0], pt[1] - edge.midpoint[1]);
  return Math.min(segDist, midDist);
}

/**
 * Applies active (unresolved) hazard cards to a cloned `AttributedStreetGraph`.
 * Marking a hazard card `"resolved"` automatically heals its edges when recomputed.
 */
export function applyHazardsToGraph(
  baseGraph: AttributedStreetGraph,
  map: DecodedMap,
  placedCards: readonly PlacedHazardCard[],
): { graph: AttributedStreetGraph; warnings: string[] } {
  const graph = cloneGraphWithResetPassability(baseGraph);
  const warnings: string[] = [];

  if (graph.edges.length === 0) {
    return { graph, warnings };
  }

  const cardById = new Map<string, CardDoc>();
  for (const item of placedCards) {
    cardById.set(item.card.id, item.card);
  }

  for (const { card, placement } of placedCards) {
    if (!card.hazard) continue;
    if (card.status === "resolved") continue;
    if (card.duplicateOf) {
      const primary = cardById.get(card.duplicateOf);
      if (primary && primary.status === "resolved") continue;
    }

    const blockage = card.hazard.blockage;

    if (placement.kind === "unplaced") {
      warnings.push("Unplaced hazard — cannot locate on street map");
      continue;
    }

    if (placement.kind === "house") {
      const building = map.buildingById.get(placement.buildingId);
      if (!building) {
        warnings.push("Unplaced hazard — cannot locate on street map");
        continue;
      }
      const pt = building.centroid;
      let markedCount = 0;

      for (const edge of graph.edges) {
        const d = distToEdge(pt, edge);
        const sameStreet = building.streetId !== null && edge.streetId === building.streetId;
        if (blockage === "live_wire_avoid" && d <= LIVE_WIRE_CROSS_STREET_RADIUS_M) {
          markEdgeWithHazard(edge, blockage, card.id);
          markedCount += 1;
        } else if (sameStreet && d <= HOUSE_HAZARD_RADIUS_M) {
          markEdgeWithHazard(edge, blockage, card.id);
          markedCount += 1;
        } else if (building.streetId === null && d <= HOUSE_HAZARD_RADIUS_M) {
          markEdgeWithHazard(edge, blockage, card.id);
          markedCount += 1;
        }
      }

      // Fallback if the building sits > 40 m back from its street edge.
      if (markedCount === 0) {
        let bestEdge: StreetEdge | null = null;
        let bestDist = Number.POSITIVE_INFINITY;
        for (const edge of graph.edges) {
          if (building.streetId && edge.streetId !== building.streetId) continue;
          const d = distToEdge(pt, edge);
          if (d < bestDist) {
            bestDist = d;
            bestEdge = edge;
          }
        }
        if (!bestEdge) {
          for (const edge of graph.edges) {
            const d = distToEdge(pt, edge);
            if (d < bestDist) {
              bestDist = d;
              bestEdge = edge;
            }
          }
        }
        if (bestEdge && bestDist <= 120) {
          markEdgeWithHazard(bestEdge, blockage, card.id);
        }
      }
      continue;
    }

    // placement.kind === "street"
    const streetEdges = graph.edges
      .filter((e) => e.streetId === placement.streetId)
      .sort((a, b) => (a.arcFromM + a.arcToM) * 0.5 - (b.arcFromM + b.arcToM) * 0.5);

    if (streetEdges.length === 0) {
      continue;
    }

    const street = map.streetById.get(placement.streetId);
    const spanLen = Math.max(0, placement.to - placement.from);
    const overlapping = streetEdges.filter(
      (e) => e.arcToM >= placement.from - 1 && e.arcFromM <= placement.to + 1,
    );
    const spansWholeStreet =
      streetEdges.length > 2 &&
      ((street !== undefined &&
        street.totalLengthM > 0 &&
        spanLen >= street.totalLengthM * 0.85) ||
        overlapping.length >= Math.max(3, Math.ceil(streetEdges.length * 0.9)));

    let targetEdges: StreetEdge[] = [];
    if (spansWholeStreet) {
      const midArc = (placement.from + placement.to) * 0.5;
      const byDist = [...streetEdges].sort(
        (a, b) =>
          Math.abs((a.arcFromM + a.arcToM) * 0.5 - midArc) -
          Math.abs((b.arcFromM + b.arcToM) * 0.5 - midArc),
      );
      targetEdges = byDist.slice(0, streetEdges.length >= 4 ? 2 : 1);
    } else if (overlapping.length > 0) {
      targetEdges = overlapping;
    } else {
      const midArc = (placement.from + placement.to) * 0.5;
      let nearest = streetEdges[0];
      let bestDelta = Math.abs((nearest.arcFromM + nearest.arcToM) * 0.5 - midArc);
      for (let i = 1; i < streetEdges.length; i += 1) {
        const delta = Math.abs((streetEdges[i].arcFromM + streetEdges[i].arcToM) * 0.5 - midArc);
        if (delta < bestDelta) {
          bestDelta = delta;
          nearest = streetEdges[i];
        }
      }
      targetEdges = [nearest];
    }

    for (const edge of targetEdges) {
      markEdgeWithHazard(edge, blockage, card.id);
      if (blockage === "live_wire_avoid") {
        for (const other of graph.edges) {
          if (other.edgeId === edge.edgeId) continue;
          if (distToEdge(edge.midpoint, other) <= LIVE_WIRE_CROSS_STREET_RADIUS_M) {
            markEdgeWithHazard(other, blockage, card.id);
          }
        }
      }
    }
  }

  return { graph, warnings };
}

export function findNearestGraphNode(
  pt: XY,
  nodes: readonly XY[],
  maxDistM = Number.POSITIVE_INFINITY,
  restrictedNodes?: ReadonlySet<number>,
): number | null {
  let bestIdx: number | null = null;
  let bestDistSq = maxDistM * maxDistM;
  for (let i = 0; i < nodes.length; i += 1) {
    if (restrictedNodes && !restrictedNodes.has(i)) continue;
    const dx = nodes[i][0] - pt[0];
    const dy = nodes[i][1] - pt[1];
    const dSq = dx * dx + dy * dy;
    if (dSq <= bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function snapPlacementToGraphNode(
  placement: Placement,
  map: DecodedMap,
  graph: AttributedStreetGraph,
): number | null {
  const anchor = getPlacementAnchor(placement, map);
  if (!anchor || graph.nodes.length === 0) return null;

  if (placement.kind === "street") {
    const streetNodeSet = new Set<number>();
    for (const edge of graph.edges) {
      if (edge.streetId === placement.streetId) {
        streetNodeSet.add(edge.u);
        streetNodeSet.add(edge.v);
      }
    }
    const onStreet = findNearestGraphNode(anchor, graph.nodes, 150, streetNodeSet);
    if (onStreet !== null) return onStreet;
  }

  if (placement.kind === "house") {
    const building = map.buildingById.get(placement.buildingId);
    if (building?.streetId) {
      const streetNodeSet = new Set<number>();
      for (const edge of graph.edges) {
        if (edge.streetId === building.streetId) {
          streetNodeSet.add(edge.u);
          streetNodeSet.add(edge.v);
        }
      }
      const onStreet = findNearestGraphNode(anchor, graph.nodes, 120, streetNodeSet);
      if (onStreet !== null) return onStreet;
    }
  }

  return findNearestGraphNode(anchor, graph.nodes, 150);
}

/**
 * Snaps a placement to a passable endpoint node for routing, supply chain, and
 * orienteering. Returns `null` when the placement's own street edge is blocked
 * and no passable street lies within `STRANDED_PASSABLE_FALLBACK_M` (30 m).
 */
export function snapPassablePlacementNode(
  placement: Placement,
  map: DecodedMap,
  graph: AttributedStreetGraph,
  mode: HazardRouteMode = "foot",
): number | null {
  const anchor = getPlacementAnchor(placement, map);
  if (!anchor || graph.nodes.length === 0 || graph.edges.length === 0) return null;

  let preferredStreetId: string | null = null;
  if (placement.kind === "street") {
    preferredStreetId = placement.streetId;
  } else if (placement.kind === "house") {
    preferredStreetId = map.buildingById.get(placement.buildingId)?.streetId ?? null;
  }

  let bestUnblocked: { edge: StreetEdge; dist: number } | null = null;
  let bestPassable: { edge: StreetEdge; dist: number } | null = null;

  for (const edge of graph.edges) {
    const d = projectPointOnSegment(anchor, edge.polyline[0], edge.polyline[1]).dist;
    const sameStreetBonus = preferredStreetId && edge.streetId === preferredStreetId ? -0.5 : 0;
    const score = d + sameStreetBonus;

    if (!bestUnblocked || score < bestUnblocked.dist + (preferredStreetId && bestUnblocked.edge.streetId === preferredStreetId ? -0.5 : 0)) {
      bestUnblocked = { edge, dist: d };
    }
    if (isEdgePassable(edge, mode)) {
      if (!bestPassable || score < bestPassable.dist + (preferredStreetId && bestPassable.edge.streetId === preferredStreetId ? -0.5 : 0)) {
        bestPassable = { edge, dist: d };
      }
    }
  }

  if (!bestPassable) return null;
  if (
    bestUnblocked &&
    !isEdgePassable(bestUnblocked.edge, mode) &&
    bestPassable.dist > STRANDED_PASSABLE_FALLBACK_M
  ) {
    return null;
  }

  const chosen = bestUnblocked && isEdgePassable(bestUnblocked.edge, mode)
    ? bestUnblocked.edge
    : bestPassable.edge;

  const du = Math.hypot(anchor[0] - graph.nodes[chosen.u][0], anchor[1] - graph.nodes[chosen.u][1]);
  const dv = Math.hypot(anchor[0] - graph.nodes[chosen.v][0], anchor[1] - graph.nodes[chosen.v][1]);
  return du <= dv ? chosen.u : chosen.v;
}

/**
 * Runs Tarjan's $O(V+E)$ bridge & connected-component isolation analysis on the
 * foot-passable subgraph.
 */
export function analyzeTopology(
  graph: AttributedStreetGraph,
  map: DecodedMap,
  placedCards: readonly PlacedHazardCard[] = [],
): TopologyAnalysis {
  const n = graph.nodes.length;
  if (n === 0) {
    return {
      hubNodeIdx: -1,
      componentByNode: [],
      isolatedIslands: [],
      criticalBridges: [],
      allBridges: [],
    };
  }

  const nodeBuildings = new Int32Array(n);
  for (const building of map.buildings) {
    const snapped = findNearestGraphNode(
      building.centroid,
      graph.nodes,
      BUILDING_SNAP_MAX_M,
    );
    if (snapped !== null) {
      nodeBuildings[snapped] += 1;
    }
  }

  const nodeCardIds: string[][] = Array.from({ length: n }, () => []);
  const nodeCriticalIds: string[][] = Array.from({ length: n }, () => []);
  for (const { card, placement } of placedCards) {
    if (card.status === "resolved") continue;
    const snapped = snapPlacementToGraphNode(placement, map, graph);
    if (snapped === null) continue;
    nodeCardIds[snapped].push(card.id);
    if (card.urgency === "critical") {
      nodeCriticalIds[snapped].push(card.id);
    }
  }

  // Pass 1: BFS connected components on foot-passable subgraph to select the main hub component.
  const prelimComp = new Int32Array(n).fill(-1);
  const compSizes: Array<{
    compId: number;
    nodes: number[];
    buildings: number;
    cards: number;
  }> = [];

  for (let start = 0; start < n; start += 1) {
    if (prelimComp[start] !== -1) continue;
    const compId = compSizes.length;
    const compNodes: number[] = [];
    const queue: number[] = [start];
    prelimComp[start] = compId;
    let buildings = 0;
    let cards = 0;

    for (let head = 0; head < queue.length; head += 1) {
      const u = queue[head];
      compNodes.push(u);
      buildings += nodeBuildings[u];
      cards += nodeCardIds[u].length;
      for (const entry of graph.adj[u]) {
        if (!graph.edges[entry.edgeId].passableFoot) continue;
        if (prelimComp[entry.to] === -1) {
          prelimComp[entry.to] = compId;
          queue.push(entry.to);
        }
      }
    }

    compSizes.push({ compId, nodes: compNodes, buildings, cards });
  }

  // Prefer the component containing the passable node closest to the map origin [0, 0]
  // when a substantial connected component sits near [0, 0]; otherwise pick the largest component.
  let nearestOriginNode = 0;
  let nearestOriginDistSq = Number.POSITIVE_INFINITY;
  for (let u = 0; u < n; u += 1) {
    const hasPassable = graph.adj[u].some((e) => graph.edges[e.edgeId].passableFoot);
    if (!hasPassable && n > 1) continue;
    const dSq = graph.nodes[u][0] * graph.nodes[u][0] + graph.nodes[u][1] * graph.nodes[u][1];
    if (dSq < nearestOriginDistSq) {
      nearestOriginDistSq = dSq;
      nearestOriginNode = u;
    }
  }
  const originComp = compSizes[prelimComp[nearestOriginNode]];
  const originCompUsable =
    nearestOriginDistSq <= 300 * 300 &&
    (originComp.nodes.length >= 2 || originComp.buildings >= 1 || originComp.cards >= 1);

  let bestComp = compSizes[0];
  if (originCompUsable) {
    bestComp = originComp;
  } else {
    for (const c of compSizes) {
      const scoreC = c.buildings * 10 + c.cards * 5 + c.nodes.length;
      const scoreBest = bestComp.buildings * 10 + bestComp.cards * 5 + bestComp.nodes.length;
      if (scoreC > scoreBest) {
        bestComp = c;
      }
    }
  }

  let hubNodeIdx = bestComp.nodes[0];
  let bestOriginDistSq = Number.POSITIVE_INFINITY;
  for (const u of bestComp.nodes) {
    const dSq = graph.nodes[u][0] * graph.nodes[u][0] + graph.nodes[u][1] * graph.nodes[u][1];
    if (dSq < bestOriginDistSq) {
      bestOriginDistSq = dSq;
      hubNodeIdx = u;
    }
  }

  // Pass 2: Iterative Tarjan DFS rooted at `hubNodeIdx` first, then remaining components.
  const componentByNode = new Int32Array(n).fill(-1);
  const disc = new Int32Array(n).fill(-1);
  const low = new Int32Array(n).fill(0);
  const subBuildings = new Int32Array(n);
  const subCritical = new Int32Array(n);

  interface DfsFrame {
    u: number;
    parentEdgeId: number;
    adjIdx: number;
    compId: number;
  }

  const rawBridges: Array<{
    edgeId: number;
    childNode: number;
    compId: number;
    isHubComp: boolean;
  }> = [];

  const roots = [hubNodeIdx];
  for (let i = 0; i < n; i += 1) {
    if (i !== hubNodeIdx) roots.push(i);
  }

  let timer = 0;
  let nextCompId = 0;
  const compMeta: Array<{
    compId: number;
    nodes: number[];
    buildingCount: number;
    cardIds: string[];
    criticalCardIds: string[];
  }> = [];

  for (const root of roots) {
    if (disc[root] !== -1) continue;
    const compId = nextCompId;
    nextCompId += 1;
    const meta = {
      compId,
      nodes: [] as number[],
      buildingCount: 0,
      cardIds: [] as string[],
      criticalCardIds: [] as string[],
    };

    const stack: DfsFrame[] = [
      { u: root, parentEdgeId: -1, adjIdx: 0, compId },
    ];
    disc[root] = timer;
    low[root] = timer;
    timer += 1;
    componentByNode[root] = compId;
    subBuildings[root] = nodeBuildings[root];
    subCritical[root] = nodeCriticalIds[root].length;
    meta.nodes.push(root);
    meta.buildingCount += nodeBuildings[root];
    meta.cardIds.push(...nodeCardIds[root]);
    meta.criticalCardIds.push(...nodeCriticalIds[root]);

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const u = top.u;
      const adjList = graph.adj[u];

      if (top.adjIdx < adjList.length) {
        const entry = adjList[top.adjIdx];
        top.adjIdx += 1;
        if (!graph.edges[entry.edgeId].passableFoot) continue;
        if (entry.edgeId === top.parentEdgeId) continue;

        const v = entry.to;
        if (disc[v] === -1) {
          disc[v] = timer;
          low[v] = timer;
          timer += 1;
          componentByNode[v] = compId;
          subBuildings[v] = nodeBuildings[v];
          subCritical[v] = nodeCriticalIds[v].length;
          meta.nodes.push(v);
          meta.buildingCount += nodeBuildings[v];
          meta.cardIds.push(...nodeCardIds[v]);
          meta.criticalCardIds.push(...nodeCriticalIds[v]);
          stack.push({
            u: v,
            parentEdgeId: entry.edgeId,
            adjIdx: 0,
            compId,
          });
        } else if (disc[v] < low[u]) {
          low[u] = disc[v];
        }
      } else {
        stack.pop();
        if (stack.length > 0) {
          const parentFrame = stack[stack.length - 1];
          const p = parentFrame.u;
          if (low[u] < low[p]) {
            low[p] = low[u];
          }
          subBuildings[p] += subBuildings[u];
          subCritical[p] += subCritical[u];
          if (low[u] > disc[p]) {
            rawBridges.push({
              edgeId: top.parentEdgeId,
              childNode: u,
              compId,
              isHubComp: compId === componentByNode[hubNodeIdx],
            });
          }
        }
      }
    }

    compMeta.push(meta);
  }

  const allBridges: CriticalBridge[] = [];
  const criticalBridges: CriticalBridge[] = [];
  for (const rb of rawBridges) {
    const edge = graph.edges[rb.edgeId];
    const meta = compMeta[rb.compId];
    const childBuildings = subBuildings[rb.childNode];
    const childCritical = subCritical[rb.childNode];
    const cutBuildingCount = rb.isHubComp
      ? childBuildings
      : Math.min(childBuildings, meta.buildingCount - childBuildings);
    const cutCriticalCount = rb.isHubComp
      ? childCritical
      : Math.min(childCritical, meta.criticalCardIds.length - childCritical);

    const bridge: CriticalBridge = {
      edgeId: edge.edgeId,
      streetId: edge.streetId,
      streetName: edge.streetName || "Unnamed road",
      midpoint: [edge.midpoint[0], edge.midpoint[1]],
      cutBuildingCount,
      cutCriticalCount,
    };
    allBridges.push(bridge);
    if (cutCriticalCount >= 1 || cutBuildingCount >= 5) {
      criticalBridges.push(bridge);
    }
  }

  const severedEdges = graph.edges.filter((e) => !e.passableFoot);
  const hubCompId = componentByNode[hubNodeIdx];
  const isolatedIslands: IsolatedIsland[] = [];

  for (const meta of compMeta) {
    if (meta.compId === hubCompId) continue;
    if (meta.buildingCount === 0 && meta.cardIds.length === 0) continue;

    const compNodeSet = new Set(meta.nodes);
    const streetSet = new Set<string>();
    for (const edge of graph.edges) {
      if (compNodeSet.has(edge.u) || compNodeSet.has(edge.v)) {
        if (edge.streetName) {
          streetSet.add(edge.streetName);
        }
      }
    }

    let nearestSeveredEdgeMidpoint: XY | null = null;
    if (severedEdges.length > 0) {
      let bestDistSq = Number.POSITIVE_INFINITY;
      for (const se of severedEdges) {
        for (const u of meta.nodes) {
          const dx = se.midpoint[0] - graph.nodes[u][0];
          const dy = se.midpoint[1] - graph.nodes[u][1];
          const dSq = dx * dx + dy * dy;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            nearestSeveredEdgeMidpoint = [se.midpoint[0], se.midpoint[1]];
          }
        }
      }
    }

    isolatedIslands.push({
      componentId: meta.compId,
      streetNames: Array.from(streetSet).sort(),
      buildingCount: meta.buildingCount,
      cardIds: meta.cardIds,
      criticalCardIds: meta.criticalCardIds,
      nearestSeveredEdgeMidpoint,
    });
  }

  isolatedIslands.sort((a, b) => {
    if (b.criticalCardIds.length !== a.criticalCardIds.length) {
      return b.criticalCardIds.length - a.criticalCardIds.length;
    }
    return b.buildingCount - a.buildingCount;
  });

  criticalBridges.sort((a, b) => {
    if (b.cutCriticalCount !== a.cutCriticalCount) {
      return b.cutCriticalCount - a.cutCriticalCount;
    }
    return b.cutBuildingCount - a.cutBuildingCount;
  });

  return {
    hubNodeIdx,
    componentByNode: Array.from(componentByNode),
    isolatedIslands,
    criticalBridges,
    allBridges,
  };
}

class MinHeap {
  private readonly nodes: number[] = [];
  private readonly keys: number[] = [];

  get size(): number {
    return this.nodes.length;
  }

  push(node: number, key: number): void {
    this.nodes.push(node);
    this.keys.push(key);
    this.siftUp(this.nodes.length - 1);
  }

  pop(): { node: number; key: number } | null {
    if (this.nodes.length === 0) return null;
    const node = this.nodes[0];
    const key = this.keys[0];
    const lastNode = this.nodes.pop()!;
    const lastKey = this.keys.pop()!;
    if (this.nodes.length > 0) {
      this.nodes[0] = lastNode;
      this.keys[0] = lastKey;
      this.siftDown(0);
    }
    return { node, key };
  }

  private siftUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.keys[parent] <= this.keys[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  private siftDown(idx: number): void {
    let i = idx;
    const n = this.nodes.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;
      if (left < n && this.keys[left] < this.keys[smallest]) smallest = left;
      if (right < n && this.keys[right] < this.keys[smallest]) smallest = right;
      if (smallest === i) break;
      this.swap(i, smallest);
      i = smallest;
    }
  }

  private swap(a: number, b: number): void {
    const tn = this.nodes[a];
    this.nodes[a] = this.nodes[b];
    this.nodes[b] = tn;
    const tk = this.keys[a];
    this.keys[a] = this.keys[b];
    this.keys[b] = tk;
  }
}

export function isEdgePassable(
  edge: StreetEdge,
  mode: HazardRouteMode | "unblocked",
): boolean {
  if (mode === "unblocked") return true;
  return mode === "foot" ? edge.passableFoot : edge.passableVehicle;
}

export function runSingleSourceDijkstra(
  graph: AttributedStreetGraph,
  startNode: number,
  mode: HazardRouteMode | "unblocked" = "foot",
): SingleSourceDijkstraResult {
  const n = graph.nodes.length;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Int32Array(n).fill(-1);
  if (startNode < 0 || startNode >= n) {
    return { dist, prevNode, prevEdge };
  }

  dist[startNode] = 0;
  const heap = new MinHeap();
  heap.push(startNode, 0);

  while (heap.size > 0) {
    const top = heap.pop()!;
    const u = top.node;
    if (top.key > dist[u]) continue;

    for (const entry of graph.adj[u]) {
      const edge = graph.edges[entry.edgeId];
      if (!isEdgePassable(edge, mode)) continue;
      const alt = top.key + entry.weight;
      if (alt < dist[entry.to]) {
        dist[entry.to] = alt;
        prevNode[entry.to] = u;
        prevEdge[entry.to] = entry.edgeId;
        heap.push(entry.to, alt);
      }
    }
  }

  return { dist, prevNode, prevEdge };
}

interface TempAdjEntry {
  to: number;
  edgeId: number;
  weight: number;
}

function attachTemporaryAnchor(
  pt: XY,
  tempNodes: XY[],
  tempAdj: TempAdjEntry[][],
  edges: readonly StreetEdge[],
  mode: HazardRouteMode | "unblocked",
): number | null {
  if (tempNodes.length === 0) return null;

  let bestUnblocked: { edge: StreetEdge; proj: XY; dist: number } | null = null;
  let bestPassable: { edge: StreetEdge; proj: XY; dist: number } | null = null;

  for (const edge of edges) {
    const proj = projectPointOnSegment(pt, tempNodes[edge.u], tempNodes[edge.v]);
    if (!bestUnblocked || proj.dist < bestUnblocked.dist) {
      bestUnblocked = { edge, proj: proj.point, dist: proj.dist };
    }
    if (isEdgePassable(edge, mode)) {
      if (!bestPassable || proj.dist < bestPassable.dist) {
        bestPassable = { edge, proj: proj.point, dist: proj.dist };
      }
    }
  }

  if (!bestPassable) return null;

  let chosen = bestPassable;
  if (
    mode !== "unblocked" &&
    bestUnblocked &&
    !isEdgePassable(bestUnblocked.edge, mode) &&
    bestPassable.dist > STRANDED_PASSABLE_FALLBACK_M
  ) {
    // Anchor's own road is blocked with no nearby passable detour; do not jump across yards.
    return null;
  }
  if (bestUnblocked && isEdgePassable(bestUnblocked.edge, mode)) {
    chosen = bestUnblocked;
  }

  const idx = tempNodes.length;
  tempNodes.push(chosen.proj);
  tempAdj.push([]);
  const wu = Math.hypot(
    chosen.proj[0] - tempNodes[chosen.edge.u][0],
    chosen.proj[1] - tempNodes[chosen.edge.u][1],
  );
  const wv = Math.hypot(
    chosen.proj[0] - tempNodes[chosen.edge.v][0],
    chosen.proj[1] - tempNodes[chosen.edge.v][1],
  );
  tempAdj[idx].push(
    { to: chosen.edge.u, edgeId: chosen.edge.edgeId, weight: wu },
    { to: chosen.edge.v, edgeId: chosen.edge.edgeId, weight: wv },
  );
  tempAdj[chosen.edge.u].push({ to: idx, edgeId: chosen.edge.edgeId, weight: wu });
  tempAdj[chosen.edge.v].push({ to: idx, edgeId: chosen.edge.edgeId, weight: wv });
  return idx;
}

function dijkstraWithTempGraph(
  tempNodes: readonly XY[],
  tempAdj: readonly TempAdjEntry[][],
  edges: readonly StreetEdge[],
  startIdx: number,
  goalIdx: number,
  mode: HazardRouteMode | "unblocked",
): { points: XY[]; edgeIds: number[]; totalWeight: number } | null {
  const n = tempNodes.length;
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Int32Array(n).fill(-1);
  dist[startIdx] = 0;

  const heap = new MinHeap();
  heap.push(startIdx, 0);

  while (heap.size > 0) {
    const top = heap.pop()!;
    const u = top.node;
    if (u === goalIdx) break;
    if (top.key > dist[u]) continue;

    for (const entry of tempAdj[u]) {
      const edge = edges[entry.edgeId];
      if (!isEdgePassable(edge, mode)) continue;
      const alt = top.key + entry.weight;
      if (alt < dist[entry.to]) {
        dist[entry.to] = alt;
        prevNode[entry.to] = u;
        prevEdge[entry.to] = entry.edgeId;
        heap.push(entry.to, alt);
      }
    }
  }

  if (!Number.isFinite(dist[goalIdx])) return null;

  const points: XY[] = [];
  const edgeIds: number[] = [];
  let cur = goalIdx;
  while (cur !== -1) {
    points.push(tempNodes[cur]);
    if (prevEdge[cur] !== -1) {
      edgeIds.push(prevEdge[cur]);
    }
    cur = prevNode[cur];
  }
  points.reverse();
  edgeIds.reverse();
  return { points, edgeIds, totalWeight: dist[goalIdx] };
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
 * Computes a hazard-aware foot or vehicle route, comparing against the unblocked
 * shortest path to report `detourDeltaM` and `avoidedHazardCardIds`.
 */
export function computeHazardAwareRoute(
  from: Placement,
  to: Placement,
  map: DecodedMap,
  graph: AttributedStreetGraph,
  mode: HazardRouteMode = "foot",
): HazardAwareRoute | null {
  const fromAnchor = getPlacementAnchor(from, map);
  const toAnchor = getPlacementAnchor(to, map);
  if (!fromAnchor || !toAnchor) return null;

  const straightLineFallbackPoints: XY[] = [fromAnchor, toAnchor];

  if (graph.nodes.length === 0) {
    const straightM = polylineLength(straightLineFallbackPoints);
    const roundedM = Math.max(10, Math.round(straightM / 10) * 10);
    return {
      points: straightLineFallbackPoints,
      rawDistanceM: straightM,
      distanceM: roundedM,
      label: mode === "foot" ? `${roundedM} m walk` : `${roundedM} m drive`,
      labelPos: pointAlongPolyline(straightLineFallbackPoints, straightM * 0.5),
      reachable: false,
      isIsolatedIsland: true,
      detourDeltaM: 0,
      baselineDistanceM: null,
      avoidedHazardCardIds: [],
      straightLineFallbackPoints,
    };
  }

  // 1. Baseline unblocked route.
  const baseNodes = graph.nodes.map((p): XY => [p[0], p[1]]);
  const baseAdj: TempAdjEntry[][] = graph.adj.map((list) =>
    list.map((e) => ({ to: e.to, edgeId: e.edgeId, weight: e.weight })),
  );
  const baseStart = attachTemporaryAnchor(
    fromAnchor,
    baseNodes,
    baseAdj,
    graph.edges,
    "unblocked",
  );
  const baseGoal = attachTemporaryAnchor(
    toAnchor,
    baseNodes,
    baseAdj,
    graph.edges,
    "unblocked",
  );
  const baseline =
    baseStart !== null && baseGoal !== null
      ? dijkstraWithTempGraph(
          baseNodes,
          baseAdj,
          graph.edges,
          baseStart,
          baseGoal,
          "unblocked",
        )
      : null;

  const baselineDistanceM = baseline
    ? polylineLength(dedupePolyline([fromAnchor, ...baseline.points, toAnchor]))
    : null;

  const avoidedSet = new Set<string>();
  if (baseline) {
    for (const eid of baseline.edgeIds) {
      const edge = graph.edges[eid];
      if (!isEdgePassable(edge, mode)) {
        for (const hid of edge.hazardCardIds) {
          avoidedSet.add(hid);
        }
      }
    }
  }

  // 2. Hazard-filtered route.
  const filtNodes = graph.nodes.map((p): XY => [p[0], p[1]]);
  const filtAdj: TempAdjEntry[][] = graph.adj.map((list) =>
    list.map((e) => ({ to: e.to, edgeId: e.edgeId, weight: e.weight })),
  );
  const filtStart = attachTemporaryAnchor(
    fromAnchor,
    filtNodes,
    filtAdj,
    graph.edges,
    mode,
  );
  const filtGoal = attachTemporaryAnchor(
    toAnchor,
    filtNodes,
    filtAdj,
    graph.edges,
    mode,
  );

  const filtered =
    filtStart !== null && filtGoal !== null
      ? dijkstraWithTempGraph(
          filtNodes,
          filtAdj,
          graph.edges,
          filtStart,
          filtGoal,
          mode,
        )
      : null;

  if (!filtered) {
    // Also record any hazards on edges closest to the stranded anchor if baseline had none.
    if (avoidedSet.size === 0) {
      for (const edge of graph.edges) {
        if (!isEdgePassable(edge, mode) && edge.hazardCardIds.length > 0) {
          if (
            distToEdge(toAnchor, edge) <= HOUSE_HAZARD_RADIUS_M ||
            distToEdge(fromAnchor, edge) <= HOUSE_HAZARD_RADIUS_M
          ) {
            for (const hid of edge.hazardCardIds) avoidedSet.add(hid);
          }
        }
      }
    }

    const straightM = polylineLength(straightLineFallbackPoints);
    const roundedM = Math.max(10, Math.round(straightM / 10) * 10);
    return {
      points: straightLineFallbackPoints,
      rawDistanceM: straightM,
      distanceM: roundedM,
      label: "Passable detour unavailable",
      labelPos: pointAlongPolyline(straightLineFallbackPoints, straightM * 0.5),
      reachable: false,
      isIsolatedIsland: true,
      detourDeltaM: 0,
      baselineDistanceM,
      avoidedHazardCardIds: Array.from(avoidedSet),
      straightLineFallbackPoints,
    };
  }

  const points = dedupePolyline([fromAnchor, ...filtered.points, toAnchor]);
  const safePoints = points.length >= 2 ? points : straightLineFallbackPoints;
  const rawDistanceM = polylineLength(safePoints);
  const distanceM = Math.max(10, Math.round(rawDistanceM / 10) * 10);
  const detourDeltaM =
    baselineDistanceM !== null ? Math.max(0, rawDistanceM - baselineDistanceM) : 0;

  return {
    points: safePoints,
    rawDistanceM,
    distanceM,
    label: mode === "foot" ? `${distanceM} m walk` : `${distanceM} m drive`,
    labelPos: pointAlongPolyline(safePoints, rawDistanceM * 0.5),
    reachable: true,
    isIsolatedIsland: false,
    detourDeltaM,
    baselineDistanceM,
    avoidedHazardCardIds: Array.from(avoidedSet),
    straightLineFallbackPoints,
  };
}
