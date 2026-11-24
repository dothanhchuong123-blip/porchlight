import { formatCarriedBy, formatReviewListLine, getCardProvenanceParts, getMarginBadge } from "../../lib/display";
import { formatRelativeTime } from "../../lib/format";
import type { CardDoc, PostDoc, ReviewDoc } from "../../lib/types";

export interface CardItemProps {
  card: CardDoc;
  post?: PostDoc | null;
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc;
  selected: boolean;
  hovered?: boolean;
  onHover?: (cardId: string | null) => void;
  onSelect: (card: CardDoc) => void;
  currentUid: string | null;
}

export function CardItem({
  card, post = null, extraReports, review, selected, hovered = false, onHover, onSelect, currentUid,
}: CardItemProps) {
  const label = getMarginBadge(card);
  const provenance = getCardProvenanceParts(card, currentUid, review?.outcome ?? null, post);
  const secondOpinion = card.aiSource === "on_device" ? formatReviewListLine(review) : null;
  const onDevice = card.aiSource === "on_device";
  const carriedBy = formatCarriedBy(card);
  return (
    <li
      className="notice-row"
      data-card-id={card.id}
      data-source={card.aiSource}
      data-selected={selected || hovered}
      onMouseEnter={() => onHover?.(card.id)}
      onMouseLeave={() => onHover?.(null)}
    >
      <article>
        <button
          type="button" className="notice-row__trigger"
          onClick={() => onSelect(card)} aria-pressed={selected}
        >
          <span className="notice-row__top">
            <span className={`notice-row__margin margin--${label.tone}`}>{label.word}</span>
            <span className="notice-row__where">
              {card.locationHint ? `${card.locationHint} · ` : ""}
              {formatRelativeTime(card.clientCreatedAt)}
            </span>
          </span>
          <span className="notice-row__summary">“{card.rawText || card.summary}”</span>
        </button>
        {card.hasPendingWrites ? (
          <p className="notice-row__footnote">
            Not sent yet, will send when there’s signal
            {carriedBy ? ` · ${carriedBy}` : ""}
          </p>
        ) : secondOpinion ? (
          <p className="notice-row__footnote notice-row__second">
            {secondOpinion.text}{secondOpinion.quote && <> <q>{secondOpinion.quote}</q></>}
            {carriedBy ? ` · ${carriedBy}` : ""}
          </p>
        ) : extraReports?.length ? (
          <p className="notice-row__footnote">
            Reported by {1 + extraReports.length} neighbors
            {carriedBy ? ` · ${carriedBy}` : ""}
          </p>
        ) : post?.inputKind === "photo" ? (
          <p className="notice-row__footnote">
            Copied from a paper note by <b>{card.authorName}</b>
            {carriedBy ? ` · ${carriedBy}` : ""}
          </p>
        ) : (
          <p className="notice-row__footnote">
            <b>{card.authorName}</b>
            {(!onDevice || review?.outcome === "accepted" || Boolean(card.sortedByName)) && (
              <> · {provenance.map((part, index) => (
                <span key={index} className={part.onDevice ? "provenance--device" : "provenance--cloud"}>{part.text}</span>
              ))}</>
            )}
            {carriedBy ? ` · ${carriedBy}` : ""}
          </p>
        )}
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
  return (
    <li className="notice-row" data-selected={selected}>
      <article>
        <button type="button" className="notice-row__trigger" onClick={() => onSelect(post)} aria-pressed={selected}>
          <span className="notice-row__top">
            <span className="notice-row__margin margin--calm">Saved note</span>
            <span className="notice-row__where">{formatRelativeTime(post.clientCreatedAt)}</span>
          </span>
          <span className="notice-row__summary">“{post.rawText}”</span>
        </button>
        <p className="notice-row__footnote">
          <b>{post.authorName}</b> · {post.hasPendingWrites
            ? "Not sent yet, will send when there’s signal"
            : "Waiting for a signal to sort"}
        </p>
      </article>
    </li>
  );
}
