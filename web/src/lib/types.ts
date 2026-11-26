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

export const INPUT_KINDS = ["typed", "photo"] as const;
export type InputKind = (typeof INPUT_KINDS)[number];
export type ReadBy = "on_device" | "cloud" | null;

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
  | "cloud_error_queued"
  | "neighbor_device"
  | "remote_config_force_cloud"
  | "conformal_deferral";

export const CARD_HAZARD_BLOCKAGES = [
  "vehicle_only",
  "impassable_all",
  "live_wire_avoid",
] as const;
export type CardHazardBlockage = (typeof CARD_HAZARD_BLOCKAGES)[number];

export interface CardHazard {
  blockage: CardHazardBlockage;
  quote: string;
}

export interface CardDeadline {
  hoursRemaining: number;
  deadlineAtMs: number;
  resourceLabel: string;
  quote: string;
}

export interface CardSupplyCapability {
  item: string;
  capacityCount: number;
  quote: string;
}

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
  isDemo?: boolean;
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
  /** ID of an existing card this draft duplicates, if confirmed by the author. */
  duplicateOf?: string | null;
  conformalScore?: number | null;
  conformalThreshold?: number | null;
  needsSecondCheck?: boolean;
  deferredFromOnDevice?: boolean;
  calibrationProfileVersion?: number | null;
  hazard?: CardHazard | null;
  deadline?: CardDeadline | null;
  supplyCapability?: CardSupplyCapability | null;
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
  inputKind?: InputKind;
  readBy?: ReadBy;
  geo?: GeoPoint | null;
  clientCreatedAt: number;
  createdAtMs: number;
  hasPendingWrites: boolean;
  sortedByName?: string | null;
  sortedByKey?: string | null;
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
  duplicateOf?: string | null;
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
  authorKey?: string | null;
  sig?: string | null;
  relayedBy?: string | null;
  relayedByName?: string | null;
  relayHops?: number | null;
  statusUpdatedAt?: number | null;
  sortedByName?: string | null;
  sortedByKey?: string | null;
  sortedBySig?: string | null;
  conformalScore?: number | null;
  conformalThreshold?: number | null;
  needsSecondCheck?: boolean;
  deferredFromOnDevice?: boolean;
  calibrationProfileVersion?: number | null;
  hazard?: CardHazard | null;
  deadline?: CardDeadline | null;
  supplyCapability?: CardSupplyCapability | null;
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

export const REVIEW_FIELDS = ["kind", "category", "urgency", "peopleCount", "street"] as const;
export type ReviewField = (typeof REVIEW_FIELDS)[number];

export const REVIEW_STATES = ["claimed", "done", "failed"] as const;
export type ReviewState = (typeof REVIEW_STATES)[number];

export const REVIEW_OUTCOMES = ["accepted", "dismissed"] as const;
export type ReviewOutcome = (typeof REVIEW_OUTCOMES)[number];

export interface ReviewChange {
  field: ReviewField;
  phone: string | number | null;
  cloud: string | number | null;
  quote: string;
}

export interface ReviewDoc {
  cardId: string;
  state: ReviewState;
  claimedBy: string;
  claimedAt: number;
  attempts?: number;
  model: string | null;
  agreed: ReviewField[];
  changes: ReviewChange[];
  reviewedAt: number | null;
  outcome: ReviewOutcome | null;
}

export type MatchStatus = "suggested" | "accepted" | "dismissed";

export interface BriefDoc {
  id: string;
  headline: string;
  text: string;
  postCount: number;
  model: string;
  latencyMs: number | null;
  createdBy: string;
  clientCreatedAt: number;
}

export interface MatchDoc {
  id: string;
  briefId: string;
  needId: string;
  offerId: string;
  reason: string;
  quoteNeed: string;
  quoteOffer: string;
  distanceM: number | null;
  status: MatchStatus;
  model: string;
  createdBy: string;
  clientCreatedAt: number;
}

export const MODEL_FAMILIES = ["apple-foundation-models", "gemini-nano"] as const;
export type ModelFamily = (typeof MODEL_FAMILIES)[number];

export interface DistilledPatch {
  patternLabel: string;
  syntheticExampleInput: string;
  expectedKind: Kind;
  expectedCategory: Category;
  expectedUrgency: Urgency;
  rationale: string;
}

export interface CalibrationProfileDoc {
  modelFamily: ModelFamily;
  version: number;
  targetAlpha: number;
  threshold: number;
  sampleCount: number;
  isWarmStart: boolean;
  empiricalRisk: number;
  onDeviceCoverage: number;
  criticalRecall: number | null;
  patches: DistilledPatch[];
  updatedAtMs: number;
  signerUid: string;
  signerKey: string;
  sig: string;
}

export const CALIBRATION_CLAIM_STATES = ["claimed", "done", "failed"] as const;
export type CalibrationClaimState = (typeof CALIBRATION_CLAIM_STATES)[number];

export interface CalibrationClaimDoc {
  modelFamily: ModelFamily;
  claimedBy: string;
  claimedAt: number;
  state: CalibrationClaimState;
}
