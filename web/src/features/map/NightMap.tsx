import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { getMarginBadge } from "../../lib/display";
import { formatRelativeTime } from "../../lib/format";
import {
  MAP_ATTRIBUTION,
  MAP_RADIUS_M,
  pointAlongStreet,
  type DecodedBuilding,
  type DecodedMap,
  type DecodedStreet,
  type MapBounds,
  type XY,
} from "../../lib/mapdata";
import type { Placement } from "../../lib/placement";
import type { OrienteeringResult } from "../../lib/orienteering";
import type { CardDoc, CardHazardBlockage } from "../../lib/types";
import {
  findNearestGraphNode,
  type AttributedStreetGraph,
  type IsolatedIsland,
  type TopologyAnalysis,
} from "./hazardGraph";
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
  radiusM?: number | null;
  placedCards: readonly PlacedCardItem[];
  selectedCardId: string | null;
  dimmedCardIds?: ReadonlySet<string>;
  hoveredCardId?: string | null;
  onHoverCard?: (cardId: string | null) => void;
  activeRoute: MatchRoute | null;
  hazardGraph?: AttributedStreetGraph | null;
  topology?: TopologyAnalysis | null;
  focusedIsland?: IsolatedIsland | null;
  streetLastHeardMs?: ReadonlyMap<string, number>;
  nowMs?: number;
  hideKey?: boolean;
  walkingTour?: OrienteeringResult | null;
  matchedCardId?: string;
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
  labelPos: XY;
  street: DecodedStreet | undefined;
}

