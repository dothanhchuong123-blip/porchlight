import { signCalibrationProfile } from "./cardCrypto";
import {
  calibrateConformalThreshold,
  computeNonConformityScore,
  computeTriageLoss,
  DEFAULT_TARGET_ALPHA,
  type CalibrationPair,
} from "./conformal";
import {
  buildDistillationPrompt,
  DISTILLATION_HIGH_LOSS_THRESHOLD,
  DISTILLATION_LEASE_MS,
  scrubAndValidatePatches,
  shouldTriggerDistillation,
  type HighLossReviewSample,
} from "./distiller";
import { evaluateSurvivalClock } from "./survivalClock";
import {
  CATEGORIES,
  KINDS,
  REVIEW_FIELDS,
  URGENCIES,
  type CalibrationProfileDoc,
  type CardDoc,
  type Category,
  type Kind,
  type ModelFamily,
  type ReviewChange,
  type ReviewDoc,
  type ReviewField,
  type Urgency,
} from "./types";
import { normalizePeopleCount, verifyQuote, verifyStreet } from "./validator";
import type { Ed25519KeyIdentity } from "./zeroRadioLending";

export const REVIEW_CLAIM_LEASE_MS = 2 * 60_000;
export const REVIEW_BATCH_SIZE = 10;
export const REVIEW_MAX_CONCURRENT = 2;

export interface CloudReviewReason {
  field: ReviewField | string;
  quote: string | null;
}

export interface CloudReviewItem {
  id: string;
  kind: Kind;
  category: Category;
  urgency: Urgency;
  peopleCount: number | null;
  street: string | null;
  reasons?: readonly CloudReviewReason[];
}

export interface CompareOpinionsResult {
  agreed: ReviewField[];
  changes: ReviewChange[];
}

function findVerifiedQuoteForField(
  field: ReviewField,
  reasons: readonly CloudReviewReason[] | undefined,
  rawText: string,
): string | null {
  if (!reasons || reasons.length === 0) return null;
  for (const r of reasons) {
    if (!r || r.field !== field) continue;
    const verified = verifyQuote(r.quote, rawText);
    if (verified) return verified;
  }
  return null;
}

/**
 * Compares the phone's structured card against the cloud's blind second opinion
 * over kind, category, urgency, peopleCount, and street only.
 * - Summaries are ignored.
 * - A street change counts only if both values are in streetNames.
 * - A peopleCount change counts only when both are numbers and differ by more than 1.
 * - Any change without a verified quote from card.rawText is dropped.
 */
