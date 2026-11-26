import { extractStreetCoreTokens, getStreetTypeToken, normalizeStreetName as normalizeAddressStreetName } from "./address";
import { extractValidatedPhysics } from "./physicsExtractor";
import {
  CATEGORIES,
  KINDS,
  URGENCIES,
  type Category,
  type Kind,
  type StructuredCardDraft,
  type Urgency,
} from "./types";

export const MAX_CARDS = 4;
export const MAX_SUMMARY_LENGTH = 80;
export const MAX_LOCATION_LENGTH = 120;
export const MAX_PEOPLE_COUNT = 10000;
export const MAX_QUOTE_LENGTH = 120;

/**
 * Keeps a model-provided quote only if it really appears in the note.
 * Small models paraphrase; a paraphrased "quote" would highlight nothing, so it is dropped.
 */
export function verifyQuote(raw: unknown, rawText: string | undefined): string | null {
  if (typeof raw !== "string" || rawText === undefined) return null;
  const quote = raw.replace(/\s+/g, " ").trim().replace(/^["'“”]+|["'“”.,;]+$/g, "");
  if (quote.length < 3 || quote.length > MAX_QUOTE_LENGTH) return null;
  const haystack = rawText.replace(/\s+/g, " ").toLowerCase();
  return haystack.includes(quote.toLowerCase()) ? quote : null;
}

export type ValidationResult =
  | { ok: true; items: StructuredCardDraft[]; warnings: string[] }
  | { ok: false; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeToken(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

function isKind(value: string): value is Kind {
  return (KINDS as readonly string[]).includes(value);
}

function isCategory(value: string): value is Category {
  return (CATEGORIES as readonly string[]).includes(value);
}

function isUrgency(value: string): value is Urgency {
  return (URGENCIES as readonly string[]).includes(value);
}

export function clampSummary(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (collapsed.length <= MAX_SUMMARY_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_SUMMARY_LENGTH - 1).trimEnd()}…`;
}

export function normalizeLocationHint(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return null;
  const lowered = collapsed.toLowerCase();
  if (lowered === "null" || lowered === "none" || lowered === "n/a") {
    return null;
  }
  if (collapsed.length <= MAX_LOCATION_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_LOCATION_LENGTH - 1).trimEnd()}…`;
}

export function normalizePeopleCount(raw: unknown): number | null {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  const rounded = Math.round(raw);
  if (rounded < 1) return null;
  return Math.min(rounded, MAX_PEOPLE_COUNT);
}

/** Accent-folds, lowercases, drops punctuation, and expands street-type abbreviations ("Whitson Ave." -> "whitson avenue"). */
export function normalizeStreetName(raw: string): string {
  return normalizeAddressStreetName(raw);
}

/** Returns the official street name from knownStreets that the model's answer refers to, or null. */
export function verifyStreet(
  raw: unknown,
  knownStreets?: readonly string[],
): string | null {
  if (typeof raw !== "string" || !knownStreets || knownStreets.length === 0) {
    return null;
  }
  const needle = normalizeStreetName(raw);
  if (!needle) return null;

  for (const street of knownStreets) {
    const clean = street.trim();
    if (clean && normalizeStreetName(clean) === needle) {
      return clean;
    }
  }

  const needleTokens = needle.split(" ").filter(Boolean);
  const needleType = getStreetTypeToken(needleTokens);
  const needleCore = extractStreetCoreTokens(needleTokens);
  if (needleCore.length === 0) return null;
  const needleCoreKey = needleCore.join(" ");

  let matched: string | null = null;
  for (const street of knownStreets) {
    const clean = street.trim();
    if (!clean) continue;
    const candTokens = normalizeStreetName(clean).split(" ").filter(Boolean);
    const candType = getStreetTypeToken(candTokens);
    const candCore = extractStreetCoreTokens(candTokens);
    if (candCore.join(" ") !== needleCoreKey) continue;
    if (needleType && candType && needleType !== candType) continue;
    if (matched !== null) {
      // Ambiguous if multiple streets share the exact same core without matching type
      if (needleType && candType === needleType) {
        matched = clean;
      }
      continue;
    }
    matched = clean;
  }
  return matched;
}

export function clampCardDraft(
  draft: StructuredCardDraft,
  knownStreets?: readonly string[],
): StructuredCardDraft {
  const summary = clampSummary(draft.summary) || "Neighborhood update";
  const street = knownStreets
    ? verifyStreet(draft.street, knownStreets)
    : normalizeLocationHint(draft.street);
  const rawDup = typeof draft.duplicateOf === "string" ? draft.duplicateOf.trim() : "";
  const duplicateOf = rawDup.length > 0 && rawDup.length <= 128 ? rawDup : null;
  return {
    kind: isKind(draft.kind) ? draft.kind : "info",
    category: isCategory(draft.category) ? draft.category : "other",
    urgency: isUrgency(draft.urgency) ? draft.urgency : "normal",
    summary,
    peopleCount: normalizePeopleCount(draft.peopleCount),
    locationHint: normalizeLocationHint(draft.locationHint),
    street,
    ...(draft.quote !== undefined ? { quote: draft.quote } : {}),
    ...(duplicateOf ? { duplicateOf } : {}),
    ...(draft.conformalScore !== undefined ? { conformalScore: draft.conformalScore } : {}),
    ...(draft.conformalThreshold !== undefined
      ? { conformalThreshold: draft.conformalThreshold }
      : {}),
    ...(draft.needsSecondCheck !== undefined ? { needsSecondCheck: draft.needsSecondCheck } : {}),
    ...(draft.deferredFromOnDevice !== undefined
      ? { deferredFromOnDevice: draft.deferredFromOnDevice }
      : {}),
    ...(draft.calibrationProfileVersion !== undefined
      ? { calibrationProfileVersion: draft.calibrationProfileVersion }
      : {}),
    ...(draft.hazard !== undefined ? { hazard: draft.hazard } : {}),
    ...(draft.deadline !== undefined ? { deadline: draft.deadline } : {}),
    ...(draft.supplyCapability !== undefined
      ? { supplyCapability: draft.supplyCapability }
      : {}),
  };
}

/**
 * Validates and clamps raw JSON returned by on-device or cloud inference.
 * Drops unknown enum values rather than rejecting minor drifts, while failing
 * cleanly if no usable card items exist so the caller can fall back to the cloud.
 */
export function validateStructuredOutput(
  rawJsonText: string,
  rawText?: string,
  knownStreets?: readonly string[],
  cardClientCreatedAtMs: number = Date.now(),
): ValidationResult {
  const trimmed = rawJsonText.trim();
  if (!trimmed) {
    return { ok: false, reason: "Model returned an empty response" };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { ok: false, reason: "Model output was not valid JSON" };
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    return { ok: false, reason: "Model output lacked an items array" };
  }

  if (parsed.items.length === 0) {
    return { ok: false, reason: "Model returned zero card items" };
  }

  const warnings: string[] = [];
  const slice = parsed.items.slice(0, MAX_CARDS);
  if (parsed.items.length > MAX_CARDS) {
    warnings.push(`Clamped ${parsed.items.length} items to ${MAX_CARDS}`);
  }

  const validItems: StructuredCardDraft[] = [];

  for (let i = 0; i < slice.length; i += 1) {
    const rawItem = slice[i];
    if (!isPlainObject(rawItem)) {
      warnings.push(`Dropped item ${i + 1}: not an object`);
      continue;
    }

    const rawKind = normalizeToken(rawItem.kind);
    if (!rawKind || !isKind(rawKind)) {
      warnings.push(`Dropped item ${i + 1}: unknown or missing kind`);
      continue;
    }

    if (typeof rawItem.summary !== "string") {
      warnings.push(`Dropped item ${i + 1}: missing summary`);
      continue;
    }

    const summary = clampSummary(rawItem.summary);
    if (!summary) {
      warnings.push(`Dropped item ${i + 1}: blank summary`);
      continue;
    }

    const rawCategory = normalizeToken(rawItem.category);
    let category: Category = "other";
    if (rawCategory && isCategory(rawCategory)) {
      category = rawCategory;
    } else if (rawCategory !== null) {
      warnings.push(`Item ${i + 1}: dropped unknown category "${rawCategory}", used "other"`);
    }

    const rawUrgency = normalizeToken(rawItem.urgency);
    let urgency: Urgency = "normal";
    if (rawUrgency && isUrgency(rawUrgency)) {
      urgency = rawUrgency;
    } else if (rawUrgency !== null) {
      warnings.push(`Item ${i + 1}: dropped unknown urgency "${rawUrgency}", used "normal"`);
    }

    const physics = extractValidatedPhysics(rawItem, rawText, cardClientCreatedAtMs);
    if (physics.warnings.length > 0) {
      warnings.push(...physics.warnings);
    }

    validItems.push({
      kind: rawKind,
      category,
      urgency,
      summary,
      peopleCount: normalizePeopleCount(rawItem.peopleCount),
      locationHint: normalizeLocationHint(rawItem.locationHint),
      street: verifyStreet(rawItem.street, knownStreets),
      quote: verifyQuote(rawItem.quote, rawText),
      ...(physics.hazard ? { hazard: physics.hazard } : {}),
      ...(physics.deadline ? { deadline: physics.deadline } : {}),
      ...(physics.supplyCapability ? { supplyCapability: physics.supplyCapability } : {}),
    });
  }

  if (validItems.length === 0) {
    return { ok: false, reason: "No valid cards extracted from model output" };
  }

  return { ok: true, items: validItems, warnings };
}
