import { describe, expect, it } from "vitest";
import type { CardDoc, Urgency } from "../../lib/types";
import {
  computeClockTimelineLayout,
  estimateClockLabelWidth,
  sortDeadlineCards,
} from "./clockStripLayout";

function makeDeadlineCard(
  id: string,
  resourceLabel: string,
  locationHint: string,
  deadlineAtMs: number,
  urgency: Urgency = "critical",
): CardDoc {
  return {
    id,
    postId: `post-${id}`,
    rawText: `${resourceLabel} at ${locationHint}`,
    kind: "need",
    category: "medical",
    urgency,
    summary: `${resourceLabel} at ${locationHint}`,
    peopleCount: 1,
    locationHint,
    status: "open",
    aiSource: "on_device",
    routeCode: "on_device_ready",
    routeReason: "Sorted on this device.",
    fallbackReason: null,
    latencyMs: 500,
    modelVersion: "nano",
    authorName: "Neighbor",
    authorUid: "u1",
    clientCreatedAt: 1000,
    createdAtMs: 1000,
    hasPendingWrites: false,
    deadline: {
      hoursRemaining: 1.5,
      resourceLabel,
      deadlineAtMs,
      quote: resourceLabel,
    },
  };
}

describe("clockStripLayout", () => {
  const nowMs = 1_000_000_000;

  it("reserves a dedicated past-due gutter left of Now so overdue labels never cross Now", () => {
    const c1 = makeDeadlineCard("1", "oxygen tank", "100 Whitson Ave", nowMs + 90 * 60_000);
    const layout = computeClockTimelineLayout({
      stripWidth: 720,
      hasOverdue: true,
      hasFuture: true,
      inWindow: [{ card: c1, remainingMs: 90 * 60_000 }],
      nowMs,
    });

    expect(layout.axisLeft).toBeGreaterThanOrEqual(116);
    expect(layout.axisRight).toBeLessThanOrEqual(720 - 118);
    expect(layout.clusters).toHaveLength(1);
    expect(layout.clusters[0].centerX).toBeGreaterThanOrEqual(layout.axisLeft + 10);
  });

  it("places nearby in-window deadlines on alternate rows or merges them without horizontal collision", () => {
    const items = [
      { card: makeDeadlineCard("a", "oxygen", "10 Whitson Ave", nowMs + 60 * 60_000), remainingMs: 60 * 60_000 },
      { card: makeDeadlineCard("b", "formula", "20 Whitson Ave", nowMs + 75 * 60_000), remainingMs: 75 * 60_000 },
      { card: makeDeadlineCard("c", "insulin", "30 Pine St", nowMs + 90 * 60_000), remainingMs: 90 * 60_000 },
    ];
    const layout = computeClockTimelineLayout({
      stripWidth: 680,
      hasOverdue: true,
      hasFuture: true,
      inWindow: items,
      nowMs,
    });

    for (let i = 0; i < layout.clusters.length; i++) {
      for (let j = i + 1; j < layout.clusters.length; j++) {
        const a = layout.clusters[i];
        const b = layout.clusters[j];
        if (a.row !== b.row) continue;
        const aRight = a.centerX + 4 + estimateClockLabelWidth(a.label);
        expect(b.centerX + 4).toBeGreaterThanOrEqual(aRight);
      }
    }
  });

  it("sorts overdue items first, then shortest remaining window ascending", () => {
    const late = makeDeadlineCard("late", "propane", "200 Oak St", nowMs + 8 * 3_600_000, "high");
    const soon = makeDeadlineCard("soon", "oxygen", "101 Whitson Ave", nowMs + 90 * 60_000, "critical");
    const past = makeDeadlineCard("past", "insulin", "100 Whitson Ave", nowMs - 25 * 60_000, "critical");

    const sorted = sortDeadlineCards([late, soon, past], nowMs);
    expect(sorted.map((item) => item.card.id)).toEqual(["past", "soon", "late"]);
  });
});
