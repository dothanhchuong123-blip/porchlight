export const CATEGORIES = [
  "water",
  "food",
  "medical",
  "power",
  "shelter",
  "transport",
  "rescue",
  "supplies",
  "other",
] as const;

export type Category = (typeof CATEGORIES)[number];

export const KINDS = ["need", "offer", "info"] as const;
export type Kind = (typeof KINDS)[number];

export const URGENCIES = ["critical", "high", "normal"] as const;
export type Urgency = (typeof URGENCIES)[number];

export const CARD_STATUSES = ["open", "matched", "resolved"] as const;
export type CardStatus = (typeof CARD_STATUSES)[number];

export const AI_SOURCES = ["on_device", "cloud", "pending"] as const;
export type AiSource = (typeof AI_SOURCES)[number];

export type OnDeviceStatus =
  | "unsupported"
  | "unavailable"
  | "downloadable"
  | "downloading"
  | "available";

export type RouteTarget = "on_device" | "cloud" | "queue";

export type RouteCode =
  | "on_device_ready"
  | "long_note"
  | "language"
  | "on_device_unavailable"
  | "on_device_downloading"
  | "on_device_unsupported"
  | "offline_queued"
  | "simulated_offline_device"
  | "simulated_offline_queued"
  | "cloud_retry_invalid_output"
  | "cloud_error_queued";

export interface RouteDecision {
  route: RouteTarget;
  code: RouteCode;
  reason: string;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  accuracyM: number;
}

export interface BoardMeta {
  name: string;
  area: string | null;
  center: { lat: number; lng: number } | null;
  radiusM: number | null;
  mapVersion: number | null;
  streetNames: string[];
  source: string | null;
}

export interface StructuredCardDraft {
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  locationHint: string | null;
  street?: string | null;
  /** Exact phrase from the note this card came from. Client-only; drives the compose markup. */
  quote?: string | null;
}

export interface PostDoc {
  id: string;
  rawText: string;
  authorUid: string;
  authorName: string;
  aiSource: AiSource;
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number | null;
  modelVersion: string | null;
  cardCount: number;
  claimedBy: string | null;
  claimedAt: number | null;
  geo?: GeoPoint | null;
  clientCreatedAt: number;
  createdAtMs: number;
  hasPendingWrites: boolean;
}

export interface CardDoc {
  id: string;
  postId: string;
  rawText: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  locationHint: string | null;
  street?: string | null;
  geo?: GeoPoint | null;
  status: CardStatus;
  aiSource: "on_device" | "cloud";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number | null;
  modelVersion: string | null;
  authorUid: string;
  authorName: string;
  clientCreatedAt: number;
  createdAtMs: number;
  hasPendingWrites: boolean;
}

export interface OptimisticStructuringItem {
  tempId: string;
  rawText: string;
  routeTarget: "on_device" | "cloud";
  routeReason: string;
  status: "structuring" | "review";
  draftCount?: number;
  createdAtMs: number;
}

export type BoardFilter = "all" | "need" | "offer" | "info" | "critical";
