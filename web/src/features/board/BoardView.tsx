import { formatGroupCounts, groupByStreet } from "../../lib/display";
import type {
  BoardFilter,
  CardDoc,
  OptimisticStructuringItem,
  PostDoc,
} from "../../lib/types";
import { CardItem, PendingPostItem } from "./CardItem";

export type SelectedItem =
  | { type: "card"; card: CardDoc }
  | { type: "pending"; post: PostDoc };

export interface BoardViewProps {
  boardName: string;
  cards: readonly CardDoc[];
  pendingPosts: readonly PostDoc[];
  optimisticItems: readonly OptimisticStructuringItem[];
  filter: BoardFilter;
  onFilterChange: (next: BoardFilter) => void;
  selected: SelectedItem | null;
  onSelectCard: (card: CardDoc) => void;
  onSelectPending: (post: PostDoc) => void;
  onStartCompose: () => void;
  loading: boolean;
  errorMessage: string | null;
  onRetry: () => void;
  currentUid: string | null;
}

const FILTER_TABS: Array<{ id: BoardFilter; label: string; emptyLabel: string }> = [
  { id: "all", label: "All", emptyLabel: "" },
  { id: "need", label: "Needs", emptyLabel: "need" },
  { id: "offer", label: "Offers", emptyLabel: "offer" },
  { id: "info", label: "Info", emptyLabel: "info" },
  { id: "critical", label: "Critical", emptyLabel: "critical" },
];

export function BoardView({
  boardName,
  cards,
  pendingPosts,
  optimisticItems,
  filter,
  onFilterChange,
  selected,
  onSelectCard,
  onSelectPending,
  onStartCompose,
  loading,
  errorMessage,
  onRetry,
  currentUid,
}: BoardViewProps) {
  const counts: Record<BoardFilter, number> = {
    all: cards.length,
    need: cards.filter((c) => c.kind === "need").length,
    offer: cards.filter((c) => c.kind === "offer").length,
    info: cards.filter((c) => c.kind === "info").length,
    critical: cards.filter((c) => c.urgency === "critical").length,
  };

  const filteredCards = cards.filter((card) => {
    if (filter === "all") return true;
    if (filter === "critical") return card.urgency === "critical";
    return card.kind === filter;
  });

  const visiblePending = filter === "all" ? pendingPosts : [];
  const groups = groupByStreet(filteredCards, visiblePending);
  const hasAnyItems = optimisticItems.length > 0 || groups.length > 0;
  const activeFilterMeta = FILTER_TABS.find((t) => t.id === filter);

  return (
    <section className="board-section" aria-label="Neighborhood notices">
      <div className="filter-tabs" role="group" aria-label="Filter notices">
        {FILTER_TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            className="filter-tab"
            aria-pressed={filter === item.id}
            onClick={() => onFilterChange(item.id)}
          >
            <span>{item.label}</span>
            <span className="filter-tab__count">{counts[item.id]}</span>
          </button>
        ))}
      </div>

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
              <h2 className="board-empty__title">Nothing posted on {boardName} yet</h2>
              <p className="board-empty__body">
                Post what you need or what you can share. It works without signal.
              </p>
              <button type="button" className="btn-primary" onClick={onStartCompose}>
                Post a need or offer
              </button>
            </>
          ) : (
            <>
              <p className="board-empty__body">
                No {activeFilterMeta?.emptyLabel || filter} posts right now.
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
        <ul className="notice-list" aria-live="polite">
          {optimisticItems.map((item) => (
            <li key={item.tempId} className="notice-row notice-row--sorting">
              <div className="notice-row__grid">
                <span className="notice-row__margin margin--calm">SORTING</span>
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

      {groups.length > 0 && (
        <div className="street-groups">
          {groups.map((group) => {
            const countText = formatGroupCounts(group.cards, group.pendingPosts.length);
            return (
              <section key={group.key} className="street-group">
                <div className="street-group__header">
                  <h2 className="street-group__title">{group.street}</h2>
                  {countText && <span className="street-group__counts">{countText}</span>}
                </div>

                <ul className="notice-list">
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
                      allCards={cards}
                      selected={selected?.type === "card" && selected.card.id === card.id}
                      onSelect={onSelectCard}
                      currentUid={currentUid}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </section>
  );
}
