import { describe, expect, it } from "vitest";
import {
  buildChainOfHands,
  computeBoardTally,
  formatBorrowedSortLine,
  formatCardSourceTag,
  formatCarriedBy,
  formatDisplayPlaceLabel,
  formatDisplayRawText,
  formatPlace,
  formatSortResultBanner,
  computeBrief,
  computeMapHeaderStatus,
  computeReviewTally,
  foldDuplicates,
  formatGroupCounts,
  formatPlaceLabel,
  formatReviewListLine,
  getCardProvenance,
  getCardProvenanceParts,
  groupByStreet,
  humanizeRouteCode,
  NO_STREET_LABEL,
  selectRowFootnote,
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
    expect(humanizeRouteCode("on_device_ready")).toBe("On-device sorting was ready");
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
    expect(getCardProvenance(card, "a")).toBe("sorted on this phone in 4.3 s");
  });
  it("says 'their phone' to everyone else", () => {
    expect(getCardProvenance(card, "b")).toBe("sorted on their phone in 4.3 s");
    expect(getCardProvenance(card, null)).toBe("sorted on their phone in 4.3 s");
  });
  it("reads 'sorted on their phone, corrected by the cloud' after an accepted review", () => {
    expect(getCardProvenance(card, "a", "accepted")).toBe(
      "sorted on this phone, corrected by the cloud",
    );
    expect(getCardProvenance(card, "b", "accepted")).toBe(
      "sorted on their phone, corrected by the cloud",
    );
    expect(getCardProvenanceParts(card, "a", "accepted")).toEqual([
      { text: "sorted on this phone", onDevice: true },
      { text: ", corrected by the cloud", onDevice: false },
    ]);
  });

  it("keeps existing wording for typed notes across cloud and queued combinations", () => {
    const cloudCard = {
      aiSource: "cloud" as const,
      routeCode: "on_device_unavailable" as const,
      latencyMs: 1200,
      authorUid: "a",
      authorName: "Ray",
    };
    const queuedCard = {
      ...cloudCard,
      routeCode: "offline_queued" as const,
    };
    const retryCard = {
      ...cloudCard,
      routeCode: "cloud_retry_invalid_output" as const,
    };

    expect(getCardProvenance(cloudCard, "a", null, { inputKind: "typed", readBy: null })).toBe(
      "sorted in the cloud",
    );
    expect(getCardProvenanceParts(cloudCard, "a", null, { inputKind: "typed" })).toEqual([
      { text: "sorted in the cloud", onDevice: false },
    ]);
    expect(getCardProvenance(queuedCard, "a", null, { inputKind: "typed" })).toBe(
      "saved offline, sorted in the cloud later",
    );
    expect(getCardProvenance(retryCard, "a", null, { inputKind: "typed" })).toBe(
      "sorted in the cloud (retry)",
    );
  });

  it("formats photo provenance and amber flags for every readBy × aiSource combination", () => {
    const onDeviceSort = {
      aiSource: "on_device" as const,
      routeCode: "on_device_ready" as const,
      latencyMs: 4100,
      authorUid: "ray-uid",
      authorName: "Ray",
    };
    const cloudSort = {
      aiSource: "cloud" as const,
      routeCode: "on_device_unavailable" as const,
      latencyMs: 1400,
      authorUid: "ray-uid",
      authorName: "Ray",
    };
    const queuedSort = {
      ...cloudSort,
      routeCode: "offline_queued" as const,
    };

    // photo + readBy: on_device + aiSource: on_device
    expect(
      getCardProvenanceParts(onDeviceSort, "other-uid", null, {
        inputKind: "photo",
        readBy: "on_device",
      }),
    ).toEqual([{ text: "read from a photo and sorted on Ray's phone", onDevice: true }]);
    expect(
      getCardProvenanceParts(onDeviceSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: "on_device",
      }),
    ).toEqual([{ text: "read from a photo and sorted on this phone", onDevice: true }]);

    // photo + readBy: on_device + aiSource: cloud (amber on first half only)
    expect(
      getCardProvenanceParts(cloudSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: "on_device",
      }),
    ).toEqual([
      { text: "read from a photo on this phone", onDevice: true },
      { text: ", sorted in the cloud", onDevice: false },
    ]);
    expect(
      getCardProvenanceParts(queuedSort, "other-uid", null, {
        inputKind: "photo",
        readBy: "on_device",
      }),
    ).toEqual([
      { text: "read from a photo on Ray's phone", onDevice: true },
      { text: ", saved offline and sorted in the cloud later", onDevice: false },
    ]);

    // photo + readBy: cloud + aiSource: on_device (amber on second half only)
    expect(
      getCardProvenanceParts(onDeviceSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: "cloud",
      }),
    ).toEqual([
      { text: "read from a photo in the cloud, ", onDevice: false },
      { text: "sorted on this phone", onDevice: true },
    ]);
    expect(
      getCardProvenanceParts(onDeviceSort, "other-uid", "accepted", {
        inputKind: "photo",
        readBy: "cloud",
      }),
    ).toEqual([
      { text: "read from a photo in the cloud, ", onDevice: false },
      { text: "sorted on Ray's phone", onDevice: true },
      { text: ", corrected by the cloud", onDevice: false },
    ]);

    // photo + readBy: cloud + aiSource: cloud (zero amber)
    expect(
      getCardProvenanceParts(cloudSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: "cloud",
      }),
    ).toEqual([{ text: "read from a photo and sorted in the cloud", onDevice: false }]);
    expect(
      getCardProvenanceParts(queuedSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: "cloud",
      }),
    ).toEqual([
      {
        text: "read from a photo in the cloud, saved offline and sorted in the cloud later",
        onDevice: false,
      },
    ]);

    // photo + readBy: null + aiSource: on_device / cloud
    expect(
      getCardProvenanceParts(onDeviceSort, "other-uid", null, {
        inputKind: "photo",
        readBy: null,
      }),
    ).toEqual([
      { text: "from a photo, ", onDevice: false },
      { text: "sorted on Ray's phone", onDevice: true },
    ]);
    expect(
      getCardProvenanceParts(cloudSort, "ray-uid", null, {
        inputKind: "photo",
        readBy: null,
      }),
    ).toEqual([{ text: "from a photo, sorted in the cloud", onDevice: false }]);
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

