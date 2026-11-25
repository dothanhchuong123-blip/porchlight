import {
  getPlacementAnchor,
  runSingleSourceDijkstra,
  snapPassablePlacementNode,
  type AttributedStreetGraph,
  type PlacedHazardCard,
  type SingleSourceDijkstraResult,
} from "../features/map/hazardGraph.ts";
import type { DecodedMap, XY } from "./mapdata.ts";
import { computeSurvivalDecayScore } from "./survivalClock.ts";
import type { CardDoc, Category } from "./types.ts";

export const MAX_CAPACITATED_WALK_M = 600;
export const MAX_POWER_BRIDGE_WALK_M = 500;
export const MIN_POWER_GAP_M = 25;
export const MIN_MOBILITY_GAP_M = 250;
export const MAX_COMPOUND_TOTAL_WALK_M = 1500;

const POWER_BRIDGE_SUPPLIES_RE =
  /\b(cord|cords|cable|cables|inverter|gas|gasoline|fuel|canister|surge|splitter)\b/i;

const MOBILITY_BRIDGE_TRANSPORT_RE =
  /\b(truck|van|4wd|4x4|awd|atv|utv|boat|kayak|cart|wagon|wheelbarrow|hand\s*truck|trailer|suv)\b/i;

const MEDICAL_SUPPLIES_RE =
  /\b(oxygen|insulin|medical|first\s*aid|bandage|cooler|ice|battery|batteries|cord|cords|cable|cables|inverter|fuel|gas|gasoline|canister|surge|splitter|solar|charger|generator|heater|cpap)\b/i;

const POWER_SUPPLIES_RE =
  /\b(battery|batteries|cord|cords|cable|cables|inverter|fuel|gas|gasoline|canister|surge|splitter|solar|charger|generator|propane)\b/i;

export type SupplyChainKind = "capacitated" | "compound_chain";

export interface SupplyChainProposal {
  id: string;
  kind: SupplyChainKind;
  offerIds: string[];
  needIds: string[];
  totalWalkMeters: number;
  totalUrgencyScore: number;
  verifiedQuotesSummary: string[];
  reason: string;
}

interface SnappedOpenCard {
  item: PlacedHazardCard;
  nodeIdx: number;
  anchor: XY;
  anchorOffsetM: number;
}

/** Exact match compatibility matrix mirroring `MergeAdvisor.isCompatibleMatch` in Swift. */
export function isCompatibleMatch(need: Category, offer: Category): boolean {
  if (need === offer) return true;
  switch (need) {
    case "medical":
      return offer === "power" || offer === "transport" || offer === "supplies";
    case "power":
      return offer === "supplies";
    case "water":
    case "food":
      return offer === "supplies" || offer === "transport";
    case "shelter":
      return offer === "power" || offer === "supplies" || offer === "transport";
    case "rescue":
      return offer === "transport" || offer === "medical";
    case "supplies":
      return offer === "food" || offer === "water";
    case "transport":
    case "other":
      return false;
  }
}

function cardEquipmentText(card: CardDoc): string {
  return `${card.rawText} ${card.summary} ${card.supplyCapability?.item ?? ""}`;
}

export function isRelevantPair(need: CardDoc, offer: CardDoc): boolean {
  if (!isCompatibleMatch(need.category, offer.category)) return false;
  if (need.category === "medical" && offer.category === "supplies") {
    return MEDICAL_SUPPLIES_RE.test(cardEquipmentText(offer));
  }
  if (need.category === "power" && offer.category === "supplies") {
    return POWER_SUPPLIES_RE.test(cardEquipmentText(offer));
  }
  return true;
}

function quoteSnippet(card: CardDoc): string {
  if (card.supplyCapability?.quote) return card.supplyCapability.quote;
  if (card.deadline?.quote) return card.deadline.quote;
  if (card.hazard?.quote) return card.hazard.quote;
  return card.summary;
}

function getFootDistance(
  a: SnappedOpenCard,
  b: SnappedOpenCard,
  dijkstraCache: Map<number, SingleSourceDijkstraResult>,
  graph: AttributedStreetGraph,
): number {
  if (a.nodeIdx === b.nodeIdx) {
    return Math.hypot(a.anchor[0] - b.anchor[0], a.anchor[1] - b.anchor[1]);
  }
  let res = dijkstraCache.get(a.nodeIdx);
  if (!res) {
    res = runSingleSourceDijkstra(graph, a.nodeIdx, "foot");
    dijkstraCache.set(a.nodeIdx, res);
  }
  const graphDist = res.dist[b.nodeIdx];
  if (!Number.isFinite(graphDist)) {
    return Number.POSITIVE_INFINITY;
  }
  return graphDist + a.anchorOffsetM + b.anchorOffsetM;
}

