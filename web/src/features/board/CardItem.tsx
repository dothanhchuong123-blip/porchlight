import {
  formatCardSourceTag,
  formatDisplayRawText,
  getMarginBadge,
  selectRowFootnote,
} from "../../lib/display";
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
  nowMs?: number;
}

export function CardItem({
  card, post = null, extraReports, review, selected, hovered = false, onHover, onSelect, currentUid, nowMs,
}: CardItemProps) {
  const effectiveNowMs = nowMs ?? card.clientCreatedAt;
  const label = getMarginBadge(card);
  const sourceTag = formatCardSourceTag(card, currentUid);
  const displayRaw = formatDisplayRawText(card.rawText || card.summary);
  const footnote = selectRowFootnote(card, {
    viewerUid: currentUid,
    post,
    extraReports,
    review,
    nowMs: effectiveNowMs,
  });
  const footnoteColorClass =
    footnote.tone === "critical"
      ? " notice-row__footnote--critical"
      : footnote.tone === "device"
        ? " provenance--device"
        : footnote.tone === "cloud"
          ? " provenance--cloud"
          : "";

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
            <span className="notice-row__badges">
              <span className={`notice-row__margin margin--${label.tone}`}>{label.word}</span>
              <span className={`source-tag source-tag--${sourceTag.tone}`}>{sourceTag.label}</span>
            </span>
            <span className="notice-row__where">
              {card.locationHint ? `${card.locationHint} · ` : ""}
              {formatRelativeTime(card.clientCreatedAt)}
            </span>
          </span>
          <span className="notice-row__summary">“{displayRaw}”</span>
        </button>
        <p className={`notice-row__footnote${footnoteColorClass}`}>
          {footnote.text}
        </p>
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
            <span className="notice-row__badges">
              <span className="notice-row__margin margin--calm">Saved note</span>
              <span className="source-tag source-tag--saved">SAVED ON PHONE</span>
            </span>
            <span className="notice-row__where">{formatRelativeTime(post.clientCreatedAt)}</span>
          </span>
          <span className="notice-row__summary">“{formatDisplayRawText(post.rawText)}”</span>
        </button>
        <p className="notice-row__footnote">
          <b>{post.authorName}</b> · {post.hasPendingWrites
            ? "Not sent yet · saved on this phone"
            : "Waiting for a signal to sort"}
        </p>
      </article>
    </li>
  );
}
