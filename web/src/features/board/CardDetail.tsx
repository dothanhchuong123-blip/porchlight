import { useEffect, useId, useMemo, useState } from "react";
import {
  getCachedCardSignatureStatus,
  verifyCardSignatures,
  type CardSignatureStatus,
} from "../../lib/cardCrypto";
import {
  buildChainOfHands,
  findPossibleMatch,
  formatBorrowedSortLine,
  formatCardSourceTag,
  formatDisplayPlaceLabel,
  formatDisplayRawText,
  getKindVerb,
  getMarginBadge,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import {
  CATEGORY_LABELS,
  formatRelativeTime,
  KIND_LABELS,
  STATUS_LABELS,
  URGENCY_LABELS,
} from "../../lib/format";
import { findMarks } from "../../lib/marks";
import type { Placement } from "../../lib/placement";
import { evaluateSurvivalClock } from "../../lib/survivalClock";
import {
  type CardDoc,
  type CardHazardBlockage,
  type CardStatus,
  type PostDoc,
  type ReviewDoc,
} from "../../lib/types";
import { SecondOpinionBlock } from "./SecondOpinionBlock";

export type SelectedItem =
  | { type: "card"; card: CardDoc }
  | { type: "pending"; post: PostDoc };

export interface CardDetailProps {
  selected: SelectedItem;
  post?: PostDoc | null;
  allCards?: readonly CardDoc[];
  stackedCards?: readonly CardDoc[];
  placement?: Placement | null;
  streetName?: string | null;
  matchDistanceM?: number | null;
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc;
  currentUid: string | null;
  isPinnedToRound?: boolean;
  onTogglePinToRound?: (cardId: string) => void;
  onSelectCard?: (card: CardDoc) => void;
  onUpdateStatus: (card: CardDoc, status: CardStatus) => Promise<void>;
  onAcceptReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onDismissReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onOpenWalkingRound?: () => void;
  onSendBySound?: (card: CardDoc) => void;
  onClose: () => void;
  headingId?: string;
}

function hazardActionText(blockage: CardHazardBlockage): string {
  switch (blockage) {
    case "live_wire_avoid":
      return "Keep clear · live wire";
    case "impassable_all":
      return "Road closed";
    case "vehicle_only":
      return "Foot only past here";
  }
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
  isPinnedToRound = false,
  onTogglePinToRound,
  onSelectCard,
  onUpdateStatus,
  onAcceptReview,
  onDismissReview,
  onSendBySound,
  onClose,
  headingId,
}: CardDetailProps) {
  const generatedId = useId();
  const titleId = headingId ?? generatedId;
  const [sigResult, setSigResult] = useState<{ key: string; status: CardSignatureStatus } | null>(
    null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const activeCard = selected.type === "card" ? selected.card : null;

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [activeCard?.id]);

  const activeSigKey = activeCard
    ? `${activeCard.id}:${activeCard.authorKey ?? ""}:${activeCard.sig ?? ""}:${activeCard.sortedByKey ?? ""}:${activeCard.sortedBySig ?? ""}`
    : null;

  const cachedSig = useMemo(
    () => (activeCard ? getCachedCardSignatureStatus(activeCard) : null),
    [activeCard],
  );

  useEffect(() => {
    if (!activeCard || !activeSigKey || cachedSig) return;
    let cancelled = false;
    void verifyCardSignatures(activeCard).then((status) => {
      if (!cancelled) setSigResult({ key: activeSigKey, status });
    });
    return () => {
      cancelled = true;
    };
  }, [activeCard, activeSigKey, cachedSig]);

  const sigStatus =
    cachedSig ?? (activeSigKey && sigResult?.key === activeSigKey ? sigResult.status : null);

  if (selected.type === "pending") {
    const pendingPost: PostDoc = selected.post;
    const isPhotoPending = pendingPost.inputKind === "photo";
    return (
      <div className="detail-stack">
        <div className="detail-top">
          <div className="detail-meta-head">
            <span className="notice-row__margin margin--calm">Saved note</span>
            <span className="notice-row__kind">Waiting for a signal</span>
          </div>
          <button type="button" className="btn-text" onClick={onClose}>
            Close
          </button>
        </div>

        <h2 id={titleId} className="detail-summary">
          Waiting for a signal to sort
        </h2>

        <p className="detail-author">
          Posted by {pendingPost.authorName} · {formatRelativeTime(pendingPost.clientCreatedAt, nowMs)}
        </p>

        <div className="quoted-note quoted-note--strong">
          <span className="quoted-note__label">
            {isPhotoPending ? "From a photo of a paper note" : "Their words"}
          </span>
          <p>{formatDisplayRawText(pendingPost.rawText)}</p>
        </div>

        <dl className="kv-list">
          <div className="kv-row">
            <dt className="kv-k">Board</dt>
            <dd className="kv-v">
              {pendingPost.hasPendingWrites ? "Waiting on this phone to send" : "On shared board"}
            </dd>
          </div>
        </dl>
      </div>
    );
  }

  const card: CardDoc = selected.card;
  const isAuthor = currentUid !== null && card.authorUid === currentUid;
  const badge = getMarginBadge(card);
  const sourceTag = formatCardSourceTag(card, currentUid);
  const borrowedSortLine = formatBorrowedSortLine(card);
  const verb = getKindVerb(card.kind);
  const categoryWord = CATEGORY_LABELS[card.category].toLowerCase();
  const placeLabel = formatDisplayPlaceLabel(card, placement ?? null, streetName);
  const match = allCards ? findPossibleMatch(card, allCards) : null;
  const matchPlace = match
    ? match.locationHint ??
      (streetOf(match.locationHint) !== NO_STREET_LABEL ? streetOf(match.locationHint) : null)
    : null;
  const displayRaw = formatDisplayRawText(card.rawText);
  const segments = findMarks(displayRaw, [{ quote: null, locationHint: card.locationHint }]);
  const placeClass =
    card.aiSource === "on_device" ? "quoted-note__place--device" : "quoted-note__place--cloud";
  const isPhoto = post?.inputKind === "photo";
  const survival = card.status === "resolved" ? null : evaluateSurvivalClock(card, nowMs);
  const isUrgentClock = survival?.state === "imminent" || survival?.state === "overdue";

  const chain = buildChainOfHands(card, {
    post,
    review,
    sigStatus,
    viewerUid: currentUid,
    nowMs,
  });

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
          <span className={`source-tag source-tag--${sourceTag.tone}`}>{sourceTag.label}</span>
          <span className="notice-row__kind">
            <strong>{verb}</strong> {categoryWord}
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
        {placeLabel} · {formatRelativeTime(card.clientCreatedAt, nowMs)}
      </p>

      {borrowedSortLine && (
        <p className="borrowed-sort-note" role="note">
          {borrowedSortLine}
        </p>
      )}

      <div className="quoted-note quoted-note--strong">
        <span className="quoted-note__label">
          {isPhoto ? `Copied from a paper note by ${card.authorName}` : "Their words"}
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

      {sigStatus?.hasFailure && (
        <p className="detail-sig--invalid" role="alert">
          Signature check did not match — check with the neighbor in person before acting.
        </p>
      )}

      <div className="field-group">
        <h3 className="walking-round-subhead">What this phone read</h3>
        <dl className="kv-list">
          <div className="kv-row">
            <dt className="kv-k">Kind</dt>
            <dd className="kv-v">
              {KIND_LABELS[card.kind]} · {CATEGORY_LABELS[card.category]}
            </dd>
          </div>
          <div className="kv-row">
            <dt className="kv-k">Urgency</dt>
            <dd className={`kv-v${card.urgency === "critical" ? " crit" : ""}`}>
              {URGENCY_LABELS[card.urgency]} · {STATUS_LABELS[card.status]}
            </dd>
          </div>
          {card.peopleCount !== null && (
            <div className="kv-row">
              <dt className="kv-k">People</dt>
              <dd className="kv-v">
                {card.peopleCount} {card.peopleCount === 1 ? "person" : "people"}
              </dd>
            </div>
          )}
          <div className="kv-row">
            <dt className="kv-k">Street</dt>
            <dd className="kv-v">
              {placeLabel}
              {card.locationHint && card.locationHint !== placeLabel ? (
                <span className="kv-quote"> · “{card.locationHint}”</span>
              ) : null}
            </dd>
          </div>
          {survival && survival.state !== "none" && survival.label && (
            <div className="kv-row">
              <dt className="kv-k">Clock</dt>
              <dd className={`kv-v${isUrgentClock ? " crit" : ""}`}>
                {survival.label}
                {card.deadline?.quote ? <span className="kv-quote"> · “{card.deadline.quote}”</span> : null}
              </dd>
            </div>
          )}
          {card.hazard && card.status !== "resolved" && (
            <div className="kv-row">
              <dt className="kv-k">Road</dt>
              <dd className={`kv-v${card.hazard.blockage !== "vehicle_only" ? " crit" : ""}`}>
                {hazardActionText(card.hazard.blockage)}
                <span className="kv-quote"> · “{card.hazard.quote}”</span>
              </dd>
            </div>
          )}
          {card.supplyCapability && (
            <div className="kv-row">
              <dt className="kv-k">Can share</dt>
              <dd className="kv-v">
                {card.supplyCapability.capacityCount}× {card.supplyCapability.item}
                <span className="kv-quote"> · “{card.supplyCapability.quote}”</span>
              </dd>
            </div>
          )}
        </dl>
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
                {report.authorName} · {formatRelativeTime(report.clientCreatedAt, nowMs)}: “
                {formatDisplayRawText(report.rawText)}”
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

      {Boolean(card.needsSecondCheck) && (!review || review.state !== "done") && (
        <p className="detail-author">Marked for a second look when online.</p>
      )}

      <div className="field-group">
        <h3 className="walking-round-subhead">Chain of hands</h3>
        {chain.hasFailure && (
          <p className="detail-sig--invalid" role="alert">
            Signature check did not match — check with the neighbor in person before acting.
          </p>
        )}
        {chain.compact ? (
          <div className="chain-summary">
            {chain.steps.map((s) => (
              <p key={s.id}>{s.detail}</p>
            ))}
          </div>
        ) : (
          <ol className="chain" role="list">
            {chain.steps.map((s) => (
              <li key={s.id} className={s.tone !== "neutral" ? s.tone : undefined}>
                {s.detail}
              </li>
            ))}
          </ol>
        )}
      </div>

      {currentUid !== null ? (
        <div className="field-group">
          <span className="field-label">Status</span>
          <div className="segmented" role="group" aria-label="Notice status">
            {card.status !== "open" && (
              <button
                type="button"
                className="segmented__btn"
                onClick={() => void onUpdateStatus(card, "open")}
              >
                Reopen
              </button>
            )}
            <button
              type="button"
              className="segmented__btn"
              aria-pressed={card.status === "matched"}
              onClick={() => void onUpdateStatus(card, "matched")}
            >
              Mark matched
            </button>
            <button
              type="button"
              className="segmented__btn"
              aria-pressed={card.status === "resolved"}
              onClick={() => void onUpdateStatus(card, "resolved")}
            >
              Mark resolved
            </button>
          </div>
        </div>
      ) : (
        <p className="detail-author">Status: {STATUS_LABELS[card.status]}</p>
      )}

      {onTogglePinToRound && card.status !== "resolved" && (
        <button
          type="button"
          className="callout-row"
          aria-pressed={isPinnedToRound}
          onClick={() => onTogglePinToRound(card.id)}
        >
          <span>{isPinnedToRound ? "In your round" : "Add to my round"}</span>
          <span>{isPinnedToRound ? "Tap to remove" : "Priority stop"}</span>
        </button>
      )}

      {onSendBySound && (
        <button
          type="button"
          className="btn-secondary"
          onClick={() => onSendBySound(card)}
        >
          Send this notice by sound
        </button>
      )}
    </div>
  );
}
