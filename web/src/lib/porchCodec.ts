import {
  CATEGORIES,
  CARD_HAZARD_BLOCKAGES,
  CARD_STATUSES,
  KINDS,
  MODEL_FAMILIES,
  URGENCIES,
  type CardDoc,
  type CardHazardBlockage,
  type CalibrationProfileDoc,
  type CardStatus,
  type Category,
  type DistilledPatch,
  type Kind,
  type ModelFamily,
  type Urgency,
} from "./types";
import { normalizeStreetName } from "./validator";
import {
  base64ToBytes,
  bytesToBase64,
  bytesToHex,
  hexToBytes,
  sha256Bytes,
  signEd25519Raw,
  toArrayBufferBytes,
  verifyEd25519Raw,
  type Ed25519KeyIdentity,
  type RelayCard,
  type RelaySortItem,
  type RelaySortRequest,
  type RelaySortResponse,
} from "./zeroRadioLending";

export const PORCH_WIRE_MAGIC = [0x50, 0x4c] as const; // "PL"
export const PORCH_WIRE_VERSION = 0x01;
export const PORCH_WIRE_DOMAIN_PREFIX = "porchlight:wire:v1:";
export const PORCH_CAL_DOMAIN_PREFIX = "porchlight:cal:v1:";
export const EPOCH_2026_MS = 1_767_225_600_000; // 2026-01-01T00:00:00Z
export const MAX_STREET_DICT_ENTRIES = 254;
export const STREET_IDX_INLINE = 254;
export const STREET_IDX_NONE = 255;

export const PACKET_TYPE_COMPACT_CARDS = 0x01;
export const PACKET_TYPE_CALIBRATION_PROFILE = 0x02;
export const PACKET_TYPE_SORT_REQUEST = 0x03;
export const PACKET_TYPE_SORT_RESPONSE = 0x04;
export const PACKET_TYPE_FULL_RELAY_BUNDLE = 0x05;

export type PorchPacketType = 0x01 | 0x02 | 0x03 | 0x04 | 0x05;

export const FLAG_SUMMARY_ONLY = 0x0001;
export const FLAG_GZIP = 0x0002;

const HEADER_SIZE = 14;
const TRAILER_SIZE = 96; // 32B pubkey + 64B Ed25519 signature

/**
 * Fixed 64-entry disaster phrase table (indices 0..63 -> wire bytes 0x80..0xBF).
 * Pure ASCII (bytes <= 0x7E) so tokenizer behavior is 100% deterministic across TS & Swift.
 */
export const PORCH_DICT_V1: readonly string[] = [
  "drinking water",
  "available to share",
  "foot traffic only",
  "extension cord",
  "road blocked",
  "downed line",
  "power out",
  "washed out",
  "hours left",
  "wheelchair",
  "medication",
  "generator",
  "live wire",
  "need water",
  "bottled water",
  "oxygen tank",
  "concentrator",
  "refrigerat",
  "insulin",
  "elderly",
  "battery",
  "shelter",
  "formula",
  "trapped",
  "medical",
  "oxygen",
  "bridge ",
  "bridge",
  "people",
  "family",
  "water ",
  "needs ",
  "water",
  "need ",
  "power ",
  "power",
  "blocked",
  "flooded",
  "propane",
  "blanket",
  "diapers",
  "charg",
  "phone",
  "house",
  "street",
  "road ",
  "tree ",
  "down ",
  "help ",
  "food ",
  "fuel ",
  "can share",
  "have ",
  "with ",
  "from ",
  "near ",
  "only ",
  "left",
  "out ",
  "and ",
  "for ",
  "the ",
  " at ",
  " on ",
] as const;

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true });
const DICT_BYTES: readonly Uint8Array[] = PORCH_DICT_V1.map((entry) => UTF8_ENCODER.encode(entry));

const URGENCY_WIRE_ORDER: readonly Urgency[] = ["normal", "high", "critical"];

export interface StreetDictionaryEntry {
  index: number;
  name: string;
  normalizedKey: string;
}

export interface StreetDictionary {
  entries: readonly StreetDictionaryEntry[];
  byNormalized: ReadonlyMap<string, StreetDictionaryEntry>;
}

export interface CompactCardInput {
  id: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  status: CardStatus;
  aiSource: "on_device" | "cloud" | "pending";
  relayHops?: number | null;
  street?: string | null;
  locationHint?: string | null;
  peopleCount?: number | null;
  clientCreatedAt: number;
  summary: string;
  authorName: string;
  hazard?: { blockage: CardHazardBlockage } | null;
  deadline?: { hoursRemaining: number } | null;
  needsSecondCheck?: boolean;
}

export interface DecodedCompactCard {
  kind: Kind;
  urgency: Urgency;
  status: CardStatus;
  aiSource: "on_device" | "cloud";
  category: Category;
  relayHops: number;
  street: string | null;
  houseNumber: number | null;
  peopleCount: number | null;
  clientCreatedAt: number;
  cardIdHash8Hex: string;
  summary: string;
  authorName: string;
  hazardBlockage: CardHazardBlockage | null;
  deadlineHoursRemaining: number | null;
  needsSecondCheck: boolean;
}

export type DecodedWireBody =
  | { packetType: 0x01; cards: DecodedCompactCard[] }
  | { packetType: 0x02; profile: CalibrationProfileDoc }
  | { packetType: 0x03; request: RelaySortRequest }
  | { packetType: 0x04; response: RelaySortResponse }
  | { packetType: 0x05; cards: RelayCard[] };

export interface DecodedWirePacket {
  version: number;
  packetType: PorchPacketType;
  boardHash4Hex: string;
  flags: number;
  crc16: number;
  senderPubKeyBase64: string;
  signatureBase64: string;
  body: DecodedWireBody;
}

export type WireDecodeResult =
  | { ok: true; packet: DecodedWirePacket }
  | { ok: false; reason: string };

/**
 * Standard CRC-16/CCITT-FALSE (poly=0x1021, init=0xFFFF, no reflection, xorOut=0x0000).
 * Test vector: ASCII "123456789" -> 0x29B1.
 */
export function crc16CcittFalse(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc;
}

function compareUtf8BytesLex(a: string, b: string): number {
  const ab = UTF8_ENCODER.encode(a);
  const bb = UTF8_ENCODER.encode(b);
  const len = Math.min(ab.length, bb.length);
  for (let i = 0; i < len; i += 1) {
    if (ab[i] !== bb[i]) return ab[i] - bb[i];
  }
  return ab.length - bb.length;
}

/**
 * Builds the canonical 0..253 OSM street dictionary from board `streetNames`,
 * matching Swift `PorchCodec.buildStreetDictionary` identically.
 */
