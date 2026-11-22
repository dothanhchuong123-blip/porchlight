import {
  findPossibleMatch,
  getCardProvenance,
  NO_STREET_LABEL,
  streetOf,
} from "../../lib/display";
import { CATEGORY_LABELS, formatLatency, formatRelativeTime, STATUS_LABELS } from "../../lib/format";
import { findMarks } from "../../lib/marks";
import type { Placement } from "../../lib/placement";
import { CARD_STATUSES, type CardDoc, type CardStatus } from "../../lib/types";
import { humanizeRouteCode } from "../../lib/display";

export interface NoticeSheetProps {
  card: CardDoc;
  stackedCards: readonly CardDoc[];
  allCards: readonly CardDoc[];
  placement: Placement;
  streetName: string | null;
  matchDistanceM: number | null;
  currentUid: string | null;
  onSelectCard: (card: CardDoc) => void;
  onUpdateStatus: (card: CardDoc, nextStatus: CardStatus) => Promise<void>;
  onClose: () => void;
}

function getKindMetaLabel(card: CardDoc): { text: string; tone: string } {
  const category = CATEGORY_LABELS[card.category].toLowerCase();
  if (card.status === "resolved") {
    return { text: `Done · ${category}`, tone: "calm" };
  }
  if (card.kind === "offer") {
    return { text: `Offer · ${category}`, tone: "go" };
  }
  if (card.kind === "info") {
    return { text: `Update · ${category}`, tone: "calm" };
  }
  if (card.urgency === "critical") {
    return { text: `Critical need · ${category}`, tone: "critical" };
  }
  if (card.urgency === "high") {
    return { text: `Urgent need · ${category}`, tone: "today" };
  }
  return { text: `Need · ${category}`, tone: "today" };
}

function formatPlaceLabel(
  card: CardDoc,
  placement: Placement,
  streetName: string | null,
): string {
  const fallbackStreet = streetOf(card.locationHint);
  const labelStreet =
    streetName ?? (fallbackStreet !== NO_STREET_LABEL ? fallbackStreet : null);

  if (placement.kind === "street") {
    return labelStreet ? `Somewhere on ${labelStreet}` : "Somewhere on this street";
  }
  if (placement.kind === "house" && placement.precision === "estimated") {
    const base = card.locationHint ?? labelStreet ?? "This block";
    return `${base} · approximate location`;
  }
  if (placement.kind === "house" && placement.precision === "gps" && !card.locationHint) {
    return labelStreet ? `Near ${labelStreet} (GPS)` : "GPS location";
  }
  return card.locationHint ?? labelStreet ?? "Placed on map";
}

export function NoticeSheet({
  card,
  stackedCards,
  allCards,
  placement,
  streetName,
  matchDistanceM,
  currentUid,
  onSelectCard,
  onUpdateStatus,
  onClose,
}: NoticeSheetProps) {
  const meta = getKindMetaLabel(card);
  const placeLabel = formatPlaceLabel(card, placement, streetName);
  const timeLabel = formatRelativeTime(card.clientCreatedAt);
  const match = findPossibleMatch(card, allCards);
  const matchPlace = match
    ? match.locationHint ?? (streetOf(match.locationHint) !== NO_STREET_LABEL ? streetOf(match.locationHint) : null)
    : null;

  const isAuthor = currentUid !== null && card.authorUid === currentUid;
  const segments = findMarks(card.rawText, [{ quote: null, locationHint: card.locationHint }]);
  const formattedLatency = formatLatency(card.latencyMs);
  const sortedBy =
    card.aiSource === "on_device"
      ? `${isAuthor ? "Your phone" : `${card.authorName}'s phone`} (Gemini Nano, on-device)`
      : `Cloud (${card.modelVersion ?? "gemini-3.5-flash-lite"})`;

  return (
    <section
      className="notice-sheet"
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
        <span className={`notice-sheet__kind margin--${meta.tone}`}>{meta.text}</span>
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

      <p className="notice-sheet__raw">
        “
        {segments.map((seg, i) =>
          seg.placeOf !== null ? (
            <em key={i}>{seg.text}</em>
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
        {card.authorName} · {getCardProvenance(card, currentUid)}
        {card.hasPendingWrites ? " · not sent yet, no signal" : ""}
      </p>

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

      <details className="detail-details notice-sheet__details">
        <summary>How this was processed</summary>
        <dl className="detail-dl">
          <dt>Sorted by</dt>
          <dd>{sortedBy}</dd>
          <dt>Why</dt>
          <dd>{humanizeRouteCode(card.routeCode)}</dd>
          <dt>Time</dt>
          <dd className="tabular">{formattedLatency ?? "n/a"}</dd>
          {card.street && (
            <>
              <dt>Street</dt>
              <dd>
                Street matched: {card.street}
                {card.locationHint ? ` (from '${card.locationHint}')` : ""}
              </dd>
            </>
          )}
        </dl>
      </details>
    </section>
  );
}
