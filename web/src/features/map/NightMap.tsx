import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getKindVerb, getMarginBadge } from "../../lib/display";
import { formatRelativeTime } from "../../lib/format";
import {
  MAP_ATTRIBUTION,
  type DecodedBuilding,
  type DecodedMap,
  type DecodedStreet,
  type MapBounds,
  type XY,
} from "../../lib/mapdata";
import type { Placement } from "../../lib/placement";
import type { CardDoc } from "../../lib/types";
import {
  combineBuildingPaths,
  computeBuildingBounds,
  computePorchPosition,
  computeStreetLabels,
  extractStreetSubpath,
  fitBoundsToViewBox,
  polylineToSvgPath,
  ringToSvgPath,
  roadWorldWidthM,
  sortStreetsForDraw,
  type ViewBoxRect,
} from "./mapGeometry";
import type { MatchRoute } from "./routing";

export interface PlacedCardItem {
  card: CardDoc;
  placement: Placement;
}

export interface NightMapProps {
  boardName: string;
  map: DecodedMap;
  placedCards: readonly PlacedCardItem[];
  selectedCardId: string | null;
  dimmedCardIds?: ReadonlySet<string>;
  hoveredCardId?: string | null;
  onHoverCard?: (cardId: string | null) => void;
  activeRoute: MatchRoute | null;
  bottomSheetOpen?: boolean;
  onSelectCard: (card: CardDoc) => void;
  onClearSelection?: () => void;
  onSkipToList?: () => void;
  onFirstRenderMs?: (ms: number) => void;
  children?: React.ReactNode;
}

interface BuildingLightGroup {
  building: DecodedBuilding;
  cards: CardDoc[];
  topCard: CardDoc;
  precision: "gps" | "address" | "estimated";
  porchPos: XY;
  labelPos: XY;
  street: DecodedStreet | undefined;
}

interface StreetLightSegment {
  card: CardDoc;
  street: DecodedStreet;
  paths: string[];
  points: XY[];
  midPoint: XY;
}

interface FocusTarget {
  key: string;
  card: CardDoc;
  x: number;
  y: number;
}

function cardUrgencyRank(card: CardDoc): number {
  if (card.status === "resolved") return 5;
  if (card.kind === "need") {
    if (card.urgency === "critical") return 0;
    if (card.urgency === "high") return 1;
    return 2;
  }
  if (card.kind === "offer") return 3;
  return 4;
}

function sortGroupCards(cards: readonly CardDoc[]): CardDoc[] {
  return [...cards].sort((a, b) => {
    const rankDiff = cardUrgencyRank(a) - cardUrgencyRank(b);
    if (rankDiff !== 0) return rankDiff;
    return b.clientCreatedAt - a.clientCreatedAt;
  });
}

function getBuildingPaint(card: CardDoc): {
  fill: string;
  stroke: string;
  strokeWidth: number;
  porchFill: string | null;
  isCritical: boolean;
} {
  if (card.status === "resolved") {
    return {
      fill: "var(--map-house)",
      stroke: "var(--map-label)",
      strokeWidth: 1,
      porchFill: null,
      isCritical: false,
    };
  }
  if (card.kind === "offer") {
    return {
      fill: "var(--map-house)",
      stroke: "var(--map-offer)",
      strokeWidth: 1.25,
      porchFill: null,
      isCritical: false,
    };
  }
  if (card.kind === "info") {
    return {
      fill: "var(--map-house-upd)",
      stroke: "var(--map-house-upd-edge)",
      strokeWidth: 0.9,
      porchFill: null,
      isCritical: false,
    };
  }
  if (card.urgency === "critical") {
    return {
      fill: "var(--map-crit)",
      stroke: "var(--map-crit-deep)",
      strokeWidth: 1,
      porchFill: "var(--map-crit-porch)",
      isCritical: true,
    };
  }
  return {
    fill: "var(--map-lit)",
    stroke: "var(--map-lit-deep)",
    strokeWidth: 1,
    porchFill: "var(--map-lit-porch)",
    isCritical: false,
  };
}

function getStreetStrokeColor(card: CardDoc): string {
  if (card.status === "resolved") return "var(--map-label)";
  if (card.kind === "offer") return "var(--map-offer)";
  if (card.kind === "info") return "var(--map-update)";
  if (card.urgency === "critical") return "var(--map-crit)";
  return "var(--map-lit)";
}