export function buildStreetDictionary(streetNames: readonly string[]): StreetDictionary {
  const seen = new Map<string, string>();
  for (const raw of streetNames) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const norm = normalizeStreetName(trimmed);
    if (!norm || seen.has(norm)) continue;
    seen.set(norm, trimmed);
  }

  const sortedKeys = Array.from(seen.keys()).sort(compareUtf8BytesLex).slice(0, MAX_STREET_DICT_ENTRIES);
  const entries: StreetDictionaryEntry[] = [];
  const byNormalized = new Map<string, StreetDictionaryEntry>();

  for (let i = 0; i < sortedKeys.length; i += 1) {
    const normalizedKey = sortedKeys[i];
    const name = seen.get(normalizedKey) ?? normalizedKey;
    const entry: StreetDictionaryEntry = { index: i, name, normalizedKey };
    entries.push(entry);
    byNormalized.set(normalizedKey, entry);
  }

  return { entries, byNormalized };
}

function truncateUtf8ByScalar(text: string, maxBytes: number): Uint8Array {
  const bytes = UTF8_ENCODER.encode(text);
  if (bytes.length <= maxBytes) return bytes;

  let out = "";
  let totalBytes = 0;
  for (const scalar of text) {
    const encoded = UTF8_ENCODER.encode(scalar);
    if (totalBytes + encoded.length > maxBytes) break;
    out += scalar;
    totalBytes += encoded.length;
  }
  return UTF8_ENCODER.encode(out);
}

/**
 * Greedy longest-match tokenizer over PORCH_DICT_V1 (tokens 0x80..0xBF,
 * literal ASCII 0x00..0x7E, non-ASCII/0x7F spans escaped via 0xFF <len> <bytes>).
 */
