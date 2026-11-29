import {
  collection,
  disableNetwork,
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from "firebase/firestore";
import { signCardPayload } from "./cardCrypto";
import { verifyCalibrationProfileSignature } from "./conformal";
import { canClaimDistillationLease } from "./distiller";
import { db } from "./firebase";
import { formatBoardName } from "./format";
import { decodeMapV1, type DecodedMap, type EncodedMapV1 } from "./mapdata";
import type { PendingQueueStore } from "./pendingQueue";
import {
  canClaimReview,
  type CalibrationDistillationStore,
  type ReviewStore,
} from "./review";
import {
  AI_SOURCES,
  CALIBRATION_CLAIM_STATES,
  CARD_HAZARD_BLOCKAGES,
  CARD_STATUSES,
  CATEGORIES,
  KINDS,
  MODEL_FAMILIES,
  REVIEW_FIELDS,
  REVIEW_OUTCOMES,
  REVIEW_STATES,
  URGENCIES,
  type AiSource,
  type BoardMeta,
  type BriefDoc,
  type CalibrationClaimDoc,
  type CalibrationClaimState,
  type CalibrationProfileDoc,
  type CardDeadline,
  type CardDoc,
  type CardHazard,
  type CardHazardBlockage,
  type CardStatus,
  type CardSupplyCapability,
  type Category,
  type DistilledPatch,
  type GeoPoint,
  type InputKind,
  type Kind,
  type MatchDoc,
  type MatchStatus,
  type ModelFamily,
  type PostDoc,
  type ReadBy,
  type ReviewChange,
  type ReviewDoc,
  type ReviewField,
  type ReviewOutcome,
  type ReviewState,
  type RouteCode,
  type StructuredCardDraft,
  type Urgency,
} from "./types";
import type { Ed25519KeyIdentity } from "./zeroRadioLending";

const ONLINE_ACK_TIMEOUT_MS = 4000;

/**
 * Firestore write promises resolve only after backend confirmation, so offline writes
 * stay pending in IndexedDB even though local cache and onSnapshot update immediately.
 * When offline we let the write queue in background; when online we race against a short
 * timeout so permission errors surface immediately without hanging on sudden signal loss.
 */
async function commitOfflineSafe(
  writePromise: Promise<void>,
  isOffline: boolean,
  onDeferredError?: (err: unknown) => void,
): Promise<void> {
  if (isOffline) {
    void writePromise.catch((err) => {
      onDeferredError?.(err);
    });
    return;
  }

  let settled = false;
  await Promise.race([
    writePromise
      .then(() => {
        settled = true;
      })
      .catch((err) => {
        settled = true;
        throw err;
      }),
    new Promise<void>((resolve) => {
      setTimeout(() => {
        if (!settled) {
          void writePromise.catch((err) => {
            onDeferredError?.(err);
          });
        }
        resolve();
      }, ONLINE_ACK_TIMEOUT_MS);
    }),
  ]);
}

function readTimestampMs(rawCreatedAt: unknown, fallbackMs: number): number {
  if (rawCreatedAt instanceof Timestamp) {
    return rawCreatedAt.toMillis();
  }
  if (
    typeof rawCreatedAt === "object" &&
    rawCreatedAt !== null &&
    "toMillis" in rawCreatedAt &&
    typeof (rawCreatedAt as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (rawCreatedAt as { toMillis(): number }).toMillis();
  }
  return fallbackMs;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asKind(value: unknown): Kind {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value)
    ? (value as Kind)
    : "info";
}

function asCategory(value: unknown): Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value)
    ? (value as Category)
    : "other";
}

function asUrgency(value: unknown): Urgency {
  return typeof value === "string" && (URGENCIES as readonly string[]).includes(value)
    ? (value as Urgency)
    : "normal";
}

function asStatus(value: unknown): CardStatus {
  return typeof value === "string" && (CARD_STATUSES as readonly string[]).includes(value)
    ? (value as CardStatus)
    : "open";
}

function asAiSource(value: unknown): AiSource {
  return typeof value === "string" && (AI_SOURCES as readonly string[]).includes(value)
    ? (value as AiSource)
    : "cloud";
}

function asRouteCode(value: unknown): RouteCode {
  return typeof value === "string" && value.length > 0
    ? (value as RouteCode)
    : "on_device_unavailable";
}

function asInputKind(value: unknown): InputKind {
  return value === "photo" ? "photo" : "typed";
}

function asReadBy(value: unknown): ReadBy {
  return value === "on_device" || value === "cloud" ? value : null;
}

function parseGeo(value: unknown): GeoPoint | null {
  if (typeof value !== "object" || value === null) return null;
  const g = value as Record<string, unknown>;
  if (
    typeof g.lat === "number" &&
    Number.isFinite(g.lat) &&
    g.lat >= -90 &&
    g.lat <= 90 &&
    typeof g.lng === "number" &&
    Number.isFinite(g.lng) &&
    g.lng >= -180 &&
    g.lng <= 180 &&
    typeof g.accuracyM === "number" &&
    Number.isFinite(g.accuracyM) &&
    g.accuracyM >= 0 &&
    g.accuracyM <= 5000
  ) {
    return { lat: g.lat, lng: g.lng, accuracyM: g.accuracyM };
  }
  return null;
}

function parseCenter(value: unknown): { lat: number; lng: number } | null {
  if (typeof value !== "object" || value === null) return null;
  const c = value as Record<string, unknown>;
  if (
    typeof c.lat === "number" &&
    Number.isFinite(c.lat) &&
    c.lat >= -90 &&
    c.lat <= 90 &&
    typeof c.lng === "number" &&
    Number.isFinite(c.lng) &&
    c.lng >= -180 &&
    c.lng <= 180
  ) {
    return { lat: c.lat, lng: c.lng };
  }
  return null;
}

function parseStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function parseUnitIntervalNumber(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value >= 0 && value <= 1 ? value : null;
}

function parseCalibrationProfileVersion(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  return value >= 0 && value <= 1_000_000 ? value : null;
}

