import { useEffect, useMemo, useRef, useState } from "react";
import { streetOf } from "../../lib/display";
import { formatClockDuration } from "../../lib/survivalClock";
import type { CardDoc } from "../../lib/types";
import {
  TWELVE_HOURS_MS,
  computeClockTimelineLayout,
  shortResource,
  sortDeadlineCards,
} from "./clockStripLayout";

export interface ClockStripProps {
  cards: readonly CardDoc[];
  nowMs: number;
  onSelectCard: (card: CardDoc) => void;
  onSelectCluster?: (cards: readonly CardDoc[]) => void;
}

export function ClockStrip({
  cards,
  nowMs,
  onSelectCard,
  onSelectCluster,
}: ClockStripProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [stripWidth, setStripWidth] = useState<number>(360);
  const [isShortViewport, setIsShortViewport] = useState<boolean>(false);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const w = el.getBoundingClientRect().width;
      if (w > 0) setStripWidth(w);
      if (typeof window !== "undefined") {
        setIsShortViewport(window.innerHeight < 620);
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const deadlineCards = useMemo(
    () => sortDeadlineCards(cards, nowMs),
    [cards, nowMs],
  );

  const overdue = useMemo(
    () => deadlineCards.filter((item) => item.remainingMs <= 0),
    [deadlineCards],
  );
  const inWindow = useMemo(
    () =>
      deadlineCards.filter(
        (item) => item.remainingMs > 0 && item.remainingMs <= TWELVE_HOURS_MS,
      ),
    [deadlineCards],
  );
  const beyondWindow = useMemo(
    () => deadlineCards.filter((item) => item.remainingMs > TWELVE_HOURS_MS),
    [deadlineCards],
  );

  const timeline = useMemo(
    () =>
      computeClockTimelineLayout({
        stripWidth,
        hasOverdue: overdue.length > 0,
        hasFuture: beyondWindow.length > 0,
        inWindow,
        nowMs,
      }),
    [stripWidth, overdue.length, beyondWindow.length, inWindow, nowMs],
  );

  if (deadlineCards.length === 0) {
    return null;
  }

  const handleActivateCards = (group: readonly CardDoc[]) => {
    if (group.length === 1) {
      onSelectCard(group[0]);
    } else if (onSelectCluster) {
      onSelectCluster(group);
    } else if (group.length > 0) {
      onSelectCard(group[0]);
    }
  };

  const useVerticalList = stripWidth < 680 || isShortViewport;
  const headingEl = (
    <p className="clock-heading">
      Running out: time left before each need becomes urgent
    </p>
  );

  if (useVerticalList) {
    const remainingCount = Math.max(0, deadlineCards.length - 3);
    const remainingCards = deadlineCards.slice(3).map((item) => item.card);
    return (
      <div
        ref={wrapRef}
        className="clock-block"
        role="region"
        aria-label="Running out: time left before each need becomes urgent"
      >
        {headingEl}
        <div className="clock-list">
          {deadlineCards.slice(0, 3).map(({ card, remainingMs }) => {
            const isCrit =
              remainingMs <= 0 ||
              card.urgency === "critical" ||
              remainingMs <= 2 * 3_600_000;
            const res = shortResource(card.deadline?.resourceLabel ?? "");
            const st = streetOf(card.locationHint);
            const timeText =
              remainingMs <= 0
                ? `Past window · ${res}`
                : `~${formatClockDuration(remainingMs)} left · ${res}`;
            return (
              <button
                key={card.id}
                type="button"
                className={`clock-list__btn ${isCrit ? "is-crit" : ""}`}
                onClick={() => onSelectCard(card)}
              >
                {timeText} · {st}
              </button>
            );
          })}
          {remainingCount > 0 && (
            <button
              type="button"
              className="clock-list__more"
              onClick={() => handleActivateCards(remainingCards)}
            >
              +{remainingCount} more with time limits
            </button>
          )}
        </div>
      </div>
    );
  }

  const { axisLeft, axisRightPad, axisRight, axisSpan, clusters } = timeline;
  const hourMarks = [
    { label: "Now", x: axisLeft },
    { label: "+3h", x: axisLeft + axisSpan * 0.25 },
    { label: "+6h", x: axisLeft + axisSpan * 0.5 },
    { label: "+9h", x: axisLeft + axisSpan * 0.75 },
    { label: "+12h", x: axisRight },
  ];

  const overdueCards = overdue.map((o) => o.card);
  const overdueLead = overdueCards[0];
  const futureCards = beyondWindow.map((b) => b.card);
  const futureLead = futureCards[0];

  return (
    <div
      ref={wrapRef}
      className="clock-block"
      role="region"
      aria-label="Running out: time left before each need becomes urgent"
    >
      {headingEl}
      <div className="clock-strip">
        <div
          className="clock-axis"
          style={{ left: `${axisLeft}px`, right: `${axisRightPad}px` }}
          aria-hidden="true"
        />
        <div
          className="clock-now-line"
          style={{ left: `${axisLeft}px` }}
          aria-hidden="true"
        />

        {hourMarks.map((mark) => (
          <span
            key={mark.label}
            className="clock-hour"
            style={{ left: `${mark.x.toFixed(1)}px` }}
            aria-hidden="true"
          >
            {mark.label}
          </span>
        ))}

        {overdueLead && (
          <button
            type="button"
            className="clock-tick past crit row1"
            aria-label={
              overdueCards.length > 1
                ? `${overdueCards.length} overdue deadlines starting with ${overdueLead.deadline?.resourceLabel ?? "notice"} on ${streetOf(overdueLead.locationHint)}`
                : `Past ${overdueLead.deadline?.resourceLabel ?? "deadline"} window on ${streetOf(overdueLead.locationHint)}`
            }
            onClick={() => handleActivateCards(overdueCards)}
          >
            <span className="stem" aria-hidden="true" />
            <span className="lbl">
              {shortResource(overdueLead.deadline?.resourceLabel ?? "")} · past
              {overdueCards.length > 1 ? ` +${overdueCards.length - 1}` : ""}
            </span>
          </button>
        )}

        {clusters.map((c) => (
          <button
            key={c.key}
            type="button"
            className={`clock-tick row${c.row} ${c.isCritical ? "crit" : ""}`}
            style={{ left: `${c.centerX.toFixed(1)}px` }}
            aria-label={c.ariaLabel}
            onClick={() => handleActivateCards(c.cards)}
          >
            <span className="stem" aria-hidden="true" />
            <span className="lbl">{c.label}</span>
          </button>
        ))}

        {futureLead && (
          <button
            type="button"
            className={`clock-tick future row2 ${futureLead.urgency === "critical" ? "crit" : ""}`}
            aria-label={
              futureCards.length > 1
                ? `${futureCards.length} deadlines beyond 12 hours starting with ${futureLead.deadline?.resourceLabel ?? "notice"}`
                : `${futureLead.deadline?.resourceLabel ?? "Deadline"} window beyond 12 hours on ${streetOf(futureLead.locationHint)}`
            }
            onClick={() => handleActivateCards(futureCards)}
          >
            <span className="stem" aria-hidden="true" />
            <span className="lbl">
              {shortResource(futureLead.deadline?.resourceLabel ?? "")} · +12h+
              {futureCards.length > 1 ? ` +${futureCards.length - 1}` : ""}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
