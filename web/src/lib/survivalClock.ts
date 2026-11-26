import type { CardDoc, Urgency } from "./types.ts";

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
export const IMMINENT_WINDOW_MS = 2 * MS_PER_HOUR;
export const SECOND_CHECK_MULTIPLIER = 1.15;
export const DEMO_BOARD_ID = "swannanoa-demo";
export const DEMO_SEEDED_DEADLINE_OFFSETS_MS: Readonly<Record<string, number>> = {
  "seed-v2-insulin-past_0": -25 * MS_PER_MINUTE,
  "seed-v2-oxygen-imminent_0": 90 * MS_PER_MINUTE,
  "seed-v2-formula-window_0": 5 * MS_PER_HOUR,
  "seed-v2-propane-far_0": 18 * MS_PER_HOUR,
};

/**
 * Re-anchors the 4 seeded demo survival clocks on any demo-flagged board (or `swannanoa-demo`)
 * relative to `anchorNowMs` so the Marey Clock Strip and orienteering windows stay live during judging.
 */
export function rebaseDemoDeadlines(
  boardId: string,
  cards: readonly CardDoc[],
  anchorNowMs: number,
  isDemoBoard = false,
): CardDoc[] {
  if (!isDemoBoard && boardId !== DEMO_BOARD_ID) {
    return cards as CardDoc[];
  }
  let changed = false;
  const rebased = cards.map((card) => {
    if (card.status === "resolved" || !card.deadline) return card;
    const offsetMs = DEMO_SEEDED_DEADLINE_OFFSETS_MS[card.id];
    if (offsetMs === undefined) return card;
    changed = true;
    return {
      ...card,
      deadline: {
        ...card.deadline,
        deadlineAtMs: anchorNowMs + offsetMs,
      },
    };
  });
  return changed ? rebased : (cards as CardDoc[]);
}

export type SurvivalClockState = "none" | "ticking" | "imminent" | "overdue";

export interface SurvivalClockEvaluation {
  state: SurvivalClockState;
  remainingMs: number | null;
  label: string | null;
  urgencyScore: number;
}

export function baseUrgencyScore(urgency: Urgency): number {
  switch (urgency) {
    case "critical":
      return 10;
    case "high":
      return 5;
    case "normal":
      return 2;
  }
}

export function formatClockDuration(absMs: number): string {
  if (!Number.isFinite(absMs) || absMs <= 0) {
    return "0m";
  }
  const totalMinutes = absMs < MS_PER_MINUTE ? 1 : Math.round(absMs / MS_PER_MINUTE);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  if (totalMinutes < 24 * 60) {
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
  }
  const days = Math.floor(totalMinutes / (24 * 60));
  const remHours = Math.floor((totalMinutes % (24 * 60)) / 60);
  return remHours === 0 ? `${days}d` : `${days}d ${remHours}h`;
}

export function computeSurvivalDecayScore(
  urgency: Urgency,
  deadlineAtMs: number | null,
  nowMs: number,
  needsSecondCheck?: boolean,
): number {
  const base = baseUrgencyScore(urgency);
  const boost = needsSecondCheck === true ? SECOND_CHECK_MULTIPLIER : 1.0;
  if (deadlineAtMs === null || !Number.isFinite(deadlineAtMs)) {
    return base * boost;
  }
  const deltaHours = Math.max(-2.0, (deadlineAtMs - nowMs) / MS_PER_HOUR);
  const multiplier = 1.0 + 3.0 / (1.0 + Math.max(0.0, deltaHours / 2.0));
  return base * multiplier * boost;
}

export function evaluateSurvivalClock(
  card: Pick<CardDoc, "urgency" | "deadline" | "needsSecondCheck">,
  nowMs: number,
): SurvivalClockEvaluation {
  const deadline = card.deadline ?? null;
  if (!deadline) {
    return {
      state: "none",
      remainingMs: null,
      label: null,
      urgencyScore: computeSurvivalDecayScore(
        card.urgency,
        null,
        nowMs,
        card.needsSecondCheck,
      ),
    };
  }

  const remainingMs = deadline.deadlineAtMs - nowMs;
  const urgencyScore = computeSurvivalDecayScore(
    card.urgency,
    deadline.deadlineAtMs,
    nowMs,
    card.needsSecondCheck,
  );

  if (remainingMs <= 0) {
    return {
      state: "overdue",
      remainingMs,
      label: `Past stated ${deadline.resourceLabel} window by ${formatClockDuration(-remainingMs)}`,
      urgencyScore,
    };
  }

  if (remainingMs <= IMMINENT_WINDOW_MS) {
    return {
      state: "imminent",
      remainingMs,
      label: `~${formatClockDuration(remainingMs)} left (${deadline.resourceLabel})`,
      urgencyScore,
    };
  }

  return {
    state: "ticking",
    remainingMs,
    label: `~${formatClockDuration(remainingMs)} window (${deadline.resourceLabel})`,
    urgencyScore,
  };
}
