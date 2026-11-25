import { verifyCardSignatures, verifyEd25519Signature } from "./cardCrypto";
import type {
  CalibrationProfileDoc,
  CardDoc,
  DistilledPatch,
  ReviewDoc,
  StructuredCardDraft,
  Urgency,
} from "./types";
import { normalizeStreetName, verifyQuote } from "./validator";

export const CONFORMAL_WEIGHTS = {
  quote: 0.28,
  cue: 0.32,
  complex: 0.15,
  self: 0.15,
  quorum: 0.10,
} as const;

export const DEFAULT_PRIOR_THRESHOLD = 0.42;
export const MIN_CONFORMAL_THRESHOLD = 0.08;
export const MAX_CONFORMAL_THRESHOLD = 0.92;
export const DEFAULT_MIN_CALIBRATION_SAMPLES = 10;
export const DEFAULT_ACI_STEP_SIZE = 0.05;
export const DEFAULT_TARGET_ALPHA = 0.05;
export const CALIBRATION_DOMAIN_PREFIX = "porchlight:cal:v1:";

export interface NonConformityBreakdown {
  quoteDeficit: number;
  cueDeficit: number;
  complexityRisk: number;
  selfDisagreement: number | null;
  quorumDisagreement: number | null;
}

export interface NonConformityResult {
  score: number;
  threshold: number;
  exceeded: boolean;
  needsSecondCheck: boolean;
  breakdown: NonConformityBreakdown;
}

export interface NonConformityOptions {
  knownStreets?: readonly string[];
  threshold?: number;
  selfProbeDrafts?: readonly StructuredCardDraft[];
  peerQuorumDrafts?: readonly StructuredCardDraft[];
}

export interface CalibrationPair {
  score: number;
  loss: number;
  isCriticalGroundTruth?: boolean;
  predictedCritical?: boolean;
  reviewedAtMs?: number;
}

export interface CalibrateOptions {
  targetAlpha: number;
  priorThreshold?: number;
  minCalibrationSamples?: number;
  prevThreshold?: number;
  aciStepSize?: number;
}

export interface CalibrationOutput {
  threshold: number;
  crcThreshold: number;
  sampleCount: number;
  isWarmStart: boolean;
  empiricalRisk: number;
  crcUpperBound: number;
  onDeviceCoverage: number;
  criticalRecall: number | null;
}

export interface RiskCoveragePoint {
  alpha: number;
  threshold: number;
  empiricalRisk: number;
  crcUpperBound: number;
  onDeviceCoverage: number;
  criticalRecall: number | null;
}

