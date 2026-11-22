import { useId } from "react";
import {
  getKindVerb,
  getMarginBadge,
  humanizeRouteCode,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import { CATEGORY_LABELS, formatLatency, formatRelativeTime, STATUS_LABELS } from "../../lib/format";
import { CARD_STATUSES, type CardDoc, type CardStatus, type PostDoc } from "../../lib/types";
import type { SelectedItem } from "./BoardView";

export interface CardDetailProps {
  selected: SelectedItem;
  currentUid: string | null;
  onUpdateStatus: (card: CardDoc, nextStatus: CardStatus) => Promise<void>;
  onClose: () => void;
  headingId?: string;
}

export function CardDetail({
  selected,
  currentUid,
  onUpdateStatus,
  onClose,
  headingId,
}: CardDetailProps) {
  const generatedHeadingId = useId();
  const titleId = headingId ?? generatedHeadingId;

  if (selected.type === "pending") {
    const post: PostDoc = selected.post;
    return (
      <div className="detail-stack">
        <div className="detail-top">
          <div className="detail-meta-head">
            <span className="notice-row__margin margin--calm">NOTE</span>
            <span className="notice-row__kind">Waiting to be sorted</span>
          </div>
          <button type="button" className="btn-text" onClick={onClose}>
            Close
          </button>
        </div>

        <h2 id={titleId} className="detail-summary">
          Saved note, waiting for signal
        </h2>

        <p className="detail-author">
          Posted by {post.authorName} · {formatRelativeTime(post.clientCreatedAt)}
        </p>

        <div className="quoted-note quoted-note--strong">
          <span className="quoted-note__label">What they wrote</span>
          <p>{post.rawText}</p>
        </div>

        <details className="detail-details">
          <summary>How this was processed</summary>
          <dl className="detail-dl">
            <dt>Sorted by</dt>
            <dd>Waiting for signal (cloud)</dd>
            <dt>Why</dt>
            <dd>{humanizeRouteCode(post.routeCode)}</dd>
            <dt>Sync</dt>
            <dd>{post.hasPendingWrites ? "Not sent yet, no signal" : "Sent to the board"}</dd>
          </dl>
        </details>
      </div>
    );
  }

  const card: CardDoc = selected.card;
  const isAuthor = currentUid !== null && card.authorUid === currentUid;
  const badge = getMarginBadge(card);
  const verb = getKindVerb(card.kind);
  const categoryWord = CATEGORY_LABELS[card.category].toLowerCase();
  const street = streetOf(card.locationHint);
  const formattedLatency = formatLatency(card.latencyMs);
  const sortedBy =
    card.aiSource === "on_device"
      ? `${isAuthor ? "Your phone" : `${card.authorName}'s phone`} (Gemini Nano, on-device)`
      : `Cloud (${card.modelVersion ?? "gemini-3.5-flash-lite"})`;

  return (
    <div className="detail-stack">
      <div className="detail-top">
        <div className="detail-meta-head">
          <span className={`notice-row__margin margin--${badge.tone}`}>{badge.word}</span>
          <span className="notice-row__kind">
            <strong>{verb}</strong> {categoryWord}
            {card.peopleCount !== null && card.peopleCount > 1
              ? ` · ${card.peopleCount} people`
              : ""}
          </span>
        </div>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>

      <h2 id={titleId} className="detail-summary">
        {card.summary}
      </h2>

      <p className="detail-place">
        {street === NO_STREET_LABEL ? "No street given" : card.locationHint ?? street}
        {card.peopleCount !== null
          ? ` · ${card.peopleCount} ${card.peopleCount === 1 ? "person" : "people"}`
          : ""}
      </p>

      <p className="detail-author">
        Posted by {card.authorName} · {formatRelativeTime(card.clientCreatedAt)}
      </p>

      <div className="quoted-note quoted-note--strong">
        <span className="quoted-note__label">What they wrote</span>
        <p>{card.rawText}</p>
      </div>

      {isAuthor ? (
        <div className="field-group">
          <span className="field-label">Status</span>
          <div className="segmented" role="group" aria-label="Notice status">
            {CARD_STATUSES.map((statusOption) => (
              <button
                key={statusOption}
                type="button"
                className="segmented__btn"
                aria-pressed={card.status === statusOption}
                onClick={() => void onUpdateStatus(card, statusOption)}
              >
                {STATUS_LABELS[statusOption]}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="detail-author">Status: {STATUS_LABELS[card.status]}</p>
      )}

      <details className="detail-details">
        <summary>How this was processed</summary>
        <dl className="detail-dl">
          <dt>Sorted by</dt>
          <dd>{sortedBy}</dd>
          <dt>Why</dt>
          <dd>{humanizeRouteCode(card.routeCode)}</dd>
          <dt>Time</dt>
          <dd className="tabular">{formattedLatency ?? "n/a"}</dd>
          <dt>Fallback</dt>
          <dd>
            {card.routeCode === "cloud_retry_invalid_output"
              ? "Phone's answer didn't check out, so we asked the cloud"
              : card.fallbackReason ?? "none"}
          </dd>
          <dt>Sync</dt>
          <dd>{card.hasPendingWrites ? "Not sent yet, no signal" : "Sent to the board"}</dd>
          {card.street && (
            <>
              <dt>Street</dt>
              <dd>
                Street matched: {card.street}
                {card.locationHint ? ` (from '${card.locationHint}')` : ""}
              </dd>
            </>
          )}
          {card.modelVersion && (
            <>
              <dt>Model</dt>
              <dd>{card.modelVersion}</dd>
            </>
          )}
        </dl>
      </details>
    </div>
  );
}
