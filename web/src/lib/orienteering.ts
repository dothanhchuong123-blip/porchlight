import {
  getPlacementAnchor,
  snapPassablePlacementNode,
  type AttributedStreetGraph,
  type PlacedHazardCard,
} from "../features/map/hazardGraph.ts";
import type { DecodedMap, XY } from "./mapdata.ts";
import { isCompatibleMatch } from "./supplyChain.ts";
import {
  computeSurvivalDecayScore,
  evaluateSurvivalClock,
  type SurvivalClockEvaluation,
} from "./survivalClock.ts";
import type { CardDoc } from "./types.ts";

export const DEFAULT_ORIENTEERING_SEED = 0x504f5243; // "PORC"
export const DEFAULT_WALK_SPEED_MPS = 1.25; // 4.5 km/h cautious disaster pace
export const DEFAULT_DWELL_MINUTES_PER_STOP = 3.0;
export const DEFAULT_DTN_BETA = 0.35;
export const MAX_ORIENTEERING_STOPS = 40;
export const ILS_ITERATIONS = 150;
const MS_PER_HOUR = 3_600_000;
const MAX_PAIR_WALK_M = 600;

export type OrienteeringStopKind = "pickup" | "dropoff" | "need_checkin" | "dtn_sweep";

export interface CandidateStop {
  stopIdx: number;
  kind: OrienteeringStopKind;
  nodeIdx: number;
  card: CardDoc | null;
  streetId: string | null;
  streetName: string | null;
  partnerStopIdx: number | null;
  label: string;
}

export interface OrienteeringOptions {
  startNodeIdx: number;
  budgetMinutes: number;
  nowMs: number;
  walkSpeedMps?: number;
  dwellMinutesPerStop?: number;
  beta?: number;
  seed?: number;
  maxStops?: number;
  pinnedCardIds?: ReadonlySet<string>;
  streetLastHeardMs?: ReadonlyMap<string, number>;
  defaultStaleHours?: number;
}

export interface OrienteeringTourStop {
  order: number;
  kind: OrienteeringStopKind;
  nodeIdx: number;
  cardId: string | null;
  pairedWithCardId: string | null;
  streetId: string | null;
  streetName: string | null;
  label: string;
  arriveMinutes: number;
  survivalClock: SurvivalClockEvaluation | null;
}

export interface SweptStreetSummary {
  streetId: string;
  streetName: string;
  buildingCount: number;
  staleHours: number;
  dtnGain: number;
}

export interface OrienteeringResult {
  stops: OrienteeringTourStop[];
  polylinePoints: XY[];
  stitchedEdgeIds: number[];
  servedNeedIds: string[];
  pickupOfferIds: string[];
  sweptStreets: SweptStreetSummary[];
  avoidedHazardCardIds: string[];
  unreachableCardIds: string[];
  unreachableCriticalCardIds: string[];
  totalDistanceM: number;
  walkMinutes: number;
  totalMinutes: number;
  budgetMinutes: number;
  objectiveScore: number;
  supplyUtility: number;
  dtnUtility: number;
  solverRuntimeMs: number;
}

/** Deterministic Mulberry32 PRNG matching Swift implementation bit-for-bit. */
export function createMulberry32(seed = DEFAULT_ORIENTEERING_SEED): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeStreetDtnGain(
  buildingCount: number,
  staleHours: number,
): number {
  const clampedStale = Math.min(12, Math.max(0, staleHours));
  return Math.log2(1 + Math.max(0, buildingCount)) * clampedStale;
}

interface StreetInfo {
  idx: number;
  streetId: string;
  streetName: string;
  buildingCount: number;
  staleHours: number;
  dtnGain: number;
  repNodeIdx: number | null;
}

class FastHeap {
  private readonly nodes: number[] = [];
  private readonly keys: number[] = [];
  lastKey = 0;

  get size(): number {
    return this.nodes.length;
  }

  clear(): void {
    this.nodes.length = 0;
    this.keys.length = 0;
  }

  push(node: number, key: number): void {
    this.nodes.push(node);
    this.keys.push(key);
    let i = this.nodes.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= this.keys[i]) break;
      const tn = this.nodes[p];
      this.nodes[p] = this.nodes[i];
      this.nodes[i] = tn;
      const tk = this.keys[p];
      this.keys[p] = this.keys[i];
      this.keys[i] = tk;
      i = p;
    }
  }

  popNode(): number {
    const nLen = this.nodes.length;
    if (nLen === 0) return -1;
    const node = this.nodes[0];
    this.lastKey = this.keys[0];
    const lastN = this.nodes.pop()!;
    const lastK = this.keys.pop()!;
    const n = nLen - 1;
    if (n > 0) {
      this.nodes[0] = lastN;
      this.keys[0] = lastK;
      let i = 0;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let s = i;
        if (l < n && this.keys[l] < this.keys[s]) s = l;
        if (r < n && this.keys[r] < this.keys[s]) s = r;
        if (s === i) break;
        const tn = this.nodes[i];
        this.nodes[i] = this.nodes[s];
        this.nodes[s] = tn;
        const tk = this.keys[i];
        this.keys[i] = this.keys[s];
        this.keys[s] = tk;
        i = s;
      }
    }
    return node;
  }
}

interface DijkstraWorkspace {
  dist: Float64Array;
  masks: Uint32Array;
  heap: FastHeap;
}

