import { useEffect, useRef } from "react";
import {
  foldDuplicates,
  formatGroupCounts,
  groupByStreet,
  NO_STREET_LABEL,
} from "../../lib/display";
import type { IsolatedIsland } from "../map/hazardGraph";
import type {
  BoardFilter,
  CardDoc,
  OptimisticStructuringItem,
  PostDoc,
  ReviewDoc,
} from "../../lib/types";
import { CardItem, PendingPostItem } from "./CardItem";

export type SelectedItem =
  | { type: "card"; card: CardDoc }
  | { type: "pending"; post: PostDoc };

export interface BoardViewProps {
  boardName: string;
  cards: readonly CardDoc[];
  postsById?: ReadonlyMap<string, PostDoc>;
  reportsByCardId?: ReadonlyMap<string, readonly CardDoc[]>;
  reviewsByCardId?: ReadonlyMap<string, ReviewDoc>;
  reviewTally?: string | null;
  pendingPosts: readonly PostDoc[];
  optimisticItems: readonly OptimisticStructuringItem[];
  filter: BoardFilter;
  onFilterChange: (next: BoardFilter) => void;
  selected: SelectedItem | null;
  hoveredCardId?: string | null;
  onHoverCard?: (cardId: string | null) => void;
  onSelectCard: (card: CardDoc) => void;
  onSelectPending: (post: PostDoc) => void;
  onStartCompose: () => void;
  loading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  currentUid: string | null;
  focusedIsland?: IsolatedIsland | null;
  onClearFocusedIsland?: () => void;
  focusedDeadlineIds?: ReadonlySet<string> | null;
  onClearFocusedDeadlines?: () => void;
  showDemoIntro?: boolean;
  onDismissDemoIntro?: () => void;
  onPostSampleNote?: () => void;
  nowMs?: number;
}

const FILTER_TABS: Array<{ id: BoardFilter; label: string; emptyLabel: string }> = [
  { id: "all", label: "All", emptyLabel: "" },
  { id: "need", label: "Needs", emptyLabel: "need" },
  { id: "offer", label: "Can share", emptyLabel: "offer" },
  { id: "info", label: "Updates", emptyLabel: "info" },
  { id: "critical", label: "Urgent", emptyLabel: "critical" },
];

