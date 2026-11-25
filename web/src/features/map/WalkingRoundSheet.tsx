import { useEffect, useId, useMemo, useState } from "react";
import type { DecodedMap } from "../../lib/mapdata.ts";
import {
  solveVolunteerOrienteering,
  type OrienteeringResult,
  type OrienteeringStopKind,
} from "../../lib/orienteering.ts";
import {
  synthesizeSupplyChains,
  type SupplyChainProposal,
} from "../../lib/supplyChain.ts";
import { useModalDialog } from "../../lib/useModalDialog";
import type {
  AttributedStreetGraph,
  IsolatedIsland,
  PlacedHazardCard,
} from "./hazardGraph.ts";
import "./walkingRound.css";

const WALKING_ROUND_BUDGETS = [15, 20, 30, 45] as const;
export type WalkingRoundBudget = (typeof WALKING_ROUND_BUDGETS)[number];

export type WalkingRoundMode = "balanced" | "supplies" | "dtn";

const MODE_LABELS: Record<WalkingRoundMode, string> = {
  balanced: "Supplies + radio check",
  supplies: "Supplies only",
  dtn: "Radio check",
};

const MODE_BETAS: Record<WalkingRoundMode, number> = {
  balanced: 0.35,
  supplies: 0.0,
  dtn: 0.7,
};

export interface IsolatedIslandBannerProps {
  islands: readonly IsolatedIsland[];
  onFocusIsland?: (island: IsolatedIsland) => void;
}

export function IsolatedIslandBanner({
  islands,
  onFocusIsland,
}: IsolatedIslandBannerProps) {
  if (islands.length === 0) return null;

  const streetNames = new Set<string>();
  let totalBuildings = 0;
  let totalCritical = 0;
  for (const island of islands) {
    totalBuildings += island.buildingCount;
    totalCritical += island.criticalCardIds.length;
    for (const s of island.streetNames) {
      streetNames.add(s);
    }
  }

  const streetCount = Math.max(islands.length, streetNames.size);
  const streetWord = streetCount === 1 ? "street" : "streets";
  const homeWord = totalBuildings === 1 ? "home" : "homes";
  const critWord = totalCritical === 1 ? "critical need" : "critical needs";

  return (
    <button
      type="button"
      className="isolated-island-banner"
      onClick={() => onFocusIsland?.(islands[0])}
    >
      {streetCount} {streetWord} cut off from main roads ({totalBuildings} {homeWord} ·{" "}
      {totalCritical} {critWord}) — passable detour unavailable
    </button>
  );
}

export interface WalkingRoundSheetProps {
  isOpen: boolean;
  onClose: () => void;
  map: DecodedMap;
  graph: AttributedStreetGraph;
  placedCards: readonly PlacedHazardCard[];
  startNodeIdx: number;
  streetLastHeardMs?: ReadonlyMap<string, number>;
  nowMs?: number;
  onSelectCardId?: (cardId: string) => void;
  onTourComputed?: (result: OrienteeringResult) => void;
}

function stopKindLabel(kind: OrienteeringStopKind): string {
  switch (kind) {
    case "pickup":
      return "Pick up";
    case "dropoff":
      return "Deliver";
    case "need_checkin":
      return "Check in";
    case "dtn_sweep":
      return "Radio check";
  }
}

