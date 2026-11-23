import { useEffect, useState, type CSSProperties } from "react";
import type { NoteSegment } from "../../lib/marks";

export const MARK_STEP_MS = 520;
export const MARK_LEAD_MS = 120;

interface NoteMarkupProps {
  rawText: string;
  segments: NoteSegment[] | null;
  source: "on_device" | "cloud" | null;
  status: string;
  author: string;
  tally?: string;
  activeItem?: number | null;
  headingId?: string;
  startedAt?: number;
  offline?: boolean;
}

function SortTimer({ startedAt }: { startedAt: number }) {
  const [elapsed, setElapsed] = useState(() => performance.now() - startedAt);
  useEffect(() => {
    const tick = () => setElapsed(performance.now() - startedAt);
    tick();
    const interval = window.setInterval(tick, 100);
    return () => window.clearInterval(interval);
  }, [startedAt]);

  return (
    <p className="sort-note__timer" aria-hidden="true">
      <span>{(Math.max(0, elapsed) / 1000).toFixed(1)}</span> <small>seconds</small>
    </p>
  );
}

export function NoteMarkup({
  rawText,
  segments,
  source,
  status,
  author,
  tally,
  activeItem = null,
  headingId,
  startedAt = 0,
  offline = false,
}: NoteMarkupProps) {
  const sorting = segments === null;
  return (
    <div className="sort-note" data-phase={sorting ? "sorting" : "sorted"} data-source={source}>
      <div className="sort-note__page">
        <p className="sort-note__author">{author}</p>
        <p className="sort-note__text">
          {sorting ? rawText : segments.map((segment, index) => {
            const item = segment.phraseOf ?? segment.placeOf;
            if (item === null) return <span key={index}>{segment.text}</span>;
            const next = segments[index + 1];
            const endsQuote = segment.phraseOf !== null && next?.phraseOf !== item;
            const hasQuote = segments.some((part) => part.phraseOf === item);
            const endsPlace = !hasQuote && next?.placeOf !== item;
            return (
              <mark
                key={index}
                className={activeItem === item ? "is-active" : undefined}
                style={{ "--mk-delay": `${MARK_LEAD_MS + item * MARK_STEP_MS}ms` } as CSSProperties}
              >
                {segment.text}{(endsQuote || endsPlace) && <sup>{item + 1}</sup>}
              </mark>
            );
          })}
        </p>
      </div>

      {sorting ? (
        <div className="sort-note__readout">
          <h2 id={headingId} className="sort-note__status" role="status">{status}</h2>
          <SortTimer startedAt={startedAt} />
          <div className="sort-note__track" aria-hidden="true"><span /></div>
          {source === "on_device" && offline && (
            <p className="sort-note__hint">No signal needed. Your words stay on this phone.</p>
          )}
        </div>
      ) : (
        <div className="sort-note__found">
          <h2 id={headingId}>{tally}</h2>
          <p>{status}</p>
        </div>
      )}
    </div>
  );
}
