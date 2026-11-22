import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { AppHeader } from "./components/AppHeader";
import { FirstRunDialog } from "./components/FirstRunDialog";
import { OfflineAiStatus } from "./components/OfflineAiStatus";
import { StatusBanners } from "./components/StatusBanners";
import { BoardView, type SelectedItem } from "./features/board/BoardView";
import { BriefBar } from "./features/board/BriefBar";
import { CardDetail } from "./features/board/CardDetail";
import {
  ComposeFlow,
  type ComposeConfirmPayload,
  type ComposeQueuePayload,
} from "./features/compose/ComposeFlow";
import {
  createFirestorePendingQueueStore,
  createPendingPost,
  createPostWithCards,
  ensureBoardDoc,
  setFirestoreNetworkEnabled,
  subscribeBoardMeta,
  subscribeCards,
  subscribePosts,
  updateCardStatus,
} from "./lib/boardRepo";
import { computeBrief } from "./lib/display";
import { formatBoardName, sanitizeBoardId } from "./lib/format";
import {
  ensureSignedIn,
  getStoredDisplayName,
  getTabClientId,
  isStoredOnboarded,
  saveUserDisplayName,
} from "./lib/identity";
import { processPendingPosts } from "./lib/pendingQueue";
import { structureNoteInCloud } from "./lib/structurer";
import type {
  BoardFilter,
  CardDoc,
  CardStatus,
  OptimisticStructuringItem,
  PostDoc,
} from "./lib/types";
import { useModalDialog } from "./lib/useModalDialog";
import { useOnDeviceAi } from "./lib/useOnDeviceAi";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== "undefined" ? window.matchMedia(query).matches : false,
  );

  useEffect(() => {
    const media = window.matchMedia(query);
    const onChange = (event: MediaQueryListEvent) => setMatches(event.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [query]);

  return matches;
}

type SelectedRef =
  | { type: "card"; id: string }
  | { type: "pending"; id: string }
  | null;

export default function App() {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const boardId = useMemo(() => sanitizeBoardId(searchParams.get("board")), [searchParams]);
  const demoMode = useMemo(() => searchParams.get("demo") === "1", [searchParams]);
  const themeOverride = useMemo(() => {
    const t = searchParams.get("theme");
    return t === "light" || t === "dark" ? t : null;
  }, [searchParams]);
  const tabClientId = useMemo(() => getTabClientId(), []);
  const pendingStore = useMemo(() => createFirestorePendingQueueStore(), []);
  const inFlightPostIdsRef = useRef<Set<string>>(new Set());

  const isDesktop = useMediaQuery("(min-width: 900px)");
  const ai = useOnDeviceAi();

  const [user, setUser] = useState<User | null>(null);
  const [displayName, setDisplayName] = useState(() => getStoredDisplayName());
  const [isOnboarded, setIsOnboarded] = useState(() => isStoredOnboarded());
  const [nameDialogOpen, setNameDialogOpen] = useState(() => !isStoredOnboarded());
  const [nameDialogSession, setNameDialogSession] = useState(0);

  const [boardName, setBoardName] = useState(() => formatBoardName(boardId));
  const [cards, setCards] = useState<CardDoc[]>([]);
  const [posts, setPosts] = useState<PostDoc[]>([]);
  const [boardLoading, setBoardLoading] = useState(true);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const [navigatorOnline, setNavigatorOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [cardsFromCache, setCardsFromCache] = useState(true);
  const [hasConnectedOnce, setHasConnectedOnce] = useState(false);
  const [initialCacheTimedOut, setInitialCacheTimedOut] = useState(false);

  const [filter, setFilter] = useState<BoardFilter>("all");
  const [selectedRef, setSelectedRef] = useState<SelectedRef>(null);
  const [mobileComposeOpen, setMobileComposeOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [optimisticItems, setOptimisticItems] = useState<OptimisticStructuringItem[]>([]);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mobileComposeTitleId = useId();
  const mobileDetailTitleId = useId();

  useEffect(() => {
    document.title = `${boardName} | Porchlight`;
  }, [boardName]);

  useEffect(() => {
    if (themeOverride) {
      document.documentElement.dataset.theme = themeOverride;
    } else {
      delete document.documentElement.dataset.theme;
    }
  }, [themeOverride]);

  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3000);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  useEffect(() => {
    const onOnline = () => setNavigatorOnline(true);
    const onOffline = () => setNavigatorOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  useEffect(() => {
    if (hasConnectedOnce || !cardsFromCache) {
      return;
    }
    const timer = window.setTimeout(() => setInitialCacheTimedOut(true), 2500);
    return () => window.clearTimeout(timer);
  }, [hasConnectedOnce, cardsFromCache]);

  const isOffline =
    simulatedOffline ||
    !navigatorOnline ||
    (cardsFromCache && (hasConnectedOnce || initialCacheTimedOut));

  useEffect(() => {
    return ensureSignedIn(
      (signedInUser) => setUser(signedInUser),
      () => setErrorMessage("Couldn't sign in right now. Check your connection, then try again."),
    );
  }, []);

  useEffect(() => {
    if (!user) return;
    void ensureBoardDoc(boardId, isOffline);
  }, [user, boardId, isOffline]);

  useEffect(() => {
    if (!user) return;

    const unsubMeta = subscribeBoardMeta(boardId, (meta) => {
      setBoardName(meta.name);
    });

    const unsubCards = subscribeCards(
      boardId,
      ({ cards: nextCards, fromCache }) => {
        setCards(nextCards);
        setCardsFromCache(fromCache);
        if (!fromCache) {
          setHasConnectedOnce(true);
        }
        setBoardLoading(false);
        setBoardError(null);
      },
      () => {
        setBoardLoading(false);
        setBoardError("Couldn't load this board. Check your connection, then try again.");
      },
    );

    const unsubPosts = subscribePosts(
      boardId,
      ({ posts: nextPosts }) => {
        setPosts(nextPosts);
      },
      () => {
        // Cards listener surfaces primary board errors; avoid duplicate alerts.
      },
    );

    return () => {
      unsubMeta();
      unsubCards();
      unsubPosts();
    };
  }, [user, boardId, subscriptionEpoch]);

  const pendingPosts = useMemo(
    () => posts.filter((post) => post.aiSource === "pending"),
    [posts],
  );

  useEffect(() => {
    if (!user || isOffline) return;

    const readyToProcess = pendingPosts.some(
      (post) =>
        post.authorUid === user.uid &&
        !post.hasPendingWrites &&
        !inFlightPostIdsRef.current.has(post.id),
    );
    if (!readyToProcess) return;

    let cancelled = false;

    void processPendingPosts({
      boardId,
      posts: pendingPosts,
      currentUid: user.uid,
      clientId: tabClientId,
      store: pendingStore,
      structureInCloud: structureNoteInCloud,
      inFlightPostIds: inFlightPostIdsRef.current,
    }).then((summary) => {
      if (cancelled) return;
      if (summary.completed > 0) {
        setToastMessage(
          summary.completed === 1
            ? `Saved note posted to ${boardName}.`
            : `${summary.completed} saved notes posted to ${boardName}.`,
        );
      } else if (summary.failed > 0) {
        setErrorMessage("A saved note couldn't be sorted yet. It's still on this phone.");
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user, isOffline, boardId, boardName, pendingPosts, pendingStore, tabClientId]);

  const selectedItem = useMemo<SelectedItem | null>(() => {
    if (!selectedRef) return null;
    if (selectedRef.type === "card") {
      const found = cards.find((c) => c.id === selectedRef.id);
      return found ? { type: "card", card: found } : null;
    }
    const foundPost = pendingPosts.find((p) => p.id === selectedRef.id);
    if (foundPost) {
      return { type: "pending", post: foundPost };
    }
    const convertedCard = cards.find((c) => c.postId === selectedRef.id);
    return convertedCard ? { type: "card", card: convertedCard } : null;
  }, [selectedRef, cards, pendingPosts]);

  const mobileComposeDialogRef = useModalDialog({
    isOpen: !isDesktop && mobileComposeOpen,
    onClose: () => setMobileComposeOpen(false),
    lightDismiss: true,
  });

  const mobileDetailDialogRef = useModalDialog({
    isOpen: !isDesktop && selectedItem !== null,
    onClose: () => setSelectedRef(null),
    lightDismiss: true,
  });

  async function handleSaveName(nextName: string) {
    setDisplayName(nextName);
    setIsOnboarded(true);
    setNameDialogOpen(false);
    if (user) {
      await saveUserDisplayName(user.uid, nextName, isOffline);
    }
  }

  async function handleToggleSimulatedOffline() {
    const nextSimulated = !simulatedOffline;
    setSimulatedOffline(nextSimulated);
    setErrorMessage(null);
    try {
      if (nextSimulated) {
        await setFirestoreNetworkEnabled(false);
      } else {
        setHasConnectedOnce(false);
        await setFirestoreNetworkEnabled(true);
      }
    } catch {
      setSimulatedOffline(!nextSimulated);
      setErrorMessage("Couldn't switch signal simulation. Try again.");
    }
  }

  const handleStartOptimistic = useCallback((item: OptimisticStructuringItem) => {
    setOptimisticItems((prev) => [item, ...prev]);
  }, []);

  const handleUpdateOptimistic = useCallback(
    (tempId: string, patch: Partial<OptimisticStructuringItem>) => {
      setOptimisticItems((prev) =>
        prev.map((item) => (item.tempId === tempId ? { ...item, ...patch } : item)),
      );
    },
    [],
  );

  const handleClearOptimistic = useCallback((tempId: string) => {
    setOptimisticItems((prev) => prev.filter((item) => item.tempId !== tempId));
  }, []);

  const handleConfirmCards = useCallback(
    async (payload: ComposeConfirmPayload) => {
      if (!user) throw new Error("not-ready");
      const authorName = displayName || "Neighbor";
      await createPostWithCards({
        boardId,
        rawText: payload.rawText,
        items: payload.items,
        authorUid: user.uid,
        authorName,
        aiSource: payload.aiSource,
        routeCode: payload.routeCode,
        routeReason: payload.routeReason,
        fallbackReason: payload.fallbackReason,
        latencyMs: payload.latencyMs,
        modelVersion: payload.modelVersion,
        isOffline,
        onDeferredError: () => {
          setErrorMessage("Couldn't send your note when signal came back. Try again.");
        },
      });
      setToastMessage(
        isOffline
          ? "Posted. It'll reach neighbors when you have signal."
          : `Posted to ${boardName}.`,
      );
    },
    [user, displayName, boardId, boardName, isOffline],
  );

  const handleQueueOfflinePost = useCallback(
    async (payload: ComposeQueuePayload) => {
      if (!user) throw new Error("not-ready");
      const authorName = displayName || "Neighbor";
      await createPendingPost({
        boardId,
        rawText: payload.rawText,
        authorUid: user.uid,
        authorName,
        routeCode: payload.routeCode,
        routeReason: payload.routeReason,
        fallbackReason: payload.fallbackReason,
        isOffline,
        onDeferredError: () => {
          setErrorMessage("Couldn't send a saved note when signal came back.");
        },
      });
      setToastMessage("Posted. It'll reach neighbors when you have signal.");
    },
    [user, displayName, boardId, isOffline],
  );

  const handleUpdateStatus = useCallback(
    async (card: CardDoc, nextStatus: CardStatus) => {
      if (card.status === nextStatus) return;
      try {
        await updateCardStatus(boardId, card.id, nextStatus, isOffline, () => {
          setErrorMessage("Couldn't send that status change yet.");
        });
      } catch {
        setErrorMessage("Couldn't update that notice right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const openNameDialog = useCallback(() => {
    setNameDialogSession((n) => n + 1);
    setNameDialogOpen(true);
  }, []);

  const brief = useMemo(() => computeBrief(cards), [cards]);

  const composeProps = {
    boardName,
    displayName,
    onEditName: openNameDialog,
    draftText,
    onDraftTextChange: setDraftText,
    onDeviceStatus: ai.status,
    isOnline: navigatorOnline,
    simulatedOffline,
    authorReady: Boolean(user),
    onStartOptimistic: handleStartOptimistic,
    onUpdateOptimistic: handleUpdateOptimistic,
    onClearOptimistic: handleClearOptimistic,
    onConfirmCards: handleConfirmCards,
    onQueueOfflinePost: handleQueueOfflinePost,
  };

  const handleStartCompose = useCallback(() => {
    if (!isDesktop) {
      setMobileComposeOpen(true);
      return;
    }
    setSelectedRef(null);
    const textarea = document.querySelector<HTMLTextAreaElement>(".desktop-side-panel textarea");
    textarea?.focus();
  }, [isDesktop]);

  return (
    <div className="app-shell">
      <a href="#main-board" className="skip-link visually-hidden">
        Skip to board
      </a>

      <AppHeader
        boardName={boardName}
        postCount={cards.length}
        isOffline={isOffline}
        simulatedOffline={simulatedOffline}
      />

      <StatusBanners
        isOffline={isOffline}
        simulatedOffline={simulatedOffline}
        errorMessage={errorMessage}
        onDismissError={() => setErrorMessage(null)}
      />

      <main id="main-board" tabIndex={-1} className="app-main">
        {brief && <BriefBar lead={brief.lead} text={brief.text} />}

        <div className="workspace-grid">
          <BoardView
            boardName={boardName}
            cards={cards}
            pendingPosts={pendingPosts}
            optimisticItems={optimisticItems}
            filter={filter}
            onFilterChange={setFilter}
            selected={selectedItem}
            onSelectCard={(card) => setSelectedRef({ type: "card", id: card.id })}
            onSelectPending={(post) => setSelectedRef({ type: "pending", id: post.id })}
            currentUid={user?.uid ?? null}
            onStartCompose={handleStartCompose}
            loading={boardLoading}
            errorMessage={boardError}
            onRetry={() => {
              setBoardLoading(true);
              setBoardError(null);
              setSubscriptionEpoch((n) => n + 1);
            }}
          />

          {isDesktop && (
            <aside className="desktop-side-panel" aria-label="Post or notice details">
              {selectedItem ? (
                <CardDetail
                  selected={selectedItem}
                  currentUid={user?.uid ?? null}
                  onUpdateStatus={handleUpdateStatus}
                  onClose={() => setSelectedRef(null)}
                />
              ) : (
                <ComposeFlow {...composeProps} />
              )}
            </aside>
          )}
        </div>
      </main>

      <footer className="app-footer">
        <OfflineAiStatus ai={ai} size="footer" />
        {demoMode && (
          <button
            type="button"
            className="demo-footer-btn"
            aria-pressed={simulatedOffline}
            onClick={() => void handleToggleSimulatedOffline()}
          >
            Demo: simulate no signal ({simulatedOffline ? "on" : "off"})
          </button>
        )}
      </footer>

      {!isDesktop && (
        <>
          <div className="mobile-compose-dock">
            <button
              type="button"
              className="btn-primary mobile-compose-dock__btn"
              onClick={() => setMobileComposeOpen(true)}
            >
              Post a need or offer
            </button>
          </div>

          <dialog
            ref={mobileComposeDialogRef}
            className="sheet-dialog sheet-dialog--mobile-full"
            aria-labelledby={mobileComposeTitleId}
          >
            <div className="dialog-header">
              <span id={mobileComposeTitleId} className="field-label">
                New post
              </span>
              <button
                type="button"
                className="btn-text"
                onClick={() => setMobileComposeOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="dialog-body">
              <ComposeFlow
                {...composeProps}
                onCancelMobile={() => setMobileComposeOpen(false)}
              />
            </div>
          </dialog>

          <dialog
            ref={mobileDetailDialogRef}
            className="sheet-dialog sheet-dialog--mobile-full"
            aria-labelledby={mobileDetailTitleId}
          >
            <div className="dialog-body">
              {selectedItem && (
                <CardDetail
                  selected={selectedItem}
                  currentUid={user?.uid ?? null}
                  onUpdateStatus={handleUpdateStatus}
                  onClose={() => setSelectedRef(null)}
                  headingId={mobileDetailTitleId}
                />
              )}
            </div>
          </dialog>
        </>
      )}

      {toastMessage && (
        <div className="toast-bar" role="status" aria-live="polite">
          {toastMessage}
        </div>
      )}

      <FirstRunDialog
        key={nameDialogSession}
        isOpen={nameDialogOpen}
        isFirstRun={!isOnboarded}
        initialName={displayName}
        ai={ai}
        onSave={(nextName) => void handleSaveName(nextName)}
        onClose={() => {
          if (isOnboarded) setNameDialogOpen(false);
        }}
      />
    </div>
  );
}