const CRITICAL_CUE_PATTERNS: readonly RegExp[] = [
  /\b(insulin|oxygen|concentrator|cpap|bipap|dialysis|nebulizer|epi[\s-]?pen|ventilator)\b/i,
  /\b(trapped|unconscious|not breathing|cannot breathe|can't breathe|chest pain|seizure|bleeding heavily|anaphylaxis|overdose)\b/i,
  /\b(rising water|on the roof|flooding inside|house flooded)\b/i,
  /\b(\d+(?:\.\d+)?|few|couple)\s*(h|hr|hrs|hour|hours|min|mins|minutes)\s*(left|remaining|of battery|of oxygen)\b/i,
];

const URGENT_CUE_PATTERNS: readonly RegExp[] = [
  /\b(downed (?:power )?line|live wire|sparking|gas leak|bridge (?:is )?(?:out|washed out|collapsed)|road washed out)\b/i,
  /\b(out of (?:drinking )?water|no drinking water|baby formula|elderly|wheelchair|stranded)\b/i,
];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function urgencyRank(urgency: Urgency): number {
  if (urgency === "critical") return 2;
  if (urgency === "high") return 1;
  return 0;
}

function normalizeStreetForComparison(street: string | null | undefined): string {
  if (typeof street !== "string") return "";
  const trimmed = street.trim();
  return trimmed ? normalizeStreetName(trimmed) : "";
}

function computeQuoteDeficit(
  rawText: string,
  drafts: readonly StructuredCardDraft[],
): number {
  const trimmed = rawText.trim();
  const denom = Math.max(1, Math.min(trimmed.length, 240));
  if (drafts.length === 0) {
    return 1.0;
  }

  const collapsedHaystack = rawText.replace(/\s+/g, " ").toLowerCase();
  const spans: Array<[number, number]> = [];
  let hasUngrounded = false;

  for (const draft of drafts) {
    const verified = verifyQuote(draft.quote, rawText);
    if (verified === null) {
      hasUngrounded = true;
      continue;
    }
    const start = collapsedHaystack.indexOf(verified.toLowerCase());
    if (start >= 0) {
      spans.push([start, start + verified.length]);
    }
  }

  let uniqueQuoteChars = 0;
  if (spans.length > 0) {
    spans.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));
    let [curStart, curEnd] = spans[0];
    for (let i = 1; i < spans.length; i += 1) {
      const [nextStart, nextEnd] = spans[i];
      if (nextStart <= curEnd) {
        curEnd = Math.max(curEnd, nextEnd);
      } else {
        uniqueQuoteChars += curEnd - curStart;
        curStart = nextStart;
        curEnd = nextEnd;
      }
    }
    uniqueQuoteChars += curEnd - curStart;
  }

  const rawDeficit = 1 - clamp(uniqueQuoteChars / denom, 0, 1);
  return hasUngrounded ? Math.max(rawDeficit, 0.7) : rawDeficit;
}

function computeCueDeficit(
  rawText: string,
  drafts: readonly StructuredCardDraft[],
): number {
  const normalized = rawText.replace(/\s+/g, " ").trim().toLowerCase();
  if (!normalized) return 0;

  let maxUrgencyRank = 0;
  for (const draft of drafts) {
    maxUrgencyRank = Math.max(maxUrgencyRank, urgencyRank(draft.urgency));
  }

  const matchesCritical = CRITICAL_CUE_PATTERNS.some((pattern) => pattern.test(normalized));
  if (matchesCritical && maxUrgencyRank < 2) {
    return 1.0;
  }

  const matchesUrgent = URGENT_CUE_PATTERNS.some((pattern) => pattern.test(normalized));
  if (matchesUrgent && maxUrgencyRank === 0) {
    return 0.65;
  }

  return 0.0;
}

function computeComplexityRisk(
  rawText: string,
  drafts: readonly StructuredCardDraft[],
): number {
  const trimmed = rawText.trim();
  const segments = trimmed
    .split(/[.!?;]+|\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const sentenceCount = Math.max(1, segments.length);
  const clauseFactor = clamp((sentenceCount - 1) / 4, 0, 1);
  const lengthFactor = clamp(trimmed.length / 1200, 0, 1);

  const addressSet = new Set<string>();
  for (const match of rawText.matchAll(/\b\d{1,5}\s+[A-Z][a-z]+\b/g)) {
    addressSet.add(match[0].replace(/\s+/g, " ").toLowerCase());
  }
  const contrastSet = new Set<string>();
  for (const match of rawText.matchAll(/\b(also|and i have|meanwhile|plus)\b/gi)) {
    contrastSet.add(match[0].replace(/\s+/g, " ").toLowerCase());
  }

  const entityMatches = addressSet.size + contrastSet.size;
  const underSplitPenalty = drafts.length === 1 && entityMatches >= 2 ? 1.0 : 0.0;

  return clamp(0.4 * clauseFactor + 0.35 * lengthFactor + 0.25 * underSplitPenalty, 0, 1);
}

/**
 * Computes structural disagreement between two candidate draft arrays in [0, 1].
 */
export function computeStructuredDisagreement(
  a: readonly StructuredCardDraft[],
  b: readonly StructuredCardDraft[],
): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0 || b.length === 0) return 1;

  const lengthPenalty = a.length !== b.length ? 0.25 : 0;
  const pairCount = Math.min(a.length, b.length);
  let itemDiffSum = 0;

  for (let i = 0; i < pairCount; i += 1) {
    const left = a[i];
    const right = b[i];
    const uDiff = left.urgency !== right.urgency ? 1 : 0;
    const kDiff = left.kind !== right.kind ? 1 : 0;
    const cDiff = left.category !== right.category ? 1 : 0;
    const stDiff =
      normalizeStreetForComparison(left.street) !==
      normalizeStreetForComparison(right.street)
        ? 1
        : 0;
    itemDiffSum += 0.45 * uDiff + 0.25 * kDiff + 0.15 * cDiff + 0.15 * stDiff;
  }

  const meanItemDiff = itemDiffSum / pairCount;
  return clamp(lengthPenalty + 0.75 * meanItemDiff, 0, 1);
}