export function compressDisasterText(text: string): Uint8Array {
  const input = UTF8_ENCODER.encode(text);
  const out: number[] = [];
  let i = 0;

  while (i < input.length) {
    if (input[i] >= 0x7f) {
      const start = i;
      while (i < input.length && input[i] >= 0x7f && i - start < 255) {
        i += 1;
      }
      out.push(0xff, i - start);
      for (let k = start; k < i; k += 1) {
        out.push(input[k]);
      }
      continue;
    }

    let bestIdx = -1;
    let bestLen = 0;
    for (let d = 0; d < DICT_BYTES.length; d += 1) {
      const pat = DICT_BYTES[d];
      if (pat.length <= bestLen || i + pat.length > input.length) continue;
      let matched = true;
      for (let j = 0; j < pat.length; j += 1) {
        if (input[i + j] !== pat[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        bestIdx = d;
        bestLen = pat.length;
      }
    }

    if (bestIdx >= 0) {
      out.push(0x80 + bestIdx);
      i += bestLen;
    } else {
      out.push(input[i]);
      i += 1;
    }
  }

  return new Uint8Array(out);
}

export function decompressDisasterText(bytes: Uint8Array): string {
  const out: number[] = [];
  let i = 0;

  while (i < bytes.length) {
    const b = bytes[i];
    if (b <= 0x7e) {
      out.push(b);
      i += 1;
    } else if (b >= 0x80 && b <= 0xbf) {
      const entry = DICT_BYTES[b - 0x80];
      for (let j = 0; j < entry.length; j += 1) {
        out.push(entry[j]);
      }
      i += 1;
    } else if (b === 0xff) {
      if (i + 1 >= bytes.length) {
        throw new Error("Truncated non-ASCII escape in compressed text");
      }
      const len = bytes[i + 1];
      if (len < 1 || i + 2 + len > bytes.length) {
        throw new Error("Invalid non-ASCII escape length in compressed text");
      }
      for (let j = 0; j < len; j += 1) {
        out.push(bytes[i + 2 + j]);
      }
      i += 2 + len;
    } else {
      throw new Error(`Invalid PORCH_DICT_V1 byte 0x${b.toString(16)}`);
    }
  }

  return UTF8_DECODER.decode(new Uint8Array(out));
}

/**
 * Deterministic house number extractor shared byte-for-byte with Swift PorchCodec.
 */
export function extractHouseNumber(locationHint: string | null | undefined): number | null {
  if (!locationHint) return null;
  const trimmed = locationHint.replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  if (/^(?:at\s+)?(?:the\s+)?(?:corner|intersection)\s+of\b/i.test(trimmed)) {
    return null;
  }
  const withoutPrep = trimmed.replace(/^(?:at|on|near|by)\s+/i, "").trim();
  const withoutNo = withoutPrep.replace(/^(?:no\.?\s*|#\s*)/i, "");
  if (/^\d+(?:st|nd|rd|th)\b/i.test(withoutNo)) {
    return null;
  }
  const match = withoutNo.match(/^(\d{1,6})(?:-?[A-Za-z](?=\s|$)|(?=\s|$))/);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > 65535) {
    return null;
  }
  return parsed;
}

class BinaryWriter {
  private buf: number[] = [];

  writeUint8(v: number): void {
    this.buf.push(v & 0xff);
  }

  writeUint16BE(v: number): void {
    this.buf.push((v >>> 8) & 0xff, v & 0xff);
  }

  writeUint32BE(v: number): void {
    this.buf.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  }

  writeInt64BE(v: number): void {
    const big = BigInt(Math.trunc(v));
    for (let shift = 56n; shift >= 0n; shift -= 8n) {
      this.buf.push(Number((big >> shift) & 0xffn));
    }
  }

  writeBytes(bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i += 1) {
      this.buf.push(bytes[i]);
    }
  }

  writeStr8(text: string, maxBytes: number = 255): void {
    const bytes = truncateUtf8ByScalar(text, maxBytes);
    this.writeUint8(bytes.length);
    this.writeBytes(bytes);
  }

  writeStr16(text: string): void {
    const bytes = UTF8_ENCODER.encode(text);
    if (bytes.length > 65535) {
      throw new RangeError("String exceeds 65535 bytes");
    }
    this.writeUint16BE(bytes.length);
    this.writeBytes(bytes);
  }

  toUint8Array(): Uint8Array {
    return new Uint8Array(this.buf);
  }
}

class BinaryReader {
  private readonly bytes: Uint8Array;
  private offset: number;

  constructor(bytes: Uint8Array, offset: number = 0) {
    this.bytes = bytes;
    this.offset = offset;
  }

  get position(): number {
    return this.offset;
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  readUint8(): number {
    if (this.remaining < 1) throw new Error("Unexpected EOF reading uint8");
    const v = this.bytes[this.offset];
    this.offset += 1;
    return v;
  }

  readUint16BE(): number {
    if (this.remaining < 2) throw new Error("Unexpected EOF reading uint16");
    const v = (this.bytes[this.offset] << 8) | this.bytes[this.offset + 1];
    this.offset += 2;
    return v;
  }

  readUint32BE(): number {
    if (this.remaining < 4) throw new Error("Unexpected EOF reading uint32");
    const v =
      ((this.bytes[this.offset] << 24) >>> 0) |
      (this.bytes[this.offset + 1] << 16) |
      (this.bytes[this.offset + 2] << 8) |
      this.bytes[this.offset + 3];
    this.offset += 4;
    return v >>> 0;
  }

  readInt64BE(): number {
    if (this.remaining < 8) throw new Error("Unexpected EOF reading int64");
    let big = 0n;
    for (let i = 0; i < 8; i += 1) {
      big = (big << 8n) | BigInt(this.bytes[this.offset + i]);
    }
    this.offset += 8;
    if ((big & (1n << 63n)) !== 0n) {
      big -= 1n << 64n;
    }
    return Number(big);
  }

  readBytes(len: number): Uint8Array {
    if (len < 0 || this.remaining < len) {
      throw new Error(`Unexpected EOF reading ${len} bytes`);
    }
    const slice = this.bytes.subarray(this.offset, this.offset + len);
    this.offset += len;
    return slice;
  }

  readStr8(): string {
    const len = this.readUint8();
    return UTF8_DECODER.decode(this.readBytes(len));
  }

  readStr16(): string {
    const len = this.readUint16BE();
    return UTF8_DECODER.decode(this.readBytes(len));
  }
}

function compressSummaryClamped(summary: string): Uint8Array {
  const clean = summary.replace(/\s+/g, " ").trim() || "Neighborhood update";
  let candidate = clean;
  let compressed = compressDisasterText(candidate);
  while (compressed.length > 120 && candidate.length > 1) {
    const chars = Array.from(candidate);
    chars.pop();
    candidate = chars.join("");
    compressed = compressDisasterText(candidate);
  }
  if (compressed.length > 120) {
    return compressed.subarray(0, 120);
  }
  return compressed;
}

export async function computeBoardHash4(boardId: string): Promise<Uint8Array<ArrayBuffer>> {
  const normalized = boardId.trim().toLowerCase();
  const digest = await sha256Bytes(normalized);
  return toArrayBufferBytes(digest.subarray(0, 4));
}

export async function encodeCompactCard(
  card: CompactCardInput,
  streetDict: StreetDictionary,
): Promise<Uint8Array> {
  const kindIdx = KINDS.indexOf(card.kind);
  const urgencyIdx = URGENCY_WIRE_ORDER.indexOf(card.urgency);
  const statusIdx = CARD_STATUSES.indexOf(card.status);
  const catIdx = CATEGORIES.indexOf(card.category);

  const aiBit = card.aiSource === "cloud" ? 1 : 0;
  const houseNum = extractHouseNumber(card.locationHint);
  const hasHouseNum = houseNum !== null ? 1 : 0;

  const headerByte =
    ((kindIdx >= 0 ? kindIdx : 2) << 6) |
    ((urgencyIdx >= 0 ? urgencyIdx : 0) << 4) |
    ((statusIdx >= 0 ? statusIdx : 0) << 2) |
    (aiBit << 1) |
    hasHouseNum;

  const hops = Math.max(0, Math.min(8, Math.trunc(card.relayHops ?? 0)));
  const catHopsByte = (((catIdx >= 0 ? catIdx : 8) & 0x0f) << 4) | (hops & 0x0f);

  const trimmedStreet = card.street?.trim() ?? "";
  let streetIdx = STREET_IDX_NONE;
  let inlineStreetBytes: Uint8Array | null = null;
  if (trimmedStreet) {
    const norm = normalizeStreetName(trimmedStreet);
    const dictHit = norm ? streetDict.byNormalized.get(norm) : undefined;
    if (dictHit) {
      streetIdx = dictHit.index;
    } else {
      streetIdx = STREET_IDX_INLINE;
      inlineStreetBytes = truncateUtf8ByScalar(trimmedStreet, 48);
    }
  }

  const rawPeople = card.peopleCount;
  let peopleByte = 0;
  if (typeof rawPeople === "number" && Number.isFinite(rawPeople) && rawPeople >= 1) {
    peopleByte = Math.min(255, Math.trunc(rawPeople));
  }

  const deltaMinRaw = Math.floor((card.clientCreatedAt - EPOCH_2026_MS) / 60_000);
  const createdDeltaMin = Math.max(0, Math.min(0xffffffff, deltaMinRaw));

  const cardIdDigest = await sha256Bytes(card.id);
  const cardIdHash8 = cardIdDigest.subarray(0, 8);

  const compSummary = compressSummaryClamped(card.summary);
  const authorNameClean = card.authorName.trim() || "Neighbor";
  const authorBytes = truncateUtf8ByScalar(authorNameClean, 24);

  const hasHazard = card.hazard != null;
  const hasDeadlineHours =
    card.deadline != null &&
    Number.isFinite(card.deadline.hoursRemaining) &&
    card.deadline.hoursRemaining > 0;
  const needsSecondCheck = Boolean(card.needsSecondCheck);

  const optFlags =
    (hasHazard ? 0x01 : 0) |
    (hasDeadlineHours ? 0x02 : 0) |
    (needsSecondCheck ? 0x04 : 0);

  const writer = new BinaryWriter();
  writer.writeUint8(headerByte);
  writer.writeUint8(catHopsByte);
  writer.writeUint8(streetIdx);
  if (houseNum !== null) {
    writer.writeUint16BE(houseNum);
  }
  if (inlineStreetBytes !== null) {
    writer.writeUint8(inlineStreetBytes.length);
    writer.writeBytes(inlineStreetBytes);
  }
  writer.writeUint8(peopleByte);
  writer.writeUint32BE(createdDeltaMin);
  writer.writeBytes(cardIdHash8);
  writer.writeUint8(compSummary.length);
  writer.writeBytes(compSummary);
  writer.writeUint8(authorBytes.length);
  writer.writeBytes(authorBytes);
  writer.writeUint8(optFlags);

  if (hasHazard && card.hazard) {
    const hazardIdx = CARD_HAZARD_BLOCKAGES.indexOf(card.hazard.blockage);
    writer.writeUint8(hazardIdx >= 0 ? hazardIdx : 0);
  }
  if (hasDeadlineHours && card.deadline) {
    const tenths = Math.max(1, Math.min(65535, Math.round(card.deadline.hoursRemaining * 10)));
    writer.writeUint16BE(tenths);
  }

  return writer.toUint8Array();
}

export function decodeCompactCardFromReader(
  reader: BinaryReader,
  streetDict: StreetDictionary,
): DecodedCompactCard {
  const headerByte = reader.readUint8();
  const kindIdx = (headerByte >>> 6) & 0x03;
  const urgencyIdx = (headerByte >>> 4) & 0x03;
  const statusIdx = (headerByte >>> 2) & 0x03;
  const aiBit = (headerByte >>> 1) & 0x01;
  const hasHouseNum = (headerByte & 0x01) === 1;

  if (kindIdx >= KINDS.length) throw new Error(`Invalid compact card kind index ${kindIdx}`);
  if (urgencyIdx >= URGENCY_WIRE_ORDER.length) {
    throw new Error(`Invalid compact card urgency index ${urgencyIdx}`);
  }
  if (statusIdx >= CARD_STATUSES.length) {
    throw new Error(`Invalid compact card status index ${statusIdx}`);
  }

  const catHopsByte = reader.readUint8();
  const catIdx = (catHopsByte >>> 4) & 0x0f;
  const relayHops = catHopsByte & 0x0f;
  if (catIdx >= CATEGORIES.length) throw new Error(`Invalid compact card category ${catIdx}`);

  const streetIdx = reader.readUint8();
  const houseNumber = hasHouseNum ? reader.readUint16BE() : null;

  let street: string | null = null;
  if (streetIdx === STREET_IDX_INLINE) {
    const len = reader.readUint8();
    if (len < 1 || len > 48) {
      throw new Error(`Invalid inline street length ${len}`);
    }
    street = UTF8_DECODER.decode(reader.readBytes(len));
  } else if (streetIdx !== STREET_IDX_NONE) {
    if (streetIdx >= streetDict.entries.length) {
      throw new Error(`Unknown street dictionary index ${streetIdx}`);
    }
    street = streetDict.entries[streetIdx].name;
  }

  const peopleByte = reader.readUint8();
  const peopleCount = peopleByte === 0 ? null : peopleByte;

  const createdDeltaMin = reader.readUint32BE();
  const clientCreatedAt = EPOCH_2026_MS + createdDeltaMin * 60_000;

  const cardIdHash8 = reader.readBytes(8);
  const cardIdHash8Hex = bytesToHex(cardIdHash8);

  const summaryLen = reader.readUint8();
  if (summaryLen < 1 || summaryLen > 120) {
    throw new Error(`Invalid compressed summary length ${summaryLen}`);
  }
  const summary = decompressDisasterText(reader.readBytes(summaryLen));

  const authorLen = reader.readUint8();
  if (authorLen < 1 || authorLen > 24) {
    throw new Error(`Invalid author name length ${authorLen}`);
  }
  const authorName = UTF8_DECODER.decode(reader.readBytes(authorLen));

  const optFlags = reader.readUint8();
  const hasHazard = (optFlags & 0x01) !== 0;
  const hasDeadlineHours = (optFlags & 0x02) !== 0;
  const needsSecondCheck = (optFlags & 0x04) !== 0;

  let hazardBlockage: CardHazardBlockage | null = null;
  if (hasHazard) {
    const hByte = reader.readUint8();
    if (hByte >= CARD_HAZARD_BLOCKAGES.length) {
      throw new Error(`Invalid hazard index ${hByte}`);
    }
    hazardBlockage = CARD_HAZARD_BLOCKAGES[hByte];
  }

  let deadlineHoursRemaining: number | null = null;
  if (hasDeadlineHours) {
    const tenths = reader.readUint16BE();
    deadlineHoursRemaining = tenths / 10;
  }

  return {
    kind: KINDS[kindIdx],
    urgency: URGENCY_WIRE_ORDER[urgencyIdx],
    status: CARD_STATUSES[statusIdx],
    aiSource: aiBit === 1 ? "cloud" : "on_device",
    category: CATEGORIES[catIdx],
    relayHops,
    street,
    houseNumber,
    peopleCount,
    clientCreatedAt,
    cardIdHash8Hex,
    summary,
    authorName,
    hazardBlockage,
    deadlineHoursRemaining,
    needsSecondCheck,
  };
}

export function decodeCompactCard(
  bytes: Uint8Array,
  streetDict: StreetDictionary,
): DecodedCompactCard {
  const reader = new BinaryReader(bytes, 0);
  const decoded = decodeCompactCardFromReader(reader, streetDict);
  if (reader.remaining !== 0) {
    throw new Error(`Trailing ${reader.remaining} bytes in compact card`);
  }
  return decoded;
}

/**
 * Converts a decoded summary-only compact card into a displayable `CardDoc` with honest
 * zero-radio provenance ("Carried via sound" / "Carried via optical QR").
 */
export function compactCardToCardDoc(
  decoded: DecodedCompactCard,
  opts: {
    carrier: "sound" | "qr";
    senderPubKeyBase64: string;
    signatureBase64: string;
    receivedAtMs: number;
  },
): CardDoc {
  const locationHint =
    decoded.houseNumber !== null && decoded.street
      ? `${decoded.houseNumber} ${decoded.street}`
      : decoded.street;
  const provenanceLabel =
    opts.carrier === "sound" ? "Carried via sound" : "Carried via optical QR";

  return {
    id: `zr-${decoded.cardIdHash8Hex}`,
    postId: `zr-post-${decoded.cardIdHash8Hex}`,
    rawText: `[Synced via zero-radio packet] ${decoded.summary}`,
    kind: decoded.kind,
    category: decoded.category,
    urgency: decoded.urgency,
    summary: decoded.summary,
    peopleCount: decoded.peopleCount,
    locationHint,
    street: decoded.street,
    duplicateOf: null,
    geo: null,
    status: decoded.status,
    aiSource: decoded.aiSource,
    routeCode: "neighbor_device",
    routeReason: provenanceLabel,
    fallbackReason: null,
    latencyMs: null,
    modelVersion: null,
    authorUid: `zr:${opts.senderPubKeyBase64.slice(0, 12)}`,
    authorName: decoded.authorName,
    clientCreatedAt: decoded.clientCreatedAt,
    createdAtMs: decoded.clientCreatedAt,
    hasPendingWrites: true,
    authorKey: opts.senderPubKeyBase64,
    sig: opts.signatureBase64,
    relayedBy: null,
    relayedByName: provenanceLabel,
    relayHops: Math.min(8, decoded.relayHops + 1),
    statusUpdatedAt: opts.receivedAtMs,
    needsSecondCheck: decoded.needsSecondCheck,
    hazard: decoded.hazardBlockage
      ? { blockage: decoded.hazardBlockage, quote: decoded.summary }
      : null,
    deadline:
      decoded.deadlineHoursRemaining !== null
        ? {
            hoursRemaining: decoded.deadlineHoursRemaining,
            deadlineAtMs: decoded.clientCreatedAt + Math.round(decoded.deadlineHoursRemaining * 3_600_000),
            resourceLabel: "Time-sensitive need",
            quote: decoded.summary,
          }
        : null,
  };
}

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
 * Matches `conformal.ts` & `ConformalCalibrator.swift` `"porchlight:cal:v1:"` canonical string byte-for-byte.
 */
export function canonicalCalibrationSignableString(
  profile: Omit<CalibrationProfileDoc, "signerKey" | "sig">,
): string {
  const criticalRecallJSON =
    profile.criticalRecall !== null && Number.isFinite(profile.criticalRecall)
      ? formatFixed6(profile.criticalRecall)
      : "null";
  const patchesJSON = "[" + profile.patches.map(canonicalDistilledPatchJSON).join(",") + "]";

  return (
    PORCH_CAL_DOMAIN_PREFIX +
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

export function serializeCalibrationProfileWireJSON(profile: CalibrationProfileDoc): string {
  const criticalRecallJSON =
    profile.criticalRecall !== null && Number.isFinite(profile.criticalRecall)
      ? formatFixed6(profile.criticalRecall)
      : "null";
  const patchesJSON = "[" + profile.patches.map(canonicalDistilledPatchJSON).join(",") + "]";

  return (
    "{" +
    `"criticalRecall":${criticalRecallJSON},` +
    `"empiricalRisk":${formatFixed6(profile.empiricalRisk)},` +
    `"isWarmStart":${profile.isWarmStart ? "true" : "false"},` +
    `"modelFamily":${JSON.stringify(profile.modelFamily)},` +
    `"onDeviceCoverage":${formatFixed6(profile.onDeviceCoverage)},` +
    `"patches":${patchesJSON},` +
    `"sampleCount":${Math.trunc(profile.sampleCount)},` +
    `"sig":${JSON.stringify(profile.sig)},` +
    `"signerKey":${JSON.stringify(profile.signerKey)},` +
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
  const sigBytes = await signEd25519Raw(
    canonicalCalibrationSignableString(profile),
    identity.privateKey,
  );
  return {
    ...profile,
    signerKey: identity.publicKeyBase64,
    sig: bytesToBase64(sigBytes),
  };
}

export async function verifyCalibrationProfileSignature(
  profile: CalibrationProfileDoc,
): Promise<boolean> {
  const key = base64ToBytes(profile.signerKey);
  const sig = base64ToBytes(profile.sig);
  if (!key || !sig) return false;
  return verifyEd25519Raw(canonicalCalibrationSignableString(profile), key, sig);
}

function parseCalibrationProfileWireJSON(rawJson: string): CalibrationProfileDoc {
  const parsed: unknown = JSON.parse(rawJson);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("Invalid calibration JSON object");
  }
  const obj = parsed as Record<string, unknown>;
  const modelFamily = obj.modelFamily;
  if (
    typeof modelFamily !== "string" ||
    !(MODEL_FAMILIES as readonly string[]).includes(modelFamily)
  ) {
    throw new Error("Invalid calibration modelFamily");
  }

  if (
    typeof obj.version !== "number" ||
    typeof obj.targetAlpha !== "number" ||
    typeof obj.threshold !== "number" ||
    typeof obj.sampleCount !== "number" ||
    typeof obj.isWarmStart !== "boolean" ||
    typeof obj.empiricalRisk !== "number" ||
    typeof obj.onDeviceCoverage !== "number" ||
    !Array.isArray(obj.patches) ||
    typeof obj.updatedAtMs !== "number" ||
    typeof obj.signerUid !== "string" ||
    typeof obj.signerKey !== "string" ||
    typeof obj.sig !== "string"
  ) {
    throw new Error("Missing calibration profile fields");
  }

  const criticalRecall =
    obj.criticalRecall === null || obj.criticalRecall === undefined
      ? null
      : typeof obj.criticalRecall === "number"
        ? obj.criticalRecall
        : (() => {
            throw new Error("Invalid criticalRecall");
          })();

  const patches: DistilledPatch[] = obj.patches.slice(0, 3).map((p) => {
    if (typeof p !== "object" || p === null || Array.isArray(p)) {
      throw new Error("Invalid distilled patch entry");
    }
    const patch = p as Record<string, unknown>;
    if (
      typeof patch.patternLabel !== "string" ||
      typeof patch.syntheticExampleInput !== "string" ||
      typeof patch.expectedKind !== "string" ||
      typeof patch.expectedCategory !== "string" ||
      typeof patch.expectedUrgency !== "string" ||
      typeof patch.rationale !== "string" ||
      !(KINDS as readonly string[]).includes(patch.expectedKind) ||
      !(CATEGORIES as readonly string[]).includes(patch.expectedCategory) ||
      !(URGENCIES as readonly string[]).includes(patch.expectedUrgency)
    ) {
      throw new Error("Invalid distilled patch fields");
    }
    return {
      patternLabel: patch.patternLabel,
      syntheticExampleInput: patch.syntheticExampleInput,
      expectedKind: patch.expectedKind as Kind,
      expectedCategory: patch.expectedCategory as Category,
      expectedUrgency: patch.expectedUrgency as Urgency,
      rationale: patch.rationale,
    };
  });

  return {
    modelFamily: modelFamily as ModelFamily,
    version: Math.trunc(obj.version),
    targetAlpha: obj.targetAlpha,
    threshold: obj.threshold,
    sampleCount: Math.trunc(obj.sampleCount),
    isWarmStart: obj.isWarmStart,
    empiricalRisk: obj.empiricalRisk,
    onDeviceCoverage: obj.onDeviceCoverage,
    criticalRecall,
    patches,
    updatedAtMs: Math.trunc(obj.updatedAtMs),
    signerUid: obj.signerUid,
    signerKey: obj.signerKey,
    sig: obj.sig,
  };
}

function encodeSortRequestBody(req: RelaySortRequest): Uint8Array {
  const writer = new BinaryWriter();
  writer.writeStr16(req.boardId);
  writer.writeStr16(req.postId);
  writer.writeStr16(req.authorUid);
  writer.writeStr16(req.authorName);
  writer.writeInt64BE(req.clientCreatedAt);
  writer.writeStr16(req.rawText);

  const streets = req.knownStreets.slice(0, 80);
  writer.writeUint8(streets.length);
  for (const s of streets) {
    writer.writeStr8(s, 120);
  }

  const authorKey = base64ToBytes(req.authorKey);
  const rawNoteSig = base64ToBytes(req.rawNoteSig);
  if (!authorKey || authorKey.length !== 32 || !rawNoteSig || rawNoteSig.length !== 64) {
    throw new Error("Invalid Ed25519 key or signature in RelaySortRequest");
  }
  writer.writeBytes(authorKey);
  writer.writeBytes(rawNoteSig);
  return writer.toUint8Array();
}

function decodeSortRequestBody(payload: Uint8Array): RelaySortRequest {
  const reader = new BinaryReader(payload, 0);
  const boardId = reader.readStr16();
  const postId = reader.readStr16();
  const authorUid = reader.readStr16();
  const authorName = reader.readStr16();
  const clientCreatedAt = reader.readInt64BE();
  const rawText = reader.readStr16();

  const streetCount = reader.readUint8();
  const knownStreets: string[] = [];
  for (let i = 0; i < streetCount; i += 1) {
    knownStreets.push(reader.readStr8());
  }

  const authorKey = bytesToBase64(reader.readBytes(32));
  const rawNoteSig = bytesToBase64(reader.readBytes(64));
  if (reader.remaining !== 0) {
    throw new Error("Trailing bytes in SORT_REQUEST payload");
  }

  return {
    boardId,
    postId,
    rawText,
    authorUid,
    authorName,
    clientCreatedAt,
    knownStreets,
    authorKey,
    rawNoteSig,
  };
}

function encodeSortResponseBody(resp: RelaySortResponse): Uint8Array {
  const writer = new BinaryWriter();
  writer.writeStr16(resp.boardId);
  writer.writeStr16(resp.postId);

  const rawTextHashBytes = hexToBytes(resp.rawTextHash);
  if (!rawTextHashBytes || rawTextHashBytes.length !== 32) {
    throw new Error("Invalid rawTextHash hex in RelaySortResponse");
  }
  writer.writeBytes(rawTextHashBytes);
  writer.writeStr8(resp.modelVersion, 80);
  writer.writeUint32BE(Math.max(0, Math.trunc(resp.latencyMs)));
  writer.writeStr16(resp.sorterUid);
  writer.writeStr8(resp.sorterName, 60);

  const sorterKey = base64ToBytes(resp.sorterKey);
  const receiptSig = base64ToBytes(resp.receiptSig);
  if (!sorterKey || sorterKey.length !== 32 || !receiptSig || receiptSig.length !== 64) {
    throw new Error("Invalid sorterKey or receiptSig in RelaySortResponse");
  }
  writer.writeBytes(sorterKey);
  writer.writeBytes(receiptSig);

  writer.writeUint8(resp.items.length);
  for (const item of resp.items) {
    const kindIdx = Math.max(0, KINDS.indexOf(item.kind));
    const urgencyIdx = Math.max(0, URGENCY_WIRE_ORDER.indexOf(item.urgency));
    const catIdx = Math.max(0, CATEGORIES.indexOf(item.category));
    writer.writeUint8(((kindIdx & 0x03) << 6) | ((urgencyIdx & 0x03) << 4) | (catIdx & 0x0f));

    const hasPeople = typeof item.peopleCount === "number" && item.peopleCount >= 1;
    const hasLoc = typeof item.locationHint === "string" && item.locationHint.length > 0;
    const hasStreet = typeof item.street === "string" && item.street.length > 0;
    const hasQuote = typeof item.quote === "string" && item.quote.length > 0;

    writer.writeUint8(
      (hasPeople ? 0x01 : 0) |
        (hasLoc ? 0x02 : 0) |
        (hasStreet ? 0x04 : 0) |
        (hasQuote ? 0x08 : 0),
    );
    if (hasPeople && item.peopleCount !== null) {
      writer.writeUint16BE(Math.min(65535, Math.trunc(item.peopleCount)));
    }
    const compSummary = compressSummaryClamped(item.summary);
    writer.writeUint8(compSummary.length);
    writer.writeBytes(compSummary);

    if (hasLoc && item.locationHint) writer.writeStr8(item.locationHint, 120);
    if (hasStreet && item.street) writer.writeStr8(item.street, 120);
    if (hasQuote && item.quote) writer.writeStr16(item.quote);

    const cardSig = base64ToBytes(item.cardSortSig);
    if (!cardSig || cardSig.length !== 64) {
      throw new Error("Invalid cardSortSig in RelaySortResponse");
    }
    writer.writeBytes(cardSig);
  }

  return writer.toUint8Array();
}

function decodeSortResponseBody(payload: Uint8Array): RelaySortResponse {
  const reader = new BinaryReader(payload, 0);
  const boardId = reader.readStr16();
  const postId = reader.readStr16();
  const rawTextHash = bytesToHex(reader.readBytes(32));
  const modelVersion = reader.readStr8();
  const latencyMs = reader.readUint32BE();
  const sorterUid = reader.readStr16();
  const sorterName = reader.readStr8();
  const sorterKey = bytesToBase64(reader.readBytes(32));
  const receiptSig = bytesToBase64(reader.readBytes(64));

  const itemCount = reader.readUint8();
  if (itemCount < 1 || itemCount > 4) {
    throw new Error(`Invalid SORT_RESPONSE item count ${itemCount}`);
  }

  const items: RelaySortItem[] = [];
  for (let i = 0; i < itemCount; i += 1) {
    const enumsByte = reader.readUint8();
    const kindIdx = (enumsByte >>> 6) & 0x03;
    const urgencyIdx = (enumsByte >>> 4) & 0x03;
    const catIdx = enumsByte & 0x0f;
    if (
      kindIdx >= KINDS.length ||
      urgencyIdx >= URGENCY_WIRE_ORDER.length ||
      catIdx >= CATEGORIES.length
    ) {
      throw new Error("Invalid SORT_RESPONSE item enums");
    }

    const flagsByte = reader.readUint8();
    const peopleCount = (flagsByte & 0x01) !== 0 ? reader.readUint16BE() : null;
    const compLen = reader.readUint8();
    if (compLen < 1 || compLen > 120) {
      throw new Error("Invalid SORT_RESPONSE summary length");
    }
    const summary = decompressDisasterText(reader.readBytes(compLen));
    const locationHint = (flagsByte & 0x02) !== 0 ? reader.readStr8() : null;
    const street = (flagsByte & 0x04) !== 0 ? reader.readStr8() : null;
    const quote = (flagsByte & 0x08) !== 0 ? reader.readStr16() : null;
    const cardSortSig = bytesToBase64(reader.readBytes(64));

    items.push({
      kind: KINDS[kindIdx],
      category: CATEGORIES[catIdx],
      urgency: URGENCY_WIRE_ORDER[urgencyIdx],
      summary,
      peopleCount,
      locationHint,
      street,
      quote,
      cardSortSig,
    });
  }

  if (reader.remaining !== 0) {
    throw new Error("Trailing bytes in SORT_RESPONSE payload");
  }

  return {
    boardId,
    postId,
    rawTextHash,
    items,
    modelVersion,
    latencyMs,
    sorterUid,
    sorterName,
    sorterKey,
    receiptSig,
  };
}

async function gzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === "undefined") {
    throw new Error("CompressionStream unavailable");
  }
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  await writer.write(toArrayBufferBytes(bytes));
  await writer.close();
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function gunzipBytes(bytes: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("DecompressionStream unavailable");
  }
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  await writer.write(toArrayBufferBytes(bytes));
  await writer.close();
  const buf = await new Response(stream.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function serializeRelayCardJSON(c: RelayCard): string {
  const parts: string[] = [
    `"aiSource":${JSON.stringify(c.aiSource)}`,
    `"authorKey":${JSON.stringify(c.authorKey)}`,
    `"authorName":${JSON.stringify(c.authorName)}`,
    `"authorUid":${JSON.stringify(c.authorUid)}`,
  ];
  if (c.calibrationProfileVersion !== undefined && c.calibrationProfileVersion !== null) {
    parts.push(`"calibrationProfileVersion":${Math.trunc(c.calibrationProfileVersion)}`);
  }
  parts.push(
    `"category":${JSON.stringify(c.category)}`,
    `"clientCreatedAt":${Math.trunc(c.clientCreatedAt)}`,
  );
  if (c.conformalScore !== undefined && c.conformalScore !== null) {
    parts.push(`"conformalScore":${c.conformalScore}`);
  }
  if (c.conformalThreshold !== undefined && c.conformalThreshold !== null) {
    parts.push(`"conformalThreshold":${c.conformalThreshold}`);
  }
  if (c.deadline !== undefined && c.deadline !== null) {
    parts.push(`"deadline":${JSON.stringify(c.deadline)}`);
  }
  if (c.deferredFromOnDevice !== undefined && c.deferredFromOnDevice !== null) {
    parts.push(`"deferredFromOnDevice":${c.deferredFromOnDevice ? "true" : "false"}`);
  }
  parts.push(
    `"duplicateOf":${c.duplicateOf === null ? "null" : JSON.stringify(c.duplicateOf)}`,
    `"fallbackReason":${c.fallbackReason === null ? "null" : JSON.stringify(c.fallbackReason)}`,
    `"geo":${c.geo === null ? "null" : `{"accuracyM":${c.geo.accuracyM},"lat":${c.geo.lat},"lng":${c.geo.lng}}`}`,
  );
  if (c.hazard !== undefined && c.hazard !== null) {
    parts.push(`"hazard":${JSON.stringify(c.hazard)}`);
  }
  parts.push(
    `"id":${JSON.stringify(c.id)}`,
    `"kind":${JSON.stringify(c.kind)}`,
    `"latencyMs":${c.latencyMs === null ? "null" : Math.trunc(c.latencyMs)}`,
    `"locationHint":${c.locationHint === null ? "null" : JSON.stringify(c.locationHint)}`,
    `"modelVersion":${c.modelVersion === null ? "null" : JSON.stringify(c.modelVersion)}`,
  );
  if (c.needsSecondCheck !== undefined && c.needsSecondCheck !== null) {
    parts.push(`"needsSecondCheck":${c.needsSecondCheck ? "true" : "false"}`);
  }
  parts.push(
    `"peopleCount":${c.peopleCount === null ? "null" : Math.trunc(c.peopleCount)}`,
    `"postId":${JSON.stringify(c.postId)}`,
    `"rawText":${JSON.stringify(c.rawText)}`,
    `"relayHops":${Math.trunc(c.relayHops)}`,
    `"relayedBy":${c.relayedBy === null ? "null" : JSON.stringify(c.relayedBy)}`,
    `"relayedByName":${c.relayedByName === null ? "null" : JSON.stringify(c.relayedByName)}`,
    `"routeCode":${JSON.stringify(c.routeCode)}`,
    `"routeReason":${JSON.stringify(c.routeReason)}`,
    `"sig":${JSON.stringify(c.sig)}`,
    `"sortedByKey":${c.sortedByKey === null ? "null" : JSON.stringify(c.sortedByKey)}`,
    `"sortedByName":${c.sortedByName === null ? "null" : JSON.stringify(c.sortedByName)}`,
    `"sortedBySig":${c.sortedBySig === null ? "null" : JSON.stringify(c.sortedBySig)}`,
    `"status":${JSON.stringify(c.status)}`,
    `"statusUpdatedAt":${Math.trunc(c.statusUpdatedAt)}`,
    `"street":${c.street === null ? "null" : JSON.stringify(c.street)}`,
    `"summary":${JSON.stringify(c.summary)}`,
  );
  if (c.supplyCapability !== undefined && c.supplyCapability !== null) {
    parts.push(`"supplyCapability":${JSON.stringify(c.supplyCapability)}`);
  }
  parts.push(`"urgency":${JSON.stringify(c.urgency)}`);
  return `{${parts.join(",")}}`;
}

export type WirePacketBodyInput =
  | { packetType: 0x01; cards: readonly CompactCardInput[] }
  | { packetType: 0x02; profile: CalibrationProfileDoc }
  | { packetType: 0x03; request: RelaySortRequest }
  | { packetType: 0x04; response: RelaySortResponse }
  | { packetType: 0x05; cards: readonly RelayCard[]; gzip?: boolean };

/**
 * Encodes a typed payload into a CRC-16 + Ed25519-signed `PorchWirePacket`.
 */
export async function encodeWirePacket(params: {
  boardId: string;
  streetDict: StreetDictionary;
  identity: Ed25519KeyIdentity;
  body: WirePacketBodyInput;
}): Promise<Uint8Array> {
  const { boardId, streetDict, identity, body } = params;
  let flags = 0;
  let payload: Uint8Array;

  switch (body.packetType) {
    case PACKET_TYPE_COMPACT_CARDS: {
      if (body.cards.length > 255) {
        throw new RangeError("Compact card packet supports at most 255 cards");
      }
      flags |= FLAG_SUMMARY_ONLY;
      const writer = new BinaryWriter();
      writer.writeUint8(body.cards.length);
      for (const card of body.cards) {
        writer.writeBytes(await encodeCompactCard(card, streetDict));
      }
      payload = writer.toUint8Array();
      break;
    }
    case PACKET_TYPE_CALIBRATION_PROFILE: {
      payload = UTF8_ENCODER.encode(serializeCalibrationProfileWireJSON(body.profile));
      break;
    }
    case PACKET_TYPE_SORT_REQUEST: {
      payload = encodeSortRequestBody(body.request);
      break;
    }
    case PACKET_TYPE_SORT_RESPONSE: {
      payload = encodeSortResponseBody(body.response);
      break;
    }
    case PACKET_TYPE_FULL_RELAY_BUNDLE: {
      const jsonText = "[" + body.cards.map(serializeRelayCardJSON).join(",") + "]";
      const dictCompressed = compressDisasterText(jsonText);
      if (body.gzip) {
        flags |= FLAG_GZIP;
        payload = await gzipBytes(dictCompressed);
      } else {
        payload = dictCompressed;
      }
      break;
    }
  }

  if (payload.length > 65535) {
    throw new RangeError(`Wire packet payload ${payload.length} bytes exceeds 65535`);
  }

  const boardHash4 = await computeBoardHash4(boardId);
  const packet = new Uint8Array(HEADER_SIZE + payload.length + TRAILER_SIZE);

  // Header [0..11]
  packet[0] = PORCH_WIRE_MAGIC[0];
  packet[1] = PORCH_WIRE_MAGIC[1];
  packet[2] = PORCH_WIRE_VERSION;
  packet[3] = body.packetType;
  packet.set(boardHash4, 4);
  packet[8] = (payload.length >>> 8) & 0xff;
  packet[9] = payload.length & 0xff;
  packet[10] = (flags >>> 8) & 0xff;
  packet[11] = flags & 0xff;

  // Payload [14 ..< 14 + payload.length]
  packet.set(payload, HEADER_SIZE);

  // Compute CRC-16 over header[0..11] || payload
  const crcInput = new Uint8Array(12 + payload.length);
  crcInput.set(packet.subarray(0, 12), 0);
  crcInput.set(payload, 12);
  const crc = crc16CcittFalse(crcInput);
  packet[12] = (crc >>> 8) & 0xff;
  packet[13] = crc & 0xff;

  // Sign exact bytes UTF8("porchlight:wire:v1:") || header[0..13] || payload
  const prefixBytes = UTF8_ENCODER.encode(PORCH_WIRE_DOMAIN_PREFIX);
  const signable = new Uint8Array(prefixBytes.length + HEADER_SIZE + payload.length);
  signable.set(prefixBytes, 0);
  signable.set(packet.subarray(0, HEADER_SIZE + payload.length), prefixBytes.length);

  const sig = await signEd25519Raw(signable, identity.privateKey);
  const trailerOffset = HEADER_SIZE + payload.length;
  packet.set(identity.publicKey, trailerOffset);
  packet.set(sig, trailerOffset + 32);

  return packet;
}

/**
 * Decodes and cryptographically verifies a `PorchWirePacket`:
 * magic/version -> boardHash4 -> CRC-16 -> Ed25519 wire signature -> body parse ->
 * inner `"porchlight:cal:v1:"` signature check for `CALIBRATION_PROFILE`.
 */
export async function decodeWirePacket(params: {
  packetBytes: Uint8Array;
  expectedBoardId: string;
  streetDict: StreetDictionary;
}): Promise<WireDecodeResult> {
  const { packetBytes, expectedBoardId, streetDict } = params;
  if (packetBytes.length < HEADER_SIZE + TRAILER_SIZE) {
    return { ok: false, reason: "Packet shorter than header + Ed25519 trailer" };
  }
  if (packetBytes[0] !== PORCH_WIRE_MAGIC[0] || packetBytes[1] !== PORCH_WIRE_MAGIC[1]) {
    return { ok: false, reason: "Invalid PorchWirePacket magic bytes" };
  }
  if (packetBytes[2] !== PORCH_WIRE_VERSION) {
    return { ok: false, reason: `Unsupported wire version ${packetBytes[2]}` };
  }

  const packetType = packetBytes[3];
  if (
    packetType !== PACKET_TYPE_COMPACT_CARDS &&
    packetType !== PACKET_TYPE_CALIBRATION_PROFILE &&
    packetType !== PACKET_TYPE_SORT_REQUEST &&
    packetType !== PACKET_TYPE_SORT_RESPONSE &&
    packetType !== PACKET_TYPE_FULL_RELAY_BUNDLE
  ) {
    return { ok: false, reason: `Unknown wire packetType 0x${packetType.toString(16)}` };
  }

  const expectedBoardHash = await computeBoardHash4(expectedBoardId);
  for (let i = 0; i < 4; i += 1) {
    if (packetBytes[4 + i] !== expectedBoardHash[i]) {
      return { ok: false, reason: "Board hash mismatch — packet belongs to another board" };
    }
  }

  const payloadLen = (packetBytes[8] << 8) | packetBytes[9];
  const flags = (packetBytes[10] << 8) | packetBytes[11];
  const expectedTotalLen = HEADER_SIZE + payloadLen + TRAILER_SIZE;
  if (packetBytes.length !== expectedTotalLen) {
    return {
      ok: false,
      reason: `Packet length ${packetBytes.length} does not match expected ${expectedTotalLen}`,
    };
  }

  const payload = packetBytes.subarray(HEADER_SIZE, HEADER_SIZE + payloadLen);
  const crcInPacket = (packetBytes[12] << 8) | packetBytes[13];
  const crcInput = new Uint8Array(12 + payloadLen);
  crcInput.set(packetBytes.subarray(0, 12), 0);
  crcInput.set(payload, 12);
  if (crc16CcittFalse(crcInput) !== crcInPacket) {
    return { ok: false, reason: "Packet CRC-16 check failed" };
  }

  const trailerOffset = HEADER_SIZE + payloadLen;
  const senderPubKey = packetBytes.subarray(trailerOffset, trailerOffset + 32);
  const ed25519Sig = packetBytes.subarray(trailerOffset + 32, trailerOffset + TRAILER_SIZE);

  const prefixBytes = UTF8_ENCODER.encode(PORCH_WIRE_DOMAIN_PREFIX);
  const signable = new Uint8Array(prefixBytes.length + HEADER_SIZE + payloadLen);
  signable.set(prefixBytes, 0);
  signable.set(packetBytes.subarray(0, HEADER_SIZE + payloadLen), prefixBytes.length);

  const sigValid = await verifyEd25519Raw(signable, senderPubKey, ed25519Sig);
  if (!sigValid) {
    return { ok: false, reason: "Packet Ed25519 signature verification failed" };
  }

  try {
    let body: DecodedWireBody;
    switch (packetType) {
      case PACKET_TYPE_COMPACT_CARDS: {
        const reader = new BinaryReader(payload, 0);
        const count = reader.readUint8();
        const cards: DecodedCompactCard[] = [];
        for (let i = 0; i < count; i += 1) {
          cards.push(decodeCompactCardFromReader(reader, streetDict));
        }
        if (reader.remaining !== 0) {
          return { ok: false, reason: "Trailing bytes in COMPACT_CARDS payload" };
        }
        body = { packetType: 0x01, cards };
        break;
      }
      case PACKET_TYPE_CALIBRATION_PROFILE: {
        const jsonText = UTF8_DECODER.decode(payload);
        const profile = parseCalibrationProfileWireJSON(jsonText);
        const innerValid = await verifyCalibrationProfileSignature(profile);
        if (!innerValid) {
          return {
            ok: false,
            reason: "Inner calibration profile signature (porchlight:cal:v1:) is invalid",
          };
        }
        body = { packetType: 0x02, profile };
        break;
      }
      case PACKET_TYPE_SORT_REQUEST: {
        body = { packetType: 0x03, request: decodeSortRequestBody(payload) };
        break;
      }
      case PACKET_TYPE_SORT_RESPONSE: {
        body = { packetType: 0x04, response: decodeSortResponseBody(payload) };
        break;
      }
      case PACKET_TYPE_FULL_RELAY_BUNDLE: {
        const isGzip =
          (flags & FLAG_GZIP) !== 0 ||
          (payload.length >= 2 && payload[0] === 0x1f && payload[1] === 0x8b);
        const dictBytes = isGzip ? await gunzipBytes(payload) : payload;
        const jsonText = decompressDisasterText(dictBytes);
        const parsed: unknown = JSON.parse(jsonText);
        if (!Array.isArray(parsed)) {
          return { ok: false, reason: "FULL_RELAY_BUNDLE body is not a JSON array" };
        }
        body = { packetType: 0x05, cards: parsed as RelayCard[] };
        break;
      }
    }

    return {
      ok: true,
      packet: {
        version: packetBytes[2],
        packetType,
        boardHash4Hex: bytesToHex(packetBytes.subarray(4, 8)),
        flags,
        crc16: crcInPacket,
        senderPubKeyBase64: bytesToBase64(senderPubKey),
        signatureBase64: bytesToBase64(ed25519Sig),
        body,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : "Failed to decode wire packet body",
    };
  }
}

export type CarryPacketScope = "urgent" | "all";

function toCompactCardInput(c: CardDoc): CompactCardInput {
  return {
    id: c.id,
    kind: c.kind,
    category: c.category,
    urgency: c.urgency,
    status: c.status,
    aiSource: c.aiSource,
    relayHops: c.relayHops ?? 0,
    street: c.street,
    locationHint: c.locationHint,
    peopleCount: c.peopleCount,
    clientCreatedAt: c.clientCreatedAt,
    summary: c.summary,
    authorName: c.authorName,
    hazard: c.hazard ? { blockage: c.hazard.blockage } : null,
    deadline: c.deadline ? { hoursRemaining: c.deadline.hoursRemaining } : null,
    needsSecondCheck: Boolean(c.needsSecondCheck),
  };
}

export function selectCardsForCarry(
  cards: readonly CardDoc[],
  scope: CarryPacketScope,
  singleCard?: CardDoc | null,
): CompactCardInput[] {
  if (singleCard) {
    return [toCompactCardInput(singleCard)];
  }
  const unresolved = cards.filter(
    (c) => c.status !== "resolved" && !(c.duplicateOf && c.duplicateOf.trim().length > 0),
  );
  const filtered =
    scope === "urgent"
      ? unresolved.filter(
          (c) =>
            c.urgency === "critical" ||
            c.urgency === "high" ||
            c.deadline != null ||
            c.hazard != null ||
            c.hasPendingWrites,
        )
      : unresolved;
  const source = filtered.length > 0 ? filtered : unresolved;
  return source.slice(0, 24).map(toCompactCardInput);
}