describe("foldDuplicates & duplicate-aware counts", () => {
  it("folds duplicate cards into an existing open original and sorts extra reports newest first", () => {
    const original = makeCard({ id: "orig", summary: "Need water", clientCreatedAt: 1000 });
    const dup1 = makeCard({
      id: "dup1",
      duplicateOf: "orig",
      authorName: "Ann",
      rawText: "We also need water on Whitson",
      clientCreatedAt: 2000,
    });
    const dup2 = makeCard({
      id: "dup2",
      duplicateOf: "orig",
      authorName: "Ben",
      rawText: "Out of drinking water at 210 Whitson",
      clientCreatedAt: 3000,
    });

    const { visible, reportsByCardId } = foldDuplicates([original, dup1, dup2]);
    expect(visible.map((c) => c.id)).toEqual(["orig"]);
    expect(reportsByCardId.get("orig")?.map((c) => c.id)).toEqual(["dup2", "dup1"]);
  });

  it("shows the duplicate on its own again when the original is gone (deleted)", () => {
    const dup = makeCard({ id: "dup1", duplicateOf: "missing-id" });
    const { visible, reportsByCardId } = foldDuplicates([dup]);
    expect(visible.map((c) => c.id)).toEqual(["dup1"]);
    expect(reportsByCardId.size).toBe(0);
  });

  it("shows the duplicate on its own again when the original is resolved", () => {
    const resolvedOrig = makeCard({ id: "orig", status: "resolved" });
    const dup = makeCard({ id: "dup1", duplicateOf: "orig", status: "open" });
    const { visible, reportsByCardId } = foldDuplicates([resolvedOrig, dup]);
    expect(visible.map((c) => c.id)).toEqual(["orig", "dup1"]);
    expect(reportsByCardId.size).toBe(0);
  });

  it("leaves folded duplicates out of groupByStreet, formatGroupCounts, computeBrief, and computeMapHeaderStatus", () => {
    const orig = makeCard({
      id: "orig",
      kind: "need",
      category: "water",
      urgency: "critical",
      summary: "Need drinking water for 2 families",
      locationHint: "210 Whitson Ave",
    });
    const dup = makeCard({
      id: "dup1",
      duplicateOf: "orig",
      kind: "need",
      category: "water",
      urgency: "critical",
      summary: "Also out of water at 210 Whitson Ave",
      locationHint: "210 Whitson Ave",
    });
    const offer = makeCard({
      id: "off1",
      kind: "offer",
      category: "water",
      urgency: "normal",
      summary: "Bottled water available",
      locationHint: "14 Whitson Ave",
    });
    const all = [orig, dup, offer];

    const groups = groupByStreet(all);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.cards.map((c) => c.id)).toEqual(["orig", "off1"]);
    expect(formatGroupCounts(all, 0)).toBe("1 need · 1 offer");

    const brief = computeBrief(all);
    expect(brief).toEqual({
      lead: "1 critical need.",
      text: "Need drinking water for 2 families. A water offer is on Whitson Ave.",
    });

    const header = computeMapHeaderStatus({ cards: all, unplacedCount: 0 });
    expect(header).toEqual({
      lead: "1 house asking for help, 1 critical.",
      rest: "1 offering.",
    });
  });
});

