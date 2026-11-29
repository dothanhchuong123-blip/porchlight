import type { CalibrationProfileDoc, CardDoc, DistilledPatch } from "./types";
import {
  bytesToBase64,
  generateEd25519Identity,
  importEd25519Seed,
  signCardSortAttestation as signCardSortAttestationWithIdentity,
  signEd25519Raw,
  signRawNotePayload,
  signSortReceiptPayload,
  verifyCardSortAttestation as verifyCardSortAttestationSig,
  verifyRawNotePayload,
  verifySortReceiptPayload,
  type Ed25519KeyIdentity,
  type SignedCardSortAttestationInput,
  type SignedRawNotePayload,
  type SignedSortReceiptPayload,
} from "./zeroRadioLending";

export type SigState = "verified" | "invalid" | "none" | "unsupported";

export interface CardSignatureStatus {
  author: SigState;
  sorter: SigState;
  summary: string;
  hasFailure: boolean;
}

type CanonicalPayloadInput = Pick<
  CardDoc,
  | "id"
  | "postId"
  | "rawText"
  | "kind"
  | "category"
  | "urgency"
  | "summary"
  | "peopleCount"
  | "street"
  | "authorUid"
  | "authorName"
  | "clientCreatedAt"
>;

type CanonicalSortAttestationInput = Pick<
  CardDoc,
  | "id"
  | "postId"
  | "rawText"
  | "kind"
  | "category"
  | "urgency"
  | "summary"
  | "peopleCount"
  | "street"
  | "authorKey"
  | "modelVersion"
  | "clientCreatedAt"
>;

function decodeBase64Bytes(b64: string): Uint8Array<ArrayBuffer> | null {
  try {
    const normalized = b64.trim();
    if (!normalized) return null;
    const bin = atob(normalized);
    const bytes = new Uint8Array(new ArrayBuffer(bin.length));
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

function normalizeNullableInt(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value)
    ? String(Math.trunc(value))
    : "null";
}

function normalizeNullableString(value: string | null | undefined): string {
  return typeof value === "string" && value.trim().length > 0
    ? JSON.stringify(value)
    : "null";
}

/**
 * Deterministic canonical JSON matching Swift `CardSigner.canonicalJSON(for: SignedCardPayload)`
 * byte-for-byte (alphabetical keys, explicit nulls, RFC 8259 escaping, zero whitespace).
 */
export function canonicalCardPayloadJSON(card: CanonicalPayloadInput): string {
  const peopleJSON = normalizeNullableInt(card.peopleCount);
  const streetJSON = normalizeNullableString(card.street);

  return (
    "{" +
    `"authorName":${JSON.stringify(card.authorName)},` +
    `"authorUid":${JSON.stringify(card.authorUid)},` +
    `"category":${JSON.stringify(card.category)},` +
    `"clientCreatedAt":${Math.trunc(card.clientCreatedAt)},` +
    `"id":${JSON.stringify(card.id)},` +
    `"kind":${JSON.stringify(card.kind)},` +
    `"peopleCount":${peopleJSON},` +
    `"postId":${JSON.stringify(card.postId)},` +
    `"rawText":${JSON.stringify(card.rawText)},` +
    `"street":${streetJSON},` +
    `"summary":${JSON.stringify(card.summary)},` +
    `"urgency":${JSON.stringify(card.urgency)}` +
    "}"
  );
}

/**
 * Deterministic canonical JSON matching Swift `CardSigner.canonicalJSON(for: SignedCardSortAttestation)`
 * byte-for-byte.
 */
export function canonicalCardSortAttestationJSON(
  card: CanonicalSortAttestationInput,
): string | null {
  const authorKey = card.authorKey?.trim();
  const modelVersion = card.modelVersion?.trim();
  if (!authorKey || !modelVersion) {
    return null;
  }

  const peopleJSON = normalizeNullableInt(card.peopleCount);
  const streetJSON = normalizeNullableString(card.street);

  return (
    "{" +
    `"authorKey":${JSON.stringify(authorKey)},` +
    `"category":${JSON.stringify(card.category)},` +
    `"clientCreatedAt":${Math.trunc(card.clientCreatedAt)},` +
    `"id":${JSON.stringify(card.id)},` +
    `"kind":${JSON.stringify(card.kind)},` +
    `"modelVersion":${JSON.stringify(modelVersion)},` +
    `"peopleCount":${peopleJSON},` +
    `"postId":${JSON.stringify(card.postId)},` +
    `"rawText":${JSON.stringify(card.rawText)},` +
    `"street":${streetJSON},` +
    `"summary":${JSON.stringify(card.summary)},` +
    `"urgency":${JSON.stringify(card.urgency)}` +
    "}"
  );
}

export async function verifyEd25519Signature(
  canonicalJSON: string,
  keyBase64: string,
  sigBase64: string,
): Promise<"verified" | "invalid" | "unsupported"> {
  const keyBytes = decodeBase64Bytes(keyBase64);
  const sigBytes = decodeBase64Bytes(sigBase64);
  if (!keyBytes || keyBytes.length !== 32 || !sigBytes || sigBytes.length !== 64) {
    return "invalid";
  }

  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return "unsupported";
  }

  try {
    const key = await subtle.importKey("raw", keyBytes, { name: "Ed25519" }, false, ["verify"]);
    const encoded = new TextEncoder().encode(canonicalJSON);
    const message = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    message.set(encoded);
    const ok = await subtle.verify("Ed25519", key, sigBytes, message);
    return ok ? "verified" : "invalid";
  } catch (err) {
    if (
      err instanceof TypeError ||
      (err instanceof DOMException && err.name === "NotSupportedError")
    ) {
      return "unsupported";
    }
    return "invalid";
  }
}

