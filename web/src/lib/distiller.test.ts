import { describe, expect, it } from "vitest";
import {
  DISTILLED_PROMPT_MAX_CHARS,
  buildDistillationPrompt,
  canClaimDistillationLease,
  formatDistilledPromptBlock,
  scrubAndValidatePatches,
  shouldTriggerDistillation,
  type HighLossReviewSample,
} from "./distiller";
import type { CalibrationProfileDoc, DistilledPatch } from "./types";

function makeSample(overrides: Partial<HighLossReviewSample> = {}): HighLossReviewSample {
  return {
    cardId: "card-1",
    modelFamily: "gemini-nano",
    loss: 0.85,
    reviewedAtMs: 1_732_440_500_000,
    phoneKind: "need",
    phoneCategory: "medical",
    phoneUrgency: "normal",
    cloudKind: "need",
    cloudCategory: "medical",
    cloudUrgency: "critical",
    verifiedQuotesFromReasons: ["oxygen concentrator battery low"],
    ...overrides,
  };
}

describe("distiller trigger, lease, prompt builder, and PII scrubber", () => {
  it("triggers distillation only when >= 3 unique high-loss cards follow profile timestamp", () => {
    const profile: CalibrationProfileDoc = {
      modelFamily: "gemini-nano",
      version: 1,
      targetAlpha: 0.05,
      threshold: 0.42,
      sampleCount: 15,
      isWarmStart: false,
      empiricalRisk: 0.04,
      onDeviceCoverage: 0.8,
      criticalRecall: 0.95,
      patches: [],
      updatedAtMs: 1_000_000,
      signerUid: "coord-1",
      signerKey: "k".repeat(44),
      sig: "s".repeat(88),
    };

    const samples: HighLossReviewSample[] = [
      makeSample({ cardId: "c1", reviewedAtMs: 1_100_000, loss: 1.0 }),
      makeSample({ cardId: "c1", reviewedAtMs: 1_200_000, loss: 0.8 }), // duplicate cardId
      makeSample({ cardId: "c2", reviewedAtMs: 1_300_000, loss: 0.49 }), // below 0.50 threshold
      makeSample({ cardId: "c3", reviewedAtMs: 900_000, loss: 1.0 }), // older than profile
      makeSample({
        cardId: "c4",
        modelFamily: "apple-foundation-models",
        reviewedAtMs: 1_400_000,
        loss: 1.0,
      }), // different model family
      makeSample({ cardId: "c5", reviewedAtMs: 1_400_000, loss: 0.5 }),
    ];
    expect(shouldTriggerDistillation(samples, profile)).toBe(false);

    expect(
      shouldTriggerDistillation(
        [...samples, makeSample({ cardId: "c6", reviewedAtMs: 1_500_000, loss: 0.75 })],
        profile,
      ),
    ).toBe(true);
  });

  it("respects 2-minute distillation claim lease", () => {
    expect(canClaimDistillationLease(null, 500_000)).toBe(true);
    expect(canClaimDistillationLease({ state: "done", claimedAt: 499_000 }, 500_000)).toBe(true);
    expect(
      canClaimDistillationLease({ state: "claimed", claimedAt: 450_000 }, 500_000),
    ).toBe(false);
    expect(
      canClaimDistillationLease({ state: "claimed", claimedAt: 300_000 }, 500_000),
    ).toBe(true);
  });

  it("redacts emails, phones, and multi-digit numbers from distillation prompt", () => {
    const prompt = buildDistillationPrompt([
      makeSample({
        verifiedQuotesFromReasons: [
          "call 828-555-0199 or neighbor@example.org at 1422 Pine",
        ],
      }),
    ]);
    expect(prompt).not.toContain("828-555-0199");
    expect(prompt).not.toContain("neighbor@example.org");
    expect(prompt).not.toContain("1422");
    expect(prompt).toContain("[redacted-email]");
    expect(prompt).toContain("[redacted-phone]");
    expect(prompt).toContain("[num]");
  });

  it("rejects author names, leaked 3+ digit numbers, emails, phone numbers, invalid enums, and enforces <= 900 chars", () => {
    const forbiddenNames = ["Elena Rodriguez", "Sam Carter"];
    const sourceTexts = [
      "Elena Rodriguez at 4180 Whitson Ave needs oxygen, call 828-555-0142.",
      "Sam Carter has insulin at 205 Oak St.",
    ];

    const rawCandidates = {
      patches: [
        // Valid clean patch #1
        {
          patternLabel: "Medical devices without power are critical",
          syntheticExampleInput:
            "Neighbor on Cedar Ln needs CPAP battery backup while power is out.",
          expectedKind: "need",
          expectedCategory: "medical",
          expectedUrgency: "critical",
          rationale: "Powered breathing equipment during outage is critical.",
        },
        // Rejected: leaks author token "Elena"
        {
          patternLabel: "Insulin needs cooling",
          syntheticExampleInput: "Elena needs a fridge for insulin tonight.",
          expectedKind: "need",
          expectedCategory: "medical",
          expectedUrgency: "critical",
          rationale: "Refrigerated medicine without electricity is urgent.",
        },
        // Rejected: leaks 3+ digit source number "4180"
        {
          patternLabel: "Oxygen tank depletion",
          syntheticExampleInput: "Resident near 4180 Maple Dr has two hours left on oxygen.",
          expectedKind: "need",
          expectedCategory: "medical",
          expectedUrgency: "critical",
          rationale: "Expiring home oxygen supply requires immediate help.",
        },
        // Rejected: contains email
        {
          patternLabel: "Missing water contact",
          syntheticExampleInput: "Family out of drinking water, reach help@example.com.",
          expectedKind: "need",
          expectedCategory: "water",
          expectedUrgency: "high",
          rationale: "No drinking water is high urgency.",
        },
        // Rejected: contains phone number
        {
          patternLabel: "Phone leak example",
          syntheticExampleInput: "Road washed out near bridge, call 555-234-5678 soon.",
          expectedKind: "info",
          expectedCategory: "transport",
          expectedUrgency: "high",
          rationale: "Road access hazard affects emergency response.",
        },
        // Rejected: invalid enum
        {
          patternLabel: "Invalid urgency test",
          syntheticExampleInput: "Neighbor has extra blankets and canned soup to share.",
          expectedKind: "offer",
          expectedCategory: "supplies",
          expectedUrgency: "super_urgent",
          rationale: "Available supplies should be marked as offers.",
        },
        // Valid clean patch #2
        {
          patternLabel: "Downed live wires are high urgency",
          syntheticExampleInput: "Sparking power line across the creek road near town.",
          expectedKind: "info",
          expectedCategory: "power",
          expectedUrgency: "high",
          rationale: "Live electrical hazards threaten road safety.",
        },
        // Valid clean patch #3
        {
          patternLabel: "Two households in one note split",
          syntheticExampleInput: "Need baby formula on Birch St and offer hot meals on Oak.",
          expectedKind: "need",
          expectedCategory: "food",
          expectedUrgency: "high",
          rationale: "Separate distinct needs and offers across streets.",
        },
        // 4th valid candidate should be capped at 3
        {
          patternLabel: "Fourth valid rule capped",
          syntheticExampleInput: "Flood water rising inside ground floor apartment now.",
          expectedKind: "need",
          expectedCategory: "rescue",
          expectedUrgency: "critical",
          rationale: "Active indoor flooding is immediate danger.",
        },
      ],
    };

    const scrubbed = scrubAndValidatePatches(rawCandidates, forbiddenNames, sourceTexts);
    expect(scrubbed).toHaveLength(3);
    expect(scrubbed.map((p) => p.patternLabel)).toEqual([
      "Medical devices without power are critical",
      "Downed live wires are high urgency",
      "Two households in one note split",
    ]);

    const block = formatDistilledPromptBlock(scrubbed);
    expect(block.length).toBeLessThanOrEqual(DISTILLED_PROMPT_MAX_CHARS);
    expect(block).toContain("Learned triage lessons:");

    // Even max-length patches must never exceed 900 chars in formatted block
    const maxLenPatches: DistilledPatch[] = [0, 1, 2].map((i) => ({
      patternLabel: `Long pattern title ${i} ${"x".repeat(25)}`,
      syntheticExampleInput: `Synthetic emergency example ${i} ${"word ".repeat(21)}end`,
      expectedKind: "need",
      expectedCategory: "medical",
      expectedUrgency: "critical",
      rationale: `Clear factual rationale ${i} ${"y".repeat(55)}`,
    }));
    const gated = scrubAndValidatePatches(maxLenPatches, [], []);
    expect(formatDistilledPromptBlock(gated).length).toBeLessThanOrEqual(
      DISTILLED_PROMPT_MAX_CHARS,
    );
    expect(formatDistilledPromptBlock(maxLenPatches).length).toBeLessThanOrEqual(
      DISTILLED_PROMPT_MAX_CHARS,
    );
  });
});
