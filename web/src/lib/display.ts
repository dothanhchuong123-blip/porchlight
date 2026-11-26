import type { CardSignatureStatus } from "./cardCrypto";
import { formatRelativeTime, sortCards } from "./format";
import type { Placement } from "./placement";
import { evaluateSurvivalClock } from "./survivalClock";
import type {
  CardDoc,
  InputKind,
  Kind,
  PostDoc,
  ReadBy,
  ReviewDoc,
  ReviewOutcome,
  RouteCode,
  StructuredCardDraft,
  Urgency,
} from "./types";

export const NO_STREET_LABEL = "No street given";

export interface FoldedDuplicates {
  visible: CardDoc[];
  reportsByCardId: Map<string, CardDoc[]>;
}

/**
 * Folds cards whose `duplicateOf` points to an existing, non-resolved card into the original.
 * If the original card is missing (deleted) or resolved, the duplicate shows on its own again.
 */
export function foldDuplicates(cards: readonly CardDoc[]): FoldedDuplicates {
  const byId = new Map<string, CardDoc>();
  for (const card of cards) {
    byId.set(card.id, card);
  }

  function resolveActiveOriginal(card: CardDoc): CardDoc | null {
    const targetId = card.duplicateOf?.trim();
    if (!targetId || targetId === card.id) return null;
    const target = byId.get(targetId);
    if (!target || target.status === "resolved") return null;
    const parentId = target.duplicateOf?.trim();
    if (parentId && parentId !== target.id) {
      const parent = byId.get(parentId);
      if (parent && parent.status !== "resolved") return null;
    }
    return target;
  }

  const visible: CardDoc[] = [];
  const reportsByCardId = new Map<string, CardDoc[]>();

  for (const card of cards) {
    const original = resolveActiveOriginal(card);
    if (original) {
      const list = reportsByCardId.get(original.id);
      if (list) {
        list.push(card);
      } else {
        reportsByCardId.set(original.id, [card]);
      }
    } else {
      visible.push(card);
    }
  }

  for (const list of reportsByCardId.values()) {
    list.sort((a, b) => b.clientCreatedAt - a.clientCreatedAt);
  }

  return { visible, reportsByCardId };
}

const SMALL_STREET_WORDS = new Set(["of", "the", "and", "in", "on"]);

