import { parseAddress } from "./address";
import { NO_STREET_LABEL, streetOf } from "./display";
import { pointAlongStreet, type DecodedMap, type XY } from "./mapdata";
import { placeCard, type MapWithOptionalCenter, type Placement } from "./placement";
import type { CardDoc, GeoPoint, OnDeviceStatus, StructuredCardDraft } from "./types";
import { verifyQuote } from "./validator";

export const MAX_DUPLICATE_CANDIDATES = 4;
export const DUPLICATE_RADIUS_M = 80;
export const DUPLICATE_TIMEOUT_MS = 6000;

export interface DuplicateCandidateOptions {
  map?: MapWithOptionalCenter | null;
  geo?: GeoPoint | null;
}

export interface DuplicateMatch {
  sameAs: string;
  card: CardDoc;
  quote: string;
  aiSource: "on_device" | "cloud";
  latencyMs: number;
}

function getPlacementPoint(placement: Placement, map: DecodedMap): XY | null {
  if (placement.kind === "house") {
    return map.buildingById.get(placement.buildingId)?.centroid ?? null;
  }
  if (placement.kind === "street") {
    const street = map.streetById.get(placement.streetId);
    if (!street) return null;
    return pointAlongStreet(street, (placement.from + placement.to) * 0.5);
  }
  return null;
}