export function WalkingRoundSheet({
  isOpen,
  onClose,
  map,
  graph,
  placedCards,
  startNodeIdx,
  streetLastHeardMs,
  nowMs,
  onSelectCardId,
  onTourComputed,
}: WalkingRoundSheetProps) {
  const titleId = useId();
  const [budget, setBudget] = useState<WalkingRoundBudget>(30);
  const [mode, setMode] = useState<WalkingRoundMode>("balanced");
  const [localNowMs, setLocalNowMs] = useState<number>(() => nowMs ?? Date.now());
  const effectiveNowMs = nowMs ?? localNowMs;

  const dialogRef = useModalDialog({
    isOpen,
    onClose,
    lightDismiss: true,
  });

  const tour: OrienteeringResult = useMemo(
    () =>
      solveVolunteerOrienteering(placedCards, map, graph, {
        startNodeIdx,
        budgetMinutes: budget,
        nowMs: effectiveNowMs,
        beta: MODE_BETAS[mode],
        streetLastHeardMs,
      }),
    [placedCards, map, graph, startNodeIdx, budget, effectiveNowMs, mode, streetLastHeardMs],
  );

  const supplyChains: SupplyChainProposal[] = useMemo(
    () => synthesizeSupplyChains(placedCards, map, graph, effectiveNowMs).slice(0, 4),
    [placedCards, map, graph, effectiveNowMs],
  );

  useEffect(() => {
    if (isOpen) {
      onTourComputed?.(tour);
    }
  }, [isOpen, tour, onTourComputed]);

  const handleRecompute = () => {
    setLocalNowMs(Date.now());
  };

  const hazardCount = tour.avoidedHazardCardIds.length;
  const unreachCritCount = tour.unreachableCriticalCardIds.length;

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog walking-round-dialog"
      aria-labelledby={titleId}
    >
      <div className="dialog-header">
        <h2 id={titleId} className="firstrun-heading">
          Plan a walking round
        </h2>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="dialog-body">
        <p className="walking-round-subtitle">
          Plans a safe closed loop on foot around blocked roads, ticking survival clocks, and
          streets that need a local radio sweep.
        </p>

        <div className="walking-round-tabs" role="tablist" aria-label="Time budget">
          {WALKING_ROUND_BUDGETS.map((min) => (
            <button
              key={min}
              type="button"
              role="tab"
              aria-selected={budget === min}
              className="walking-round-tab"
              onClick={() => setBudget(min)}
            >
              {min} min
            </button>
          ))}
        </div>

        <div className="walking-round-tabs" role="tablist" aria-label="Round focus">
          {(["balanced", "supplies", "dtn"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              className="walking-round-tab"
              onClick={() => setMode(m)}
            >
              {MODE_LABELS[m]}
            </button>
          ))}
        </div>

        <section className="walking-round-summary" aria-label="Round summary">
          <p className="walking-round-summary__headline">
            {tour.stops.length > 0
              ? `${tour.totalDistanceM.toLocaleString()} m · ${Math.round(tour.totalMinutes)} min round (${tour.stops.length} stops)`
              : `No reachable stops within ${budget} min`}
          </p>
          <p className="walking-round-summary__device">
            Planned on this phone in {tour.solverRuntimeMs.toFixed(1)} ms
          </p>
          {hazardCount > 0 ? (
            <p className="walking-round-summary__critical">
              Avoided {hazardCount} blocked {hazardCount === 1 ? "hazard" : "hazards"}
            </p>
          ) : null}
          {unreachCritCount > 0 ? (
            <p className="walking-round-summary__critical">
              {unreachCritCount} critical {unreachCritCount === 1 ? "need" : "needs"} cut off behind
              impassable roads
            </p>
          ) : null}
        </section>

        {tour.stops.length > 0 ? (
          <ol className="walking-round-list">
            {tour.stops.map((stop) => {
              const urgentClock =
                stop.survivalClock?.state === "imminent" ||
                stop.survivalClock?.state === "overdue";
              return (
                <li key={`${stop.order}-${stop.kind}-${stop.nodeIdx}`} className="walking-round-row">
                  {stop.cardId && onSelectCardId ? (
                    <button
                      type="button"
                      className="walking-round-row__btn"
                      onClick={() => onSelectCardId(stop.cardId!)}
                    >
                      <span className="walking-round-row__top">
                        <span className="walking-round-row__kind" data-kind={stop.kind}>
                          {stop.order}. {stopKindLabel(stop.kind)}
                        </span>
                        <span className="walking-round-row__eta">+{Math.round(stop.arriveMinutes)} min</span>
                      </span>
                      <span className="walking-round-row__title">{stop.label}</span>
                      {stop.survivalClock?.label ? (
                        <span
                          className="walking-round-row__clock"
                          data-urgent={urgentClock ? "true" : "false"}
                        >
                          {stop.survivalClock.label}
                        </span>
                      ) : null}
                      {stop.streetName ? (
                        <span className="walking-round-row__meta">{stop.streetName}</span>
                      ) : null}
                    </button>
                  ) : (
                    <>
                      <span className="walking-round-row__top">
                        <span className="walking-round-row__kind" data-kind={stop.kind}>
                          {stop.order}. {stopKindLabel(stop.kind)}
                        </span>
                        <span className="walking-round-row__eta">+{Math.round(stop.arriveMinutes)} min</span>
                      </span>
                      <span className="walking-round-row__title">{stop.label}</span>
                      {stop.survivalClock?.label ? (
                        <span
                          className="walking-round-row__clock"
                          data-urgent={urgentClock ? "true" : "false"}
                        >
                          {stop.survivalClock.label}
                        </span>
                      ) : null}
                      {stop.streetName ? (
                        <span className="walking-round-row__meta">{stop.streetName}</span>
                      ) : null}
                    </>
                  )}
                </li>
              );
            })}
          </ol>
        ) : null}

        {supplyChains.length > 0 ? (
          <section className="walking-round-chains" aria-label="Suggested supply chains">
            <h3 className="walking-round-subhead">Suggested supply pairings</h3>
            <ul className="walking-round-list">
              {supplyChains.map((chain) => (
                <li key={chain.id} className="walking-round-row">
                  <span className="walking-round-row__title">{chain.reason}</span>
                  {chain.verifiedQuotesSummary.length > 0 ? (
                    <span className="walking-round-row__meta">
                      Quotes: {chain.verifiedQuotesSummary.slice(0, 3).join(" · ")}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="walking-round-actions">
          <button type="button" className="btn-recompute" onClick={handleRecompute}>
            Recompute offline
          </button>
        </div>
      </div>
    </dialog>
  );
}
