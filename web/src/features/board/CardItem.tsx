import { useEffect, useState } from "react";
import {
  findPossibleMatch,
  formatReviewListLine,
  getCardProvenanceParts,
  getKindVerb,
  getMarginBadge,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import { CATEGORY_LABELS, formatRelativeTime } from "../../lib/format";
import type { CardDoc, PostDoc, ReviewDoc } from "../../lib/types";

function SyncFlag({ hasPendingWrites }: { hasPendingWrites: boolean }) {
  const [prevPending, setPrevPending] = useState(hasPendingWrites);
  const [fadingOut, setFadingOut] = useState(false);

  if (prevPending !== hasPendingWrites) {
    setPrevPending(hasPendingWrites);
    setFadingOut(prevPending && !hasPendingWrites);
  }

  useEffect(() => {
    if (!fadingOut) return;
    const timer = window.setTimeout(() => setFadingOut(false), 420);
    return () => window.clearTimeout(timer);
  }, [fadingOut]);

  if (!hasPendingWrites && !fadingOut) return null;

  return (
    <span
      className={`sync-flag-wrap ${hasPendingWrites ? "" : "is-synced"}`}
      aria-hidden={hasPendingWrites ? undefined : "true"}
    >
      {" · "}
      <span className="sync-flag">not sent yet, no signal</span>
    </span>
  );
}

export interface CardItemProps {
  card: CardDoc;
  post?: PostDoc | null;
  allCards: readonly CardDoc[];
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc;
  selected: boolean;
  hovered?: boolean;
  onHover?: (cardId: string | null) => void;
  onSelect: (card: CardDoc) => void;
  currentUid: string | null;
}

export function CardItem({
  card,
  post = null,
  allCards,
  extraReports,
  review,
  selected,
  hovered = false,
  onHover,
  onSelect,
  currentUid,
}: CardItemProps) {
  const badge = getMarginBadge(card);
  const verb = getKindVerb(card.kind);
  const categoryWord = CATEGORY_LABELS[card.category].toLowerCase();
  const street = streetOf(card.locationHint);
  const match = findPossibleMatch(card, allCards);
  const matchStreet = match ? streetOf(match.locationHint) : null;
  const matchPlace =
    matchStreet && matchStreet !== NO_STREET_LABEL ? `on ${matchStreet}` : "nearby";
  const timeText = formatRelativeTime(card.clientCreatedAt);
  const provenanceParts = getCardProvenanceParts(
    card,
    currentUid,
    review?.outcome ?? null,
    post,
  );
  const reviewLine = card.aiSource === "on_device" ? formatReviewListLine(review) : null;

  const rowClasses = [
    "notice-row",
    card.status === "resolved" ? "notice-row--resolved" : "",
    hovered && !selected ? "notice-row--hovered" : "",
    selected ? "notice-row--selected" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const accessibleName = [
    `${badge.word.toLowerCase()}, ${verb.toLowerCase()} ${categoryWord}`,
    card.summary,
    street !== NO_STREET_LABEL ? street : null,
    `${card.authorName}, ${timeText}`,
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <li
      className={rowClasses}
      onMouseEnter={() => onHover?.(card.id)}
      onMouseLeave={() => onHover?.(null)}
    >
      <article className="notice-row__grid">
        <span className={`notice-row__margin margin--${badge.tone}`}>{badge.word}</span>

        <div className="notice-row__body">
          <button
            type="button"
            className="notice-row__trigger"
            onClick={() => onSelect(card)}
            aria-pressed={selected}
            aria-label={accessibleName}
          >
            <span className="notice-row__kind">
              <strong>{verb}</strong> {categoryWord}
              {card.peopleCount !== null && card.peopleCount > 1
                ? ` · ${card.peopleCount} people`
                : ""}
            </span>

            <p className="notice-row__summary">{card.summary}</p>
          </button>

          {match && (
            <button
              type="button"
              className="notice-row__match"
              onClick={() => onSelect(match)}
            >
              Possible match: {match.summary.replace(/[.\s]+$/, "")}, {matchPlace}
            </button>
          )}

          <p className="notice-row__footnote">
            {card.authorName} · {timeText} ·{" "}
            {provenanceParts.map((part, idx) =>
              part.onDevice ? (
                <span key={idx} className="provenance--device">
                  {part.text}
                </span>
              ) : (
                <span key={idx}>{part.text}</span>
              ),
            )}
            <SyncFlag hasPendingWrites={card.hasPendingWrites} />
          </p>

          {extraReports && extraReports.length > 0 && (
            <p className="notice-row__footnote">
              Reported by {1 + extraReports.length} neighbors
            </p>
          )}

          {reviewLine && (
            <p
              className={`notice-row__footnote ${
                reviewLine.isCritical ? "notice-row__review--critical" : ""
              }`}
            >
              {reviewLine.text}
            </p>
          )}
        </div>
      </article>
    </li>
  );
}

export interface PendingPostItemProps {
  post: PostDoc;
  selected: boolean;
  onSelect: (post: PostDoc) => void;
}

export function PendingPostItem({ post, selected, onSelect }: PendingPostItemProps) {
  const timeText = formatRelativeTime(post.clientCreatedAt);

  return (
    <li className={`notice-row ${selected ? "notice-row--selected" : ""}`}>
      <article className="notice-row__grid">
        <span className="notice-row__margin margin--calm">NOTE</span>

        <div className="notice-row__body">
          <button
            type="button"
            className="notice-row__trigger"
            onClick={() => onSelect(post)}
            aria-pressed={selected}
            aria-label={`Saved note: ${post.rawText}. ${post.authorName}, ${timeText}`}
          >
            <p className="notice-row__raw-clamp">{post.rawText}</p>
          </button>

          <p className="notice-row__footnote">
            {post.authorName} · {timeText} · waiting to be sorted
            <SyncFlag hasPendingWrites={post.hasPendingWrites} />
          </p>
        </div>
      </article>
    </li>
  );
}
