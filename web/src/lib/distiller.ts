import {
  CATEGORIES,
  KINDS,
  URGENCIES,
  type CalibrationClaimDoc,
  type CalibrationProfileDoc,
  type Category,
  type DistilledPatch,
  type Kind,
  type ModelFamily,
  type Urgency,
} from "./types";

export const DISTILLED_PROMPT_MAX_CHARS = 900;
export const DISTILLATION_MIN_HIGH_LOSS_SAMPLES = 3;
export const DISTILLATION_HIGH_LOSS_THRESHOLD = 0.5;
export const DISTILLATION_LEASE_MS = 2 * 60_000;
export const DISTILLATION_MAX_PATCHES = 3;

export interface HighLossReviewSample {
  cardId: string;
  modelFamily: ModelFamily;
  loss: number;
  reviewedAtMs: number;
  phoneKind: Kind;
  phoneCategory: Category;
  phoneUrgency: Urgency;
  cloudKind: Kind;
  cloudCategory: Category;
  cloudUrgency: Urgency;
  verifiedQuotesFromReasons: readonly string[];
}

export const DISTILLATION_SYSTEM_PROMPT = `You distill recurring on-device triage mistakes from disaster neighborhood notes into 0 to 3 generalized prompt lessons inside { "patches": [...] }.

Rules:
- Each patch must capture a general pattern (not a specific household, name, phone number, email, or real street house number).
- Write a brand-new synthetic example input (10 to 140 characters) illustrating the rule without copying any real neighbor name, phone number, or multi-digit address from the errors.
- patternLabel: concise rule title (4 to 48 characters).
- expectedKind: one of need, offer, info.
- expectedCategory: one of water, food, medical, power, shelter, transport, rescue, supplies, other.
- expectedUrgency: one of critical, high, normal.
- rationale: concise factual triage reason (10 to 90 characters), giving zero medical or rescue advice.
- Never output more than 3 patches.`;

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PATTERN = /(?:\+?\d{1,2}[\s.-]?)?(?:\(\d{3}\)|\b\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/;
const MULTI_DIGIT_PATTERN = /\d{3,}/g;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collapseWhitespace(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

function isKind(value: unknown): value is Kind {
  return typeof value === "string" && (KINDS as readonly string[]).includes(value);
}

function isCategory(value: unknown): value is Category {
  return typeof value === "string" && (CATEGORIES as readonly string[]).includes(value);
}

function isUrgency(value: unknown): value is Urgency {
  return typeof value === "string" && (URGENCIES as readonly string[]).includes(value);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildForbiddenAuthorRegexes(forbiddenAuthorNames: readonly string[]): RegExp[] {
  const tokens = new Set<string>();
  for (const name of forbiddenAuthorNames) {
    for (const part of name.split(/[\s,._-]+/)) {
      const clean = part.trim().toLowerCase();
      if (clean.length >= 3) {
        tokens.add(clean);
      }
    }
  }
  return Array.from(tokens).map((token) => new RegExp(`\\b${escapeRegExp(token)}\\b`, "i"));
}

function collectSourceDigitSequences(sourceRawTexts: readonly string[]): Set<string> {
  const digits = new Set<string>();
  for (const text of sourceRawTexts) {
    for (const match of text.matchAll(MULTI_DIGIT_PATTERN)) {
      digits.add(match[0]);
    }
  }
  return digits;
}

function containsLeakyContent(
  text: string,
  authorRegexes: readonly RegExp[],
  forbiddenDigits: ReadonlySet<string>,
): boolean {
  if (EMAIL_PATTERN.test(text)) return true;
  if (PHONE_PATTERN.test(text)) return true;
  for (const regex of authorRegexes) {
    if (regex.test(text)) return true;
  }
  for (const match of text.matchAll(MULTI_DIGIT_PATTERN)) {
    if (forbiddenDigits.has(match[0])) {
      return true;
    }
  }
  return false;
}

function redactQuoteForPrompt(quote: string): string {
  return collapseWhitespace(quote)
    .replace(EMAIL_PATTERN, "[redacted-email]")
    .replace(PHONE_PATTERN, "[redacted-phone]")
    .replace(MULTI_DIGIT_PATTERN, "[num]")
    .slice(0, 120);
}

/**
 * Lease guard for `boards/{boardId}/calibrationClaims/{modelFamily}` matching `canClaimReview`.
 */
export function canClaimDistillationLease(
  existing: Pick<CalibrationClaimDoc, "state" | "claimedAt"> | null | undefined,
  nowMs: number,
  leaseMs: number = DISTILLATION_LEASE_MS,
): boolean {
  if (!existing) return true;
  if (existing.state === "claimed") {
    return nowMs - existing.claimedAt > leaseMs;
  }
  return true;
}

/**
 * Returns true when >= 3 unique high-loss (L >= 0.5) reviewed cards have accumulated
 * since the current calibration profile's `updatedAtMs` for the matching model family.
 */
export function shouldTriggerDistillation(
  samples: readonly HighLossReviewSample[],
  currentProfile: CalibrationProfileDoc | null,
): boolean {
  const seenCardIds = new Set<string>();
  for (const sample of samples) {
    if (!Number.isFinite(sample.loss) || sample.loss < DISTILLATION_HIGH_LOSS_THRESHOLD) {
      continue;
    }
    if (currentProfile) {
      if (sample.modelFamily !== currentProfile.modelFamily) continue;
      if (sample.reviewedAtMs <= currentProfile.updatedAtMs) continue;
    }
    seenCardIds.add(sample.cardId);
    if (seenCardIds.size >= DISTILLATION_MIN_HIGH_LOSS_SAMPLES) {
      return true;
    }
  }
  return false;
}

/**
 * Formats anonymized phone-vs-cloud disagreement samples for Cloud Gemini distillation.
 * Never includes authorName or locationHint.
 */
export function buildDistillationPrompt(
  errorPairs: readonly HighLossReviewSample[],
): string {
  const ranked = [...errorPairs]
    .filter((sample) => Number.isFinite(sample.loss) && sample.loss >= DISTILLATION_HIGH_LOSS_THRESHOLD)
    .sort((a, b) => (b.loss !== a.loss ? b.loss - a.loss : b.reviewedAtMs - a.reviewedAtMs))
    .slice(0, 12);

  if (ranked.length === 0) {
    return 'No high-loss disagreements provided. Return { "patches": [] }.';
  }

  const lines = ranked.map((sample, idx) => {
    const cleanQuotes = sample.verifiedQuotesFromReasons
      .map(redactQuoteForPrompt)
      .filter((q) => q.length > 0)
      .slice(0, 3);
    const quoteText = cleanQuotes.length > 0 ? cleanQuotes.map((q) => `"${q}"`).join("; ") : "none";
    return (
      `${idx + 1}. loss=${sample.loss.toFixed(2)} | ` +
      `phone=${sample.phoneKind}/${sample.phoneCategory}/${sample.phoneUrgency} | ` +
      `cloud=${sample.cloudKind}/${sample.cloudCategory}/${sample.cloudUrgency} | ` +
      `quotes=${quoteText}`
    );
  });

  return `Anonymized triage disagreements (phone vs. cloud):\n${lines.join("\n")}\n\nSynthesize 0 to 3 generalized synthetic lessons as JSON { "patches": [...] }.`;
}

function formatSinglePatchLine(patch: DistilledPatch): string {
  return `- ${patch.patternLabel}: "${patch.syntheticExampleInput}" -> ${patch.expectedKind}/${patch.expectedCategory}/${patch.expectedUrgency} (${patch.rationale})`;
}

/**
 * Formats verified distilled patches into a compact prompt block strictly capped at 900 chars
 * so on-device 4,000-token context budgets never overflow.
 */
export function formatDistilledPromptBlock(
  patches: readonly DistilledPatch[],
): string {
  if (patches.length === 0) return "";
  const header = "Learned triage lessons:\n";
  const lines: string[] = [];
  let currentLength = header.length;

  for (const patch of patches.slice(0, DISTILLATION_MAX_PATCHES)) {
    const line = formatSinglePatchLine(patch);
    const separatorLen = lines.length > 0 ? 1 : 0;
    if (currentLength + separatorLen + line.length > DISTILLED_PROMPT_MAX_CHARS) {
      break;
    }
    lines.push(line);
    currentLength += separatorLen + line.length;
  }

  if (lines.length === 0) {
    return `${header}${formatSinglePatchLine(patches[0])}`.slice(0, DISTILLED_PROMPT_MAX_CHARS);
  }

  return `${header}${lines.join("\n")}`;
}

/**
 * Deterministic PII scrubber and schema/budget gate for candidate distilled prompt patches.
 */
export function scrubAndValidatePatches(
  rawPatches: unknown,
  forbiddenAuthorNames: readonly string[],
  sourceRawTexts: readonly string[],
): DistilledPatch[] {
  const candidateList: unknown = isPlainObject(rawPatches) ? rawPatches.patches : rawPatches;
  if (!Array.isArray(candidateList)) {
    return [];
  }

  const authorRegexes = buildForbiddenAuthorRegexes(forbiddenAuthorNames);
  const forbiddenDigits = collectSourceDigitSequences(sourceRawTexts);
  const seenLabels = new Set<string>();
  const accepted: DistilledPatch[] = [];

  for (const raw of candidateList) {
    if (accepted.length >= DISTILLATION_MAX_PATCHES) break;
    if (!isPlainObject(raw)) continue;

    if (
      typeof raw.patternLabel !== "string" ||
      typeof raw.syntheticExampleInput !== "string" ||
      typeof raw.rationale !== "string"
    ) {
      continue;
    }

    const patternLabel = collapseWhitespace(raw.patternLabel);
    const syntheticExampleInput = collapseWhitespace(raw.syntheticExampleInput);
    const rationale = collapseWhitespace(raw.rationale);

    if (patternLabel.length < 4 || patternLabel.length > 48) continue;
    if (syntheticExampleInput.length < 10 || syntheticExampleInput.length > 140) continue;
    if (rationale.length < 10 || rationale.length > 90) continue;

    const expectedKind = typeof raw.expectedKind === "string" ? raw.expectedKind.trim().toLowerCase() : "";
    const expectedCategory =
      typeof raw.expectedCategory === "string" ? raw.expectedCategory.trim().toLowerCase() : "";
    const expectedUrgency =
      typeof raw.expectedUrgency === "string" ? raw.expectedUrgency.trim().toLowerCase() : "";

    if (!isKind(expectedKind) || !isCategory(expectedCategory) || !isUrgency(expectedUrgency)) {
      continue;
    }

    const labelKey = patternLabel.toLowerCase();
    if (seenLabels.has(labelKey)) continue;

    if (
      containsLeakyContent(patternLabel, authorRegexes, forbiddenDigits) ||
      containsLeakyContent(syntheticExampleInput, authorRegexes, forbiddenDigits) ||
      containsLeakyContent(rationale, authorRegexes, forbiddenDigits)
    ) {
      continue;
    }

    const candidatePatch: DistilledPatch = {
      patternLabel,
      syntheticExampleInput,
      expectedKind,
      expectedCategory,
      expectedUrgency,
      rationale,
    };

    const nextList = [...accepted, candidatePatch];
    if (formatDistilledPromptBlock(nextList).length > DISTILLED_PROMPT_MAX_CHARS) {
      continue;
    }

    seenLabels.add(labelKey);
    accepted.push(candidatePatch);
  }

  return accepted;
}