function dijkstraWithMasksFast(
  graph: AttributedStreetGraph,
  startNode: number,
  edgeStreetIdx: Int32Array,
  edgePassableFoot: Uint8Array,
  numWords: number,
  ws: DijkstraWorkspace,
  keepDistCopy: boolean,
  maxDist: number,
  targetFlags: Uint8Array | null,
  targetTotal: number,
): {
  dist: Float64Array;
  prevNode: Int32Array;
  prevEdge: Int32Array;
  masks: Uint32Array;
} {
  const n = graph.nodes.length;
  const dist = keepDistCopy ? new Float64Array(n) : ws.dist;
  dist.fill(Number.POSITIVE_INFINITY);
  const prevNode = new Int32Array(n).fill(-1);
  const prevEdge = new Int32Array(n).fill(-1);
  const masks = ws.masks;
  masks.fill(0);

  if (startNode < 0 || startNode >= n) {
    return { dist, prevNode, prevEdge, masks };
  }

  dist[startNode] = 0;
  const heap = ws.heap;
  heap.clear();
  heap.push(startNode, 0);
  let remainingTargets = targetTotal;
  const settledFlags = targetFlags ? new Uint8Array(n) : null;

  while (heap.size > 0) {
    const u = heap.popNode();
    if (u < 0) break;
    const key = heap.lastKey;
    if (key > maxDist) break;
    if (key > dist[u]) continue;

    if (targetFlags && settledFlags && targetFlags[u] && !settledFlags[u]) {
      settledFlags[u] = 1;
      remainingTargets -= 1;
      if (remainingTargets <= 0) break;
    }

    const adjU = graph.adj[u];
    const uBase = u * numWords;
    for (let ai = 0; ai < adjU.length; ai += 1) {
      const entry = adjU[ai];
      const eid = entry.edgeId;
      if (!edgePassableFoot[eid]) continue;
      const alt = key + entry.weight;
      if (alt <= maxDist && alt < dist[entry.to]) {
        dist[entry.to] = alt;
        prevNode[entry.to] = u;
        prevEdge[entry.to] = eid;

        const vBase = entry.to * numWords;
        for (let w = 0; w < numWords; w += 1) {
          masks[vBase + w] = masks[uBase + w];
        }
        const sIdx = edgeStreetIdx[eid];
        if (sIdx >= 0) {
          masks[vBase + (sIdx >>> 5)] |= 1 << (sIdx & 31);
        }

        heap.push(entry.to, alt);
      }
    }
  }

  return { dist, prevNode, prevEdge, masks };
}

interface TourEval {
  objective: number;
  supplyUtility: number;
  dtnUtility: number;
  walkMinutes: number;
  totalMinutes: number;
  totalDistanceM: number;
  arriveMinutes: number[];
  sweptMask: Uint32Array;
}

/**
 * Solves the Joint Physical-Supply + DTN Data-Mule Orienteering problem on a
 * hazard-mutated foot-passable `AttributedStreetGraph` in < 8 ms.
 */