function parseHazard(value: unknown): CardHazard | null {
  if (typeof value !== "object" || value === null) return null;
  const h = value as Record<string, unknown>;
  if (
    typeof h.blockage === "string" &&
    (CARD_HAZARD_BLOCKAGES as readonly string[]).includes(h.blockage) &&
    typeof h.quote === "string" &&
    h.quote.length >= 3 &&
    h.quote.length <= 120
  ) {
    return { blockage: h.blockage as CardHazardBlockage, quote: h.quote };
  }
  return null;
}

function parseDeadline(value: unknown): CardDeadline | null {
  if (typeof value !== "object" || value === null) return null;
  const d = value as Record<string, unknown>;
  if (
    typeof d.hoursRemaining === "number" &&
    Number.isFinite(d.hoursRemaining) &&
    d.hoursRemaining >= 0.1 &&
    d.hoursRemaining <= 720 &&
    typeof d.deadlineAtMs === "number" &&
    Number.isFinite(d.deadlineAtMs) &&
    d.deadlineAtMs >= 0 &&
    typeof d.resourceLabel === "string" &&
    d.resourceLabel.length >= 1 &&
    d.resourceLabel.length <= 40 &&
    typeof d.quote === "string" &&
    d.quote.length >= 3 &&
    d.quote.length <= 120
  ) {
    return {
      hoursRemaining: d.hoursRemaining,
      deadlineAtMs: d.deadlineAtMs,
      resourceLabel: d.resourceLabel,
      quote: d.quote,
    };
  }
  return null;
}

function parseSupplyCapability(value: unknown): CardSupplyCapability | null {
  if (typeof value !== "object" || value === null) return null;
  const s = value as Record<string, unknown>;
  if (
    typeof s.item === "string" &&
    s.item.length >= 1 &&
    s.item.length <= 40 &&
    typeof s.capacityCount === "number" &&
    Number.isInteger(s.capacityCount) &&
    s.capacityCount >= 1 &&
    s.capacityCount <= 500 &&
    typeof s.quote === "string" &&
    s.quote.length >= 3 &&
    s.quote.length <= 120
  ) {
    return {
      item: s.item,
      capacityCount: s.capacityCount,
      quote: s.quote,
    };
  }
  return null;
}

export function parsePostDoc(
  id: string,
  data: Record<string, unknown>,
  hasPendingWrites: boolean,
): PostDoc {
  const clientCreatedAt =
    typeof data.clientCreatedAt === "number" && Number.isFinite(data.clientCreatedAt)
      ? data.clientCreatedAt
      : Date.now();
  return {
    id,
    rawText: asString(data.rawText),
    authorUid: asString(data.authorUid),
    authorName: asString(data.authorName, "Neighbor"),
    aiSource: asAiSource(data.aiSource),
    routeCode: asRouteCode(data.routeCode),
    routeReason: asString(data.routeReason),
    fallbackReason: asNullableString(data.fallbackReason),
    latencyMs: asNullableNumber(data.latencyMs),
    modelVersion: asNullableString(data.modelVersion),
    cardCount:
      typeof data.cardCount === "number" && Number.isFinite(data.cardCount) ? data.cardCount : 0,
    claimedBy: asNullableString(data.claimedBy),
    claimedAt: asNullableNumber(data.claimedAt),
    inputKind: asInputKind(data.inputKind),
    readBy: asReadBy(data.readBy),
    geo: parseGeo(data.geo),
    clientCreatedAt,
    createdAtMs: readTimestampMs(data.createdAt, clientCreatedAt),
    hasPendingWrites,
    sortedByName: asNullableString(data.sortedByName),
    sortedByKey: asNullableString(data.sortedByKey),
  };
}

export function parseCardDoc(
  id: string,
  data: Record<string, unknown>,
  hasPendingWrites: boolean,
): CardDoc {
  const clientCreatedAt =
    typeof data.clientCreatedAt === "number" && Number.isFinite(data.clientCreatedAt)
      ? data.clientCreatedAt
      : Date.now();
  const rawAi = asAiSource(data.aiSource);
  const rawRelayHops = asNullableNumber(data.relayHops);
  const relayHops =
    rawRelayHops !== null && Number.isInteger(rawRelayHops) && rawRelayHops >= 0
      ? rawRelayHops
      : null;
  return {
    id,
    postId: asString(data.postId),
    rawText: asString(data.rawText),
    kind: asKind(data.kind),
    category: asCategory(data.category),
    urgency: asUrgency(data.urgency),
    summary: asString(data.summary),
    peopleCount: asNullableNumber(data.peopleCount),
    locationHint: asNullableString(data.locationHint),
    street: asNullableString(data.street),
    duplicateOf: asNullableString(data.duplicateOf),
    geo: parseGeo(data.geo),
    status: asStatus(data.status),
    aiSource: rawAi === "on_device" ? "on_device" : "cloud",
    routeCode: asRouteCode(data.routeCode),
    routeReason: asString(data.routeReason),
    fallbackReason: asNullableString(data.fallbackReason),
    latencyMs: asNullableNumber(data.latencyMs),
    modelVersion: asNullableString(data.modelVersion),
    authorUid: asString(data.authorUid),
    authorName: asString(data.authorName, "Neighbor"),
    clientCreatedAt,
    createdAtMs: readTimestampMs(data.createdAt, clientCreatedAt),
    hasPendingWrites,
    authorKey: asNullableString(data.authorKey),
    sig: asNullableString(data.sig),
    relayedBy: asNullableString(data.relayedBy),
    relayedByName: asNullableString(data.relayedByName),
    relayHops,
    statusUpdatedAt: asNullableNumber(data.statusUpdatedAt),
    sortedByName: asNullableString(data.sortedByName),
    sortedByKey: asNullableString(data.sortedByKey),
    sortedBySig: asNullableString(data.sortedBySig),
    conformalScore: parseUnitIntervalNumber(data.conformalScore),
    conformalThreshold: parseUnitIntervalNumber(data.conformalThreshold),
    needsSecondCheck: data.needsSecondCheck === true,
    deferredFromOnDevice: data.deferredFromOnDevice === true,
    calibrationProfileVersion: parseCalibrationProfileVersion(data.calibrationProfileVersion),
    hazard: parseHazard(data.hazard),
    deadline: parseDeadline(data.deadline),
    supplyCapability: parseSupplyCapability(data.supplyCapability),
  };
}