describe("computeReviewTally & formatReviewListLine", () => {
  it("returns null when there are no done reviews", () => {
    expect(computeReviewTally([])).toBeNull();
    expect(
      computeReviewTally([
        { state: "claimed", changes: [] },
        { state: "failed", changes: [] },
      ]),
    ).toBeNull();
  });

  it("counts only done reviews and formats the tally sentence", () => {
    const reviews = [
      { state: "done" as const, changes: [] },
      { state: "done" as const, changes: [] },
      { state: "done" as const, changes: [] },
      { state: "done" as const, changes: [] },
      { state: "done" as const, changes: [] },
      { state: "done" as const, changes: [] },
      {
        state: "done" as const,
        changes: [
          {
            field: "urgency" as const,
            phone: "normal",
            cloud: "critical",
            quote: "3 hours of battery left",
          },
        ],
      },
      { state: "claimed" as const, changes: [] },
    ];
    expect(computeReviewTally(reviews)).toBe(
      "Cloud checked 7 phone sortings: agreed on 6.",
    );
  });

  it("formats list review line for agreement, critical suggestion, and hides claimed", () => {
    expect(
      formatReviewListLine({ state: "claimed", changes: [], outcome: null }),
    ).toBeNull();

    expect(
      formatReviewListLine({ state: "done", changes: [], outcome: null }),
    ).toEqual({
      text: "The cloud agrees",
      isCritical: false,
    });

    expect(
      formatReviewListLine({
        state: "done",
        changes: [
          {
            field: "urgency",
            phone: "normal",
            cloud: "critical",
            quote: "3 hours of battery left",
          },
        ],
        outcome: null,
      }),
    ).toEqual({
      text: "The cloud took a second look and thinks this is more urgent:",
      quote: "3 hours of battery left",
      isCritical: true,
    });
  });
});