function cleanSnappedStreet(street: string | null | undefined): string | null {
  if (!street) return null;
  const trimmed = street.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Returns at most 4 existing open cards worth asking the model about:
 * - same kind, status not resolved, not itself a duplicate (duplicateOf empty)
 * - and a place in common: same snapped street (case-insensitive), or both placed
 *   within 80 m of each other, or neither has a place and the categories match
 * - ranked by same category first, then newest.
 */
export function findDuplicateCandidates(
  draft: StructuredCardDraft & { geo?: GeoPoint | null },
  cards: readonly CardDoc[],
  opts?: DuplicateCandidateOptions,
): CardDoc[] {
  const map = opts?.map ?? null;
  const draftGeo = draft.geo ?? opts?.geo ?? null;
  const draftStreet = cleanSnappedStreet(draft.street);
  const draftPlacement: Placement = map
    ? placeCard(
        { locationHint: draft.locationHint, street: draft.street, geo: draftGeo },
        map,
      )
    : { kind: "unplaced" };
  const draftPoint = map ? getPlacementPoint(draftPlacement, map) : null;
  const draftHasPlace =
    draftStreet !== null ||
    draftPlacement.kind !== "unplaced" ||
    (!map && (parseAddress(draft.locationHint).streetText !== null || Boolean(draftGeo)));

  const matched: CardDoc[] = [];

  for (const card of cards) {
    if (card.kind !== draft.kind) continue;
    if (card.status === "resolved") continue;
    if (card.duplicateOf && card.duplicateOf.trim().length > 0) continue;

    const cardStreet = cleanSnappedStreet(card.street);
    const sameStreet =
      draftStreet !== null && cardStreet !== null && draftStreet === cardStreet;

    const cardPlacement: Placement = map ? placeCard(card, map) : { kind: "unplaced" };
    const cardPoint = map ? getPlacementPoint(cardPlacement, map) : null;
    const within80m =
      draftPoint !== null &&
      cardPoint !== null &&
      Math.hypot(draftPoint[0] - cardPoint[0], draftPoint[1] - cardPoint[1]) <=
        DUPLICATE_RADIUS_M;

    const cardHasPlace =
      cardStreet !== null ||
      cardPlacement.kind !== "unplaced" ||
      (!map && (parseAddress(card.locationHint).streetText !== null || Boolean(card.geo)));

    const neitherHasPlaceAndSameCategory =
      !draftHasPlace && !cardHasPlace && card.category === draft.category;

    if (sameStreet || within80m || neitherHasPlaceAndSameCategory) {
      matched.push(card);
    }
  }

  matched.sort((a, b) => {
    const aSameCat = a.category === draft.category ? 0 : 1;
    const bSameCat = b.category === draft.category ? 0 : 1;
    if (aSameCat !== bSameCat) return aSameCat - bSameCat;
    return b.clientCreatedAt - a.clientCreatedAt;
  });

  return matched.slice(0, MAX_DUPLICATE_CANDIDATES);
}

export function buildDuplicatePrompt(
  rawText: string,
  candidates: readonly CardDoc[],
): string {
  const candidateLines = candidates.map((c) => {
    const street =
      c.street ??
      (streetOf(c.locationHint) !== NO_STREET_LABEL
        ? streetOf(c.locationHint)
        : "no street");
    return `${c.id}: ${c.summary} | ${street} | "${c.rawText}"`;
  });

  return `New note: "${rawText.slice(0, 2000)}"\n\nCandidates:\n${candidateLines.join("\n")}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates the model output for a duplicate check.
 * Drops the result if `sameAs` is not one of the candidate ids or `quote` fails `verifyQuote`.
 */
export function validateDuplicateResult(
  rawJsonText: string,
  rawText: string,
  candidates: readonly CardDoc[],
): { sameAs: string; card: CardDoc; quote: string } | null {
  const trimmed = rawJsonText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed)) return null;
  if (typeof parsed.sameAs !== "string") return null;

  const sameAs = parsed.sameAs.trim();
  if (!sameAs) return null;

  const matchedCard = candidates.find((c) => c.id === sameAs);
  if (!matchedCard) return null;

  const verifiedQuote = verifyQuote(parsed.quote, rawText);
  if (!verifiedQuote) return null;

  return {
    sameAs: matchedCard.id,
    card: matchedCard,
    quote: verifiedQuote,
  };
}

export type DuplicateModelRunner = (
  prompt: string,
  allowCloudFallback: boolean,
) => Promise<{ text: string; aiSource: "on_device" | "cloud" }>;

export interface CheckDuplicateParams {
  rawText: string;
  draft: StructuredCardDraft;
  cards: readonly CardDoc[];
  map?: MapWithOptionalCenter | null;
  geo?: GeoPoint | null;
  onDeviceStatus: OnDeviceStatus;
  isOnline: boolean;
  simulatedOffline?: boolean;
  timeoutMs?: number;
  runModel?: DuplicateModelRunner;
}

/**
 * Runs a PREFER_ON_DEVICE duplicate check for a single structured draft against up to 4 candidates.
 * Skips immediately with zero model calls when there are no candidates or when offline without Nano.
 */
export async function checkDuplicateForDraft(
  params: CheckDuplicateParams,
): Promise<DuplicateMatch | null> {
  const {
    rawText,
    draft,
    cards,
    map,
    geo,
    onDeviceStatus,
    isOnline,
    simulatedOffline = false,
    timeoutMs = DUPLICATE_TIMEOUT_MS,
    runModel,
  } = params;

  const effectiveOnline = isOnline && !simulatedOffline;
  if (!effectiveOnline && onDeviceStatus !== "available") {
    return null;
  }

  const candidates = findDuplicateCandidates(draft, cards, { map, geo });
  if (candidates.length === 0) {
    return null;
  }

  const prompt = buildDuplicatePrompt(rawText, candidates);
  const startedAtMs = performance.now();

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  try {
    const runner: DuplicateModelRunner =
      runModel ??
      (async (p, allowCloud) => {
        const { runDuplicateInference } = await import("./structurer");
        return runDuplicateInference(p, allowCloud);
      });

    const result = await Promise.race([
      runner(prompt, effectiveOnline),
      new Promise<null>((resolve) => {
        timeoutHandle = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);

    if (!result) {
      return null;
    }

    if (!effectiveOnline && result.aiSource !== "on_device") {
      return null;
    }

    const latencyMs = Math.max(1, Math.round(performance.now() - startedAtMs));
    const validated = validateDuplicateResult(result.text, rawText, candidates);
    if (!validated) {
      return null;
    }

    console.info(
      `[DuplicateCheck] matched ${validated.sameAs} in ${latencyMs} ms (${result.aiSource})`,
    );

    return {
      sameAs: validated.sameAs,
      card: validated.card,
      quote: validated.quote,
      aiSource: result.aiSource,
      latencyMs,
    };
  } catch {
    return null;
  } finally {
    if (timeoutHandle !== null) {
      clearTimeout(timeoutHandle);
    }
  }
}