/**
 * Returns true when the fast 3-signal score falls in the uncertainty band [0.25, 0.75]
 * and the board has enough streets (>= 2) for a reversed-street permutation probe.
 */
export function shouldRunSelfProbe(
  fastScore: number,
  knownStreetsCount: number,
): boolean {
  return knownStreetsCount >= 2 && fastScore >= 0.25 && fastScore <= 0.75;
}

/**
 * Zero-logit structural non-conformity score s(x, y_hat) in [0, 1].
 * Combines quote grounding deficit, asymmetric life-safety cue deficit,
 * compound note complexity, optional perturbation self-consistency, and optional peer quorum.
 */
export function computeNonConformityScore(
  rawText: string,
  drafts: readonly StructuredCardDraft[],
  opts?: NonConformityOptions,
): NonConformityResult {
  const quoteDeficit = computeQuoteDeficit(rawText, drafts);
  const cueDeficit = computeCueDeficit(rawText, drafts);
  const complexityRisk = computeComplexityRisk(rawText, drafts);

  const selfDisagreement =
    opts?.selfProbeDrafts !== undefined
      ? computeStructuredDisagreement(drafts, opts.selfProbeDrafts)
      : null;
  const quorumDisagreement =
    opts?.peerQuorumDrafts !== undefined
      ? computeStructuredDisagreement(drafts, opts.peerQuorumDrafts)
      : null;

  let weightedSum =
    CONFORMAL_WEIGHTS.quote * quoteDeficit +
    CONFORMAL_WEIGHTS.cue * cueDeficit +
    CONFORMAL_WEIGHTS.complex * complexityRisk;
  let weightTotal =
    CONFORMAL_WEIGHTS.quote + CONFORMAL_WEIGHTS.cue + CONFORMAL_WEIGHTS.complex;

  if (selfDisagreement !== null) {
    weightedSum += CONFORMAL_WEIGHTS.self * selfDisagreement;
    weightTotal += CONFORMAL_WEIGHTS.self;
  }
  if (quorumDisagreement !== null) {
    weightedSum += CONFORMAL_WEIGHTS.quorum * quorumDisagreement;
    weightTotal += CONFORMAL_WEIGHTS.quorum;
  }

  const score = clamp(weightedSum / weightTotal, 0, 1);
  const threshold = clamp(
    opts?.threshold ?? DEFAULT_PRIOR_THRESHOLD,
    MIN_CONFORMAL_THRESHOLD,
    MAX_CONFORMAL_THRESHOLD,
  );
  const exceeded = score > threshold;

  return {
    score,
    threshold,
    exceeded,
    needsSecondCheck: exceeded,
    breakdown: {
      quoteDeficit,
      cueDeficit,
      complexityRisk,
      selfDisagreement,
      quorumDisagreement,
    },
  };
}

/**
 * Computes the asymmetric life-safety triage loss L(y_device, y_cloud) in [0, 1]
 * from a completed cloud second-opinion review and its paired on-device card.
 */