describe("formatPlaceLabel", () => {
  it("formats street-only placements honestly", () => {
    expect(
      formatPlaceLabel(
        { locationHint: "Bee Tree Rd by the bridge", street: "Bee Tree Road" },
        { kind: "street", streetId: "st-bee-tree", from: 100, to: 300 },
        "Bee Tree Road",
      ),
    ).toBe("Somewhere on Bee Tree Road");
  });

  it("formats estimated house placements as approximate location", () => {
    expect(
      formatPlaceLabel(
        { locationHint: "112 Whitson Ave", street: "Whitson Avenue" },
        { kind: "house", buildingId: "b-1", precision: "estimated" },
        "Whitson Avenue",
      ),
    ).toBe("112 Whitson Ave · approximate location");
  });

  it("formats gps placements without locationHint as Near street (GPS)", () => {
    expect(
      formatPlaceLabel(
        { locationHint: null, street: null },
        { kind: "house", buildingId: "b-2", precision: "gps" },
        "Park Street",
      ),
    ).toBe("Near Park Street (GPS)");
    expect(
      formatPlaceLabel(
        { locationHint: null, street: null },
        { kind: "house", buildingId: "b-2", precision: "gps" },
        null,
      ),
    ).toBe("GPS location");
  });

  it("formats address placements using locationHint or street", () => {
    expect(
      formatPlaceLabel(
        { locationHint: "100 Whitson Ave", street: "Whitson Avenue" },
        { kind: "house", buildingId: "b-3", precision: "address" },
        "Whitson Avenue",
      ),
    ).toBe("100 Whitson Ave");
  });

  it("formats unplaced or null placement with locationHint fallback or No street given", () => {
    expect(
      formatPlaceLabel(
        { locationHint: "near the post office", street: null },
        { kind: "unplaced" },
        null,
      ),
    ).toBe("near the post office");
    expect(formatPlaceLabel({ locationHint: null, street: null }, null, null)).toBe(
      NO_STREET_LABEL,
    );
  });
});

describe("computeBoardTally", () => {
  it("counts unresolved needs as lit porches, folding duplicate reports", () => {
    const cards = [
      makeCard({ id: "a", kind: "need", urgency: "critical", status: "open" }),
      makeCard({ id: "b", kind: "need", urgency: "critical", status: "matched" }),
      makeCard({ id: "c", kind: "need", urgency: "normal", status: "resolved" }),
      makeCard({ id: "d", kind: "need", urgency: "high", status: "open", duplicateOf: "a" }),
      makeCard({ id: "e", kind: "offer", urgency: "normal", status: "open" }),
      makeCard({ id: "f", kind: "offer", urgency: "normal", status: "resolved" }),
      makeCard({ id: "g", kind: "info", urgency: "high", status: "open" }),
    ];
    expect(computeBoardTally(cards)).toEqual({ litPorches: 2, needHelpNow: 2, canShare: 1 });
  });

  it("shows a duplicate on its own once its original is resolved", () => {
    const cards = [
      makeCard({ id: "a", kind: "need", status: "resolved" }),
      makeCard({ id: "d", kind: "need", status: "open", duplicateOf: "a" }),
    ];
    expect(computeBoardTally(cards).litPorches).toBe(1);
  });
});

describe("formatPlace", () => {
  it("joins the house number from the note with the official street", () => {
    expect(formatPlace("100 whitson", "Whitson Avenue")).toBe("100 Whitson Avenue");
    expect(formatPlace("the road by the creek", "Bee Tree Road")).toBe("Bee Tree Road");
  });
  it("falls back to the neighbor's words when no street matched", () => {
    expect(formatPlace("near the church", null)).toBe("near the church");
    expect(formatPlace(null, null)).toBeNull();
  });
});

describe("formatCarriedBy", () => {
  it("returns null when relayedBy is absent or matches the author", () => {
    expect(formatCarriedBy({ authorUid: "u-ray" })).toBeNull();
    expect(
      formatCarriedBy({ authorUid: "u-ray", relayedBy: null, relayedByName: null }),
    ).toBeNull();
    expect(
      formatCarriedBy({ authorUid: "u-ray", relayedBy: "u-ray", relayedByName: "Ray" }),
    ).toBeNull();
  });

  it("formats relayer display name when relayed by another neighbor", () => {
    expect(
      formatCarriedBy({ authorUid: "u-ray", relayedBy: "u-ana", relayedByName: "Ana" }),
    ).toBe("Carried by Ana's phone");
    expect(
      formatCarriedBy({ authorUid: "u-ray", relayedBy: "u-ana", relayedByName: null }),
    ).toBe("Carried by a neighbor's phone");
  });
});

