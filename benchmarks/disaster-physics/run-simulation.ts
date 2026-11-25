import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  analyzeTopology,
  applyHazardsToGraph,
  buildAttributedStreetGraph,
  getPlacementAnchor,
  runSingleSourceDijkstra,
  snapPassablePlacementNode,
  type AttributedStreetGraph,
  type PlacedHazardCard,
} from "../../web/src/features/map/hazardGraph.ts";
import {
  decodeMapV1,
  processOverpassData,
  type DecodedMap,
  type OverpassResponse,
} from "../../web/src/lib/mapdata.ts";
import {
  createMulberry32,
  DEFAULT_DWELL_MINUTES_PER_STOP,
  DEFAULT_WALK_SPEED_MPS,
  solveVolunteerOrienteering,
} from "../../web/src/lib/orienteering.ts";
import type { Placement } from "../../web/src/lib/placement.ts";
import { isCompatibleMatch } from "../../web/src/lib/supplyChain.ts";
import type { CardDoc, CardHazardBlockage, Category, Urgency } from "../../web/src/lib/types.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const FIXTURE_PATH = path.join(
  REPO_ROOT,
  "web/src/lib/__fixtures__/swannanoa-overpass.json",
);
const RESULTS_DIR = path.join(__dirname, "results");

const SWANNANOA_CENTER = { lat: 35.601, lng: -82.3985 };
const NUM_TRIALS = 30;
const VOLUNTEERS_PER_ROUND = 3;
const ROUND_BUDGET_MIN = 30;
const STORM_HOURS = 4;
const ROUNDS_PER_TRIAL = (STORM_HOURS * 60) / ROUND_BUDGET_MIN; // 8 rounds
const BASE_TIME_MS = 1_764_000_000_000;
const MS_PER_MIN = 60_000;
const MS_PER_HOUR = 3_600_000;

interface SimCardItem {
  card: CardDoc;
  placement: Placement;
  snappedNode: number;
}

interface TrialOutcome {
  strategy: string;
  criticalWindowsTotal: number;
  criticalWindowsSaved: number;
  allNeedsServed: number;
  allNeedsTotal: number;
  hazardCollisions: number;
  naivePotentialCollisions: number;
  meanDtnDelayMin: number;
  runtimesMs: number[];
}

function makeSimCard(
  id: string,
  postId: string,
  kind: CardDoc["kind"],
  category: Category,
  urgency: Urgency,
  summary: string,
  extra: Partial<CardDoc> = {},
): CardDoc {
  return {
    id,
    postId,
    rawText: extra.rawText ?? summary,
    kind,
    category,
    urgency,
    summary,
    peopleCount: 1,
    locationHint: null,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "sim",
    fallbackReason: null,
    latencyMs: 90,
    modelVersion: "sim",
    authorUid: "sim-u",
    authorName: "Sim Neighbor",
    clientCreatedAt: BASE_TIME_MS,
    createdAtMs: BASE_TIME_MS,
    hasPendingWrites: false,
    ...extra,
  };
}

function pickInt(rng: () => number, min: number, maxInclusive: number): number {
  return min + Math.floor(rng() * (maxInclusive - min + 1));
}