function buildAriaLabel(card: CardDoc): string {
  const badge = getMarginBadge(card);
  const verb = getKindVerb(card.kind);
  const where = card.locationHint ?? "placed on map";
  const when = formatRelativeTime(card.clientCreatedAt);
  return `${badge.word} ${verb.toLowerCase()}: ${card.summary}, ${where}, ${when}`;
}

function clampToRadius(bounds: MapBounds, radiusM: number): MapBounds {
  return {
    minX: Math.max(-radiusM, bounds.minX),
    minY: Math.max(-radiusM, bounds.minY),
    maxX: Math.min(radiusM, bounds.maxX),
    maxY: Math.min(radiusM, bounds.maxY),
  };
}

export function NightMap({
  boardName,
  map,
  placedCards,
  selectedCardId,
  dimmedCardIds,
  hoveredCardId = null,
  onHoverCard,
  activeRoute,
  bottomSheetOpen = false,
  onSelectCard,
  onClearSelection,
  onSkipToList,
  onFirstRenderMs,
  children,
}: NightMapProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const itemRefs = useRef<Map<string, SVGGElement>>(new Map());
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 390, h: 520 });
  const renderStartRef = useRef<number>(typeof performance !== "undefined" ? performance.now() : 0);
  const reportedRef = useRef(false);
  const [firstRenderMs, setFirstRenderMs] = useState<number | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (reportedRef.current) return;
    reportedRef.current = true;
    const elapsed = Math.max(0.1, performance.now() - renderStartRef.current);
    setFirstRenderMs(Number(elapsed.toFixed(1)));
    onFirstRenderMs?.(elapsed);
  }, [map, onFirstRenderMs]);

  const { buildingGroups, litBuildingIds, streetPlacements, focusTargets } = useMemo(() => {
    const byBuilding = new Map<
      string,
      { cards: CardDoc[]; precisions: Array<"gps" | "address" | "estimated"> }
    >();
    const sPlacements: StreetLightSegment[] = [];

    for (const { card, placement } of placedCards) {
      if (placement.kind === "house") {
        const entry = byBuilding.get(placement.buildingId) ?? { cards: [], precisions: [] };
        entry.cards.push(card);
        entry.precisions.push(placement.precision);
        byBuilding.set(placement.buildingId, entry);
      } else if (placement.kind === "street") {
        const street = map.streetById.get(placement.streetId);
        if (!street) continue;
        const lines = extractStreetSubpath(street, placement.from, placement.to);
        const flatPts = lines.flat();
        const midPoint =
          flatPts.length > 0 ? flatPts[Math.floor(flatPts.length / 2)] : ([0, 0] as XY);
        sPlacements.push({
          card,
          street,
          paths: lines.map(polylineToSvgPath).filter(Boolean),
          points: flatPts,
          midPoint,
        });
      }
    }

    const groups: BuildingLightGroup[] = [];
    const litIds = new Set<string>();
    const targets: FocusTarget[] = [];

    for (const [bId, entry] of byBuilding) {
      const building = map.buildingById.get(bId);
      if (!building) continue;
      litIds.add(bId);
      const sorted = sortGroupCards(entry.cards);
      const topCard = sorted[0];
      const topIndex = entry.cards.findIndex((c) => c.id === topCard.id);
      const precision = entry.precisions[topIndex >= 0 ? topIndex : 0] ?? "address";
      const street = building.streetId ? map.streetById.get(building.streetId) : undefined;
      const porchPos = computePorchPosition(building, street);
      const dx = porchPos[0] - building.centroid[0];
      const dy = porchPos[1] - building.centroid[1];
      const dist = Math.hypot(dx, dy) || 1;
      const labelPos: XY = [
        porchPos[0] + (dx / dist) * 8.5,
        porchPos[1] + (dy / dist) * 8.5,
      ];
      groups.push({
        building,
        cards: sorted,
        topCard,
        precision,
        porchPos,
        labelPos,
        street,
      });
      targets.push({
        key: `b-${building.id}`,
        card: topCard,
        x: building.centroid[0],
        y: building.centroid[1],
      });
    }

    for (const sp of sPlacements) {
      targets.push({
        key: `sp-${sp.card.id}`,
        card: sp.card,
        x: sp.midPoint[0],
        y: sp.midPoint[1],
      });
    }

    // Reading order: top-to-bottom bands (32 m), then left-to-right.
    targets.sort((a, b) => {
      const rowDiff = Math.round(a.y / 32) - Math.round(b.y / 32);
      if (rowDiff !== 0) return rowDiff;
      return a.x - b.x;
    });

    groups.sort((a, b) => {
      const aSel = a.cards.some((c) => c.id === selectedCardId) ? 1 : 0;
      const bSel = b.cards.some((c) => c.id === selectedCardId) ? 1 : 0;
      return aSel - bSel;
    });

    return {
      buildingGroups: groups,
      litBuildingIds: litIds,
      streetPlacements: sPlacements,
      focusTargets: targets,
    };
  }, [placedCards, map, selectedCardId]);

  const aspect = size.w / Math.max(1, size.h);
  const wholeBoardViewBox = useMemo(() => {
    const bBounds = computeBuildingBounds(map);
    const clippedMap = clampToRadius(map.bounds, 750);
    const merged: MapBounds = {
      minX: Math.min(bBounds.minX, clippedMap.minX),
      minY: Math.min(bBounds.minY, clippedMap.minY),
      maxX: Math.max(bBounds.maxX, clippedMap.maxX),
      maxY: Math.max(bBounds.maxY, clippedMap.maxY),
    };
    return fitBoundsToViewBox(merged, aspect, 40);
  }, [map, aspect]);

  const initialViewBox: ViewBoxRect = useMemo(() => {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let hasLit = false;

    const expand = (x: number, y: number) => {
      hasLit = true;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    for (const g of buildingGroups) {
      expand(g.building.bbox.minX, g.building.bbox.minY);
      expand(g.building.bbox.maxX, g.building.bbox.maxY);
    }
    for (const sp of streetPlacements) {
      // Clamp distant road ends to the 750 m neighborhood window so the initial frame stays readable.
      for (const pt of sp.points) {
        if (Math.abs(pt[0]) <= 750 && Math.abs(pt[1]) <= 750) {
          expand(pt[0], pt[1]);
        }
      }
    }

    if (hasLit) {
      return fitBoundsToViewBox({ minX, minY, maxX, maxY }, aspect, 80);
    }
    return wholeBoardViewBox;
  }, [buildingGroups, streetPlacements, aspect, wholeBoardViewBox]);

  const maxViewW = wholeBoardViewBox.w;
  const minViewW = Math.max(60, Math.min(initialViewBox.w, wholeBoardViewBox.w) / 6);

  const clampViewBox = useCallback(
    (vb: ViewBoxRect): ViewBoxRect => {
      const clampedW = Math.max(minViewW, Math.min(maxViewW, vb.w));
      const clampedH = clampedW / Math.max(0.1, aspect);
      const minCenterX = wholeBoardViewBox.x;
      const maxCenterX = wholeBoardViewBox.x + wholeBoardViewBox.w;
      const minCenterY = wholeBoardViewBox.y;
      const maxCenterY = wholeBoardViewBox.y + wholeBoardViewBox.h;
      const cx = Math.max(minCenterX, Math.min(maxCenterX, vb.x + vb.w * 0.5));
      const cy = Math.max(minCenterY, Math.min(maxCenterY, vb.y + vb.h * 0.5));
      return {
        x: cx - clampedW * 0.5,
        y: cy - clampedH * 0.5,
        w: clampedW,
        h: clampedH,
      };
    },
    [minViewW, maxViewW, aspect, wholeBoardViewBox],
  );

  const [viewBox, setViewBox] = useState<ViewBoxRect>(initialViewBox);
  const viewBoxRef = useRef<ViewBoxRect>(initialViewBox);
  const animFrameRef = useRef<number | null>(null);
  const userInteractedRef = useRef(false);

  const updateViewBox = useCallback((next: ViewBoxRect) => {
    viewBoxRef.current = next;
    setViewBox(next);
  }, []);

  const cancelAnimation = useCallback(() => {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }
  }, []);

  const animateViewBox = useCallback(
    (rawTarget: ViewBoxRect) => {
      const target = clampViewBox(rawTarget);
      cancelAnimation();
      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (reduced) {
        updateViewBox(target);
        return;
      }

      const start = viewBoxRef.current;
      const startTime = performance.now();
      const durationMs = 300;

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / durationMs);
        const eased = 1 - Math.pow(1 - t, 3);
        updateViewBox({
          x: start.x + (target.x - start.x) * eased,
          y: start.y + (target.y - start.y) * eased,
          w: start.w + (target.w - start.w) * eased,
          h: start.h + (target.h - start.h) * eased,
        });
        if (t < 1) {
          animFrameRef.current = window.requestAnimationFrame(step);
        } else {
          animFrameRef.current = null;
        }
      };
      animFrameRef.current = window.requestAnimationFrame(step);
    },
    [clampViewBox, cancelAnimation, updateViewBox],
  );

  useEffect(() => () => cancelAnimation(), [cancelAnimation]);

  // Reset to initial framing when board/lit data first loads or container resizes before user interaction.
  useEffect(() => {
    if (!userInteractedRef.current && !selectedCardId) {
      updateViewBox(initialViewBox);
    }
  }, [initialViewBox, selectedCardId, updateViewBox]);

  // Smoothly frame the selected notice (and its match route, if present).
  useEffect(() => {
    if (!selectedCardId) return;
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    let found = false;

    const expand = (x: number, y: number) => {
      found = true;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    };

    for (const g of buildingGroups) {
      if (g.cards.some((c) => c.id === selectedCardId)) {
        expand(g.building.bbox.minX, g.building.bbox.minY);
        expand(g.building.bbox.maxX, g.building.bbox.maxY);
      }
    }
    for (const sp of streetPlacements) {
      if (sp.card.id === selectedCardId) {
        for (const pt of sp.points) {
          if (Math.abs(pt[0]) <= 750 && Math.abs(pt[1]) <= 750) {
            expand(pt[0], pt[1]);
          }
        }
      }
    }
    if (activeRoute) {
      for (const pt of activeRoute.points) {
        expand(pt[0], pt[1]);
      }
    }

    if (found) {
      const padM = Math.max(60, Math.min(110, (maxX - minX + maxY - minY) * 0.25 + 50));
      if (bottomSheetOpen) {
        // The sheet covers up to 58% of the stage, so frame the notice in the strip above it.
        const visibleFrac = 0.4;
        const fit = fitBoundsToViewBox({ minX, minY, maxX, maxY }, aspect / visibleFrac, padM * 0.6);
        const fullH = fit.w / Math.max(0.1, aspect);
        const cy = fit.y + fit.h * 0.5;
        animateViewBox({ x: fit.x, y: cy - (visibleFrac * fullH) / 2, w: fit.w, h: fullH });
      } else {
        animateViewBox(fitBoundsToViewBox({ minX, minY, maxX, maxY }, aspect, padM));
      }
    }
  }, [selectedCardId, activeRoute, bottomSheetOpen, buildingGroups, streetPlacements, aspect, animateViewBox]);

  // Pointer drag, pinch zoom, wheel zoom, double-tap zoom
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const dragStateRef = useRef<{
    startVb: ViewBoxRect;
    startPt: { x: number; y: number };
    pinchStartDist: number;
    pinchStartVb: ViewBoxRect;
    moved: boolean;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

  const zoomAtClientPoint = useCallback(
    (clientX: number, clientY: number, scaleFactor: number, animate = false) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      userInteractedRef.current = true;
      cancelAnimation();

      const vb = viewBoxRef.current;
      const fx = (clientX - rect.left) / rect.width;
      const fy = (clientY - rect.top) / rect.height;
      const anchorX = vb.x + fx * vb.w;
      const anchorY = vb.y + fy * vb.h;
      const nextW = vb.w * scaleFactor;
      const nextH = nextW / Math.max(0.1, aspect);
      const candidate = clampViewBox({
        x: anchorX - fx * nextW,
        y: anchorY - fy * nextH,
        w: nextW,
        h: nextH,
      });

      if (animate) {
        animateViewBox(candidate);
      } else {
        updateViewBox(candidate);
      }
    },
    [aspect, clampViewBox, cancelAnimation, updateViewBox, animateViewBox],
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY * 0.0018);
      zoomAtClientPoint(e.clientX, e.clientY, factor, false);
    };
    svg.addEventListener("wheel", handleWheel, { passive: false });
    return () => svg.removeEventListener("wheel", handleWheel);
  }, [zoomAtClientPoint]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    cancelAnimation();
    const pts = Array.from(pointersRef.current.values());

    if (pts.length === 1) {
      dragStateRef.current = {
        startVb: viewBoxRef.current,
        startPt: pts[0],
        pinchStartDist: 0,
        pinchStartVb: viewBoxRef.current,
        moved: false,
      };
    } else if (pts.length === 2) {
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      dragStateRef.current = {
        startVb: viewBoxRef.current,
        startPt: { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 },
        pinchStartDist: Math.max(10, dist),
        pinchStartVb: viewBoxRef.current,
        moved: true,
      };
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const drag = dragStateRef.current;
    const svg = svgRef.current;
    if (!drag || !svg) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pts = Array.from(pointersRef.current.values());
    if (pts.length === 1) {
      const dxPx = pts[0].x - drag.startPt.x;
      const dyPx = pts[0].y - drag.startPt.y;
      if (!drag.moved && Math.hypot(dxPx, dyPx) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        svg.setPointerCapture?.(e.pointerId);
      }
      userInteractedRef.current = true;
      const scaleX = drag.startVb.w / rect.width;
      const scaleY = drag.startVb.h / rect.height;
      updateViewBox(
        clampViewBox({
          x: drag.startVb.x - dxPx * scaleX,
          y: drag.startVb.y - dyPx * scaleY,
          w: drag.startVb.w,
          h: drag.startVb.h,
        }),
      );
    } else if (pts.length >= 2 && drag.pinchStartDist > 0) {
      userInteractedRef.current = true;
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const scale = drag.pinchStartDist / dist;
      const midX = (pts[0].x + pts[1].x) * 0.5;
      const midY = (pts[0].y + pts[1].y) * 0.5;
      const fx = (midX - rect.left) / rect.width;
      const fy = (midY - rect.top) / rect.height;
      const anchorX = drag.pinchStartVb.x + fx * drag.pinchStartVb.w;
      const anchorY = drag.pinchStartVb.y + fy * drag.pinchStartVb.h;
      const nextW = drag.pinchStartVb.w * scale;
      const nextH = nextW / Math.max(0.1, aspect);
      updateViewBox(
        clampViewBox({
          x: anchorX - fx * nextW,
          y: anchorY - fy * nextH,
          w: nextW,
          h: nextH,
        }),
      );
    }
  };

  const handlePointerUpOrCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    const wasMoved = dragStateRef.current?.moved ?? false;
    pointersRef.current.delete(e.pointerId);
    if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
      svgRef.current.releasePointerCapture(e.pointerId);
    }

    if (!wasMoved && pointersRef.current.size === 0 && e.target === e.currentTarget) {
      const now = Date.now();
      const prevTap = lastTapRef.current;
      if (
        prevTap &&
        now - prevTap.time < 320 &&
        Math.hypot(e.clientX - prevTap.x, e.clientY - prevTap.y) < 32
      ) {
        lastTapRef.current = null;
        const alreadyZoomedIn = viewBoxRef.current.w <= minViewW * 1.4;
        if (alreadyZoomedIn) {
          userInteractedRef.current = false;
          animateViewBox(initialViewBox);
        } else {
          zoomAtClientPoint(e.clientX, e.clientY, 0.5, true);
        }
        return;
      }
      lastTapRef.current = { time: now, x: e.clientX, y: e.clientY };
      onClearSelection?.();
    }

    if (pointersRef.current.size === 0) {
      dragStateRef.current = null;
    }
  };

  const handlePlacementKeyDown = (key: string, e: React.KeyboardEvent<SVGGElement>, card: CardDoc) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onSelectCard(card);
      return;
    }
    if (e.key === " ") {
      e.preventDefault();
      return;
    }
    if (
      e.key === "ArrowRight" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowUp"
    ) {
      if (focusTargets.length <= 1) return;
      e.preventDefault();
      const idx = focusTargets.findIndex((t) => t.key === key);
      if (idx === -1) return;
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1;
      const nextIdx = (idx + step + focusTargets.length) % focusTargets.length;
      const nextTarget = focusTargets[nextIdx];
      itemRefs.current.get(nextTarget.key)?.focus();
    }
  };

  const handlePlacementKeyUp = (e: React.KeyboardEvent<SVGGElement>, card: CardDoc) => {
    if (e.key === " ") {
      e.preventDefault();
      onSelectCard(card);
    }
  };

  const zoomAtViewportCenter = useCallback(
    (scaleFactor: number) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      zoomAtClientPoint(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, scaleFactor, true);
    },
    [zoomAtClientPoint],
  );

  const handleFitView = useCallback(() => {
    userInteractedRef.current = false;
    animateViewBox(initialViewBox);
  }, [animateViewBox, initialViewBox]);

  const defaultMetresPerPx = initialViewBox.w / Math.max(1, size.w);
  const currentMetresPerPx = viewBox.w / Math.max(1, size.w);
  const labelMetresPerPx = Math.min(
    defaultMetresPerPx * 1.15,
    Math.max(currentMetresPerPx, defaultMetresPerPx * 0.65),
  );
  const canZoomIn = viewBox.w > minViewW + 1;
  const canZoomOut = viewBox.w < maxViewW - 1;

  const orderedStreets = useMemo(() => sortStreetsForDraw(map.streets), [map.streets]);
  const streetPaths = useMemo(
    () =>
      orderedStreets.map((street) => ({
        street,
        d: street.polylines.map(polylineToSvgPath).filter(Boolean).join(" "),
        roadWidthM: roadWorldWidthM(street.roadClass, defaultMetresPerPx),
      })),
    [orderedStreets, defaultMetresPerPx],
  );

  const unlitBuildingsD = useMemo(() => {
    const unlit = map.buildings.filter((b) => !litBuildingIds.has(b.id));
    return combineBuildingPaths(unlit);
  }, [map.buildings, litBuildingIds]);

  const streetLabels = useMemo(
    () => computeStreetLabels(map, defaultMetresPerPx),
    [map, defaultMetresPerPx],
  );

  const curbDeltaM = 2 * currentMetresPerPx;
  const labelFontSize = 9.5 * labelMetresPerPx;
  const labelDy = 3.2 * labelMetresPerPx;
  const houseNumFontSize = 7.5 * currentMetresPerPx;
  const countFontSize = 8.5 * currentMetresPerPx;
  const porchSizeM = 3 * currentMetresPerPx;
  const pingSizeM = 9 * currentMetresPerPx;
  const routeLabelFontSize = 9 * currentMetresPerPx;
  const routeBoxW = activeRoute ? (activeRoute.label.length * 5.8 + 12) * currentMetresPerPx : 0;
  const routeBoxH = 15 * currentMetresPerPx;

  return (
    <div
      ref={wrapRef}
      className="night-map"
      data-first-render-ms={firstRenderMs !== null ? String(firstRenderMs) : undefined}
    >
      {onSkipToList && (
        <a
          href="#board-list-view"
          className="skip-link visually-hidden"
          onClick={(e) => {
            e.preventDefault();
            onSkipToList();
          }}
        >
          Skip to list of notices
        </a>
      )}

      <svg
        ref={svgRef}
        className="night-map__svg"
        viewBox={`${viewBox.x.toFixed(2)} ${viewBox.y.toFixed(2)} ${viewBox.w.toFixed(2)} ${viewBox.h.toFixed(2)}`}
        role="img"
        aria-label={`Night map of ${boardName} streets with lit houses`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
      >
        {/* Layer 1: Road curbs then road fills so intersections merge seamlessly */}
        <g aria-hidden="true">
          {streetPaths.map(({ street, d, roadWidthM }) =>
            d ? (
              <path
                key={`curb-${street.id}`}
                d={d}
                fill="none"
                stroke="var(--map-curb)"
                strokeWidth={roadWidthM + curbDeltaM}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : null,
          )}
          {streetPaths.map(({ street, d, roadWidthM }) =>
            d ? (
              <path
                key={`road-${street.id}`}
                d={d}
                fill="none"
                stroke="var(--map-road)"
                strokeWidth={roadWidthM}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ) : null,
          )}
        </g>

        {/* Layer 2: Unlit buildings in a single combined <path> */}
        <g aria-hidden="true">
          {unlitBuildingsD && (
            <path
              d={unlitBuildingsD}
              fill="var(--map-house)"
              stroke="var(--map-house-edge)"
              strokeWidth={0.75}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          )}
        </g>

        {/* Layer 3: Street labels inside roads */}
        <g aria-hidden="true">
          {streetLabels.map((lbl) => (
            <text
              key={lbl.streetId}
              x={lbl.x}
              y={lbl.y}
              dy={labelDy}
              textAnchor="middle"
              transform={`rotate(${lbl.angleDeg.toFixed(1)} ${lbl.x.toFixed(1)} ${lbl.y.toFixed(1)})`}
              fontFamily="var(--font-sans)"
              fontStyle="italic"
              fontSize={labelFontSize}
              letterSpacing="0.08em"
              fill="var(--map-label)"
            >
              {lbl.text}
            </text>
          ))}
        </g>

        {/* Layer 4: Street-only placements (2px colored line over the road) */}
        <g>
          {streetPlacements.map((sp) => {
            const key = `sp-${sp.card.id}`;
            const isSelected = sp.card.id === selectedCardId;
            const isHovered = !isSelected && sp.card.id === hoveredCardId;
            const isDimmed = Boolean(dimmedCardIds?.has(sp.card.id)) && !isSelected;
            const color = getStreetStrokeColor(sp.card);
            return (
              <g
                key={key}
                ref={(el) => {
                  if (el) itemRefs.current.set(key, el);
                  else itemRefs.current.delete(key);
                }}
                role="button"
                tabIndex={0}
                className="map-interactive"
                opacity={isDimmed ? 0.22 : undefined}
                aria-label={buildAriaLabel(sp.card)}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onHoverCard?.(sp.card.id)}
                onMouseLeave={() => onHoverCard?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCard(sp.card);
                }}
                onKeyDown={(e) => handlePlacementKeyDown(key, e, sp.card)}
                onKeyUp={(e) => handlePlacementKeyUp(e, sp.card)}
              >
                {sp.paths.map((d, i) => (
                  <g key={i}>
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={18 * currentMetresPerPx}
                      strokeLinecap="round"
                    />
                    {isSelected && (
                      <path
                        d={d}
                        fill="none"
                        stroke="var(--map-text)"
                        strokeWidth={5}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                    {isHovered && (
                      <path
                        d={d}
                        fill="none"
                        stroke="var(--map-text)"
                        strokeWidth={3.75}
                        strokeOpacity={0.75}
                        vectorEffect="non-scaling-stroke"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                    <path
                      d={d}
                      fill="none"
                      stroke={color}
                      strokeWidth={isSelected ? 3 : 2}
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                ))}
              </g>
            );
          })}
        </g>

        {/* Layer 5: Lit buildings, porch markers, house numbers, multi-notice counts, ping rings */}
        <g>
          {buildingGroups.map((group) => {
            const { building, cards, topCard, precision, porchPos, labelPos } = group;
            const key = `b-${building.id}`;
            const d = ringToSvgPath(building.ring);
            const paint = getBuildingPaint(topCard);
            const isSelected = cards.some((c) => c.id === selectedCardId);
            const isHovered = !isSelected && hoveredCardId !== null && cards.some((c) => c.id === hoveredCardId);
            const isDimmed =
              Boolean(dimmedCardIds && cards.length > 0 && cards.every((c) => dimmedCardIds.has(c.id))) &&
              !isSelected;
            const isEstimated = precision === "estimated";
            const houseNumLabel =
              building.houseNumberText ??
              (building.houseNumber !== null ? String(building.houseNumber) : null);

            return (
              <g
                key={key}
                ref={(el) => {
                  if (el) itemRefs.current.set(key, el);
                  else itemRefs.current.delete(key);
                }}
                role="button"
                tabIndex={0}
                className="map-interactive"
                opacity={isDimmed ? 0.22 : undefined}
                aria-label={buildAriaLabel(topCard)}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onHoverCard?.(topCard.id)}
                onMouseLeave={() => onHoverCard?.(null)}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectCard(topCard);
                }}
                onKeyDown={(e) => handlePlacementKeyDown(key, e, topCard)}
                onKeyUp={(e) => handlePlacementKeyUp(e, topCard)}
              >
                <circle
                  cx={building.centroid[0]}
                  cy={building.centroid[1]}
                  r={14 * currentMetresPerPx}
                  fill="transparent"
                />

                {paint.isCritical && !isDimmed && (
                  <>
                    <rect
                      x={building.centroid[0] - pingSizeM * 0.5}
                      y={building.centroid[1] - pingSizeM * 0.5}
                      width={pingSizeM}
                      height={pingSizeM}
                      className="map-ping"
                    />
                    <rect
                      x={building.centroid[0] - pingSizeM * 0.5}
                      y={building.centroid[1] - pingSizeM * 0.5}
                      width={pingSizeM}
                      height={pingSizeM}
                      className="map-ping map-ping--b"
                    />
                  </>
                )}

                {isSelected && (
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--map-text)"
                    strokeWidth={3}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                  />
                )}

                {isHovered && (
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--map-text)"
                    strokeWidth={1.75}
                    strokeOpacity={0.75}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                  />
                )}

                <path
                  d={d}
                  fill={paint.fill}
                  stroke={paint.stroke}
                  strokeWidth={paint.strokeWidth}
                  strokeDasharray={isEstimated ? "3 2" : undefined}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />

                {paint.porchFill && (
                  <rect
                    x={porchPos[0] - porchSizeM * 0.5}
                    y={porchPos[1] - porchSizeM * 0.5}
                    width={porchSizeM}
                    height={porchSizeM}
                    fill={paint.porchFill}
                  />
                )}

                {houseNumLabel && (
                  <text
                    x={labelPos[0]}
                    y={labelPos[1]}
                    dy={2.5 * currentMetresPerPx}
                    textAnchor="middle"
                    fontFamily="var(--font-mono)"
                    fontSize={houseNumFontSize}
                    fill="var(--map-num)"
                  >
                    {houseNumLabel}
                  </text>
                )}

                {cards.length > 1 && (
                  <text
                    x={building.bbox.maxX + 2.5 * currentMetresPerPx}
                    y={building.bbox.minY + 3 * currentMetresPerPx}
                    fontFamily="var(--font-mono)"
                    fontWeight={500}
                    fontSize={countFontSize}
                    fill="var(--map-text)"
                  >
                    ×{cards.length}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Layer 6: Match walking route and boxed distance label */}
        {activeRoute && selectedCardId && (
          <g key={`route-${selectedCardId}-${activeRoute.distanceM}`} aria-hidden="true">
            <path
              d={polylineToSvgPath(activeRoute.points)}
              pathLength={1}
              className="map-route"
            />
            <g className="map-route-label">
              <rect
                x={activeRoute.labelPos[0] - routeBoxW * 0.5}
                y={activeRoute.labelPos[1] - routeBoxH * 0.5}
                width={routeBoxW}
                height={routeBoxH}
                fill="var(--map-night)"
                stroke="var(--map-lit-deep)"
                strokeWidth={0.75}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={activeRoute.labelPos[0]}
                y={activeRoute.labelPos[1]}
                dy={3 * currentMetresPerPx}
                textAnchor="middle"
                fontFamily="var(--font-mono)"
                fontSize={routeLabelFontSize}
                fill="var(--map-lit)"
              >
                {activeRoute.label}
              </text>
            </g>
          </g>
        )}
      </svg>

      <div className="night-map__controls" role="group" aria-label="Map zoom controls">
        <button
          type="button"
          className="night-map__ctrl-btn"
          aria-label="Zoom in"
          disabled={!canZoomIn}
          onClick={() => zoomAtViewportCenter(0.65)}
        >
          +
        </button>
        <button
          type="button"
          className="night-map__ctrl-btn"
          aria-label="Zoom out"
          disabled={!canZoomOut}
          onClick={() => zoomAtViewportCenter(1 / 0.65)}
        >
          −
        </button>
        <button
          type="button"
          className="night-map__ctrl-btn night-map__ctrl-btn--fit"
          aria-label="Reset view to all notices"
          onClick={handleFitView}
        >
          Fit
        </button>
      </div>

      <div className="night-map__attribution">{MAP_ATTRIBUTION}</div>
      {children}
    </div>
  );
}
