import { lazy, Suspense, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { AppHeader } from "./components/AppHeader";
import { BoardMenuDialog } from "./components/BoardMenuDialog";
import { BoardSwitcherDialog } from "./components/BoardSwitcherDialog";
import { FirstRunDialog } from "./components/FirstRunDialog";
import { OfflineAiStatus } from "./components/OfflineAiStatus";
import { StatusBanners } from "./components/StatusBanners";
import { BoardView, type SelectedItem } from "./features/board/BoardView";
import { BriefBar } from "./features/board/BriefBar";
import { CardDetail } from "./features/board/CardDetail";
import type {
  CalibrationPatchOrigin,
  LatestNoteSignalPreview,
} from "./features/calibration/CalibrationPanel";
import type { CarryInitialView } from "./features/carry/CarryPanel";
import { parseDemoUrlHook } from "./lib/demoUrlHook";

const CarryPanel = lazy(() =>
  import("./features/carry/CarryPanel").then((m) => ({ default: m.CarryPanel })),
);
const CalibrationPanel = lazy(() =>
  import("./features/calibration/CalibrationPanel").then((m) => ({
    default: m.CalibrationPanel,
  })),
);
import { HomeScreen } from "./features/home/HomeScreen";
const CreateBoard = lazy(() =>
  import("./features/create/CreateBoard").then((m) => ({
    default: m.CreateBoard,
  })),
);
import {
  analyzeTopology,
  applyHazardsToGraph,
  buildAttributedStreetGraph,
  computeHazardAwareRoute,
  findNearestGraphNode,
  type IsolatedIsland,
} from "./features/map/hazardGraph";
import { ClockStrip } from "./features/map/ClockStrip";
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
  createFirestoreCalibrationStore,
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
  subscribeCalibrationProfiles,
  subscribeCards,
  subscribeLatestBrief,
  subscribeMatches,
  subscribePosts,
  subscribeReviews,
  updateCardStatus,
  updateMatchStatus,
  upsertZeroRadioCards,
} from "./lib/boardRepo";
import {
  buildPairDistancesMap,
  buildSituationBriefPrompt,
  validateSituationBrief,
} from "./lib/brief";
import { recordRecentBoard } from "./lib/boards";
import { getOrCreateDeviceEd25519Identity } from "./lib/cardCrypto";
import { verifyCalibrationProfileSignature } from "./lib/conformal";
import { CONNECTION_TIMEOUT_MS, deriveConnectionState } from "./lib/connectionState";
import {
  computeBrief,
  computeReviewTally,
  findPossibleMatch,
  computeBoardTally,
  foldDuplicates,
} from "./lib/display";
import { formatBoardName, formatCount, formatRelativeTime, sanitizeBoardId } from "./lib/format";
import { useThemePreference } from "./lib/theme";
import {
  ensureSignedIn,
  getStoredDisplayName,
  getTabClientId,
  saveUserDisplayName,
} from "./lib/identity";
import type { DecodedMap } from "./lib/mapdata";
import type { OrienteeringResult } from "./lib/orienteering";
import { processPendingPosts } from "./lib/pendingQueue";
import { placeCard, type MapWithOptionalCenter, type Placement } from "./lib/placement";
import { canClaimReview, detectModelFamily, processSecondOpinions, runCloudDistillation } from "./lib/review";
import {
  getRuntimeConfig,
  initRemoteConfig,
  subscribeRuntimeConfig,
  type RuntimeConfig,
} from "./lib/remoteConfig";
import {
  runCloudDistillationBatch,
  runCloudReviewBatch,
  runCloudSituationBrief,
  structureNoteInCloud,
  structureNoteOnDeviceOnly,
} from "./lib/structurer";
import { rebaseDemoDeadlines } from "./lib/survivalClock";
import type {
  BoardFilter,
  BoardMeta,
  BriefDoc,
  CalibrationProfileDoc,
  CardDoc,
  CardStatus,
  MatchDoc,
  ModelFamily,
  OptimisticStructuringItem,
  PostDoc,
  ReviewDoc,
} from "./lib/types";
import { useModalDialog } from "./lib/useModalDialog";
import { useOnDeviceAi } from "./lib/useOnDeviceAi";
import {
  buildSignedSortResponse,
  validateIncomingSortRequest,
  verifySignedSortResponse,
  type Ed25519KeyIdentity,
  type RelaySortRequest,
  type RelaySortResponse,
} from "./lib/zeroRadioLending";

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

const DEMO_INTRO_DISMISSED_KEY = "porchlight.demoIntroDismissed";
const SAMPLE_DEMO_NOTE =
  "Need 2 cases of drinking water at 22 Whitson Ave, family of 4. My dad has 2 hours left on oxygen.";

type SelectedRef =
  | { type: "card"; id: string }
  | { type: "pending"; id: string }
  | null;