export async function ensureBoardDoc(boardId: string, isOffline: boolean): Promise<void> {
  if (isOffline) return;
  const boardRef = doc(db, "boards", boardId);
  try {
    const snap = await getDoc(boardRef);
    if (!snap.exists()) {
      const displayName = formatBoardName(boardId);
      await setDoc(boardRef, {
        name: displayName,
        area: displayName,
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Board creation is best-effort when offline or before rules settle.
  }
}

export function subscribeBoardMeta(
  boardId: string,
  onMeta: (meta: BoardMeta) => void,
): Unsubscribe {
  const fallbackName = formatBoardName(boardId);
  const emptyMeta: BoardMeta = {
    name: fallbackName,
    area: null,
    center: null,
    radiusM: null,
    mapVersion: null,
    streetNames: [],
    source: null,
    isDemo: false,
  };
  return onSnapshot(
    doc(db, "boards", boardId),
    (snap) => {
      if (!snap.exists()) {
        onMeta(emptyMeta);
        return;
      }
      const data = snap.data();
      onMeta({
        name: asString(data.name, fallbackName),
        area: asNullableString(data.area),
        center: parseCenter(data.center),
        radiusM: asNullableNumber(data.radiusM),
        mapVersion: asNullableNumber(data.mapVersion),
        streetNames: parseStringArray(data.streetNames),
        source: asNullableString(data.source),
        isDemo: data.isDemo === true,
      });
    },
    () => {
      onMeta(emptyMeta);
    },
  );
}

const sessionMapCache = new Map<string, DecodedMap | null>();
const sessionMapInflights = new Map<string, Promise<DecodedMap | null>>();

function isEncodedMapV1(data: unknown): data is EncodedMapV1 {
  if (typeof data !== "object" || data === null) return false;
  const obj = data as Record<string, unknown>;
  return (
    Array.isArray(obj.streets) &&
    Array.isArray(obj.buildings) &&
    Array.isArray(obj.addresses) &&
    typeof obj.bounds === "object" &&
    obj.bounds !== null
  );
}

/**
 * Loads `boards/{boardId}/map/v1` once per session and caches the decoded geometry in memory.
 * Falls back to Firestore's IndexedDB cache when offline.
 */
export async function loadBoardMap(
  boardId: string,
  isOffline: boolean = false,
): Promise<DecodedMap | null> {
  if (sessionMapCache.has(boardId)) {
    return sessionMapCache.get(boardId) ?? null;
  }

  const inflight = sessionMapInflights.get(boardId);
  if (inflight) {
    return inflight;
  }

  const mapRef = doc(db, "boards", boardId, "map", "v1");
  const loadPromise = (async (): Promise<DecodedMap | null> => {
    try {
      let snap = isOffline ? await getDocFromCache(mapRef).catch(() => null) : null;
      if (!snap) {
        try {
          snap = await getDoc(mapRef);
        } catch {
          snap = await getDocFromCache(mapRef).catch(() => null);
        }
      }
      if (!snap || !snap.exists()) {
        if (snap && !snap.exists()) {
          sessionMapCache.set(boardId, null);
        }
        return null;
      }
      const data = snap.data();
      if (!isEncodedMapV1(data)) {
        sessionMapCache.set(boardId, null);
        return null;
      }
      const decoded = decodeMapV1(data);
      sessionMapCache.set(boardId, decoded);
      return decoded;
    } finally {
      sessionMapInflights.delete(boardId);
    }
  })();

  sessionMapInflights.set(boardId, loadPromise);
  return loadPromise;
}

export interface CreateMapBoardInput {
  boardId: string;
  name: string;
  area: string;
  center: { lat: number; lng: number };
  radiusM: number;
  uid: string;
  encoded: EncodedMapV1;
  streetNames: string[];
  osmFetchedAt: number;
}

export async function createMapBoard(input: CreateMapBoardInput): Promise<void> {
  const boardRef = doc(db, "boards", input.boardId);
  const mapRef = doc(db, "boards", input.boardId, "map", "v1");
  const batch = writeBatch(db);
  batch.set(boardRef, {
    name: input.name,
    area: input.area,
    center: input.center,
    radiusM: input.radiusM,
    createdBy: input.uid,
    createdAt: serverTimestamp(),
    mapVersion: 1,
    streetNames: input.streetNames,
    source: "openstreetmap",
    osmFetchedAt: input.osmFetchedAt,
  });
  batch.set(mapRef, input.encoded);
  await batch.commit();
  sessionMapCache.set(input.boardId, decodeMapV1(input.encoded));
}

export function subscribeCards(
  boardId: string,
  onData: (payload: { cards: CardDoc[]; fromCache: boolean }) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const cardsQuery = query(
    collection(db, "boards", boardId, "cards"),
    orderBy("clientCreatedAt", "desc"),
    limit(200),
  );

  return onSnapshot(
    cardsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      const cards = snapshot.docs.map((docSnap) =>
        parseCardDoc(docSnap.id, docSnap.data(), docSnap.metadata.hasPendingWrites),
      );
      onData({ cards, fromCache: snapshot.metadata.fromCache });
    },
    onError,
  );
}

export function subscribePosts(
  boardId: string,
  onData: (payload: { posts: PostDoc[]; fromCache: boolean }) => void,
  onError: (err: unknown) => void,
): Unsubscribe {
  const postsQuery = query(
    collection(db, "boards", boardId, "posts"),
    orderBy("clientCreatedAt", "desc"),
    limit(200),
  );

  return onSnapshot(
    postsQuery,
    { includeMetadataChanges: true },
    (snapshot) => {
      const posts = snapshot.docs.map((docSnap) =>
        parsePostDoc(docSnap.id, docSnap.data(), docSnap.metadata.hasPendingWrites),
      );
      onData({ posts, fromCache: snapshot.metadata.fromCache });
    },
    onError,
  );
}

export interface CreatePostWithCardsInput {
  boardId: string;
  rawText: string;
  items: StructuredCardDraft[];
  authorUid: string;
  authorName: string;
  aiSource: "on_device" | "cloud";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number;
  modelVersion: string;
  inputKind?: InputKind;
  readBy?: ReadBy;
  geo?: GeoPoint | null;
  signingIdentity?: Ed25519KeyIdentity | null;
  isOffline: boolean;
  onDeferredError?: (err: unknown) => void;
}

function optionalFrontierCardFields(
  item: Pick<
    StructuredCardDraft,
    | "conformalScore"
    | "conformalThreshold"
    | "needsSecondCheck"
    | "deferredFromOnDevice"
    | "calibrationProfileVersion"
    | "hazard"
    | "deadline"
    | "supplyCapability"
  >,
): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  if (
    typeof item.conformalScore === "number" &&
    Number.isFinite(item.conformalScore) &&
    item.conformalScore >= 0 &&
    item.conformalScore <= 1
  ) {
    fields.conformalScore = item.conformalScore;
  }
  if (
    typeof item.conformalThreshold === "number" &&
    Number.isFinite(item.conformalThreshold) &&
    item.conformalThreshold >= 0 &&
    item.conformalThreshold <= 1
  ) {
    fields.conformalThreshold = item.conformalThreshold;
  }
  if (item.needsSecondCheck === true) {
    fields.needsSecondCheck = true;
  }
  if (item.deferredFromOnDevice === true) {
    fields.deferredFromOnDevice = true;
  }
  if (
    typeof item.calibrationProfileVersion === "number" &&
    Number.isInteger(item.calibrationProfileVersion) &&
    item.calibrationProfileVersion >= 0
  ) {
    fields.calibrationProfileVersion = item.calibrationProfileVersion;
  }
  if (item.hazard) {
    fields.hazard = {
      blockage: item.hazard.blockage,
      quote: item.hazard.quote,
    };
  }
  if (item.deadline) {
    fields.deadline = {
      hoursRemaining: item.deadline.hoursRemaining,
      deadlineAtMs: Math.trunc(item.deadline.deadlineAtMs),
      resourceLabel: item.deadline.resourceLabel,
      quote: item.deadline.quote,
    };
  }
  if (item.supplyCapability) {
    fields.supplyCapability = {
      item: item.supplyCapability.item,
      capacityCount: Math.trunc(item.supplyCapability.capacityCount),
      quote: item.supplyCapability.quote,
    };
  }
  return fields;
}

export async function createPostWithCards(input: CreatePostWithCardsInput): Promise<string> {
  const postsCol = collection(db, "boards", input.boardId, "posts");
  const postRef = doc(postsCol);
  const postId = postRef.id;
  const now = Date.now();
  const batch = writeBatch(db);

  batch.set(postRef, {
    rawText: input.rawText,
    authorUid: input.authorUid,
    authorName: input.authorName,
    aiSource: input.aiSource,
    routeCode: input.routeCode,
    routeReason: input.routeReason,
    fallbackReason: input.fallbackReason,
    latencyMs: input.latencyMs,
    modelVersion: input.modelVersion,
    cardCount: input.items.length,
    claimedBy: null,
    claimedAt: null,
    inputKind: input.inputKind ?? "typed",
    readBy: input.readBy ?? null,
    geo: input.geo ?? null,
    clientCreatedAt: now,
    createdAt: serverTimestamp(),
  });

  for (let index = 0; index < input.items.length; index += 1) {
    const item = input.items[index];
    const cardId = `${postId}_${index}`;
    const cardClientCreatedAt = now + index;
    const cardRef = doc(db, "boards", input.boardId, "cards", cardId);
    const sigFields = input.signingIdentity
      ? await signCardPayload(
          {
            id: cardId,
            postId,
            rawText: input.rawText,
            kind: item.kind,
            category: item.category,
            urgency: item.urgency,
            summary: item.summary,
            peopleCount: item.peopleCount ?? null,
            street: item.street ?? null,
            authorUid: input.authorUid,
            authorName: input.authorName,
            clientCreatedAt: cardClientCreatedAt,
          },
          input.signingIdentity,
        )
      : null;

    batch.set(cardRef, {
      postId,
      rawText: input.rawText,
      kind: item.kind,
      category: item.category,
      urgency: item.urgency,
      summary: item.summary,
      peopleCount: item.peopleCount,
      locationHint: item.locationHint,
      street: item.street ?? null,
      ...(item.duplicateOf ? { duplicateOf: item.duplicateOf } : {}),
      geo: input.geo ?? null,
      status: "open",
      statusUpdatedAt: cardClientCreatedAt,
      aiSource: input.aiSource,
      routeCode: input.routeCode,
      routeReason: input.routeReason,
      fallbackReason: input.fallbackReason,
      latencyMs: input.latencyMs,
      modelVersion: input.modelVersion,
      authorUid: input.authorUid,
      authorName: input.authorName,
      clientCreatedAt: cardClientCreatedAt,
      ...(sigFields ? { authorKey: sigFields.authorKey, sig: sigFields.sig } : {}),
      ...optionalFrontierCardFields(item),
      createdAt: serverTimestamp(),
    });
  }

  await commitOfflineSafe(batch.commit(), input.isOffline, input.onDeferredError);
  return postId;
}

export interface CreatePendingPostInput {
  boardId: string;
  rawText: string;
  authorUid: string;
  authorName: string;
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  inputKind?: InputKind;
  readBy?: ReadBy;
  geo?: GeoPoint | null;
  isOffline: boolean;
  onDeferredError?: (err: unknown) => void;
}

export async function createPendingPost(input: CreatePendingPostInput): Promise<string> {
  const postsCol = collection(db, "boards", input.boardId, "posts");
  const postRef = doc(postsCol);
  const now = Date.now();

  await commitOfflineSafe(
    setDoc(postRef, {
      rawText: input.rawText,
      authorUid: input.authorUid,
      authorName: input.authorName,
      aiSource: "pending",
      routeCode: input.routeCode,
      routeReason: input.routeReason,
      fallbackReason: input.fallbackReason,
      latencyMs: null,
      modelVersion: null,
      cardCount: 0,
      claimedBy: null,
      claimedAt: null,
      inputKind: input.inputKind ?? "typed",
      readBy: input.readBy ?? null,
      geo: input.geo ?? null,
      clientCreatedAt: now,
      createdAt: serverTimestamp(),
    }),
    input.isOffline,
    input.onDeferredError,
  );

  return postRef.id;
}

export async function updateCardStatus(
  boardId: string,
  cardId: string,
  status: CardStatus,
  isOffline: boolean,
  onDeferredError?: (err: unknown) => void,
): Promise<void> {
  await commitOfflineSafe(
    updateDoc(doc(db, "boards", boardId, "cards", cardId), {
      status,
      statusUpdatedAt: Date.now(),
    }),
    isOffline,
    onDeferredError,
  );
}

export async function setFirestoreNetworkEnabled(enabled: boolean): Promise<void> {
  if (enabled) {
    await enableNetwork(db);
  } else {
    await disableNetwork(db);
  }
}

export function createFirestorePendingQueueStore(): PendingQueueStore {
  return {
    async tryClaim(boardId, postId, clientId, nowMs, leaseMs) {
      const postRef = doc(db, "boards", boardId, "posts", postId);
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(postRef);
        if (!snap.exists()) return null;

        const post = parsePostDoc(snap.id, snap.data(), snap.metadata.hasPendingWrites);
        if (post.aiSource !== "pending") return null;

        const hasActiveOtherClaim =
          post.claimedBy !== null &&
          post.claimedBy !== clientId &&
          post.claimedAt !== null &&
          nowMs - post.claimedAt < leaseMs;

        if (hasActiveOtherClaim) {
          return null;
        }

        tx.update(postRef, {
          claimedBy: clientId,
          claimedAt: nowMs,
        });

        return {
          ...post,
          claimedBy: clientId,
          claimedAt: nowMs,
        };
      });
    },

    async completeWithCards(boardId, post, items, telemetry) {
      const batch = writeBatch(db);
      const postRef = doc(db, "boards", boardId, "posts", post.id);

      items.forEach((item, index) => {
        // Deterministic IDs prevent duplicate cards if two retries ever overlap.
        const cardRef = doc(db, "boards", boardId, "cards", `${post.id}_${index}`);
        batch.set(cardRef, {
          postId: post.id,
          rawText: post.rawText,
          kind: item.kind,
          category: item.category,
          urgency: item.urgency,
          summary: item.summary,
          peopleCount: item.peopleCount,
          locationHint: item.locationHint,
          street: item.street ?? null,
          geo: post.geo ?? null,
          status: "open",
          aiSource: telemetry.aiSource,
          routeCode: telemetry.routeCode,
          routeReason: telemetry.routeReason,
          fallbackReason: telemetry.fallbackReason,
          latencyMs: telemetry.latencyMs,
          modelVersion: telemetry.modelVersion,
          authorUid: post.authorUid,
          authorName: post.authorName,
          clientCreatedAt: post.clientCreatedAt + index,
          ...optionalFrontierCardFields(item),
          createdAt: serverTimestamp(),
        });
      });

      batch.update(postRef, {
        aiSource: telemetry.aiSource,
        routeCode: telemetry.routeCode,
        routeReason: telemetry.routeReason,
        fallbackReason: telemetry.fallbackReason,
        latencyMs: telemetry.latencyMs,
        modelVersion: telemetry.modelVersion,
        cardCount: items.length,
        claimedBy: null,
        claimedAt: null,
      });

      await batch.commit();
    },

    async releaseClaim(boardId, postId, clientId) {
      const postRef = doc(db, "boards", boardId, "posts", postId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(postRef);
        if (!snap.exists()) return;
        const post = parsePostDoc(snap.id, snap.data(), snap.metadata.hasPendingWrites);
        if (post.claimedBy === clientId) {
          tx.update(postRef, {
            claimedBy: null,
            claimedAt: null,
          });
        }
      });
    },
  };
}

