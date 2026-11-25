import {
  CATEGORIES,
  KINDS,
  URGENCIES,
  type AiSource,
  type CardDeadline,
  type CardHazard,
  type CardStatus,
  type CardSupplyCapability,
  type Category,
  type GeoPoint,
  type Kind,
  type RouteCode,
  type StructuredCardDraft,
  type Urgency,
} from "./types";
import { ON_DEVICE_MAX_CHARS, isLikelyUnsupportedLanguage } from "./router";
import { clampSummary, MAX_CARDS, MAX_PEOPLE_COUNT, MAX_SUMMARY_LENGTH, normalizeLocationHint, normalizePeopleCount, verifyQuote, verifyStreet } from "./validator";

export const MAX_RELAY_HOPS = 8;

const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
]);

export interface RelayCard {
  id: string;
  postId: string;
  rawText: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  locationHint: string | null;
  street: string | null;
  duplicateOf: string | null;
  geo: GeoPoint | null;
  status: CardStatus;
  statusUpdatedAt: number;
  aiSource: AiSource;
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number | null;
  modelVersion: string | null;
  authorUid: string;
  authorName: string;
  clientCreatedAt: number;
  authorKey: string;
  sig: string;
  relayedBy: string | null;
  relayedByName: string | null;
  relayHops: number;
  sortedByName: string | null;
  sortedByKey: string | null;
  sortedBySig: string | null;
  conformalScore?: number | null;
  conformalThreshold?: number | null;
  needsSecondCheck?: boolean | null;
  deferredFromOnDevice?: boolean | null;
  calibrationProfileVersion?: number | null;
  hazard?: CardHazard | null;
  deadline?: CardDeadline | null;
  supplyCapability?: CardSupplyCapability | null;
}

export interface RelaySortRequest {
  boardId: string;
  postId: string;
  rawText: string;
  authorUid: string;
  authorName: string;
  clientCreatedAt: number;
  knownStreets: string[];
  authorKey: string;
  rawNoteSig: string;
}

export interface RelaySortItem {
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  locationHint: string | null;
  street: string | null;
  quote: string | null;
  cardSortSig: string;
}

export interface RelaySortResponse {
  boardId: string;
  postId: string;
  rawTextHash: string;
  items: RelaySortItem[];
  modelVersion: string;
  latencyMs: number;
  sorterUid: string;
  sorterName: string;
  sorterKey: string;
  receiptSig: string;
}

export interface SignedRawNotePayload {
  boardId: string;
  postId: string;
  rawText: string;
  authorUid: string;
  authorName: string;
  clientCreatedAt: number;
}

export interface SignedCardSortAttestationInput {
  id: string;
  postId: string;
  rawText: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  summary: string;
  peopleCount: number | null;
  street: string | null;
  authorKey: string;
  modelVersion: string;
  clientCreatedAt: number;
}

export interface SignedSortReceiptPayload {
  boardId: string;
  postId: string;
  rawTextHash: string;
  modelVersion: string;
  latencyMs: number;
  sorterUid: string;
  sorterName: string;
  itemSigs: readonly string[];
}

export interface Ed25519KeyIdentity {
  seed: Uint8Array<ArrayBuffer>;
  publicKey: Uint8Array<ArrayBuffer>;
  publicKeyBase64: string;
  privateKey: CryptoKey;
}

export type SortRequestValidation =
  | { valid: true }
  | { valid: false; reason: string };

export interface VerifiedBorrowedCardDraft {
  draft: StructuredCardDraft;
  cardId: string;
  cardClientCreatedAt: number;
  cardSortSig: string;
}

export type BorrowedSortVerification =
  | {
      accepted: true;
      items: VerifiedBorrowedCardDraft[];
      sorterName: string;
      sorterKey: string;
      modelVersion: string;
      latencyMs: number;
    }
  | { accepted: false; reason: string };

