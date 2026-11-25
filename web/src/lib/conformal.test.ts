import { describe, expect, it } from "vitest";
import {
  CALIBRATION_DOMAIN_PREFIX,
  CONFORMAL_WEIGHTS,
  DEFAULT_PRIOR_THRESHOLD,
  calibrateConformalThreshold,
  canonicalCalibrationPayloadJSON,
  computeNonConformityScore,
  computeRiskCoverageCurve,
  computeStructuredDisagreement,
  computeTriageLoss,
  shouldRunSelfProbe,
  stepAciThreshold,
  verifyCalibrationProfileSignature,
  type CalibrationPair,
} from "./conformal";
import type { CalibrationProfileDoc, ReviewDoc, StructuredCardDraft } from "./types";

function makeDraft(overrides: Partial<StructuredCardDraft> = {}): StructuredCardDraft {
  return {
    kind: "need",
    category: "medical",
    urgency: "normal",
    summary: "Needs medical support",
    peopleCount: 1,
    locationHint: "14 Elm Rd",
    street: "Elm Rd",
    quote: null,
    ...overrides,
  };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOLDEN_PROFILE_BASE: Omit<CalibrationProfileDoc, "signerKey" | "sig"> = {
  modelFamily: "apple-foundation-models",
  version: 3,
  targetAlpha: 0.05,
  threshold: 0.3825,
  sampleCount: 42,
  isWarmStart: false,
  empiricalRisk: 0.024,
  onDeviceCoverage: 0.8095238,
  criticalRecall: 0.98,
  patches: [
    {
      patternLabel: "Powered medical devices are critical",
      syntheticExampleInput: "Neighbor on Pine Ln needs CPAP tonight while power is out.",
      expectedKind: "need",
      expectedCategory: "medical",
      expectedUrgency: "critical",
      rationale: "Breathing support without electricity is life-critical.",
    },
  ],
  updatedAtMs: 1_732_440_500_000,
  signerUid: "coord-1",
};

const EXPECTED_GOLDEN_CANONICAL =
  CALIBRATION_DOMAIN_PREFIX +
  '{"criticalRecall":0.980000,"empiricalRisk":0.024000,"isWarmStart":false,"modelFamily":"apple-foundation-models","onDeviceCoverage":0.809524,"patches":[{"expectedCategory":"medical","expectedKind":"need","expectedUrgency":"critical","patternLabel":"Powered medical devices are critical","rationale":"Breathing support without electricity is life-critical.","syntheticExampleInput":"Neighbor on Pine Ln needs CPAP tonight while power is out."}],"sampleCount":42,"signerUid":"coord-1","targetAlpha":0.050000,"threshold":0.382500,"updatedAtMs":1732440500000,"version":3}';

describe("conformal non-conformity score", () => {
  it("triggers f_cue = 1.0 when insulin or oxygen concentrator is classified normal and 0.0 when critical", () => {
    const insulinText = "Mrs. Lopez on Elm Rd needs her insulin kept cold.";
    const underTriaged = computeNonConformityScore(insulinText, [
      makeDraft({
        urgency: "normal",
        quote: "needs her insulin kept cold",
      }),
    ]);
    expect(underTriaged.breakdown.cueDeficit).toBe(1.0);
    expect(underTriaged.exceeded).toBe(true);
    expect(underTriaged.needsSecondCheck).toBe(true);

    const properCritical = computeNonConformityScore(insulinText, [
      makeDraft({
        urgency: "critical",
        quote: "needs her insulin kept cold",
      }),
    ]);
    expect(properCritical.breakdown.cueDeficit).toBe(0.0);

    const oxygenText = "Home oxygen concentrator battery blinking at 8 Pine St.";
    const oxygenNormal = computeNonConformityScore(oxygenText, [
      makeDraft({
        urgency: "normal",
        quote: "oxygen concentrator battery blinking",
      }),
    ]);
    expect(oxygenNormal.breakdown.cueDeficit).toBe(1.0);

    const oxygenCritical = computeNonConformityScore(oxygenText, [
      makeDraft({
        urgency: "critical",
        quote: "oxygen concentrator battery blinking",
      }),
    ]);
    expect(oxygenCritical.breakdown.cueDeficit).toBe(0.0);

    const downedWireText = "Downed power line sparking across Bee Tree Rd.";
    const wireNormal = computeNonConformityScore(downedWireText, [
      makeDraft({
        kind: "info",
        category: "power",
        urgency: "normal",
        quote: "Downed power line sparking",
      }),
    ]);
    expect(wireNormal.breakdown.cueDeficit).toBe(0.65);

    const wireHigh = computeNonConformityScore(downedWireText, [
      makeDraft({
        kind: "info",
        category: "power",
        urgency: "high",
        quote: "Downed power line sparking",
      }),
    ]);
    expect(wireHigh.breakdown.cueDeficit).toBe(0.0);
  });

  it("enforces floor >= 0.70 on f_quote when any item lacks a verified quote and merges overlapping spans", () => {
    const raw = "Need bottled water at 14 Elm Rd for three elders.";
    const missingQuote = computeNonConformityScore(raw, [
      makeDraft({ category: "water", quote: "paraphrased text not in note" }),
    ]);
    expect(missingQuote.breakdown.quoteDeficit).toBeGreaterThanOrEqual(0.7);

    const halfMissing = computeNonConformityScore(raw, [
      makeDraft({ category: "water", quote: "Need bottled water at 14 Elm Rd for three elders" }),
      makeDraft({ category: "medical", quote: null }),
    ]);
    expect(halfMissing.breakdown.quoteDeficit).toBe(0.7);

    const overlappingQuotes = computeNonConformityScore(raw, [
      makeDraft({ category: "water", quote: "Need bottled water at 14 Elm Rd" }),
      makeDraft({ category: "medical", quote: "water at 14 Elm Rd for three elders" }),
    ]);
    // Unique span covers "Need bottled water at 14 Elm Rd for three elders" = 48 of 49 chars
    expect(overlappingQuotes.breakdown.quoteDeficit).toBeCloseTo(1 - 48 / 49, 6);
  });

  it("renormalizes weights accurately across 3, 4, and 5 active signals", () => {
    const raw = "Bridge on Bee Tree Road is washed out; also 14 Elm Rd and 22 Oak St need water.";
    const baseDraft = [
      makeDraft({
        kind: "info",
        category: "transport",
        urgency: "normal",
        street: "Bee Tree Road",
        quote: "Bridge on Bee Tree Road is washed out",
      }),
    ];
    const probeDraft = [
      makeDraft({
        kind: "info",
        category: "transport",
        urgency: "high",
        street: "Park Street",
        quote: "Bridge on Bee Tree Road is washed out",
      }),
    ];
    const quorumDraft = [
      makeDraft({
        kind: "need",
        category: "water",
        urgency: "high",
        street: "Elm Rd",
        quote: "14 Elm Rd and 22 Oak St need water",
      }),
    ];

    const res3 = computeNonConformityScore(raw, baseDraft);
    const w3 = CONFORMAL_WEIGHTS.quote + CONFORMAL_WEIGHTS.cue + CONFORMAL_WEIGHTS.complex;
    const expected3 =
      (CONFORMAL_WEIGHTS.quote * res3.breakdown.quoteDeficit +
        CONFORMAL_WEIGHTS.cue * res3.breakdown.cueDeficit +
        CONFORMAL_WEIGHTS.complex * res3.breakdown.complexityRisk) /
      w3;
    expect(res3.breakdown.selfDisagreement).toBeNull();
    expect(res3.breakdown.quorumDisagreement).toBeNull();
    expect(res3.score).toBeCloseTo(expected3, 8);

    const res4Self = computeNonConformityScore(raw, baseDraft, { selfProbeDrafts: probeDraft });
    const w4Self = w3 + CONFORMAL_WEIGHTS.self;
    const expectedSelfDisagreement = computeStructuredDisagreement(baseDraft, probeDraft);
    expect(res4Self.breakdown.selfDisagreement).toBeCloseTo(expectedSelfDisagreement, 8);
    expect(res4Self.score).toBeCloseTo(
      (CONFORMAL_WEIGHTS.quote * res4Self.breakdown.quoteDeficit +
        CONFORMAL_WEIGHTS.cue * res4Self.breakdown.cueDeficit +
        CONFORMAL_WEIGHTS.complex * res4Self.breakdown.complexityRisk +
        CONFORMAL_WEIGHTS.self * expectedSelfDisagreement) /
        w4Self,
      8,
    );

    const res4Quorum = computeNonConformityScore(raw, baseDraft, {
      peerQuorumDrafts: quorumDraft,
    });
    const w4Quorum = w3 + CONFORMAL_WEIGHTS.quorum;
    const expectedQuorumDisagreement = computeStructuredDisagreement(baseDraft, quorumDraft);
    expect(res4Quorum.score).toBeCloseTo(
      (CONFORMAL_WEIGHTS.quote * res4Quorum.breakdown.quoteDeficit +
        CONFORMAL_WEIGHTS.cue * res4Quorum.breakdown.cueDeficit +
        CONFORMAL_WEIGHTS.complex * res4Quorum.breakdown.complexityRisk +
        CONFORMAL_WEIGHTS.quorum * expectedQuorumDisagreement) /
        w4Quorum,
      8,
    );

    const res5 = computeNonConformityScore(raw, baseDraft, {
      selfProbeDrafts: probeDraft,
      peerQuorumDrafts: quorumDraft,
    });
    const expected5 =
      CONFORMAL_WEIGHTS.quote * res5.breakdown.quoteDeficit +
      CONFORMAL_WEIGHTS.cue * res5.breakdown.cueDeficit +
      CONFORMAL_WEIGHTS.complex * res5.breakdown.complexityRisk +
      CONFORMAL_WEIGHTS.self * expectedSelfDisagreement +
      CONFORMAL_WEIGHTS.quorum * expectedQuorumDisagreement;
    expect(res5.score).toBeCloseTo(expected5, 8);

    expect(shouldRunSelfProbe(0.24, 5)).toBe(false);
    expect(shouldRunSelfProbe(0.25, 2)).toBe(true);
    expect(shouldRunSelfProbe(0.75, 2)).toBe(true);
    expect(shouldRunSelfProbe(0.5, 1)).toBe(false);
    expect(shouldRunSelfProbe(0.76, 5)).toBe(false);
  });
});

describe("triage loss, CRC finite-sample guarantee, ACI drift, and warm-start", () => {
  it("computes asymmetric life-safety triage loss accurately", () => {
    const card = { kind: "need" as const, category: "medical" as const, urgency: "normal" as const };
    const pending: Pick<ReviewDoc, "state" | "outcome" | "changes"> = {
      state: "claimed",
      outcome: null,
      changes: [],
    };
    expect(computeTriageLoss(card, pending)).toBeNull();

    const dismissed: Pick<ReviewDoc, "state" | "outcome" | "changes"> = {
      state: "done",
      outcome: "dismissed",
      changes: [{ field: "urgency", phone: "normal", cloud: "critical", quote: "insulin" }],
    };
    expect(computeTriageLoss(card, dismissed)).toBe(0.0);

    const missedCritical: Pick<ReviewDoc, "state" | "outcome" | "changes"> = {
      state: "done",
      outcome: "accepted",
      changes: [{ field: "urgency", phone: "normal", cloud: "critical", quote: "insulin" }],
    };
    expect(computeTriageLoss(card, missedCritical)).toBe(1.0);

    const safeFalseAlarm: Pick<ReviewDoc, "state" | "outcome" | "changes"> = {
      state: "done",
      outcome: null,
      changes: [
        { field: "urgency", phone: "critical", cloud: "normal", quote: "extra water" },
        { field: "category", phone: "medical", cloud: "water", quote: "water" },
      ],
    };
    expect(computeTriageLoss({ ...card, urgency: "critical" }, safeFalseAlarm)).toBeCloseTo(
      0.15 + 0.5 * 0.25,
      8,
    );
  });

  it("satisfies warm-start guard n < 10 and transitions cleanly at n = 10", () => {
    const safePairs: CalibrationPair[] = Array.from({ length: 9 }, () => ({
      score: 0.2,
      loss: 0.0,
    }));
    const warm0 = calibrateConformalThreshold([], { targetAlpha: 0.05 });
    expect(warm0.isWarmStart).toBe(true);
    expect(warm0.threshold).toBeCloseTo(DEFAULT_PRIOR_THRESHOLD, 6);

    const warm9 = calibrateConformalThreshold(safePairs, { targetAlpha: 0.05 });
    expect(warm9.isWarmStart).toBe(true);
    // For n=9 safe pairs, 1/(9+1)=0.10 > 0.05 so crcThreshold clamps at 0.08
    expect(warm9.crcThreshold).toBeCloseTo(0.08, 6);
    expect(warm9.threshold).toBeCloseTo(0.1 * DEFAULT_PRIOR_THRESHOLD + 0.9 * 0.08, 6);

    const ready10 = calibrateConformalThreshold(
      [...safePairs, { score: 0.2, loss: 0.0 }],
      { targetAlpha: 0.05 },
    );
    expect(ready10.isWarmStart).toBe(false);
    // At n=10, 1/(10+1) = 0.0909 > 0.05 -> still conservative 0.08 until n >= 19
    expect(ready10.threshold).toBeCloseTo(0.08, 6);

    const ready20 = calibrateConformalThreshold(
      Array.from({ length: 20 }, (_, i) => ({ score: (i + 1) * 0.03, loss: 0.0 })),
      { targetAlpha: 0.05 },
    );
    expect(ready20.isWarmStart).toBe(false);
    expect(ready20.threshold).toBeCloseTo(0.92, 6);
  });

  it("maintains monotonicity across alphas and finite-sample CRC risk <= alpha over 200 exchangeable splits", () => {
    const rng = mulberry32(20261124);
    const targetAlpha = 0.05;
    let totalTestRisk = 0;

    for (let trial = 0; trial < 200; trial += 1) {
      const samplePair = (): CalibrationPair => {
        const score = rng();
        // Realistic monotonic risk profile: low scores rarely fail, high scores often have critical misses
        const errProb = score < 0.25 ? 0.02 : score < 0.55 ? 0.12 : 0.65;
        const hasError = rng() < errProb;
        const loss = hasError ? (rng() < 0.6 ? 1.0 : 0.5) : 0.0;
        return { score, loss };
      };

      const calSet = Array.from({ length: 50 }, samplePair);
      const testSet = Array.from({ length: 50 }, samplePair);

      const calibrated = calibrateConformalThreshold(calSet, { targetAlpha });
      expect(calibrated.isWarmStart).toBe(false);

      let testLossSum = 0;
      for (const item of testSet) {
        if (item.score <= calibrated.threshold) {
          testLossSum += item.loss;
        }
      }
      totalTestRisk += testLossSum / testSet.length;

      if (trial === 0) {
        const curve = computeRiskCoverageCurve(calSet, [0.02, 0.05, 0.1, 0.2]);
        for (let i = 1; i < curve.length; i += 1) {
          expect(curve[i].threshold).toBeGreaterThanOrEqual(curve[i - 1].threshold);
          expect(curve[i].onDeviceCoverage).toBeGreaterThanOrEqual(
            curve[i - 1].onDeviceCoverage,
          );
        }
      }
    }

    const meanHeldOutRisk = totalTestRisk / 200;
    expect(meanHeldOutRisk).toBeLessThanOrEqual(targetAlpha);
  });

  it("adapts threshold quickly via ACI under distribution shift and recovers when shift ends", () => {
    let lambda = 0.42;
    const alpha = 0.05;
    const gamma = 0.05;

    // 8 adversarial critical misses accepted around score = 0.20
    for (let step = 0; step < 8; step += 1) {
      lambda = stepAciThreshold(lambda, { score: 0.2, loss: 1.0 }, alpha, gamma);
    }
    expect(lambda).toBeLessThan(0.2);

    const postShiftLambda = lambda;
    // Recover gently when 40 benign observations arrive
    for (let step = 0; step < 40; step += 1) {
      lambda = stepAciThreshold(lambda, { score: 0.1, loss: 0.0 }, alpha, gamma);
    }
    expect(lambda).toBeGreaterThan(postShiftLambda);
  });
});

describe("canonicalCalibrationPayloadJSON & Ed25519 parity", () => {
  it("matches golden byte-for-byte canonical payload string and verifies Ed25519 signature", async () => {
    const canonical = canonicalCalibrationPayloadJSON(GOLDEN_PROFILE_BASE);
    expect(canonical).toBe(EXPECTED_GOLDEN_CANONICAL);

    // Deterministic Ed25519 vector signed with seed [1..32] (matching Swift CardSignerTests & ConformalCalibratorTests).
    const signedProfile: CalibrationProfileDoc = {
      ...GOLDEN_PROFILE_BASE,
      signerKey: "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=",
      sig: "NvN/ll8kxppky9dnYMApWtw4BNKEx3m/gaOqEL2zXkd1byA6c/tUCyfLjTLjU73yTdcJvz9vcyKAR6j8A7GjCA==",
    };

    const status = await verifyCalibrationProfileSignature(signedProfile);
    expect(status).toBe("verified");

    const tampered = await verifyCalibrationProfileSignature({
      ...signedProfile,
      threshold: 0.9,
    });
    expect(tampered).toBe("invalid");
  });
});
