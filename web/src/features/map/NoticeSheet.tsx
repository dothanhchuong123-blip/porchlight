import { useEffect, useMemo, useState } from "react";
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
  getMarginBadge,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import {
  CATEGORY_LABELS,
  formatRelativeTime,
  KIND_LABELS,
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
import { SecondOpinionBlock } from "../board/SecondOpinionBlock";

export interface NoticeSheetProps {
  card: CardDoc;
  post?: PostDoc | null;
  stackedCards: readonly CardDoc[];
  allCards: readonly CardDoc[];
  extraReports?: readonly CardDoc[];
  review?: ReviewDoc;
  placement: Placement | null;
  streetName: string | null;
  matchDistanceM: number | null;
  currentUid: string | null;
  isPinnedToRound?: boolean;
  onTogglePinToRound?: (cardId: string) => void;
  onSelectCard: (card: CardDoc) => void;
  onUpdateStatus: (card: CardDoc, status: CardStatus) => Promise<void>;
  onAcceptReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onDismissReview?: (card: CardDoc, review: ReviewDoc) => Promise<void>;
  onOpenWalkingRound?: () => void;
  onSendBySound?: (card: CardDoc) => void;
  onFindInList: (card: CardDoc) => void;
  onClose: () => void;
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
  isPinnedToRound = false,
  onTogglePinToRound,
  onSelectCard,
  onUpdateStatus,
  onAcceptReview,
  onDismissReview,
  onSendBySound,
  onFindInList,
  onClose,
}: NoticeSheetProps) {
  const [sigResult, setSigResult] = useState<{ key: string; status: CardSignatureStatus } | null>(
    null,
  );
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [card.id]);

  const sigKey = `${card.id}:${card.authorKey ?? ""}:${card.sig ?? ""}:${card.sortedByKey ?? ""}:${card.sortedBySig ?? ""}`;
  const cachedSig = useMemo(() => getCachedCardSignatureStatus(card), [card]);

  useEffect(() => {
    if (cachedSig) return;
    let cancelled = false;
    void verifyCardSignatures(card).then((status) => {
      if (!cancelled) setSigResult({ key: sigKey, status });
    });
    return () => {
      cancelled = true;
    };
  }, [card, sigKey, cachedSig]);

  const sigStatus = cachedSig ?? (sigResult?.key === sigKey ? sigResult.status : null);

  const meta = getMarginBadge(card);
  const sourceTag = formatCardSourceTag(card, currentUid);
  const borrowedSortLine = formatBorrowedSortLine(card);
  const placeLabel = formatDisplayPlaceLabel(card, placement, streetName);
  const timeLabel = formatRelativeTime(card.clientCreatedAt, nowMs);
  const match = findPossibleMatch(card, allCards);
  const matchPlace = match
    ? match.locationHint ??
      (streetOf(match.locationHint) !== NO_STREET_LABEL ? streetOf(match.locationHint) : null)
    : null;

  const isAuthor = currentUid !== null && card.authorUid === currentUid;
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
    <section
      className="notice-sheet"
      data-source={card.aiSource}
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
        <span className="notice-row__badges">
          <span className={`notice-sheet__kind margin--${meta.tone}`}>{meta.word}</span>
          <span className={`source-tag source-tag--${sourceTag.tone}`}>{sourceTag.label}</span>
        </span>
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

      {borrowedSortLine && (
        <p className="borrowed-sort-note" role="note">
          {borrowedSortLine}
        </p>
      )}

      {isPhoto && (
        <p className="notice-sheet__photo-label">Copied from a paper note by {card.authorName}</p>
      )}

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

      {sigStatus?.hasFailure && (
        <p className="detail-sig--invalid" role="alert">
          Signature check did not match — check with the neighbor in person before acting.
        </p>
      )}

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
            {URGENCY_LABELS[card.urgency]}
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

      {extraReports && extraReports.length > 0 && (
        <div className="extra-reports extra-reports--sheet">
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

      {currentUid !== null && (
        <div className="notice-sheet__status" role="group" aria-label="Notice status">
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

      <button type="button" className="btn-text notice-sheet__find" onClick={() => onFindInList(card)}>
        Find in list
      </button>
    </section>
  );
}