function toTitleCase(input: string): string {
  return input
    .split(/\s+/)
    .filter(Boolean)
    .map((word, idx) => {
      const lower = word.toLowerCase();
      if (idx > 0 && SMALL_STREET_WORDS.has(lower)) {
        return lower;
      }
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

/**
 * Extracts a normalized street heading from a free-text location hint.
 * Keeps the first street-like phrase before commas or landmark prepositions,
 * strips leading house numbers, and converts to Title Case.
 */
export function streetOf(locationHint: string | null | undefined): string {
  if (!locationHint) return NO_STREET_LABEL;
  const trimmed = locationHint.trim();
  if (!trimmed) return NO_STREET_LABEL;

  const beforeComma = trimmed.split(",")[0]?.trim() ?? "";
  const withoutClause = beforeComma.replace(/\s+(?:near|by|at)\b.*$/i, "").trim();
  const withoutNumber = withoutClause
    .replace(/^(?:(?:no\.?|#)\s*)?\d+[a-z]?(?:\s*[-–]\s*\d+[a-z]?)?\s+/i, "")
    .trim();

  if (!withoutNumber) return NO_STREET_LABEL;
  return toTitleCase(withoutNumber);
}

export interface StreetGroup {
  key: string;
  street: string;
  cards: CardDoc[];
  pendingPosts: PostDoc[];
}

const URGENCY_WEIGHT: Record<Urgency, number> = {
  critical: 0,
  high: 1,
  normal: 2,
};

function groupRank(group: StreetGroup): { urgency: number; newestMs: number } {
  let bestUrgency = 3;
  let newestMs = 0;

  for (const card of group.cards) {
    if (card.clientCreatedAt > newestMs) {
      newestMs = card.clientCreatedAt;
    }
    if (card.status !== "resolved") {
      bestUrgency = Math.min(bestUrgency, URGENCY_WEIGHT[card.urgency]);
    }
  }

  for (const post of group.pendingPosts) {
    if (post.clientCreatedAt > newestMs) {
      newestMs = post.clientCreatedAt;
    }
    bestUrgency = Math.min(bestUrgency, URGENCY_WEIGHT.normal);
  }

  return { urgency: bestUrgency, newestMs };
}

/**
 * Groups notices case-insensitively by normalized street name.
 * "No street given" always sorts last; other streets sort by highest open urgency, then newest.
 */
export function groupByStreet(
  cards: readonly CardDoc[],
  pendingPosts: readonly PostDoc[] = [],
): StreetGroup[] {
  const { visible } = foldDuplicates(cards);
  const buckets = new Map<string, StreetGroup>();

  function getOrCreate(streetName: string): StreetGroup {
    const key = streetName.toLowerCase();
    let group = buckets.get(key);
    if (!group) {
      group = { key, street: streetName, cards: [], pendingPosts: [] };
      buckets.set(key, group);
    }
    return group;
  }

  for (const card of visible) {
    getOrCreate(streetOf(card.locationHint)).cards.push(card);
  }

  for (const post of pendingPosts) {
    getOrCreate(NO_STREET_LABEL).pendingPosts.push(post);
  }

  const noStreetKey = NO_STREET_LABEL.toLowerCase();
  const groups = Array.from(buckets.values()).map((group) => ({
    ...group,
    cards: sortCards(group.cards),
    pendingPosts: [...group.pendingPosts].sort((a, b) => b.clientCreatedAt - a.clientCreatedAt),
  }));

  groups.sort((a, b) => {
    if (a.key === noStreetKey && b.key !== noStreetKey) return 1;
    if (b.key === noStreetKey && a.key !== noStreetKey) return -1;

    const rankA = groupRank(a);
    const rankB = groupRank(b);
    if (rankA.urgency !== rankB.urgency) return rankA.urgency - rankB.urgency;
    return rankB.newestMs - rankA.newestMs;
  });

  return groups;
}

export function formatGroupCounts(cards: readonly CardDoc[], pendingCount: number): string {
  const { visible } = foldDuplicates(cards);
  const needs = visible.filter((c) => c.kind === "need").length;
  const offers = visible.filter((c) => c.kind === "offer").length;
  const updates = visible.filter((c) => c.kind === "info").length;

  const parts: string[] = [];
  if (needs > 0) parts.push(`${needs} ${needs === 1 ? "need" : "needs"}`);
  if (offers > 0) parts.push(`${offers} ${offers === 1 ? "offer" : "offers"}`);
  if (updates > 0) parts.push(`${updates} ${updates === 1 ? "update" : "updates"}`);
  if (pendingCount > 0) parts.push(`${pendingCount} ${pendingCount === 1 ? "note" : "notes"}`);
  return parts.join(" · ");
}

export function shortenSummary(text: string, max = 40): string {
  const clean = text.trim();
  if (clean.length <= max) return clean;
  const slice = clean.slice(0, max - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(max * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

/**
 * Finds a relevant open/matched counterpart notice for a need or offer.
 * Prefers same-category matches, then power/medical pairing when explicitly marked matched.
 */
export function findPossibleMatch(
  card: CardDoc,
  allCards: readonly CardDoc[],
): CardDoc | null {
  if (card.status === "resolved" || card.kind === "info") return null;
  const { visible } = foldDuplicates(allCards);
  const targetKind: Kind = card.kind === "need" ? "offer" : "need";
  const candidates = visible.filter(
    (other) => other.id !== card.id && other.status !== "resolved" && other.kind === targetKind,
  );
  if (candidates.length === 0) return null;

  const sorted = sortCards(candidates);
  const sameCategory = sorted.find((c) => c.category === card.category);
  if (sameCategory) return sameCategory;

  if (card.status === "matched") {
    if (card.category === "medical") {
      const powerMatch = sorted.find((c) => c.category === "power");
      if (powerMatch) return powerMatch;
    }
    if (card.category === "power") {
      const medicalMatch = sorted.find((c) => c.category === "medical");
      if (medicalMatch) return medicalMatch;
    }
    return sorted[0] ?? null;
  }

  return null;
}

export interface BriefContent {
  lead?: string;
  text: string;
}

/**
 * Computes the deterministic local board brief shown in the dark bar above the board.
 */
export function computeBrief(cards: readonly CardDoc[]): BriefContent | null {
  const { visible } = foldDuplicates(cards);
  if (visible.length === 0) return null;

  const openCards = visible.filter((c) => c.status !== "resolved");
  const criticalNeeds = sortCards(
    openCards.filter((c) => c.kind === "need" && c.urgency === "critical"),
  );

  if (criticalNeeds.length > 0) {
    const first = criticalNeeds[0];
    const lead = `${criticalNeeds.length} critical ${criticalNeeds.length === 1 ? "need" : "needs"}.`;
    const firstSummary = first.summary.trim().replace(/\.+$/, "");
    let text = `${firstSummary}.`;

    const urgentNeeds = sortCards(
      openCards.filter((c) => c.kind === "need" && (c.urgency === "critical" || c.urgency === "high")),
    );
    for (const need of urgentNeeds) {
      const match = findPossibleMatch(need, openCards);
      if (match) {
        const street = streetOf(match.locationHint);
        const where = street === NO_STREET_LABEL ? "nearby" : `on ${street}`;
        text += ` A ${match.category} offer is ${where}.`;
        break;
      }
    }

    return { lead, text };
  }

  const openNeeds = openCards.filter((c) => c.kind === "need").length;
  const openOffers = openCards.filter((c) => c.kind === "offer").length;
  const streets = new Set(
    visible.map((c) => streetOf(c.locationHint)).filter((s) => s !== NO_STREET_LABEL),
  );
  const streetCount = Math.max(1, streets.size);

  return {
    text: `${openNeeds} open ${openNeeds === 1 ? "need" : "needs"} and ${openOffers} ${openOffers === 1 ? "offer" : "offers"} across ${streetCount} ${streetCount === 1 ? "street" : "streets"}.`,
  };
}

export type MarginTone = "critical" | "today" | "needs" | "go" | "calm";

export function getMarginBadge(
  card: Pick<StructuredCardDraft, "kind" | "urgency"> & { status?: CardDoc["status"] },
): { word: string; tone: MarginTone } {
  if (card.status === "resolved") {
    return { word: "Done", tone: "calm" };
  }
  if (card.kind === "offer") {
    return { word: "Can share", tone: "go" };
  }
  if (card.kind === "info") {
    return { word: "Update", tone: "calm" };
  }
  if (card.urgency === "critical") {
    return { word: "Needs help now", tone: "critical" };
  }
  if (card.urgency === "high") {
    return { word: "Needs help today", tone: "today" };
  }
  return { word: "Needs", tone: "needs" };
}

export function getKindVerb(kind: Kind): string {
  switch (kind) {
    case "need":
      return "Needs";
    case "offer":
      return "Can share";
    case "info":
      return "Update";
  }
}

export function formatCompactLatency(latencyMs: number | null): string | null {
  if (latencyMs === null || !Number.isFinite(latencyMs)) return null;
  if (latencyMs < 1000) return `${Math.round(latencyMs)} ms`;
  return `${(latencyMs / 1000).toFixed(1)} s`;
}

const QUEUED_ROUTE_CODES = new Set<RouteCode>([
  "offline_queued",
  "simulated_offline_queued",
  "cloud_error_queued",
]);

export interface PhotoProvenanceMeta {
  inputKind?: InputKind;
  readBy?: ReadBy;
}

export interface ProvenancePart {
  text: string;
  onDevice: boolean;
}

/**
 * Splits a card's provenance into typed vs photo segments with an explicit `onDevice` flag
 * so amber is applied strictly to work that ran on a user's device.
 */
export function getCardProvenanceParts(
  card: Pick<CardDoc, "aiSource" | "routeCode" | "latencyMs" | "authorUid" | "sortedByName"> & {
    authorName?: string;
    deferredFromOnDevice?: boolean;
  },
  viewerUid: string | null = null,
  reviewOutcome: ReviewOutcome | null = null,
  postMeta: PhotoProvenanceMeta | null = null,
): ProvenancePart[] {
  const neighborSorter = card.sortedByName?.trim() || null;

  if (card.deferredFromOnDevice || card.routeCode === "conformal_deferral") {
    return [{ text: "Uncertain on this phone · checked in the cloud", onDevice: false }];
  }

  if (postMeta?.inputKind === "photo") {
    const deviceLabel =
      neighborSorter ??
      (viewerUid !== null && card.authorUid === viewerUid
        ? "this phone"
        : card.authorName?.trim()
          ? `${card.authorName.trim()}'s phone`
          : "their phone");

    const cloudSortTail =
      card.routeCode === "cloud_retry_invalid_output"
        ? "sorted in the cloud (retry)"
        : QUEUED_ROUTE_CODES.has(card.routeCode)
          ? "saved offline and sorted in the cloud later"
          : "sorted in the cloud";

    const acceptedSuffix: ProvenancePart[] =
      reviewOutcome === "accepted"
        ? [{ text: ", corrected by the cloud", onDevice: false }]
        : [];

    if (postMeta.readBy === "on_device") {
      if (card.aiSource === "on_device") {
        return [
          { text: `read from a photo and sorted on ${deviceLabel}`, onDevice: true },
          ...acceptedSuffix,
        ];
      }
      return [
        { text: `read from a photo on ${deviceLabel}`, onDevice: true },
        { text: `, ${cloudSortTail}`, onDevice: false },
      ];
    }

    if (postMeta.readBy === "cloud") {
      if (card.aiSource === "on_device") {
        return [
          { text: "read from a photo in the cloud, ", onDevice: false },
          { text: `sorted on ${deviceLabel}`, onDevice: true },
          ...acceptedSuffix,
        ];
      }
      if (card.routeCode === "cloud_retry_invalid_output") {
        return [{ text: "read from a photo and sorted in the cloud (retry)", onDevice: false }];
      }
      if (QUEUED_ROUTE_CODES.has(card.routeCode)) {
        return [
          {
            text: "read from a photo in the cloud, saved offline and sorted in the cloud later",
            onDevice: false,
          },
        ];
      }
      return [{ text: "read from a photo and sorted in the cloud", onDevice: false }];
    }

    if (card.aiSource === "on_device") {
      return [
        { text: "from a photo, ", onDevice: false },
        { text: `sorted on ${deviceLabel}`, onDevice: true },
        ...acceptedSuffix,
      ];
    }
    return [{ text: `from a photo, ${cloudSortTail}`, onDevice: false }];
  }

  if (card.aiSource === "on_device") {
    const phone =
      neighborSorter ??
      (viewerUid !== null && card.authorUid === viewerUid ? "this phone" : "their phone");
    if (reviewOutcome === "accepted") {
      return [
        { text: `sorted on ${phone}`, onDevice: true },
        { text: ", corrected by the cloud", onDevice: false },
      ];
    }
    const compact = formatCompactLatency(card.latencyMs);
    return [
      {
        text: compact ? `sorted on ${phone} in ${compact}` : `sorted on ${phone}`,
        onDevice: true,
      },
    ];
  }
  if (card.routeCode === "cloud_retry_invalid_output") {
    return [{ text: "sorted in the cloud (retry)", onDevice: false }];
  }
  if (QUEUED_ROUTE_CODES.has(card.routeCode)) {
    return [{ text: "saved offline, sorted in the cloud later", onDevice: false }];
  }
  return [{ text: "sorted in the cloud", onDevice: false }];
}

/**
 * Short provenance line for a notice footnote. On-device work happened on the author's phone,
 * so other viewers read "their phone", never "this phone".
 */
export function getCardProvenance(
  card: Pick<CardDoc, "aiSource" | "routeCode" | "latencyMs" | "authorUid" | "sortedByName"> & {
    authorName?: string;
  },
  viewerUid: string | null = null,
  reviewOutcome: ReviewOutcome | null = null,
  postMeta: PhotoProvenanceMeta | null = null,
): string {
  return getCardProvenanceParts(card, viewerUid, reviewOutcome, postMeta)
    .map((part) => part.text)
    .join("");
}

export interface ReviewListLine {
  text: string;
  quote?: string;
  isCritical: boolean;
}

/**
 * Formats the quiet single-line second-opinion note shown under provenance in the list.
 * Returns null while claimed, failed, or after the author has accepted/dismissed the suggestion.
 */
export function formatReviewListLine(
  review: Pick<ReviewDoc, "state" | "changes" | "outcome"> | null | undefined,
): ReviewListLine | null {
  if (!review || review.state !== "done") return null;
  if (review.outcome === "accepted" || review.outcome === "dismissed") return null;

  if (review.changes.length === 0) {
    return { text: "The cloud agrees", isCritical: false };
  }

  const primary = review.changes.find((c) => c.field === "urgency") ?? review.changes[0];
  if (!primary) {
    return { text: "The cloud agrees", isCritical: false };
  }

  let suggestionLabel: string;
  if (primary.field === "peopleCount") {
    suggestionLabel = `${primary.cloud} ${primary.cloud === 1 ? "person" : "people"}`;
  } else if (primary.field === "street") {
    suggestionLabel = String(primary.cloud);
  } else {
    suggestionLabel = String(primary.cloud).toLowerCase();
  }

  const isCritical = primary.field === "urgency" && primary.cloud === "critical";
  return {
    text: isCritical
      ? "The cloud took a second look and thinks this is more urgent:"
      : `The cloud took a second look and suggests ${suggestionLabel}:`,
    quote: primary.quote,
    isCritical,
  };
}

/**
 * Formats the board-wide cloud review tally sentence:
 * "Cloud checked 7 phone sortings: agreed on 6."
 * Counts only `done` reviews and returns null when there are none.
 */
export function computeReviewTally(
  reviews:
    | Iterable<Pick<ReviewDoc, "state" | "changes">>
    | ReadonlyMap<string, Pick<ReviewDoc, "state" | "changes">>
    | null
    | undefined,
): string | null {
  if (!reviews) return null;
  const iterable: Iterable<Pick<ReviewDoc, "state" | "changes">> =
    "values" in reviews && typeof (reviews as ReadonlyMap<string, Pick<ReviewDoc, "state" | "changes">>).values === "function" && !(Array.isArray(reviews))
      ? (reviews as ReadonlyMap<string, Pick<ReviewDoc, "state" | "changes">>).values()
      : (reviews as Iterable<Pick<ReviewDoc, "state" | "changes">>);

  let checked = 0;
  let agreed = 0;
  for (const r of iterable) {
    if (r.state !== "done") continue;
    checked += 1;
    if (r.changes.length === 0) {
      agreed += 1;
    }
  }

  if (checked === 0) return null;
  const noun = checked === 1 ? "phone sorting" : "phone sortings";
  return `Cloud checked ${checked} ${noun}: agreed on ${agreed}.`;
}

const ROUTE_CODE_MESSAGES: Record<RouteCode, string> = {
  on_device_ready: "On-device sorting was ready",
  long_note: "Long note, handled in the cloud",
  language: "Language offline sorting doesn't support yet",
  on_device_unavailable: "Offline sorting isn't set up on this device",
  on_device_downloading: "Offline sorting was still downloading",
  on_device_unsupported: "This browser can't sort offline",
  offline_queued: "No signal and no offline sorting, so it was saved and sorted later",
  simulated_offline_queued: "No signal and no offline sorting, so it was saved and sorted later",
  simulated_offline_device: "No signal (simulated), so it was sorted on this phone",
  cloud_retry_invalid_output: "Phone's answer didn't check out, so we asked the cloud",
  cloud_error_queued: "Cloud didn't respond, so it was saved and retried later",
  neighbor_device: "Borrowed a nearby neighbor's phone to sort with no signal",
  remote_config_force_cloud: "Sent to the cloud automatically",
  conformal_deferral: "Phone wasn't sure enough, so the cloud stepped in",
};

export interface SortResultBanner {
  kicker: string;
  headline: string;
  tone: "phone" | "cloud" | "saved";
}

/**
 * Builds the unmistakable plain-language compose result banner shown right after sorting.
 */
export function formatSortResultBanner(params: {
  source: "on_device" | "cloud" | "saved";
  latencyMs?: number | null;
  routeCode?: RouteCode | null;
  offlineQueued?: boolean;
}): SortResultBanner {
  if (params.offlineQueued || params.source === "saved") {
    return {
      kicker: "SAVED ON PHONE",
      headline:
        "No signal and no on-device model. Saved on this phone; it will be sorted when signal returns.",
      tone: "saved",
    };
  }

  const compact = formatCompactLatency(params.latencyMs ?? null);
  const inTime = compact ? ` in ${compact}` : "";

  if (params.source === "on_device") {
    return {
      kicker: "ON THIS PHONE",
      headline: `Sorted on this phone${inTime}. Nothing left the device.`,
      tone: "phone",
    };
  }

  const code = params.routeCode ?? null;
  let why = "";
  if (code === "conformal_deferral") {
    why = " This phone wasn't sure, so the cloud stepped in.";
  } else if (
    code === "on_device_unavailable" ||
    code === "on_device_unsupported" ||
    code === "on_device_downloading"
  ) {
    why = " This phone can't sort offline yet.";
  } else if (code === "cloud_retry_invalid_output") {
    why = " This phone's check didn't hold, so the cloud stepped in.";
  } else if (code === "long_note") {
    why = " Long notes are handled in the cloud.";
  } else if (code === "language") {
    why = " Offline sorting doesn't support this language yet.";
  }

  return {
    kicker: "CLOUD",
    headline: `Sorted in the cloud${inTime}.${why}`,
    tone: "cloud",
  };
}

export interface CardSourceTag {
  label: string;
  tone: "phone" | "cloud" | "saved";
}

/**
 * Short scannable small-caps label for every card so origin never relies on border color alone.
 */
export function formatCardSourceTag(
  card: {
    aiSource: CardDoc["aiSource"] | "pending";
    authorUid?: string | null;
    sortedByName?: string | null;
  },
  viewerUid: string | null = null,
): CardSourceTag {
  if (card.aiSource === "pending") {
    return { label: "SAVED ON PHONE", tone: "saved" };
  }
  if (card.sortedByName?.trim()) {
    return { label: "NEIGHBOR'S PHONE", tone: "phone" };
  }
  if (card.aiSource === "on_device") {
    return {
      label: viewerUid && card.authorUid === viewerUid ? "ON THIS PHONE" : "ON A PHONE",
      tone: "phone",
    };
  }
  return { label: "CLOUD", tone: "cloud" };
}

/** Formats `"Maya"` as `"Maya's phone"` while keeping `"Ray's iPad"` intact. */
export function formatBorrowedDeviceLabel(sortedByName: string): string {
  const trimmed = sortedByName.trim();
  if (!trimmed) return "a neighbor's phone";
  if (/\b(?:phone|ipad|tablet|laptop|device|computer|mac)\b/i.test(trimmed) || /'s\s/i.test(trimmed)) {
    return trimmed;
  }
  return `${trimmed}'s phone`;
}

/**
 * Plain-language borrowed-phone provenance sentence for card details when sorted on another phone.
 */
export function formatBorrowedSortLine(
  card: Pick<CardDoc, "sortedByName" | "authorUid" | "relayedBy" | "relayHops">,
): string | null {
  const rawName = card.sortedByName?.trim();
  if (!rawName) return null;
  const deviceLabel = formatBorrowedDeviceLabel(rawName);
  const relayer = card.relayedBy?.trim() ?? "";
  const wasCarried = (relayer.length > 0 && relayer !== card.authorUid) || (card.relayHops ?? 0) > 0;
  return wasCarried
    ? `Sorted on ${deviceLabel}, carried here by hand.`
    : `Sorted on ${deviceLabel}.`;
}

export function humanizeRouteCode(routeCode: RouteCode): string {
  return ROUTE_CODE_MESSAGES[routeCode] ?? "Sorted in the cloud";
}

export interface MapHeaderStatus {
  lead: string;
  rest: string;
}

/**
 * Plain-English header status sentence for the night map (Section 7.4).
 * Uses only locally observed counts and sync timestamps; never invents phone/relay names.
 */
export function computeMapHeaderStatus(params: {
  cards: readonly CardDoc[];
  unplacedCount: number;
  lastSyncedLabel?: string | null;
  reviewTally?: string | null;
}): MapHeaderStatus {
  const { cards, unplacedCount, lastSyncedLabel, reviewTally } = params;
  const { visible } = foldDuplicates(cards);
  if (visible.length === 0) {
    return {
      lead: "",
      rest: "No posts yet. Post a need or an offer to light up your house.",
    };
  }

  const openCards = visible.filter((c) => c.status !== "resolved");
  const openNeeds = openCards.filter((c) => c.kind === "need");
  const criticalCount = openNeeds.filter((c) => c.urgency === "critical").length;
  const openOffers = openCards.filter((c) => c.kind === "offer").length;

  const lead =
    openNeeds.length > 0
      ? `${openNeeds.length} ${openNeeds.length === 1 ? "house" : "houses"} asking for help${criticalCount > 0 ? `, ${criticalCount} critical` : ""}.`
      : "No one is asking for help right now.";

  const restParts: string[] = [];
  if (openOffers > 0) {
    restParts.push(`${openOffers} offering.`);
  }
  if (lastSyncedLabel) {
    restParts.push(`Last synced ${lastSyncedLabel}.`);
  }
  if (unplacedCount > 0) {
    restParts.push(`${unplacedCount} ${unplacedCount === 1 ? "post" : "posts"} without a street.`);
  }
  if (reviewTally) {
    restParts.push(reviewTally);
  }

  return {
    lead,
    rest: restParts.join(" "),
  };
}

/**
 * Formats an honest place string matching the card's map placement precision.
 */
export function formatPlaceLabel(
  card: Pick<CardDoc, "locationHint" | "street">,
  placement: Placement | null | undefined,
  streetName: string | null,
): string {
  const fallbackStreet = streetOf(card.locationHint);
  const cardStreet = card.street?.trim() ? card.street.trim() : null;
  const labelStreet =
    streetName ?? cardStreet ?? (fallbackStreet !== NO_STREET_LABEL ? fallbackStreet : null);

  if (placement?.kind === "street") {
    return labelStreet ? `Somewhere on ${labelStreet}` : "Somewhere on this street";
  }
  if (placement?.kind === "house" && placement.precision === "estimated") {
    const base = card.locationHint ?? labelStreet ?? "This block";
    return `${base} · approximate location`;
  }
  if (placement?.kind === "house" && placement.precision === "gps" && !card.locationHint) {
    return labelStreet ? `Near ${labelStreet} (GPS)` : "GPS location";
  }
  if (placement?.kind === "house") {
    return card.locationHint ?? labelStreet ?? "Placed on map";
  }
  return card.locationHint ?? labelStreet ?? NO_STREET_LABEL;
}

export interface BoardTally {
  /** Unresolved needs after folding duplicate reports: one lit porch per household asking. */
  litPorches: number;
  /** Unresolved critical needs (open or matched), duplicates folded. */
  needHelpNow: number;
  /** Unresolved offers, duplicates folded. */
  canShare: number;
}

/**
 * The board headline numbers. iOS computes the same thing in
 * `DisplayHelpers.boardTally` (ios/Porchlight/Domain/DisplayHelpers.swift); keep them in sync.
 */
export function computeBoardTally(cards: readonly CardDoc[]): BoardTally {
  const { visible } = foldDuplicates(cards);
  const live = visible.filter((card) => card.status !== "resolved");
  return {
    litPorches: live.filter((card) => card.kind === "need").length,
    needHelpNow: live.filter((card) => card.kind === "need" && card.urgency === "critical").length,
    canShare: live.filter((card) => card.kind === "offer").length,
  };
}

export function formatCarriedBy(
  card: Pick<CardDoc, "authorUid" | "relayedBy" | "relayedByName">,
): string | null {
  const relayer = card.relayedBy?.trim();
  if (!relayer || relayer === card.authorUid) {
    return null;
  }
  const relayerName = card.relayedByName?.trim();
  return relayerName ? `Carried by ${relayerName}'s phone` : "Carried by a neighbor's phone";
}

/**
 * The place line on a draft or card: the house number from the neighbor's words plus the
 * official street name when the street was matched ("100 whitson" + "Whitson Avenue" ->
 * "100 Whitson Avenue"). Falls back to the neighbor's own words.
 */
export function formatPlace(locationHint: string | null | undefined, street: string | null | undefined): string | null {
  const hint = locationHint?.replace(/\s+/g, " ").trim() || null;
  const official = street?.trim() || null;
  if (!official) return hint;
  const houseNumber = hint?.match(/^(\d{1,6}[a-z]?)\b/i)?.[1] ?? null;
  return houseNumber ? `${houseNumber} ${official}` : official;
}

/**
 * Strips the internal `[Synced via zero-radio packet] ` wire prefix for primary UI display
 * without mutating stored or wire text.
 */
export function formatDisplayRawText(rawText: string): string {
  return rawText.replace(/^\[Synced via zero-radio packet\]\s*/i, "");
}

/**
 * Formats a clean place string for primary UI display without forbidden technical acronyms.
 */
export function formatDisplayPlaceLabel(
  card: Pick<CardDoc, "locationHint" | "street">,
  placement: Placement | null | undefined,
  streetName: string | null,
): string {
  return formatPlaceLabel(card, placement, streetName)
    .replace(/\s*\(GPS\)/g, "")
    .replace(/^GPS location$/, "Phone location");
}

export type RowFootnoteTone = "critical" | "device" | "cloud" | "muted" | "ink2";

export interface RowFootnote {
  text: string;
  tone: RowFootnoteTone;
  hasPendingSuffix: boolean;
}

export interface SelectRowFootnoteOptions {
  viewerUid?: string | null;
  post?: PhotoProvenanceMeta | null;
  extraReports?: readonly CardDoc[] | null;
  review?: ReviewDoc | null;
  nowMs?: number;
}

/**
 * R4 strict single-line row footnote priority:
 * 1. Clock -> 2. Road hazard -> 3. Second look -> 4. Existing provenance,
 * plus mandatory ` · Not sent yet` suffix whenever `card.hasPendingWrites === true`.
 */
export function selectRowFootnote(
  card: CardDoc,
  opts: SelectRowFootnoteOptions = {},
): RowFootnote {
  const nowMs = opts.nowMs ?? Date.now();
  const viewerUid = opts.viewerUid ?? null;

  let text = "";
  let tone: RowFootnoteTone = "muted";

  if (card.status !== "resolved" && card.deadline != null) {
    const clock = evaluateSurvivalClock(card, nowMs);
    if (clock.state !== "none" && clock.label) {
      text = clock.label;
      tone = clock.state === "imminent" || clock.state === "overdue" ? "critical" : "ink2";
    }
  }

  if (!text && card.status !== "resolved" && card.hazard != null) {
    switch (card.hazard.blockage) {
      case "impassable_all":
        text = "Road closed here";
        tone = "critical";
        break;
      case "live_wire_avoid":
        text = "Keep clear · live wire";
        tone = "critical";
        break;
      case "vehicle_only":
        text = "Foot only past here";
        tone = "ink2";
        break;
    }
  }

  if (!text) {
    if (card.deferredFromOnDevice) {
      text = "Phone unsure · asked the cloud";
      tone = "cloud";
    } else if (card.aiSource === "on_device") {
      const suggestion = formatReviewListLine(opts.review);
      if (suggestion && opts.review?.changes.length) {
        text = suggestion.quote ? `${suggestion.text} “${suggestion.quote}”` : suggestion.text;
        tone = "cloud";
      } else if (card.needsSecondCheck) {
        text = "Marked for a second look";
        tone = "device";
      }
    }
  }

  if (!text) {
    if (opts.extraReports && opts.extraReports.length > 0) {
      text = `Reported by ${1 + opts.extraReports.length} neighbors`;
      tone = "muted";
    } else if (opts.post?.inputKind === "photo") {
      text = `Copied from a paper note by ${card.authorName}`;
      tone = "muted";
    } else {
      const parts = getCardProvenanceParts(card, viewerUid, opts.review?.outcome ?? null, opts.post ?? null);
      const provText = parts.map((p) => p.text).join("");
      const authorLabel = viewerUid && card.authorUid === viewerUid ? "You" : card.authorName;
      if (card.hasPendingWrites && !provText) {
        text = "Not sent yet · saved on this phone";
        tone = "device";
        return { text, tone, hasPendingSuffix: true };
      }
      text = provText ? `${authorLabel} · ${provText}` : authorLabel;
      tone = parts.some((p) => p.onDevice) ? "device" : "muted";
    }
  }

  if (card.hasPendingWrites) {
    return {
      text: `${text} · Not sent yet`,
      tone,
      hasPendingSuffix: true,
    };
  }

  return {
    text,
    tone,
    hasPendingSuffix: false,
  };
}

export type ChainStepTone = "neutral" | "device" | "cloud" | "invalid";

export interface ChainStep {
  id: string;
  label: string;
  detail: string;
  tone: ChainStepTone;
}

export interface ChainOfHandsResult {
  steps: ChainStep[];
  compact: boolean;
  hasFailure: boolean;
}

export interface BuildChainOfHandsOptions {
  post?: PhotoProvenanceMeta | null;
  review?: ReviewDoc | null;
  sigStatus?: CardSignatureStatus | null;
  viewerUid?: string | null;
  nowMs?: number;
}

/**
 * R6 pure Chain of hands helper derived strictly from stored card/post/review/signature facts.
 */
export function buildChainOfHands(
  card: CardDoc,
  opts: BuildChainOfHandsOptions = {},
): ChainOfHandsResult {
  const nowMs = opts.nowMs ?? Date.now();
  const viewerUid = opts.viewerUid ?? null;
  const sigStatus = opts.sigStatus ?? null;
  const hasFailure = Boolean(sigStatus?.hasFailure);
  const steps: ChainStep[] = [];

  const rel = formatRelativeTime(card.clientCreatedAt, nowMs);
  const authorSigNote =
    sigStatus?.author === "verified"
      ? " · signed by the neighbor who wrote it"
      : sigStatus?.author === "invalid"
        ? " · signature did not match"
        : "";
  steps.push({
    id: "written",
    label: "Written",
    detail: `Written by ${card.authorName} · ${rel}${authorSigNote}`,
    tone: sigStatus?.author === "invalid" ? "invalid" : "neutral",
  });

  const relayer = card.relayedBy?.trim() ?? "";
  const relayedByName = card.relayedByName?.trim() ?? "";
  const hasRelay = (relayer.length > 0 && relayer !== card.authorUid) || ((card.relayHops ?? 0) > 0 && relayedByName.length > 0);
  if (hasRelay) {
    const hopNote = (card.relayHops ?? 0) > 1 ? ` · ${card.relayHops} hops` : "";
    const detail =
      relayedByName.startsWith("Carried")
        ? `${relayedByName}${hopNote}`
        : `Carried by ${relayedByName ? `${relayedByName}'s phone` : "a neighbor's phone"}${hopNote}`;
    steps.push({
      id: "carried",
      label: "Carried",
      detail,
      tone: "device",
    });
  }

  const sortedByName = card.sortedByName?.trim() ?? "";
  if (sortedByName) {
    const deviceLabel = formatBorrowedDeviceLabel(sortedByName);
    const sortSigNote =
      sigStatus?.sorter === "verified"
        ? " · signed & checked"
        : sigStatus?.sorter === "invalid"
          ? " · signature did not match"
          : "";
    steps.push({
      id: "sorted",
      label: "Sorted",
      detail: hasRelay
        ? `Sorted on ${deviceLabel}, carried here by hand${sortSigNote}`
        : `Sorted on ${deviceLabel}${sortSigNote}`,
      tone: sigStatus?.sorter === "invalid" ? "invalid" : "device",
    });
  } else if (card.deferredFromOnDevice) {
    steps.push({
      id: "sorted",
      label: "Sorted",
      detail: "Checked in the cloud (phone was unsure)",
      tone: "cloud",
    });
  } else if (card.aiSource === "on_device") {
    const who = viewerUid && card.authorUid === viewerUid ? "this phone" : `${card.authorName}'s phone`;
    steps.push({
      id: "sorted",
      label: "Sorted",
      detail: `Sorted on ${who}`,
      tone: "device",
    });
  } else {
    steps.push({
      id: "sorted",
      label: "Sorted",
      detail: "Sorted in the cloud",
      tone: "cloud",
    });
  }

  if (opts.review?.state === "done") {
    steps.push({
      id: "delivery",
      label: "Checked",
      detail: "Checked by cloud second look",
      tone: "cloud",
    });
  } else {
    steps.push({
      id: "delivery",
      label: "Board",
      detail: card.hasPendingWrites ? "Waiting on this phone to send" : "On shared board",
      tone: card.hasPendingWrites ? "device" : "neutral",
    });
  }

  const isRoutine =
    !hasRelay &&
    !sortedByName &&
    !card.deferredFromOnDevice &&
    opts.review?.state !== "done" &&
    !card.hasPendingWrites &&
    !hasFailure;

  if (isRoutine) {
    const routineSorted = steps[1]?.detail ?? "Sorted";
    const routineDelivery = steps[2]?.detail ?? "On shared board";
    return {
      steps: [
        steps[0],
        {
          id: "sorted_board",
          label: "Board",
          detail: `${routineSorted} · ${routineDelivery}`,
          tone: steps[1]?.tone ?? "neutral",
        },
      ],
      compact: true,
      hasFailure: false,
    };
  }

  return {
    steps,
    compact: steps.length <= 2 && !hasFailure,
    hasFailure,
  };
}
