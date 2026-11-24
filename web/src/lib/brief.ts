import { computeMatchRoute, type StreetGraph } from "../features/map/routing";
import { foldDuplicates, streetOf } from "./display";
import { sortCards } from "./format";
import { placeCard, type MapWithOptionalCenter } from "./placement";
import type { CardDoc } from "./types";
import { verifyQuote } from "./validator";

export const MAX_BRIEF_CARDS = 40;
export const MAX_BRIEF_HEADLINE = 120;
export const MAX_BRIEF_SUMMARY = 600;
export const MAX_MATCH_REASON = 100;
export const MAX_BRIEF_MATCHES = 6;

export interface ValidatedBriefMatch {
  needId: string;
  offerId: string;
  quoteNeed: string;
  quoteOffer: string;
  reason: string;
  distanceM: number | null;
}

export interface ValidatedSituationBrief {
  headline: string;
  text: string;
  postCount: number;
  matches: ValidatedBriefMatch[];
}

export function briefPairKey(needId: string, offerId: string): string {
  return `${needId}__${offerId}`;
}

function collapseAndClamp(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  const clean = raw.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

export function buildPairDistancesMap(
  cards: readonly CardDoc[],
  map: MapWithOptionalCenter | null,
  streetGraph: StreetGraph | null,
): Map<string, number> {
  const distances = new Map<string, number>();
  if (!map || !streetGraph) return distances;

  const { visible } = foldDuplicates(cards);
  const unresolved = sortCards(visible.filter((c) => c.status !== "resolved")).slice(
    0,
    MAX_BRIEF_CARDS,
  );
  const needs = unresolved.filter((c) => c.kind === "need");
  const offers = unresolved.filter((c) => c.kind === "offer");
  const placementCache = new Map(unresolved.map((c) => [c.id, placeCard(c, map)]));

  for (const need of needs) {
    const fromPlacement = placementCache.get(need.id);
    if (!fromPlacement || fromPlacement.kind === "unplaced") continue;
    for (const offer of offers) {
      const toPlacement = placementCache.get(offer.id);
      if (!toPlacement || toPlacement.kind === "unplaced") continue;
      const route = computeMatchRoute(fromPlacement, toPlacement, map, streetGraph);
      if (route) {
        distances.set(briefPairKey(need.id, offer.id), route.distanceM);
      }
    }
  }
  return distances;
}

export function buildSituationBriefPrompt(
  cards: readonly CardDoc[],
  opts?: {
    boardName?: string;
    pairDistancesM?: ReadonlyMap<string, number>;
  },
): string {
  const { visible } = foldDuplicates(cards);
  const unresolved = sortCards(visible.filter((c) => c.status !== "resolved")).slice(
    0,
    MAX_BRIEF_CARDS,
  );

  const lines = unresolved.map((c) => {
    const where = c.street || c.locationHint || streetOf(c.locationHint);
    const people = c.peopleCount ? ` | ${c.peopleCount} people` : "";
    return `[${c.id}] ${c.kind} | ${c.category} | ${c.urgency} | ${c.status} | ${where}${people} | ${c.authorName}: "${c.rawText.slice(0, 400)}"`;
  });

  const distanceLines: string[] = [];
  if (opts?.pairDistancesM && opts.pairDistancesM.size > 0) {
    const unresolvedSet = new Set(unresolved.map((c) => c.id));
    for (const [key, distM] of opts.pairDistancesM.entries()) {
      const [needId, offerId] = key.split("__");
      if (needId && offerId && unresolvedSet.has(needId) && unresolvedSet.has(offerId)) {
        distanceLines.push(`${needId} <-> ${offerId}: ${distM} m walk`);
        if (distanceLines.length >= 24) break;
      }
    }
  }

  const header = opts?.boardName ? `Board: ${opts.boardName}\n` : "";
  const distanceBlock =
    distanceLines.length > 0 ? `\n\nWalking distances:\n${distanceLines.join("\n")}` : "";

  return `${header}Unresolved notices (${unresolved.length}):\n${lines.join("\n")}${distanceBlock}`;
}

export function validateSituationBrief(
  rawJsonText: string,
  cards: readonly CardDoc[],
  pairDistancesM?: ReadonlyMap<string, number>,
): ValidatedSituationBrief | null {
  const trimmed = rawJsonText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  const headline = collapseAndClamp(obj.headline, MAX_BRIEF_HEADLINE);
  const text = collapseAndClamp(obj.summary, MAX_BRIEF_SUMMARY);
  if (!headline || !text) {
    return null;
  }

  const { visible } = foldDuplicates(cards);
  const unresolved = visible.filter((c) => c.status !== "resolved");
  const cardById = new Map(unresolved.map((c) => [c.id, c]));

  const matches: ValidatedBriefMatch[] = [];
  const seenPairs = new Set<string>();

  if (Array.isArray(obj.matches)) {
    for (const rawMatch of obj.matches) {
      if (matches.length >= MAX_BRIEF_MATCHES) break;
      if (typeof rawMatch !== "object" || rawMatch === null || Array.isArray(rawMatch)) {
        continue;
      }
      const m = rawMatch as Record<string, unknown>;
      const needId = typeof m.needId === "string" ? m.needId.trim() : "";
      const offerId = typeof m.offerId === "string" ? m.offerId.trim() : "";
      if (!needId || !offerId || needId === offerId) continue;

      const needCard = cardById.get(needId);
      const offerCard = cardById.get(offerId);
      if (!needCard || !offerCard) continue;
      if (needCard.kind !== "need" || offerCard.kind !== "offer") continue;

      const quoteNeed = verifyQuote(m.quoteNeed, needCard.rawText);
      const quoteOffer = verifyQuote(m.quoteOffer, offerCard.rawText);
      if (!quoteNeed || !quoteOffer) continue;

      const reason = collapseAndClamp(m.reason, MAX_MATCH_REASON);
      if (!reason) continue;

      const key = briefPairKey(needId, offerId);
      if (seenPairs.has(key)) continue;
      seenPairs.add(key);

      matches.push({
        needId,
        offerId,
        quoteNeed,
        quoteOffer,
        reason,
        distanceM: pairDistancesM?.get(key) ?? null,
      });
    }
  }

  return {
    headline,
    text,
    postCount: unresolved.length,
    matches,
  };
}
