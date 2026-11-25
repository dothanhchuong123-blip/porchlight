import {
  CARD_HAZARD_BLOCKAGES,
  type CardDeadline,
  type CardHazard,
  type CardHazardBlockage,
  type CardSupplyCapability,
} from "./types.ts";
import { verifyQuote } from "./validator.ts";

export const MAX_PHYSICS_LABEL_LENGTH = 40;
export const MIN_DEADLINE_HOURS = 0.1;
export const MAX_DEADLINE_HOURS = 720;
export const MIN_SUPPLY_CAPACITY = 1;
export const MAX_SUPPLY_CAPACITY = 500;
const MS_PER_HOUR = 3_600_000;
const DURATION_CONTEXT_RADIUS = 24;

export const EXPLICIT_DURATION_NUMERIC_RE =
  /\b(\d+(?:\.\d+)?|half(?:\s+an?)?|one|two|three|four|five|six|seven|eight|ten|twelve|couple(?:\s+of)?|few)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|day|days)\b/i;

export const EXPLICIT_DURATION_WINDOW_RE =
  /\b(tonight|before dark|by dark|by sundown|until morning)\b/i;

export const PHYSICS_PROMPT_FRAGMENT = `Optional physical world-model fields on each item (return null unless explicitly stated in the message):
- hazard: { "blockage": "vehicle_only" | "impassable_all" | "live_wire_avoid", "quote": string } or null. Use only for physical road/bridge/wire blockages with an exact substring quote.
- deadline: { "hoursRemaining": number, "resourceLabel": string, "quote": string } or null. Use ONLY when the message states an explicit remaining duration (e.g. "3 hours left", "90 mins", "before dark") with an exact substring quote. Never guess a duration.
- supplyCapability: { "item": string, "capacityCount": integer, "quote": string } or null. Use for offers with concrete capacity or bridge equipment (e.g. "can power 3 fridges" -> capacityCount: 3, "100 ft heavy extension cord" -> capacityCount: 1) with an exact substring quote.`;

export const PHYSICS_JSON_SCHEMA_PROPERTIES = {
  hazard: {
    type: "object",
    nullable: true,
    properties: {
      blockage: { type: "string", enum: [...CARD_HAZARD_BLOCKAGES] },
      quote: { type: "string" },
    },
  },
  deadline: {
    type: "object",
    nullable: true,
    properties: {
      hoursRemaining: { type: "number" },
      resourceLabel: { type: "string" },
      quote: { type: "string" },
    },
  },
  supplyCapability: {
    type: "object",
    nullable: true,
    properties: {
      item: { type: "string" },
      capacityCount: { type: "integer" },
      quote: { type: "string" },
    },
  },
} as const;