export default function App() {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const isCreateMode = useMemo(() => searchParams.get("create") === "1", [searchParams]);
  // The bare URL opens Home (your boards, start, join, demo). Any board link, or an old ?demo=1 link, opens a board.
  const isHomeMode = useMemo(
    () => !isCreateMode && !searchParams.has("board") && searchParams.get("demo") !== "1",
    [isCreateMode, searchParams],
  );
  const isBoardless = isCreateMode || isHomeMode;
  const boardId = useMemo(() => sanitizeBoardId(searchParams.get("board")), [searchParams]);
  const returnBoardId = useMemo(() => {
    const from = searchParams.get("from");
    return from ? sanitizeBoardId(from) : null;
  }, [searchParams]);
  const demoMode = useMemo(() => searchParams.get("demo") === "1", [searchParams]);
  const devDemoHook = useMemo(
    () => (import.meta.env.DEV ? parseDemoUrlHook(window.location.search, true) : null),
    [],
  );
  const themeOverride = useMemo(() => {
    const t = searchParams.get("theme");
    return t === "light" || t === "dark" ? t : null;
  }, [searchParams]);
  const { resolvedScheme, themeOverride: activeThemeOverride, lockedByUrl, setThemeOverride, toggleTheme } = useThemePreference(themeOverride);
  const tabClientId = useMemo(() => getTabClientId(), []);
  const pendingStore = useMemo(() => createFirestorePendingQueueStore(), []);
  const reviewStore = useMemo(() => createFirestoreReviewStore(), []);
  const calibrationStore = useMemo(() => createFirestoreCalibrationStore(), []);
  const inFlightPostIdsRef = useRef<Set<string>>(new Set());
  const inFlightReviewCardIdsRef = useRef<Set<string>>(new Set());
  const failedInSessionReviewCardIdsRef = useRef<Set<string>>(new Set());

  const isDesktop = useMediaQuery("(min-width: 900px)");
  const ai = useOnDeviceAi();

  const [user, setUser] = useState<User | null>(null);
  const [deviceIdentity, setDeviceIdentity] = useState<Ed25519KeyIdentity | null>(null);
  const [displayName, setDisplayName] = useState(() => getStoredDisplayName());
  const [nameDialogOpen, setNameDialogOpen] = useState(false);
  const [nameDialogSession, setNameDialogSession] = useState(0);
  const [boardsDialogOpen, setBoardsDialogOpen] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);

  const [boardMeta, setBoardMeta] = useState<BoardMeta | null>(null);
  const boardName = boardMeta?.name ?? formatBoardName(boardId);
  const [boardMap, setBoardMap] = useState<DecodedMap | null>(null);
  const [firestoreProfiles, setFirestoreProfiles] = useState<CalibrationProfileDoc[]>([]);
  const [relayProfilesByFamily, setRelayProfilesByFamily] = useState<
    Partial<Record<ModelFamily, CalibrationProfileDoc>>
  >({});
  const [latestNotePreview, setLatestNotePreview] = useState<LatestNoteSignalPreview | null>(null);
  const [streetLastHeardMs, setStreetLastHeardMs] = useState<ReadonlyMap<string, number>>(
    () => new Map(),
  );
  const [activeWalkingTour, setActiveWalkingTour] = useState<OrienteeringResult | null>(null);
  const [pinnedRoundCardIds, setPinnedRoundCardIds] = useState<Set<string>>(() => new Set());
  const [focusedIsland, setFocusedIsland] = useState<IsolatedIsland | null>(null);
  const [focusedDeadlineIds, setFocusedDeadlineIds] = useState<Set<string> | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [composeResetSignal, setComposeResetSignal] = useState(0);
  const [carryOpen, setCarryOpen] = useState(false);
  const [carryInitialView, setCarryInitialView] = useState<CarryInitialView>("hub");
  const [carryInitialSoundRole, setCarryInitialSoundRole] = useState<"send" | "receive">("send");
  const [carrySoundCardId, setCarrySoundCardId] = useState<string | null>(null);
  const devOpenAppliedRef = useRef(false);
  const prevBoardIdRef = useRef(boardId);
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
    if (import.meta.env.DEV && devDemoHook?.offline) return true;
    if (!demoMode) return false;
    try {
      return window.sessionStorage.getItem("porchlight.demoOffline") === "1";
    } catch {
      return false;
    }
  });
  const [cardsFromCache, setCardsFromCache] = useState(true);
  const [hasConnectedOnce, setHasConnectedOnce] = useState(false);
  const [connectionTimedOut, setConnectionTimedOut] = useState(false);
  const navigatorOnlineRef = useRef(navigatorOnline);
  const simulatedOfflineRef = useRef(simulatedOffline);
  const hasConnectedOnceRef = useRef(hasConnectedOnce);

  useEffect(() => {
    navigatorOnlineRef.current = navigatorOnline;
    simulatedOfflineRef.current = simulatedOffline;
    hasConnectedOnceRef.current = hasConnectedOnce;
  }, [navigatorOnline, simulatedOffline, hasConnectedOnce]);

  const [filter, setFilter] = useState<BoardFilter>("all");
  const [selectedRef, setSelectedRef] = useState<SelectedRef>(null);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);
  const [desktopComposing, setDesktopComposing] = useState(false);
  const [composeStep, setComposeStep] = useState<ComposeStep>("write");
  const [offlineBannerDismissed, setOfflineBannerDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem("porchlight.dismissOfflineBanner") === "1";
    } catch {
      return false;
    }
  });
  const handleDismissOfflineBanner = useCallback(() => {
    setOfflineBannerDismissed(true);
    try {
      window.sessionStorage.setItem("porchlight.dismissOfflineBanner", "1");
    } catch {
      // Ignore private-mode storage errors.
    }
  }, []);
  const showOfflineSetupBanner =
    !offlineBannerDismissed &&
    (ai.status === "downloadable" || ai.status === "downloading");
  const [demoIntroDismissed, setDemoIntroDismissed] = useState(() => {
    try {
      return window.sessionStorage.getItem(DEMO_INTRO_DISMISSED_KEY) === "1";
    } catch {
      return false;
    }
  });
  const handleDismissDemoIntro = useCallback(() => {
    setDemoIntroDismissed(true);
    try {
      window.sessionStorage.setItem(DEMO_INTRO_DISMISSED_KEY, "1");
    } catch {
      // Ignore private-mode storage errors.
    }
  }, []);
  const showDemoIntro = demoMode && !demoIntroDismissed;
  const [mobileComposeOpen, setMobileComposeOpen] = useState(false);
  const [draftText, setDraftText] = useState("");
  const [optimisticItems, setOptimisticItems] = useState<OptimisticStructuringItem[]>([]);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);
  const [demoClockAnchorMs] = useState<number>(() => Date.now());
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [undoStatusAction, setUndoStatusAction] = useState<{
    card: CardDoc;
    prevStatus: CardStatus;
  } | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const mobileComposeTitleId = useId();
  const mobileDetailTitleId = useId();

  useEffect(() => {
    document.title = isHomeMode ? "Porchlight" : isCreateMode ? "Start a board | Porchlight" : `${boardName} | Porchlight`;
  }, [boardName, isHomeMode, isCreateMode]);

  useEffect(() => {
    if (isBoardless) return;
    recordRecentBoard(boardId, boardName);
  }, [boardId, boardName, isBoardless]);

  useEffect(() => {
    if (!toastMessage) return;
    const ms = undoStatusAction ? 5000 : 3000;
    const timer = window.setTimeout(() => {
      setToastMessage(null);
      setUndoStatusAction(null);
    }, ms);
    return () => window.clearTimeout(timer);
  }, [toastMessage, undoStatusAction]);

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
    if (!user || !cardsFromCache || simulatedOffline || !navigatorOnline || connectionTimedOut) {
      return;
    }
    const timer = window.setTimeout(() => setConnectionTimedOut(true), CONNECTION_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [user, cardsFromCache, simulatedOffline, navigatorOnline, connectionTimedOut]);

  const connectionState = deriveConnectionState({
    navigatorOnline,
    simulatedOffline,
    hasConnectedOnce,
    cardsFromCache,
    connectionTimedOut,
    hasBoardError: Boolean(boardError),
  });
  const isOffline = connectionState === "offline";
  const isConnecting = connectionState === "connecting";

  useEffect(() => {
    if (isOffline && boardLoading) {
      setBoardLoading(false);
    }
  }, [isOffline, boardLoading]);


  useEffect(() => {
    const timer = window.setInterval(() => setClockNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!demoMode) return;
    if (simulatedOffline) {
      void setFirestoreNetworkEnabled(false);
    }
  }, [demoMode, simulatedOffline]);

  useEffect(() => {
    let cancelled = false;
    void getOrCreateDeviceEd25519Identity()
      .then((identity) => {
        if (!cancelled) setDeviceIdentity(identity);
      })
      .catch(() => {
        // Subtle fallback: posting works unsigned only where crypto unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    return ensureSignedIn(
      (signedInUser) => setUser(signedInUser),
      () => setErrorMessage("Couldn't sign in right now. Check your connection, then try again."),
    );
  }, []);

  useEffect(() => {
    if (!user || isBoardless) return;
    void ensureBoardDoc(boardId, isOffline);
  }, [user, boardId, isOffline, isBoardless]);

  useEffect(() => {
    if (prevBoardIdRef.current === boardId) return;
    prevBoardIdRef.current = boardId;
    setRelayProfilesByFamily({});
    setActiveWalkingTour(null);
    setPinnedRoundCardIds(new Set());
    setFocusedIsland(null);
    setFocusedDeadlineIds(null);
    setCarryOpen(false);
    setCarrySoundCardId(null);
    setLedgerOpen(false);
    setStreetLastHeardMs(new Map());
    setCardsFromCache(true);
    setHasConnectedOnce(false);
    setConnectionTimedOut(false);
    setBoardLoading(true);
    setBoardError(null);
  }, [boardId]);

  useEffect(() => {
    if (!import.meta.env.DEV || !devDemoHook?.open || devOpenAppliedRef.current) return;
    const target = devDemoHook.open;
    if (target.kind === "carry-sound") {
      devOpenAppliedRef.current = true;
      setDesktopComposing(false);
      setLedgerOpen(false);
      setCarrySoundCardId(null);
      setCarryInitialView("sound");
      setCarryInitialSoundRole(target.role);
      setCarryOpen(true);
    } else if (target.kind === "sound-card") {
      if (cards.some((c) => c.id === target.cardId)) {
        devOpenAppliedRef.current = true;
        setDesktopComposing(false);
        setLedgerOpen(false);
        setSelectedRef(null);
        setCarrySoundCardId(target.cardId);
        setCarryInitialView("sound");
        setCarryInitialSoundRole("send");
        setCarryOpen(true);
      }
    } else if (target.kind === "ledger") {
      devOpenAppliedRef.current = true;
      setDesktopComposing(false);
      setCarryOpen(false);
      setLedgerOpen(true);
    } else if (target.kind === "card") {
      if (cards.some((c) => c.id === target.cardId)) {
        devOpenAppliedRef.current = true;
        setSelectedRef({ type: "card", id: target.cardId });
      }
    }
  }, [boardId, cards, devDemoHook]);

  useEffect(() => {
    if (!user || isBoardless) return;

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
          setConnectionTimedOut(false);
          const heardNow = Date.now();
          setLastSyncedAtMs(heardNow);
          if (nextCards.length > 0) {
            setStreetLastHeardMs((prev) => {
              const next = new Map(prev);
              for (const card of nextCards) {
                const stKey = (card.street ?? "").trim().toLowerCase();
                if (stKey) {
                  next.set(stKey, Math.max(next.get(stKey) ?? 0, card.statusUpdatedAt ?? card.clientCreatedAt, heardNow));
                }
              }
              return next;
            });
          }
        }
        const awaitingServerOnColdCache =
          fromCache &&
          nextCards.length === 0 &&
          !hasConnectedOnceRef.current &&
          navigatorOnlineRef.current &&
          !simulatedOfflineRef.current;
        if (!awaitingServerOnColdCache) {
          setBoardLoading(false);
        }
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

    const unsubCalibration = subscribeCalibrationProfiles(boardId, (profiles) => {
      setFirestoreProfiles(profiles);
    });

    return () => {
      mapCancelled = true;
      unsubMeta();
      unsubCards();
      unsubPosts();
      unsubReviews();
      unsubBrief();
      unsubMatches();
      unsubCalibration();
    };
  }, [user, boardId, subscriptionEpoch, isBoardless]);

  const postsById = useMemo(
    () => new Map(posts.map((post) => [post.id, post])),
    [posts],
  );

  const pendingPosts = useMemo(
    () => posts.filter((post) => post.aiSource === "pending"),
    [posts],
  );
  const unsentPendingCount = useMemo(
    () => pendingPosts.filter((post) => post.hasPendingWrites).length,
    [pendingPosts],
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

  const anchoredCards = useMemo(
    () => rebaseDemoDeadlines(boardId, cards, demoClockAnchorMs, Boolean(boardMeta?.isDemo || demoMode)),
    [boardId, cards, demoClockAnchorMs, boardMeta?.isDemo, demoMode],
  );

  const { visible: visibleCards, reportsByCardId } = useMemo(
    () => foldDuplicates(anchoredCards),
    [anchoredCards],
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
      runCloudBatch: runCloudReviewBatch,
      inFlightCardIds: inFlightReviewCardIdsRef.current,
      failedInSessionCardIds: failedInSessionReviewCardIdsRef.current,
    }).then((summary) => {
      if (summary.batchLatenciesMs.length > 0) {
        document.documentElement.dataset.reviewBatchLatenciesMs =
          summary.batchLatenciesMs.join(",");
      }
      if (runtimeConfig.conformalDistillationEnabled && user && deviceIdentity) {
        const seenFamilies = new Set<ModelFamily>();
        for (const card of visibleCards) {
          if (card.aiSource === "on_device") {
            seenFamilies.add(detectModelFamily(card.modelVersion));
          }
        }
        for (const family of seenFamilies) {
          const curProfile =
            firestoreProfiles.find((p) => p.modelFamily === family) ??
            relayProfilesByFamily[family] ??
            null;
          void runCloudDistillation({
            boardId,
            modelFamily: family,
            cards: visibleCards,
            reviewsByCardId,
            currentProfile: curProfile,
            signerUid: user.uid,
            identity: deviceIdentity,
            targetAlpha: runtimeConfig.conformalTargetAlpha,
            distillationEnabled: runtimeConfig.conformalDistillationEnabled,
            store: calibrationStore,
            runDistillBatch: runCloudDistillationBatch,
          }).catch(() => {
            // Opportunistic background calibration never interrupts UX.
          });
        }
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
    runtimeConfig.conformalDistillationEnabled,
    runtimeConfig.conformalTargetAlpha,
    deviceIdentity,
    firestoreProfiles,
    relayProfilesByFamily,
    calibrationStore,
  ]);

  const selectedItem = useMemo<SelectedItem | null>(() => {
    if (!selectedRef) return null;
    if (selectedRef.type === "card") {
      const foundVisible = visibleCards.find((c) => c.id === selectedRef.id);
      if (foundVisible) return { type: "card", card: foundVisible };
      const rawCard = anchoredCards.find((c) => c.id === selectedRef.id);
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
      anchoredCards.find((c) => c.postId === selectedRef.id);
    return convertedCard ? { type: "card", card: convertedCard } : null;
  }, [selectedRef, visibleCards, anchoredCards, pendingPosts]);

  const mobileComposeDialogRef = useModalDialog({
    isOpen: !isDesktop && mobileComposeOpen,
    onClose: () => {
      setMobileComposeOpen(false);
      setComposeResetSignal((n) => n + 1);
    },
    lightDismiss: true,
  });

  const openNameDialog = useCallback(() => {
    setNameDialogSession((n) => n + 1);
    setNameDialogOpen(true);
  }, []);

  async function handleSaveName(nextName: string) {
    setDisplayName(nextName);
    setNameDialogOpen(false);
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
        setConnectionTimedOut(false);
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
          signingIdentity: deviceIdentity,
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
    [user, displayName, boardId, boardName, isOffline, deviceIdentity],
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
      const prevStatus = card.status;
      try {
        await updateCardStatus(boardId, card.id, nextStatus, isOffline, () => {
          setErrorMessage("Couldn't send that status change yet.");
        });
        setUndoStatusAction({ card, prevStatus });
        setToastMessage(
          nextStatus === "resolved"
            ? "Marked done."
            : nextStatus === "matched"
              ? "Marked matched."
              : "Reopened.",
        );
      } catch {
        setErrorMessage("Couldn't update that notice right now. Try again.");
      }
    },
    [boardId, isOffline],
  );

  const handleUndoStatus = useCallback(async () => {
    const pending = undoStatusAction;
    if (!pending) return;
    setUndoStatusAction(null);
    setToastMessage(null);
    try {
      await updateCardStatus(boardId, pending.card.id, pending.prevStatus, isOffline, () => {
        setErrorMessage("Couldn't undo that status change yet.");
      });
    } catch {
      setErrorMessage("Couldn't undo that change right now.");
    }
  }, [undoStatusAction, boardId, isOffline]);

  const togglePinToRound = useCallback((cardId: string) => {
    setPinnedRoundCardIds((prev) => {
      const next = new Set(prev);
      if (next.has(cardId)) {
        next.delete(cardId);
      } else {
        next.add(cardId);
      }
      return next;
    });
  }, []);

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

  const baseAttributedGraph = useMemo(
    () => (effectiveMap ? buildAttributedStreetGraph(effectiveMap) : null),
    [effectiveMap],
  );

  const attributedGraph = useMemo(() => {
    if (!effectiveMap || !baseAttributedGraph) return null;
    return applyHazardsToGraph(baseAttributedGraph, effectiveMap, placedCards).graph;
  }, [effectiveMap, baseAttributedGraph, placedCards]);

  const topology = useMemo(() => {
    if (!effectiveMap || !attributedGraph) return null;
    return analyzeTopology(attributedGraph, effectiveMap, placedCards);
  }, [effectiveMap, attributedGraph, placedCards]);

  const walkingStartNodeIdx = useMemo(() => {
    if (!attributedGraph || attributedGraph.nodes.length === 0) return 0;
    if (topology && topology.hubNodeIdx >= 0) return topology.hubNodeIdx;
    return findNearestGraphNode([0, 0], attributedGraph.nodes) ?? 0;
  }, [attributedGraph, topology]);

  const resolvedStreetLastHeardMs = useMemo(() => {
    const out = new Map<string, number>();
    if (!effectiveMap) return out;
    for (const street of effectiveMap.streets) {
      const byId = streetLastHeardMs.get(street.id) ?? 0;
      const byName = streetLastHeardMs.get(street.name.toLowerCase()) ?? 0;
      const latest = Math.max(byId, byName);
      if (latest > 0) {
        out.set(street.id, latest);
      }
    }
    return out;
  }, [effectiveMap, streetLastHeardMs]);

  const calibrationByFamily = useMemo(() => {
    const merged: Partial<Record<ModelFamily, CalibrationProfileDoc>> = {};
    const origins: Partial<Record<ModelFamily, CalibrationPatchOrigin>> = {};
    for (const profile of firestoreProfiles) {
      const cur = merged[profile.modelFamily];
      if (!cur || profile.version >= cur.version) {
        merged[profile.modelFamily] = profile;
        origins[profile.modelFamily] = "coordinator";
      }
    }
    for (const family of Object.keys(relayProfilesByFamily) as ModelFamily[]) {
      const relayProfile = relayProfilesByFamily[family];
      if (!relayProfile) continue;
      const cur = merged[relayProfile.modelFamily];
      if (!cur || relayProfile.version > cur.version) {
        merged[relayProfile.modelFamily] = relayProfile;
        origins[relayProfile.modelFamily] = "relay";
      }
    }
    return { merged, origins };
  }, [firestoreProfiles, relayProfilesByFamily]);

  const profilesList = useMemo(
    () =>
      Object.values(calibrationByFamily.merged).filter(
        (profile): profile is CalibrationProfileDoc => Boolean(profile),
      ),
    [calibrationByFamily],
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
    if (runtimeConfig.hazardRoutingEnabled && attributedGraph) {
      const hazRoute = computeHazardAwareRoute(
        fromPlacement,
        toPlacement,
        effectiveMap,
        attributedGraph,
        "foot",
      );
      if (hazRoute) {
        return {
          points: hazRoute.points,
          rawDistanceM: hazRoute.rawDistanceM,
          distanceM: hazRoute.distanceM,
          label:
            hazRoute.detourDeltaM >= 10
              ? `${hazRoute.label} (+${Math.round(hazRoute.detourDeltaM)} m detour)`
              : hazRoute.label,
          labelPos: hazRoute.labelPos,
          usedStreetGraph: hazRoute.reachable,
        };
      }
    }
    return computeMatchRoute(fromPlacement, toPlacement, effectiveMap, streetGraph);
  }, [
    effectiveMap,
    streetGraph,
    attributedGraph,
    runtimeConfig.hazardRoutingEnabled,
    selectedItem,
    selectedMatch,
    placementByCardId,
  ]);

  const handleZeroRadioImportCards = useCallback(
    async (importedCards: CardDoc[]) => {
      if (importedCards.length === 0) return;
      const heardNow = Date.now();
      setStreetLastHeardMs((prev) => {
        const next = new Map(prev);
        for (const c of importedCards) {
          const stKey = (c.street ?? "").trim().toLowerCase();
          if (stKey) {
            next.set(stKey, Math.max(next.get(stKey) ?? 0, c.statusUpdatedAt ?? c.clientCreatedAt, heardNow));
          }
        }
        return next;
      });
      if (!user) return;
      try {
        const res = await upsertZeroRadioCards({
          boardId,
          cards: importedCards,
          localUid: user.uid,
          localDisplayName: displayName || "Neighbor",
          existingCardsById: new Map(cards.map((c) => [c.id, c])),
          isOffline,
          onDeferredError: () => {
            setErrorMessage("Couldn't send imported notices when signal returned.");
          },
        });
        const total = res.insertedIds.length + res.updatedIds.length;
        if (total > 0) {
          setToastMessage(`Imported ${total} ${total === 1 ? "notice" : "notices"} without signal.`);
        }
      } catch {
        setErrorMessage("Couldn't save imported notices to this phone.");
      }
    },
    [user, boardId, displayName, cards, isOffline],
  );

  const handleZeroRadioImportCalibration = useCallback(
    async (profile: CalibrationProfileDoc) => {
      const sigState = await verifyCalibrationProfileSignature(profile);
      if (sigState !== "verified") return;
      setRelayProfilesByFamily((prev) => {
        const cur = prev[profile.modelFamily];
        if (cur && cur.version >= profile.version) return prev;
        return { ...prev, [profile.modelFamily]: profile };
      });
      if (!isOffline && user && profile.signerUid === user.uid) {
        await calibrationStore.saveProfile(boardId, profile).catch(() => {});
      }
      setToastMessage(`Imported safety rules v${profile.version} without signal.`);
    },
    [boardId, calibrationStore, isOffline, user],
  );

  const handleZeroRadioSortRequest = useCallback(
    async (request: RelaySortRequest): Promise<RelaySortResponse | null> => {
      if (!user || !deviceIdentity) return null;
      const validation = await validateIncomingSortRequest(
        request,
        boardId,
        ai.status === "available",
        runtimeConfig.zeroRadioSyncEnabled,
      );
      if (!validation.valid) return null;
      const result = await structureNoteOnDeviceOnly(
        request.rawText,
        request.knownStreets,
        calibrationByFamily.merged["gemini-nano"] ?? null,
      );
      if (result.status !== "structured") return null;
      return buildSignedSortResponse({
        request,
        drafts: result.items,
        modelVersion: result.modelVersion,
        latencyMs: result.latencyMs,
        sorterUid: user.uid,
        sorterName: displayName || "Neighbor",
        identity: deviceIdentity,
      });
    },
    [
      user,
      deviceIdentity,
      boardId,
      ai.status,
      runtimeConfig.zeroRadioSyncEnabled,
      calibrationByFamily.merged,
      displayName,
    ],
  );

  const handleZeroRadioSortResponse = useCallback(
    async (response: RelaySortResponse) => {
      const matchingPost = pendingPosts.find((p) => p.id === response.postId);
      if (matchingPost && deviceIdentity) {
        const check = await verifySignedSortResponse({
          response,
          post: matchingPost,
          boardId,
          authorKey: deviceIdentity.publicKeyBase64,
          knownStreets: boardMeta?.streetNames ?? [],
        });
        if (!check.accepted) {
          setErrorMessage(check.reason);
          return;
        }
      }
      setToastMessage(`Verified nearby sort reply from ${response.sorterName}.`);
    },
    [pendingPosts, deviceIdentity, boardId, boardMeta?.streetNames],
  );

  const lastSyncedLabel = useMemo(() => {
    if (lastSyncedAtMs === null) return null;
    return formatRelativeTime(lastSyncedAtMs, clockNowMs);
  }, [lastSyncedAtMs, clockNowMs]);

  const reviewTally = useMemo(() => {
    const visibleReviews: ReviewDoc[] = [];
    for (const card of visibleCards) {
      const r = reviewsByCardId.get(card.id);
      if (r) visibleReviews.push(r);
    }
    return computeReviewTally(visibleReviews);
  }, [visibleCards, reviewsByCardId]);

  const { litPorches, needHelpNow: criticalCount, canShare: sharingCount } = useMemo(
    () => computeBoardTally(anchoredCards),
    [anchoredCards],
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

  const openCarryHub = useCallback(() => {
    setDesktopComposing(false);
    setLedgerOpen(false);
    setCarrySoundCardId(null);
    setCarryInitialView("hub");
    setCarryOpen(true);
  }, []);

  const openSendCardBySound = useCallback((card: CardDoc) => {
    setDesktopComposing(false);
    setLedgerOpen(false);
    setSelectedRef(null);
    setCarrySoundCardId(card.id);
    setCarryInitialView("sound");
    setCarryInitialSoundRole("send");
    setCarryOpen(true);
  }, []);

  const openLedger = useCallback(() => {
    setDesktopComposing(false);
    setCarryOpen(false);
    setLedgerOpen(true);
  }, []);

  const composeProps = {
    boardName,
    knownStreets: boardMeta?.streetNames,
    cards: visibleCards,
    map: effectiveMap,
    displayName,
    onEditName: openNameDialog,
    onSaveName: handleSaveName,
    resetSignal: composeResetSignal,
    draftText,
    onDraftTextChange: setDraftText,
    onDeviceStatus: ai.status,
    photoOnDeviceStatus: ai.photoStatus,
    isOnline: navigatorOnline,
    simulatedOffline,
    demoMode,
    forceCloud: runtimeConfig.forceCloud,
    calibrationProfile: calibrationByFamily.merged["gemini-nano"] ?? null,
    conformalEnabled: runtimeConfig.conformalEnabled,
    onLatestConformalResult: (result: LatestNoteSignalPreview["result"] | null, rawText: string) => {
      if (!result) return;
      setLatestNotePreview({
        rawText,
        modelFamily: "gemini-nano",
        result,
      });
    },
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
    setCarryOpen(false);
    setLedgerOpen(false);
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
  }, [isDesktop]);

  const selectCard = useCallback((card: CardDoc) => {
    setDesktopComposing(false);
    setSelectedRef({ type: "card", id: card.id });
  }, []);

  const selectPending = useCallback((post: PostDoc) => {
    setDesktopComposing(false);
    setSelectedRef({ type: "pending", id: post.id });
  }, []);

  const handleStartSampleCompose = useCallback(() => {
    setDraftText(SAMPLE_DEMO_NOTE);
    handleStartCompose();
  }, [handleStartCompose]);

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

  const handleMarkMatchedPair = useCallback(
    async (needId: string, offerId: string) => {
      try {
        await Promise.all([
          updateCardStatus(boardId, needId, "matched", isOffline, () => {
            setErrorMessage("Couldn't save that match yet.");
          }),
          updateCardStatus(boardId, offerId, "matched", isOffline, () => {
            setErrorMessage("Couldn't save that match yet.");
          }),
        ]);
        setUndoStatusAction(null);
        setToastMessage("Marked pair as matched.");
      } catch {
        setErrorMessage("Couldn't mark those notices as matched right now.");
      }
    },
    [boardId, isOffline],
  );

  const carryCount = useMemo(
    () => visibleCards.filter((card) => card.status !== "resolved").length,
    [visibleCards],
  );

  const isolatedIslands = useMemo(
    () => topology?.isolatedIslands ?? [],
    [topology],
  );
  const headerIslands = useMemo(() => {
    const seen = new Set<string>();
    const picked: IsolatedIsland[] = [];
    for (const island of isolatedIslands) {
      const key = (island.streetNames[0] ?? "An area").trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(island);
      if (picked.length === 2) break;
    }
    return picked;
  }, [isolatedIslands]);
  const extraIslandCount = Math.max(0, isolatedIslands.length - headerIslands.length);

  const handleFocusIsland = useCallback((island: IsolatedIsland) => {
    setFocusedDeadlineIds(null);
    setFocusedIsland((prev) =>
      prev?.componentId === island.componentId ? null : island,
    );
    setDesktopComposing(false);
    setCarryOpen(false);
    setLedgerOpen(false);
    setSelectedRef(null);
  }, []);

  const handleClockSelectCard = useCallback((card: CardDoc) => {
    setFocusedDeadlineIds(null);
    setDesktopComposing(false);
    setCarryOpen(false);
    setLedgerOpen(false);
    setSelectedRef({ type: "card", id: card.id });
    setViewMode("map");
    setViewModeTouched(true);
  }, []);

  const handleClockSelectCluster = useCallback(
    (clusterCards: readonly CardDoc[]) => {
      if (clusterCards.length === 0) return;
      if (clusterCards.length === 1) {
        handleClockSelectCard(clusterCards[0]);
        return;
      }
      setFocusedIsland(null);
      setFocusedDeadlineIds(new Set(clusterCards.map((c) => c.id)));
      setFilter("all");
      setDesktopComposing(false);
      setCarryOpen(false);
      setLedgerOpen(false);
      setSelectedRef(null);
      if (!isDesktop) {
        setViewMode("list");
        setViewModeTouched(true);
      }
    },
    [handleClockSelectCard, isDesktop],
  );

  const isInitialEmptyLoading =
    boardLoading && visibleCards.length === 0 && pendingPosts.length === 0 && !boardError;

  const nightHeaderEl = (
    <header className="night-header">
      <div className="night-header__top">
        <button
          type="button"
          className="night-header__link night-header__place"
          aria-label={`${boardName} menu`}
          onClick={() => setBoardMenuOpen(true)}
        >
          {boardName} · Menu
        </button>
        <span className="night-header__eyebrow" aria-live="polite">
          {isOffline ? (
            ai.status === "available" ? (
              <>No signal · sorting <b>on this phone</b></>
            ) : "No signal · saving notes"
          ) : isConnecting || isInitialEmptyLoading ? (
            "Loading…"
          ) : lastSyncedLabel ? `Updated ${lastSyncedLabel}` : "Up to date"}
        </span>
      </div>
      <h1 className="night-header__title">{isInitialEmptyLoading ? boardName : porchHeadline}</h1>
      <div className="night-header__status">
        {isInitialEmptyLoading ? (
          <span>Loading {boardName}…</span>
        ) : (
          <>
            <b>{criticalCount} {criticalCount === 1 ? "needs" : "need"} help now.</b>
            {" "}{sharingCount} {sharingCount === 1 ? "neighbor" : "neighbors"} can share.
          </>
        )}
        {headerIslands.map((island, idx) => {
          const street = island.streetNames[0] ?? "An area";
          const isLastWithExtra = idx === headerIslands.length - 1 && extraIslandCount > 0;
          return (
            <span key={island.componentId}>
              {" "}
              <button
                type="button"
                className="island-link"
                aria-pressed={focusedIsland?.componentId === island.componentId}
                onClick={() => handleFocusIsland(island)}
              >
                {street} is cut off
              </button>
              {isLastWithExtra ? "" : "."}
            </span>
          );
        })}
        {extraIslandCount > 0 && (
          <>
            {", and "}
            {extraIslandCount} {extraIslandCount === 1 ? "more place" : "more places"} cut off.
          </>
        )}
        {unplacedCount > 0 && (
          <>
            {" "}
            <button type="button" className="night-header__inline-link" onClick={handleJumpToUnplaced}>
              {unplacedCount} {unplacedCount === 1 ? "post" : "posts"} off the map
            </button>
          </>
        )}
      </div>
      <ClockStrip
        cards={visibleCards}
        nowMs={clockNowMs}
        onSelectCard={handleClockSelectCard}
        onSelectCluster={handleClockSelectCluster}
      />
    </header>
  );

  if (isHomeMode) {
    return <HomeScreen isOnline={navigatorOnline && !simulatedOffline} />;
  }

  if (isCreateMode) {
    return (
      <Suspense fallback={<div className="loading-state">Loading board builder…</div>}>
        <CreateBoard
          isOnline={navigatorOnline && !simulatedOffline}
          authorUid={user?.uid ?? null}
          returnBoardId={returnBoardId}
        />
      </Suspense>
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
              pendingCount={unsentPendingCount}
              errorMessage={errorMessage}
              onDismissError={() => setErrorMessage(null)}
            />
            <main id="main-board" tabIndex={-1} className="night-map-stage">
              <NightMap
                boardName={boardName}
                map={effectiveMap}
                radiusM={boardMeta?.radiusM ?? null}
                placedCards={placedCards}
                selectedCardId={selectedItem?.type === "card" ? selectedItem.card.id : null}
                dimmedCardIds={dimmedCardIds}
                hoveredCardId={hoveredCardId}
                onHoverCard={setHoveredCardId}
                activeRoute={activeRoute}
                hazardGraph={attributedGraph}
                topology={topology}
                focusedIsland={focusedIsland}
                streetLastHeardMs={resolvedStreetLastHeardMs}
                nowMs={clockNowMs}
                hideKey={showingList}
                walkingTour={activeWalkingTour}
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
            </main>
          </div>

          <aside id="board-list-view" tabIndex={-1} className="map-desktop-right" aria-label="Notices and compose">
            <div className="map-desktop-right__top">
              {desktopComposing || carryOpen || ledgerOpen ? (
                <button
                  type="button"
                  className="btn-text"
                  onClick={() => {
                    if (desktopComposing) {
                      setComposeResetSignal((n) => n + 1);
                    }
                    setDesktopComposing(false);
                    setCarryOpen(false);
                    setCarrySoundCardId(null);
                    setLedgerOpen(false);
                  }}
                >
                  Back to notices
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleStartCompose}
                  >
                    {desktopComposeBtnLabel}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={openCarryHub}
                  >
                    {isInitialEmptyLoading ? "Carry" : `Carry · ${carryCount}`}
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn-text desktop-ledger-btn"
                onClick={openLedger}
              >
                Ledger
              </button>
            </div>

            <div className="map-desktop-right__body">
              {keepDesktopComposeMounted && (
                <div hidden={!desktopComposing}>
                  <ComposeFlow {...composeProps} onStepChange={setComposeStep} />
                </div>
              )}

              {!desktopComposing && carryOpen && (
                <Suspense fallback={null}>
                  <CarryPanel
                    isOpen={carryOpen}
                    inline
                    initialView={carryInitialView}
                    initialSoundRole={carryInitialSoundRole}
                    initialSoundCardId={carrySoundCardId}
                    boardName={boardName}
                    boardId={boardId}
                    streetNames={boardMeta?.streetNames ?? []}
                    cards={visibleCards}
                    placedCards={placedCards}
                    map={effectiveMap}
                    graph={attributedGraph}
                    topology={topology}
                    startNodeIdx={walkingStartNodeIdx}
                    streetLastHeardMs={resolvedStreetLastHeardMs}
                    pinnedCardIds={pinnedRoundCardIds}
                    onTogglePinCard={togglePinToRound}
                    onTourComputed={setActiveWalkingTour}
                    calibrationProfile={
                      calibrationByFamily.merged["gemini-nano"] ?? profilesList[0] ?? null
                    }
                    signingIdentity={deviceIdentity}
                    hasMap={Boolean(effectiveMap && attributedGraph)}
                    onSelectCardId={(cardId) => {
                      const card = visibleCards.find((c) => c.id === cardId);
                      if (card) selectCard(card);
                    }}
                    onImportedCards={(imported) => void handleZeroRadioImportCards(imported)}
                    onImportedCalibration={(profile) => void handleZeroRadioImportCalibration(profile)}
                    onSortRequestReceived={handleZeroRadioSortRequest}
                    onSortResponseReceived={(response) => void handleZeroRadioSortResponse(response)}
                    onClose={() => {
                      setCarrySoundCardId(null);
                      setCarryOpen(false);
                    }}
                  />
                </Suspense>
              )}

              {!desktopComposing && !carryOpen && ledgerOpen && (
                <Suspense fallback={null}>
                  <CalibrationPanel
                    isOpen={ledgerOpen}
                    inline
                    onClose={() => setLedgerOpen(false)}
                    profiles={profilesList}
                    activeModelFamily="gemini-nano"
                    patchOriginByFamily={calibrationByFamily.origins}
                    latestNotePreview={latestNotePreview}
                    brief={latestBrief}
                    matches={boardMatches}
                    cards={visibleCards}
                    placedCards={placedCards}
                    map={effectiveMap}
                    graph={attributedGraph}
                    reviewsByCardId={reviewsByCardId}
                    isOffline={isOffline}
                    isGeneratingBrief={isGeneratingBrief}
                    briefError={briefError}
                    onGenerateBrief={handleGenerateBrief}
                    onSelectCard={(card) => {
                      setLedgerOpen(false);
                      selectCard(card);
                    }}
                    onAcceptMatch={handleAcceptMatch}
                    onDismissMatch={handleDismissMatch}
                    onMarkMatchedPair={handleMarkMatchedPair}
                    topology={topology}
                    deviceKeyFingerprint={deviceIdentity?.publicKeyBase64.slice(0, 12) ?? null}
                    nowMs={clockNowMs}
                  />
                </Suspense>
              )}

              {!desktopComposing && !carryOpen && !ledgerOpen && (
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
                    isPinnedToRound={
                      selectedItem.type === "card"
                        ? pinnedRoundCardIds.has(selectedItem.card.id)
                        : false
                    }
                    onTogglePinToRound={togglePinToRound}
                    onSelectCard={selectCard}
                    onUpdateStatus={handleUpdateStatus}
                    onAcceptReview={handleAcceptReview}
                    onDismissReview={handleDismissReview}
                    onSendBySound={openSendCardBySound}
                    onClose={() => setSelectedRef(null)}
                  />
                ) : (
                  <>
                    {showOfflineSetupBanner && (
                      <OfflineAiStatus
                        ai={ai}
                        size="banner"
                        onDismiss={handleDismissOfflineBanner}
                      />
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
                    hoveredCardId={hoveredCardId}
                    onHoverCard={setHoveredCardId}
                    onSelectCard={selectCard}
                    onSelectPending={selectPending}
                    currentUid={user?.uid ?? null}
                    focusedIsland={focusedIsland}
                    onClearFocusedIsland={() => setFocusedIsland(null)}
                    focusedDeadlineIds={focusedDeadlineIds}
                    onClearFocusedDeadlines={() => setFocusedDeadlineIds(null)}
                    showDemoIntro={showDemoIntro}
                    onDismissDemoIntro={handleDismissDemoIntro}
                    onPostSampleNote={handleStartSampleCompose}
                    onStartCompose={handleStartCompose}
                    loading={boardLoading}
                    errorMessage={boardError}
                    nowMs={clockNowMs}
                    onRetry={() => {
                      setBoardLoading(true);
                      setBoardError(null);
                      setSubscriptionEpoch((n) => n + 1);
                    }}
                  />
                  </>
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
            pendingCount={unsentPendingCount}
            errorMessage={errorMessage}
            onDismissError={() => setErrorMessage(null)}
          />

          <main id="main-board" tabIndex={-1} className="night-map-stage">
            <div className="mobile-map-toggle-bar">
              <button
                type="button"
                className="btn-text mobile-map-toggle-btn"
                aria-expanded={!showingList}
                onClick={() => switchView(showingList ? "map" : "list")}
              >
                {showingList ? "Show map" : "Hide map"}
              </button>
            </div>
            {/* The map stays mounted above the list in its own band; Hide map collapses it cleanly. */}
            <div className="map-layer" inert={showingList} aria-hidden={showingList || undefined}>
              <NightMap
                boardName={boardName}
                map={effectiveMap}
                radiusM={boardMeta?.radiusM ?? null}
                placedCards={placedCards}
                selectedCardId={
                  !showingList && selectedItem?.type === "card" ? selectedItem.card.id : null
                }
                dimmedCardIds={dimmedCardIds}
                activeRoute={showingList ? null : activeRoute}
                hazardGraph={attributedGraph}
                topology={topology}
                focusedIsland={focusedIsland}
                streetLastHeardMs={resolvedStreetLastHeardMs}
                nowMs={clockNowMs}
                hideKey={showingList}
                walkingTour={activeWalkingTour}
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
                  isPinnedToRound={pinnedRoundCardIds.has(selectedSheetContext.card.id)}
                  onTogglePinToRound={togglePinToRound}
                  onSelectCard={selectCard}
                  onUpdateStatus={handleUpdateStatus}
                  onAcceptReview={handleAcceptReview}
                  onDismissReview={handleDismissReview}
                  onSendBySound={openSendCardBySound}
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
                {showOfflineSetupBanner && (
                  <OfflineAiStatus
                    ai={ai}
                    size="banner"
                    onDismiss={handleDismissOfflineBanner}
                  />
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
                  focusedIsland={focusedIsland}
                  onClearFocusedIsland={() => setFocusedIsland(null)}
                  focusedDeadlineIds={focusedDeadlineIds}
                  onClearFocusedDeadlines={() => setFocusedDeadlineIds(null)}
                  showDemoIntro={showDemoIntro}
                  onDismissDemoIntro={handleDismissDemoIntro}
                  onPostSampleNote={handleStartSampleCompose}
                  onStartCompose={handleStartCompose}
                  loading={boardLoading}
                  errorMessage={boardError}
                  nowMs={clockNowMs}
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
            <div className="dock--split">
              <button
                type="button"
                className="btn-night-post"
                onClick={handleStartCompose}
              >
                <span>Post a note</span>
                <small>works without signal</small>
              </button>
              <button
                type="button"
                className="carry-btn"
                onClick={openCarryHub}
              >
                <span>{isInitialEmptyLoading ? "Carry" : `Carry · ${carryCount}`}</span>
                <small>walk or share</small>
              </button>
            </div>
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
            isConnecting={isConnecting}
            isLoading={boardLoading}
            simulatedOffline={simulatedOffline}
            carryCount={carryCount}
            onOpenCarry={openCarryHub}
            onOpenLedger={openLedger}
            onOpenMenu={() => setBoardMenuOpen(true)}
          />

          <StatusBanners
            isOffline={isOffline}
            simulatedOffline={simulatedOffline}
            pendingCount={unsentPendingCount}
            errorMessage={errorMessage}
            onDismissError={() => setErrorMessage(null)}
          />

          <main id="main-board" tabIndex={-1} className="app-main">
            {brief && <BriefBar lead={brief.lead} text={brief.text} />}
            {showOfflineSetupBanner && (
              <OfflineAiStatus
                ai={ai}
                size="banner"
                onDismiss={handleDismissOfflineBanner}
              />
            )}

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
                focusedIsland={focusedIsland}
                onClearFocusedIsland={() => setFocusedIsland(null)}
                focusedDeadlineIds={focusedDeadlineIds}
                onClearFocusedDeadlines={() => setFocusedDeadlineIds(null)}
                showDemoIntro={showDemoIntro}
                onDismissDemoIntro={handleDismissDemoIntro}
                onPostSampleNote={handleStartSampleCompose}
                onStartCompose={handleStartCompose}
                loading={boardLoading}
                errorMessage={boardError}
                nowMs={clockNowMs}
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
                      isPinnedToRound={
                        selectedItem.type === "card"
                          ? pinnedRoundCardIds.has(selectedItem.card.id)
                          : false
                      }
                      onTogglePinToRound={togglePinToRound}
                      onSelectCard={selectCard}
                      onUpdateStatus={handleUpdateStatus}
                      onAcceptReview={handleAcceptReview}
                      onDismissReview={handleDismissReview}
                      onSendBySound={openSendCardBySound}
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
              <div className="dock--split">
                <button
                  type="button"
                  className="btn-night-post"
                  onClick={handleStartCompose}
                >
                  <span>Post a note</span>
                  <small>works without signal</small>
                </button>
                <button
                  type="button"
                  className="carry-btn"
                  onClick={openCarryHub}
                >
                  <span>Carry · {carryCount}</span>
                  <small>walk or share</small>
                </button>
              </div>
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
                onClick={() => {
                  setMobileComposeOpen(false);
                  setComposeResetSignal((n) => n + 1);
                }}
              >
                Cancel
              </button>
            </div>
            <div className="dialog-body">
              <ComposeFlow
                {...composeProps}
                onCancelMobile={() => {
                  setMobileComposeOpen(false);
                  setComposeResetSignal((n) => n + 1);
                }}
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
                  isPinnedToRound={
                    selectedItem.type === "card"
                      ? pinnedRoundCardIds.has(selectedItem.card.id)
                      : false
                  }
                  onTogglePinToRound={togglePinToRound}
                  onSelectCard={selectCard}
                  onUpdateStatus={handleUpdateStatus}
                  onAcceptReview={handleAcceptReview}
                  onDismissReview={handleDismissReview}
                  onSendBySound={openSendCardBySound}
                  onClose={() => setSelectedRef(null)}
                  headingId={mobileDetailTitleId}
                />
              )}
            </div>
          </dialog>
        </>
      )}

      {toastMessage && (
        <div
          className={undoStatusAction ? "toast-bar toast-bar--undo" : "toast-bar"}
          role="status"
          aria-live="polite"
        >
          <span>{toastMessage}</span>
          {undoStatusAction && (
            <button
              type="button"
              className="toast-bar__undo"
              onClick={() => void handleUndoStatus()}
            >
              Undo
            </button>
          )}
        </div>
      )}

      <BoardMenuDialog
        isOpen={boardMenuOpen}
        boardName={boardName}
        displayName={displayName}
        themeOverride={activeThemeOverride}
        lockedByUrl={lockedByUrl}
        demoMode={demoMode}
        simulatedOffline={simulatedOffline}
        ai={ai}
        onClose={() => setBoardMenuOpen(false)}
        onOpenBoards={() => setBoardsDialogOpen(true)}
        onOpenLedger={openLedger}
        onOpenYourName={openNameDialog}
        onChangeTheme={setThemeOverride}
        onToggleSimulatedOffline={() => void handleToggleSimulatedOffline()}
      />

      <FirstRunDialog
        key={nameDialogSession}
        isOpen={nameDialogOpen}
        isFirstRun={false}
        continueToCompose={false}
        initialName={displayName}
        ai={ai}
        onSave={(nextName) => void handleSaveName(nextName)}
        onClose={() => setNameDialogOpen(false)}
      />

      <BoardSwitcherDialog
        isOpen={boardsDialogOpen}
        boardId={boardId}
        boardName={boardName}
        onClose={() => setBoardsDialogOpen(false)}
      />

      {!isMapDesktopShell && (
        <>
          {carryOpen && (
            <Suspense fallback={null}>
              <CarryPanel
                isOpen={carryOpen}
                initialView={carryInitialView}
                initialSoundRole={carryInitialSoundRole}
                initialSoundCardId={carrySoundCardId}
                boardName={boardName}
                boardId={boardId}
                streetNames={boardMeta?.streetNames ?? []}
                cards={visibleCards}
                placedCards={placedCards}
                map={effectiveMap}
                graph={attributedGraph}
                topology={topology}
                startNodeIdx={walkingStartNodeIdx}
                streetLastHeardMs={resolvedStreetLastHeardMs}
                pinnedCardIds={pinnedRoundCardIds}
                onTogglePinCard={togglePinToRound}
                onTourComputed={setActiveWalkingTour}
                calibrationProfile={
                  calibrationByFamily.merged["gemini-nano"] ?? profilesList[0] ?? null
                }
                signingIdentity={deviceIdentity}
                hasMap={Boolean(effectiveMap && attributedGraph)}
                onSelectCardId={(cardId) => {
                  const card = visibleCards.find((c) => c.id === cardId);
                  if (card) {
                    setCarryOpen(false);
                    selectCard(card);
                  }
                }}
                onImportedCards={(imported) => void handleZeroRadioImportCards(imported)}
                onImportedCalibration={(profile) => void handleZeroRadioImportCalibration(profile)}
                onSortRequestReceived={handleZeroRadioSortRequest}
                onSortResponseReceived={(response) => void handleZeroRadioSortResponse(response)}
                onClose={() => {
                  setCarrySoundCardId(null);
                  setCarryOpen(false);
                }}
              />
            </Suspense>
          )}

          {ledgerOpen && (
            <Suspense fallback={null}>
              <CalibrationPanel
                isOpen={ledgerOpen}
                onClose={() => setLedgerOpen(false)}
                profiles={profilesList}
                activeModelFamily="gemini-nano"
                patchOriginByFamily={calibrationByFamily.origins}
                latestNotePreview={latestNotePreview}
                brief={latestBrief}
                matches={boardMatches}
                cards={visibleCards}
                placedCards={placedCards}
                map={effectiveMap}
                graph={attributedGraph}
                reviewsByCardId={reviewsByCardId}
                isOffline={isOffline}
                isGeneratingBrief={isGeneratingBrief}
                briefError={briefError}
                onGenerateBrief={handleGenerateBrief}
                onSelectCard={(card) => {
                  setLedgerOpen(false);
                  selectCard(card);
                }}
                onAcceptMatch={handleAcceptMatch}
                onDismissMatch={handleDismissMatch}
                onMarkMatchedPair={handleMarkMatchedPair}
                topology={topology}
                deviceKeyFingerprint={deviceIdentity?.publicKeyBase64.slice(0, 12) ?? null}
                nowMs={clockNowMs}
              />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}
