export interface ScreenRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type MapLabelKind =
  | "island"
  | "hazard"
  | "street"
  | "house_count"
  | "house_number";

export interface MapLabelCandidate<T = unknown> {
  id: string;
  kind: MapLabelKind;
  /** Higher priority places first. Islands (400) > Hazards (300) > Streets (200) > Stack counts (120) > House numbers (80). */
  priority: number;
  /** Primary screen-space rect to try first. */
  rect: ScreenRect;
  /** Optional fallback offsets (dx, dy) in screen px to avoid collisions cleanly. */
  offsets?: readonly [number, number][];
  /** If true, stay inside viewport bounds minus margin; false allows wide street text slightly near edge if clear. */
  clampToViewport?: boolean;
  data: T;
}

export interface PlacedMapLabel<T = unknown> {
  id: string;
  kind: MapLabelKind;
  rect: ScreenRect;
  dx: number;
  dy: number;
  data: T;
}

export interface MapLabelPlacementResult<T = unknown> {
  placed: PlacedMapLabel<T>[];
  hiddenIds: string[];
  hiddenCount: number;
}

export function rectsIntersect(a: ScreenRect, b: ScreenRect, pad = 0): boolean {
  return !(
    a.x + a.w + pad <= b.x ||
    b.x + b.w + pad <= a.x ||
    a.y + a.h + pad <= b.y ||
    b.y + b.h + pad <= a.y
  );
}

/**
 * Estimates single-line label width & height in screen px so collision avoidance stays fast and
 * deterministic in headless tests and browser renders.
 */
export function measureApproxLabelSize(text: string, fontSizePx: number, bold = false): { w: number; h: number } {
  const charFactor = bold ? 0.6 : 0.54;
  return {
    w: Math.max(10, text.length * fontSizePx * charFactor + 8),
    h: Math.max(12, fontSizePx * 1.3 + 4),
  };
}

/**
 * Greedy priority screen-space label placer.
 * Ensures zero overlaps between placed labels, fixed lit-marker / UI-control obstacles, and viewport edges.
 */
export function placeMapLabels<T>(
  candidates: readonly MapLabelCandidate<T>[],
  obstacles: readonly ScreenRect[],
  viewport: { w: number; h: number; margin?: number },
): MapLabelPlacementResult<T> {
  const margin = viewport.margin ?? 6;
  const sorted = [...candidates].sort((a, b) => b.priority - a.priority);

  const placed: PlacedMapLabel<T>[] = [];
  const placedRects: ScreenRect[] = [];
  const hiddenIds: string[] = [];

  for (const cand of sorted) {
    const offsets: readonly [number, number][] = cand.offsets?.length
      ? [[0, 0], ...cand.offsets]
      : [[0, 0]];

    let chosen: { rect: ScreenRect; dx: number; dy: number } | null = null;

    for (const [dx, dy] of offsets) {
      const box: ScreenRect = {
        x: cand.rect.x + dx,
        y: cand.rect.y + dy,
        w: cand.rect.w,
        h: cand.rect.h,
      };

      if (cand.clampToViewport !== false) {
        if (
          box.x < margin ||
          box.y < margin ||
          box.x + box.w > viewport.w - margin ||
          box.y + box.h > viewport.h - margin
        ) {
          continue;
        }
      } else {
        if (
          box.x + box.w < margin ||
          box.y + box.h < margin ||
          box.x > viewport.w - margin ||
          box.y > viewport.h - margin
        ) {
          continue;
        }
      }

      if (obstacles.some((obs) => rectsIntersect(box, obs, 3))) {
        continue;
      }
      if (placedRects.some((prev) => rectsIntersect(box, prev, 4))) {
        continue;
      }

      chosen = { rect: box, dx, dy };
      break;
    }

    if (chosen) {
      placed.push({
        id: cand.id,
        kind: cand.kind,
        rect: chosen.rect,
        dx: chosen.dx,
        dy: chosen.dy,
        data: cand.data,
      });
      placedRects.push(chosen.rect);
    } else {
      hiddenIds.push(cand.id);
    }
  }

  return {
    placed,
    hiddenIds,
    hiddenCount: hiddenIds.length,
  };
}