export function toArrayBufferBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const normalized = b64.trim();
    if (!normalized) return null;
    const bin = atob(normalized);
    const out = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  } catch {
    return null;
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> | null {
  const clean = hex.trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    return null;
  }
  const out = new Uint8Array(new ArrayBuffer(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function sha256Bytes(data: Uint8Array | string): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API unavailable");
  }
  const input =
    typeof data === "string"
      ? toArrayBufferBytes(new TextEncoder().encode(data))
      : toArrayBufferBytes(data);
  const digest = await subtle.digest("SHA-256", input);
  return new Uint8Array(digest);
}

export async function sha256Hex(text: string): Promise<string> {
  return bytesToHex(await sha256Bytes(text));
}

/**
 * Imports a deterministic 32-byte Ed25519 raw seed via RFC 8410 PKCS#8 DER wrapper
 * and derives the exact 32-byte raw public key matching CryptoKit Curve25519.Signing.
 */
export async function importEd25519Seed(
  seedBytes: Uint8Array,
): Promise<Ed25519KeyIdentity> {
  if (seedBytes.length !== 32) {
    throw new RangeError(`Ed25519 seed must be 32 bytes, got ${seedBytes.length}`);
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API unavailable");
  }

  const pkcs8 = new Uint8Array(new ArrayBuffer(48));
  pkcs8.set(PKCS8_ED25519_PREFIX, 0);
  pkcs8.set(seedBytes, 16);

  const privateKey = await subtle.importKey("pkcs8", pkcs8, { name: "Ed25519" }, true, ["sign"]);
  // Derive public key via JWK export (`x` is base64url 32-byte public key).
  const jwk = await subtle.exportKey("jwk", privateKey);
  if (!jwk.x) {
    throw new Error("Failed to derive Ed25519 public key from seed");
  }
  const b64 = jwk.x.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(jwk.x.length / 4) * 4, "=");
  const pubBytes = base64ToBytes(b64);
  if (!pubBytes || pubBytes.length !== 32) {
    throw new Error("Derived Ed25519 public key has invalid length");
  }

  return {
    seed: toArrayBufferBytes(seedBytes),
    publicKey: pubBytes,
    publicKeyBase64: bytesToBase64(pubBytes),
    privateKey,
  };
}

export async function generateEd25519Identity(): Promise<Ed25519KeyIdentity> {
  const seed = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(seed);
  return importEd25519Seed(seed);
}

export async function signEd25519Raw(
  message: Uint8Array | string,
  privateKey: CryptoKey,
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("WebCrypto subtle API unavailable");
  }
  const msgBytes =
    typeof message === "string"
      ? toArrayBufferBytes(new TextEncoder().encode(message))
      : toArrayBufferBytes(message);
  const sigBuf = await subtle.sign("Ed25519", privateKey, msgBytes);
  return new Uint8Array(sigBuf);
}

export async function verifyEd25519Raw(
  message: Uint8Array | string,
  publicKeyRaw: Uint8Array,
  sigRaw: Uint8Array,
): Promise<boolean> {
  if (publicKeyRaw.length !== 32 || sigRaw.length !== 64) {
    return false;
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return false;
  }
  try {
    const key = await subtle.importKey(
      "raw",
      toArrayBufferBytes(publicKeyRaw),
      { name: "Ed25519" },
      false,
      ["verify"],
    );
    const msgBytes =
      typeof message === "string"
        ? toArrayBufferBytes(new TextEncoder().encode(message))
        : toArrayBufferBytes(message);
    return await subtle.verify("Ed25519", key, toArrayBufferBytes(sigRaw), msgBytes);
  } catch {
    return false;
  }
}

function normalizeNullableInt(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? String(Math.trunc(value))
    : "null";
}

function normalizeNullableString(value: string | null | undefined): string {
  return typeof value === "string" && value.length > 0 ? JSON.stringify(value) : "null";
}

/**
 * Matches Swift `CardSigner.canonicalJSON(for: SignedRawNotePayload)` byte-for-byte.
 */