export interface ExtractedPhysicsResult {
  hazard: CardHazard | null;
  deadline: CardDeadline | null;
  supplyCapability: CardSupplyCapability | null;
  warnings: string[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeLabel(raw: unknown, maxLength: number): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  const lowered = collapsed.toLowerCase();
  if (lowered === "null" || lowered === "none" || lowered === "n/a") {
    return null;
  }
  if (collapsed.length <= maxLength) {
    return collapsed;
  }
  return `${collapsed.slice(0, maxLength - 1).trimEnd()}…`;
}

function isSentenceBoundaryChar(text: string, idx: number): boolean {
  const ch = text[idx];
  if (ch === "\n" || ch === "!" || ch === "?" || ch === ";") {
    return true;
  }
  if (ch === ".") {
    const prev = idx > 0 ? text[idx - 1] : "";
    const next = idx + 1 < text.length ? text[idx + 1] : "";
    const betweenDigits = /\d/.test(prev) && /\d/.test(next);
    return !betweenDigits;
  }
  return false;
}

function matchesDurationRegex(text: string): boolean {
  return EXPLICIT_DURATION_NUMERIC_RE.test(text) || EXPLICIT_DURATION_WINDOW_RE.test(text);
}

function sliceLocalSentenceWindow(haystack: string, matchIdx: number, matchLen: number): string {
  const minStart = Math.max(0, matchIdx - DURATION_CONTEXT_RADIUS);
  let start = matchIdx;
  while (start > minStart) {
    if (isSentenceBoundaryChar(haystack, start - 1)) {
      break;
    }
    start -= 1;
  }

  const maxEnd = Math.min(haystack.length, matchIdx + matchLen + DURATION_CONTEXT_RADIUS);
  let end = Math.min(haystack.length, matchIdx + matchLen);
  while (end < maxEnd) {
    if (isSentenceBoundaryChar(haystack, end)) {
      break;
    }
    end += 1;
  }

  return haystack.slice(start, end);
}

/**
 * Checks whether the verified quote itself—or a same-sentence +/-24 char window
 * around it in `rawText`—contains an explicit duration or time-window phrase.
 */
export function hasExplicitDuration(quote: string, rawText: string): boolean {
  const cleanQuote = quote.replace(/\s+/g, " ").trim();
  if (!cleanQuote) return false;
  if (matchesDurationRegex(cleanQuote)) {
    return true;
  }

  // First check line-preserving space-collapsed text so newline boundaries are respected.
  const linePreserving = rawText.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ");
  const lineIdx = linePreserving.toLowerCase().indexOf(cleanQuote.toLowerCase());
  if (lineIdx !== -1) {
    const localWindow = sliceLocalSentenceWindow(linePreserving, lineIdx, cleanQuote.length);
    return matchesDurationRegex(localWindow);
  }

  // Fallback for multi-line quotes that were whitespace-collapsed by verifyQuote.
  const collapsed = rawText.replace(/\s+/g, " ");
  const collapsedIdx = collapsed.toLowerCase().indexOf(cleanQuote.toLowerCase());
  if (collapsedIdx === -1) {
    return false;
  }
  const localWindow = sliceLocalSentenceWindow(collapsed, collapsedIdx, cleanQuote.length);
  return matchesDurationRegex(localWindow);
}

function isHazardBlockage(value: string): value is CardHazardBlockage {
  return (CARD_HAZARD_BLOCKAGES as readonly string[]).includes(value);
}

export function validateHazard(
  raw: unknown,
  rawText: string | undefined,
): CardHazard | null {
  if (!isPlainObject(raw) || rawText === undefined) return null;
  if (typeof raw.blockage !== "string") return null;
  const normalizedBlockage = raw.blockage.trim().toLowerCase();
  if (!isHazardBlockage(normalizedBlockage)) return null;

  const quote = verifyQuote(raw.quote, rawText);
  if (!quote) return null;

  return {
    blockage: normalizedBlockage,
    quote,
  };
}

export function validateDeadline(
  raw: unknown,
  rawText: string | undefined,
  cardClientCreatedAtMs: number,
): CardDeadline | null {
  if (!isPlainObject(raw) || rawText === undefined) return null;
  if (!Number.isFinite(cardClientCreatedAtMs) || cardClientCreatedAtMs < 0) return null;

  const hoursRemaining = raw.hoursRemaining;
  if (
    typeof hoursRemaining !== "number" ||
    !Number.isFinite(hoursRemaining) ||
    hoursRemaining < MIN_DEADLINE_HOURS ||
    hoursRemaining > MAX_DEADLINE_HOURS
  ) {
    return null;
  }

  const quote = verifyQuote(raw.quote, rawText);
  if (!quote) return null;

  if (!hasExplicitDuration(quote, rawText)) {
    return null;
  }

  const resourceLabel = normalizeLabel(raw.resourceLabel, MAX_PHYSICS_LABEL_LENGTH);
  if (!resourceLabel) return null;

  return {
    hoursRemaining,
    deadlineAtMs: cardClientCreatedAtMs + Math.round(hoursRemaining * MS_PER_HOUR),
    resourceLabel,
    quote,
  };
}

export function validateSupplyCapability(
  raw: unknown,
  rawText: string | undefined,
): CardSupplyCapability | null {
  if (!isPlainObject(raw) || rawText === undefined) return null;

  const quote = verifyQuote(raw.quote, rawText);
  if (!quote) return null;

  const item = normalizeLabel(raw.item, MAX_PHYSICS_LABEL_LENGTH);
  if (!item) return null;

  const rawCapacity = raw.capacityCount;
  if (typeof rawCapacity !== "number" || !Number.isFinite(rawCapacity)) {
    return null;
  }
  const rounded = Math.round(rawCapacity);
  if (rounded < MIN_SUPPLY_CAPACITY) {
    return null;
  }

  return {
    item,
    capacityCount: Math.min(MAX_SUPPLY_CAPACITY, rounded),
    quote,
  };
}

export function extractValidatedPhysics(
  rawItem: unknown,
  rawText: string | undefined,
  cardClientCreatedAtMs: number,
): ExtractedPhysicsResult {
  if (!isPlainObject(rawItem)) {
    return { hazard: null, deadline: null, supplyCapability: null, warnings: [] };
  }

  const warnings: string[] = [];

  const hazard = validateHazard(rawItem.hazard, rawText);
  if (rawItem.hazard !== undefined && rawItem.hazard !== null && hazard === null) {
    warnings.push("Dropped ungrounded or invalid hazard predicate");
  }

  const deadline = validateDeadline(rawItem.deadline, rawText, cardClientCreatedAtMs);
  if (rawItem.deadline !== undefined && rawItem.deadline !== null && deadline === null) {
    warnings.push("Dropped ungrounded or non-duration deadline predicate");
  }

  const supplyCapability = validateSupplyCapability(rawItem.supplyCapability, rawText);
  if (
    rawItem.supplyCapability !== undefined &&
    rawItem.supplyCapability !== null &&
    supplyCapability === null
  ) {
    warnings.push("Dropped ungrounded or invalid supplyCapability predicate");
  }

  return { hazard, deadline, supplyCapability, warnings };
}
