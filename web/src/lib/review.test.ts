import { describe, expect, it, vi } from "vitest";
import { verifyCalibrationProfileSignature } from "./conformal";
import {
  batchReviewCards,
  canClaimReview,
  compareOpinions,
  processSecondOpinions,
  REVIEW_CLAIM_LEASE_MS,
  runCloudDistillation,
  type CalibrationDistillationStore,
  type ReviewStore,
} from "./review";
import type { CalibrationProfileDoc, CardDoc, ReviewDoc } from "./types";
import { generateEd25519Identity } from "./zeroRadioLending";

function makeCard(overrides: Partial<CardDoc> = {}): CardDoc {
  return {
    id: overrides.id ?? "c1",
    postId: "p1",
    rawText:
      "Dad's oxygen concentrator at 45 Whitson Ave has 3 hours of battery left and we have 4 people here.",
    kind: "need",
    category: "medical",
    urgency: "normal",
    summary: "Needs power for oxygen concentrator",
    peopleCount: 1,
    locationHint: "45 Whitson Ave",
    street: "Whitson Avenue",
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 4100,
    modelVersion: "gemini-nano",
    authorUid: "u1",
    authorName: "Elena",
    clientCreatedAt: 1000,
    createdAtMs: 1000,
    hasPendingWrites: false,
    ...overrides,
  };
}

function createInMemoryReviewStore(initialReviews: ReviewDoc[] = []): {
  store: ReviewStore;
  reviewsMap: Map<string, ReviewDoc>;
} {
  const reviewsMap = new Map<string, ReviewDoc>(
    initialReviews.map((r) => [r.cardId, { ...r }]),
  );

  const store: ReviewStore = {
    async tryClaim(_boardId, cardId, clientId, nowMs, leaseMs) {
      const existing = reviewsMap.get(cardId);
      if (!canClaimReview(existing, nowMs, leaseMs)) {
        return false;
      }
      const nextAttempts =
        existing?.state === "failed"
          ? Math.min(2, (existing.attempts ?? 1) + 1)
          : (existing?.attempts ?? 1);
      reviewsMap.set(cardId, {
        cardId,
        state: "claimed",
        claimedBy: clientId,
        claimedAt: nowMs,
        attempts: nextAttempts,
        model: null,
        agreed: [],
        changes: [],
        reviewedAt: null,
        outcome: null,
      });
      return true;
    },

    async completeReview(_boardId, cardId, payload) {
      const existing = reviewsMap.get(cardId);
      reviewsMap.set(cardId, {
        cardId,
        state: "done",
        claimedBy: existing?.claimedBy ?? "client",
        claimedAt: existing?.claimedAt ?? 0,
        attempts: existing?.attempts ?? 1,
        model: payload.model,
        agreed: payload.agreed,
        changes: payload.changes,
        reviewedAt: payload.reviewedAt,
        outcome: null,
      });
    },

    async failReview(_boardId, cardId, clientId) {
      const existing = reviewsMap.get(cardId);
      if (existing && existing.state === "claimed" && existing.claimedBy === clientId) {
        reviewsMap.set(cardId, {
          ...existing,
          state: "failed",
        });
      }
    },
  };

  return { store, reviewsMap };
}

