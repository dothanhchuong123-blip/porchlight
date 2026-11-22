import { describe, expect, it } from "vitest";
import {
  computeBrief,
  computeMapHeaderStatus,
  getCardProvenance,
  groupByStreet,
  humanizeRouteCode,
  NO_STREET_LABEL,
  streetOf,
} from "./display";
import type { CardDoc, PostDoc } from "./types";

function makeCard(overrides: Partial<CardDoc> = {}): CardDoc {
  return {
    id: overrides.id ?? "c1",
    postId: "p1",
    rawText: "Sample note",
    kind: "need",
    category: "water",
    urgency: "normal",
    summary: "Need drinking water",
    peopleCount: null,
    locationHint: null,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "On-device model ready",
    fallbackReason: null,
    latencyMs: 3800,
    modelVersion: "gemini-nano",
    authorUid: "u1",
    authorName: "Dana",
    clientCreatedAt: 1000,
    createdAtMs: 1000,
    hasPendingWrites: false,
    ...overrides,
  };
}

function makePending(overrides: Partial<PostDoc> = {}): PostDoc {
  return {
    id: overrides.id ?? "p-pending",
    rawText: "Need a charger",
    authorUid: "u1",
    authorName: "Sam",
    aiSource: "pending",
    routeCode: "offline_queued",
    routeReason: "Offline — queued for cloud",
    fallbackReason: null,
    latencyMs: null,
    modelVersion: null,
    cardCount: 0,
    claimedBy: null,
    claimedAt: null,
    clientCreatedAt: 900,
    createdAtMs: 900,
    hasPendingWrites: false,
    ...overrides,
  };
}

describe("streetOf", () => {
  it("strips leading house numbers", () => {
    expect(streetOf("14 Oak St")).toBe("Oak St");
    expect(streetOf("No. 30 Elm Rd")).toBe("Elm Rd");
  });

  it("strips trailing near/by/at clauses", () => {
    expect(streetOf("Elm Rd near the church")).toBe("Elm Rd");
    expect(streetOf("205 Cedar Ln by the bridge")).toBe("Cedar Ln");
    expect(streetOf("birch ct at the cul-de-sac")).toBe("Birch Ct");
  });

  it("keeps text before the first comma and normalizes to Title Case", () => {
    expect(streetOf("elm rd, across from the firehouse")).toBe("Elm Rd");
    expect(streetOf("PINE AVE")).toBe("Pine Ave");
  });

  it("returns No street given for empty, null, or number-only hints", () => {
    expect(streetOf(null)).toBe(NO_STREET_LABEL);
    expect(streetOf("")).toBe(NO_STREET_LABEL);
    expect(streetOf("   ")).toBe(NO_STREET_LABEL);
  });
});

describe("groupByStreet", () => {
  it("groups streets case-insensitively and sorts No street given last", () => {
    const cards = [
      makeCard({ id: "c1", locationHint: "oak st", urgency: "normal", clientCreatedAt: 2000 }),
      makeCard({ id: "c2", locationHint: "14 Oak St", urgency: "high", clientCreatedAt: 1000 }),
      makeCard({ id: "c3", locationHint: "Elm Rd near the church", urgency: "critical", clientCreatedAt: 500 }),
      makeCard({ id: "c4", locationHint: null, urgency: "critical", clientCreatedAt: 3000 }),
    ];
    const groups = groupByStreet(cards, [makePending()]);

    expect(groups.map((g) => g.street)).toEqual(["Elm Rd", "Oak St", NO_STREET_LABEL]);
    expect(groups[1].cards.map((c) => c.id)).toEqual(["c2", "c1"]);
    expect(groups[2].pendingPosts).toHaveLength(1);
  });
});

describe("humanizeRouteCode & computeBrief", () => {
  it("maps route codes to plain resident-friendly explanations", () => {
    expect(humanizeRouteCode("on_device_ready")).toBe("On-device model was ready");
    expect(humanizeRouteCode("cloud_retry_invalid_output")).toBe(
      "Phone's answer didn't check out, so we asked the cloud",
    );
    expect(humanizeRouteCode("offline_queued")).toBe(
      "No signal and no offline sorting, so it was saved and sorted later",
    );
  });

  it("summarizes critical needs and matching offers in the brief", () => {
    const cards = [
      makeCard({
        id: "n1",
        kind: "need",
        category: "power",
        urgency: "critical",
        summary: "Insulin needs cold storage",
        locationHint: "Elm Rd",
      }),
      makeCard({
        id: "o1",
        kind: "offer",
        category: "power",
        urgency: "normal",
        summary: "Generator available",
        locationHint: "14 Oak St",
      }),
    ];
    const brief = computeBrief(cards);
    expect(brief).toEqual({
      lead: "1 critical need.",
      text: "Insulin needs cold storage. A power offer is on Oak St.",
    });
  });
});

describe("getCardProvenance", () => {
  const card = { aiSource: "on_device" as const, routeCode: "on_device_ready" as const, latencyMs: 4300, authorUid: "a" };
  it("says 'your phone' to the author", () => {
    expect(getCardProvenance(card, "a")).toBe("sorted on your phone in 4.3s");
  });
  it("says 'their phone' to everyone else", () => {
    expect(getCardProvenance(card, "b")).toBe("sorted on their phone in 4.3s");
    expect(getCardProvenance(card, null)).toBe("sorted on their phone in 4.3s");
  });
});

describe("computeMapHeaderStatus", () => {
  it("formats empty board message", () => {
    expect(computeMapHeaderStatus({ cards: [], unplacedCount: 0 })).toEqual({
      lead: "",
      rest: "No posts yet. Post a need or an offer to light up your house.",
    });
  });

  it("formats needs, critical count, offers, sync time, and unplaced count", () => {
    const cards = [
      makeCard({ id: "n1", kind: "need", urgency: "critical" }),
      makeCard({ id: "n2", kind: "need", urgency: "normal" }),
      makeCard({ id: "o1", kind: "offer" }),
      makeCard({ id: "o2", kind: "offer" }),
      makeCard({ id: "o3", kind: "offer" }),
    ];
    expect(
      computeMapHeaderStatus({ cards, unplacedCount: 2, lastSyncedLabel: "2 min ago" }),
    ).toEqual({
      lead: "2 houses asking for help, 1 critical.",
      rest: "3 offering. Last synced 2 min ago. 2 posts without a street.",
    });
  });

  it("formats board with no open needs", () => {
    const cards = [makeCard({ id: "o1", kind: "offer" })];
    expect(computeMapHeaderStatus({ cards, unplacedCount: 0 })).toEqual({
      lead: "No one is asking for help right now.",
      rest: "1 offering.",
    });
  });
});