export function canonicalRawNotePayloadJSON(payload: SignedRawNotePayload): string {
  return (
    "{" +
    `"authorName":${JSON.stringify(payload.authorName)},` +
    `"authorUid":${JSON.stringify(payload.authorUid)},` +
    `"boardId":${JSON.stringify(payload.boardId)},` +
    `"clientCreatedAt":${Math.trunc(payload.clientCreatedAt)},` +
    `"postId":${JSON.stringify(payload.postId)},` +
    `"rawText":${JSON.stringify(payload.rawText)}` +
    "}"
  );
}

/**
 * Matches Swift `CardSigner.canonicalJSON(for: SignedCardSortAttestation)` byte-for-byte.
 */
export function canonicalSortAttestationJSON(
  payload: SignedCardSortAttestationInput,
): string | null {
  const authorKey = payload.authorKey.trim();
  const modelVersion = payload.modelVersion.trim();
  if (!authorKey || !modelVersion) return null;

  return (
    "{" +
    `"authorKey":${JSON.stringify(authorKey)},` +
    `"category":${JSON.stringify(payload.category)},` +
    `"clientCreatedAt":${Math.trunc(payload.clientCreatedAt)},` +
    `"id":${JSON.stringify(payload.id)},` +
    `"kind":${JSON.stringify(payload.kind)},` +
    `"modelVersion":${JSON.stringify(modelVersion)},` +
    `"peopleCount":${normalizeNullableInt(payload.peopleCount)},` +
    `"postId":${JSON.stringify(payload.postId)},` +
    `"rawText":${JSON.stringify(payload.rawText)},` +
    `"street":${normalizeNullableString(payload.street)},` +
    `"summary":${JSON.stringify(payload.summary)},` +
    `"urgency":${JSON.stringify(payload.urgency)}` +
    "}"
  );
}

/**
 * Matches Swift `CardSigner.canonicalJSON(for: SignedSortReceiptPayload)` byte-for-byte.
 */
export function canonicalSortReceiptPayloadJSON(payload: SignedSortReceiptPayload): string {
  const sigsJSON = "[" + payload.itemSigs.map((s) => JSON.stringify(s)).join(",") + "]";
  return (
    "{" +
    `"boardId":${JSON.stringify(payload.boardId)},` +
    `"itemSigs":${sigsJSON},` +
    `"latencyMs":${Math.trunc(payload.latencyMs)},` +
    `"modelVersion":${JSON.stringify(payload.modelVersion)},` +
    `"postId":${JSON.stringify(payload.postId)},` +
    `"rawTextHash":${JSON.stringify(payload.rawTextHash)},` +
    `"sorterName":${JSON.stringify(payload.sorterName)},` +
    `"sorterUid":${JSON.stringify(payload.sorterUid)}` +
    "}"
  );
}

export async function signRawNotePayload(
  payload: SignedRawNotePayload,
  identity: Ed25519KeyIdentity,
): Promise<{ authorKey: string; sig: string }> {
  const sig = await signEd25519Raw(canonicalRawNotePayloadJSON(payload), identity.privateKey);
  return { authorKey: identity.publicKeyBase64, sig: bytesToBase64(sig) };
}

export async function verifyRawNotePayload(
  payload: SignedRawNotePayload,
  authorKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  const key = base64ToBytes(authorKeyBase64);
  const sig = base64ToBytes(sigBase64);
  if (!key || !sig) return false;
  return verifyEd25519Raw(canonicalRawNotePayloadJSON(payload), key, sig);
}

export async function signCardSortAttestation(
  payload: SignedCardSortAttestationInput,
  identity: Ed25519KeyIdentity,
): Promise<{ sorterKey: string; sig: string }> {
  const canonical = canonicalSortAttestationJSON(payload);
  if (!canonical) {
    throw new Error("Missing authorKey or modelVersion in sort attestation");
  }
  const sig = await signEd25519Raw(canonical, identity.privateKey);
  return { sorterKey: identity.publicKeyBase64, sig: bytesToBase64(sig) };
}

