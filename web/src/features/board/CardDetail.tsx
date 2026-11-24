import { useEffect, useId, useState } from "react";
import { verifyCardSignatures, type CardSignatureStatus } from "../../lib/cardCrypto";
import {
  findPossibleMatch,
  formatCarriedBy,
  formatPlaceLabel,
  getKindVerb,
  getMarginBadge,
  humanizeRouteCode,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import {
  CATEGORY_LABELS,
  formatLatency,
  formatRelativeTime,
  KIND_LABELS,
  STATUS_LABELS,
} from "../../lib/format";
import { findMarks } from "../../lib/marks";
import type { Placement } from "../../lib/placement";
import {
  CARD_STATUSES,
  type CardDoc,
  type CardStatus,
  type PostDoc,
  type ReviewDoc,
} from "../../lib/types";
import type { SelectedItem } from "./BoardView";
import { SecondOpinionBlock } from "./SecondOpinionBlock";

export interface CardDetailProps {
  selected: SelectedItem;
  post?: PostDoc | null;
  allCards?: readonly CardDoc[];
  stackedCards?: readonly CardDoc[];
  placement?: Placement | null;
  streetName?: string | null;
  matchDistanceM?: number | null;
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc | null;
  currentUid: string | null;
  onSelectCard?: (card: CardDoc) => void;
  onUpdateStatus: (card: CardDoc, nextStatus: CardStatus) => Promise<void>;
  onAcceptReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onDismissReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onClose: () => void;
  headingId?: string;
}

export function CardDetail({
  selected,
  post = null,
  allCards,
  stackedCards,
  placement,
  streetName = null,
  matchDistanceM = null,
  extraReports,
  review,
  currentUid,
  onSelectCard,
  onUpdateStatus,
  onAcceptReview,
  onDismissReview,
  onClose,
  headingId,
}: CardDetailProps) {
  const generatedHeadingId = useId();
  const titleId = headingId ?? generatedHeadingId;
  const activeCard = selected.type === "card" ? selected.card : null;
  const activeSigKey = activeCard
    ? `${activeCard.id}|${activeCard.sig ?? ""}|${activeCard.sortedBySig ?? ""}|${activeCard.status}`
    : null;
  const [sigResult, setSigResult] = useState<{
    key: string;
    status: CardSignatureStatus;
  } | null>(null);

  useEffect(() => {
    if (!activeCard || !activeSigKey || (!activeCard.sig && !activeCard.sortedBySig)) {
      return;
    }
    let cancelled = false;
    void verifyCardSignatures(activeCard).then((status) => {
      if (!cancelled) setSigResult({ key: activeSigKey, status });
    });
    return () => {
      cancelled = true;
    };
  }, [activeCard, activeSigKey]);

  const sigStatus =
    activeSigKey && sigResult?.key === activeSigKey ? sigResult.status : null;

  if (selected.type === "pending") {
    const pendingPost: PostDoc = selected.post;
    const isPendingAuthor = currentUid !== null && pendingPost.authorUid === currentUid;
    const isPhotoPending = pendingPost.inputKind === "photo";
    const pendingReadBy =
      pendingPost.readBy === "on_device"
        ? `${isPendingAuthor ? "This phone" : `${pendingPost.authorName}'s phone`}`
        : "The cloud";
    return (
      <div className="detail-stack">
        <div className="detail-top">
          <div className="detail-meta-head">
            <span className="notice-row__margin margin--calm">Saved note</span>
            <span className="notice-row__kind">Waiting to be sorted</span>
          </div>
          <button type="button" className="btn-text" onClick={onClose}>
            Close
          </button>
        </div>

        <h2 id={titleId} className="detail-summary">
          Waiting for a signal to sort
        </h2>

        <p className="detail-author">
          Posted by {pendingPost.authorName} · {formatRelativeTime(pendingPost.clientCreatedAt)}
        </p>

        <div className="quoted-note quoted-note--strong">
          <span className="quoted-note__label">
            {isPhotoPending ? "From a photo of a paper note" : "What they wrote"}
          </span>
          <p>{pendingPost.rawText}</p>
        </div>

        <details className="detail-details">
          <summary>How this was processed</summary>
          <dl className="detail-dl">
            {isPhotoPending && pendingPost.readBy && (
              <>
                <dt>Read by</dt>
                <dd>{pendingReadBy}</dd>
              </>
            )}
            <dt>Sorted by</dt>
            <dd>Waiting for signal (cloud)</dd>
            <dt>Why</dt>
            <dd>{humanizeRouteCode(pendingPost.routeCode)}</dd>
            <dt>Sync</dt>
            <dd>
              {pendingPost.hasPendingWrites ? "Not sent yet, no signal" : "Sent to the board"}
            </dd>
          </dl>
        </details>
      </div>
    );
  }

  const card: CardDoc = selected.card;
  const isAuthor = currentUid !== null && card.authorUid === currentUid;
  const carriedBy = formatCarriedBy(card);
  const badge = getMarginBadge(card);
  const verb = getKindVerb(card.kind);
  const categoryWord = CATEGORY_LABELS[card.category].toLowerCase();
  const placeLabel = formatPlaceLabel(card, placement ?? null, streetName);
  const match = allCards ? findPossibleMatch(card, allCards) : null;
  const matchPlace = match
    ? match.locationHint ??
      (streetOf(match.locationHint) !== NO_STREET_LABEL ? streetOf(match.locationHint) : null)
    : null;
  const segments = findMarks(card.rawText, [{ quote: null, locationHint: card.locationHint }]);
  const placeClass =
    card.aiSource === "on_device" ? "quoted-note__place--device" : "quoted-note__place--cloud";
  const formattedLatency = formatLatency(card.latencyMs);
  const sortedBy =
    card.aiSource === "on_device"
      ? card.sortedByName?.trim()
        ? `${card.sortedByName.trim()} (nearby device)`
        : `${isAuthor ? "This phone" : `${card.authorName}'s phone`}`
      : card.modelVersion ? `The cloud (${card.modelVersion})` : "The cloud";

  const isPhoto = post?.inputKind === "photo";
  const readByLabel =
    post?.readBy === "on_device"
      ? `${isAuthor ? "This phone" : `${card.authorName}'s phone`}`
      : "The cloud";

  return (
    <div className="detail-stack" data-source={card.aiSource}>
      {stackedCards && stackedCards.length > 1 && onSelectCard && (
        <div className="notice-sheet__stack" role="group" aria-label="Notices at this building">
          {stackedCards.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className="notice-sheet__stack-btn"
              aria-pressed={item.id === card.id}
              onClick={() => onSelectCard(item)}
            >
              #{idx + 1} {KIND_LABELS[item.kind].toLowerCase()}
            </button>
          ))}
        </div>
      )}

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
        {placeLabel}
        {card.peopleCount !== null
          ? ` · ${card.peopleCount} ${card.peopleCount === 1 ? "person" : "people"}`
          : ""}
      </p>

      <p className="detail-author">
        Posted by {card.authorName} · {formatRelativeTime(card.clientCreatedAt)}
        {carriedBy ? ` · ${carriedBy}` : ""}
      </p>

      <div className="quoted-note quoted-note--strong">
        <span className="quoted-note__label">
          {isPhoto ? `Copied from a paper note by ${card.authorName}` : "What they wrote"}
        </span>
        <p>
          {segments.map((seg, i) =>
            seg.placeOf !== null ? (
              <em key={i} className={placeClass}>
                {seg.text}
              </em>
            ) : (
              <span key={i}>{seg.text}</span>
            ),
          )}
        </p>
      </div>

      {match && onSelectCard && (
        <button
          type="button"
          className="detail-match"
          onClick={() => onSelectCard(match)}
        >
          <span className="notice-sheet__match-label">
            Possible match: {match.summary.replace(/[.\s]+$/, "")}
            {matchPlace ? ` at ${matchPlace}` : ""}, {match.authorName}
          </span>
          {matchDistanceM !== null && (
            <span className="notice-sheet__match-dist">
              about {Math.max(10, Math.round(matchDistanceM / 10) * 10)} m
            </span>
          )}
        </button>
      )}

      {extraReports && extraReports.length > 0 && (
        <div className="extra-reports">
          <p className="extra-reports__title">
            Reported by {1 + extraReports.length} neighbors
          </p>
          <ul className="extra-reports__list" role="list">
            {extraReports.map((report) => (
              <li key={report.id} className="extra-reports__item">
                {report.authorName} · {formatRelativeTime(report.clientCreatedAt)}: "{report.rawText}"
              </li>
            ))}
          </ul>
        </div>
      )}

      <SecondOpinionBlock
        card={card}
        review={review}
        isAuthor={isAuthor}
        onAcceptReview={onAcceptReview}
        onDismissReview={onDismissReview}
      />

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
          {isPhoto && post?.readBy && (
            <>
              <dt>Read by</dt>
              <dd>{readByLabel}</dd>
            </>
          )}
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
          {carriedBy && (
            <>
              <dt>Carried by</dt>
              <dd>{carriedBy}</dd>
            </>
          )}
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
          {review?.model && (
            <>
              <dt>Review</dt>
              <dd>{review.model}</dd>
            </>
          )}
          {sigStatus && sigStatus.summary !== "Unsigned" && (
            <>
              <dt>Signatures</dt>
              <dd className={sigStatus.hasFailure ? "detail-sig--invalid" : undefined}>
                {sigStatus.summary}
              </dd>
            </>
          )}
        </dl>
      </details>
    </div>
  );
}
