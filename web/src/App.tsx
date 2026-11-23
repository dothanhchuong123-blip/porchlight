import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { AppHeader } from "./components/AppHeader";
import { BoardSwitcherDialog } from "./components/BoardSwitcherDialog";
import { FirstRunDialog } from "./components/FirstRunDialog";
import { OfflineAiStatus } from "./components/OfflineAiStatus";
import { StatusBanners } from "./components/StatusBanners";
import { BoardView, type SelectedItem } from "./features/board/BoardView";
import { BriefBar } from "./features/board/BriefBar";
import { CardDetail } from "./features/board/CardDetail";
import { CreateBoard } from "./features/create/CreateBoard";
import { NightMap, type PlacedCardItem } from "./features/map/NightMap";
import { NoticeSheet } from "./features/map/NoticeSheet";
import { buildStreetGraph, computeMatchRoute, type MatchRoute } from "./features/map/routing";
import {
  ComposeFlow,
  type ComposeConfirmPayload,
  type ComposeQueuePayload,
  type ComposeStep,
} from "./features/compose/ComposeFlow";
import {
  acceptReviewSuggestion,
  createFirestorePendingQueueStore,
  createFirestoreReviewStore,
  createPendingPost,
  createPostWithCards,
  dismissReviewSuggestion,
  ensureBoardDoc,
  loadBoardMap,
  setFirestoreNetworkEnabled,
  subscribeBoardMeta,
  subscribeCards,
  subscribePosts,
  subscribeReviews,
  updateCardStatus,
} from "./lib/boardRepo";
import { recordRecentBoard } from "./lib/boards";
import {
  computeBrief,
  computeMapHeaderStatus,
  computeReviewTally,
  findPossibleMatch,
  foldDuplicates,
} from "./lib/display";
import { DEFAULT_BOARD_ID, formatBoardName, formatRelativeTime, sanitizeBoardId } from "./lib/format";
import { useThemePreference } from "./lib/theme";
import {
  ensureSignedIn,
  getStoredDisplayName,
  getTabClientId,
  isStoredOnboarded,
  saveUserDisplayName,
} from "./lib/identity";
import type { DecodedMap } from "./lib/mapdata";
import { processPendingPosts } from "./lib/pendingQueue";
import { placeCard, type MapWithOptionalCenter, type Placement } from "./lib/placement";
import { canClaimReview, processSecondOpinions } from "./lib/review";
import { structureNoteInCloud } from "./lib/structurer";
import type {
  BoardFilter,
  BoardMeta,
  CardDoc,
  CardStatus,
  OptimisticStructuringItem,
  PostDoc,
  ReviewDoc,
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
  const isCreateMode = useMemo(() => searchParams.get("create") === "1", [searchParams]);
  const boardId = useMemo(() => sanitizeBoardId(searchParams.get("board")), [searchParams]);
  const returnBoardId = useMemo(() => {
    const from = searchParams.get("from");
    return from ? sanitizeBoardId(from) : DEFAULT_BOARD_ID;
  }, [searchParams]);
  const demoMode = useMemo(() => searchParams.get("demo") === "1", [searchParams]);
  const themeOverride = useMemo(() => {
    const t = searchParams.get("theme");
    return t === "light" || t === "dark" ? t : null;
  }, [searchParams]);
  const { resolvedScheme, lockedByUrl, toggleTheme } = useThemePreference(themeOverride);
  const tabClientId = useMemo(() => getTabClientId(), []);
  const pendingStore = useMemo(() => createFirestorePendingQueueStore(), []);
  const reviewStore = useMemo(() => createFirestoreReviewStore(), []);
  const inFlightPostIdsRef = useRef<Set<string>>(new Set());
  const inFlightReviewCardIdsRef = useRef<Set<string>>(new Set());
  const failedInSessionReviewCardIdsRef = useRef<Set<string>>(new Set());

  const isDesktop = useMediaQuery("(min-width: 900px)");
  const ai = useOnDeviceAi();

  const [user, setUser] = useState<User | null>(null);
  const [displayName, setDisplayName] = useState(() => getStoredDisplayName());
  const [isOnboarded, setIsOnboarded] = useState(() => isStoredOnboarded());
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [pendingComposeAfterName, setPendingComposeAfterName] = useState(false);
  const [nameDialogSession, setNameDialogSession] = useState(0);
  const [boardsDialogOpen, setBoardsDialogOpen] = useState(false);

  const [boardMeta, setBoardMeta] = useState<BoardMeta | null>(null);
  const boardName = boardMeta?.name ?? formatBoardName(boardId);
  const [boardMap, setBoardMap] = useState<DecodedMap | null>(null);
  const [viewMode, setViewMode] = useState<"map" | "list">("list");
  const [viewModeTouched, setViewModeTouched] = useState(false);
  const [cards, setCards] = useState<CardDoc[]>([]);
  const [posts, setPosts] = useState<PostDoc[]>([]);
  const [reviewsByCardId, setReviewsByCardId] = useState<Map<string, ReviewDoc>>(
    () => new Map(),
  );
  const [boardLoading, setBoardLoading] = useState(true);
  const [boardError, setBoardError] = useState<string | null>(null);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);

  const [navigatorOnline, setNavigatorOnline] = useState(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [simulatedOffline, setSimulatedOffline] = useState(() => {
    if (!demoMode) return false;
    try {
      return window.sessionStorage.getItem("porchlight.demoOffline") === "1";
    } catch {
      return false;
    }
  });
  const [cardsFromCache, setCardsFromCache] = useState(true);
  const [hasConnectedOnce, setHasConnectedOnce] = useState(false);
  const [initialCacheTimedOut, setInitialCacheTimedOut] = useState(false);

  const [filter, setFilter] = useState<BoardFilter>("all");
  const [selectedRef, setSelectedRef] = useState<SelectedRef>(null);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [desktopComposing, setDesktopComposing] = useState(false);
  const [composeStep, setComposeStep] = useState<ComposeStep>("write");
  const [mobileComposeOpen, setMobileComposeOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [optimisticItems, setOptimisticItems] = useState<OptimisticStructuringItem[]>([]);
  const [offlineSinceMs, setOfflineSinceMs] = useState<number | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);
  const [clockTick, setClockTick] = useState(0);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mobileComposeTitleId = useId();
  const mobileDetailTitleId = useId();

  useEffect(() => {
    document.title = `${boardName} | Porchlight`;
  }, [boardName]);

  useEffect(() => {
    if (isCreateMode) return;
    recordRecentBoard(boardId, boardName);
  }, [boardId, boardName, isCreateMode]);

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
    if (isOffline) {
      setOfflineSinceMs((prev) => prev ?? Date.now());
    } else {
      setOfflineSinceMs(null);
      failedInSessionReviewCardIdsRef.current.clear();
    }
  }, [isOffline]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockTick((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!demoMode) return;
    if (simulatedOffline) {
      void setFirestoreNetworkEnabled(false);
    }
  }, [demoMode, simulatedOffline]);

  useEffect(() => {
    return ensureSignedIn(
      (signedInUser) => setUser(signedInUser),
      () => setErrorMessage("Couldn't sign in right now. Check your connection, then try again."),
    );
  }, []);

  useEffect(() => {
    if (!user || isCreateMode) return;
    void ensureBoardDoc(boardId, isOffline);
  }, [user, boardId, isOffline, isCreateMode]);

  useEffect(() => {
    if (!user || isCreateMode) return;

    const unsubMeta = subscribeBoardMeta(boardId, (meta) => {
      setBoardMeta(meta);
    });

    let mapCancelled = false;
    void loadBoardMap(boardId, isOffline).then((loaded) => {
      if (mapCancelled) return;
      setBoardMap(loaded);
      if (loaded && !viewModeTouched) {
        setViewMode("map");
      }
    });

    const unsubCards = subscribeCards(
      boardId,
      ({ cards: nextCards, fromCache }) => {
        setCards(nextCards);
        setCardsFromCache(fromCache);
        if (!fromCache) {
          setHasConnectedOnce(true);
          setLastSyncedAtMs(Date.now());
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

    const unsubReviews = subscribeReviews(boardId, (nextReviews) => {
      setReviewsByCardId(nextReviews);
    });

    return () => {
      mapCancelled = true;
      unsubMeta();
      unsubCards();
      unsubPosts();
      unsubReviews();
    };
  }, [user, boardId, subscriptionEpoch, isCreateMode]);

  const postsById = useMemo(
    () => new Map(posts.map((post) => [post.id, post])),
    [posts],
  );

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
      structureInCloud: (rawText) => structureNoteInCloud(rawText, boardMeta?.streetNames),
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
  }, [user, isOffline, boardId, boardName, boardMeta?.streetNames, pendingPosts, pendingStore, tabClientId]);

  const { visible: visibleCards, reportsByCardId } = useMemo(
    () => foldDuplicates(cards),
    [cards],
  );

  useEffect(() => {
    if (!user || isOffline || !boardMeta) return;

    const hasOwnPendingToDrain = pendingPosts.some(
      (post) => post.authorUid === user.uid && !post.hasPendingWrites,
    );
    if (hasOwnPendingToDrain) return;

    const nowMs = Date.now();
    const hasEligibleForReview = visibleCards.some(
      (card) =>
        card.aiSource === "on_device" &&
        !card.hasPendingWrites &&
        !inFlightReviewCardIdsRef.current.has(card.id) &&
        !failedInSessionReviewCardIdsRef.current.has(card.id) &&
        canClaimReview(reviewsByCardId.get(card.id), nowMs),
    );
    if (!hasEligibleForReview) return;

    void processSecondOpinions({
      boardId,
      cards: visibleCards,
      reviewsByCardId,
      streetNames: boardMeta.streetNames,
      clientId: tabClientId,
      store: reviewStore,
      inFlightCardIds: inFlightReviewCardIdsRef.current,
      failedInSessionCardIds: failedInSessionReviewCardIdsRef.current,
    }).then((summary) => {
      if (summary.batchLatenciesMs.length > 0) {
        document.documentElement.dataset.reviewBatchLatenciesMs =
          summary.batchLatenciesMs.join(",");
      }
    });
  }, [
    user,
    isOffline,
    boardId,
    boardMeta,
    pendingPosts,
    visibleCards,
    reviewsByCardId,
    tabClientId,
    reviewStore,
  ]);

  const selectedItem = useMemo<SelectedItem | null>(() => {
    if (!selectedRef) return null;
    if (selectedRef.type === "card") {
      const foundVisible = visibleCards.find((c) => c.id === selectedRef.id);
      if (foundVisible) return { type: "card", card: foundVisible };
      const rawCard = cards.find((c) => c.id === selectedRef.id);
      if (rawCard?.duplicateOf) {
        const original = visibleCards.find((c) => c.id === rawCard.duplicateOf);
        if (original) return { type: "card", card: original };
      }
      return rawCard ? { type: "card", card: rawCard } : null;
    }
    const foundPost = pendingPosts.find((p) => p.id === selectedRef.id);
    if (foundPost) {
      return { type: "pending", post: foundPost };
    }
    const convertedCard =
      visibleCards.find((c) => c.postId === selectedRef.id) ??
      cards.find((c) => c.postId === selectedRef.id);
    return convertedCard ? { type: "card", card: convertedCard } : null;
  }, [selectedRef, visibleCards, cards, pendingPosts]);

  const mobileComposeDialogRef = useModalDialog({
    isOpen: !isDesktop && mobileComposeOpen,
    onClose: () => setMobileComposeOpen(false),
    lightDismiss: true,
  });

  const mobileDetailDialogRef = useModalDialog({
    isOpen: !isDesktop && selectedItem !== null && !(boardMap && viewMode === "map"),
    onClose: () => setSelectedRef(null),
    lightDismiss: true,
  });

  const openNameDialog = useCallback(() => {
    setNameDialogSession((n) => n + 1);
    setNameDialogOpen(true);
  }, []);

  async function handleSaveName(nextName: string) {
    const shouldOpenCompose = pendingComposeAfterName;
    setPendingComposeAfterName(false);
    setDisplayName(nextName);
    setIsOnboarded(true);
    setNameDialogOpen(false);
    if (shouldOpenCompose) {
      if (!isDesktop) {
        setMobileComposeOpen(true);
      } else {
        setSelectedRef(null);
        setDesktopComposing(true);
        window.requestAnimationFrame(() => {
          const textarea =
            document.querySelector<HTMLTextAreaElement>(".map-desktop-right textarea") ??
            document.querySelector<HTMLTextAreaElement>(".desktop-side-panel textarea");
          textarea?.focus();
        });
      }
    }
    if (user) {
      await saveUserDisplayName(user.uid, nextName, isOffline);
    }
  }

  async function handleToggleSimulatedOffline() {
    const nextSimulated = !simulatedOffline;
    setSimulatedOffline(nextSimulated);
    try {
      window.sessionStorage.setItem("porchlight.demoOffline", nextSimulated ? "1" : "0");
    } catch {
      // Ignore private-mode storage failures.
    }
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
    async (payloads: readonly ComposeConfirmPayload[]) => {
      if (!user) throw new Error("not-ready");
      if (payloads.length === 0) return;
      const authorName = displayName || "Neighbor";
      for (const payload of payloads) {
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
          inputKind: payload.inputKind,
          readBy: payload.readBy,
          geo: payload.geo,
          isOffline,
          onDeferredError: () => {
            setErrorMessage("Couldn't send your note when signal came back. Try again.");
          },
        });
      }
      setToastMessage(
        isOffline
          ? "Posted. It'll reach neighbors when you have signal."
          : payloads.length === 1
            ? `Posted to ${boardName}.`
            : `Posted ${payloads.length} notes to ${boardName}.`,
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
        inputKind: payload.inputKind,
        readBy: payload.readBy,
        geo: payload.geo,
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

  const handleAcceptReview = useCallback(
    async (card: CardDoc, review: ReviewDoc) => {
      try {
        await acceptReviewSuggestion(boardId, card, review, isOffline, () => {
          setErrorMessage("Couldn't save that update yet.");
        });
      } catch {
        setErrorMessage("Couldn't apply the cloud's answer right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const handleDismissReview = useCallback(
    async (card: CardDoc) => {
      try {
        await dismissReviewSuggestion(boardId, card.id, isOffline, () => {
          setErrorMessage("Couldn't save that choice yet.");
        });
      } catch {
        setErrorMessage("Couldn't update that notice right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const brief = useMemo(() => computeBrief(visibleCards), [visibleCards]);

  const effectiveMap = useMemo<MapWithOptionalCenter | null>(
    () => (boardMap ? { ...boardMap, center: boardMeta?.center ?? null } : null),
    [boardMap, boardMeta?.center],
  );

  const placedCards = useMemo<PlacedCardItem[]>(
    () =>
      effectiveMap
        ? visibleCards.map((card) => ({ card, placement: placeCard(card, effectiveMap) }))
        : [],
    [visibleCards, effectiveMap],
  );

  const placementByCardId = useMemo(
    () => new Map<string, Placement>(placedCards.map((entry) => [entry.card.id, entry.placement])),
    [placedCards],
  );

  const unplacedCount = useMemo(
    () => placedCards.filter((entry) => entry.placement.kind === "unplaced").length,
    [placedCards],
  );

  const streetGraph = useMemo(
    () => (effectiveMap ? buildStreetGraph(effectiveMap) : null),
    [effectiveMap],
  );

  const activeRoute = useMemo<MatchRoute | null>(() => {
    if (!effectiveMap || !streetGraph || selectedItem?.type !== "card") return null;
    const card = selectedItem.card;
    const match = findPossibleMatch(card, visibleCards);
    if (!match) return null;
    const fromPlacement = placementByCardId.get(card.id);
    const toPlacement = placementByCardId.get(match.id);
    if (!fromPlacement || !toPlacement) return null;
    return computeMatchRoute(fromPlacement, toPlacement, effectiveMap, streetGraph);
  }, [effectiveMap, streetGraph, selectedItem, visibleCards, placementByCardId]);

  const lastSyncedLabel = useMemo(() => {
    void clockTick;
    if (lastSyncedAtMs === null) return null;
    return formatRelativeTime(lastSyncedAtMs);
  }, [lastSyncedAtMs, clockTick]);

  const reviewTally = useMemo(() => {
    const visibleReviews: ReviewDoc[] = [];
    for (const card of visibleCards) {
      const r = reviewsByCardId.get(card.id);
      if (r) visibleReviews.push(r);
    }
    return computeReviewTally(visibleReviews);
  }, [visibleCards, reviewsByCardId]);

  const mapHeaderStatus = useMemo(
    () =>
      computeMapHeaderStatus({
        cards: visibleCards,
        unplacedCount: 0,
        lastSyncedLabel: null,
        reviewTally: null,
      }),
    [visibleCards],
  );

  const dimmedCardIds = useMemo(() => {
    const dimmed = new Set<string>();
    if (filter === "all") return dimmed;
    for (const card of visibleCards) {
      const matches =
        filter === "critical" ? card.urgency === "critical" : card.kind === filter;
      if (!matches) dimmed.add(card.id);
    }
    return dimmed;
  }, [visibleCards, filter]);

  const hasEstimatedPlacement = useMemo(
    () =>
      placedCards.some(
        (p) => p.placement.kind === "house" && p.placement.precision === "estimated",
      ),
    [placedCards],
  );

  const eyebrowText = useMemo(() => {
    if (isOffline && offlineSinceMs !== null) {
      const timeStr = new Intl.DateTimeFormat(undefined, {
        hour: "numeric",
        minute: "2-digit",
      })
        .format(new Date(offlineSinceMs))
        .toLowerCase();
      return `No signal${simulatedOffline ? " (simulated)" : ""} since ${timeStr}`;
    }
    return lastSyncedLabel ? `Connected · synced ${lastSyncedLabel}` : "Connected";
  }, [isOffline, simulatedOffline, offlineSinceMs, lastSyncedLabel]);

  const selectedSheetContext = useMemo(() => {
    if (!effectiveMap || selectedItem?.type !== "card") return null;
    const card = selectedItem.card;
    const placement = placementByCardId.get(card.id) ?? { kind: "unplaced" as const };
    let stackedCards: CardDoc[] = [card];
    let streetName: string | null = null;

    if (placement.kind === "house") {
      stackedCards = placedCards
        .filter((p) => p.placement.kind === "house" && p.placement.buildingId === placement.buildingId)
        .map((p) => p.card);
      const b = effectiveMap.buildingById.get(placement.buildingId);
      if (b?.streetId) {
        streetName = effectiveMap.streetById.get(b.streetId)?.name ?? null;
      }
    } else if (placement.kind === "street") {
      streetName = effectiveMap.streetById.get(placement.streetId)?.name ?? null;
    }

    return {
      card,
      placement,
      stackedCards: stackedCards.length > 0 ? stackedCards : [card],
      streetName,
    };
  }, [effectiveMap, selectedItem, placementByCardId, placedCards]);

  const composeProps = {
    boardName,
    knownStreets: boardMeta?.streetNames,
    cards: visibleCards,
    map: effectiveMap,
    displayName,
    onEditName: openNameDialog,
    draftText,
    onDraftTextChange: setDraftText,
    onDeviceStatus: ai.status,
    photoOnDeviceStatus: ai.photoStatus,
    isOnline: navigatorOnline,
    simulatedOffline,
    authorReady: Boolean(user),
    onStartOptimistic: handleStartOptimistic,
    onUpdateOptimistic: handleUpdateOptimistic,
    onClearOptimistic: handleClearOptimistic,
    onConfirmCards: async (payloads: readonly ComposeConfirmPayload[]) => {
      await handleConfirmCards(payloads);
      setDesktopComposing(false);
    },
    onQueueOfflinePost: async (payload: ComposeQueuePayload) => {
      await handleQueueOfflinePost(payload);
      setDesktopComposing(false);
    },
  };

  const handleStartCompose = useCallback(() => {
    if (!isOnboarded) {
      setPendingComposeAfterName(true);
      openNameDialog();
      return;
    }
    if (!isDesktop) {
      setMobileComposeOpen(true);
      return;
    }
    setSelectedRef(null);
    setDesktopComposing(true);
    window.requestAnimationFrame(() => {
      const textarea =
        document.querySelector<HTMLTextAreaElement>(".map-desktop-right textarea") ??
        document.querySelector<HTMLTextAreaElement>(".desktop-side-panel textarea");
      textarea?.focus();
    });
  }, [isOnboarded, isDesktop, openNameDialog]);

  const selectCard = useCallback((card: CardDoc) => {
    setDesktopComposing(false);
    setSelectedRef({ type: "card", id: card.id });
  }, []);

  const selectPending = useCallback((post: PostDoc) => {
    setDesktopComposing(false);
    setSelectedRef({ type: "pending", id: post.id });
  }, []);

  const isMapMobileShell = Boolean(effectiveMap) && !isDesktop;
  const isMapDesktopShell = Boolean(effectiveMap) && isDesktop;
  const showingList = isMapMobileShell && viewMode === "list";
  const keepDesktopComposeMounted =
    desktopComposing || composeStep !== "write" || draftText.trim().length > 0;

  const switchView = useCallback((next: "map" | "list") => {
    if (next === "list") setSelectedRef(null);
    setViewMode(next);
    setViewModeTouched(true);
  }, []);

  const handleJumpToUnplaced = useCallback(() => {
    if (isMapMobileShell) {
      switchView("list");
      return;
    }
    setDesktopComposing(false);
    setSelectedRef(null);
    window.requestAnimationFrame(() => {
      const target = document.getElementById("street-group-no-street");
      if (!target) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      target.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    });
  }, [isMapMobileShell, switchView]);

  // From the list, a notice with a place opens on the map, so the two views read as one board.
  const selectFromList = useCallback(
    (card: CardDoc) => {
      const placement = placementByCardId.get(card.id);
      if (placement && placement.kind !== "unplaced") {
        setViewMode("map");
        setViewModeTouched(true);
      }
      selectCard(card);
    },
    [placementByCardId, selectCard],
  );

  const nightHeaderEl = (
    <header className="night-header" data-view={showingList ? "list" : "map"}>
      <div className="night-header__top">
        <span
          className="night-header__eyebrow"
          data-offline={isOffline ? "true" : undefined}
          aria-live="polite"
        >
          Porchlight · {eyebrowText}
        </span>
        <span className="night-header__actions">
          {demoMode && isMapMobileShell && (
            <button
              type="button"
              className="night-header__link"
              aria-pressed={simulatedOffline}
              onClick={() => void handleToggleSimulatedOffline()}
            >
              No signal: {simulatedOffline ? "on" : "off"}
            </button>
          )}
          <button
            type="button"
            className="night-header__link"
            onClick={() => setBoardsDialogOpen(true)}
          >
            Boards
          </button>
          {isMapDesktopShell && (
            <a href={`?create=1&from=${encodeURIComponent(boardId)}`} className="night-header__link">
              New board
            </a>
          )}
        </span>
      </div>
      <h1 className="night-header__title">{boardName}</h1>
      <p className="night-header__status">
        {mapHeaderStatus.lead && <b>{mapHeaderStatus.lead} </b>}
        {mapHeaderStatus.rest}
        {unplacedCount > 0 && (
          <>
            {" "}
            <button
              type="button"
              className="night-header__inline-link"
              onClick={handleJumpToUnplaced}
            >
              {unplacedCount} {unplacedCount === 1 ? "post" : "posts"} without a street
            </button>
            .
          </>
        )}
      </p>
      <div className="night-header__key-wrap" aria-hidden="true">
        <p className="night-header__caption">Grouped by street</p>
        <div className="night-header__key">
          <span>
            <i className="k-crit" />
            critical
          </span>
          <span>
            <i className="k-need" />
            asking
          </span>
          <span>
            <i className="k-offer" />
            offering
          </span>
          <span>
            <i className="k-upd" />
            update
          </span>
          {hasEstimatedPlacement && (
            <span>
              <i className="k-est" />
              approx.
            </span>
          )}
        </div>
      </div>
    </header>
  );

  const viewToggleBar = isMapMobileShell && (
    <div className="map-view-bar">
      <div
        className="view-switch"
        role="group"
        aria-label="Show notices as"
        data-active={viewMode}
      >
        <span className="view-switch__thumb" aria-hidden="true" />
        <button
          type="button"
          className="view-switch__btn"
          aria-pressed={viewMode === "map"}
          onClick={() => switchView("map")}
        >
          Map
        </button>
        <button
          type="button"
          className="view-switch__btn"
          aria-pressed={viewMode === "list"}
          onClick={() => switchView("list")}
        >
          List <span className="view-switch__count">{visibleCards.length}</span>
        </button>
      </div>
    </div>
  );

  if (isCreateMode) {
    return (
      <CreateBoard
        isOnline={navigatorOnline && !simulatedOffline}
        authorUid={user?.uid ?? null}
        returnBoardId={returnBoardId}
      />
    );
  }

  const themeToggleEl = !lockedByUrl && (
    <button type="button" className="theme-footer-btn" onClick={toggleTheme}>
      {resolvedScheme === "dark" ? "Switch to light" : "Switch to dark"}
    </button>
  );

  const desktopComposeBtnLabel =
    composeStep !== "write" ? "Resume post" : "Post a need or offer";

  return (
    <>
      {isMapDesktopShell && effectiveMap ? (
        <div className="app-shell--map-desktop">
          <div className="map-desktop-left">
            {nightHeaderEl}
            <StatusBanners
              variant="night"
              isOffline={isOffline}
              simulatedOffline={simulatedOffline}
              errorMessage={errorMessage}
              onDismissError={() => setErrorMessage(null)}
            />
            <main id="main-board" tabIndex={-1} className="night-map-stage">
              <NightMap
                boardName={boardName}
                map={effectiveMap}
                placedCards={placedCards}
                selectedCardId={selectedItem?.type === "card" ? selectedItem.card.id : null}
                dimmedCardIds={dimmedCardIds}
                hoveredCardId={hoveredCardId}
                onHoverCard={setHoveredCardId}
                activeRoute={activeRoute}
                onSelectCard={selectCard}
                onClearSelection={() => setSelectedRef(null)}
                onSkipToList={() => {
                  const listEl = document.getElementById("board-list-view");
                  listEl?.focus();
                }}
                onFirstRenderMs={(ms) => {
                  console.info(
                    `[NightMap] first render: ${ms.toFixed(1)} ms (${effectiveMap.buildings.length} buildings, ${effectiveMap.streets.length} streets)`,
                  );
                }}
              />
            </main>
          </div>

          <aside id="board-list-view" tabIndex={-1} className="map-desktop-right" aria-label="Notices and compose">
            <div className="map-desktop-right__top">
              {desktopComposing ? (
                <button
                  type="button"
                  className="btn-text"
                  onClick={() => setDesktopComposing(false)}
                >
                  Back to notices
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={handleStartCompose}
                >
                  {desktopComposeBtnLabel}
                </button>
              )}
              <span className="map-desktop-right__count">
                {visibleCards.length} {visibleCards.length === 1 ? "notice" : "notices"}
              </span>
            </div>

            <div className="map-desktop-right__body">
              {keepDesktopComposeMounted && (
                <div hidden={!desktopComposing}>
                  <ComposeFlow {...composeProps} onStepChange={setComposeStep} />
                </div>
              )}

              {!desktopComposing && (
                selectedItem ? (
                  <CardDetail
                    selected={selectedItem}
                    post={
                      selectedItem.type === "card"
                        ? postsById.get(selectedItem.card.postId) ?? null
                        : null
                    }
                    allCards={visibleCards}
                    stackedCards={selectedSheetContext?.stackedCards}
                    placement={selectedSheetContext?.placement ?? null}
                    streetName={selectedSheetContext?.streetName ?? null}
                    matchDistanceM={activeRoute?.distanceM ?? null}
                    extraReports={
                      selectedItem.type === "card"
                        ? reportsByCardId.get(selectedItem.card.id)
                        : undefined
                    }
                    review={
                      selectedItem.type === "card"
                        ? reviewsByCardId.get(selectedItem.card.id)
                        : undefined
                    }
                    currentUid={user?.uid ?? null}
                    onSelectCard={selectCard}
                    onUpdateStatus={handleUpdateStatus}
                    onAcceptReview={handleAcceptReview}
                    onDismissReview={handleDismissReview}
                    onClose={() => setSelectedRef(null)}
                  />
                ) : (
                  <BoardView
                    boardName={boardName}
                    cards={visibleCards}
                    postsById={postsById}
                    reportsByCardId={reportsByCardId}
                    reviewsByCardId={reviewsByCardId}
                    reviewTally={reviewTally}
                    pendingPosts={pendingPosts}
                    optimisticItems={optimisticItems}
                    filter={filter}
                    onFilterChange={setFilter}
                    selected={selectedItem}
                    hoveredCardId={hoveredCardId}
                    onHoverCard={setHoveredCardId}
                    onSelectCard={selectCard}
                    onSelectPending={selectPending}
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
                )
              )}
            </div>

            <footer className="map-desktop-right__footer">
              <OfflineAiStatus ai={ai} size="footer" />
              <div className="footer-controls">
                {themeToggleEl}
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
              </div>
            </footer>
          </aside>
        </div>
      ) : isMapMobileShell && effectiveMap ? (
        <div className="app-shell--map-mobile" data-view={viewMode}>
          {nightHeaderEl}
          {viewToggleBar}
          <StatusBanners
            variant="night"
            isOffline={isOffline}
            simulatedOffline={simulatedOffline}
            errorMessage={errorMessage}
            onDismissError={() => setErrorMessage(null)}
          />

          <main id="main-board" tabIndex={-1} className="night-map-stage">
            {/* The map stays mounted under the list so its pan and zoom survive a switch. */}
            <div className="map-layer" inert={showingList} aria-hidden={showingList || undefined}>
              <NightMap
                boardName={boardName}
                map={effectiveMap}
                placedCards={placedCards}
                selectedCardId={
                  !showingList && selectedItem?.type === "card" ? selectedItem.card.id : null
                }
                activeRoute={showingList ? null : activeRoute}
                bottomSheetOpen={!showingList && Boolean(selectedSheetContext)}
                onSelectCard={selectCard}
                onClearSelection={() => setSelectedRef(null)}
                onSkipToList={() => switchView("list")}
                onFirstRenderMs={(ms) => {
                  console.info(
                    `[NightMap] first render: ${ms.toFixed(1)} ms (${effectiveMap.buildings.length} buildings, ${effectiveMap.streets.length} streets)`,
                  );
                }}
              >
                {!showingList && selectedSheetContext && (
                  <NoticeSheet
                    key={selectedSheetContext.card.id}
                    card={selectedSheetContext.card}
                    post={postsById.get(selectedSheetContext.card.postId) ?? null}
                    stackedCards={selectedSheetContext.stackedCards}
                    allCards={visibleCards}
                    extraReports={reportsByCardId.get(selectedSheetContext.card.id)}
                    review={reviewsByCardId.get(selectedSheetContext.card.id)}
                    placement={selectedSheetContext.placement}
                    streetName={selectedSheetContext.streetName}
                    matchDistanceM={activeRoute?.distanceM ?? null}
                    currentUid={user?.uid ?? null}
                    onSelectCard={selectCard}
                    onUpdateStatus={handleUpdateStatus}
                    onAcceptReview={handleAcceptReview}
                    onDismissReview={handleDismissReview}
                    onClose={() => setSelectedRef(null)}
                  />
                )}
              </NightMap>
            </div>

            <section
              id="board-list-view"
              className="list-layer"
              aria-label="List of notices"
              inert={!showingList}
              aria-hidden={!showingList || undefined}
            >
              <div className="list-layer__inner">
                {brief && <BriefBar lead={brief.lead} text={brief.text} />}
                <BoardView
                  boardName={boardName}
                  cards={visibleCards}
                  postsById={postsById}
                  reportsByCardId={reportsByCardId}
                  reviewsByCardId={reviewsByCardId}
                  reviewTally={reviewTally}
                  pendingPosts={pendingPosts}
                  optimisticItems={optimisticItems}
                  filter={filter}
                  onFilterChange={setFilter}
                  selected={selectedItem}
                  onSelectCard={selectFromList}
                  onSelectPending={selectPending}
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
                <div className="list-layer__footer">
                  <OfflineAiStatus ai={ai} size="footer" />
                  {themeToggleEl && <div className="footer-controls">{themeToggleEl}</div>}
                </div>
              </div>
            </section>
          </main>

          <div className="mobile-compose-dock mobile-compose-dock--map">
            <button
              type="button"
              className="btn-night-post"
              onClick={handleStartCompose}
            >
              Post a need or offer
            </button>
          </div>
        </div>
      ) : (
        <div className="app-shell">
          <a href="#main-board" className="skip-link visually-hidden">
            Skip to board
          </a>

          <AppHeader
            boardName={boardName}
            postCount={visibleCards.length}
            isOffline={isOffline}
            simulatedOffline={simulatedOffline}
            onOpenBoards={() => setBoardsDialogOpen(true)}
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
                cards={visibleCards}
                postsById={postsById}
                reportsByCardId={reportsByCardId}
                reviewsByCardId={reviewsByCardId}
                reviewTally={reviewTally}
                pendingPosts={pendingPosts}
                optimisticItems={optimisticItems}
                filter={filter}
                onFilterChange={setFilter}
                selected={selectedItem}
                onSelectCard={selectCard}
                onSelectPending={selectPending}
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
                      post={
                        selectedItem.type === "card"
                          ? postsById.get(selectedItem.card.postId) ?? null
                          : null
                      }
                      allCards={visibleCards}
                      extraReports={
                        selectedItem.type === "card"
                          ? reportsByCardId.get(selectedItem.card.id)
                          : undefined
                      }
                      review={
                        selectedItem.type === "card"
                          ? reviewsByCardId.get(selectedItem.card.id)
                          : undefined
                      }
                      currentUid={user?.uid ?? null}
                      onSelectCard={selectCard}
                      onUpdateStatus={handleUpdateStatus}
                      onAcceptReview={handleAcceptReview}
                      onDismissReview={handleDismissReview}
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
            <div className="footer-controls">
              {themeToggleEl}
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
            </div>
          </footer>

          {!isDesktop && (
            <div className="mobile-compose-dock">
              <button
                type="button"
                className="btn-primary mobile-compose-dock__btn"
                onClick={handleStartCompose}
              >
                Post a need or offer
              </button>
            </div>
          )}
        </div>
      )}

      {!isDesktop && (
        <>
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
                  post={
                    selectedItem.type === "card"
                      ? postsById.get(selectedItem.card.postId) ?? null
                      : null
                  }
                  allCards={visibleCards}
                  stackedCards={selectedSheetContext?.stackedCards}
                  placement={selectedSheetContext?.placement ?? null}
                  streetName={selectedSheetContext?.streetName ?? null}
                  matchDistanceM={activeRoute?.distanceM ?? null}
                  extraReports={
                    selectedItem.type === "card"
                      ? reportsByCardId.get(selectedItem.card.id)
                      : undefined
                  }
                  review={
                    selectedItem.type === "card"
                      ? reviewsByCardId.get(selectedItem.card.id)
                      : undefined
                  }
                  currentUid={user?.uid ?? null}
                  onSelectCard={selectCard}
                  onUpdateStatus={handleUpdateStatus}
                  onAcceptReview={handleAcceptReview}
                  onDismissReview={handleDismissReview}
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
        continueToCompose={pendingComposeAfterName}
        initialName={displayName}
        ai={ai}
        onSave={(nextName) => void handleSaveName(nextName)}
        onClose={() => {
          setPendingComposeAfterName(false);
          setNameDialogOpen(false);
        }}
      />

      <BoardSwitcherDialog
        isOpen={boardsDialogOpen}
        boardId={boardId}
        boardName={boardName}
        onClose={() => setBoardsDialogOpen(false)}
      />
    </>
  );
}