export async function verifyCardSortAttestation(
  payload: SignedCardSortAttestationInput,
  sorterKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  const canonical = canonicalSortAttestationJSON(payload);
  const key = base64ToBytes(sorterKeyBase64);
  const sig = base64ToBytes(sigBase64);
  if (!canonical || !key || !sig) return false;
  return verifyEd25519Raw(canonical, key, sig);
}

export async function signSortReceiptPayload(
  payload: SignedSortReceiptPayload,
  identity: Ed25519KeyIdentity,
): Promise<{ sorterKey: string; sig: string }> {
  const sig = await signEd25519Raw(canonicalSortReceiptPayloadJSON(payload), identity.privateKey);
  return { sorterKey: identity.publicKeyBase64, sig: bytesToBase64(sig) };
}

export async function verifySortReceiptPayload(
  payload: SignedSortReceiptPayload,
  sorterKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  const key = base64ToBytes(sorterKeyBase64);
  const sig = base64ToBytes(sigBase64);
  if (!key || !sig) return false;
  return verifyEd25519Raw(canonicalSortReceiptPayloadJSON(payload), key, sig);
}

export function isOnDeviceModelVersion(modelVersion: string): boolean {
  const lower = modelVersion.trim().toLowerCase();
  return (
    lower.includes("gemini-nano") ||
    lower.includes("apple-foundation-models") ||
    lower.includes("on-device") ||
    lower.includes("on_device")
  );
}

export async function makeSignedSortRequest(params: {
  boardId: string;
  postId: string;
  rawText: string;
  authorUid: string;
  authorName: string;
  clientCreatedAt: number;
  knownStreets: readonly string[];
  identity: Ed25519KeyIdentity;
}): Promise<RelaySortRequest> {
  const cappedStreets = params.knownStreets
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 80);

  const payload: SignedRawNotePayload = {
    boardId: params.boardId,
    postId: params.postId,
    rawText: params.rawText,
    authorUid: params.authorUid,
    authorName: params.authorName,
    clientCreatedAt: params.clientCreatedAt,
  };
  const signed = await signRawNotePayload(payload, params.identity);
  return {
    boardId: params.boardId,
    postId: params.postId,
    rawText: params.rawText,
    authorUid: params.authorUid,
    authorName: params.authorName,
    clientCreatedAt: params.clientCreatedAt,
    knownStreets: cappedStreets,
    authorKey: signed.authorKey,
    rawNoteSig: signed.sig,
  };
}

export async function validateIncomingSortRequest(
  req: RelaySortRequest,
  expectedBoardId: string,
  localOnDeviceAvailable: boolean,
  lendingEnabled: boolean,
): Promise<SortRequestValidation> {
  if (!lendingEnabled) {
    return { valid: false, reason: "Compute lending is disabled" };
  }
  if (!localOnDeviceAvailable) {
    return { valid: false, reason: "On-device model is not available on this device" };
  }
  if (req.boardId !== expectedBoardId) {
    return { valid: false, reason: "Board mismatch" };
  }
  const trimmedText = req.rawText.trim();
  if (!trimmedText) {
    return { valid: false, reason: "Empty note" };
  }
  if (trimmedText.length > ON_DEVICE_MAX_CHARS) {
    return { valid: false, reason: "Note exceeds on-device character limit" };
  }
  if (isLikelyUnsupportedLanguage(req.rawText)) {
    return { valid: false, reason: "Unsupported language for on-device sorting" };
  }

  const ok = await verifyRawNotePayload(
    {
      boardId: req.boardId,
      postId: req.postId,
      rawText: req.rawText,
      authorUid: req.authorUid,
      authorName: req.authorName,
      clientCreatedAt: req.clientCreatedAt,
    },
    req.authorKey,
    req.rawNoteSig,
  );
  if (!ok) {
    return { valid: false, reason: "Invalid author signature on raw note" };
  }
  return { valid: true };
}