export function compareOpinions(
  card: Pick<
    CardDoc,
    "rawText" | "kind" | "category" | "urgency" | "peopleCount" | "street"
  > & { streetNames?: readonly string[] },
  cloud: CloudReviewItem & { streetNames?: readonly string[] },
  streetNames?: readonly string[],
): CompareOpinionsResult {
  const effectiveStreets = streetNames ?? cloud.streetNames ?? card.streetNames ?? [];
  const agreed: ReviewField[] = [];
  const changes: ReviewChange[] = [];

  for (const field of REVIEW_FIELDS) {
    if (field === "kind") {
      if (card.kind === cloud.kind) {
        agreed.push("kind");
      } else {
        const quote = findVerifiedQuoteForField("kind", cloud.reasons, card.rawText);
        if (quote) {
          changes.push({ field: "kind", phone: card.kind, cloud: cloud.kind, quote });
        }
      }
      continue;
    }

    if (field === "category") {
      if (card.category === cloud.category) {
        agreed.push("category");
      } else {
        const quote = findVerifiedQuoteForField("category", cloud.reasons, card.rawText);
        if (quote) {
          changes.push({
            field: "category",
            phone: card.category,
            cloud: cloud.category,
            quote,
          });
        }
      }
      continue;
    }

    if (field === "urgency") {
      if (card.urgency === cloud.urgency) {
        agreed.push("urgency");
      } else {
        const quote = findVerifiedQuoteForField("urgency", cloud.reasons, card.rawText);
        if (quote) {
          changes.push({
            field: "urgency",
            phone: card.urgency,
            cloud: cloud.urgency,
            quote,
          });
        }
      }
      continue;
    }

    if (field === "peopleCount") {
      const phoneCount = card.peopleCount;
      const cloudCount = cloud.peopleCount;
      const bothNumbers =
        typeof phoneCount === "number" &&
        Number.isFinite(phoneCount) &&
        typeof cloudCount === "number" &&
        Number.isFinite(cloudCount);
      const isSignificantDiff = bothNumbers && Math.abs(phoneCount - cloudCount) > 1;

      if (!isSignificantDiff) {
        agreed.push("peopleCount");
      } else {
        const quote = findVerifiedQuoteForField("peopleCount", cloud.reasons, card.rawText);
        if (quote) {
          changes.push({
            field: "peopleCount",
            phone: phoneCount,
            cloud: cloudCount,
            quote,
          });
        }
      }
      continue;
    }

    if (field === "street") {
      const phoneRaw = card.street?.trim() ?? null;
      const cloudRaw = cloud.street?.trim() ?? null;
      const sameStreet =
        (phoneRaw === null && cloudRaw === null) ||
        (phoneRaw !== null &&
          cloudRaw !== null &&
          phoneRaw.toLowerCase() === cloudRaw.toLowerCase());

      if (sameStreet) {
        agreed.push("street");
        continue;
      }

      const verifiedPhoneStreet = verifyStreet(phoneRaw, effectiveStreets);
      const verifiedCloudStreet = verifyStreet(cloudRaw, effectiveStreets);
      const bothInKnownStreets =
        verifiedPhoneStreet !== null &&
        verifiedCloudStreet !== null &&
        verifiedPhoneStreet.toLowerCase() !== verifiedCloudStreet.toLowerCase();

      if (!bothInKnownStreets) {
        agreed.push("street");
      } else {
        const quote = findVerifiedQuoteForField("street", cloud.reasons, card.rawText);
        if (quote) {
          changes.push({
            field: "street",
            phone: verifiedPhoneStreet,
            cloud: verifiedCloudStreet,
            quote,
          });
        }
      }
    }
  }

  return { agreed, changes };
}

/**
 * Returns true when a card has no review yet, has a stale claim older than `leaseMs` (2 min),
 * or failed once and has not yet used its single reconnect retry.
 */
export function canClaimReview(
  existing: Pick<ReviewDoc, "state" | "claimedAt" | "attempts"> | null | undefined,
  nowMs: number,
  leaseMs: number = REVIEW_CLAIM_LEASE_MS,
): boolean {
  if (!existing) return true;
  if (existing.state === "done") return false;
  if (existing.state === "claimed") {
    return nowMs - existing.claimedAt > leaseMs;
  }
  if (existing.state === "failed") {
    return (existing.attempts ?? 1) < 2;
  }
  return false;
}

/**
 * Splits items into batches of at most `batchSize` (default 10).
 */
export function batchReviewCards<T>(
  cards: readonly T[],
  batchSize: number = REVIEW_BATCH_SIZE,
): T[][] {
  const safeSize = Math.max(1, Math.floor(batchSize));
  const batches: T[][] = [];
  for (let i = 0; i < cards.length; i += safeSize) {
    batches.push(cards.slice(i, i + safeSize));
  }
  return batches;
}