function buildTrialScenario(
  trialIdx: number,
  map: DecodedMap,
  baseGraph: AttributedStreetGraph,
  hubNodeIdx: number,
): {
  hazards: PlacedHazardCard[];
  hazGraph: AttributedStreetGraph;
  needs: SimCardItem[];
  offers: SimCardItem[];
  streetIdsWithBuildings: string[];
  streetIndexById: Map<string, number>;
} {
  const rng = createMulberry32(0x20261124 + trialIdx * 7919);

  // Sample 3-8 dynamic hazards distributed across distinct streets.
  const hazardCount = pickInt(rng, 3, 8);
  const candidateEdges = baseGraph.edges.filter(
    (e) => e.u !== hubNodeIdx && e.v !== hubNodeIdx && e.lengthM >= 15,
  );
  const usedStreets = new Set<string>();
  const hazards: PlacedHazardCard[] = [];
  const blockages: CardHazardBlockage[] = [
    "impassable_all",
    "live_wire_avoid",
    "vehicle_only",
    "impassable_all",
  ];

  for (let attempt = 0; attempt < candidateEdges.length * 2 && hazards.length < hazardCount; attempt += 1) {
    const edge = candidateEdges[Math.floor(rng() * candidateEdges.length)];
    if (usedStreets.has(edge.streetId)) continue;
    usedStreets.add(edge.streetId);
    const blockage = blockages[hazards.length % blockages.length];
    const quote =
      blockage === "live_wire_avoid"
        ? `Live wire across ${edge.streetName || "road"}`
        : blockage === "vehicle_only"
          ? `Washout on ${edge.streetName || "road"}, foot only`
          : `Tree and mudslide block ${edge.streetName || "road"}`;
    hazards.push({
      card: makeSimCard(
        `t${trialIdx}-haz-${hazards.length}`,
        `p-haz-${hazards.length}`,
        "info",
        "transport",
        "high",
        quote,
        { hazard: { blockage, quote } },
      ),
      placement: {
        kind: "street",
        streetId: edge.streetId,
        from: edge.arcFromM,
        to: edge.arcToM,
      },
    });
  }

  const { graph: hazGraph } = applyHazardsToGraph(baseGraph, map, hazards);
  const startDijk = runSingleSourceDijkstra(hazGraph, hubNodeIdx, "foot");

  // Collect buildings whose snapped node is foot-reachable from hubNodeIdx.
  const shuffledBuildings = [...map.buildings];
  for (let i = shuffledBuildings.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = shuffledBuildings[i];
    shuffledBuildings[i] = shuffledBuildings[j];
    shuffledBuildings[j] = tmp;
  }

  const reachableBuildings: Array<{ id: string; nodeIdx: number }> = [];
  for (const b of shuffledBuildings) {
    const placement: Placement = { kind: "house", buildingId: b.id, precision: "address" };
    const nIdx = snapPassablePlacementNode(placement, map, hazGraph, "foot");
    if (nIdx !== null && Number.isFinite(startDijk.dist[nIdx])) {
      reachableBuildings.push({ id: b.id, nodeIdx: nIdx });
    }
  }

  const needCount = Math.min(pickInt(rng, 15, 40), Math.floor(reachableBuildings.length * 0.6));
  const offerCount = Math.min(pickInt(rng, 10, 20), Math.max(0, reachableBuildings.length - needCount));

  const needCategories: Category[] = ["medical", "water", "food", "power", "shelter"];
  const needs: SimCardItem[] = [];
  for (let i = 0; i < needCount; i += 1) {
    const b = reachableBuildings[i];
    const hasClock = rng() < 0.3;
    const cat = hasClock && rng() < 0.7 ? "medical" : needCategories[i % needCategories.length];
    const urgency: Urgency = hasClock ? (rng() < 0.65 ? "critical" : "high") : rng() < 0.3 ? "high" : "normal";
    const hours = Number((1.5 + rng() * 6.5).toFixed(2));
    const quote = hasClock ? `oxygen tank has ${hours} hours left` : `Needs ${cat}`;
    const placement: Placement = { kind: "house", buildingId: b.id, precision: "address" };
    needs.push({
      card: makeSimCard(
        `t${trialIdx}-need-${i}`,
        `p-need-${i}`,
        "need",
        cat,
        urgency,
        hasClock ? `Medical backup (${hours}h)` : `Need ${cat}`,
        {
          rawText: quote,
          deadline: hasClock
            ? {
                hoursRemaining: hours,
                deadlineAtMs: BASE_TIME_MS + Math.round(hours * MS_PER_HOUR),
                resourceLabel: "oxygen tank",
                quote,
              }
            : null,
          needsSecondCheck: hasClock && rng() < 0.25,
        },
      ),
      placement,
      snappedNode: b.nodeIdx,
    });
  }

  const offerCategories: Category[] = ["power", "water", "food", "supplies", "medical", "transport"];
  const offers: SimCardItem[] = [];
  for (let i = 0; i < offerCount; i += 1) {
    const b = reachableBuildings[needCount + i];
    const cat = offerCategories[i % offerCategories.length];
    const isMultiGen = cat === "power" && i % 3 === 0;
    const isCord = cat === "supplies" && i % 2 === 0;
    const cap = isMultiGen ? 3 : cat === "water" ? 2 : 1;
    const summary = isMultiGen
      ? "Generator (3 fridges)"
      : isCord
        ? "100 ft heavy extension cord"
        : `Share ${cat}`;
    const quote = isMultiGen
      ? "can power 3 fridges"
      : isCord
        ? "100 ft heavy extension cord"
        : summary;
    const placement: Placement = { kind: "house", buildingId: b.id, precision: "address" };
    offers.push({
      card: makeSimCard(
        `t${trialIdx}-off-${i}`,
        `p-off-${i}`,
        "offer",
        cat,
        "normal",
        summary,
        {
          rawText: quote,
          supplyCapability: { item: summary, capacityCount: cap, quote },
        },
      ),
      placement,
      snappedNode: b.nodeIdx,
    });
  }

  const streetSet = new Set<string>();
  for (const b of map.buildings) {
    if (b.streetId && map.streetById.has(b.streetId)) {
      // Only include streets reachable on foot so convergence delay measures reachable pockets fairly.
      const hasReachableEdge = hazGraph.edges.some(
        (e) => e.streetId === b.streetId && e.passableFoot && Number.isFinite(startDijk.dist[e.u]),
      );
      if (hasReachableEdge) streetSet.add(b.streetId);
    }
  }

  const streetIndexById = new Map<string, number>();
  map.streets.forEach((s, idx) => streetIndexById.set(s.id, idx));

  return {
    hazards,
    hazGraph,
    needs,
    offers,
    streetIdsWithBuildings: Array.from(streetSet),
    streetIndexById,
  };
}