export function solveVolunteerOrienteering(
  placedCards: readonly PlacedHazardCard[],
  map: DecodedMap,
  graph: AttributedStreetGraph,
  options: OrienteeringOptions,
): OrienteeringResult {
  const t0 = typeof performance !== "undefined" ? performance.now() : Date.now();
  const budgetMinutes = Math.max(1, options.budgetMinutes);
  const walkSpeedMps = options.walkSpeedMps ?? DEFAULT_WALK_SPEED_MPS;
  const dwellMinutesPerStop =
    options.dwellMinutesPerStop ?? DEFAULT_DWELL_MINUTES_PER_STOP;
  const beta = Math.max(0, Math.min(1, options.beta ?? DEFAULT_DTN_BETA));
  const maxStops = Math.max(1, Math.min(MAX_ORIENTEERING_STOPS, options.maxStops ?? MAX_ORIENTEERING_STOPS));
  const rng = createMulberry32(options.seed ?? DEFAULT_ORIENTEERING_SEED);
  const nowMs = options.nowMs;
  const defaultStaleHours = options.defaultStaleHours ?? 0;

  if (
    graph.nodes.length === 0 ||
    options.startNodeIdx < 0 ||
    options.startNodeIdx >= graph.nodes.length
  ) {
    const tEnd = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      stops: [],
      polylinePoints: [],
      stitchedEdgeIds: [],
      servedNeedIds: [],
      pickupOfferIds: [],
      sweptStreets: [],
      avoidedHazardCardIds: [],
      unreachableCardIds: [],
      unreachableCriticalCardIds: [],
      totalDistanceM: 0,
      walkMinutes: 0,
      totalMinutes: 0,
      budgetMinutes,
      objectiveScore: 0,
      supplyUtility: 0,
      dtnUtility: 0,
      solverRuntimeMs: Math.max(0.01, tEnd - t0),
    };
  }

  // 1. Build street index, building counts, and DTN gains.
  const streetIndexById = new Map<string, number>();
  const streetBuildings = new Map<string, number>();
  for (const s of map.streets) {
    streetIndexById.set(s.id, streetIndexById.size);
    streetBuildings.set(s.id, 0);
  }
  for (const b of map.buildings) {
    if (b.streetId && streetBuildings.has(b.streetId)) {
      streetBuildings.set(b.streetId, (streetBuildings.get(b.streetId) ?? 0) + 1);
    }
  }

  const numStreets = Math.max(1, map.streets.length);
  const numWords = Math.ceil(numStreets / 32);
  const E = graph.edges.length;
  const edgeStreetIdx = new Int32Array(E);
  const edgePassableFoot = new Uint8Array(E);
  for (let eid = 0; eid < E; eid += 1) {
    const edge = graph.edges[eid];
    edgeStreetIdx[eid] = streetIndexById.get(edge.streetId) ?? -1;
    edgePassableFoot[eid] = edge.passableFoot ? 1 : 0;
  }

  const ws: DijkstraWorkspace = {
    dist: new Float64Array(graph.nodes.length),
    masks: new Uint32Array(graph.nodes.length * numWords),
    heap: new FastHeap(),
  };

  // Reachability from startNodeIdx on foot-passable graph.
  const startDijk = dijkstraWithMasksFast(
    graph,
    options.startNodeIdx,
    edgeStreetIdx,
    edgePassableFoot,
    numWords,
    ws,
    true,
    Number.POSITIVE_INFINITY,
    null,
    0,
  );

  const streetNodes = new Map<string, number[]>();
  for (const edge of graph.edges) {
    if (!edge.passableFoot) continue;
    const arr = streetNodes.get(edge.streetId) ?? [];
    if (Number.isFinite(startDijk.dist[edge.u])) arr.push(edge.u);
    if (Number.isFinite(startDijk.dist[edge.v])) arr.push(edge.v);
    streetNodes.set(edge.streetId, arr);
  }

  const streetsInfo: StreetInfo[] = map.streets.map((s, idx) => {
    const bCount = streetBuildings.get(s.id) ?? 0;
    const lastHeard = options.streetLastHeardMs?.get(s.id);
    const staleHours =
      lastHeard !== undefined
        ? Math.min(12, Math.max(0, (nowMs - lastHeard) / MS_PER_HOUR))
        : defaultStaleHours;
    const dtnGain = computeStreetDtnGain(bCount, staleHours);
    const candidates = streetNodes.get(s.id) ?? [];
    let repNodeIdx: number | null = null;
    if (candidates.length > 0) {
      repNodeIdx = candidates[Math.floor(candidates.length / 2)];
    }
    return {
      idx,
      streetId: s.id,
      streetName: s.name || "Unnamed road",
      buildingCount: bCount,
      staleHours,
      dtnGain,
      repNodeIdx,
    };
  });

  // 2. Partition open placed cards into reachable vs unreachable.
  const openNeeds: Array<{ card: CardDoc; nodeIdx: number; anchor: XY; score: number }> = [];
  const openOffers: Array<{
    card: CardDoc;
    nodeIdx: number;
    anchor: XY;
    remainingCap: number;
  }> = [];
  const unreachableCardIds: string[] = [];
  const unreachableCriticalCardIds: string[] = [];

  const pinnedIds = options.pinnedCardIds;
  for (const { card, placement } of placedCards) {
    const isPinned = pinnedIds?.has(card.id) ?? false;
    if (card.status !== "open" && !(card.status === "matched" && isPinned)) continue;
    if (card.duplicateOf && card.duplicateOf.trim().length > 0) continue;
    if (!isPinned && card.kind === "info" && !card.needsSecondCheck && !card.deadline) continue;

    const anchor = getPlacementAnchor(placement, map);
    const nodeIdx = snapPassablePlacementNode(placement, map, graph, "foot");
    if (!anchor || nodeIdx === null || !Number.isFinite(startDijk.dist[nodeIdx])) {
      if (card.kind === "need") {
        unreachableCardIds.push(card.id);
        if (card.urgency === "critical") {
          unreachableCriticalCardIds.push(card.id);
        }
      }
      continue;
    }

    if (card.kind === "need" || (isPinned && card.kind === "info")) {
      const baseScore = computeSurvivalDecayScore(
        card.urgency,
        card.deadline?.deadlineAtMs ?? null,
        nowMs,
        card.needsSecondCheck,
      );
      openNeeds.push({ card, nodeIdx, anchor, score: isPinned ? baseScore * 2.5 : baseScore });
    } else if (card.kind === "offer") {
      openOffers.push({
        card,
        nodeIdx,
        anchor,
        remainingCap: Math.max(1, card.supplyCapability?.capacityCount ?? 1),
      });
    }
  }

  openNeeds.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.card.id.localeCompare(b.card.id);
  });

  // Reserve slots for top DTN sweep candidates when beta > 0.
  const dtnCandidates =
    beta > 0
      ? streetsInfo
          .filter((si) => si.dtnGain > 0 && si.repNodeIdx !== null)
          .sort((a, b) => {
            if (b.dtnGain !== a.dtnGain) return b.dtnGain - a.dtnGain;
            return a.streetId.localeCompare(b.streetId);
          })
      : [];

  const reservedDtnSlots = Math.min(12, dtnCandidates.length);
  const physicalCap = Math.max(2, maxStops - reservedDtnSlots);

  const stops: CandidateStop[] = [];

  function findStreetMeta(nodeIdx: number): { id: string | null; name: string | null } {
    for (const entry of graph.adj[nodeIdx]) {
      const e = graph.edges[entry.edgeId];
      if (e.streetName) return { id: e.streetId, name: e.streetName };
    }
    return { id: null, name: null };
  }

  const speedMPerMin = walkSpeedMps * 60;

  // Pair urgent reachable needs with nearest compatible reachable offer (1-to-1 stop pairs),
  // falling back to standalone check-in if no nearby in-budget offer fits.
  for (const need of openNeeds) {
    if (stops.length >= physicalCap) break;

    let bestOfferIdx = -1;
    let bestEuclid = Number.POSITIVE_INFINITY;
    for (let oi = 0; oi < openOffers.length; oi += 1) {
      const off = openOffers[oi];
      if (off.remainingCap <= 0) continue;
      if (off.card.postId === need.card.postId) continue;
      if (!isCompatibleMatch(need.card.category, off.card.category)) continue;
      const d = Math.hypot(off.anchor[0] - need.anchor[0], off.anchor[1] - need.anchor[1]);
      if (d > MAX_PAIR_WALK_M) continue;
      const estPairMin =
        (startDijk.dist[off.nodeIdx] + d + startDijk.dist[need.nodeIdx]) / speedMPerMin +
        2 * dwellMinutesPerStop;
      if (estPairMin > budgetMinutes) continue;
      if (d < bestEuclid) {
        bestEuclid = d;
        bestOfferIdx = oi;
      }
    }

    if (bestOfferIdx !== -1 && stops.length + 2 <= physicalCap) {
      const offer = openOffers[bestOfferIdx];
      offer.remainingCap -= 1;
      const pIdx = stops.length;
      const dIdx = pIdx + 1;
      const pStreet = findStreetMeta(offer.nodeIdx);
      const dStreet = findStreetMeta(need.nodeIdx);
      stops.push({
        stopIdx: pIdx,
        kind: "pickup",
        nodeIdx: offer.nodeIdx,
        card: offer.card,
        streetId: offer.card.street ? null : pStreet.id,
        streetName: offer.card.street ?? pStreet.name,
        partnerStopIdx: dIdx,
        label: `Pick up ${offer.card.summary}`,
      });
      stops.push({
        stopIdx: dIdx,
        kind: "dropoff",
        nodeIdx: need.nodeIdx,
        card: need.card,
        streetId: need.card.street ? null : dStreet.id,
        streetName: need.card.street ?? dStreet.name,
        partnerStopIdx: pIdx,
        label: `Deliver to ${need.card.summary}`,
      });
    } else {
      const nStreet = findStreetMeta(need.nodeIdx);
      stops.push({
        stopIdx: stops.length,
        kind: "need_checkin",
        nodeIdx: need.nodeIdx,
        card: need.card,
        streetId: need.card.street ? null : nStreet.id,
        streetName: need.card.street ?? nStreet.name,
        partnerStopIdx: null,
        label: `Check in: ${need.card.summary}`,
      });
    }
  }

  for (const dc of dtnCandidates) {
    if (stops.length >= maxStops) break;
    if (dc.repNodeIdx === null) continue;
    stops.push({
      stopIdx: stops.length,
      kind: "dtn_sweep",
      nodeIdx: dc.repNodeIdx,
      card: null,
      streetId: dc.streetId,
      streetName: dc.streetName,
      partnerStopIdx: null,
      label: `Sweep ${dc.streetName}`,
    });
  }

  if (stops.length === 0) {
    const tEnd = typeof performance !== "undefined" ? performance.now() : Date.now();
    return {
      stops: [],
      polylinePoints: [],
      stitchedEdgeIds: [],
      servedNeedIds: [],
      pickupOfferIds: [],
      sweptStreets: [],
      avoidedHazardCardIds: [],
      unreachableCardIds,
      unreachableCriticalCardIds,
      totalDistanceM: 0,
      walkMinutes: 0,
      totalMinutes: 0,
      budgetMinutes,
      objectiveScore: 0,
      supplyUtility: 0,
      dtnUtility: 0,
      solverRuntimeMs: Math.max(0.01, tEnd - t0),
    };
  }

  // 3. Phase 1 — Pairwise foot-distance matrix + street bitsets across unique stop nodes.
  const uniqueNodes: number[] = [options.startNodeIdx];
  const nodeToSlot = new Map<number, number>([[options.startNodeIdx, 0]]);
  const stopSlot = new Int32Array(stops.length);
  const stopStreetBitIdx = new Int32Array(stops.length).fill(-1);

  for (let i = 0; i < stops.length; i += 1) {
    const nIdx = stops[i].nodeIdx;
    let slot = nodeToSlot.get(nIdx);
    if (slot === undefined) {
      slot = uniqueNodes.length;
      uniqueNodes.push(nIdx);
      nodeToSlot.set(nIdx, slot);
    }
    stopSlot[i] = slot;
    if (stops[i].streetId) {
      stopStreetBitIdx[i] = streetIndexById.get(stops[i].streetId!) ?? -1;
    }
  }

  const K = uniqueNodes.length;
  const pairDist = new Float64Array(K * K).fill(Number.POSITIVE_INFINITY);
  const pairMasks = new Uint32Array(K * K * numWords);
  const dijkBySlot: Array<{ prevNode: Int32Array; prevEdge: Int32Array }> = new Array(K);
  const targetFlags = new Uint8Array(graph.nodes.length);
  for (let tk = 0; tk < K; tk += 1) {
    targetFlags[uniqueNodes[tk]] = 1;
  }
  const maxLegDist = budgetMinutes * speedMPerMin + 1e-6;

  for (let sk = 0; sk < K; sk += 1) {
    const res =
      sk === 0
        ? startDijk
        : dijkstraWithMasksFast(
            graph,
            uniqueNodes[sk],
            edgeStreetIdx,
            edgePassableFoot,
            numWords,
            ws,
            false,
            maxLegDist,
            targetFlags,
            K,
          );
    dijkBySlot[sk] = res;
    for (let tk = 0; tk < K; tk += 1) {
      const targetNode = uniqueNodes[tk];
      pairDist[sk * K + tk] = res.dist[targetNode];
      const dstOffset = (sk * K + tk) * numWords;
      const srcOffset = targetNode * numWords;
      for (let w = 0; w < numWords; w += 1) {
        pairMasks[dstOffset + w] = res.masks[srcOffset + w];
      }
    }
  }

  const streetGains = new Float64Array(numStreets);
  for (const si of streetsInfo) {
    streetGains[si.idx] = si.dtnGain;
  }

  const S = stops.length;
  const seenStamp = new Int32Array(S);
  const scratchMask = new Uint32Array(numWords);
  const scratchArrive = new Float64Array(S + 1);
  const inTour = new Uint8Array(S);
  const withPBuf = new Int32Array(S + 2);
  const candBuf = new Int32Array(S + 2);
  const ilsCandBuf = new Int32Array(S + 2);
  let stampCounter = 0;

  const fastRes = {
    objective: 0,
    supplyUtility: 0,
    dtnUtility: 0,
    walkMinutes: 0,
    totalMinutes: 0,
    totalDistanceM: 0,
  };

  function evaluateFast(seq: ArrayLike<number>, seqLen: number): boolean {
    stampCounter += 1;
    const stamp = stampCounter;
    let prevSlot = 0;
    let walkMinutes = 0;
    let totalMinutes = 0;
    let totalDistanceM = 0;
    let supplyUtility = 0;
    let openPickups = 0;
    scratchMask.fill(0);

    for (let i = 0; i < seqLen; i += 1) {
      const sIdx = seq[i];
      if (seenStamp[sIdx] === stamp) return false;
      const stop = stops[sIdx];
      if (stop.kind === "dropoff") {
        const partner = stop.partnerStopIdx;
        if (partner === null || seenStamp[partner] !== stamp) {
          return false;
        }
        openPickups -= 1;
      } else if (stop.kind === "pickup") {
        openPickups += 1;
      }
      seenStamp[sIdx] = stamp;

      const curSlot = stopSlot[sIdx];
      const d = pairDist[prevSlot * K + curSlot];
      if (!Number.isFinite(d)) return false;

      const legMin = d / speedMPerMin;
      walkMinutes += legMin;
      totalDistanceM += d;
      const arrMin = totalMinutes + legMin;
      scratchArrive[i] = arrMin;
      const stopDwell = stop.kind === "dtn_sweep" ? 0 : dwellMinutesPerStop;
      totalMinutes = arrMin + stopDwell;
      if (totalMinutes > budgetMinutes + 1e-6) return false;

      if (stop.card && (stop.kind === "dropoff" || stop.kind === "need_checkin")) {
        const baseUtility = computeSurvivalDecayScore(
          stop.card.urgency,
          stop.card.deadline?.deadlineAtMs ?? null,
          nowMs + arrMin * 60_000,
          stop.card.needsSecondCheck,
        );
        supplyUtility += pinnedIds?.has(stop.card.id) ? baseUtility * 2.5 : baseUtility;
      }

      const maskOff = (prevSlot * K + curSlot) * numWords;
      for (let w = 0; w < numWords; w += 1) {
        scratchMask[w] |= pairMasks[maskOff + w];
      }
      const stBit = stopStreetBitIdx[sIdx];
      if (stBit >= 0) {
        scratchMask[stBit >>> 5] |= 1 << (stBit & 31);
      }
      prevSlot = curSlot;
    }

    if (openPickups !== 0) return false;

    const retD = pairDist[prevSlot * K + 0];
    if (!Number.isFinite(retD)) return false;
    const retMin = retD / speedMPerMin;
    walkMinutes += retMin;
    totalMinutes += retMin;
    totalDistanceM += retD;
    if (totalMinutes > budgetMinutes + 1e-6) return false;

    const retOff = (prevSlot * K + 0) * numWords;
    for (let w = 0; w < numWords; w += 1) {
      scratchMask[w] |= pairMasks[retOff + w];
    }

    let dtnUtility = 0;
    if (beta > 0) {
      for (let w = 0; w < numWords; w += 1) {
        let word = scratchMask[w];
        while (word !== 0) {
          const lsb = word & -word;
          const bit = 31 - Math.clz32(lsb);
          const idx = (w << 5) + bit;
          if (idx < numStreets) {
            dtnUtility += streetGains[idx];
          }
          word ^= lsb;
        }
      }
    }

    fastRes.objective = supplyUtility + beta * dtnUtility - 0.02 * walkMinutes;
    fastRes.supplyUtility = supplyUtility;
    fastRes.dtnUtility = dtnUtility;
    fastRes.walkMinutes = walkMinutes;
    fastRes.totalMinutes = totalMinutes;
    fastRes.totalDistanceM = totalDistanceM;
    return true;
  }

  function evaluateTour(seq: readonly number[]): TourEval | null {
    if (!evaluateFast(seq, seq.length)) return null;
    return {
      objective: fastRes.objective,
      supplyUtility: fastRes.supplyUtility,
      dtnUtility: fastRes.dtnUtility,
      walkMinutes: fastRes.walkMinutes,
      totalMinutes: fastRes.totalMinutes,
      totalDistanceM: fastRes.totalDistanceM,
      arriveMinutes: Array.from(scratchArrive.subarray(0, seq.length)),
      sweptMask: new Uint32Array(scratchMask),
    };
  }

  function findBestInsertion(
    seq: readonly number[],
    curEval: TourEval,
  ): { candSeq: number[]; candEval: TourEval } | null {
    inTour.fill(0);
    const seqLen = seq.length;
    for (let i = 0; i < seqLen; i += 1) inTour[seq[i]] = 1;

    let bestKind: 0 | 1 | 2 = 0;
    let bestStopA = -1;
    let bestStopB = -1;
    let bestPosA = -1;
    let bestPosB = -1;
    let bestRatio = 0;

    // Single stops (need_checkin or dtn_sweep)
    for (let sIdx = 0; sIdx < S; sIdx += 1) {
      if (inTour[sIdx]) continue;
      const st = stops[sIdx];
      if (st.kind === "pickup" || st.kind === "dropoff") continue;
      if (st.kind === "dtn_sweep") {
        const stBit = stopStreetBitIdx[sIdx];
        if (stBit >= 0 && (curEval.sweptMask[stBit >>> 5] & (1 << (stBit & 31))) !== 0) {
          continue;
        }
      }

      const cSlot = stopSlot[sIdx];
      const stopDwell = st.kind === "dtn_sweep" ? 0 : dwellMinutesPerStop;
      let p0 = -1;
      let p1 = -1;
      let p2 = -1;
      let d0 = Number.POSITIVE_INFINITY;
      let d1 = Number.POSITIVE_INFINITY;
      let d2 = Number.POSITIVE_INFINITY;
      for (let pos = 0; pos <= seqLen; pos += 1) {
        const prevSlot = pos === 0 ? 0 : stopSlot[seq[pos - 1]];
        const nextSlot = pos === seqLen ? 0 : stopSlot[seq[pos]];
        const deltaD =
          pairDist[prevSlot * K + cSlot] +
          pairDist[cSlot * K + nextSlot] -
          pairDist[prevSlot * K + nextSlot];
        if (!Number.isFinite(deltaD)) continue;
        if (curEval.totalMinutes + deltaD / speedMPerMin + stopDwell > budgetMinutes + 1e-6) continue;
        if (deltaD < d0) {
          d2 = d1; p2 = p1;
          d1 = d0; p1 = p0;
          d0 = deltaD; p0 = pos;
        } else if (deltaD < d1) {
          d2 = d1; p2 = p1;
          d1 = deltaD; p1 = pos;
        } else if (deltaD < d2) {
          d2 = deltaD; p2 = pos;
        }
      }
      if (p0 < 0) continue;

      for (let t = 0; t < 3; t += 1) {
        const pcPos = t === 0 ? p0 : t === 1 ? p1 : p2;
        if (pcPos < 0) break;
        for (let k = 0; k < pcPos; k += 1) candBuf[k] = seq[k];
        candBuf[pcPos] = sIdx;
        for (let k = pcPos; k < seqLen; k += 1) candBuf[k + 1] = seq[k];

        if (!evaluateFast(candBuf, seqLen + 1)) continue;
        const gain = fastRes.objective - curEval.objective;
        if (gain <= 1e-6) continue;
        const ratio = gain / Math.max(0.25, fastRes.totalMinutes - curEval.totalMinutes);
        if (ratio > bestRatio) {
          bestRatio = ratio;
          bestKind = 1;
          bestStopA = sIdx;
          bestPosA = pcPos;
        }
      }
    }

    // Paired (pickup, dropoff)
    const withPLen = seqLen + 1;
    for (let pIdx = 0; pIdx < S; pIdx += 1) {
      const pStop = stops[pIdx];
      if (pStop.kind !== "pickup" || inTour[pIdx]) continue;
      const dIdx = pStop.partnerStopIdx!;
      if (inTour[dIdx]) continue;

      const pSlot = stopSlot[pIdx];
      const dSlot = stopSlot[dIdx];
      const minPairSpan = pairDist[pSlot * K + dSlot] / speedMPerMin + 2 * dwellMinutesPerStop;
      if (curEval.totalMinutes + minPairSpan > budgetMinutes + 1e-6) continue;

      let pp0 = -1;
      let pp1 = -1;
      let pp2 = -1;
      let pd0 = Number.POSITIVE_INFINITY;
      let pd1 = Number.POSITIVE_INFINITY;
      let pd2 = Number.POSITIVE_INFINITY;
      for (let pPos = 0; pPos <= seqLen; pPos += 1) {
        const prevSlot = pPos === 0 ? 0 : stopSlot[seq[pPos - 1]];
        const nextSlot = pPos === seqLen ? 0 : stopSlot[seq[pPos]];
        const deltaM =
          pairDist[prevSlot * K + pSlot] +
          pairDist[pSlot * K + nextSlot] -
          pairDist[prevSlot * K + nextSlot];
        if (!Number.isFinite(deltaM)) continue;
        if (deltaM < pd0) {
          pd2 = pd1; pp2 = pp1;
          pd1 = pd0; pp1 = pp0;
          pd0 = deltaM; pp0 = pPos;
        } else if (deltaM < pd1) {
          pd2 = pd1; pp2 = pp1;
          pd1 = deltaM; pp1 = pPos;
        } else if (deltaM < pd2) {
          pd2 = deltaM; pp2 = pPos;
        }
      }

      for (let pt = 0; pt < 3; pt += 1) {
        const pChoicePos = pt === 0 ? pp0 : pt === 1 ? pp1 : pp2;
        if (pChoicePos < 0) break;
        const pChoiceDeltaM = pt === 0 ? pd0 : pt === 1 ? pd1 : pd2;

        for (let k = 0; k < pChoicePos; k += 1) withPBuf[k] = seq[k];
        withPBuf[pChoicePos] = pIdx;
        for (let k = pChoicePos; k < seqLen; k += 1) withPBuf[k + 1] = seq[k];

        let dp0 = -1;
        let dp1 = -1;
        let dp2 = -1;
        let dd0 = Number.POSITIVE_INFINITY;
        let dd1 = Number.POSITIVE_INFINITY;
        let dd2 = Number.POSITIVE_INFINITY;
        for (let dPos = pChoicePos + 1; dPos <= withPLen; dPos += 1) {
          const prevSlot = stopSlot[withPBuf[dPos - 1]];
          const nextSlot = dPos === withPLen ? 0 : stopSlot[withPBuf[dPos]];
          const deltaD2 =
            pairDist[prevSlot * K + dSlot] +
            pairDist[dSlot * K + nextSlot] -
            pairDist[prevSlot * K + nextSlot];
          if (!Number.isFinite(deltaD2)) continue;
          const estTotal =
            curEval.totalMinutes +
            (pChoiceDeltaM + deltaD2) / speedMPerMin +
            2 * dwellMinutesPerStop;
          if (estTotal > budgetMinutes + 1e-6) continue;
          if (deltaD2 < dd0) {
            dd2 = dd1; dp2 = dp1;
            dd1 = dd0; dp1 = dp0;
            dd0 = deltaD2; dp0 = dPos;
          } else if (deltaD2 < dd1) {
            dd2 = dd1; dp2 = dp1;
            dd1 = deltaD2; dp1 = dPos;
          } else if (deltaD2 < dd2) {
            dd2 = deltaD2; dp2 = dPos;
          }
        }

        for (let dt = 0; dt < 3; dt += 1) {
          const dChoicePos = dt === 0 ? dp0 : dt === 1 ? dp1 : dp2;
          if (dChoicePos < 0) break;
          for (let k = 0; k < dChoicePos; k += 1) candBuf[k] = withPBuf[k];
          candBuf[dChoicePos] = dIdx;
          for (let k = dChoicePos; k < withPLen; k += 1) candBuf[k + 1] = withPBuf[k];

          if (!evaluateFast(candBuf, withPLen + 1)) continue;
          const gain = fastRes.objective - curEval.objective;
          if (gain <= 1e-6) continue;
          const ratio = gain / Math.max(0.25, fastRes.totalMinutes - curEval.totalMinutes);
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestKind = 2;
            bestStopA = pIdx;
            bestStopB = dIdx;
            bestPosA = pChoicePos;
            bestPosB = dChoicePos;
          }
        }
      }
    }

    if (bestKind === 0) return null;
    if (bestKind === 1) {
      const bestCandSeq = [...seq.slice(0, bestPosA), bestStopA, ...seq.slice(bestPosA)];
      const bestCandEval = evaluateTour(bestCandSeq);
      return bestCandEval ? { candSeq: bestCandSeq, candEval: bestCandEval } : null;
    }
    const withP = [...seq.slice(0, bestPosA), bestStopA, ...seq.slice(bestPosA)];
    const bestCandSeq = [...withP.slice(0, bestPosB), bestStopB, ...withP.slice(bestPosB)];
    const bestCandEval = evaluateTour(bestCandSeq);
    return bestCandEval ? { candSeq: bestCandSeq, candEval: bestCandEval } : null;
  }

  function greedyFill(initialSeq: number[], initialEval: TourEval): { seq: number[]; evalRes: TourEval } {
    const seq = [...initialSeq];
    let curEval = initialEval;

    while (seq.length < S) {
      const next = findBestInsertion(seq, curEval);
      if (!next) break;
      seq.splice(0, seq.length, ...next.candSeq);
      curEval = next.candEval;
    }

    return { seq, evalRes: curEval };
  }

  // 4. Phase 2 — Greedy Seed + 150-Iteration Deterministic ILS
  const emptyEval = evaluateTour([])!;
  const seedTour = greedyFill([], emptyEval);
  let bestSeq = seedTour.seq;
  let bestEval = seedTour.evalRes;
  let curSeq = [...bestSeq];
  let curEval = bestEval;
  let stagnantIters = 0;

  for (let iter = 0; iter < ILS_ITERATIONS; iter += 1) {
    if (stagnantIters >= 25 && bestSeq.length >= 2) {
      // Perturbation: drop 1 random stop (plus partner if paired) and refill greedily.
      const dropPos = Math.floor(rng() * bestSeq.length);
      const dropId = bestSeq[dropPos];
      const partnerId = stops[dropId].partnerStopIdx;
      const cleaned = bestSeq.filter((id) => id !== dropId && id !== partnerId);
      const cleanEval = evaluateTour(cleaned) ?? emptyEval;
      const refilled = greedyFill(cleaned, cleanEval);
      curSeq = refilled.seq;
      curEval = refilled.evalRes;
      stagnantIters = 0;
      if (curEval.objective > bestEval.objective + 1e-6) {
        bestSeq = [...curSeq];
        bestEval = curEval;
      }
      continue;
    }

    const opRoll = rng();
    let candLen = 0;
    let builtHeapSeq: number[] | null = null;

    if (opRoll < 0.3 && curSeq.length >= 2) {
      // Swap
      const i = Math.floor(rng() * curSeq.length);
      const j = Math.floor(rng() * curSeq.length);
      if (i !== j) {
        candLen = curSeq.length;
        for (let k = 0; k < candLen; k += 1) ilsCandBuf[k] = curSeq[k];
        const tmp = ilsCandBuf[i];
        ilsCandBuf[i] = ilsCandBuf[j];
        ilsCandBuf[j] = tmp;
      }
    } else if (opRoll < 0.6 && curSeq.length >= 2) {
      // Relocate
      const from = Math.floor(rng() * curSeq.length);
      const to = Math.floor(rng() * curSeq.length);
      if (from !== to) {
        candLen = curSeq.length;
        const moving = curSeq[from];
        let write = 0;
        for (let k = 0; k < candLen; k += 1) {
          if (k === from) continue;
          ilsCandBuf[write] = curSeq[k];
          write += 1;
        }
        // Shift [to .. candLen-2] right by 1 to insert `moving` at `to`.
        for (let k = candLen - 1; k > to; k -= 1) {
          ilsCandBuf[k] = ilsCandBuf[k - 1];
        }
        ilsCandBuf[to] = moving;
      }
    } else if (opRoll < 0.8 && curSeq.length >= 3) {
      // Bounded 2-opt
      const a = Math.floor(rng() * (curSeq.length - 1));
      const b = a + 1 + Math.floor(rng() * Math.min(4, curSeq.length - 1 - a));
      candLen = curSeq.length;
      for (let k = 0; k < a; k += 1) ilsCandBuf[k] = curSeq[k];
      for (let k = 0; k <= b - a; k += 1) ilsCandBuf[a + k] = curSeq[b - k];
      for (let k = b + 1; k < candLen; k += 1) ilsCandBuf[k] = curSeq[k];
    } else if (curSeq.length >= 1) {
      // Drop one random stop (and partner) + single best replacement
      const dropPos = Math.floor(rng() * curSeq.length);
      const dropId = curSeq[dropPos];
      const partnerId = stops[dropId].partnerStopIdx;
      const cleaned = curSeq.filter((id) => id !== dropId && id !== partnerId);
      const cleanEval = evaluateTour(cleaned) ?? emptyEval;
      const next = findBestInsertion(cleaned, cleanEval);
      if (next) {
        if (next.candEval.objective > curEval.objective + 1e-6) {
          curSeq = next.candSeq;
          curEval = next.candEval;
          stagnantIters = 0;
          if (curEval.objective > bestEval.objective + 1e-6) {
            bestSeq = [...curSeq];
            bestEval = curEval;
          }
          continue;
        }
      } else {
        builtHeapSeq = cleaned;
        candLen = cleaned.length;
        for (let k = 0; k < candLen; k += 1) ilsCandBuf[k] = cleaned[k];
      }
    }

    if (candLen > 0) {
      if (evaluateFast(ilsCandBuf, candLen) && fastRes.objective > curEval.objective + 1e-6) {
        const acceptedSeq = builtHeapSeq ?? Array.from(ilsCandBuf.subarray(0, candLen));
        const acceptedEval = evaluateTour(acceptedSeq);
        if (acceptedEval) {
          curSeq = acceptedSeq;
          curEval = acceptedEval;
          stagnantIters = 0;
          if (acceptedEval.objective > bestEval.objective + 1e-6) {
            bestSeq = [...acceptedSeq];
            bestEval = acceptedEval;
          }
          continue;
        }
      }
    }
    stagnantIters += 1;
  }

  // 5. Stitch exact foot-passable polylines and compare against unblocked baseline for avoided hazards.
  const polylinePoints: XY[] = [[graph.nodes[options.startNodeIdx][0], graph.nodes[options.startNodeIdx][1]]];
  const stitchedEdgeIds: number[] = [];
  const slotsPath = [0, ...bestSeq.map((sIdx) => stopSlot[sIdx]), 0];

  for (let i = 1; i < slotsPath.length; i += 1) {
    const fromSlot = slotsPath[i - 1];
    const toSlot = slotsPath[i];
    if (fromSlot === toSlot) continue;
    const dijk = dijkBySlot[fromSlot];
    const targetNode = uniqueNodes[toSlot];

    const legNodes: number[] = [];
    const legEdges: number[] = [];
    let cur = targetNode;
    while (cur !== -1 && cur !== uniqueNodes[fromSlot]) {
      legNodes.push(cur);
      if (dijk.prevEdge[cur] !== -1) {
        legEdges.push(dijk.prevEdge[cur]);
      }
      cur = dijk.prevNode[cur];
    }
    legNodes.reverse();
    legEdges.reverse();

    for (const eid of legEdges) {
      stitchedEdgeIds.push(eid);
    }
    for (const nIdx of legNodes) {
      const pt = graph.nodes[nIdx];
      const prevPt = polylinePoints[polylinePoints.length - 1];
      if (!prevPt || Math.hypot(pt[0] - prevPt[0], pt[1] - prevPt[1]) > 0.3) {
        polylinePoints.push([pt[0], pt[1]]);
      }
    }
  }

  const avoidedSet = new Set<string>();
  let hasFootHazards = false;
  for (let eid = 0; eid < E; eid += 1) {
    if (!edgePassableFoot[eid]) {
      hasFootHazards = true;
      break;
    }
  }
  if (hasFootHazards && bestSeq.length > 0) {
    const n = graph.nodes.length;
    const baseDist = ws.dist;
    const basePrevNode = new Int32Array(n);
    const basePrevEdge = new Int32Array(n);
    for (let i = 1; i < slotsPath.length; i += 1) {
      const fromSlot = slotsPath[i - 1];
      const toSlot = slotsPath[i];
      if (fromSlot === toSlot) continue;
      const startNode = uniqueNodes[fromSlot];
      const targetNode = uniqueNodes[toSlot];
      const blockedBound = pairDist[fromSlot * K + toSlot];

      baseDist.fill(Number.POSITIVE_INFINITY);
      basePrevNode.fill(-1);
      basePrevEdge.fill(-1);
      baseDist[startNode] = 0;
      ws.heap.clear();
      ws.heap.push(startNode, 0);

      let reached = false;
      while (ws.heap.size > 0) {
        const u = ws.heap.popNode();
        if (u < 0) break;
        const key = ws.heap.lastKey;
        if (key > blockedBound) break;
        if (key > baseDist[u]) continue;
        if (u === targetNode) {
          reached = true;
          break;
        }
        const adjU = graph.adj[u];
        for (let ai = 0; ai < adjU.length; ai += 1) {
          const entry = adjU[ai];
          const alt = key + entry.weight;
          if (alt <= blockedBound && alt < baseDist[entry.to]) {
            baseDist[entry.to] = alt;
            basePrevNode[entry.to] = u;
            basePrevEdge[entry.to] = entry.edgeId;
            ws.heap.push(entry.to, alt);
          }
        }
      }

      if (reached) {
        let cur = targetNode;
        while (cur !== -1 && cur !== startNode) {
          const eid = basePrevEdge[cur];
          if (eid !== -1 && !edgePassableFoot[eid]) {
            for (const hid of graph.edges[eid].hazardCardIds) {
              avoidedSet.add(hid);
            }
          }
          cur = basePrevNode[cur];
        }
      }
    }
  }

  const tourStops: OrienteeringTourStop[] = bestSeq.map((sIdx, idx) => {
    const stop = stops[sIdx];
    const partnerCardId =
      stop.partnerStopIdx !== null ? stops[stop.partnerStopIdx].card?.id ?? null : null;
    const arrMin = bestEval.arriveMinutes[idx] ?? 0;
    const survivalClock =
      stop.card && (stop.kind === "dropoff" || stop.kind === "need_checkin")
        ? evaluateSurvivalClock(stop.card, nowMs + arrMin * 60_000)
        : null;
    return {
      order: idx + 1,
      kind: stop.kind,
      nodeIdx: stop.nodeIdx,
      cardId: stop.card?.id ?? null,
      pairedWithCardId: partnerCardId,
      streetId: stop.streetId,
      streetName: stop.streetName,
      label: stop.label,
      arriveMinutes: Number(arrMin.toFixed(1)),
      survivalClock,
    };
  });

  const servedNeedIds: string[] = [];
  const pickupOfferIds: string[] = [];
  for (const ts of tourStops) {
    if (ts.cardId && (ts.kind === "dropoff" || ts.kind === "need_checkin")) {
      servedNeedIds.push(ts.cardId);
    } else if (ts.cardId && ts.kind === "pickup") {
      pickupOfferIds.push(ts.cardId);
    }
  }

  const sweptStreets: SweptStreetSummary[] = [];
  for (let w = 0; w < numWords; w += 1) {
    let word = bestEval.sweptMask[w];
    while (word !== 0) {
      const lsb = word & -word;
      const bit = 31 - Math.clz32(lsb);
      const idx = (w << 5) + bit;
      if (idx < streetsInfo.length) {
        const si = streetsInfo[idx];
        sweptStreets.push({
          streetId: si.streetId,
          streetName: si.streetName,
          buildingCount: si.buildingCount,
          staleHours: Number(si.staleHours.toFixed(1)),
          dtnGain: Number(si.dtnGain.toFixed(2)),
        });
      }
      word ^= lsb;
    }
  }
  sweptStreets.sort((a, b) => b.dtnGain - a.dtnGain);

  const tEnd = typeof performance !== "undefined" ? performance.now() : Date.now();
  return {
    stops: tourStops,
    polylinePoints,
    stitchedEdgeIds,
    servedNeedIds,
    pickupOfferIds,
    sweptStreets,
    avoidedHazardCardIds: Array.from(avoidedSet),
    unreachableCardIds,
    unreachableCriticalCardIds,
    totalDistanceM: Math.round(bestEval.totalDistanceM),
    walkMinutes: Number(bestEval.walkMinutes.toFixed(2)),
    totalMinutes: Number(bestEval.totalMinutes.toFixed(2)),
    budgetMinutes,
    objectiveScore: Number(bestEval.objective.toFixed(3)),
    supplyUtility: Number(bestEval.supplyUtility.toFixed(3)),
    dtnUtility: Number(bestEval.dtnUtility.toFixed(3)),
    solverRuntimeMs: Number(Math.max(0.01, tEnd - t0).toFixed(3)),
  };
}