export async function buildSignedSortResponse(params: {
  request: RelaySortRequest;
  drafts: readonly StructuredCardDraft[];
  modelVersion: string;
  latencyMs: number;
  sorterUid: string;
  sorterName: string;
  identity: Ed25519KeyIdentity;
}): Promise<RelaySortResponse | null> {
  const cleanModelVersion = params.modelVersion.trim().slice(0, 80);
  if (!cleanModelVersion || !isOnDeviceModelVersion(cleanModelVersion)) {
    return null;
  }

  const cleanSorterName = params.sorterName.trim().slice(0, 60) || "Neighbor";
  const streetList = params.request.knownStreets
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 80);

  const quotedDrafts: Array<{ draft: StructuredCardDraft; verifiedQuote: string }> = [];
  for (const draft of params.drafts.slice(0, MAX_CARDS)) {
    const verifiedQuote = verifyQuote(draft.quote, params.request.rawText);
    if (verifiedQuote) {
      quotedDrafts.push({ draft, verifiedQuote });
    }
  }
  if (quotedDrafts.length === 0) {
    return null;
  }

  const items: RelaySortItem[] = [];
  const itemSigs: string[] = [];

  for (let index = 0; index < quotedDrafts.length; index += 1) {
    const { draft, verifiedQuote } = quotedDrafts[index];
    const cardId = `${params.request.postId}_${index}`;
    const cardClientCreatedAt = params.request.clientCreatedAt + index;
    const finalSummary = clampSummary(draft.summary) || "Neighborhood update";
    const peopleCount = normalizePeopleCount(draft.peopleCount);
    const locationHint = normalizeLocationHint(draft.locationHint);
    const street =
      draft.street && draft.street.trim().length > 0
        ? streetList.length === 0
          ? normalizeLocationHint(draft.street)
          : verifyStreet(draft.street, streetList)
        : null;

    const kind: Kind = (KINDS as readonly string[]).includes(draft.kind) ? draft.kind : "info";
    const category: Category = (CATEGORIES as readonly string[]).includes(draft.category)
      ? draft.category
      : "other";
    const urgency: Urgency = (URGENCIES as readonly string[]).includes(draft.urgency)
      ? draft.urgency
      : "normal";

    const attestation: SignedCardSortAttestationInput = {
      id: cardId,
      postId: params.request.postId,
      rawText: params.request.rawText,
      kind,
      category,
      urgency,
      summary: finalSummary,
      peopleCount,
      street,
      authorKey: params.request.authorKey,
      modelVersion: cleanModelVersion,
      clientCreatedAt: cardClientCreatedAt,
    };
    const signedItem = await signCardSortAttestation(attestation, params.identity);
    itemSigs.push(signedItem.sig);
    items.push({
      kind,
      category,
      urgency,
      summary: finalSummary,
      peopleCount,
      locationHint,
      street,
      quote: verifiedQuote,
      cardSortSig: signedItem.sig,
    });
  }

  const rawTextHash = await sha256Hex(params.request.rawText);
  const boundedLatency = Math.max(0, Math.trunc(params.latencyMs));
  const receipt: SignedSortReceiptPayload = {
    boardId: params.request.boardId,
    postId: params.request.postId,
    rawTextHash,
    modelVersion: cleanModelVersion,
    latencyMs: boundedLatency,
    sorterUid: params.sorterUid,
    sorterName: cleanSorterName,
    itemSigs,
  };
  const signedReceipt = await signSortReceiptPayload(receipt, params.identity);

  return {
    boardId: params.request.boardId,
    postId: params.request.postId,
    rawTextHash,
    items,
    modelVersion: cleanModelVersion,
    latencyMs: boundedLatency,
    sorterUid: params.sorterUid,
    sorterName: cleanSorterName,
    sorterKey: params.identity.publicKeyBase64,
    receiptSig: signedReceipt.sig,
  };
}

