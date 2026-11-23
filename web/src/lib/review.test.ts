import { describe, expect, it, vi } from "vitest";
import {
  batchReviewCards,
  canClaimReview,
  compareOpinions,
  processSecondOpinions,
  REVIEW_CLAIM_LEASE_MS,
  type ReviewStore,
} from "./review";
import type { CardDoc, ReviewDoc } from "./types";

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
});