function asReviewState(value: unknown): ReviewState {
  return typeof value === "string" && (REVIEW_STATES as readonly string[]).includes(value)
    ? (value as ReviewState)
    : "claimed";
}

function asReviewOutcome(value: unknown): ReviewOutcome | null {
  return typeof value === "string" && (REVIEW_OUTCOMES as readonly string[]).includes(value)
    ? (value as ReviewOutcome)
    : null;
}

function isReviewField(value: unknown): value is ReviewField {
  return typeof value === "string" && (REVIEW_FIELDS as readonly string[]).includes(value);
}

export function parseReviewDoc(
  cardId: string,
  data: Record<string, unknown>,
): ReviewDoc {
  const agreed: ReviewField[] = Array.isArray(data.agreed)
    ? data.agreed.filter(isReviewField)
    : [];

  const changes: ReviewChange[] = [];
  if (Array.isArray(data.changes)) {
    for (const raw of data.changes) {
      if (typeof raw !== "object" || raw === null) continue;
      const item = raw as Record<string, unknown>;
      if (!isReviewField(item.field)) continue;
      if (typeof item.quote !== "string" || item.quote.trim().length < 3) continue;
      const phone =
        typeof item.phone === "string" || typeof item.phone === "number"
          ? item.phone
          : null;
      const cloud =
        typeof item.cloud === "string" || typeof item.cloud === "number"
          ? item.cloud
          : null;
      changes.push({
        field: item.field,
        phone,
        cloud,
        quote: item.quote,
      });
    }
  }

  return {
    cardId,
    state: asReviewState(data.state),
    claimedBy: asString(data.claimedBy),
    claimedAt:
      typeof data.claimedAt === "number" && Number.isFinite(data.claimedAt)
        ? data.claimedAt
        : 0,
    attempts:
      typeof data.attempts === "number" && Number.isFinite(data.attempts)
        ? data.attempts
        : 1,
    model: asNullableString(data.model),
    agreed,
    changes,
    reviewedAt: asNullableNumber(data.reviewedAt),
    outcome: asReviewOutcome(data.outcome),
  };
}