export function computeTriageLoss(
  card: Pick<CardDoc, "kind" | "category" | "urgency">,
  review: Pick<ReviewDoc, "state" | "outcome" | "changes">,
): number | null {
  if (review.state !== "done") return null;
  if (review.outcome === "dismissed") return 0.0;

  let urgencyLoss = 0.0;
  let kindLoss = 0.0;
  let secondaryLoss = 0.0;

  for (const change of review.changes) {
    if (change.field === "urgency") {
      const phone = typeof change.phone === "string" ? change.phone : card.urgency;
      const cloud = typeof change.cloud === "string" ? change.cloud : card.urgency;
      if (cloud === "critical" && phone !== "critical") {
        urgencyLoss = Math.max(urgencyLoss, 1.0);
      } else if (cloud === "high" && phone === "normal") {
        urgencyLoss = Math.max(urgencyLoss, 0.5);
      } else if (
        (phone === "critical" || phone === "high" || phone === "normal") &&
        (cloud === "critical" || cloud === "high" || cloud === "normal") &&
        urgencyRank(phone) > urgencyRank(cloud)
      ) {
        urgencyLoss = Math.max(urgencyLoss, 0.15);
      }
      continue;
    }

    if (change.field === "kind") {
      const cloud = typeof change.cloud === "string" ? change.cloud : card.kind;
      const phone = typeof change.phone === "string" ? change.phone : card.kind;
      if (cloud === "need" && phone !== "need") {
        kindLoss = Math.max(kindLoss, 0.6);
      } else if (cloud !== phone) {
        kindLoss = Math.max(kindLoss, 0.35);
      }
      continue;
    }

    if (change.field === "category") {
      secondaryLoss += 0.25;
    } else if (change.field === "street") {
      secondaryLoss += 0.2;
    } else if (change.field === "peopleCount") {
      secondaryLoss += 0.1;
    }
  }

  return clamp(Math.max(urgencyLoss, kindLoss) + 0.5 * secondaryLoss, 0, 1);
}

/**
 * Single-step Adaptive Conformal Inference (ACI) update for online distribution drift.
 */
export function stepAciThreshold(
  currentThreshold: number,
  pair: Pick<CalibrationPair, "score" | "loss">,
  targetAlpha: number,
  stepSize: number = DEFAULT_ACI_STEP_SIZE,
): number {
  const alpha = clamp(targetAlpha, 0.01, 0.3);
  const gamma = clamp(stepSize, 0.001, 0.5);
  const prev = clamp(currentThreshold, MIN_CONFORMAL_THRESHOLD, MAX_CONFORMAL_THRESHOLD);
  const accepted = clamp(pair.score, 0, 1) <= prev;
  const realizedLoss = accepted ? clamp(pair.loss, 0, 1) : 0;
  return clamp(
    prev + gamma * (alpha - realizedLoss),
    MIN_CONFORMAL_THRESHOLD,
    MAX_CONFORMAL_THRESHOLD,
  );
}

/**
 * Finite-sample Conformal Risk Control (CRC) with warm-start blend and optional sequential ACI update.
 */