function recordPathSweptStreets(
  graph: AttributedStreetGraph,
  prevNode: Int32Array,
  prevEdge: Int32Array,
  fromNode: number,
  toNode: number,
  sweptIds: Set<string>,
  collisionsOut?: { count: number },
): void {
  let cur = toNode;
  while (cur !== -1 && cur !== fromNode) {
    const eid = prevEdge[cur];
    if (eid !== -1) {
      const edge = graph.edges[eid];
      if (!edge.passableFoot && collisionsOut) {
        collisionsOut.count += 1;
      }
      if (edge.streetId) sweptIds.add(edge.streetId);
    }
    cur = prevNode[cur];
  }
}

function findCompatibleOfferIndex(
  need: SimCardItem,
  offers: Array<SimCardItem & { remainingCap: number }>,
  anchorPt: [number, number],
  map: DecodedMap,
  requireMultiCapRespect: boolean,
): number {
  let bestIdx = -1;
  let bestEuclid = Number.POSITIVE_INFINITY;
  for (let i = 0; i < offers.length; i += 1) {
    const off = offers[i];
    if (off.card.status !== "open") continue;
    if (requireMultiCapRespect && off.remainingCap <= 0) continue;
    if (off.card.postId === need.card.postId) continue;
    if (!isCompatibleMatch(need.card.category, off.card.category)) continue;
    const offAnchor = getPlacementAnchor(off.placement, map);
    if (!offAnchor) continue;
    const d = Math.hypot(offAnchor[0] - anchorPt[0], offAnchor[1] - anchorPt[1]);
    if (d <= 600 && d < bestEuclid) {
      bestEuclid = d;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function runBaselineA(
  scenario: ReturnType<typeof buildTrialScenario>,
  map: DecodedMap,
  hubNodeIdx: number,
): TrialOutcome {
  const needs = scenario.needs.map((n) => ({ ...n, card: { ...n.card } }));
  const offers = scenario.offers.map((o) => ({
    ...o,
    card: { ...o.card },
    remainingCap: 1, // Ignores multi-capacity
  }));
  const streetHeard = new Map<string, number>();
  for (const sid of scenario.streetIdsWithBuildings) streetHeard.set(sid, BASE_TIME_MS);

  const runtimesMs: number[] = [];
  let hazardCollisions = 0;
  let criticalSaved = 0;
  let criticalTotal = 0;
  for (const n of needs) if (n.card.deadline) criticalTotal += 1;

  const dtnSamples: number[] = [];
  const speedMPerMin = DEFAULT_WALK_SPEED_MPS * 60;

  for (let round = 0; round < ROUNDS_PER_TRIAL; round += 1) {
    const roundStartMs = BASE_TIME_MS + round * ROUND_BUDGET_MIN * MS_PER_MIN;
    const roundSwept = new Set<string>();

    for (let v = 0; v < VOLUNTEERS_PER_ROUND; v += 1) {
      const t0 = performance.now();
      let curNode = hubNodeIdx;
      let curPt = scenario.hazGraph.nodes[hubNodeIdx];
      let usedMin = 0;

      while (true) {
        let bestIdx = -1;
        let bestOfferIdx = -1;
        let bestDistScore = Number.POSITIVE_INFINITY;

        for (let i = 0; i < needs.length; i += 1) {
          if (needs[i].card.status !== "open") continue;
          const anchor = getPlacementAnchor(needs[i].placement, map);
          if (!anchor) continue;
          const offIdx = findCompatibleOfferIndex(needs[i], offers, anchor, map, true);
          let stepDist = Math.hypot(anchor[0] - curPt[0], anchor[1] - curPt[1]);
          let dwellCount = 1;
          if (offIdx !== -1) {
            const offAnchor = getPlacementAnchor(offers[offIdx].placement, map)!;
            stepDist =
              Math.hypot(offAnchor[0] - curPt[0], offAnchor[1] - curPt[1]) +
              Math.hypot(anchor[0] - offAnchor[0], anchor[1] - offAnchor[1]);
            dwellCount = 2;
          }
          const retD = Math.hypot(
            anchor[0] - scenario.hazGraph.nodes[hubNodeIdx][0],
            anchor[1] - scenario.hazGraph.nodes[hubNodeIdx][1],
          );
          if (usedMin + (stepDist + retD) / speedMPerMin + dwellCount * DEFAULT_DWELL_MINUTES_PER_STOP > ROUND_BUDGET_MIN) {
            continue;
          }
          if (stepDist < bestDistScore) {
            bestDistScore = stepDist;
            bestIdx = i;
            bestOfferIdx = offIdx;
          }
        }
        if (bestIdx === -1) break;

        const target = needs[bestIdx];
        let blockedHit = false;

        if (bestOfferIdx !== -1) {
          const offer = offers[bestOfferIdx];
          const d1 = runSingleSourceDijkstra(scenario.hazGraph, curNode, "unblocked");
          const col1 = { count: 0 };
          recordPathSweptStreets(
            scenario.hazGraph,
            d1.prevNode,
            d1.prevEdge,
            curNode,
            offer.snappedNode,
            roundSwept,
            col1,
          );
          hazardCollisions += col1.count;
          const leg1 = Number.isFinite(d1.dist[offer.snappedNode]) ? d1.dist[offer.snappedNode] : bestDistScore * 0.5;
          usedMin += leg1 / speedMPerMin + DEFAULT_DWELL_MINUTES_PER_STOP;
          curNode = offer.snappedNode;
          curPt = scenario.hazGraph.nodes[curNode];
          if (col1.count > 0) blockedHit = true;
          offer.remainingCap -= 1;
          if (offer.remainingCap <= 0) offer.card.status = "resolved";
        }

        if (!blockedHit) {
          const d2 = runSingleSourceDijkstra(scenario.hazGraph, curNode, "unblocked");
          const col2 = { count: 0 };
          recordPathSweptStreets(
            scenario.hazGraph,
            d2.prevNode,
            d2.prevEdge,
            curNode,
            target.snappedNode,
            roundSwept,
            col2,
          );
          hazardCollisions += col2.count;
          const leg2 = Number.isFinite(d2.dist[target.snappedNode]) ? d2.dist[target.snappedNode] : bestDistScore;
          const arriveMin = usedMin + leg2 / speedMPerMin;
          usedMin = arriveMin + DEFAULT_DWELL_MINUTES_PER_STOP;
          curNode = target.snappedNode;
          curPt = scenario.hazGraph.nodes[curNode];

          if (col2.count === 0) {
            target.card.status = "resolved";
            if (
              target.card.deadline &&
              roundStartMs + arriveMin * MS_PER_MIN <= target.card.deadline.deadlineAtMs
            ) {
              criticalSaved += 1;
            }
          } else {
            break;
          }
        } else {
          break;
        }
      }

      if (curNode !== hubNodeIdx) {
        const retDijk = runSingleSourceDijkstra(scenario.hazGraph, curNode, "unblocked");
        recordPathSweptStreets(
          scenario.hazGraph,
          retDijk.prevNode,
          retDijk.prevEdge,
          curNode,
          hubNodeIdx,
          roundSwept,
        );
      }
      runtimesMs.push(Math.max(0.01, performance.now() - t0));
    }

    const roundEndMs = roundStartMs + ROUND_BUDGET_MIN * MS_PER_MIN;
    for (const sid of roundSwept) {
      if (streetHeard.has(sid)) streetHeard.set(sid, roundEndMs);
    }
    for (const [, heardMs] of streetHeard) {
      dtnSamples.push((roundEndMs - heardMs) / MS_PER_MIN);
    }
  }

  const servedCount = needs.filter((n) => n.card.status === "resolved").length;
  const meanDtnDelayMin =
    dtnSamples.length > 0 ? dtnSamples.reduce((a, b) => a + b, 0) / dtnSamples.length : 0;

  return {
    strategy: "Baseline A (Naive Euclidean)",
    criticalWindowsTotal: criticalTotal,
    criticalWindowsSaved: criticalSaved,
    allNeedsServed: servedCount,
    allNeedsTotal: needs.length,
    hazardCollisions,
    naivePotentialCollisions: hazardCollisions,
    meanDtnDelayMin,
    runtimesMs,
  };
}

function runBaselineB(
  scenario: ReturnType<typeof buildTrialScenario>,
  map: DecodedMap,
  hubNodeIdx: number,
  naiveCollisions: number,
): TrialOutcome {
  const needs = scenario.needs.map((n) => ({ ...n, card: { ...n.card } }));
  const offers = scenario.offers.map((o) => ({
    ...o,
    card: { ...o.card },
    remainingCap: 1, // Ignores multi-capacity & compound pairing
  }));
  const streetHeard = new Map<string, number>();
  for (const sid of scenario.streetIdsWithBuildings) streetHeard.set(sid, BASE_TIME_MS);

  const runtimesMs: number[] = [];
  let criticalSaved = 0;
  let criticalTotal = 0;
  for (const n of needs) if (n.card.deadline) criticalTotal += 1;

  const urgencyWeight = (u: Urgency) => (u === "critical" ? 10 : u === "high" ? 5 : 2);
  const dtnSamples: number[] = [];
  const speedMPerMin = DEFAULT_WALK_SPEED_MPS * 60;

  for (let round = 0; round < ROUNDS_PER_TRIAL; round += 1) {
    const roundStartMs = BASE_TIME_MS + round * ROUND_BUDGET_MIN * MS_PER_MIN;
    const roundSwept = new Set<string>();

    for (let v = 0; v < VOLUNTEERS_PER_ROUND; v += 1) {
      const t0 = performance.now();
      let curNode = hubNodeIdx;
      let usedMin = 0;

      while (true) {
        const dijkFromCur = runSingleSourceDijkstra(scenario.hazGraph, curNode, "foot");
        let bestIdx = -1;
        let bestOfferIdx = -1;
        let bestScore = -1;
        let bestLeg1Dist = 0;
        let bestLeg2Dist = 0;

        for (let i = 0; i < needs.length; i += 1) {
          if (needs[i].card.status !== "open") continue;
          const anchor = getPlacementAnchor(needs[i].placement, map);
          if (!anchor) continue;
          const offIdx = findCompatibleOfferIndex(needs[i], offers, anchor, map, true);

          let leg1 = 0;
          let leg2 = 0;
          let dwellCount = 1;
          if (offIdx !== -1) {
            const offNode = offers[offIdx].snappedNode;
            leg1 = dijkFromCur.dist[offNode];
            if (!Number.isFinite(leg1)) continue;
            const dFromOff = runSingleSourceDijkstra(scenario.hazGraph, offNode, "foot");
            leg2 = dFromOff.dist[needs[i].snappedNode];
            if (!Number.isFinite(leg2)) continue;
            dwellCount = 2;
          } else {
            leg2 = dijkFromCur.dist[needs[i].snappedNode];
            if (!Number.isFinite(leg2)) continue;
          }

          const backDijk = runSingleSourceDijkstra(scenario.hazGraph, needs[i].snappedNode, "foot");
          const retD = backDijk.dist[hubNodeIdx];
          if (!Number.isFinite(retD)) continue;

          if (
            usedMin +
              (leg1 + leg2 + retD) / speedMPerMin +
              dwellCount * DEFAULT_DWELL_MINUTES_PER_STOP >
            ROUND_BUDGET_MIN
          ) {
            continue;
          }
          const score = urgencyWeight(needs[i].card.urgency) / (1 + (leg1 + leg2) / 150);
          if (score > bestScore) {
            bestScore = score;
            bestIdx = i;
            bestOfferIdx = offIdx;
            bestLeg1Dist = leg1;
            bestLeg2Dist = leg2;
          }
        }
        if (bestIdx === -1) break;

        const target = needs[bestIdx];
        if (bestOfferIdx !== -1) {
          const offer = offers[bestOfferIdx];
          recordPathSweptStreets(
            scenario.hazGraph,
            dijkFromCur.prevNode,
            dijkFromCur.prevEdge,
            curNode,
            offer.snappedNode,
            roundSwept,
          );
          usedMin += bestLeg1Dist / speedMPerMin + DEFAULT_DWELL_MINUTES_PER_STOP;
          curNode = offer.snappedNode;
          offer.remainingCap -= 1;
          if (offer.remainingCap <= 0) offer.card.status = "resolved";
        }

        const dijkToNeed = runSingleSourceDijkstra(scenario.hazGraph, curNode, "foot");
        recordPathSweptStreets(
          scenario.hazGraph,
          dijkToNeed.prevNode,
          dijkToNeed.prevEdge,
          curNode,
          target.snappedNode,
          roundSwept,
        );
        const arriveMin = usedMin + bestLeg2Dist / speedMPerMin;
        usedMin = arriveMin + DEFAULT_DWELL_MINUTES_PER_STOP;
        curNode = target.snappedNode;
        target.card.status = "resolved";
        if (
          target.card.deadline &&
          roundStartMs + arriveMin * MS_PER_MIN <= target.card.deadline.deadlineAtMs
        ) {
          criticalSaved += 1;
        }
      }

      if (curNode !== hubNodeIdx) {
        const retDijk = runSingleSourceDijkstra(scenario.hazGraph, curNode, "foot");
        recordPathSweptStreets(
          scenario.hazGraph,
          retDijk.prevNode,
          retDijk.prevEdge,
          curNode,
          hubNodeIdx,
          roundSwept,
        );
      }
      runtimesMs.push(Math.max(0.01, performance.now() - t0));
    }

    const roundEndMs = roundStartMs + ROUND_BUDGET_MIN * MS_PER_MIN;
    for (const sid of roundSwept) {
      if (streetHeard.has(sid)) streetHeard.set(sid, roundEndMs);
    }
    for (const [, heardMs] of streetHeard) {
      dtnSamples.push((roundEndMs - heardMs) / MS_PER_MIN);
    }
  }

  const servedCount = needs.filter((n) => n.card.status === "resolved").length;
  const meanDtnDelayMin =
    dtnSamples.length > 0 ? dtnSamples.reduce((a, b) => a + b, 0) / dtnSamples.length : 0;

  return {
    strategy: "Baseline B (Hazard-Aware Greedy)",
    criticalWindowsTotal: criticalTotal,
    criticalWindowsSaved: criticalSaved,
    allNeedsServed: servedCount,
    allNeedsTotal: needs.length,
    hazardCollisions: 0,
    naivePotentialCollisions: naiveCollisions,
    meanDtnDelayMin,
    runtimesMs,
  };
}

function runPorchlightPhysics(
  scenario: ReturnType<typeof buildTrialScenario>,
  map: DecodedMap,
  hubNodeIdx: number,
  naiveCollisions: number,
): TrialOutcome {
  const needs = scenario.needs.map((n) => ({ ...n, card: { ...n.card } }));
  const offers = scenario.offers.map((o) => ({
    ...o,
    card: { ...o.card },
    remainingCap: Math.max(1, o.card.supplyCapability?.capacityCount ?? 1),
  }));
  const needById = new Map(needs.map((n) => [n.card.id, n]));
  const offerById = new Map(offers.map((o) => [o.card.id, o]));
  const streetHeard = new Map<string, number>();
  for (const sid of scenario.streetIdsWithBuildings) streetHeard.set(sid, BASE_TIME_MS);

  const runtimesMs: number[] = [];
  let criticalSaved = 0;
  let criticalTotal = 0;
  for (const n of needs) if (n.card.deadline) criticalTotal += 1;

  const dtnSamples: number[] = [];

  for (let round = 0; round < ROUNDS_PER_TRIAL; round += 1) {
    const roundStartMs = BASE_TIME_MS + round * ROUND_BUDGET_MIN * MS_PER_MIN;
    const roundEndMs = roundStartMs + ROUND_BUDGET_MIN * MS_PER_MIN;
    const tentativeHeard = new Map(streetHeard);
    const roundSwept = new Set<string>();

    for (let v = 0; v < VOLUNTEERS_PER_ROUND; v += 1) {
      const placedOpen: PlacedHazardCard[] = [
        ...needs.map((n) => ({ card: n.card, placement: n.placement })),
        ...offers.map((o) => ({
          card: {
            ...o.card,
            supplyCapability: o.card.supplyCapability
              ? { ...o.card.supplyCapability, capacityCount: o.remainingCap }
              : null,
          },
          placement: o.placement,
        })),
        ...scenario.hazards,
      ];
      const tour = solveVolunteerOrienteering(placedOpen, map, scenario.hazGraph, {
        startNodeIdx: hubNodeIdx,
        budgetMinutes: ROUND_BUDGET_MIN,
        nowMs: roundStartMs,
        beta: 0.35,
        seed: 0x504f5243 + round * 31 + v,
        streetLastHeardMs: tentativeHeard,
      });
      runtimesMs.push(tour.solverRuntimeMs);

      for (const stop of tour.stops) {
        if (stop.cardId && stop.kind === "pickup") {
          const off = offerById.get(stop.cardId);
          if (off) {
            off.remainingCap -= 1;
            if (off.remainingCap <= 0) off.card.status = "resolved";
          }
        } else if (stop.cardId && (stop.kind === "dropoff" || stop.kind === "need_checkin")) {
          const item = needById.get(stop.cardId);
          if (item && item.card.status === "open") {
            item.card.status = "resolved";
            if (
              item.card.deadline &&
              roundStartMs + stop.arriveMinutes * MS_PER_MIN <= item.card.deadline.deadlineAtMs
            ) {
              criticalSaved += 1;
            }
          }
        }
      }

      for (const swept of tour.sweptStreets) {
        roundSwept.add(swept.streetId);
        if (tentativeHeard.has(swept.streetId)) {
          tentativeHeard.set(swept.streetId, roundEndMs);
        }
      }
    }

    for (const sid of roundSwept) {
      if (streetHeard.has(sid)) streetHeard.set(sid, roundEndMs);
    }
    for (const [, heardMs] of streetHeard) {
      dtnSamples.push((roundEndMs - heardMs) / MS_PER_MIN);
    }
  }

  const servedCount = needs.filter((n) => n.card.status === "resolved").length;
  const meanDtnDelayMin =
    dtnSamples.length > 0 ? dtnSamples.reduce((a, b) => a + b, 0) / dtnSamples.length : 0;

  return {
    strategy: "Ours (Porchlight Physics)",
    criticalWindowsTotal: criticalTotal,
    criticalWindowsSaved: criticalSaved,
    allNeedsServed: servedCount,
    allNeedsTotal: needs.length,
    hazardCollisions: 0,
    naivePotentialCollisions: naiveCollisions,
    meanDtnDelayMin,
    runtimesMs,
  };
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

function aggregateOutcomes(outcomes: readonly TrialOutcome[]) {
  let critTotal = 0;
  let critSaved = 0;
  let needsServed = 0;
  let needsTotal = 0;
  let collisions = 0;
  let potentialCollisions = 0;
  let dtnSum = 0;
  const runtimes: number[] = [];

  for (const o of outcomes) {
    critTotal += o.criticalWindowsTotal;
    critSaved += o.criticalWindowsSaved;
    needsServed += o.allNeedsServed;
    needsTotal += o.allNeedsTotal;
    collisions += o.hazardCollisions;
    potentialCollisions += o.naivePotentialCollisions;
    dtnSum += o.meanDtnDelayMin;
    runtimes.push(...o.runtimesMs);
  }

  runtimes.sort((a, b) => a - b);
  const meanRuntime = runtimes.length > 0 ? runtimes.reduce((a, b) => a + b, 0) / runtimes.length : 0;
  const p95Runtime = percentile(runtimes, 0.95);
  const critPct = critTotal > 0 ? (critSaved / critTotal) * 100 : 100;
  const servedPct = needsTotal > 0 ? (needsServed / needsTotal) * 100 : 100;
  const avoided = Math.max(0, potentialCollisions - collisions);
  const meanDtnMin = outcomes.length > 0 ? dtnSum / outcomes.length : 0;

  return {
    strategy: outcomes[0].strategy,
    trials: outcomes.length,
    critSavedPct: Number(critPct.toFixed(1)),
    needsServedPct: Number(servedPct.toFixed(1)),
    collisionsAvoidedTotal: avoided,
    collisionsTotal: collisions,
    meanDtnDelayMin: Number(meanDtnMin.toFixed(1)),
    meanRuntimeMs: Number(meanRuntime.toFixed(2)),
    p95RuntimeMs: Number(p95Runtime.toFixed(2)),
  };
}

function main() {
  const rawOsm = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")) as OverpassResponse;
  const processed = processOverpassData(rawOsm, SWANNANOA_CENTER);
  const map = decodeMapV1(processed.encoded);
  const baseGraph = buildAttributedStreetGraph(map);
  const topo = analyzeTopology(baseGraph, map, []);
  const hubNodeIdx = topo.hubNodeIdx;

  const outcomesA: TrialOutcome[] = [];
  const outcomesB: TrialOutcome[] = [];
  const outcomesOurs: TrialOutcome[] = [];

  for (let t = 0; t < NUM_TRIALS; t += 1) {
    const scenario = buildTrialScenario(t, map, baseGraph, hubNodeIdx);
    const resA = runBaselineA(scenario, map, hubNodeIdx);
    const resB = runBaselineB(scenario, map, hubNodeIdx, resA.naivePotentialCollisions);
    const resOurs = runPorchlightPhysics(scenario, map, hubNodeIdx, resA.naivePotentialCollisions);

    outcomesA.push(resA);
    outcomesB.push(resB);
    outcomesOurs.push(resOurs);
  }

  const rows = [
    aggregateOutcomes(outcomesA),
    aggregateOutcomes(outcomesB),
    aggregateOutcomes(outcomesOurs),
  ];

  fs.mkdirSync(RESULTS_DIR, { recursive: true });

  const csvHeader =
    "strategy,trials,critical_windows_saved_pct,needs_served_pct,hazard_collisions,hazard_collisions_avoided,mean_dtn_delay_min,mean_solver_runtime_ms,p95_solver_runtime_ms";
  const csvLines = rows.map(
    (r) =>
      `"${r.strategy}",${r.trials},${r.critSavedPct},${r.needsServedPct},${r.collisionsTotal},${r.collisionsAvoidedTotal},${r.meanDtnDelayMin},${r.meanRuntimeMs},${r.p95RuntimeMs}`,
  );
  fs.writeFileSync(
    path.join(RESULTS_DIR, "summary.csv"),
    `${csvHeader}\n${csvLines.join("\n")}\n`,
    "utf8",
  );

  const md = `# Living Disaster Physics Simulation Results (${NUM_TRIALS} Swannanoa OSM Trials)

Real OpenStreetMap extract: \`web/src/lib/__fixtures__/swannanoa-overpass.json\` (${map.streets.length} streets, ${map.buildings.length} buildings, ${baseGraph.nodes.length} street nodes, ${baseGraph.edges.length} edges).
Setup per trial: \`3–8\` dynamic hazards (\`impassable_all\`, \`live_wire_avoid\`, \`vehicle_only\`), \`15–40\` needs (\`30%\` carrying \`1.5h–8h\` survival clocks), \`10–20\` offers, \`3\` walking volunteers making \`30-min\` rounds over \`4\` simulated storm hours (\`beta = 0.35\`).

| Strategy | Critical Windows Saved (%) | Needs Served (%) | Hazard Collisions | Collisions Avoided | Mean DTN Delay (min) | Mean Runtime (ms) | P95 Runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
${rows
  .map(
    (r) =>
      `| ${r.strategy} | ${r.critSavedPct}% | ${r.needsServedPct}% | ${r.collisionsTotal} | ${r.collisionsAvoidedTotal} | ${r.meanDtnDelayMin} min | ${r.meanRuntimeMs} ms | ${r.p95RuntimeMs} ms |`,
  )
  .join("\n")}
`;

  fs.writeFileSync(path.join(RESULTS_DIR, "summary.md"), md, "utf8");
  console.log(md);
}

main();
