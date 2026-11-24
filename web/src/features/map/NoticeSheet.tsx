import { useEffect, useState } from "react";
import { verifyCardSignatures, type CardSignatureStatus } from "../../lib/cardCrypto";
import {
  findPossibleMatch,
  formatCarriedBy,
  formatPlaceLabel,
  getCardProvenanceParts,
  getMarginBadge,
  humanizeRouteCode,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import { formatLatency, formatRelativeTime, STATUS_LABELS } from "../../lib/format";
import { findMarks } from "../../lib/marks";
import type { Placement } from "../../lib/placement";
import {
  CARD_STATUSES,
  type CardDoc,
  type CardStatus,
  type PostDoc,
  type ReviewDoc,
} from "../../lib/types";
import { SecondOpinionBlock } from "../board/SecondOpinionBlock";

export interface NoticeSheetProps {
  card: CardDoc;
  post?: PostDoc | null;
  stackedCards: readonly CardDoc[];
  allCards: readonly CardDoc[];
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc | null;
  placement: Placement;
  streetName: string | null;
  matchDistanceM: number | null;
  currentUid: string | null;
  onSelectCard: (card: CardDoc) => void;
  onUpdateStatus: (card: CardDoc, nextStatus: CardStatus) => Promise<void>;
  onAcceptReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onDismissReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onClose: () => void;
  onFindInList: (card: CardDoc) => void;
}

export function NoticeSheet({
  card,
  post = null,
  stackedCards,
  allCards,
  extraReports,
  review,
  placement,
  streetName,
  matchDistanceM,
  currentUid,
  onSelectCard,
  onUpdateStatus,
  onAcceptReview,
  onDismissReview,
  onClose,
  onFindInList,
}: NoticeSheetProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const sigKey = `${card.id}|${card.sig ?? ""}|${card.sortedBySig ?? ""}|${card.status}`;
  const [sigResult, setSigResult] = useState<{
    key: string;
    status: CardSignatureStatus;
  } | null>(null);
  useEffect(() => {
    if (!card.sig && !card.sortedBySig) {
      return;
    }
    let cancelled = false;
    void verifyCardSignatures(card).then((status) => {
      if (!cancelled) setSigResult({ key: sigKey, status });
    });
    return () => {
      cancelled = true;
    };
  }, [card, sigKey]);
  const sigStatus = sigResult?.key === sigKey ? sigResult.status : null;

  const meta = getMarginBadge(card);
  const placeLabel = formatPlaceLabel(card, placement, streetName);
  const timeLabel = formatRelativeTime(card.clientCreatedAt);
  const match = findPossibleMatch(card, allCards);
  const matchPlace = match
    ? match.locationHint ??
      (streetOf(match.locationHint) !== NO_STREET_LABEL ? streetOf(match.locationHint) : null)
    : null;

  const isAuthor = currentUid !== null && card.authorUid === currentUid;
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
  const provenanceParts = getCardProvenanceParts(
    card,
    currentUid,
    review?.outcome ?? null,
    post,
  );
  const carriedBy = formatCarriedBy(card);

  return (
    <section
      className="notice-sheet" data-source={card.aiSource}
      aria-label={`Notice details: ${card.summary}`}
      aria-live="polite"
    >
      {stackedCards.length > 1 && (
        <div className="notice-sheet__stack" role="group" aria-label="Notices at this building">
          {stackedCards.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              className="notice-sheet__stack-btn"
              aria-pressed={item.id === card.id}
              onClick={() => onSelectCard(item)}
            >
              #{idx + 1} {item.kind}
            </button>
          ))}
        </div>
      )}

      <div className="notice-sheet__meta">
        <span className={`notice-sheet__kind margin--${meta.tone}`}>{meta.word}</span>
        <div className="notice-sheet__right">
          <span className="notice-sheet__where">
            {placeLabel} · {timeLabel}
          </span>
          <button type="button" className="notice-sheet__close" onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      <h2 className="notice-sheet__sum">{card.summary}</h2>

      {isPhoto && <p className="notice-sheet__photo-label">Copied from a paper note by {card.authorName}</p>}

      <p className="notice-sheet__raw">
        “
        {segments.map((seg, i) =>
          seg.placeOf !== null ? (
            <em key={i} className={placeClass}>
              {seg.text}
            </em>
          ) : (
            <span key={i}>{seg.text}</span>
          ),
        )}
        ”
      </p>

      {match && (
        <button
          type="button"
          className="notice-sheet__match"
          onClick={() => onSelectCard(match)}
        >
          <span className="notice-sheet__match-label">
            {match.summary.replace(/[.\s]+$/, "")}
            {matchPlace ? ` at ${matchPlace}` : ""}, {match.authorName}
          </span>
          {matchDistanceM !== null && (
            <span className="notice-sheet__match-dist">
              about {Math.max(10, Math.round(matchDistanceM / 10) * 10)} m
            </span>
          )}
        </button>
      )}

      <p className="notice-sheet__prov">
        {card.authorName} ·{" "}
        {provenanceParts.map((part, idx) =>
          part.onDevice ? (
            <span key={idx} className="provenance--device">
              {part.text}
            </span>
          ) : (
            <span key={idx}>{part.text}</span>
          ),
        )}
        {card.hasPendingWrites ? " · Not sent yet, will send when there’s signal" : ""}
        {carriedBy ? ` · ${carriedBy}` : ""}
      </p>

      {extraReports && extraReports.length > 0 && (
        <div className="extra-reports extra-reports--sheet">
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

      {isAuthor && (
        <div className="notice-sheet__status" role="group" aria-label="Notice status">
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
      )}

      <button type="button" className="btn-text notice-sheet__find" onClick={() => onFindInList(card)}>
        Find in list
      </button>

      <details className="detail-details notice-sheet__details">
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
    </section>
  );
}
