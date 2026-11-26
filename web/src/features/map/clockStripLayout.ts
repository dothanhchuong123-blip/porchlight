import { streetOf } from "../../lib/display";
import { formatClockDuration } from "../../lib/survivalClock";
import type { CardDoc } from "../../lib/types";

export const TWELVE_HOURS_MS = 12 * 3_600_000;

export interface DeadlineCardItem {
  card: CardDoc;
  remainingMs: number;
}

export interface PlacedClockCluster {
  key: string;
  centerX: number;
  row: 1 | 2;
  cards: CardDoc[];
  baseTitle: string;
  isCritical: boolean;
  label: string;
  ariaLabel: string;
}

export interface ClockTimelineLayout {
  axisLeft: number;
  axisRightPad: number;
  axisRight: number;
  axisSpan: number;
  clusters: PlacedClockCluster[];
}

export function shortResource(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "deadline";
  const words = clean.split(/\s+/);
  return words[0].length > 10 ? words[0].slice(0, 10) : words[0];
}

export function shortStreet(card: CardDoc): string {
  const s = streetOf(card.locationHint);
  if (s === "No street given") return "area";
  const words = s.split(/\s+/);
  return words[0];
}

export function formatClockItemTitle(card: CardDoc): string {
  return `${shortResource(card.deadline?.resourceLabel ?? "")} · ${shortStreet(card)}`;
}

export function estimateClockLabelWidth(label: string): number {
  return Math.max(48, Math.ceil(label.length * 7.2) + 12);
}

/**
 * Sorts active deadline cards by urgency & shortest remaining window.
 * Overdue and critical items always lead so mobile <= 3-row summaries stay focused.
 */
export function sortDeadlineCards(
  cards: readonly CardDoc[],
  nowMs: number,
): DeadlineCardItem[] {
  const list: DeadlineCardItem[] = [];
  for (const card of cards) {
    if (card.status === "resolved" || !card.deadline) continue;
    list.push({
      card,
      remainingMs: card.deadline.deadlineAtMs - nowMs,
    });
  }
  list.sort((a, b) => {
    const aPast = a.remainingMs <= 0 ? 0 : 1;
    const bPast = b.remainingMs <= 0 ? 0 : 1;
    if (aPast !== bPast) return aPast - bPast;
    if (a.remainingMs !== b.remainingMs) return a.remainingMs - b.remainingMs;
    const aCrit = a.card.urgency === "critical" ? 0 : 1;
    const bCrit = b.card.urgency === "critical" ? 0 : 1;
    return aCrit - bCrit;
  });
  return list;
}

/**
 * Computes non-overlapping geometry for the horizontal desktop clock strip.
 * Keeps overdue labels strictly left of the `Now` axis line, `+12h+` strictly
 * right of the axis end, and alternates/merges in-window clusters across rows.
 */
export function computeClockTimelineLayout(params: {
  stripWidth: number;
  hasOverdue: boolean;
  hasFuture: boolean;
  inWindow: readonly DeadlineCardItem[];
  nowMs: number;
}): ClockTimelineLayout {
  const { stripWidth, hasOverdue, hasFuture, inWindow, nowMs } = params;

  const axisLeft = hasOverdue ? Math.min(132, Math.max(116, Math.round(stripWidth * 0.2))) : 46;
  const axisRightPad = hasFuture ? Math.min(136, Math.max(118, Math.round(stripWidth * 0.2))) : 44;
  const axisRight = Math.max(axisLeft + 96, stripWidth - axisRightPad);
  const axisSpan = Math.max(96, axisRight - axisLeft);

  const rowEndX: Record<1 | 2, number> = {
    1: axisLeft + 6,
    2: axisLeft + 6,
  };
  const maxLabelRightX = hasFuture ? axisRight - 4 : stripWidth - 6;
  const maxStemX = Math.max(axisLeft + 16, axisRight - 14);

  const clusters: PlacedClockCluster[] = [];

  for (const { card, remainingMs } of inWindow) {
    const frac = Math.max(0, Math.min(1, remainingMs / TWELVE_HOURS_MS));
    const rawX = axisLeft + frac * axisSpan;
    const baseTitle = formatClockItemTitle(card);
    const width = estimateClockLabelWidth(baseTitle);
    const clampedStem = Math.max(axisLeft + 10, Math.min(maxStemX, rawX));
    const preferredRow: 1 | 2 = (clusters.length + (hasOverdue ? 1 : 0)) % 2 === 0 ? 1 : 2;
    const altRow: 1 | 2 = preferredRow === 1 ? 2 : 1;

    const fitsOnRow = (row: 1 | 2, stemX: number) => {
      const labelLeft = stemX + 4;
      return labelLeft >= rowEndX[row] + 6 && labelLeft + width <= maxLabelRightX;
    };

    let chosenRow: 1 | 2 | null = null;
    let finalStemX = clampedStem;

    if (fitsOnRow(preferredRow, finalStemX)) {
      chosenRow = preferredRow;
    } else if (fitsOnRow(altRow, finalStemX)) {
      chosenRow = altRow;
    } else if (finalStemX + 4 + width > maxLabelRightX) {
      const pulledStem = Math.max(axisLeft + 10, maxLabelRightX - 4 - width);
      if (fitsOnRow(preferredRow, pulledStem)) {
        chosenRow = preferredRow;
        finalStemX = pulledStem;
      } else if (fitsOnRow(altRow, pulledStem)) {
        chosenRow = altRow;
        finalStemX = pulledStem;
      }
    }

    if (chosenRow === null && clusters.length > 0) {
      const last = clusters[clusters.length - 1];
      last.cards.push(card);
      if (card.urgency === "critical" || remainingMs <= 2 * 3_600_000) {
        last.isCritical = true;
      }
      last.label = `${last.baseTitle} +${last.cards.length - 1}`;
      const first = last.cards[0];
      last.ariaLabel = `${last.cards.length} urgent deadlines near ${streetOf(first.locationHint)} starting with ${first.deadline?.resourceLabel ?? "deadline"} in ${formatClockDuration(Math.max(0, first.deadline!.deadlineAtMs - nowMs))}`;
      rowEndX[last.row] = Math.max(
        rowEndX[last.row],
        last.centerX + 4 + estimateClockLabelWidth(last.label),
      );
      continue;
    }

    const row: 1 | 2 = chosenRow ?? preferredRow;
    if (chosenRow === null) {
      finalStemX = Math.max(axisLeft + 10, Math.min(clampedStem, maxLabelRightX - 4 - width));
    }
    const crit = card.urgency === "critical" || remainingMs <= 2 * 3_600_000;
    const dur = formatClockDuration(remainingMs);
    clusters.push({
      key: card.id,
      centerX: finalStemX,
      row,
      cards: [card],
      baseTitle,
      isCritical: crit,
      label: baseTitle,
      ariaLabel: `${card.deadline?.resourceLabel ?? "Deadline"} deadline on ${streetOf(card.locationHint)}, about ${dur} left`,
    });
    rowEndX[row] = Math.max(rowEndX[row], finalStemX + 4 + width);
  }

  return {
    axisLeft,
    axisRightPad,
    axisRight,
    axisSpan,
    clusters,
  };
}