export function buildReviewBatchPrompt(
  cards: readonly Pick<CardDoc, "id" | "rawText">[],
  streetNames?: readonly string[],
): string {
  const cappedStreets = (streetNames ?? [])
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 80);
  const streetBlock =
    cappedStreets.length > 0 ? `Known streets: ${cappedStreets.join(", ")}\n\n` : "";
  const cardLines = cards.map(
    (c) => `id: ${c.id}\nnote: """${c.rawText.slice(0, 2000)}"""`,
  );
  return `${streetBlock}Notes to sort:\n\n${cardLines.join("\n\n")}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asKindOrNull(value: unknown): Kind | null {
  if (typeof value !== "string") return null;
  const norm = value.trim().toLowerCase();
  return (KINDS as readonly string[]).includes(norm) ? (norm as Kind) : null;
}

function asCategoryOrDefault(value: unknown): Category {
  if (typeof value !== "string") return "other";
  const norm = value.trim().toLowerCase();
  return (CATEGORIES as readonly string[]).includes(norm) ? (norm as Category) : "other";
}

function asUrgencyOrDefault(value: unknown): Urgency {
  if (typeof value !== "string") return "normal";
  const norm = value.trim().toLowerCase();
  return (URGENCIES as readonly string[]).includes(norm) ? (norm as Urgency) : "normal";
}

export function parseCloudReviewBatch(
  rawJsonText: string,
  knownStreets?: readonly string[],
): Map<string, CloudReviewItem> | null {
  const trimmed = rawJsonText.trim();
  if (!trimmed) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return null;
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) {
    return null;
  }

  const out = new Map<string, CloudReviewItem>();

  for (const rawItem of parsed.items) {
    if (!isPlainObject(rawItem)) continue;
    const id = typeof rawItem.id === "string" ? rawItem.id.trim() : "";
    if (!id) continue;
    const kind = asKindOrNull(rawItem.kind);
    if (!kind) continue;

    const category = asCategoryOrDefault(rawItem.category);
    const urgency = asUrgencyOrDefault(rawItem.urgency);
    const peopleCount = normalizePeopleCount(rawItem.peopleCount);
    const street =
      knownStreets && knownStreets.length > 0
        ? verifyStreet(rawItem.street, knownStreets)
        : typeof rawItem.street === "string" && rawItem.street.trim()
          ? rawItem.street.trim()
          : null;

    const reasons: CloudReviewReason[] = [];
    if (Array.isArray(rawItem.reasons)) {
      for (const r of rawItem.reasons) {
        if (!isPlainObject(r)) continue;
        const field = typeof r.field === "string" ? r.field.trim() : "";
        const quote = typeof r.quote === "string" ? r.quote : null;
        if (field) {
          reasons.push({ field, quote });
        }
      }
    }

    out.set(id, {
      id,
      kind,
      category,
      urgency,
      peopleCount,
      street,
      reasons,
    });
  }

  return out;
}

export interface ReviewStore {
  tryClaim(
    boardId: string,
    cardId: string,
    clientId: string,
    nowMs: number,
    leaseMs: number,
  ): Promise<boolean>;
  completeReview(
    boardId: string,
    cardId: string,
    payload: {
      model: string;
      agreed: ReviewField[];
      changes: ReviewChange[];
      reviewedAt: number;
    },
  ): Promise<void>;
  failReview(
    boardId: string,
    cardId: string,
    clientId: string,
    nowMs: number,
  ): Promise<void>;
}

export type CloudReviewBatchRunner = (
  prompt: string,
) => Promise<{ text: string; model: string; latencyMs: number }>;

export interface ProcessReviewsParams {
  boardId: string;
  cards: readonly CardDoc[];
  reviewsByCardId: ReadonlyMap<string, ReviewDoc>;
  streetNames?: readonly string[];
  clientId: string;
  store: ReviewStore;
  runCloudBatch?: CloudReviewBatchRunner;
  inFlightCardIds?: Set<string>;
  failedInSessionCardIds?: Set<string>;
  now?: () => number;
  leaseMs?: number;
  batchSize?: number;
  maxConcurrent?: number;
}

export interface ProcessReviewsSummary {
  claimed: number;
  completed: number;
  failed: number;
  batchesRun: number;
  batchLatenciesMs: number[];
}

/**
 * Claims eligible on-device cards in transactions, batches up to 10 cards per cloud call
 * with at most 2 calls running at once, compares blind cloud sortings against phone sortings,
 * and saves done or failed review docs.
 */
export async function processSecondOpinions(
  params: ProcessReviewsParams,
): Promise<ProcessReviewsSummary> {
  const {
    boardId,
    cards,
    reviewsByCardId,
    streetNames,
    clientId,
    store,
    runCloudBatch,
    inFlightCardIds = new Set<string>(),
    failedInSessionCardIds = new Set<string>(),
    now = () => Date.now(),
    leaseMs = REVIEW_CLAIM_LEASE_MS,
    batchSize = REVIEW_BATCH_SIZE,
    maxConcurrent = REVIEW_MAX_CONCURRENT,
  } = params;

  const summary: ProcessReviewsSummary = {
    claimed: 0,
    completed: 0,
    failed: 0,
    batchesRun: 0,
    batchLatenciesMs: [],
  };

  const nowMs = now();
  const eligible = cards
    .filter((card) => {
      if (card.aiSource !== "on_device") return false;
      if (card.hasPendingWrites) return false;
      if (inFlightCardIds.has(card.id)) return false;
      if (failedInSessionCardIds.has(card.id)) return false;
      const existing = reviewsByCardId.get(card.id);
      return canClaimReview(existing, nowMs, leaseMs);
    })
    .sort((a, b) => {
      // Synergy 11 + 13: conformal-flagged cards first, then earliest physical survival deadline.
      const aNeeds = a.needsSecondCheck ? 1 : 0;
      const bNeeds = b.needsSecondCheck ? 1 : 0;
      if (aNeeds !== bNeeds) return bNeeds - aNeeds;

      const aDeadline = a.deadline?.deadlineAtMs ?? Number.POSITIVE_INFINITY;
      const bDeadline = b.deadline?.deadlineAtMs ?? Number.POSITIVE_INFINITY;
      if (aDeadline !== bDeadline) return aDeadline - bDeadline;

      const aDecay = evaluateSurvivalClock(a, nowMs).urgencyScore;
      const bDecay = evaluateSurvivalClock(b, nowMs).urgencyScore;
      if (aDecay !== bDecay) return bDecay - aDecay;

      return b.clientCreatedAt - a.clientCreatedAt;
    });

  if (eligible.length === 0) {
    return summary;
  }

  const claimedCards: CardDoc[] = [];

  for (const card of eligible) {
    inFlightCardIds.add(card.id);
    try {
      const ok = await store.tryClaim(boardId, card.id, clientId, now(), leaseMs);
      if (ok) {
        claimedCards.push(card);
        summary.claimed += 1;
      } else {
        inFlightCardIds.delete(card.id);
      }
    } catch {
      inFlightCardIds.delete(card.id);
    }
  }

  if (claimedCards.length === 0) {
    return summary;
  }

  const runner: CloudReviewBatchRunner =
    runCloudBatch ??
    (async (prompt) => {
      const { runCloudReviewBatch } = await import("./structurer");
      return runCloudReviewBatch(prompt);
    });

  const batches = batchReviewCards(claimedCards, batchSize);
  let nextBatchIdx = 0;

  async function runSingleBatch(batch: CardDoc[]): Promise<void> {
    summary.batchesRun += 1;
    const prompt = buildReviewBatchPrompt(batch, streetNames);
    try {
      const res = await runner(prompt);
      summary.batchLatenciesMs.push(res.latencyMs);
      console.info(
        `[SecondOpinion] batch of ${batch.length} cards completed in ${res.latencyMs} ms (${res.model})`,
      );
      const parsedMap = parseCloudReviewBatch(res.text, streetNames);

      for (const card of batch) {
        try {
          const cloudItem = parsedMap?.get(card.id);
          if (!cloudItem) {
            failedInSessionCardIds.add(card.id);
            await store.failReview(boardId, card.id, clientId, now());
            summary.failed += 1;
            continue;
          }

          const { agreed, changes } = compareOpinions(card, cloudItem, streetNames);
          await store.completeReview(boardId, card.id, {
            model: res.model,
            agreed,
            changes,
            reviewedAt: now(),
          });
          summary.completed += 1;
        } catch {
          failedInSessionCardIds.add(card.id);
          await store.failReview(boardId, card.id, clientId, now()).catch(() => undefined);
          summary.failed += 1;
        }
      }
    } catch {
      for (const card of batch) {
        failedInSessionCardIds.add(card.id);
        await store.failReview(boardId, card.id, clientId, now()).catch(() => undefined);
        summary.failed += 1;
      }
    } finally {
      for (const card of batch) {
        inFlightCardIds.delete(card.id);
      }
    }
  }

  const workerCount = Math.min(Math.max(1, maxConcurrent), batches.length);
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextBatchIdx < batches.length) {
      const idx = nextBatchIdx;
      nextBatchIdx += 1;
      const batch = batches[idx];
      if (batch) {
        await runSingleBatch(batch);
      }
    }
  });

  await Promise.all(workers);
  return summary;
}

export function detectModelFamily(modelVersion: string | null | undefined): ModelFamily {
  const lower = (modelVersion ?? "").trim().toLowerCase();
  return lower.includes("apple-foundation-models") ? "apple-foundation-models" : "gemini-nano";
}

export function buildCalibrationSamplesForFamily(
  cards: readonly CardDoc[],
  reviewsByCardId: ReadonlyMap<string, ReviewDoc>,
  modelFamily: ModelFamily,
): { pairs: CalibrationPair[]; highLossSamples: HighLossReviewSample[] } {
  const pairs: CalibrationPair[] = [];
  const highLossSamples: HighLossReviewSample[] = [];

  for (const card of cards) {
    if (card.aiSource !== "on_device") continue;
    if (detectModelFamily(card.modelVersion) !== modelFamily) continue;
    const review = reviewsByCardId.get(card.id);
    if (!review || review.state !== "done") continue;

    const loss = computeTriageLoss(card, review);
    if (loss === null) continue;

    const score =
      typeof card.conformalScore === "number" && Number.isFinite(card.conformalScore)
        ? card.conformalScore
        : computeNonConformityScore(card.rawText, [
            {
              kind: card.kind,
              category: card.category,
              urgency: card.urgency,
              summary: card.summary,
              peopleCount: card.peopleCount,
              locationHint: card.locationHint,
              street: card.street ?? null,
              quote: card.summary.slice(0, 60),
            },
          ]).score;

    const urgencyChange = review.changes.find((c) => c.field === "urgency");
    const cloudKindChange = review.changes.find((c) => c.field === "kind");
    const cloudCatChange = review.changes.find((c) => c.field === "category");
    const cloudUrgency =
      typeof urgencyChange?.cloud === "string" ? (urgencyChange.cloud as Urgency) : card.urgency;
    const cloudKind =
      typeof cloudKindChange?.cloud === "string" ? (cloudKindChange.cloud as Kind) : card.kind;
    const cloudCategory =
      typeof cloudCatChange?.cloud === "string"
        ? (cloudCatChange.cloud as Category)
        : card.category;

    const isCriticalGroundTruth =
      review.outcome === "dismissed"
        ? card.urgency === "critical"
        : cloudUrgency === "critical";

    pairs.push({
      score,
      loss,
      isCriticalGroundTruth,
      predictedCritical: card.urgency === "critical",
      reviewedAtMs: review.reviewedAt ?? card.clientCreatedAt,
    });

    if (loss >= DISTILLATION_HIGH_LOSS_THRESHOLD && review.outcome !== "dismissed") {
      highLossSamples.push({
        cardId: card.id,
        modelFamily,
        loss,
        reviewedAtMs: review.reviewedAt ?? card.clientCreatedAt,
        phoneKind: card.kind,
        phoneCategory: card.category,
        phoneUrgency: card.urgency,
        cloudKind,
        cloudCategory,
        cloudUrgency,
        verifiedQuotesFromReasons: review.changes
          .map((c) => c.quote)
          .filter((q) => typeof q === "string" && q.trim().length >= 3),
      });
    }
  }

  pairs.sort((a, b) => (a.reviewedAtMs ?? 0) - (b.reviewedAtMs ?? 0));
  return { pairs, highLossSamples };
}

export interface CalibrationDistillationStore {
  tryClaim(
    boardId: string,
    modelFamily: ModelFamily,
    uid: string,
    nowMs: number,
    leaseMs: number,
  ): Promise<boolean>;
  completeClaim(
    boardId: string,
    modelFamily: ModelFamily,
    uid: string,
    state: "done" | "failed",
  ): Promise<void>;
  saveProfile(boardId: string, profile: CalibrationProfileDoc): Promise<void>;
}

export type CloudDistillationRunner = (
  prompt: string,
) => Promise<{ text: string; model: string; latencyMs: number }>;

export interface RunCloudDistillationParams {
  boardId: string;
  modelFamily: ModelFamily;
  cards: readonly CardDoc[];
  reviewsByCardId: ReadonlyMap<string, ReviewDoc>;
  currentProfile: CalibrationProfileDoc | null;
  signerUid: string;
  identity: Ed25519KeyIdentity;
  targetAlpha?: number;
  distillationEnabled?: boolean;
  store: CalibrationDistillationStore;
  runDistillBatch?: CloudDistillationRunner;
  now?: () => number;
}

/**
 * Updates finite-sample CRC + ACI thresholds and triggers Cloud Gemini blind-spot distillation
 * when >= 3 high-loss reviews have accumulated, publishing a signed CalibrationProfileDoc.
 */
export async function runCloudDistillation(
  params: RunCloudDistillationParams,
): Promise<CalibrationProfileDoc | null> {
  const {
    boardId,
    modelFamily,
    cards,
    reviewsByCardId,
    currentProfile,
    signerUid,
    identity,
    targetAlpha = DEFAULT_TARGET_ALPHA,
    distillationEnabled = true,
    store,
    runDistillBatch,
    now = () => Date.now(),
  } = params;

  const { pairs, highLossSamples } = buildCalibrationSamplesForFamily(
    cards,
    reviewsByCardId,
    modelFamily,
  );
  if (pairs.length === 0) return null;

  const shouldDistill =
    distillationEnabled && shouldTriggerDistillation(highLossSamples, currentProfile);
  const sampleCountChanged =
    !currentProfile || pairs.length > currentProfile.sampleCount;

  if (!shouldDistill && !sampleCountChanged) {
    return null;
  }

  const nowMs = now();
  const claimed = await store.tryClaim(
    boardId,
    modelFamily,
    signerUid,
    nowMs,
    DISTILLATION_LEASE_MS,
  );
  if (!claimed) {
    return null;
  }

  try {
    const calibrated = calibrateConformalThreshold(pairs, {
      targetAlpha,
      prevThreshold: currentProfile?.threshold,
    });

    let nextPatches = currentProfile?.patches ?? [];
    if (shouldDistill) {
      const runner: CloudDistillationRunner =
        runDistillBatch ??
        (async (prompt) => {
          const { runCloudDistillationBatch } = await import("./structurer");
          return runCloudDistillationBatch(prompt);
        });
      const prompt = buildDistillationPrompt(highLossSamples);
      const res = await runner(prompt);
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(res.text);
      } catch {
        parsed = null;
      }
      const authorNames = Array.from(
        new Set(cards.map((c) => c.authorName).filter((n) => n.trim().length >= 3)),
      );
      const rawTexts = cards.map((c) => c.rawText);
      const cleanPatches = scrubAndValidatePatches(parsed, authorNames, rawTexts);
      if (cleanPatches.length > 0) {
        nextPatches = cleanPatches;
      }
    }

    const nextVersion = (currentProfile?.version ?? 0) + 1;
    const unsignedProfile: Omit<CalibrationProfileDoc, "signerKey" | "sig"> = {
      modelFamily,
      version: nextVersion,
      targetAlpha,
      threshold: calibrated.threshold,
      sampleCount: calibrated.sampleCount,
      isWarmStart: calibrated.isWarmStart,
      empiricalRisk: calibrated.empiricalRisk,
      onDeviceCoverage: calibrated.onDeviceCoverage,
      criticalRecall: calibrated.criticalRecall,
      patches: nextPatches,
      updatedAtMs: now(),
      signerUid,
    };

    const signedProfile = await signCalibrationProfile(unsignedProfile, identity);
    await store.saveProfile(boardId, signedProfile);
    await store.completeClaim(boardId, modelFamily, signerUid, "done");
    return signedProfile;
  } catch {
    await store.completeClaim(boardId, modelFamily, signerUid, "failed").catch(() => undefined);
    return null;
  }
}