export function calibrateConformalThreshold(
  pairs: readonly CalibrationPair[],
  opts: CalibrateOptions,
): CalibrationOutput {
  const alpha = clamp(opts.targetAlpha, 0.01, 0.3);
  const prior = clamp(
    opts.priorThreshold ?? DEFAULT_PRIOR_THRESHOLD,
    MIN_CONFORMAL_THRESHOLD,
    MAX_CONFORMAL_THRESHOLD,
  );
  const minSamples = Math.max(
    1,
    Math.floor(opts.minCalibrationSamples ?? DEFAULT_MIN_CALIBRATION_SAMPLES),
  );
  const n = pairs.length;
  const isWarmStart = n < minSamples;

  const normalizedPairs = pairs.map((p) => ({
    score: clamp(p.score, 0, 1),
    loss: clamp(p.loss, 0, 1),
    isCriticalGroundTruth: p.isCriticalGroundTruth,
    predictedCritical: p.predictedCritical,
  }));

  let crcThreshold = prior;
  if (n > 0) {
    const candidateSet = new Set<number>([0, 1]);
    for (const pair of normalizedPairs) {
      candidateSet.add(pair.score);
    }
    const candidates = Array.from(candidateSet).sort((a, b) => a - b);

    let bestLambda = 0.0;
    for (const lambda of candidates) {
      let acceptedLossSum = 0;
      for (const pair of normalizedPairs) {
        if (pair.score <= lambda) {
          acceptedLossSum += pair.loss;
        }
      }
      const rHat = (1 + acceptedLossSum) / (n + 1);
      if (rHat <= alpha) {
        bestLambda = lambda;
      }
    }
    crcThreshold = clamp(bestLambda, MIN_CONFORMAL_THRESHOLD, MAX_CONFORMAL_THRESHOLD);
  }

  let threshold: number;
  if (n === 0) {
    threshold = prior;
  } else if (isWarmStart) {
    const weight = n / minSamples;
    threshold = clamp(
      (1 - weight) * prior + weight * crcThreshold,
      MIN_CONFORMAL_THRESHOLD,
      MAX_CONFORMAL_THRESHOLD,
    );
  } else {
    threshold = crcThreshold;
  }

  if (opts.prevThreshold !== undefined) {
    const aciStep = opts.aciStepSize ?? DEFAULT_ACI_STEP_SIZE;
    let lambda = clamp(opts.prevThreshold, MIN_CONFORMAL_THRESHOLD, MAX_CONFORMAL_THRESHOLD);
    for (const pair of normalizedPairs) {
      lambda = stepAciThreshold(lambda, pair, alpha, aciStep);
    }
    threshold = lambda;
  }

  let acceptedCount = 0;
  let acceptedLossSum = 0;
  let criticalTotal = 0;
  let criticalCaught = 0;

  for (const pair of normalizedPairs) {
    if (pair.score <= threshold) {
      acceptedCount += 1;
      acceptedLossSum += pair.loss;
    }
    if (pair.isCriticalGroundTruth) {
      criticalTotal += 1;
      if (pair.predictedCritical || pair.score > threshold) {
        criticalCaught += 1;
      }
    }
  }

  const empiricalRisk = acceptedCount > 0 ? acceptedLossSum / acceptedCount : 0;
  const crcUpperBound = (1 + acceptedLossSum) / (n + 1);
  const onDeviceCoverage = n > 0 ? acceptedCount / n : 1;
  const criticalRecall = criticalTotal > 0 ? criticalCaught / criticalTotal : null;

  return {
    threshold,
    crcThreshold,
    sampleCount: n,
    isWarmStart,
    empiricalRisk,
    crcUpperBound,
    onDeviceCoverage,
    criticalRecall,
  };
}

/**
 * Evaluates CRC risk-coverage tradeoffs across a list of target alpha values.
 */
export function computeRiskCoverageCurve(
  pairs: readonly CalibrationPair[],
  alphas: readonly number[],
): RiskCoveragePoint[] {
  return alphas.map((rawAlpha) => {
    const alpha = clamp(rawAlpha, 0.01, 0.3);
    const calibrated = calibrateConformalThreshold(pairs, { targetAlpha: alpha });
    return {
      alpha,
      threshold: calibrated.threshold,
      empiricalRisk: calibrated.empiricalRisk,
      crcUpperBound: calibrated.crcUpperBound,
      onDeviceCoverage: calibrated.onDeviceCoverage,
      criticalRecall: calibrated.criticalRecall,
    };
  });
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

/**
 * Verifies the Ed25519 signature over a CalibrationProfileDoc using `"porchlight:cal:v1:"` canonical bytes.
 */
export async function verifyCalibrationProfileSignature(
  profile: CalibrationProfileDoc,
): Promise<"verified" | "invalid" | "unsupported"> {
  const signerKey = profile.signerKey?.trim() ?? "";
  const sig = profile.sig?.trim() ?? "";
  if (!signerKey || !sig) {
    return "invalid";
  }
  const canonical = canonicalCalibrationPayloadJSON(profile);
  return verifyEd25519Signature(canonical, signerKey, sig);
}

// Keep unused-import-free verification reference explicit for Wave 2 card integration.
export type ConformalCardVerificationFn = typeof verifyCardSignatures;