describe("neighbor compute lending provenance & route labels", () => {
  it("formats neighbor-device provenance in amber and preserves accepted cloud review tail", () => {
    const borrowed = makeCard({
      id: "c-borrowed",
      aiSource: "on_device",
      routeCode: "neighbor_device",
      latencyMs: 1400,
      authorUid: "u-ana",
      sortedByName: "Ray's iPad",
    });

    expect(getCardProvenanceParts(borrowed, "u-ana", null)).toEqual([
      { text: "sorted on Ray's iPad in 1.4 s", onDevice: true },
    ]);
    expect(getCardProvenanceParts(borrowed, "u-ana", "accepted")).toEqual([
      { text: "sorted on Ray's iPad", onDevice: true },
      { text: ", corrected by the cloud", onDevice: false },
    ]);
  });

  it("humanizes neighbor_device and remote_config_force_cloud route codes", () => {
    expect(humanizeRouteCode("neighbor_device")).toContain("neighbor's phone");
    expect(humanizeRouteCode("remote_config_force_cloud")).toBe(
      "Sent to the cloud automatically",
    );
  });

  it("formats prominent sort result banner for on-device, cloud fallback, conformal deferral, and offline queued", () => {
    expect(
      formatSortResultBanner({
        source: "on_device",
        latencyMs: 2100,
        routeCode: "on_device_ready",
      }),
    ).toEqual({
      kicker: "ON THIS PHONE",
      headline: "Sorted on this phone in 2.1 s. Nothing left the device.",
      tone: "phone",
    });

    expect(
      formatSortResultBanner({
        source: "cloud",
        latencyMs: 1400,
        routeCode: "on_device_unavailable",
      }),
    ).toEqual({
      kicker: "CLOUD",
      headline: "Sorted in the cloud in 1.4 s. This phone can't sort offline yet.",
      tone: "cloud",
    });

    expect(
      formatSortResultBanner({
        source: "cloud",
        latencyMs: 1600,
        routeCode: "conformal_deferral",
      }),
    ).toEqual({
      kicker: "CLOUD",
      headline:
        "Sorted in the cloud in 1.6 s. This phone wasn't sure, so the cloud stepped in.",
      tone: "cloud",
    });

    expect(
      formatSortResultBanner({
        source: "saved",
        offlineQueued: true,
      }),
    ).toEqual({
      kicker: "SAVED ON PHONE",
      headline:
        "No signal and no on-device model. Saved on this phone; it will be sorted when signal returns.",
      tone: "saved",
    });
  });

  it("formats card source tags and borrowed-phone provenance lines", () => {
    expect(
      formatCardSourceTag(makeCard({ aiSource: "on_device", authorUid: "me" }), "me"),
    ).toEqual({ label: "ON THIS PHONE", tone: "phone" });
    expect(
      formatCardSourceTag(makeCard({ aiSource: "on_device", authorUid: "maya" }), "me"),
    ).toEqual({ label: "ON A PHONE", tone: "phone" });
    expect(
      formatCardSourceTag(
        makeCard({ aiSource: "on_device", sortedByName: "Maya" }),
        "me",
      ),
    ).toEqual({ label: "NEIGHBOR'S PHONE", tone: "phone" });
    expect(formatCardSourceTag(makeCard({ aiSource: "cloud" }), "me")).toEqual({
      label: "CLOUD",
      tone: "cloud",
    });

    expect(
      formatBorrowedSortLine(
        makeCard({
          sortedByName: "Maya",
          authorUid: "u-sam",
          relayedBy: "u-maya",
          relayHops: 1,
        }),
      ),
    ).toBe("Sorted on Maya's phone, carried here by hand.");
  });
});