const signatureVerifyCache = new Map<string, CardSignatureStatus>();
const MAX_SIG_CACHE_ENTRIES = 500;

function signatureCacheKey(
  card: CanonicalPayloadInput &
    Pick<CardDoc, "authorKey" | "sig" | "modelVersion" | "sortedByKey" | "sortedBySig">,
): string {
  return JSON.stringify([
    card.id,
    card.postId,
    card.rawText,
    card.kind,
    card.category,
    card.urgency,
    card.summary,
    card.peopleCount ?? null,
    card.street ?? null,
    card.authorUid,
    card.authorName,
    card.clientCreatedAt,
    card.authorKey ?? null,
    card.sig ?? null,
    card.modelVersion ?? null,
    card.sortedByKey ?? null,
    card.sortedBySig ?? null,
  ]);
}

/** True for a card created from a sound or QR packet by `compactCardToCardDoc`. */
export function isZeroRadioCarriedCard(card: Pick<CardDoc, "id" | "rawText">): boolean {
  return card.id.startsWith("zr-") && card.rawText.startsWith("[Synced via zero-radio packet] ");
}

export function getCachedCardSignatureStatus(
  card: CanonicalPayloadInput &
    Pick<CardDoc, "authorKey" | "sig" | "modelVersion" | "sortedByKey" | "sortedBySig">,
): CardSignatureStatus | null {
  return signatureVerifyCache.get(signatureCacheKey(card)) ?? null;
}

export async function verifyCardSignatures(
  card: CanonicalPayloadInput &
    Pick<CardDoc, "authorKey" | "sig" | "modelVersion" | "sortedByKey" | "sortedBySig">,
): Promise<CardSignatureStatus> {
  const key = signatureCacheKey(card);
  const cached = signatureVerifyCache.get(key);
  if (cached) {
    return cached;
  }

  const authorKey = card.authorKey?.trim() ?? "";
  const authorSig = card.sig?.trim() ?? "";
  let author: SigState = "none";
  // Cards that arrived by sound or QR carry the whole packet's signature
  // ("porchlight:wire:v1:"), which the receiving phone checked before adding them.
  // It cannot be re-checked as a per-card signature ("porchlight:card:v1:"), so
  // skip that check instead of reporting a false mismatch.
  const carriedPacket = isZeroRadioCarriedCard(card);

  if (!carriedPacket && (authorKey || authorSig)) {
    if (!authorKey || !authorSig) {
      author = "invalid";
    } else {
      author = await verifyEd25519Signature(
        canonicalCardPayloadJSON(card),
        authorKey,
        authorSig,
      );
    }
  }

  const sorterKey = card.sortedByKey?.trim() ?? "";
  const sorterSig = card.sortedBySig?.trim() ?? "";
  let sorter: SigState = "none";

  if (sorterKey || sorterSig) {
    const attestationJSON = canonicalCardSortAttestationJSON(card);
    if (!sorterKey || !sorterSig || !attestationJSON) {
      sorter = "invalid";
    } else {
      sorter = await verifyEd25519Signature(attestationJSON, sorterKey, sorterSig);
    }
  }

  const hasFailure = author === "invalid" || sorter === "invalid";
  let summary: string;
  if (hasFailure) {
    summary = "Signature mismatch";
  } else if (carriedPacket && sorter === "none") {
    summary = "Carried as a signed packet, checked by the phone that received it";
  } else if (author === "verified" && sorter === "verified") {
    summary = "Author + neighbor device verified (Ed25519)";
  } else if (author === "verified" && sorter === "none") {
    summary = "Author verified (Ed25519)";
  } else if (author === "unsupported" || sorter === "unsupported") {
    summary = "Signed (Ed25519 verification unavailable in this browser)";
  } else {
    summary = "Unsigned";
  }

  const status: CardSignatureStatus = { author, sorter, summary, hasFailure };
  if (signatureVerifyCache.size >= MAX_SIG_CACHE_ENTRIES) {
    signatureVerifyCache.clear();
  }
  signatureVerifyCache.set(key, status);
  return status;
}