export function BoardView({
  boardName,
  cards,
  postsById,
  reportsByCardId,
  reviewsByCardId,
  reviewTally,
  pendingPosts,
  optimisticItems,
  filter,
  onFilterChange,
  selected,
  hoveredCardId = null,
  onHoverCard,
  onSelectCard,
  onSelectPending,
  onStartCompose,
  loading,
  errorMessage,
  onRetry,
  currentUid,
  focusedIsland = null,
  onClearFocusedIsland,
  focusedDeadlineIds = null,
  onClearFocusedDeadlines,
  showDemoIntro = false,
  onDismissDemoIntro,
  onPostSampleNote,
  nowMs,
}: BoardViewProps) {
  const folded = foldDuplicates(cards);
  const visibleCards = folded.visible;
  const effectiveReports = reportsByCardId ?? folded.reportsByCardId;

  const counts: Record<BoardFilter, number> = {
    all: visibleCards.length,
    need: visibleCards.filter((c) => c.kind === "need").length,
    offer: visibleCards.filter((c) => c.kind === "offer").length,
    info: visibleCards.filter((c) => c.kind === "info").length,
    critical: visibleCards.filter((c) => c.urgency === "critical").length,
  };

  const islandCardIdSet = focusedIsland ? new Set(focusedIsland.cardIds) : null;
  const filteredCards = visibleCards.filter((card) => {
    if (islandCardIdSet && !islandCardIdSet.has(card.id)) return false;
    if (focusedDeadlineIds && !focusedDeadlineIds.has(card.id)) return false;
    if (filter === "all") return true;
    if (filter === "critical") return card.urgency === "critical";
    return card.kind === filter;
  });

  const visiblePending =
    filter === "all" && !focusedIsland && !focusedDeadlineIds
      ? [...pendingPosts].sort((a, b) => b.clientCreatedAt - a.clientCreatedAt)
      : [];
  const groups = groupByStreet(filteredCards, []);
  const hasAnyItems =
    optimisticItems.length > 0 || visiblePending.length > 0 || groups.length > 0;
  const activeFilterMeta = FILTER_TABS.find((t) => t.id === filter);
  const islandStreetLabel = focusedIsland?.streetNames[0] ?? "this";

  const isInitialLoading = loading && cards.length === 0 && pendingPosts.length === 0;
  const activeTabRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    activeTabRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [filter]);

  return (
    <section className="board-section" aria-label="Neighborhood notices">
      <div className="filter-tabs" role="group" aria-label="Filter notices">
        {FILTER_TABS.map((item) => {
          const isSelected = filter === item.id;
          return (
            <button
              key={item.id}
              ref={isSelected ? activeTabRef : undefined}
              type="button"
              className="filter-tab"
              aria-pressed={isSelected}
              onClick={() => onFilterChange(item.id)}
            >
              <span>{item.label}</span>
              {!isInitialLoading && (
                <span className="filter-tab__count">{counts[item.id]}</span>
              )}
            </button>
          );
        })}
      </div>

      {showDemoIntro && !isInitialLoading && (
        <section className="demo-intro-card" aria-label="Demo board introduction">
          <div className="demo-intro-card__lines">
            <p>This is Swannanoa, NC, the night after a flood. Cell service is down.</p>
            <p>Neighbors post what they need or can share. Each phone sorts the note itself.</p>
            <p>Try it: post a note, then turn off signal from the Menu.</p>
          </div>
          <div className="demo-intro-card__actions">
            {onPostSampleNote && (
              <button
                type="button"
                className="btn-secondary demo-intro-card__btn"
                onClick={onPostSampleNote}
              >
                Post a sample note
              </button>
            )}
            {onDismissDemoIntro && (
              <button
                type="button"
                className="btn-text demo-intro-card__dismiss"
                onClick={onDismissDemoIntro}
              >
                Dismiss
              </button>
            )}
          </div>
        </section>
      )}

      {filteredCards.length > 0 && (
        <p className="board-legend">
          Amber edge: sorted on a phone offline · Slate edge: sorted in the cloud
        </p>
      )}

      {focusedIsland && (
        <div className="island-filter-bar" role="region" aria-label="Focused cut-off street">
          <span>Showing {islandStreetLabel} cut-off area</span>
          {onClearFocusedIsland && (
            <button type="button" className="btn-text" onClick={onClearFocusedIsland}>
              Show all
            </button>
          )}
        </div>
      )}

      {focusedDeadlineIds && (
        <div className="island-filter-bar" role="region" aria-label="Filtered deadline notices">
          <span>Showing {focusedDeadlineIds.size} urgent deadlines</span>
          {onClearFocusedDeadlines && (
            <button type="button" className="btn-text" onClick={onClearFocusedDeadlines}>
              Show all
            </button>
          )}
        </div>
      )}

      {loading && cards.length === 0 && pendingPosts.length === 0 && (
        <p className="board-status-line" aria-busy="true">
          Loading {boardName}…
        </p>
      )}

      {!loading && errorMessage && !hasAnyItems && (
        <div className="board-empty" role="alert">
          <p className="board-empty__body">
            Couldn't load this board. Check your connection, then try again.
          </p>
          <button type="button" className="btn-text" onClick={onRetry}>
            Try again
          </button>
        </div>
      )}

      {!loading && !errorMessage && !hasAnyItems && (
        <div className="board-empty">
          {filter === "all" ? (
            <>
              <h2 className="board-empty__title">No notices posted yet</h2>
              <p className="board-empty__body">
                Post what you need or what you can share. It works without signal.
              </p>
              <button type="button" className="btn-secondary" onClick={onStartCompose}>
                Post a note
              </button>
            </>
          ) : (
            <>
              <p className="board-empty__body">
                No {activeFilterMeta?.emptyLabel || filter} notices match this filter right now.
              </p>
              <button
                type="button"
                className="btn-text"
                onClick={() => onFilterChange("all")}
              >
                Show all
              </button>
            </>
          )}
        </div>
      )}

      {optimisticItems.length > 0 && (
        <ul className="notice-list" role="list" aria-live="polite">
          {optimisticItems.map((item) => (
            <li key={item.tempId} className="notice-row notice-row--sorting">
              <div className="notice-row__grid">
                <span className="notice-row__margin margin--calm">Sorting</span>
                <div className="notice-row__body">
                  <p className="notice-row__summary">
                    {item.routeTarget === "on_device"
                      ? "Sorting your note on this phone…"
                      : "Sorting your note in the cloud…"}
                  </p>
                  <p className="notice-row__sorting-note">{item.rawText}</p>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      {(visiblePending.length > 0 || groups.length > 0) && (
        <div className="street-groups">
          {visiblePending.length > 0 && (
            <section className="street-group" aria-label="Notes saved on this phone">
              <div className="street-group__header">
                <h2 className="street-group__title">Notes waiting to sort</h2>
                <span className="street-group__counts">
                  {visiblePending.length} saved offline
                </span>
              </div>
              <ul className="notice-list" role="list">
                {visiblePending.map((post) => (
                  <PendingPostItem
                    key={post.id}
                    post={post}
                    selected={selected?.type === "pending" && selected.post.id === post.id}
                    onSelect={onSelectPending}
                  />
                ))}
              </ul>
            </section>
          )}
          {groups.map((group) => {
            const countText = formatGroupCounts(group.cards, group.pendingPosts.length);
            const isNoStreetGroup = group.key === NO_STREET_LABEL.toLowerCase();
            return (
              <section
                key={group.key}
                id={isNoStreetGroup ? "street-group-no-street" : undefined}
                className="street-group"
              >
                <div className="street-group__header">
                  <h2 className="street-group__title">{group.street}</h2>
                  {countText && <span className="street-group__counts">{countText}</span>}
                </div>

                <ul className="notice-list" role="list">
                  {group.pendingPosts.map((post) => (
                    <PendingPostItem
                      key={post.id}
                      post={post}
                      selected={selected?.type === "pending" && selected.post.id === post.id}
                      onSelect={onSelectPending}
                    />
                  ))}

                  {group.cards.map((card) => (
                    <CardItem
                      key={card.id}
                      card={card}
                      post={postsById?.get(card.postId)}
                      extraReports={effectiveReports.get(card.id)}
                      review={reviewsByCardId?.get(card.id)}
                      selected={selected?.type === "card" && selected.card.id === card.id}
                      hovered={hoveredCardId === card.id}
                      onHover={onHoverCard}
                      onSelect={onSelectCard}
                      currentUid={currentUid}
                      nowMs={nowMs}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {reviewTally && <p className="board-review-tally">{reviewTally}</p>}
    </section>
  );
}
