import type { StructuredCardDraft } from "./types";

/** One run of the original note, tagged with what the model lifted out of it. */
export interface NoteSegment {
  text: string;
  /** Index of the card whose quoted phrase covers this run, or null. */
  phraseOf: number | null;
  /** Index of the card whose place covers this run, or null. */
  placeOf: number | null;
  /** Reveal order (0-based) for the animation; null for unmarked text. */
  step: number | null;
}

interface Range {
  start: number;
  end: number;
  item: number;
  step: number;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Finds `needle` in `haystack` ignoring case and whitespace runs, skipping already-taken spans. */
function locate(haystack: string, needle: string, taken: readonly Range[]): [number, number] | null {
  const words = needle.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  const pattern = new RegExp(words.map(escapeRegExp).join("\\s+"), "gi");
  for (const match of haystack.matchAll(pattern)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!taken.some((r) => start < r.end && end > r.start)) return [start, end];
  }
  return null;
}

/**
 * Splits a note into segments marking the exact words each card came from.
 * Quotes and places are matched independently so a place can sit inside a quoted phrase;
 * anything the model paraphrased simply isn't marked.
 */
export function findMarks(
  rawText: string,
  items: readonly Pick<StructuredCardDraft, "quote" | "locationHint">[],
): NoteSegment[] {
  const phrases: Range[] = [];
  const places: Range[] = [];
  let step = 0;

  items.forEach((item, idx) => {
    if (item.quote) {
      const hit = locate(rawText, item.quote, phrases);
      if (hit) phrases.push({ start: hit[0], end: hit[1], item: idx, step: step++ });
    }
    if (item.locationHint) {
      const hit = locate(rawText, item.locationHint, places);
      if (hit) places.push({ start: hit[0], end: hit[1], item: idx, step: step++ });
    }
  });

  const cuts = new Set<number>([0, rawText.length]);
  for (const r of [...phrases, ...places]) {
    cuts.add(r.start);
    cuts.add(r.end);
  }
  const points = [...cuts].sort((a, b) => a - b);

  const segments: NoteSegment[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const start = points[i];
    const end = points[i + 1];
    if (end <= start) continue;
    const phrase = phrases.find((r) => start >= r.start && end <= r.end) ?? null;
    const place = places.find((r) => start >= r.start && end <= r.end) ?? null;
    const steps = [phrase?.step, place?.step].filter((s): s is number => s !== undefined);
    segments.push({
      text: rawText.slice(start, end),
      phraseOf: phrase?.item ?? null,
      placeOf: place?.item ?? null,
      step: steps.length > 0 ? Math.max(...steps) : null,
    });
  }
  return segments;
}

/** Number of reveal steps, used to time the review list after the markup finishes. */
export function countMarkSteps(segments: readonly NoteSegment[]): number {
  return segments.reduce((max, s) => (s.step === null ? max : Math.max(max, s.step + 1)), 0);
}