const IDENTITY_DB_NAME = "porchlight-crypto";
const IDENTITY_STORE_NAME = "keys";
const IDENTITY_KEY_NAME = "device-ed25519-seed";
const WIRE_DOMAIN_PREFIX = "porchlight:wire:v1:";

let cachedIdentityPromise: Promise<Ed25519KeyIdentity> | null = null;

function readSeedFromIndexedDB(): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDENTITY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDENTITY_STORE_NAME)) {
          db.createObjectStore(IDENTITY_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDENTITY_STORE_NAME, "readonly");
          const getReq = tx.objectStore(IDENTITY_STORE_NAME).get(IDENTITY_KEY_NAME);
          getReq.onsuccess = () => {
            const val = getReq.result;
            db.close();
            if (val instanceof Uint8Array && val.length === 32) {
              resolve(val);
            } else {
              resolve(null);
            }
          };
          getReq.onerror = () => {
            db.close();
            resolve(null);
          };
        } catch {
          db.close();
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeSeedToIndexedDB(seed: Uint8Array): Promise<void> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve();
      return;
    }
    try {
      const req = indexedDB.open(IDENTITY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDENTITY_STORE_NAME)) {
          db.createObjectStore(IDENTITY_STORE_NAME);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          const tx = db.transaction(IDENTITY_STORE_NAME, "readwrite");
          tx.objectStore(IDENTITY_STORE_NAME).put(new Uint8Array(seed), IDENTITY_KEY_NAME);
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

/**
 * Loads or creates this browser's persistent Ed25519 device signing identity in IndexedDB
 * (matching Swift `CardSigner` Keychain storage). Falls back cleanly to in-memory keys in Node/tests.
 */
export async function getOrCreateDeviceEd25519Identity(): Promise<Ed25519KeyIdentity> {
  if (cachedIdentityPromise) {
    return cachedIdentityPromise;
  }
  cachedIdentityPromise = (async () => {
    const storedSeed = await readSeedFromIndexedDB();
    if (storedSeed) {
      try {
        return await importEd25519Seed(storedSeed);
      } catch {
        // Regenerate if stored seed is corrupted.
      }
    }
    const created = await generateEd25519Identity();
    await writeSeedToIndexedDB(created.seed);
    return created;
  })();
  return cachedIdentityPromise;
}

export async function signCardPayload(
  card: CanonicalPayloadInput,
  identity: Ed25519KeyIdentity,
): Promise<{ authorKey: string; sig: string }> {
  const sig = await signEd25519Raw(canonicalCardPayloadJSON(card), identity.privateKey);
  return { authorKey: identity.publicKeyBase64, sig: bytesToBase64(sig) };
}

export async function signRawNote(
  payload: SignedRawNotePayload,
  identity: Ed25519KeyIdentity,
): Promise<{ authorKey: string; sig: string }> {
  return signRawNotePayload(payload, identity);
}

export async function verifyRawNote(
  payload: SignedRawNotePayload,
  authorKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  return verifyRawNotePayload(payload, authorKeyBase64, sigBase64);
}

export async function signCardSortAttestation(
  payload: SignedCardSortAttestationInput,
  identity: Ed25519KeyIdentity,
): Promise<{ sorterKey: string; sig: string }> {
  return signCardSortAttestationWithIdentity(payload, identity);
}

export async function verifyCardSortAttestation(
  payload: SignedCardSortAttestationInput,
  sorterKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  return verifyCardSortAttestationSig(payload, sorterKeyBase64, sigBase64);
}

export async function signSortReceipt(
  payload: SignedSortReceiptPayload,
  identity: Ed25519KeyIdentity,
): Promise<{ sorterKey: string; sig: string }> {
  return signSortReceiptPayload(payload, identity);
}

export async function verifySortReceipt(
  payload: SignedSortReceiptPayload,
  sorterKeyBase64: string,
  sigBase64: string,
): Promise<boolean> {
  return verifySortReceiptPayload(payload, sorterKeyBase64, sigBase64);
}

/**
 * Signs raw PorchWirePacket header+payload bytes with `"porchlight:wire:v1:"` domain prefix.
 */
export async function signWirePacket(
  headerPlusPayload: Uint8Array,
  identity: Ed25519KeyIdentity,
): Promise<{ senderPubKey: Uint8Array<ArrayBuffer>; sig: Uint8Array<ArrayBuffer> }> {
  const prefix = new TextEncoder().encode(WIRE_DOMAIN_PREFIX);
  const message = new Uint8Array(new ArrayBuffer(prefix.length + headerPlusPayload.length));
  message.set(prefix, 0);
  message.set(headerPlusPayload, prefix.length);
  const sig = await signEd25519Raw(message, identity.privateKey);
  return { senderPubKey: identity.publicKey, sig };
}

/**
 * Signs a CalibrationProfileDoc with `"porchlight:cal:v1:"` domain-separated canonical JSON
 * matching Swift `CardSigner.signCalibrationProfile` byte-for-byte.
 */
export const CALIBRATION_DOMAIN_PREFIX = "porchlight:cal:v1:";

function formatFixed6(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const scaled = Math.round(safe * 1_000_000);
  const sign = scaled < 0 ? "-" : "";
  const abs = Math.abs(scaled);
  const whole = Math.floor(abs / 1_000_000);
  const frac = String(abs % 1_000_000).padStart(6, "0");
  return `${sign}${whole}.${frac}`;
}

function canonicalDistilledPatchJSON(patch: DistilledPatch): string {
  return (
    "{" +
    `"expectedCategory":${JSON.stringify(patch.expectedCategory)},` +
    `"expectedKind":${JSON.stringify(patch.expectedKind)},` +
    `"expectedUrgency":${JSON.stringify(patch.expectedUrgency)},` +
    `"patternLabel":${JSON.stringify(patch.patternLabel)},` +
    `"rationale":${JSON.stringify(patch.rationale)},` +
    `"syntheticExampleInput":${JSON.stringify(patch.syntheticExampleInput)}` +
    "}"
  );
}

/**
 * Domain-separated canonical JSON for CalibrationProfileDoc, matching Swift `ConformalCalibrator`
 * byte-for-byte with alphabetical keys, explicit fixed(6) numbers, and zero whitespace.
 */
export function canonicalCalibrationPayloadJSON(
  profile: Omit<CalibrationProfileDoc, "signerKey" | "sig">,
): string {
  const criticalRecallJSON =
    profile.criticalRecall !== null && Number.isFinite(profile.criticalRecall)
      ? formatFixed6(profile.criticalRecall)
      : "null";
  const patchesJSON =
    "[" + profile.patches.map(canonicalDistilledPatchJSON).join(",") + "]";

  return (
    CALIBRATION_DOMAIN_PREFIX +
    "{" +
    `"criticalRecall":${criticalRecallJSON},` +
    `"empiricalRisk":${formatFixed6(profile.empiricalRisk)},` +
    `"isWarmStart":${profile.isWarmStart ? "true" : "false"},` +
    `"modelFamily":${JSON.stringify(profile.modelFamily)},` +
    `"onDeviceCoverage":${formatFixed6(profile.onDeviceCoverage)},` +
    `"patches":${patchesJSON},` +
    `"sampleCount":${Math.trunc(profile.sampleCount)},` +
    `"signerUid":${JSON.stringify(profile.signerUid)},` +
    `"targetAlpha":${formatFixed6(profile.targetAlpha)},` +
    `"threshold":${formatFixed6(profile.threshold)},` +
    `"updatedAtMs":${Math.trunc(profile.updatedAtMs)},` +
    `"version":${Math.trunc(profile.version)}` +
    "}"
  );
}

export async function signCalibrationProfile(
  profile: Omit<CalibrationProfileDoc, "signerKey" | "sig">,
  identity: Ed25519KeyIdentity,
): Promise<CalibrationProfileDoc> {
  const canonical = canonicalCalibrationPayloadJSON(profile);
  const sigBytes = await signEd25519Raw(canonical, identity.privateKey);
  return {
    ...profile,
    signerKey: identity.publicKeyBase64,
    sig: bytesToBase64(sigBytes),
  };
}