describe("compareOpinions", () => {
  const knownStreets = ["Whitson Avenue", "Park Street", "Bee Tree Road"];

  it("reports all 5 fields agreed when cloud matches phone", () => {
    const card = makeCard({
      kind: "need",
      category: "medical",
      urgency: "critical",
      peopleCount: 4,
      street: "Whitson Avenue",
    });
    const res = compareOpinions(
      card,
      {
        id: card.id,
        kind: "need",
        category: "medical",
        urgency: "critical",
        peopleCount: 4,
        street: "Whitson Avenue",
        reasons: [{ field: "urgency", quote: "3 hours of battery left" }],
      },
      knownStreets,
    );

    expect(res).toEqual({
      agreed: ["kind", "category", "urgency", "peopleCount", "street"],
      changes: [],
    });
  });

  it("detects changes across kind, category, urgency, peopleCount, and street when each has a verified quote", () => {
    const card = makeCard({
      rawText:
        "Can share generator power at 45 Whitson Ave for 4 people, 3 hours of battery left.",
      kind: "need",
      category: "medical",
      urgency: "normal",
      peopleCount: 1,
      street: "Park Street",
    });

    const res = compareOpinions(
      card,
      {
        id: card.id,
        kind: "offer",
        category: "power",
        urgency: "critical",
        peopleCount: 4,
        street: "Whitson Avenue",
        reasons: [
          { field: "kind", quote: "Can share generator power" },
          { field: "category", quote: "generator power" },
          { field: "urgency", quote: "3 hours of battery left" },
          { field: "peopleCount", quote: "4 people" },
          { field: "street", quote: "45 Whitson Ave" },
        ],
      },
      knownStreets,
    );

    expect(res.agreed).toEqual([]);
    expect(res.changes).toEqual([
      { field: "kind", phone: "need", cloud: "offer", quote: "Can share generator power" },
      { field: "category", phone: "medical", cloud: "power", quote: "generator power" },
      {
        field: "urgency",
        phone: "normal",
        cloud: "critical",
        quote: "3 hours of battery left",
      },
      { field: "peopleCount", phone: 1, cloud: 4, quote: "4 people" },
      {
        field: "street",
        phone: "Park Street",
        cloud: "Whitson Avenue",
        quote: "45 Whitson Ave",
      },
    ]);
  });

  it("enforces the street-list rule: street change counts only if both values are in streetNames", () => {
    const cardWithNullStreet = makeCard({ street: null });
    const resFromNull = compareOpinions(
      cardWithNullStreet,
      {
        id: cardWithNullStreet.id,
        kind: "need",
        category: "medical",
        urgency: "normal",
        peopleCount: 1,
        street: "Whitson Avenue",
        reasons: [{ field: "street", quote: "45 Whitson Ave" }],
      },
      knownStreets,
    );
    expect(resFromNull.changes).toEqual([]);
    expect(resFromNull.agreed).toContain("street");

    const cardWithUnknownStreet = makeCard({ street: "Unlisted Lane" });
    const resFromUnknown = compareOpinions(
      cardWithUnknownStreet,
      {
        id: cardWithUnknownStreet.id,
        kind: "need",
        category: "medical",
        urgency: "normal",
        peopleCount: 1,
        street: "Whitson Avenue",
        reasons: [{ field: "street", quote: "45 Whitson Ave" }],
      },
      knownStreets,
    );
    expect(resFromUnknown.changes).toEqual([]);
    expect(resFromUnknown.agreed).toContain("street");
  });

  it("enforces the peopleCount ±1 rule: counts only when both are numbers and differ by more than 1", () => {
    const card = makeCard({ peopleCount: 3 });

    // Differ by 1 (3 vs 4) -> not a change
    const diffByOne = compareOpinions(
      card,
      {
        id: card.id,
        kind: "need",
        category: "medical",
        urgency: "normal",
        peopleCount: 4,
        street: "Whitson Avenue",
        reasons: [{ field: "peopleCount", quote: "4 people" }],
      },
      knownStreets,
    );
    expect(diffByOne.changes).toEqual([]);
    expect(diffByOne.agreed).toContain("peopleCount");

    // One is null (null vs 4) -> not a change
    const cardNullPeople = makeCard({ peopleCount: null });
    const fromNull = compareOpinions(
      cardNullPeople,
      {
        id: cardNullPeople.id,
        kind: "need",
        category: "medical",
        urgency: "normal",
        peopleCount: 4,
        street: "Whitson Avenue",
        reasons: [{ field: "peopleCount", quote: "4 people" }],
      },
      knownStreets,
    );
    expect(fromNull.changes).toEqual([]);
    expect(fromNull.agreed).toContain("peopleCount");
  });

  it("drops quoteless or fabricated-quote changes so they are never shown", () => {
    const card = makeCard({ urgency: "normal", category: "medical" });
    const res = compareOpinions(
      card,
      {
        id: card.id,
        kind: "need",
        category: "power",
        urgency: "critical",
        peopleCount: 1,
        street: "Whitson Avenue",
        reasons: [
          // Fabricated quote not present in rawText
          { field: "urgency", quote: "running out of oxygen immediately" },
          // Missing reason for category
        ],
      },
      knownStreets,
    );

    expect(res.changes).toEqual([]);
    expect(res.agreed).toEqual(["kind", "peopleCount", "street"]);
  });
});