interface StreetLightSegment {
  card: CardDoc;
  street: DecodedStreet;
  paths: string[];
  points: XY[];
  midPoint: XY;
  anchorPoint: XY;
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

function getBuildingPaint(card: CardDoc) {
  if (card.status === "resolved") return { fill: "var(--map-house)", stroke: "var(--map-label)" };
  if (card.kind === "offer") return { fill: "var(--map-night)", stroke: "var(--map-offer)" };
  if (card.kind === "info") return { fill: "var(--map-night)", stroke: "var(--map-update)" };
  return { fill: getStreetStrokeColor(card), stroke: "var(--map-night)" };
}

function getStreetStrokeColor(card: CardDoc): string {
  if (card.status === "resolved") return "var(--map-label)";
  if (card.kind === "offer") return "var(--map-offer)";
  if (card.kind === "info") return "var(--map-update)";
  if (card.urgency === "critical") return "var(--map-crit)";
  return card.aiSource === "on_device" ? "var(--lamp)" : "var(--map-cloud)";
}

function buildAriaLabel(card: CardDoc): string {
  const label = getMarginBadge(card);
  const where = card.locationHint ?? "placed on map";
  const when = formatRelativeTime(card.clientCreatedAt);
  const source = card.aiSource === "on_device" ? "sorted on a phone" : "sorted in the cloud";
  return `${label.word}. ${card.summary}. ${where}, ${when}, ${source}`;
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
  radiusM = null,
  placedCards,
  selectedCardId,
  dimmedCardIds,
  hoveredCardId = null,
  onHoverCard,
  activeRoute,
  hazardGraph = null,
  topology = null,
  focusedIsland = null,
  streetLastHeardMs,
  nowMs,
  hideKey = false,
  walkingTour = null,
  matchedCardId,
  bottomSheetOpen = false,
  onSelectCard,
  onClearSelection,
  onSkipToList,
  onFirstRenderMs,
  children,
}: NightMapProps) {
  const uid = useId().replace(/:/g, "");
  const islandPatternId = `islandHatch-${uid}`;
  const wirePatternId = `wireHatch-${uid}`;
  const [keyOpen, setKeyOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const itemRefs = useRef<Map<string, SVGGElement>>(new Map());
  const [fallbackNowMs] = useState(() => Date.now());
  const effectiveNowMs = nowMs ?? fallbackNowMs;
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 390, h: 520 });
  const [mountPerfMs] = useState<number>(() =>
    typeof performance !== "undefined" ? performance.now() : 0,
  );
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
    const elapsed = Math.max(0.1, performance.now() - mountPerfMs);
    setFirstRenderMs(Number(elapsed.toFixed(1)));
    onFirstRenderMs?.(elapsed);
  }, [map, mountPerfMs, onFirstRenderMs]);

  const { buildingGroups, litBuildingIds, streetPlacements, focusTargets } = useMemo(() => {
    const byBuilding = new Map<
      string,
      { cards: CardDoc[]; precisions: Array<"gps" | "address" | "estimated"> }
    >();
    const rawStreetPlacements: Array<{
      card: CardDoc;
      street: DecodedStreet;
      from: number;
      to: number;
    }> = [];

    for (const { card, placement } of placedCards) {
      if (placement.kind === "house") {
        const entry = byBuilding.get(placement.buildingId) ?? { cards: [], precisions: [] };
        entry.cards.push(card);
        entry.precisions.push(placement.precision);
        byBuilding.set(placement.buildingId, entry);
      } else if (placement.kind === "street") {
        const street = map.streetById.get(placement.streetId);
        if (!street) continue;
        rawStreetPlacements.push({ card, street, from: placement.from, to: placement.to });
      }
    }

    // Distribute markers evenly along a street when multiple notices share the same street
    // (especially important on streets-only maps with 0 buildings).
    const rawByStreet = new Map<string, number>();
    for (const item of rawStreetPlacements) {
      rawByStreet.set(item.street.id, (rawByStreet.get(item.street.id) ?? 0) + 1);
    }
    const seenByStreet = new Map<string, number>();
    const sPlacements: StreetLightSegment[] = rawStreetPlacements.map((item) => {
      const lines = extractStreetSubpath(item.street, item.from, item.to);
      const flatPts = lines.flat();
      const midPoint =
        flatPts.length > 0 ? flatPts[Math.floor(flatPts.length / 2)] : ([0, 0] as XY);
      const totalOnStreet = rawByStreet.get(item.street.id) ?? 1;
      const idxOnStreet = seenByStreet.get(item.street.id) ?? 0;
      seenByStreet.set(item.street.id, idxOnStreet + 1);
      const frac = totalOnStreet <= 1 ? 0.5 : (idxOnStreet + 1) / (totalOnStreet + 1);
      const anchorPosM = item.from + (item.to - item.from) * frac;
      const anchorPoint =
        item.street.totalLengthM > 0 ? pointAlongStreet(item.street, anchorPosM) : midPoint;
      return {
        card: item.card,
        street: item.street,
        paths: lines.map(polylineToSvgPath).filter(Boolean),
        points: flatPts,
        midPoint,
        anchorPoint,
      };
    });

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
        x: sp.anchorPoint[0],
        y: sp.anchorPoint[1],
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

  const mapWindowRadiusM = Math.max(300, Math.min(750, Math.round((radiusM ?? MAP_RADIUS_M) * 1.25)));

  const aspect = size.w / Math.max(1, size.h);
  const wholeBoardViewBox = useMemo(() => {
    const bBounds = computeBuildingBounds(map);
    const clippedMap = clampToRadius(map.bounds, mapWindowRadiusM);
    const merged: MapBounds = {
      minX: Math.min(bBounds.minX, clippedMap.minX),
      minY: Math.min(bBounds.minY, clippedMap.minY),
      maxX: Math.max(bBounds.maxX, clippedMap.maxX),
      maxY: Math.max(bBounds.maxY, clippedMap.maxY),
    };
    return fitBoundsToViewBox(merged, aspect, 40);
  }, [map, aspect, mapWindowRadiusM]);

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
      // Clamp distant road ends to the neighborhood radius window so the initial frame stays readable.
      for (const pt of sp.points) {
        if (Math.abs(pt[0]) <= mapWindowRadiusM && Math.abs(pt[1]) <= mapWindowRadiusM) {
          expand(pt[0], pt[1]);
        }
      }
    }

    if (hasLit) {
      return fitBoundsToViewBox({ minX, minY, maxX, maxY }, aspect, 80);
    }
    return wholeBoardViewBox;
  }, [buildingGroups, streetPlacements, aspect, wholeBoardViewBox, mapWindowRadiusM]);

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
          if (Math.abs(pt[0]) <= mapWindowRadiusM && Math.abs(pt[1]) <= mapWindowRadiusM) {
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
  }, [selectedCardId, activeRoute, bottomSheetOpen, buildingGroups, streetPlacements, aspect, animateViewBox, mapWindowRadiusM]);

  useEffect(() => {
    if (!focusedIsland || !hazardGraph) return;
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
    const compSet = new Set([focusedIsland.componentId]);
    for (let i = 0; i < hazardGraph.nodes.length; i += 1) {
      if (topology && compSet.has(topology.componentByNode[i] ?? -1)) {
        expand(hazardGraph.nodes[i][0], hazardGraph.nodes[i][1]);
      }
    }
    if (focusedIsland.nearestSeveredEdgeMidpoint) {
      expand(focusedIsland.nearestSeveredEdgeMidpoint[0], focusedIsland.nearestSeveredEdgeMidpoint[1]);
    }
    if (found) {
      animateViewBox(fitBoundsToViewBox({ minX, minY, maxX, maxY }, aspect, 70));
    }
  }, [focusedIsland, hazardGraph, topology, aspect, animateViewBox]);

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
  const effectiveMetresPerPx = Math.max(
    viewBox.w / Math.max(1, size.w),
    viewBox.h / Math.max(1, size.h),
  );
  const hitRadiusM = 24 * effectiveMetresPerPx;
  const labelMetresPerPx = Math.min(
    defaultMetresPerPx * 1.15,
    Math.max(currentMetresPerPx, defaultMetresPerPx * 0.65),
  );
  const canZoomIn = viewBox.w > minViewW + 1;
  const canZoomOut = viewBox.w < maxViewW - 1;

  const cardById = useMemo(
    () => new Map(placedCards.map((p) => [p.card.id, p.card])),
    [placedCards],
  );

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

  const focusedIslandId = focusedIsland?.componentId ?? null;
  const {
    regularUnlitBuildingsD,
    islandUnlitBuildingsD,
    islandTags,
  } = useMemo(() => {
    const islandCompIds = new Set(
      topology?.isolatedIslands.map((isl) => isl.componentId) ?? [],
    );
    const regular: DecodedBuilding[] = [];
    const islandOnly: DecodedBuilding[] = [];
    const boundsByComp = new Map<number, { minX: number; minY: number; maxX: number; maxY: number }>();

    const nodes = hazardGraph?.nodes ?? [];
    const compByNode = topology?.componentByNode ?? [];
    const canClassify = islandCompIds.size > 0 && nodes.length > 0 && compByNode.length === nodes.length;

    for (const b of map.buildings) {
      let compId = -1;
      if (canClassify) {
        const snapped = findNearestGraphNode(b.centroid, nodes, 60);
        if (snapped !== null) {
          compId = compByNode[snapped] ?? -1;
        }
      }
      const inIsland = compId >= 0 && islandCompIds.has(compId);
      if (inIsland) {
        const cur = boundsByComp.get(compId) ?? {
          minX: Number.POSITIVE_INFINITY,
          minY: Number.POSITIVE_INFINITY,
          maxX: Number.NEGATIVE_INFINITY,
          maxY: Number.NEGATIVE_INFINITY,
        };
        cur.minX = Math.min(cur.minX, b.centroid[0]);
        cur.minY = Math.min(cur.minY, b.centroid[1]);
        cur.maxX = Math.max(cur.maxX, b.centroid[0]);
        cur.maxY = Math.max(cur.maxY, b.centroid[1]);
        boundsByComp.set(compId, cur);
      }

      if (!litBuildingIds.has(b.id)) {
        if (inIsland) {
          islandOnly.push(b);
        } else {
          regular.push(b);
        }
      }
    }

    const tags: Array<{ id: number; text: string; x: number; y: number }> = [];
    if (topology) {
      const hasBuildings = map.buildings.length > 0;
      const sourceIslands = focusedIslandId !== null
        ? topology.isolatedIslands.filter((isl) => isl.componentId === focusedIslandId)
        : topology.isolatedIslands.filter((isl) => !hasBuildings || isl.buildingCount > 0);
      const minSepX = 95 * effectiveMetresPerPx;
      const minSepY = 24 * effectiveMetresPerPx;

      for (const isl of sourceIslands) {
        const box = boundsByComp.get(isl.componentId);
        const anchor: XY | null = box
          ? [(box.minX + box.maxX) * 0.5, box.minY - 8 * currentMetresPerPx]
          : isl.nearestSeveredEdgeMidpoint;
        if (!anchor) continue;
        if (focusedIslandId === null) {
          const collides = tags.some(
            (other) => Math.abs(other.x - anchor[0]) < minSepX && Math.abs(other.y - anchor[1]) < minSepY,
          );
          if (collides) continue;
        }
        tags.push({
          id: isl.componentId,
          text: `Cut off · ${isl.buildingCount} ${isl.buildingCount === 1 ? "home" : "homes"}`,
          x: anchor[0],
          y: anchor[1],
        });
        if (focusedIslandId === null && tags.length >= 2) break;
      }
    }

    return {
      regularUnlitBuildingsD: combineBuildingPaths(regular),
      islandUnlitBuildingsD: combineBuildingPaths(islandOnly),
      islandTags: tags,
    };
  }, [map.buildings, litBuildingIds, topology, hazardGraph, currentMetresPerPx, effectiveMetresPerPx, focusedIslandId]);

  const streetLabels = useMemo(
    () => computeStreetLabels(map, defaultMetresPerPx),
    [map, defaultMetresPerPx],
  );

  const walkingChevrons = useMemo(() => {
    if (!walkingTour || walkingTour.polylinePoints.length < 2) return [];
    const pts = walkingTour.polylinePoints;
    const chevrons: Array<{ x: number; y: number; deg: number }> = [];
    let accum = 0;
    const intervalM = 60;
    for (let i = 1; i < pts.length; i += 1) {
      const [x1, y1] = pts[i - 1];
      const [x2, y2] = pts[i];
      const seg = Math.hypot(x2 - x1, y2 - y1);
      if (seg < 2) continue;
      accum += seg;
      if (accum >= intervalM) {
        accum = 0;
        const mx = (x1 + x2) * 0.5;
        const my = (y1 + y2) * 0.5;
        const deg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
        chevrons.push({ x: mx, y: my, deg });
      }
    }
    return chevrons;
  }, [walkingTour]);

  const curbDeltaM = 2 * currentMetresPerPx;
  const labelFontSize = 9.5 * labelMetresPerPx;
  const labelDy = 3.2 * labelMetresPerPx;
  const houseNumFontSize = 7.5 * currentMetresPerPx;
  const countFontSize = 8.5 * currentMetresPerPx;
  const routeLabelFontSize = 9 * currentMetresPerPx;
  const stopSquarePx = 18 * effectiveMetresPerPx;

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
        role="group"
        aria-label={`Night map of ${boardName} streets with lit houses and hazards`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUpOrCancel}
        onPointerCancel={handlePointerUpOrCancel}
      >
        <defs>
          <pattern id={islandPatternId} width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="var(--map-hazard)" strokeOpacity={0.35} strokeWidth="1.4" />
          </pattern>
          <pattern id={wirePatternId} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" stroke="var(--map-hazard)" strokeOpacity={0.5} strokeWidth="1.1" />
          </pattern>
        </defs>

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

        {/* Layer 2: Unlit regular + cut-off island buildings */}
        <g aria-hidden="true">
          {regularUnlitBuildingsD && (
            <path
              d={regularUnlitBuildingsD}
              fill="var(--map-house)"
              stroke="var(--map-house-edge)"
              strokeWidth={0.75}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          )}
          {islandUnlitBuildingsD && (
            <path
              d={islandUnlitBuildingsD}
              fill={`url(#${islandPatternId})`}
              stroke="var(--map-hazard)"
              strokeOpacity={0.65}
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          )}
        </g>

        {/* Layer 3: Street labels inside roads (italic --map-stale with no-word age when > 2h) */}
        <g aria-hidden="true">
          {streetLabels.map((lbl) => {
            const lastHeard = streetLastHeardMs?.get(lbl.streetId);
            const staleHours =
              lastHeard !== undefined && effectiveNowMs - lastHeard > 2 * 3_600_000
                ? Math.max(2, Math.floor((effectiveNowMs - lastHeard) / 3_600_000))
                : null;
            const displayText = staleHours !== null ? `${lbl.text} · no word ${staleHours}h` : lbl.text;
            return (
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
                fill={staleHours !== null ? "var(--map-stale)" : "var(--map-text-2)"}
              >
                {displayText}
              </text>
            );
          })}

          {islandTags.map((tag) => {
            const fontSize = 9.5 * effectiveMetresPerPx;
            const boxW = (tag.text.length * 5.6 + 10) * effectiveMetresPerPx;
            const boxH = 15 * effectiveMetresPerPx;
            return (
              <g key={`island-tag-${tag.id}`}>
                <rect
                  x={tag.x - boxW * 0.5}
                  y={tag.y - boxH + 3.5 * effectiveMetresPerPx}
                  width={boxW}
                  height={boxH}
                  rx={3 * effectiveMetresPerPx}
                  fill="var(--map-night)"
                  fillOpacity={0.9}
                />
                <text
                  x={tag.x}
                  y={tag.y}
                  textAnchor="middle"
                  fontFamily="var(--font-sans)"
                  fontWeight={600}
                  fontSize={fontSize}
                  fill="var(--map-hazard)"
                >
                  {tag.text}
                </text>
              </g>
            );
          })}
        </g>

        {/* Layer 4: Street-only placements (2px colored line over the road) */}
        <g>
          {streetPlacements.map((sp) => {
            const key = `sp-${sp.card.id}`;
            const isSelected = sp.card.id === selectedCardId;
            const isHovered = !isSelected && sp.card.id === hoveredCardId;
            const isMatched = sp.card.id === matchedCardId;
            const isDimmed = !isSelected && !isMatched &&
              (selectedCardId !== null || Boolean(dimmedCardIds?.has(sp.card.id)));
            const color = getStreetStrokeColor(sp.card);
            const paint = getBuildingPaint(sp.card);
            const isCriticalLit =
              sp.card.status !== "resolved" &&
              sp.card.kind === "need" &&
              sp.card.urgency === "critical";
            const markerSize = (isSelected ? 11 : 9) * effectiveMetresPerPx;
            const halfMarker = markerSize * 0.5;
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
                opacity={isDimmed ? 0.45 : undefined}
                aria-label={buildAriaLabel(sp.card)}
                aria-pressed={isSelected}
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
                <circle
                  cx={sp.anchorPoint[0]}
                  cy={sp.anchorPoint[1]}
                  r={hitRadiusM}
                  fill="transparent"
                />
                {sp.paths.map((d, i) => (
                  <g key={i}>
                    <path
                      d={d}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={46 * effectiveMetresPerPx}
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
                      strokeWidth={isSelected ? 3.5 : 2.5}
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </g>
                ))}
                {(isCriticalLit || isSelected) && (
                  <rect
                    x={sp.anchorPoint[0] - halfMarker - 1.5 * effectiveMetresPerPx}
                    y={sp.anchorPoint[1] - halfMarker - 1.5 * effectiveMetresPerPx}
                    width={markerSize + 3 * effectiveMetresPerPx}
                    height={markerSize + 3 * effectiveMetresPerPx}
                    rx={1.5 * effectiveMetresPerPx}
                    fill="none"
                    stroke="var(--map-text)"
                    strokeWidth={isSelected ? 2 : 1.5}
                    vectorEffect="non-scaling-stroke"
                  />
                )}
                <rect
                  x={sp.anchorPoint[0] - halfMarker}
                  y={sp.anchorPoint[1] - halfMarker}
                  width={markerSize}
                  height={markerSize}
                  rx={1.5 * effectiveMetresPerPx}
                  fill={paint.fill}
                  stroke={isCriticalLit ? "var(--map-night)" : isSelected ? "var(--map-text)" : paint.stroke}
                  strokeWidth={isSelected ? 2 : 1.5}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            );
          })}
        </g>

        {/* Layer 4b: Ordnance Survey Hazard Strokes */}
        {hazardGraph && (
          <g>
            {hazardGraph.edges.map((edge) => {
              if (edge.passableFoot && edge.passableVehicle) return null;
              const [[x1, y1], [x2, y2]] = edge.polyline;
              const segLen = Math.hypot(x2 - x1, y2 - y1) || 1;
              const ux = (x2 - x1) / segLen;
              const uy = (y2 - y1) / segLen;
              const nx = -uy;
              const ny = ux;
              const [mx, my] = edge.midpoint;
              const cutHalf = 5 * effectiveMetresPerPx;

              let blockage: CardHazardBlockage = edge.passableFoot ? "vehicle_only" : "impassable_all";
              let hazardCard: CardDoc | undefined;
              for (const cid of edge.hazardCardIds) {
                const c = cardById.get(cid);
                if (!c) continue;
                if (!hazardCard) hazardCard = c;
                if (c.hazard?.blockage === "live_wire_avoid") {
                  blockage = "live_wire_avoid";
                  hazardCard = c;
                  break;
                }
                if (c.hazard?.blockage === "impassable_all") {
                  blockage = "impassable_all";
                  hazardCard = c;
                }
              }

              const hazardLabel =
                blockage === "live_wire_avoid"
                  ? `Keep clear, downed wire hazard on ${edge.streetName}`
                  : blockage === "impassable_all"
                    ? `Road closed hazard on ${edge.streetName}`
                    : `Foot only hazard on ${edge.streetName}`;

              if (blockage === "live_wire_avoid") {
                const bandHalf = 9 * effectiveMetresPerPx;
                const bandPts = `${(x1 + nx * bandHalf).toFixed(1)},${(y1 + ny * bandHalf).toFixed(1)} ${(x2 + nx * bandHalf).toFixed(1)},${(y2 + ny * bandHalf).toFixed(1)} ${(x2 - nx * bandHalf).toFixed(1)},${(y2 - ny * bandHalf).toFixed(1)} ${(x1 - nx * bandHalf).toFixed(1)},${(y1 - ny * bandHalf).toFixed(1)}`;
                const steps = Math.max(4, Math.min(12, Math.round(segLen / (6 * effectiveMetresPerPx))));
                const amp = 4.5 * effectiveMetresPerPx;
                const zig: string[] = [`M${x1.toFixed(1)} ${y1.toFixed(1)}`];
                for (let k = 1; k < steps; k += 1) {
                  const t = k / steps;
                  const sign = k % 2 === 1 ? 1 : -1;
                  const zx = x1 + (x2 - x1) * t + nx * amp * sign;
                  const zy = y1 + (y2 - y1) * t + ny * amp * sign;
                  zig.push(`L${zx.toFixed(1)} ${zy.toFixed(1)}`);
                }
                zig.push(`L${x2.toFixed(1)} ${y2.toFixed(1)}`);

                return (
                  <g
                    key={`haz-wire-${edge.edgeId}`}
                    role={hazardCard ? "button" : undefined}
                    tabIndex={hazardCard ? 0 : undefined}
                    className={hazardCard ? "map-interactive" : undefined}
                    aria-label={hazardLabel}
                    onClick={(e) => {
                      if (!hazardCard) return;
                      e.stopPropagation();
                      onSelectCard(hazardCard);
                    }}
                    onKeyDown={(e) => {
                      if (hazardCard && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onSelectCard(hazardCard);
                      }
                    }}
                  >
                    <circle cx={mx} cy={my} r={hitRadiusM} fill="transparent" />
                    <polygon points={bandPts} fill={`url(#${wirePatternId})`} stroke="var(--map-hazard)" strokeOpacity={0.3} strokeWidth={0.8} vectorEffect="non-scaling-stroke" />
                    <path d={zig.join(" ")} fill="none" stroke="var(--map-hazard)" strokeWidth={1.8} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
                    <text x={mx + nx * (bandHalf + 5 * effectiveMetresPerPx)} y={my + ny * (bandHalf + 5 * effectiveMetresPerPx)} textAnchor="middle" fontFamily="var(--font-sans)" fontWeight={600} fontSize={9 * effectiveMetresPerPx} fill="var(--map-hazard)">
                      keep clear
                    </text>
                  </g>
                );
              }

              if (blockage === "impassable_all") {
                return (
                  <g
                    key={`haz-closed-${edge.edgeId}`}
                    role={hazardCard ? "button" : undefined}
                    tabIndex={hazardCard ? 0 : undefined}
                    className={hazardCard ? "map-interactive" : undefined}
                    aria-label={hazardLabel}
                    onClick={(e) => {
                      if (!hazardCard) return;
                      e.stopPropagation();
                      onSelectCard(hazardCard);
                    }}
                    onKeyDown={(e) => {
                      if (hazardCard && (e.key === "Enter" || e.key === " ")) {
                        e.preventDefault();
                        onSelectCard(hazardCard);
                      }
                    }}
                  >
                    <circle cx={mx} cy={my} r={hitRadiusM} fill="transparent" />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="var(--map-hazard)"
                      strokeWidth={4}
                      strokeDasharray="6 5"
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="butt"
                    />
                    <line
                      x1={x1 - nx * cutHalf}
                      y1={y1 - ny * cutHalf}
                      x2={x1 + nx * cutHalf}
                      y2={y1 + ny * cutHalf}
                      stroke="var(--map-hazard)"
                      strokeWidth={2.4}
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="round"
                    />
                    <line
                      x1={x2 - nx * cutHalf}
                      y1={y2 - ny * cutHalf}
                      x2={x2 + nx * cutHalf}
                      y2={y2 + ny * cutHalf}
                      stroke="var(--map-hazard)"
                      strokeWidth={2.4}
                      vectorEffect="non-scaling-stroke"
                      strokeLinecap="round"
                    />
                    {segLen >= 24 * effectiveMetresPerPx && (
                      <text x={mx} y={my - 7 * effectiveMetresPerPx} textAnchor="middle" fontFamily="var(--font-sans)" fontWeight={600} fontSize={9 * effectiveMetresPerPx} fill="var(--map-hazard)">
                        Road closed
                      </text>
                    )}
                  </g>
                );
              }

              return (
                <g
                  key={`haz-foot-${edge.edgeId}`}
                  role={hazardCard ? "button" : undefined}
                  tabIndex={hazardCard ? 0 : undefined}
                  className={hazardCard ? "map-interactive" : undefined}
                  aria-label={hazardLabel}
                  onClick={(e) => {
                    if (!hazardCard) return;
                    e.stopPropagation();
                    onSelectCard(hazardCard);
                  }}
                  onKeyDown={(e) => {
                    if (hazardCard && (e.key === "Enter" || e.key === " ")) {
                      e.preventDefault();
                      onSelectCard(hazardCard);
                    }
                  }}
                >
                  <circle cx={mx} cy={my} r={hitRadiusM} fill="transparent" />
                  <line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="var(--map-foot)"
                    strokeWidth={1.6}
                    strokeDasharray="1 4"
                    vectorEffect="non-scaling-stroke"
                    strokeLinecap="round"
                  />
                  {segLen >= 28 * effectiveMetresPerPx && (
                    <text x={mx} y={my - 6 * effectiveMetresPerPx} textAnchor="middle" fontFamily="var(--font-sans)" fontWeight={600} fontSize={9 * effectiveMetresPerPx} fill="var(--map-foot)">
                      foot only
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        )}

        {/* Layer 5: Lit buildings (with double perimeter for critical deuteranopia safety & >=44px hit bounds) */}
        <g>
          {buildingGroups.map((group) => {
            const { building, cards, topCard, precision, labelPos } = group;
            const key = `b-${building.id}`;
            const d = ringToSvgPath(building.ring);
            const paint = getBuildingPaint(topCard);
            const isCriticalLit =
              topCard.status !== "resolved" &&
              topCard.kind === "need" &&
              topCard.urgency === "critical";
            const isSelected = cards.some((c) => c.id === selectedCardId);
            const isHovered = !isSelected && hoveredCardId !== null && cards.some((c) => c.id === hoveredCardId);
            const isMatched = cards.some((card) => card.id === matchedCardId);
            const isDimmed = !isSelected && !isMatched &&
              (selectedCardId !== null || cards.every((card) => dimmedCardIds?.has(card.id)));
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
                opacity={isDimmed ? 0.45 : undefined}
                aria-label={buildAriaLabel(topCard)}
                aria-pressed={isSelected}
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
                  r={hitRadiusM}
                  fill="transparent"
                />

                {(isCriticalLit || isSelected) && (
                  <path
                    d={d}
                    fill="none"
                    stroke="var(--map-text)"
                    strokeWidth={isSelected ? 4 : 3.2}
                    vectorEffect="non-scaling-stroke"
                    strokeLinejoin="round"
                  />
                )}

                {isHovered && !isSelected && (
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
                  stroke={isCriticalLit ? "var(--map-night)" : isSelected ? "var(--map-text)" : paint.stroke}
                  strokeWidth={isSelected ? 2 : 1.5}
                  strokeDasharray={isEstimated || topCard.kind === "info" ? "3 2" : undefined}
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />

                {houseNumLabel && (
                  <text
                    x={labelPos[0]}
                    y={labelPos[1]}
                    dy={2.5 * currentMetresPerPx}
                    textAnchor="middle"
                    fontFamily="var(--font-sans)"
                    fontSize={houseNumFontSize}
                    fill={isSelected ? "var(--map-text)" : "var(--map-text-2)"}
                  >
                    {houseNumLabel}
                  </text>
                )}

                {cards.length > 1 && (
                  <text
                    x={building.bbox.maxX + 2.5 * currentMetresPerPx}
                    y={building.bbox.minY + 3 * currentMetresPerPx}
                    fontFamily="var(--font-sans)"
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

        {/* Layer 6: Match walking route and distance label */}
        {activeRoute && selectedCardId && (
          <g key={`route-${selectedCardId}-${activeRoute.distanceM}`} aria-hidden="true">
            <path
              d={polylineToSvgPath(activeRoute.points)}
              className="map-route"
            />
            <g className="map-route-label">
              <text
                x={activeRoute.labelPos[0]}
                y={activeRoute.labelPos[1]}
                dy={3 * currentMetresPerPx}
                textAnchor="middle"
                fontFamily="var(--font-sans)"
                fontSize={routeLabelFontSize}
                fill="var(--map-text)"
              >
                {activeRoute.label}
              </text>
            </g>
          </g>
        )}

        {/* Layer 6b: Vignelli walking round (dashed white/round line, chevrons, 18x18 flat paper stop squares) */}
        {walkingTour && walkingTour.polylinePoints.length >= 2 && (
          <g aria-hidden="true">
            <path
              d={polylineToSvgPath(walkingTour.polylinePoints)}
              className="walking-round-path"
              fill="none"
              stroke="var(--map-round)"
              strokeWidth={2}
              strokeDasharray="5 4"
              vectorEffect="non-scaling-stroke"
              strokeLinecap="round"
            />
            {walkingChevrons.map((ch, idx) => (
              <path
                key={`chev-${idx}`}
                d={`M ${(-3 * effectiveMetresPerPx).toFixed(2)} ${(-2.5 * effectiveMetresPerPx).toFixed(2)} L ${(2 * effectiveMetresPerPx).toFixed(2)} 0 L ${(-3 * effectiveMetresPerPx).toFixed(2)} ${(2.5 * effectiveMetresPerPx).toFixed(2)}`}
                fill="none"
                stroke="var(--map-round)"
                strokeWidth={1.6}
                vectorEffect="non-scaling-stroke"
                transform={`translate(${ch.x.toFixed(1)} ${ch.y.toFixed(1)}) rotate(${ch.deg.toFixed(1)})`}
              />
            ))}
            {hazardGraph &&
              walkingTour.stops.map((stop, idx) => {
                const pos = hazardGraph.nodes[stop.nodeIdx];
                if (!pos) return null;
                const half = stopSquarePx * 0.5;
                return (
                  <g key={`wt-stop-${idx}-${stop.nodeIdx}`}>
                    <rect
                      x={pos[0] - half}
                      y={pos[1] - half}
                      width={stopSquarePx}
                      height={stopSquarePx}
                      rx={2.5 * effectiveMetresPerPx}
                      fill="var(--paper)"
                      stroke="var(--map-night)"
                      strokeWidth={1.5}
                      vectorEffect="non-scaling-stroke"
                    />
                    <text
                      x={pos[0]}
                      y={pos[1]}
                      dy={3.5 * effectiveMetresPerPx}
                      textAnchor="middle"
                      fontFamily="var(--font-sans)"
                      fontSize={10.5 * effectiveMetresPerPx}
                      fontWeight={700}
                      fill="var(--ink)"
                    >
                      {idx + 1}
                    </text>
                  </g>
                );
              })}
          </g>
        )}
      </svg>

      {!hideKey && (
        <div className="map-key-wrap">
          {keyOpen && (
            <div className="key-card" role="region" aria-label="Map symbols">
              <span className="key-swatch" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14"><rect x="1" y="2" width="12" height="10" rx="1.5" fill="#f0ad48" /></svg>
              </span>
              <span>Asking for help</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="16" height="14" viewBox="0 0 16 14">
                  <rect x="1" y="1" width="14" height="12" rx="1.5" fill="none" stroke="#ece6da" strokeWidth="1.4" />
                  <rect x="2.5" y="2.5" width="11" height="9" rx="1" fill="#ff6b3d" stroke="#0c0f13" strokeWidth="1" />
                </svg>
              </span>
              <span>Needs help now</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14"><rect x="1.5" y="2.5" width="11" height="9" rx="1.5" fill="none" stroke="#8fc9b4" strokeWidth="1.8" /></svg>
              </span>
              <span>Can share</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="20" height="12" viewBox="0 0 20 12">
                  <line x1="2" y1="6" x2="18" y2="6" stroke="#ff6b3d" strokeWidth="2.5" strokeDasharray="4 3" />
                  <line x1="2" y1="2" x2="2" y2="10" stroke="#ff6b3d" strokeWidth="1.8" />
                  <line x1="18" y1="2" x2="18" y2="10" stroke="#ff6b3d" strokeWidth="1.8" />
                </svg>
              </span>
              <span>Road closed</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="20" height="12" viewBox="0 0 20 12">
                  <rect x="1" y="2" width="18" height="8" fill="rgb(255 107 61 / .28)" />
                  <path d="M1,6 L5,2 L9,10 L13,2 L17,10 L19,6" fill="none" stroke="#ff6b3d" strokeWidth="1.5" />
                </svg>
              </span>
              <span>Keep clear (wire)</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="20" height="12" viewBox="0 0 20 12">
                  <line x1="2" y1="6" x2="18" y2="6" stroke="#9aa2ab" strokeWidth="1.8" strokeDasharray="1 4" strokeLinecap="round" />
                </svg>
              </span>
              <span>Foot only</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 14 14">
                  <rect x="1.5" y="2.5" width="11" height="9" rx="1.5" fill="rgb(255 107 61 / .35)" stroke="#ff6b3d" strokeWidth="1" />
                </svg>
              </span>
              <span>Cut off area</span>

              <span className="key-swatch" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 16 16">
                  <rect x="1.5" y="1.5" width="13" height="13" rx="2" fill="#f6f2ea" stroke="#0c0f13" strokeWidth="1.2" />
                  <text x="8" y="11" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#1a1814">1</text>
                </svg>
              </span>
              <span>Walking stop</span>

              {map.buildings.length === 0 && (
                <span style={{ gridColumn: "1 / -1", color: "var(--map-text-2)", fontSize: "0.75rem" }}>
                  Streets-only map (no building footprints in OpenStreetMap here)
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            className="key-btn"
            aria-expanded={keyOpen}
            onClick={() => setKeyOpen((prev) => !prev)}
          >
            Key
          </button>
        </div>
      )}

      <div className="night-map__controls" role="group" aria-label="Map zoom controls">
        <button
          type="button"
          className="night-map__ctrl-btn"
          aria-label="Zoom in"
          disabled={!canZoomIn}
          onClick={() => zoomAtViewportCenter(0.65)}
        >
          Zoom in
        </button>
        <button
          type="button"
          className="night-map__ctrl-btn"
          aria-label="Zoom out"
          disabled={!canZoomOut}
          onClick={() => zoomAtViewportCenter(1 / 0.65)}
        >
          Zoom out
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