export function subscribeReviews(
  boardId: string,
  onData: (reviewsByCardId: Map<string, ReviewDoc>) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const reviewsCol = collection(db, "boards", boardId, "reviews");
  return onSnapshot(
    reviewsCol,
    (snapshot) => {
      const map = new Map<string, ReviewDoc>();
      for (const docSnap of snapshot.docs) {
        map.set(docSnap.id, parseReviewDoc(docSnap.id, docSnap.data()));
      }
      onData(map);
    },
    (err) => {
      onError?.(err);
    },
  );
}

export function createFirestoreReviewStore(): ReviewStore {
  return {
    async tryClaim(boardId, cardId, clientId, nowMs, leaseMs) {
      const reviewRef = doc(db, "boards", boardId, "reviews", cardId);
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(reviewRef);
        if (!snap.exists()) {
          tx.set(reviewRef, {
            state: "claimed",
            claimedBy: clientId,
            claimedAt: nowMs,
            attempts: 1,
          });
          return true;
        }

        const existing = parseReviewDoc(snap.id, snap.data());
        if (!canClaimReview(existing, nowMs, leaseMs)) {
          return false;
        }

        const nextAttempts =
          existing.state === "failed"
            ? Math.min(2, (existing.attempts ?? 1) + 1)
            : (existing.attempts ?? 1);

        tx.set(reviewRef, {
          state: "claimed",
          claimedBy: clientId,
          claimedAt: nowMs,
          attempts: nextAttempts,
        });
        return true;
      });
    },

    async completeReview(boardId, cardId, payload) {
      const reviewRef = doc(db, "boards", boardId, "reviews", cardId);
      await updateDoc(reviewRef, {
        state: "done",
        model: payload.model,
        agreed: payload.agreed,
        changes: payload.changes,
        reviewedAt: payload.reviewedAt,
        outcome: null,
      });
    },

    async failReview(boardId, cardId, clientId) {
      const reviewRef = doc(db, "boards", boardId, "reviews", cardId);
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(reviewRef);
        if (!snap.exists()) return;
        const existing = parseReviewDoc(snap.id, snap.data());
        if (existing.state === "claimed" && existing.claimedBy === clientId) {
          tx.update(reviewRef, {
            state: "failed",
          });
        }
      });
    },
  };
}

