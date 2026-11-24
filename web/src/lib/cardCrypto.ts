import type { CardDoc } from "./types";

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

export async function verifyCardSignatures(
  card: CanonicalPayloadInput &
    Pick<CardDoc, "authorKey" | "sig" | "modelVersion" | "sortedByKey" | "sortedBySig">,
): Promise<CardSignatureStatus> {
  const authorKey = card.authorKey?.trim() ?? "";
  const authorSig = card.sig?.trim() ?? "";
  let author: SigState = "none";

  if (authorKey || authorSig) {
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
  } else if (author === "verified" && sorter === "verified") {
    summary = "Author + neighbor device verified (Ed25519)";
  } else if (author === "verified" && sorter === "none") {
    summary = "Author verified (Ed25519)";
  } else if (author === "unsupported" || sorter === "unsupported") {
    summary = "Signed (Ed25519 verification unavailable in this browser)";
  } else {
    summary = "Unsigned";
  }

  return { author, sorter, summary, hasFailure };
}
