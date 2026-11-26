import { useEffect, useMemo, useRef, useState } from "react";
import { streetOf } from "../../lib/display";
import { formatClockDuration } from "../../lib/survivalClock";
import type { CardDoc } from "../../lib/types";

const TWELVE_HOURS_MS = 12 * 3_600_000;
const AXIS_LEFT_PX = 46;
const AXIS_RIGHT_PAD_PX = 44;
const MIN_TICK_SEPARATION_PX = 76;

export interface ClockStripProps {
  cards: readonly CardDoc[];
  nowMs: number;
  onSelectCard: (card: CardDoc) => void;
  onSelectCluster?: (cards: readonly CardDoc[]) => void;
}

interface PlacedCluster {
  key: string;
  centerX: number;
  row: 1 | 2;
  cards: CardDoc[];
  isCritical: boolean;
  label: string;
  ariaLabel: string;
}

function shortResource(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return "deadline";
  const words = clean.split(/\s+/);
  return words[0].length > 10 ? words[0].slice(0, 10) : words[0];
}

function shortStreet(card: CardDoc): string {
  const s = streetOf(card.locationHint);
  if (s === "No street given") return "area";
  const words = s.split(/\s+/);
  return words[0];
}

function formatItemTitle(card: CardDoc): string {
  return `${shortResource(card.deadline?.resourceLabel ?? "")} · ${shortStreet(card)}`;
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

  const deadlineCards = useMemo(() => {
    const list: Array<{ card: CardDoc; remainingMs: number }> = [];
    for (const card of cards) {
      if (card.status === "resolved" || !card.deadline) continue;
      list.push({
        card,
        remainingMs: card.deadline.deadlineAtMs - nowMs,
      });
    }
    list.sort((a, b) => a.remainingMs - b.remainingMs);
    return list;
  }, [cards, nowMs]);

  const overdue = useMemo(
    () => deadlineCards.filter((item) => item.remainingMs <= 0),
    [deadlineCards],
  );
  const inWindow = useMemo(
    () => deadlineCards.filter((item) => item.remainingMs > 0 && item.remainingMs <= TWELVE_HOURS_MS),
    [deadlineCards],
  );
  const beyondWindow = useMemo(
    () => deadlineCards.filter((item) => item.remainingMs > TWELVE_HOURS_MS),
    [deadlineCards],
  );

  const clusters = useMemo(() => {
    const axisRight = Math.max(AXIS_LEFT_PX + 80, stripWidth - AXIS_RIGHT_PAD_PX);
    const axisSpan = Math.max(80, axisRight - AXIS_LEFT_PX);
    const placed: PlacedCluster[] = [];
    const minWindowX = overdue.length > 0
      ? Math.min(axisRight - 40, AXIS_LEFT_PX + 104)
      : AXIS_LEFT_PX + 12;
    const maxWindowX = beyondWindow.length > 0 ? axisRight - MIN_TICK_SEPARATION_PX : axisRight;

    for (const { card, remainingMs } of inWindow) {
      const frac = Math.max(0, Math.min(1, remainingMs / TWELVE_HOURS_MS));
      const rawX = AXIS_LEFT_PX + frac * axisSpan;
      const clampedX = Math.max(minWindowX, Math.min(maxWindowX, rawX));
      const last = placed[placed.length - 1];

      if (last && clampedX - last.centerX < MIN_TICK_SEPARATION_PX) {
        last.cards.push(card);
        if (card.urgency === "critical" || remainingMs <= 2 * 3_600_000) {
          last.isCritical = true;
        }
        const first = last.cards[0];
        last.label = `${formatItemTitle(first)} +${last.cards.length - 1}`;
        last.ariaLabel = `${last.cards.length} urgent deadlines near ${streetOf(first.locationHint)} starting with ${first.deadline?.resourceLabel ?? "deadline"} in ${formatClockDuration(Math.max(0, first.deadline!.deadlineAtMs - nowMs))}`;
      } else {
        const row: 1 | 2 = (placed.length + (overdue.length > 0 ? 1 : 0)) % 2 === 0 ? 1 : 2;
        const crit = card.urgency === "critical" || remainingMs <= 2 * 3_600_000;
        const dur = formatClockDuration(remainingMs);
        placed.push({
          key: card.id,
          centerX: clampedX,
          row,
          cards: [card],
          isCritical: crit,
          label: formatItemTitle(card),
          ariaLabel: `${card.deadline?.resourceLabel ?? "Deadline"} deadline on ${streetOf(card.locationHint)}, about ${dur} left`,
        });
      }
    }
    return placed;
  }, [inWindow, overdue.length, beyondWindow.length, stripWidth, nowMs]);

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

  const useVerticalList = stripWidth < 360 || isShortViewport;

  if (useVerticalList) {
    return (
      <div ref={wrapRef} className="clock-list" role="region" aria-label="Upcoming deadlines">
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
      </div>
    );
  }

  const axisRight = Math.max(AXIS_LEFT_PX + 80, stripWidth - AXIS_RIGHT_PAD_PX);
  const axisSpan = Math.max(80, axisRight - AXIS_LEFT_PX);
  const hourMarks = [
    { label: "Now", x: AXIS_LEFT_PX },
    { label: "+3h", x: AXIS_LEFT_PX + axisSpan * 0.25 },
    { label: "+6h", x: AXIS_LEFT_PX + axisSpan * 0.5 },
    { label: "+9h", x: AXIS_LEFT_PX + axisSpan * 0.75 },
    { label: "+12h", x: axisRight },
  ];

  const overdueCards = overdue.map((o) => o.card);
  const overdueLead = overdueCards[0];
  const futureCards = beyondWindow.map((b) => b.card);
  const futureLead = futureCards[0];

  return (
    <div ref={wrapRef} className="clock-strip" role="region" aria-label="12-hour survival deadline timeline">
      <div className="clock-axis" aria-hidden="true" />
      <div className="clock-now-line" aria-hidden="true" />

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
  );
}