export async function acceptReviewSuggestion(
  boardId: string,
  card: CardDoc,
  review: ReviewDoc,
  isOffline: boolean,
  onDeferredError?: (err: unknown) => void,
): Promise<void> {
  const cardRef = doc(db, "boards", boardId, "cards", card.id);
  const reviewRef = doc(db, "boards", boardId, "reviews", card.id);
  const patch: Record<string, unknown> = {};

  for (const change of review.changes) {
    if (change.field === "kind" && typeof change.cloud === "string") {
      patch.kind = asKind(change.cloud);
    } else if (change.field === "category" && typeof change.cloud === "string") {
      patch.category = asCategory(change.cloud);
    } else if (change.field === "urgency" && typeof change.cloud === "string") {
      patch.urgency = asUrgency(change.cloud);
    } else if (change.field === "peopleCount") {
      patch.peopleCount =
        typeof change.cloud === "number" && Number.isFinite(change.cloud)
          ? Math.round(change.cloud)
          : null;
    } else if (change.field === "street") {
      patch.street = typeof change.cloud === "string" ? change.cloud : null;
    }
  }

  const batch = writeBatch(db);
  if (Object.keys(patch).length > 0) {
    batch.update(cardRef, patch);
  }
  batch.update(reviewRef, { outcome: "accepted" });

  await commitOfflineSafe(batch.commit(), isOffline, onDeferredError);
}

export async function dismissReviewSuggestion(
  boardId: string,
  cardId: string,
  isOffline: boolean,
  onDeferredError?: (err: unknown) => void,
): Promise<void> {
  const reviewRef = doc(db, "boards", boardId, "reviews", cardId);
  await commitOfflineSafe(
    updateDoc(reviewRef, { outcome: "dismissed" }),
    isOffline,
    onDeferredError,
  );
}

function asMatchStatus(value: unknown): MatchStatus {
  if (value === "accepted" || value === "dismissed") return value;
  return "suggested";
}

export function parseBriefDoc(id: string, data: Record<string, unknown>): BriefDoc {
  return {
    id,
    headline: asString(data.headline),
    text: asString(data.text),
    postCount:
      typeof data.postCount === "number" && Number.isFinite(data.postCount)
        ? Math.max(0, Math.round(data.postCount))
        : 0,
    model: asString(data.model),
    latencyMs: asNullableNumber(data.latencyMs),
    createdBy: asString(data.createdBy),
    clientCreatedAt:
      typeof data.clientCreatedAt === "number" && Number.isFinite(data.clientCreatedAt)
        ? data.clientCreatedAt
        : Date.now(),
  };
}

export function parseMatchDoc(id: string, data: Record<string, unknown>): MatchDoc {
  return {
    id,
    briefId: asString(data.briefId),
    needId: asString(data.needId),
    offerId: asString(data.offerId),
    reason: asString(data.reason),
    quoteNeed: asString(data.quoteNeed),
    quoteOffer: asString(data.quoteOffer),
    distanceM: asNullableNumber(data.distanceM),
    status: asMatchStatus(data.status),
    model: asString(data.model),
    createdBy: asString(data.createdBy),
    clientCreatedAt:
      typeof data.clientCreatedAt === "number" && Number.isFinite(data.clientCreatedAt)
        ? data.clientCreatedAt
        : Date.now(),
  };
}

export function subscribeLatestBrief(
  boardId: string,
  onBrief: (brief: BriefDoc | null) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, "boards", boardId, "briefs"),
    orderBy("clientCreatedAt", "desc"),
    limit(1),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const first = snapshot.docs[0];
      onBrief(first ? parseBriefDoc(first.id, first.data()) : null);
    },
    (err) => onError?.(err),
  );
}

