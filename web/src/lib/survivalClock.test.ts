import { describe, expect, it } from "vitest";
import type { CardDoc } from "./types.ts";
import {
  baseUrgencyScore,
  computeSurvivalDecayScore,
  DEMO_BOARD_ID,
  evaluateSurvivalClock,
  formatClockDuration,
  rebaseDemoDeadlines,
} from "./survivalClock.ts";

describe("survivalClock", () => {
  const createdMs = 1_764_000_000_000;
  const deadlineAtMs = createdMs + 4 * 3_600_000;

  it("formats deterministic durations across minutes, hours, and days", () => {
    expect(formatClockDuration(0)).toBe("0m");
    expect(formatClockDuration(1)).toBe("1m");
    expect(formatClockDuration(59_999)).toBe("1m");
    expect(formatClockDuration(20 * 60_000)).toBe("20m");
    expect(formatClockDuration(75 * 60_000)).toBe("1h 15m");
    expect(formatClockDuration(120 * 60_000)).toBe("2h");
    expect(formatClockDuration(26 * 3_600_000)).toBe("1d 2h");
  });

  it("monotonically increases U_decay as remaining time shrinks toward zero", () => {
    const scores = [
      computeSurvivalDecayScore("critical", deadlineAtMs, createdMs), // 4h left -> 20
      computeSurvivalDecayScore("critical", deadlineAtMs, createdMs + 2 * 3_600_000), // 2h left -> 25
      computeSurvivalDecayScore("critical", deadlineAtMs, createdMs + 3 * 3_600_000), // 1h left -> 30
      computeSurvivalDecayScore("critical", deadlineAtMs, deadlineAtMs), // 0h left -> 40
    ];

    expect(scores[0]).toBeCloseTo(20, 6);
    expect(scores[1]).toBeCloseTo(25, 6);
    expect(scores[2]).toBeCloseTo(30, 6);
    expect(scores[3]).toBeCloseTo(40, 6);
    for (let i = 1; i < scores.length; i += 1) {
      expect(scores[i]).toBeGreaterThan(scores[i - 1]);
    }
    expect(
      computeSurvivalDecayScore("critical", deadlineAtMs, deadlineAtMs + 3_600_000),
    ).toBeCloseTo(40, 6);
  });

  it("applies 1.15x boost when needsSecondCheck is true and transitions ticking -> imminent -> overdue", () => {
    expect(baseUrgencyScore("critical")).toBe(10);
    expect(baseUrgencyScore("high")).toBe(5);
    expect(baseUrgencyScore("normal")).toBe(2);

    const card = {
      urgency: "critical" as const,
      needsSecondCheck: true,
      deadline: {
        hoursRemaining: 4,
        deadlineAtMs,
        resourceLabel: "oxygen tank",
        quote: "oxygen tank has 4 hours left",
      },
    };

    const ticking = evaluateSurvivalClock(card, createdMs + 30 * 60_000);
    expect(ticking.state).toBe("ticking");
    expect(ticking.label).toBe("~3h 30m window (oxygen tank)");
    expect(ticking.urgencyScore).toBeCloseTo(
      computeSurvivalDecayScore("critical", deadlineAtMs, createdMs + 30 * 60_000, false) * 1.15,
      6,
    );

    const imminent = evaluateSurvivalClock(card, createdMs + 165 * 60_000);
    expect(imminent.state).toBe("imminent");
    expect(imminent.label).toBe("~1h 15m left (oxygen tank)");
    expect(imminent.urgencyScore).toBeGreaterThan(ticking.urgencyScore);

    const overdue = evaluateSurvivalClock(card, deadlineAtMs + 20 * 60_000);
    expect(overdue.state).toBe("overdue");
    expect(overdue.label).toBe("Past stated oxygen tank window by 20m");
    expect(overdue.urgencyScore).toBeCloseTo(46, 6);

    const noClock = evaluateSurvivalClock({ urgency: "normal", deadline: null }, createdMs);
    expect(noClock).toEqual({
      state: "none",
      remainingMs: null,
      label: null,
      urgencyScore: 2,
    });
  });

  it("rebases only unresolved seeded demo deadlines on swannanoa-demo", () => {
    const makeCard = (
      id: string,
      overrides: Partial<CardDoc> = {},
    ): CardDoc => ({
      id,
      postId: id.replace(/_0$/, ""),
      rawText: "test note with 2 hours left",
      kind: "need",
      category: "medical",
      urgency: "critical",
      summary: "Summary",
      peopleCount: 1,
      locationHint: "100 Whitson Ave",
      street: "Whitson Avenue",
      duplicateOf: null,
      geo: null,
      status: "open",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "On-device model ready",
      fallbackReason: null,
      latencyMs: 100,
      modelVersion: "gemini-nano",
      authorUid: "u1",
      authorName: "Tester",
      clientCreatedAt: createdMs,
      createdAtMs: createdMs,
      hasPendingWrites: false,
      deadline: {
        hoursRemaining: 2,
        deadlineAtMs: 1_000,
        resourceLabel: "oxygen",
        quote: "2 hours left",
      },
      ...overrides,
    });

    const anchorNowMs = 2_000_000_000_000;
    const input: CardDoc[] = [
      makeCard("seed-v2-insulin-past_0"),
      makeCard("seed-v2-oxygen-imminent_0"),
      makeCard("seed-v2-formula-window_0"),
      makeCard("seed-v2-propane-far_0", { status: "resolved" }),
      makeCard("user-card_0"),
    ];

    // Non-demo board leaves cards untouched
    const otherBoard = rebaseDemoDeadlines("other-board", input, anchorNowMs);
    expect(otherBoard).toBe(input);
    expect(otherBoard[0].deadline?.deadlineAtMs).toBe(1_000);

    // Any board flagged as isDemoBoard rebases unresolved seeded demo cards
    const customDemoBoard = rebaseDemoDeadlines("paradise-demo", input, anchorNowMs, true);
    expect(customDemoBoard[0].deadline?.deadlineAtMs).toBe(anchorNowMs - 25 * 60_000);
    expect(customDemoBoard[1].deadline?.deadlineAtMs).toBe(anchorNowMs + 90 * 60_000);
    expect(customDemoBoard[3].deadline?.deadlineAtMs).toBe(1_000);

    // Default swannanoa-demo board rebases only unresolved seeded demo cards
    const rebased = rebaseDemoDeadlines(DEMO_BOARD_ID, input, anchorNowMs);
    expect(rebased[0].deadline?.deadlineAtMs).toBe(anchorNowMs - 25 * 60_000);
    expect(rebased[1].deadline?.deadlineAtMs).toBe(anchorNowMs + 90 * 60_000);
    expect(rebased[2].deadline?.deadlineAtMs).toBe(anchorNowMs + 5 * 3_600_000);
    expect(rebased[3].deadline?.deadlineAtMs).toBe(1_000);
    expect(rebased[4].deadline?.deadlineAtMs).toBe(1_000);
  });
});
