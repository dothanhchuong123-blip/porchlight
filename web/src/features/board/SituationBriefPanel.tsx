import { useMemo, useState } from "react";
import { formatRelativeTime } from "../../lib/format";
import type { BriefDoc, CardDoc, MatchDoc } from "../../lib/types";

export interface SituationBriefPanelProps {
  brief: BriefDoc | null;
  matches: readonly MatchDoc[];
  cards: readonly CardDoc[];
  isOffline: boolean;
  isGenerating: boolean;
  briefError: string | null;
  onGenerate: () => Promise<void>;
  onSelectCard: (card: CardDoc) => void;
  onAcceptMatch: (match: MatchDoc) => Promise<void>;
  onDismissMatch: (match: MatchDoc) => Promise<void>;
  headingTag?: "h2" | "h3";
}

export function SituationBriefPanel({
  brief,
  matches,
  cards,
  isOffline,
  isGenerating,
  briefError,
  onGenerate,
  onSelectCard,
  onAcceptMatch,
  onDismissMatch,
  headingTag = "h2",
}: SituationBriefPanelProps) {
  const [busyMatchId, setBusyMatchId] = useState<string | null>(null);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const hasUnresolvedCards = useMemo(
    () => cards.some((c) => c.status !== "resolved"),
    [cards],
  );

  const activeMatches = useMemo(
    () =>
      matches.filter((m) => {
        if (m.status === "dismissed") return false;
        const needCard = cardById.get(m.needId);
        const offerCard = cardById.get(m.offerId);
        if (!needCard || !offerCard) return false;
        return needCard.status !== "resolved" && offerCard.status !== "resolved";
      }),
    [matches, cardById],
  );

  if (!brief && activeMatches.length === 0 && !hasUnresolvedCards) {
    return null;
  }

  const buttonLabel = isGenerating
    ? "Summarizing…"
    : isOffline
      ? "Needs signal (cloud)"
      : brief
        ? "Refresh brief"
        : "Summarize board";

  const HeadingTag = headingTag;
  const SubHeadingTag = headingTag === "h2" ? "h3" : "h4";

  return (
    <section
      className="coord-brief"
      data-source="cloud"
      aria-label="Coordinator situation brief"
    >
      <div className="coord-brief__head">
        <div>
          <HeadingTag className="coord-brief__title">Coordinator brief</HeadingTag>
          {brief && (
            <p className="coord-brief__meta">
              Cloud brief · {formatRelativeTime(brief.clientCreatedAt)}
              {brief.postCount > 0 ? ` · ${brief.postCount} open` : ""}
            </p>
          )}
        </div>

        <button
          type="button"
          className="coord-brief__btn"
          disabled={isOffline || isGenerating || !hasUnresolvedCards}
          onClick={() => void onGenerate()}
        >
          {buttonLabel}
        </button>
      </div>

      {briefError && (
        <p className="coord-brief__error" role="alert">
          {briefError}
        </p>
      )}

      {brief ? (
        <div className="coord-brief__body">
          <p className="coord-brief__headline">{brief.headline}</p>
          <p className="coord-brief__summary">{brief.text}</p>
        </div>
      ) : (
        <p className="coord-brief__empty">
          {isOffline
            ? "Connect briefly to generate a cloud situation brief across all open notices."
            : "Summarize open needs and offers in the cloud to suggest nearby matches."}
        </p>
      )}

      {activeMatches.length > 0 && (
        <div className="coord-matches">
          <SubHeadingTag className="coord-matches__title">Suggested matches</SubHeadingTag>
          <ul className="coord-matches__list" role="list">
            {activeMatches.map((match) => {
              const needCard = cardById.get(match.needId);
              const offerCard = cardById.get(match.offerId);
              if (!needCard || !offerCard) return null;
              const isBusy = busyMatchId === match.id;
              const isAccepted =
                match.status === "accepted" ||
                (needCard.status === "matched" && offerCard.status === "matched");

              return (
                <li key={match.id} className="coord-match">
                  <p className="coord-match__reason">
                    {match.reason}
                    {match.distanceM !== null ? ` · ${match.distanceM} m walk` : ""}
                  </p>
                  <p className="coord-match__quotes">
                    <b>{needCard.authorName}:</b> <q>{match.quoteNeed}</q>
                    {" · "}
                    <b>{offerCard.authorName}:</b> <q>{match.quoteOffer}</q>
                  </p>
                  <div className="coord-match__actions">
                    <button
                      type="button"
                      className="btn-text coord-match__link"
                      onClick={() => onSelectCard(needCard)}
                    >
                      View notice
                    </button>
                    {isAccepted ? (
                      <span className="coord-match__accepted">Matched</span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="coord-brief__btn coord-brief__btn--primary"
                          disabled={isBusy}
                          onClick={() => {
                            setBusyMatchId(match.id);
                            void onAcceptMatch(match).finally(() => setBusyMatchId(null));
                          }}
                        >
                          Accept match
                        </button>
                        <button
                          type="button"
                          className="coord-brief__btn"
                          disabled={isBusy}
                          onClick={() => {
                            setBusyMatchId(match.id);
                            void onDismissMatch(match).finally(() => setBusyMatchId(null));
                          }}
                        >
                          Dismiss
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
