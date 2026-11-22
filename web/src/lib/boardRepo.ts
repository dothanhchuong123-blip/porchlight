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
import { db } from "./firebase";
import { formatBoardName } from "./format";
import { decodeMapV1, type DecodedMap, type EncodedMapV1 } from "./mapdata";
import type { PendingQueueStore } from "./pendingQueue";
import {
  AI_SOURCES,
  CARD_STATUSES,
  CATEGORIES,
  KINDS,
  URGENCIES,
  type AiSource,
  type BoardMeta,
  type CardDoc,
  type CardStatus,
  type Category,
  type GeoPoint,
  type Kind,
  type PostDoc,
  type RouteCode,
  type StructuredCardDraft,
  type Urgency,
} from "./types";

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
    geo: parseGeo(data.geo),
    clientCreatedAt,
    createdAtMs: readTimestampMs(data.createdAt, clientCreatedAt),
    hasPendingWrites,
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
    limit(100),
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
  geo?: GeoPoint | null;
  isOffline: boolean;
  onDeferredError?: (err: unknown) => void;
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
    geo: input.geo ?? null,
    clientCreatedAt: now,
    createdAt: serverTimestamp(),
  });

  input.items.forEach((item, index) => {
    const cardRef = doc(db, "boards", input.boardId, "cards", `${postId}_${index}`);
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
      geo: input.geo ?? null,
      status: "open",
      aiSource: input.aiSource,
      routeCode: input.routeCode,
      routeReason: input.routeReason,
      fallbackReason: input.fallbackReason,
      latencyMs: input.latencyMs,
      modelVersion: input.modelVersion,
      authorUid: input.authorUid,
      authorName: input.authorName,
      clientCreatedAt: now + index,
      createdAt: serverTimestamp(),
    });
  });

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
    updateDoc(doc(db, "boards", boardId, "cards", cardId), { status }),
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
