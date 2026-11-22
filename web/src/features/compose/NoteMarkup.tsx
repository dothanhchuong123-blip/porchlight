import type { CSSProperties } from "react";
import type { NoteSegment } from "../../lib/marks";

/** Delay between each phrase being marked, in ms. Shared with the review list timing. */
export const MARK_STEP_MS = 380;
export const MARK_LEAD_MS = 200;

export interface NoteMarkupProps {
  rawText: string;
  /** null while the model is still working: the note shows unmarked under a moving lamp line. */
  segments: NoteSegment[] | null;
  source: "on_device" | "cloud";
  status: string;
  tally?: string;
  /** Card index the reader is pointing at in the review list; its words get a wash. */
  activeItem?: number | null;
  headingId?: string;
  /** When the tally fades in; set to just before the review list arrives. */
  tallyDelayMs?: number;
}

/**
 * The note stays on screen while it is sorted, and the words each post came from are marked
 * in place. This is the moment the hybrid model's output becomes visible to the person.
 */
export function NoteMarkup({
  rawText,
  segments,
  source,
  status,
  tally,
  activeItem = null,
  headingId,
  tallyDelayMs = 0,
}: NoteMarkupProps) {
  const sorting = segments === null;

  return (
    <div
      className="sort-note"
      data-phase={sorting ? "sorting" : "sorted"}
      data-source={source}
    >
      <h2 id={headingId} className="sort-note__status" aria-live="polite" aria-atomic="true">
        {status}
      </h2>

      <p className="sort-note__text">
        {sorting
          ? rawText
          : segments.map((seg, idx) => {
              if (seg.step === null) return <span key={idx}>{seg.text}</span>;
              const classes = [
                "mk",
                seg.phraseOf !== null ? "mk--phrase" : "",
                seg.placeOf !== null ? "mk--place" : "",
                activeItem !== null && (seg.phraseOf === activeItem || seg.placeOf === activeItem)
                  ? "is-active"
                  : "",
              ]
                .filter(Boolean)
                .join(" ");
              const style = {
                "--mk-delay": `${MARK_LEAD_MS + seg.step * MARK_STEP_MS}ms`,
              } as CSSProperties;
              return (
                <span key={idx} className={classes} style={style}>
                  {seg.text}
                </span>
              );
            })}
      </p>

      <div className="sort-note__lamp" aria-hidden="true">
        <span />
      </div>

      {tally && (
        <p
          className="sort-note__tally"
          style={{ "--tally-delay": `${tallyDelayMs}ms` } as CSSProperties}
        >
          {tally}
        </p>
      )}
    </div>
  );
}
