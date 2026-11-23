import type { AiSource, CardDoc, CardStatus, Category, Kind, Urgency } from "./types";

export const KIND_LABELS: Record<Kind, string> = {
  need: "Need",
  offer: "Offer",
  info: "Info",
};

export const CATEGORY_LABELS: Record<Category, string> = {
  water: "Water",
  food: "Food",
  medical: "Medical",
  power: "Power",
  shelter: "Shelter",
  transport: "Transport",
  rescue: "Rescue",
  supplies: "Supplies",
  other: "Other",
};

export const URGENCY_LABELS: Record<Urgency, string> = {
  critical: "Critical",
  high: "High",
  normal: "Normal",
};

export const STATUS_LABELS: Record<CardStatus, string> = {
  open: "Open",
  matched: "Matched",
  resolved: "Done",
};

export const AI_SOURCE_LABELS: Record<AiSource, string> = {
  on_device: "On this phone",
  cloud: "In the cloud",
  pending: "Waiting",
};

export const DEFAULT_BOARD_ID = "swannanoa-demo";

export function sanitizeBoardId(raw: string | null): string {
  if (!raw) return DEFAULT_BOARD_ID;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return cleaned || DEFAULT_BOARD_ID;
}

export function formatBoardName(boardId: string): string {
  return boardId
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatRelativeTime(timestampMs: number, nowMs: number = Date.now()): string {
  const diffSec = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (diffSec < 45) return "just now";
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.round(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.round(diffHours / 24);
  if (diffDays === 1) return "yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(
    new Date(timestampMs),
  );
}

export function formatLatency(latencyMs: number | null): string | null {
  if (latencyMs === null || !Number.isFinite(latencyMs)) return null;
  if (latencyMs < 1000) return `${Math.round(latencyMs)} ms`;
  return `${(latencyMs / 1000).toFixed(1)} s`;
}

const URGENCY_RANK: Record<Urgency, number> = {
  critical: 0,
  high: 1,
  normal: 2,
};

/**
 * Sorts active (open/matched) cards ahead of resolved cards, then urgency-first, then newest.
 */
export function sortCards(cards: readonly CardDoc[]): CardDoc[] {
  return [...cards].sort((a, b) => {
    const aResolved = a.status === "resolved" ? 1 : 0;
    const bResolved = b.status === "resolved" ? 1 : 0;
    if (aResolved !== bResolved) return aResolved - bResolved;

    const urgencyDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (urgencyDiff !== 0) return urgencyDiff;

    return b.clientCreatedAt - a.clientCreatedAt;
  });
}


const smallCounts = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

export function formatCount(count: number): string {
  return smallCounts[count] ?? String(count);
}