describe("R4, R6 & R9 display helpers", () => {
  it("strips zero-radio packet prefix in formatDisplayRawText without mutating content", () => {
    expect(
      formatDisplayRawText("[Synced via zero-radio packet] Need insulin cooler on Bee Tree Rd"),
    ).toBe("Need insulin cooler on Bee Tree Rd");
    expect(formatDisplayRawText("Plain neighborhood note")).toBe("Plain neighborhood note");
  });

  it("removes GPS acronyms in formatDisplayPlaceLabel while preserving formatPlaceLabel", () => {
    const place = { street: null, locationHint: null };
    const gpsPlacement = { kind: "house", buildingId: "b-2", precision: "gps" } as const;
    expect(formatPlaceLabel(place, gpsPlacement, "Bee Tree Rd")).toBe("Near Bee Tree Rd (GPS)");
    expect(formatDisplayPlaceLabel(place, gpsPlacement, "Bee Tree Rd")).toBe("Near Bee Tree Rd");
    expect(formatDisplayPlaceLabel(place, gpsPlacement, null)).toBe("Phone location");
  });

  it("prioritizes Clock > Hazard > Second look > Provenance in selectRowFootnote and appends Not sent yet", () => {
    const nowMs = 1_764_000_000_000;
    const deadlineAndHazard = makeCard({
      id: "c-prio",
      aiSource: "on_device",
      needsSecondCheck: true,
      deadline: {
        hoursRemaining: 1.25,
        deadlineAtMs: nowMs + 75 * 60_000,
        resourceLabel: "oxygen",
        quote: "75 mins left of oxygen",
      },
      hazard: { blockage: "impassable_all", quote: "Bridge out" },
      hasPendingWrites: true,
    });
    const rClock = selectRowFootnote(deadlineAndHazard, { viewerUid: "u1", nowMs });
    expect(rClock.hasPendingSuffix).toBe(true);
    expect(rClock.text).toContain("oxygen");
    expect(rClock.text).toContain("Not sent yet");
    expect(rClock.tone).toBe("critical");

    const hazardCard = makeCard({
      id: "c-haz",
      aiSource: "on_device",
      needsSecondCheck: true,
      hazard: { blockage: "live_wire_avoid", quote: "Live wire across road" },
    });
    const rHaz = selectRowFootnote(hazardCard, { viewerUid: "u1", nowMs });
    expect(rHaz.text).toBe("Keep clear · live wire");
    expect(rHaz.tone).toBe("critical");

    const deferredCard = makeCard({
      id: "c-def",
      aiSource: "on_device",
      deferredFromOnDevice: true,
      hasPendingWrites: true,
    });
    const rDef = selectRowFootnote(deferredCard, { viewerUid: "u1", nowMs });
    expect(rDef.text).toBe("Phone unsure · asked the cloud · Not sent yet");
    expect(rDef.tone).toBe("cloud");
  });

  it("builds honest Chain of hands steps and flags invalid signatures", () => {
    const nowMs = 1_764_000_000_000;
    const routineCard = makeCard({
      id: "c-routine",
      authorName: "Ana",
      aiSource: "cloud",
      clientCreatedAt: nowMs - 120_000,
      hasPendingWrites: false,
    });
    const routineChain = buildChainOfHands(routineCard, { viewerUid: "u2", nowMs });
    expect(routineChain.compact).toBe(true);
    expect(routineChain.hasFailure).toBe(false);
    expect(routineChain.steps).toHaveLength(2);

    const relayedInvalid = makeCard({
      id: "c-bad",
      authorName: "Ana",
      authorUid: "u-ana",
      relayedBy: "u-ray",
      relayedByName: "Ray",
      relayHops: 2,
      aiSource: "on_device",
      sortedByName: "Ray's iPad",
      clientCreatedAt: nowMs - 300_000,
    });
    const badChain = buildChainOfHands(relayedInvalid, {
      viewerUid: "u-me",
      nowMs,
      sigStatus: {
        author: "invalid",
        sorter: "verified",
        summary: "invalid",
        hasFailure: true,
      },
    });
    expect(badChain.compact).toBe(false);
    expect(badChain.hasFailure).toBe(true);
    expect(badChain.steps.some((s) => s.id === "carried" && s.detail.includes("2 hops"))).toBe(true);
    expect(badChain.steps[0]?.tone).toBe("invalid");
  });
});