export async function verifySignedSortResponse(params: {
  response: RelaySortResponse;
  post: { id: string; rawText: string; clientCreatedAt: number };
  boardId: string;
  authorKey: string;
  knownStreets: readonly string[];
}): Promise<BorrowedSortVerification> {
  const { response: resp, post, boardId, authorKey, knownStreets } = params;
  if (resp.boardId !== boardId || resp.postId !== post.id) {
    return { accepted: false, reason: "Sort response does not match board or post" };
  }

  const expectedHash = await sha256Hex(post.rawText);
  if (resp.rawTextHash !== expectedHash) {
    return { accepted: false, reason: "Sort response text hash mismatch" };
  }

  if (!isOnDeviceModelVersion(resp.modelVersion)) {
    return { accepted: false, reason: "Sort response did not come from an on-device model" };
  }

  const cleanModelVersion = resp.modelVersion.trim();
  const cleanSorterName = resp.sorterName.trim().slice(0, 60);
  const cleanSorterUid = resp.sorterUid.trim();
  const cleanSorterKey = resp.sorterKey.trim();
  if (!cleanModelVersion || !cleanSorterName || !cleanSorterUid || !cleanSorterKey) {
    return { accepted: false, reason: "Sort response is missing sorter identity or model version" };
  }

  if (resp.items.length === 0 || resp.items.length > MAX_CARDS) {
    return { accepted: false, reason: "Sort response has invalid item count" };
  }

  const receiptOk = await verifySortReceiptPayload(
    {
      boardId: resp.boardId,
      postId: resp.postId,
      rawTextHash: resp.rawTextHash,
      modelVersion: resp.modelVersion,
      latencyMs: resp.latencyMs,
      sorterUid: resp.sorterUid,
      sorterName: resp.sorterName,
      itemSigs: resp.items.map((item) => item.cardSortSig),
    },
    cleanSorterKey,
    resp.receiptSig,
  );
  if (!receiptOk) {
    return { accepted: false, reason: "Invalid sort receipt signature" };
  }

  const streetList = knownStreets
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .slice(0, 80);

  const verifiedItems: VerifiedBorrowedCardDraft[] = [];
  for (let index = 0; index < resp.items.length; index += 1) {
    const item = resp.items[index];
    const trimmedSummary = item.summary.trim();
    if (!trimmedSummary || item.summary.length > MAX_SUMMARY_LENGTH) {
      return { accepted: false, reason: "Invalid summary length in sort response" };
    }

    if (item.peopleCount !== null && (item.peopleCount < 1 || item.peopleCount > MAX_PEOPLE_COUNT)) {
      return { accepted: false, reason: "Invalid peopleCount in sort response" };
    }

    const verifiedQuote = verifyQuote(item.quote, post.rawText);
    if (!verifiedQuote) {
      return { accepted: false, reason: "Sort response contains unverified quote" };
    }

    if (item.street !== null && streetList.length > 0) {
      if (verifyStreet(item.street, streetList) !== item.street) {
        return { accepted: false, reason: "Sort response street not in known streets" };
      }
    }

    const cardId = `${post.id}_${index}`;
    const cardCreatedAt = post.clientCreatedAt + index;
    const attestationOk = await verifyCardSortAttestation(
      {
        id: cardId,
        postId: post.id,
        rawText: post.rawText,
        kind: item.kind,
        category: item.category,
        urgency: item.urgency,
        summary: item.summary,
        peopleCount: item.peopleCount,
        street: item.street,
        authorKey,
        modelVersion: resp.modelVersion,
        clientCreatedAt: cardCreatedAt,
      },
      cleanSorterKey,
      item.cardSortSig,
    );
    if (!attestationOk) {
      return { accepted: false, reason: "Invalid card attestation signature" };
    }

    verifiedItems.push({
      draft: {
        kind: item.kind,
        category: item.category,
        urgency: item.urgency,
        summary: item.summary,
        peopleCount: item.peopleCount,
        locationHint: normalizeLocationHint(item.locationHint),
        street: item.street,
        quote: verifiedQuote,
      },
      cardId,
      cardClientCreatedAt: cardCreatedAt,
      cardSortSig: item.cardSortSig,
    });
  }

  return {
    accepted: true,
    items: verifiedItems,
    sorterName: cleanSorterName,
    sorterKey: cleanSorterKey,
    modelVersion: cleanModelVersion,
    latencyMs: Math.max(0, resp.latencyMs),
  };
}