describe("batchReviewCards & canClaimReview", () => {
  it("batches up to 10 cards per cloud call", () => {
    const items = Array.from({ length: 23 }, (_, i) => i + 1);
    const batches = batchReviewCards(items, 10);
    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(10);
    expect(batches[1]).toHaveLength(10);
    expect(batches[2]).toHaveLength(3);
  });

  it("enforces the 2-minute claim takeover age and single retry on failed reviews", () => {
    const claimedAt = 50_000;
    const activeClaim: ReviewDoc = {
      cardId: "c1",
      state: "claimed",
      claimedBy: "tab-A",
      claimedAt,
      attempts: 1,
      model: null,
      agreed: [],
      changes: [],
      reviewedAt: null,
      outcome: null,
    };

    // At exactly 2 minutes (120,000 ms), not yet older than 2 minutes
    expect(canClaimReview(activeClaim, claimedAt + REVIEW_CLAIM_LEASE_MS)).toBe(false);
    // Older than 2 minutes (120,001 ms) -> can be taken over
    expect(canClaimReview(activeClaim, claimedAt + REVIEW_CLAIM_LEASE_MS + 1)).toBe(true);

    // Done review cannot be claimed
    expect(
      canClaimReview({ ...activeClaim, state: "done" }, claimedAt + 999_999),
    ).toBe(false);

    // Failed once (attempts: 1) -> can be retried once
    expect(
      canClaimReview({ ...activeClaim, state: "failed", attempts: 1 }, claimedAt + 1000),
    ).toBe(true);
    // Failed twice (attempts: 2) -> left alone
    expect(
      canClaimReview({ ...activeClaim, state: "failed", attempts: 2 }, claimedAt + 1000),
    ).toBe(false);
  });

  it("claims before calling, skips cloud-sorted cards, and prevents duplicate work across two tabs", async () => {
    const onDeviceCard = makeCard({ id: "c-device", aiSource: "on_device" });
    const cloudCard = makeCard({ id: "c-cloud", aiSource: "cloud" });
    const { store, reviewsMap } = createInMemoryReviewStore();

    const runCloudBatch = vi.fn(async () => ({
      text: JSON.stringify({
        items: [
          {
            id: "c-device",
            kind: "need",
            category: "medical",
            urgency: "critical",
            peopleCount: 1,
            street: "Whitson Avenue",
            reasons: [{ field: "urgency", quote: "3 hours of battery left" }],
          },
        ],
      }),
      model: "gemini-3.5-flash-lite",
      latencyMs: 920,
    }));

    const [resA, resB] = await Promise.all([
      processSecondOpinions({
        boardId: "swannanoa-demo",
        cards: [onDeviceCard, cloudCard],
        reviewsByCardId: reviewsMap,
        streetNames: ["Whitson Avenue"],
        clientId: "tab-A",
        store,
        runCloudBatch,
        now: () => 10_000,
      }),
      processSecondOpinions({
        boardId: "swannanoa-demo",
        cards: [onDeviceCard, cloudCard],
        reviewsByCardId: reviewsMap,
        streetNames: ["Whitson Avenue"],
        clientId: "tab-B",
        store,
        runCloudBatch,
        now: () => 10_000,
      }),
    ]);

    expect(resA.claimed + resB.claimed).toBe(1);
    expect(resA.completed + resB.completed).toBe(1);
    expect(runCloudBatch).toHaveBeenCalledTimes(1);

    const saved = reviewsMap.get("c-device");
    expect(saved?.state).toBe("done");
    expect(saved?.model).toBe("gemini-3.5-flash-lite");
    expect(saved?.changes).toEqual([
      {
        field: "urgency",
        phone: "normal",
        cloud: "critical",
        quote: "3 hours of battery left",
      },
    ]);
    expect(reviewsMap.has("c-cloud")).toBe(false);
  });

  it("prioritizes needsSecondCheck and earliest deadlineAtMs first in processSecondOpinions (Synergy 11+13)", async () => {
    const nowMs = 1_732_500_000_000;
    const newerNormal = makeCard({
      id: "c-normal-newer",
      aiSource: "on_device",
      urgency: "normal",
      clientCreatedAt: nowMs - 10_000,
    });
    const flaggedWithSoonDeadline = makeCard({
      id: "c-flagged-urgent",
      aiSource: "on_device",
      urgency: "normal",
      needsSecondCheck: true,
      clientCreatedAt: nowMs - 100_000,
      deadline: {
        hoursRemaining: 1.5,
        deadlineAtMs: nowMs + 5_400_000,
        resourceLabel: "oxygen",
        quote: "90 mins left on tank",
      },
    });
    const flaggedLaterDeadline = makeCard({
      id: "c-flagged-later",
      aiSource: "on_device",
      urgency: "normal",
      needsSecondCheck: true,
      clientCreatedAt: nowMs - 50_000,
      deadline: {
        hoursRemaining: 12,
        deadlineAtMs: nowMs + 43_200_000,
        resourceLabel: "generator",
        quote: "12 hours of fuel left",
      },
    });

    const { store, reviewsMap } = createInMemoryReviewStore();
    const seenOrder: string[] = [];
    const trackedStore: ReviewStore = {
      async tryClaim(bId, cId, clId, tNow, lease) {
        seenOrder.push(cId);
        return store.tryClaim(bId, cId, clId, tNow, lease);
      },
      completeReview: store.completeReview,
      failReview: store.failReview,
    };
    const runCloudBatch = vi.fn(async (prompt: string) => {
      const matchedIds = Array.from(reviewsMap.keys()).filter((id) => prompt.includes(id));
      const allCards = [newerNormal, flaggedLaterDeadline, flaggedWithSoonDeadline];
      return {
        text: JSON.stringify({
          items: matchedIds.map((id) => {
            const c = allCards.find((item) => item.id === id)!;
            return {
              id: c.id,
              kind: c.kind,
              category: c.category,
              urgency: c.urgency,
              peopleCount: c.peopleCount,
              street: c.street,
              reasons: [],
            };
          }),
        }),
        model: "gemini-3.5-flash-lite",
        latencyMs: 300,
      };
    });

    await processSecondOpinions({
      boardId: "swannanoa-demo",
      cards: [newerNormal, flaggedLaterDeadline, flaggedWithSoonDeadline],
      reviewsByCardId: new Map(),
      streetNames: ["Whitson Avenue"],
      clientId: "tab-A",
      store: trackedStore,
      runCloudBatch,
      now: () => nowMs,
    });

    expect(seenOrder).toEqual([
      "c-flagged-urgent",
      "c-flagged-later",
      "c-normal-newer",
    ]);
  });

  it("calibrates, runs distillation batch, signs, and saves CalibrationProfileDoc in runCloudDistillation", async () => {
    const identity = await generateEd25519Identity();
    const cards: CardDoc[] = [0, 1, 2].map((idx) =>
      makeCard({
        id: `c-hl-${idx}`,
        authorName: "Elena",
        rawText: "Back-up ventilator battery almost depleted near bridge on Whitson Ave",
        kind: "need",
        category: "medical",
        urgency: "normal",
        conformalScore: 0.78,
        clientCreatedAt: 1000 + idx,
      }),
    );

    const reviews = new Map<string, ReviewDoc>(
      cards.map((c, idx) => [
        c.id,
        {
          cardId: c.id,
          state: "done",
          claimedBy: "tab-A",
          claimedAt: 2000 + idx,
          attempts: 1,
          model: "gemini-3.5-flash-lite",
          agreed: ["kind", "category"],
          reviewedAt: 5000 + idx,
          reviewedAtMs: 5000 + idx,
          outcome: null,
          changes: [
            {
              field: "urgency",
              phone: "normal",
              cloud: "critical",
              quote: "battery almost depleted",
            },
          ],
        },
      ]),
    );

    let savedProfile: CalibrationProfileDoc | null = null;
    let claimDone = false;
    const calStore: CalibrationDistillationStore = {
      async tryClaim() {
        return true;
      },
      async completeClaim(_b, _f, _u, state) {
        if (state === "done") claimDone = true;
      },
      async saveProfile(_b, profile) {
        savedProfile = profile;
      },
    };

    const runDistillBatch = vi.fn(async () => ({
      text: JSON.stringify({
        patches: [
          {
            patternLabel: "Depleted medical battery is critical",
            syntheticExampleInput: "Medical device backup battery has less than two hours left",
            expectedKind: "need",
            expectedCategory: "medical",
            expectedUrgency: "critical",
            rationale: "Running out of power for life-sustaining equipment is critical.",
          },
        ],
      }),
      model: "gemini-3.5-flash-lite",
      latencyMs: 510,
    }));

    const out = await runCloudDistillation({
      boardId: "swannanoa-demo",
      modelFamily: "gemini-nano",
      cards,
      reviewsByCardId: reviews,
      currentProfile: null,
      signerUid: "u-coord",
      identity,
      store: calStore,
      runDistillBatch,
      now: () => 50_000,
    });

    expect(out).not.toBeNull();
    expect(savedProfile).not.toBeNull();
    expect(claimDone).toBe(true);
    expect(runDistillBatch).toHaveBeenCalledTimes(1);
    expect(out?.version).toBe(1);
    expect(out?.patches).toHaveLength(1);
    const verified = await verifyCalibrationProfileSignature(out!);
    expect(verified).toBe("verified");
  });
});