function getVehicleBlockedBetween(
  a: SnappedOpenCard,
  b: SnappedOpenCard,
  vehicleCache: Map<number, SingleSourceDijkstraResult>,
  graph: AttributedStreetGraph,
): boolean {
  if (a.nodeIdx === b.nodeIdx) return false;
  let res = vehicleCache.get(a.nodeIdx);
  if (!res) {
    res = runSingleSourceDijkstra(graph, a.nodeIdx, "vehicle");
    vehicleCache.set(a.nodeIdx, res);
  }
  return !Number.isFinite(res.dist[b.nodeIdx]);
}

/**
 * Synthesizes 1-to-many capacitated allocations and 2-offer compound chains
 * (Power-Bridge & Mobility-Bridge) over open, non-duplicate cards on a
 * hazard-mutated `AttributedStreetGraph`.
 */
export function synthesizeSupplyChains(
  placedCards: readonly PlacedHazardCard[],
  map: DecodedMap,
  graph: AttributedStreetGraph,
  nowMs: number,
): SupplyChainProposal[] {
  if (graph.nodes.length === 0) return [];

  const openCards: SnappedOpenCard[] = [];
  for (const item of placedCards) {
    if (item.card.status !== "open") continue;
    if (item.card.duplicateOf && item.card.duplicateOf.trim().length > 0) continue;
    const anchor = getPlacementAnchor(item.placement, map);
    const nodeIdx = snapPassablePlacementNode(item.placement, map, graph, "foot");
    if (!anchor || nodeIdx === null) continue;
    const nodePt = graph.nodes[nodeIdx];
    openCards.push({
      item,
      nodeIdx,
      anchor,
      anchorOffsetM: Math.hypot(anchor[0] - nodePt[0], anchor[1] - nodePt[1]),
    });
  }

  const offers = openCards.filter((c) => c.item.card.kind === "offer");
  const needs = openCards.filter((c) => c.item.card.kind === "need");
  if (offers.length === 0 || needs.length === 0) return [];

  const footCache = new Map<number, SingleSourceDijkstraResult>();
  const vehicleCache = new Map<number, SingleSourceDijkstraResult>();
  const needUrgencyById = new Map<string, number>();
  for (const n of needs) {
    needUrgencyById.set(
      n.item.card.id,
      computeSurvivalDecayScore(
        n.item.card.urgency,
        n.item.card.deadline?.deadlineAtMs ?? null,
        nowMs,
        n.item.card.needsSecondCheck,
      ),
    );
  }

  const proposals: SupplyChainProposal[] = [];

  // 1. Capacitated 1-to-many allocation
  for (const offer of offers) {
    const cap = Math.max(1, offer.item.card.supplyCapability?.capacityCount ?? 1);
    const candidates: Array<{ need: SnappedOpenCard; dist: number; rank: number; urgency: number }> = [];

    for (const need of needs) {
      if (need.item.card.id === offer.item.card.id) continue;
      if (need.item.card.postId === offer.item.card.postId) continue;
      if (!isRelevantPair(need.item.card, offer.item.card)) continue;
      const dist = getFootDistance(offer, need, footCache, graph);
      if (!Number.isFinite(dist) || dist > MAX_CAPACITATED_WALK_M) continue;
      const urgency = needUrgencyById.get(need.item.card.id) ?? 2;
      const rank = urgency / (1 + dist / 200);
      candidates.push({ need, dist, rank, urgency });
    }

    if (candidates.length === 0) continue;

    candidates.sort((a, b) => {
      if (b.rank !== a.rank) return b.rank - a.rank;
      if (a.dist !== b.dist) return a.dist - b.dist;
      return a.need.item.card.id.localeCompare(b.need.item.card.id);
    });

    const chosen = candidates.slice(0, cap);
    const totalWalkMeters = Math.round(
      chosen.reduce((sum, entry) => sum + entry.dist, 0),
    );
    const totalUrgencyScore = chosen.reduce((sum, entry) => sum + entry.urgency, 0);
    const quotes = [
      quoteSnippet(offer.item.card),
      ...chosen.map((c) => quoteSnippet(c.need.item.card)),
    ];

    proposals.push({
      id: `cap-${offer.item.card.id}`,
      kind: "capacitated",
      offerIds: [offer.item.card.id],
      needIds: chosen.map((c) => c.need.item.card.id),
      totalWalkMeters,
      totalUrgencyScore,
      verifiedQuotesSummary: quotes,
      reason:
        chosen.length > 1
          ? `${offer.item.card.summary} (capacity ${cap}) can serve ${chosen.length} nearby needs (${totalWalkMeters} m total walk).`
          : `${offer.item.card.summary} matches ${chosen[0].need.item.card.summary} (${totalWalkMeters} m walk).`,
    });
  }

  // 2. 2-Offer Compound Chains
  const seenChainKeys = new Set<string>();

  for (const offerA of offers) {
    for (const offerB of offers) {
      if (offerA.item.card.id === offerB.item.card.id) continue;
      if (offerA.item.card.postId === offerB.item.card.postId) continue;

      const isPowerBridge =
        offerA.item.card.category === "power" &&
        offerB.item.card.category === "supplies" &&
        POWER_BRIDGE_SUPPLIES_RE.test(cardEquipmentText(offerB.item.card));

      const isMobilityBridge =
        (offerA.item.card.category === "water" ||
          offerA.item.card.category === "food" ||
          offerA.item.card.category === "supplies") &&
        offerB.item.card.category === "transport" &&
        MOBILITY_BRIDGE_TRANSPORT_RE.test(cardEquipmentText(offerB.item.card));

      if (!isPowerBridge && !isMobilityBridge) continue;

      const distAB = getFootDistance(offerA, offerB, footCache, graph);
      if (!Number.isFinite(distAB)) continue;

      for (const needC of needs) {
        if (
          needC.item.card.postId === offerA.item.card.postId ||
          needC.item.card.postId === offerB.item.card.postId
        ) {
          continue;
        }

        const catC = needC.item.card.category;
        if (isPowerBridge && catC !== "medical" && catC !== "power" && catC !== "shelter") {
          continue;
        }
        if (isMobilityBridge && catC !== "water" && catC !== "food" && catC !== "medical") {
          continue;
        }

        const distAC = getFootDistance(offerA, needC, footCache, graph);
        const distBC = getFootDistance(offerB, needC, footCache, graph);
        if (!Number.isFinite(distAC) || !Number.isFinite(distBC)) continue;

        if (isPowerBridge) {
          if (distAC <= MIN_POWER_GAP_M || distBC > MAX_POWER_BRIDGE_WALK_M) continue;
        } else {
          const vehicleBlocked = getVehicleBlockedBetween(offerA, needC, vehicleCache, graph);
          if (distAC <= MIN_MOBILITY_GAP_M && !vehicleBlocked) continue;
        }

        const totalWalk = Math.round(Math.min(distAB + distBC, distAB + distAC));
        if (totalWalk > MAX_COMPOUND_TOTAL_WALK_M) continue;

        const key = `${offerA.item.card.id}+${offerB.item.card.id}->${needC.item.card.id}`;
        if (seenChainKeys.has(key)) continue;
        seenChainKeys.add(key);

        const urgency = needUrgencyById.get(needC.item.card.id) ?? 2;
        const bridgeKindLabel = isPowerBridge ? "power-bridge" : "mobility-bridge";

        proposals.push({
          id: `chain-${offerA.item.card.id}-${offerB.item.card.id}-${needC.item.card.id}`,
          kind: "compound_chain",
          offerIds: [offerA.item.card.id, offerB.item.card.id],
          needIds: [needC.item.card.id],
          totalWalkMeters: totalWalk,
          totalUrgencyScore: urgency,
          verifiedQuotesSummary: [
            quoteSnippet(offerA.item.card),
            quoteSnippet(offerB.item.card),
            quoteSnippet(needC.item.card),
          ],
          reason: `2-offer ${bridgeKindLabel}: ${offerA.item.card.summary} + ${offerB.item.card.summary} -> ${needC.item.card.summary} (${totalWalk} m walk).`,
        });
      }
    }
  }

  proposals.sort((a, b) => {
    const aScore = a.totalUrgencyScore * (a.kind === "compound_chain" ? 1.1 : 1.0) + a.needIds.length * 2;
    const bScore = b.totalUrgencyScore * (b.kind === "compound_chain" ? 1.1 : 1.0) + b.needIds.length * 2;
    if (bScore !== aScore) return bScore - aScore;
    return a.totalWalkMeters - b.totalWalkMeters;
  });

  return proposals;
}
