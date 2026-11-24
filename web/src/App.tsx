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
import { SituationBriefPanel } from "./features/board/SituationBriefPanel";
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
  saveBriefWithMatches,
  setFirestoreNetworkEnabled,
  subscribeBoardMeta,
  subscribeCards,
  subscribeLatestBrief,
  subscribeMatches,
  subscribePosts,
  subscribeReviews,
  updateCardStatus,
  updateMatchStatus,
} from "./lib/boardRepo";
import {
  buildPairDistancesMap,
  buildSituationBriefPrompt,
  validateSituationBrief,
} from "./lib/brief";
import { recordRecentBoard } from "./lib/boards";
import {
  computeBrief,
  computeReviewTally,
  findPossibleMatch,
  computeBoardTally,
  foldDuplicates,
} from "./lib/display";
import { DEFAULT_BOARD_ID, formatBoardName, formatCount, formatRelativeTime, sanitizeBoardId } from "./lib/format";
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
import {
  getRuntimeConfig,
  initRemoteConfig,
  subscribeRuntimeConfig,
  type RuntimeConfig,
} from "./lib/remoteConfig";
import { runCloudSituationBrief, structureNoteInCloud } from "./lib/structurer";
import type {
  BoardFilter,
  BoardMeta,
  BriefDoc,
  CardDoc,
  CardStatus,
  MatchDoc,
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
  const [latestBrief, setLatestBrief] = useState<BriefDoc | null>(null);
  const [boardMatches, setBoardMatches] = useState<MatchDoc[]>([]);
  const [isGeneratingBrief, setIsGeneratingBrief] = useState(false);
  const [briefError, setBriefError] = useState<string | null>(null);
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig>(() => getRuntimeConfig());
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
    void initRemoteConfig().then(setRuntimeConfig);
    return subscribeRuntimeConfig(setRuntimeConfig);
  }, []);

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

    const unsubBrief = subscribeLatestBrief(boardId, (nextBrief) => {
      setLatestBrief(nextBrief);
    });

    const unsubMatches = subscribeMatches(boardId, (nextMatches) => {
      setBoardMatches(nextMatches);
    });

    return () => {
      mapCancelled = true;
      unsubMeta();
      unsubCards();
      unsubPosts();
      unsubReviews();
      unsubBrief();
      unsubMatches();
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

  const selectedMatch = useMemo(
    () => selectedItem?.type === "card" ? findPossibleMatch(selectedItem.card, visibleCards) : null,
    [selectedItem, visibleCards],
  );

  const activeRoute = useMemo<MatchRoute | null>(() => {
    if (!effectiveMap || !streetGraph || selectedItem?.type !== "card") return null;
    const card = selectedItem.card;
    if (!selectedMatch) return null;
    const fromPlacement = placementByCardId.get(card.id);
    const toPlacement = placementByCardId.get(selectedMatch.id);
    if (!fromPlacement || !toPlacement) return null;
    return computeMatchRoute(fromPlacement, toPlacement, effectiveMap, streetGraph);
  }, [effectiveMap, streetGraph, selectedItem, selectedMatch, placementByCardId]);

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

  const { litPorches, needHelpNow: criticalCount, canShare: sharingCount } = useMemo(
    () => computeBoardTally(cards),
    [cards],
  );
  const porchHeadline = `${formatCount(litPorches)} ${litPorches === 1 ? "porch" : "porches"} lit tonight.`;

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

  const mobileDetailDialogRef = useModalDialog({
    isOpen: !isDesktop && selectedItem !== null && !(effectiveMap && viewMode === "map" && selectedItem.type === "card"),
    onClose: () => setSelectedRef(null),
    lightDismiss: true,
  });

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
    forceCloud: runtimeConfig.forceCloud,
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
    if (isMapMobileShell) switchView("list");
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

  const findCardInList = (card: CardDoc) => {
    setFilter("all");
    switchView("list");
    window.requestAnimationFrame(() => {
      const row = document.querySelector<HTMLButtonElement>(
        `[data-card-id="${CSS.escape(card.id)}"] .notice-row__trigger`,
      );
      row?.focus();
      row?.scrollIntoView({ block: "center" });
    });
  };

  const handleGenerateBrief = useCallback(async () => {
    if (!user || isOffline || isGeneratingBrief) return;
    setIsGeneratingBrief(true);
    setBriefError(null);
    try {
      const pairDistances = buildPairDistancesMap(visibleCards, effectiveMap, streetGraph);
      const prompt = buildSituationBriefPrompt(visibleCards, {
        boardName,
        pairDistancesM: pairDistances,
      });
      const res = await runCloudSituationBrief(prompt, runtimeConfig.briefPromptOverride);
      const validated = validateSituationBrief(res.text, visibleCards, pairDistances);
      if (!validated) {
        setBriefError("Could not build a situation brief right now. Try again.");
        return;
      }
      await saveBriefWithMatches({
        boardId,
        headline: validated.headline,
        text: validated.text,
        postCount: validated.postCount,
        model: res.model,
        latencyMs: res.latencyMs,
        createdBy: user.uid,
        matches: validated.matches,
      });
    } catch {
      setBriefError("Could not reach the cloud to summarize this board right now.");
    } finally {
      setIsGeneratingBrief(false);
    }
  }, [
    user,
    isOffline,
    isGeneratingBrief,
    visibleCards,
    effectiveMap,
    streetGraph,
    boardName,
    runtimeConfig.briefPromptOverride,
    boardId,
  ]);

  const handleAcceptMatch = useCallback(
    async (match: MatchDoc) => {
      try {
        await updateMatchStatus(
          boardId,
          match.id,
          "accepted",
          { needId: match.needId, offerId: match.offerId },
          isOffline,
          () => {
            setErrorMessage("Couldn't save that match yet.");
          },
        );
      } catch {
        setErrorMessage("Couldn't mark those notices as matched right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const handleDismissMatch = useCallback(
    async (match: MatchDoc) => {
      try {
        await updateMatchStatus(boardId, match.id, "dismissed", null, isOffline, () => {
          setErrorMessage("Couldn't dismiss that match yet.");
        });
      } catch {
        setErrorMessage("Couldn't update that suggestion right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const situationBriefNode = (
    <SituationBriefPanel
      brief={latestBrief}
      matches={boardMatches}
      cards={visibleCards}
      isOffline={isOffline}
      isGenerating={isGeneratingBrief}
      briefError={briefError}
      onGenerate={handleGenerateBrief}
      onSelectCard={isMapMobileShell ? selectFromList : selectCard}
      onAcceptMatch={handleAcceptMatch}
      onDismissMatch={handleDismissMatch}
    />
  );

  const nightHeaderEl = (
    <header className="night-header">
      <div className="night-header__top">
        <button type="button" className="night-header__link night-header__place"
          aria-label={`${boardName} boards`} onClick={() => setBoardsDialogOpen(true)}>
          {boardName}
        </button>
        <span className="night-header__eyebrow" aria-live="polite">
          {isOffline ? (
            ai.status === "available" ? (
              <>No signal · sorting <b>on this phone</b></>
            ) : "No signal · saving notes"
          ) : lastSyncedLabel ? `Synced ${lastSyncedLabel}` : "Connected"}
        </span>
      </div>
      <h1 className="night-header__title">{porchHeadline}</h1>
      <div className="night-header__status">
        <b>{criticalCount} {criticalCount === 1 ? "needs" : "need"} help now.</b>
        {" "}{sharingCount} {sharingCount === 1 ? "neighbor" : "neighbors"} can share.
        {unplacedCount > 0 && (
          <button type="button" className="night-header__inline-link" onClick={handleJumpToUnplaced}>
            {unplacedCount} {unplacedCount === 1 ? "post" : "posts"} without a street
          </button>
        )}
      </div>
    </header>
  );

  const mapKey = (
    <div className="night-header__key">
      <span><i className="k-device" />Sorted on a phone</span>
      <span><i className="k-crit" />Needs help now</span>
      <span><i className="k-offer" />Can share</span>
      {hasEstimatedPlacement && <span><i className="k-est" />Approximate</span>}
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

  const desktopComposeBtnLabel = composeStep !== "write" ? "Resume note" : "Post a note";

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
                matchedCardId={activeRoute ? selectedMatch?.id : undefined}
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
              {mapKey}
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
              <a href={`?create=1&from=${encodeURIComponent(boardId)}`} className="btn-text">
                New board
              </a>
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
                    situationBrief={situationBriefNode}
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
          <StatusBanners
            variant="night"
            isOffline={isOffline}
            showOffline={false}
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
                dimmedCardIds={dimmedCardIds}
                activeRoute={showingList ? null : activeRoute}
                matchedCardId={activeRoute && !showingList ? selectedMatch?.id : undefined}
                onSelectCard={selectCard}
                onClearSelection={() => setSelectedRef(null)}
                onSkipToList={() => {
                  switchView("list");
                  document.getElementById("board-list-view")?.focus();
                }}
                onFirstRenderMs={(ms) => {
                  console.info(
                    `[NightMap] first render: ${ms.toFixed(1)} ms (${effectiveMap.buildings.length} buildings, ${effectiveMap.streets.length} streets)`,
                  );
                }}
              />
              {mapKey}
            </div>

            <section
              id="board-list-view"
              className="list-layer"
              aria-label="List of notices"
              tabIndex={-1}
            >
              <button type="button" className="list-handle"
                aria-label={showingList ? "Collapse the list" : "Expand the list"}
                aria-expanded={showingList}
                onClick={() => switchView(showingList ? "map" : "list")}
              />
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
                  onFindInList={findCardInList}
                  onClose={() => setSelectedRef(null)}
                />
              )}
              <div className="list-layer__inner" hidden={!showingList && Boolean(selectedSheetContext)}>
                {showingList && (
                  <div className="list-layer__tools footer-controls">
                    {themeToggleEl}
                    {demoMode && (
                      <button type="button" className="demo-footer-btn" aria-pressed={simulatedOffline}
                        onClick={() => void handleToggleSimulatedOffline()}>
                        {simulatedOffline ? "Restore signal" : "No signal"}
                      </button>
                    )}
                  </div>
                )}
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
                  situationBrief={situationBriefNode}
                  onStartCompose={handleStartCompose}
                  loading={boardLoading}
                  errorMessage={boardError}
                  onRetry={() => {
                    setBoardLoading(true);
                    setBoardError(null);
                    setSubscriptionEpoch((n) => n + 1);
                  }}
                />
                {brief && <BriefBar lead={brief.lead} text={brief.text} />}
                <footer className="list-layer__footer">
                  <OfflineAiStatus ai={ai} size="footer" />
                </footer>
              </div>
            </section>
          </main>

          <div className="mobile-compose-dock mobile-compose-dock--map">
            <button
              type="button"
              className="btn-night-post"
              onClick={handleStartCompose}
            >
              Post a note <small>works without signal</small>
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
                situationBrief={situationBriefNode}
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
          {mobileComposeOpen && (
            <p className="compose-behind" aria-hidden="true">{boardName} · {porchHeadline}</p>
          )}
          <dialog
            ref={mobileComposeDialogRef}
            className="sheet-dialog sheet-dialog--mobile-full compose-dialog"
            aria-labelledby={mobileComposeTitleId}
          >
            <div className="dialog-header">
              <h1 id={mobileComposeTitleId}>New note</h1>
              <button
                type="button"
                className="btn-text"
                onClick={() => setMobileComposeOpen(false)}
              >
                Cancel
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