export function subscribeMatches(
  boardId: string,
  onMatches: (matches: MatchDoc[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const q = query(
    collection(db, "boards", boardId, "matches"),
    orderBy("clientCreatedAt", "desc"),
    limit(40),
  );
  return onSnapshot(
    q,
    (snapshot) => {
      onMatches(snapshot.docs.map((d) => parseMatchDoc(d.id, d.data())));
    },
    (err) => onError?.(err),
  );
}

export async function saveBriefWithMatches(input: {
  boardId: string;
  headline: string;
  text: string;
  postCount: number;
  model: string;
  latencyMs: number;
  createdBy: string;
  matches: ReadonlyArray<{
    needId: string;
    offerId: string;
    reason: string;
    quoteNeed: string;
    quoteOffer: string;
    distanceM: number | null;
  }>;
}): Promise<string> {
  const now = Date.now();
  const briefRef = doc(collection(db, "boards", input.boardId, "briefs"));
  const briefId = briefRef.id;
  const batch = writeBatch(db);

  batch.set(briefRef, {
    headline: input.headline,
    text: input.text,
    postCount: input.postCount,
    model: input.model,
    latencyMs: input.latencyMs,
    createdBy: input.createdBy,
    clientCreatedAt: now,
    createdAt: serverTimestamp(),
  });

  for (let i = 0; i < input.matches.length; i += 1) {
    const m = input.matches[i];
    if (!m) continue;
    // Deterministic pair doc ID keeps the board match list clean across refreshes.
    const matchId = `${m.needId}__${m.offerId}`.slice(0, 120);
    const matchRef = doc(db, "boards", input.boardId, "matches", matchId);
    batch.set(matchRef, {
      briefId,
      needId: m.needId,
      offerId: m.offerId,
      reason: m.reason,
      quoteNeed: m.quoteNeed,
      quoteOffer: m.quoteOffer,
      distanceM: m.distanceM,
      status: "suggested",
      model: input.model,
      createdBy: input.createdBy,
      clientCreatedAt: now + i,
      createdAt: serverTimestamp(),
    });
  }

  await batch.commit();
  return briefId;
}

export async function updateMatchStatus(
  boardId: string,
  matchId: string,
  status: MatchStatus,
  cardsToMatch: { needId: string; offerId: string } | null,
  isOffline: boolean,
  onDeferredError?: (err: unknown) => void,
): Promise<void> {
  const batch = writeBatch(db);
  const matchRef = doc(db, "boards", boardId, "matches", matchId);
  batch.update(matchRef, { status });

  if (status === "accepted" && cardsToMatch) {
    const now = Date.now();
    batch.update(doc(db, "boards", boardId, "cards", cardsToMatch.needId), {
      status: "matched",
      statusUpdatedAt: now,
    });
    batch.update(doc(db, "boards", boardId, "cards", cardsToMatch.offerId), {
      status: "matched",
      statusUpdatedAt: now,
    });
  }

  await commitOfflineSafe(batch.commit(), isOffline, onDeferredError);
}

function asModelFamily(value: unknown): ModelFamily | null {
  return typeof value === "string" && (MODEL_FAMILIES as readonly string[]).includes(value)
    ? (value as ModelFamily)
    : null;
}

function asCalibrationClaimState(value: unknown): CalibrationClaimState {
  return typeof value === "string" &&
    (CALIBRATION_CLAIM_STATES as readonly string[]).includes(value)
    ? (value as CalibrationClaimState)
    : "claimed";
}

function parseDistilledPatches(raw: unknown): DistilledPatch[] {
  if (!Array.isArray(raw)) return [];
  const patches: DistilledPatch[] = [];
  for (const entry of raw.slice(0, 3)) {
    if (typeof entry !== "object" || entry === null) continue;
    const p = entry as Record<string, unknown>;
    if (
      typeof p.patternLabel !== "string" ||
      typeof p.syntheticExampleInput !== "string" ||
      typeof p.rationale !== "string" ||
      typeof p.expectedKind !== "string" ||
      typeof p.expectedCategory !== "string" ||
      typeof p.expectedUrgency !== "string"
    ) {
      continue;
    }
    if (
      !(KINDS as readonly string[]).includes(p.expectedKind) ||
      !(CATEGORIES as readonly string[]).includes(p.expectedCategory) ||
      !(URGENCIES as readonly string[]).includes(p.expectedUrgency)
    ) {
      continue;
    }
    patches.push({
      patternLabel: p.patternLabel,
      syntheticExampleInput: p.syntheticExampleInput,
      expectedKind: p.expectedKind as Kind,
      expectedCategory: p.expectedCategory as Category,
      expectedUrgency: p.expectedUrgency as Urgency,
      rationale: p.rationale,
    });
  }
  return patches;
}

export function parseCalibrationProfileDoc(
  docId: string,
  data: Record<string, unknown>,
): CalibrationProfileDoc | null {
  const modelFamily = asModelFamily(data.modelFamily ?? docId);
  if (!modelFamily) return null;
  if (
    typeof data.version !== "number" ||
    !Number.isInteger(data.version) ||
    data.version < 1 ||
    typeof data.targetAlpha !== "number" ||
    !Number.isFinite(data.targetAlpha) ||
    typeof data.threshold !== "number" ||
    !Number.isFinite(data.threshold) ||
    typeof data.sampleCount !== "number" ||
    !Number.isInteger(data.sampleCount) ||
    typeof data.isWarmStart !== "boolean" ||
    typeof data.empiricalRisk !== "number" ||
    !Number.isFinite(data.empiricalRisk) ||
    typeof data.onDeviceCoverage !== "number" ||
    !Number.isFinite(data.onDeviceCoverage) ||
    typeof data.updatedAtMs !== "number" ||
    !Number.isFinite(data.updatedAtMs) ||
    typeof data.signerUid !== "string" ||
    typeof data.signerKey !== "string" ||
    typeof data.sig !== "string"
  ) {
    return null;
  }

  return {
    modelFamily,
    version: data.version,
    targetAlpha: data.targetAlpha,
    threshold: data.threshold,
    sampleCount: data.sampleCount,
    isWarmStart: data.isWarmStart,
    empiricalRisk: data.empiricalRisk,
    onDeviceCoverage: data.onDeviceCoverage,
    criticalRecall: parseUnitIntervalNumber(data.criticalRecall),
    patches: parseDistilledPatches(data.patches),
    updatedAtMs: data.updatedAtMs,
    signerUid: data.signerUid,
    signerKey: data.signerKey,
    sig: data.sig,
  };
}

export function subscribeCalibrationProfiles(
  boardId: string,
  onProfiles: (profiles: CalibrationProfileDoc[]) => void,
  onError?: (err: unknown) => void,
): Unsubscribe {
  const col = collection(db, "boards", boardId, "calibration");
  return onSnapshot(
    col,
    (snapshot) => {
      const parsed = snapshot.docs
        .map((docSnap) => parseCalibrationProfileDoc(docSnap.id, docSnap.data()))
        .filter((p): p is CalibrationProfileDoc => p !== null);

      void Promise.all(
        parsed.map(async (profile) => {
          const sigState = await verifyCalibrationProfileSignature(profile);
          return sigState === "verified" ? profile : null;
        }),
      ).then((verified) => {
        onProfiles(verified.filter((p): p is CalibrationProfileDoc => p !== null));
      });
    },
    (err) => onError?.(err),
  );
}

export function createFirestoreCalibrationStore(): CalibrationDistillationStore {
  return {
    async tryClaim(boardId, modelFamily, uid, nowMs, leaseMs) {
      const claimRef = doc(db, "boards", boardId, "calibrationClaims", modelFamily);
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(claimRef);
        if (!snap.exists()) {
          tx.set(claimRef, {
            claimedBy: uid,
            claimedAt: nowMs,
            state: "claimed",
          });
          return true;
        }
        const raw = snap.data();
        const existing: CalibrationClaimDoc = {
          modelFamily,
          claimedBy: asString(raw.claimedBy),
          claimedAt: typeof raw.claimedAt === "number" ? raw.claimedAt : 0,
          state: asCalibrationClaimState(raw.state),
        };
        if (!canClaimDistillationLease(existing, nowMs, leaseMs)) {
          return false;
        }
        tx.set(claimRef, {
          claimedBy: uid,
          claimedAt: nowMs,
          state: "claimed",
        });
        return true;
      });
    },

    async completeClaim(boardId, modelFamily, uid, state) {
      const claimRef = doc(db, "boards", boardId, "calibrationClaims", modelFamily);
      await updateDoc(claimRef, {
        claimedBy: uid,
        state,
      });
    },

    async saveProfile(boardId, profile) {
      const ref = doc(db, "boards", boardId, "calibration", profile.modelFamily);
      await setDoc(ref, {
        modelFamily: profile.modelFamily,
        version: Math.trunc(profile.version),
        targetAlpha: profile.targetAlpha,
        threshold: profile.threshold,
        sampleCount: Math.trunc(profile.sampleCount),
        isWarmStart: profile.isWarmStart,
        empiricalRisk: profile.empiricalRisk,
        onDeviceCoverage: profile.onDeviceCoverage,
        criticalRecall: profile.criticalRecall,
        patches: profile.patches.slice(0, 3),
        updatedAtMs: Math.trunc(profile.updatedAtMs),
        signerUid: profile.signerUid,
        signerKey: profile.signerKey,
        sig: profile.sig,
      });
    },
  };
}

/**
 * Persists verified cards imported over Zero-Radio (Optical QR or Acoustic Modem) into Firestore/IndexedDB.
 */
export async function upsertZeroRadioCards(input: {
  boardId: string;
  cards: readonly CardDoc[];
  localUid: string;
  localDisplayName: string;
  existingCardsById: ReadonlyMap<string, CardDoc>;
  isOffline: boolean;
  onDeferredError?: (err: unknown) => void;
}): Promise<{ insertedIds: string[]; updatedIds: string[] }> {
  const { boardId, cards, localUid, localDisplayName, existingCardsById, isOffline, onDeferredError } =
    input;
  if (cards.length === 0) return { insertedIds: [], updatedIds: [] };

  const batch = writeBatch(db);
  const insertedIds: string[] = [];
  const updatedIds: string[] = [];
  const safeRelayerName = localDisplayName.trim().slice(0, 60) || "Neighbor";

  for (const card of cards) {
    const cardRef = doc(db, "boards", boardId, "cards", card.id);
    const existing = existingCardsById.get(card.id);
    if (existing) {
      const existingUpdated = existing.statusUpdatedAt ?? existing.clientCreatedAt;
      const incomingUpdated = card.statusUpdatedAt ?? card.clientCreatedAt;
      if (incomingUpdated > existingUpdated && card.status !== existing.status) {
        batch.update(cardRef, {
          status: card.status,
          statusUpdatedAt: incomingUpdated,
        });
        updatedIds.push(card.id);
      }
      continue;
    }

    const authorKey = card.authorKey?.trim() ?? "";
    const sig = card.sig?.trim() ?? "";
    if (!authorKey || !sig) {
      continue;
    }

    const relayHops = Math.min(8, Math.max(1, card.relayHops ?? 1));
    batch.set(
      cardRef,
      {
        postId: card.postId,
        rawText: card.rawText.slice(0, 2000),
        kind: card.kind,
        category: card.category,
        urgency: card.urgency,
        summary: card.summary.slice(0, 80) || "Neighborhood update",
        peopleCount: card.peopleCount,
        locationHint: card.locationHint,
        street: card.street ?? null,
        status: card.status,
        statusUpdatedAt: card.statusUpdatedAt ?? card.clientCreatedAt,
        aiSource: card.aiSource,
        routeCode: card.routeCode,
        routeReason: card.routeReason.slice(0, 160),
        fallbackReason: card.fallbackReason,
        latencyMs: card.latencyMs,
        modelVersion: card.modelVersion,
        authorUid: card.authorUid || localUid,
        authorName: card.authorName.slice(0, 60) || "Neighbor",
        clientCreatedAt: card.clientCreatedAt,
        authorKey,
        sig,
        relayedBy: localUid,
        relayedByName: safeRelayerName,
        relayHops,
        ...optionalFrontierCardFields(card),
      },
      { merge: true },
    );
    insertedIds.push(card.id);
  }

  if (insertedIds.length > 0 || updatedIds.length > 0) {
    await commitOfflineSafe(batch.commit(), isOffline, onDeferredError);
  }
  return { insertedIds, updatedIds };
}

/**
 * Whether a board document exists. `null` means we could not tell (offline, or the read failed),
 * so callers can still open a board they joined before from the local cache.
 */
export async function boardExists(boardId: string, isOffline: boolean): Promise<boolean | null> {
  if (isOffline) return null;
  try {
    const snap = await getDoc(doc(db, "boards", boardId));
    return snap.exists();
  } catch {
    return null;
  }
}
