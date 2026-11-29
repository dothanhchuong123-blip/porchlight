import CryptoKit
import Foundation
import Observation
import os
import FirebaseFirestore

@MainActor
@Observable
final class AppStore {
    let authService: AuthService
    let networkMonitor: NetworkMonitor
    private let repository: BoardRepository
    let structurer: NoteStructurer
    let signer: CardSigner
    let relayService: RelayService
    let mergeAdvisor: MergeAdvisor
    let remoteConfig: RemoteConfigService
    private let pendingQueue: PendingQueueService
    private let logger = Logger(subsystem: "com.porchlight.app", category: "AppStore")

    private var boardMetaListener: ListenerRegistration?
    private var cardsListener: ListenerRegistration?
    private var postsListener: ListenerRegistration?
    private var calibrationListener: ListenerRegistration?
    private var briefListener: ListenerRegistration?
    private var matchesListener: ListenerRegistration?
    private var reviewsListener: ListenerRegistration?
    private var loadWatchdogTask: Task<Void, Never>?
    private var started = false
    private var dismissedSuggestionIds: Set<String> = []
    private var pendingMergeCardIds: Set<String> = []
    private let demoClockAnchorMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)

    private(set) var boardMeta: BoardMeta
    private(set) var cards: [CardDoc] = []
    private(set) var posts: [PostDoc] = []
    private(set) var latestBrief: BriefDoc? = nil
    private(set) var boardMatches: [MatchDoc] = []
    private(set) var reviewsByCardId: [String: ReviewDoc] = [:]
    private(set) var isLoadingBoard: Bool = true
    private(set) var isFromCache: Bool = false
    private(set) var boardLoadError: String? = nil
    private(set) var onDeviceStatus: OnDeviceStatus = .unavailable
    private(set) var appleIntelligenceAvailability: AppleIntelligenceAvailability = .deviceUnsupported
    private(set) var availabilityDetail: String = ""
    private(set) var mergeSuggestions: [MergeSuggestion] = []
    private(set) var isCheckingMerges: Bool = false
    private(set) var lastMergeSource: AiSource?
    private(set) var mergeNote: String?
    private(set) var calibrationProfilesByFamily: [ModelFamily: CalibrationProfileDoc] = [:]
    private(set) var calibrationOriginByFamily: [ModelFamily: CalibrationPatchOrigin] = [:]
    private(set) var latestNoteSignalPreview: LatestNoteSignalPreview? = nil
    private(set) var neighborhoodMap: DecodedNeighborhoodMap? = nil
    private(set) var isLoadingMap: Bool = true
    private(set) var streetLastHeardMs: [String: Int64] = [:]
    private var baseAttributedGraph: AttributedStreetGraph? = nil
    private(set) var placedHazardCards: [PlacedHazardCard] = []
    private(set) var attributedStreetGraph: AttributedStreetGraph? = nil
    private(set) var topologyAnalysis: TopologyAnalysis? = nil

    var simulatedOffline: Bool = false
    var demoForceNoModel: Bool = false
    var activeFilter: BoardFilter = .all
    var pinnedRoundCardIds: Set<String> = []
    var focusedIsland: IsolatedIsland? = nil
    var focusedDeadlineIds: Set<String>? = nil
    var activeWalkingTour: OrienteeringResult? = nil
    var errorMessage: String?

    #if DEBUG
    var demoPendingScreen: DemoLaunchScreen? = nil
    var demoComposeInitialDraft: String = ""
    var demoInitialSoundProfile: AcousticProfile? = nil
    var demoDismissIntro: Bool = false
    private var appliedDemoLaunchConfig = false
    #endif

    var calibrationProfilesList: [CalibrationProfileDoc] {
        calibrationProfilesByFamily.values.sorted { $0.modelFamily.rawValue < $1.modelFamily.rawValue }
    }

    private func recomputeMapPhysics(rebuildBaseGraph: Bool) {
        guard let map = neighborhoodMap else {
            baseAttributedGraph = nil
            placedHazardCards = []
            attributedStreetGraph = nil
            topologyAnalysis = nil
            return
        }
        if rebuildBaseGraph || baseAttributedGraph == nil {
            baseAttributedGraph = HazardGraph.buildAttributedStreetGraph(map: map)
        }
        let placed = cards.map { card in
            PlacedHazardCard(card: card, placement: HazardGraph.placeCard(card, map: map))
        }
        placedHazardCards = placed
        if let base = baseAttributedGraph {
            let applied = HazardGraph.applyHazardsToGraph(baseGraph: base, map: map, placedCards: placed).graph
            attributedStreetGraph = applied
            topologyAnalysis = HazardGraph.analyzeTopology(graph: applied, map: map, placedCards: placed)
        } else {
            attributedStreetGraph = nil
            topologyAnalysis = nil
        }
    }

    var walkingRoundStartNodeIdx: Int {
        guard let graph = attributedStreetGraph, !graph.nodes.isEmpty else { return 0 }
        if let hub = topologyAnalysis?.hubNodeIdx, hub >= 0 {
            return hub
        }
        return 0
    }

    var isEffectivelyOffline: Bool {
        simulatedOffline || !networkMonitor.isOnline
    }

    var effectiveOnDeviceStatus: OnDeviceStatus {
        demoForceNoModel ? .unavailable : onDeviceStatus
    }

    var effectiveAppleIntelligenceAvailability: AppleIntelligenceAvailability {
        demoForceNoModel ? .deviceUnsupported : appleIntelligenceAvailability
    }

    /// Truthful top status line per brief section 2.
    var topStatusLine: String {
        switch (isEffectivelyOffline, effectiveOnDeviceStatus == .available) {
        case (true, true):
            return "No signal · sorting on this phone"
        case (true, false):
            return "No signal"
        case (false, true):
            return "This phone is ready to sort notes"
        case (false, false):
            return "The cloud can sort notes"
        }
    }

    var pendingPosts: [PostDoc] {
        posts
            .filter { $0.aiSource == .pending }
            .sorted { $0.clientCreatedAt > $1.clientCreatedAt }
    }

    var filteredCards: [CardDoc] {
        let sorted = DisplayHelpers.sortCards(cards)
        let islandIds = focusedIsland.map { Set($0.cardIds) }
        return sorted.filter { card in
            if let islandIds, !islandIds.contains(card.id) {
                return false
            }
            if let deadlineIds = focusedDeadlineIds, !deadlineIds.contains(card.id) {
                return false
            }
            switch activeFilter {
            case .all:
                return true
            case .need:
                return card.kind == .need
            case .offer:
                return card.kind == .offer
            case .info:
                return card.kind == .info
            case .critical:
                return card.urgency == .critical
            }
        }
    }

    var filterCounts: [BoardFilter: Int] {
        [
            .all: cards.count,
            .need: cards.filter { $0.kind == .need }.count,
            .offer: cards.filter { $0.kind == .offer }.count,
            .info: cards.filter { $0.kind == .info }.count,
            .critical: cards.filter { $0.urgency == .critical }.count,
        ]
    }

    func togglePinToRound(_ cardId: String) {
        if pinnedRoundCardIds.contains(cardId) {
            pinnedRoundCardIds.remove(cardId)
        } else {
            pinnedRoundCardIds.insert(cardId)
        }
    }

    init() {
        let auth = AuthService()
        let monitor = NetworkMonitor()
        let signer = CardSigner()
        let repo = BoardRepository(signer: signer)
        let structurer = NoteStructurer()
        self.authService = auth
        self.networkMonitor = monitor
        self.signer = signer
        self.repository = repo
        self.structurer = structurer
        self.relayService = RelayService()
        self.mergeAdvisor = MergeAdvisor()
        self.remoteConfig = RemoteConfigService()
        self.pendingQueue = PendingQueueService(repository: repo, structurer: structurer)
        self.boardMeta = BoardMeta.empty(boardId: auth.boardId)
    }

    func start() {
        guard !started else { return }
        started = true
        networkMonitor.start()
        remoteConfig.start()
        refreshOnDeviceAvailability()
        #if DEBUG
        if applyDemoLaunchConfigIfNeeded() {
            return
        }
        #endif
        if authService.uid != nil || isEffectivelyOffline {
            subscribeToActiveBoard()
        }
        authService.start(
            onUserReady: { [weak self] _ in
                guard let self else { return }
                if self.cardsListener == nil || self.boardLoadError != nil || self.cards.isEmpty {
                    self.subscribeToActiveBoard()
                }
                self.triggerPendingQueueIfReady()
            },
            onAuthError: { [weak self] errorMessage in
                guard let self else { return }
                guard !self.isEffectivelyOffline, self.cards.isEmpty else { return }
                self.loadWatchdogTask?.cancel()
                self.isLoadingBoard = false
                self.boardLoadError = DisplayHelpers.classifyBoardLoadError(errorMessage)
            }
        )
    }

    #if DEBUG
    @discardableResult
    private func applyDemoLaunchConfigIfNeeded() -> Bool {
        guard !appliedDemoLaunchConfig else { return false }
        appliedDemoLaunchConfig = true
        guard let config = DemoLaunchConfig.currentFromProcessInfo() else { return false }

        authService.applyDemoIdentity(name: config.name, boardId: config.boardId)
        authService.setHasChosenBoard(true)   // recordings and UI tests go straight to the board
        if let noModel = config.noModel {
            demoForceNoModel = noModel
        }
        if let offline = config.offline {
            simulatedOffline = offline
        }
        demoDismissIntro = config.dismissIntro
        if let composeNote = config.composeNote {
            demoComposeInitialDraft = composeNote
        } else if config.screen == .compose, let pendingNote = config.pendingNote {
            demoComposeInitialDraft = pendingNote
        }
        if let soundProfile = config.soundProfile {
            demoInitialSoundProfile = soundProfile
        }
        demoPendingScreen = config.screen

        let targetOffline = config.offline == true
        let pendingText = config.pendingNote

        Task { @MainActor [weak self] in
            guard let self else { return }
            if let offline = config.offline {
                await self.repository.setNetworkEnabled(!offline)
            }
            if self.authService.uid != nil || self.isEffectivelyOffline {
                self.subscribeToActiveBoard()
            }
            self.authService.start(
                onUserReady: { [weak self] _ in
                    guard let self else { return }
                    if self.cardsListener == nil || self.boardLoadError != nil || self.cards.isEmpty {
                        self.subscribeToActiveBoard()
                    }
                    self.triggerPendingQueueIfReady()
                },
                onAuthError: { [weak self] errorMessage in
                    guard let self else { return }
                    guard !self.isEffectivelyOffline, self.cards.isEmpty else { return }
                    self.loadWatchdogTask?.cancel()
                    self.isLoadingBoard = false
                    self.boardLoadError = DisplayHelpers.classifyBoardLoadError(errorMessage)
                }
            )
            if let pendingText {
                let authorUid = await self.resolveAuthorUid() ?? self.authService.clientId
                let authorName = self.authService.displayName.isEmpty ? "Neighbor" : self.authService.displayName
                _ = try? await self.repository.createPendingPost(
                    boardId: self.authService.boardId,
                    rawText: pendingText,
                    authorUid: authorUid,
                    authorName: authorName,
                    routeCode: targetOffline ? .simulatedOfflineQueued : .offlineQueued,
                    routeReason: "Queued via demo setup",
                    fallbackReason: nil,
                    isOffline: self.isEffectivelyOffline
                )
            }
        }
        return true
    }
    #endif

    func retryBoardConnection() {
        boardLoadError = nil
        isLoadingBoard = true
        if authService.uid == nil && !isEffectivelyOffline {
            Task {
                await authService.signInAnonymouslyIfNeeded()
                if let authErr = authService.authError, self.authService.uid == nil {
                    self.isLoadingBoard = false
                    self.boardLoadError = DisplayHelpers.classifyBoardLoadError(authErr)
                } else {
                    self.subscribeToActiveBoard()
                }
            }
        } else {
            subscribeToActiveBoard()
        }
    }

    func refreshOnDeviceAvailability() {
        onDeviceStatus = structurer.currentOnDeviceStatus()
        appleIntelligenceAvailability = structurer.appleIntelligenceAvailability()
        availabilityDetail = structurer.availabilityDescription()
        logger.info("SystemLanguageModel.default.availability = \(self.availabilityDetail, privacy: .public)")
    }

    func handleIncomingURL(_ url: URL) {
        guard url.scheme?.lowercased() == "porchlight" else { return }
        // Accept porchlight://board/<id>
        let host = url.host?.lowercased()
        let parts = url.pathComponents.filter { $0 != "/" }
        if host == "board", let rawBoard = parts.first {
            openBoardFromHome(rawBoard)
        } else if let rawBoard = host, !rawBoard.isEmpty, rawBoard != "board" {
            openBoardFromHome(rawBoard)
        }
    }

    func completeFirstRun(displayName: String, boardId: String) async {
        let cleanedBoard = DisplayHelpers.sanitizeBoardId(boardId)
        let boardChanged = cleanedBoard != authService.boardId
        _ = await authService.saveIdentity(
            rawName: displayName,
            rawBoardId: cleanedBoard,
            isOffline: isEffectivelyOffline
        )
        if boardChanged || cardsListener == nil {
            subscribeToActiveBoard()
        }
    }

    // MARK: Home

    /// Open a board picked on Home (a joined code or the demo) and remember that a board was chosen.
    func openBoardFromHome(_ rawBoardId: String) {
        let cleaned = DisplayHelpers.sanitizeBoardId(rawBoardId)
        if cleaned != authService.boardId {
            switchBoard(cleaned)
        } else if cardsListener == nil {
            subscribeToActiveBoard()
        }
        authService.setHasChosenBoard(true)
    }

    /// Back to Home from the board menu. The current board stays cached for offline use.
    func goHome() {
        authService.setHasChosenBoard(false)
    }

    /// Whether a board exists. `nil` when offline or the read fails, so a board joined before still opens.
    func boardExists(_ rawBoardId: String) async -> Bool? {
        guard !isEffectivelyOffline else { return nil }
        let cleaned = DisplayHelpers.sanitizeBoardId(rawBoardId)
        do {
            let snap = try await Firestore.firestore().collection("boards").document(cleaned).getDocument(source: .server)
            return snap.exists
        } catch {
            return nil
        }
    }

    func switchBoard(_ rawBoardId: String) {
        let cleaned = DisplayHelpers.sanitizeBoardId(rawBoardId)
        guard cleaned != authService.boardId else { return }
        let wasRelaying = relayService.isRunning
        if wasRelaying {
            relayService.stop()
        }
        mergeSuggestions = []
        lastMergeSource = nil
        mergeNote = nil
        dismissedSuggestionIds = []
        pendingMergeCardIds = []
        authService.setBoardId(cleaned)
        subscribeToActiveBoard()
        if wasRelaying {
            startRelay()
        }
    }

    func createAndSwitchToBoard(
        boardId: String,
        name: String,
        area: String,
        center: MapLatLng,
        processed: ProcessOverpassResult
    ) async -> Bool {
        guard let uid = await resolveAuthorUid() else {
            errorMessage = "Sign-in is not ready yet. Connect briefly or try again."
            return false
        }
        do {
            try await repository.createMapBoard(
                boardId: boardId,
                name: name,
                area: area,
                center: center,
                processed: processed,
                uid: uid
            )
            authService.setBoardId(boardId)
            subscribeToActiveBoard()
            authService.setHasChosenBoard(true)
            return true
        } catch {
            errorMessage = "Could not save board: \(error.localizedDescription)"
            return false
        }
    }

    func subscribeToActiveBoard() {
        boardMetaListener?.remove()
        cardsListener?.remove()
        postsListener?.remove()
        calibrationListener?.remove()
        briefListener?.remove()
        matchesListener?.remove()
        reviewsListener?.remove()
        loadWatchdogTask?.cancel()

        let boardId = authService.boardId
        boardMeta = BoardMeta.empty(boardId: boardId)
        cards = []
        posts = []
        latestBrief = nil
        boardMatches = []
        reviewsByCardId = [:]
        calibrationProfilesByFamily = [:]
        calibrationOriginByFamily = [:]
        neighborhoodMap = nil
        isLoadingMap = true
        recomputeMapPhysics(rebuildBaseGraph: true)
        streetLastHeardMs = [:]
        isLoadingBoard = true
        boardLoadError = nil
        errorMessage = nil

        if !isEffectivelyOffline {
            loadWatchdogTask = Task { [weak self] in
                try? await Task.sleep(for: .seconds(12))
                guard !Task.isCancelled, let self else { return }
                if self.isLoadingBoard && self.cards.isEmpty && self.boardLoadError == nil {
                    self.isLoadingBoard = false
                    if let authErr = self.authService.authError {
                        self.boardLoadError = DisplayHelpers.classifyBoardLoadError(authErr)
                    } else {
                        self.boardLoadError = "Can't reach the board yet. Check your connection or device verification, then try again."
                    }
                }
            }
        }

        Task {
            await repository.ensureBoardDoc(boardId: boardId, isOffline: isEffectivelyOffline)
            let loadedMap = await repository.loadBoardMap(boardId: boardId, isOffline: isEffectivelyOffline)
            self.neighborhoodMap = loadedMap
            self.isLoadingMap = false
            self.recomputeMapPhysics(rebuildBaseGraph: true)
        }

        boardMetaListener = repository.subscribeBoardMeta(boardId: boardId) { [weak self] meta in
            guard let self else { return }
            let demoChanged = meta.isDemo != self.boardMeta.isDemo
            self.boardMeta = meta
            if demoChanged && !self.cards.isEmpty {
                self.cards = SurvivalClock.rebaseDemoDeadlines(
                    boardId: boardId,
                    cards: self.cards,
                    anchorNowMs: self.demoClockAnchorMs,
                    isDemoBoard: meta.isDemo
                )
            }
        }

        calibrationListener = repository.subscribeCalibrationProfiles(boardId: boardId) { [weak self] profiles in
            guard let self else { return }
            for (family, profile) in profiles {
                if let existing = self.calibrationProfilesByFamily[family], existing.version > profile.version {
                    continue
                }
                self.calibrationProfilesByFamily[family] = profile
                self.calibrationOriginByFamily[family] = .coordinator
            }
        }

        briefListener = repository.subscribeLatestBrief(boardId: boardId) { [weak self] brief in
            self?.latestBrief = brief
        }

        matchesListener = repository.subscribeMatches(boardId: boardId) { [weak self] matches in
            self?.boardMatches = matches
        }

        reviewsListener = repository.subscribeReviews(boardId: boardId) { [weak self] reviews in
            self?.reviewsByCardId = reviews
        }

        cardsListener = repository.subscribeCards(
            boardId: boardId,
            onData: { [weak self] cards, fromCache in
                guard let self else { return }
                let anchoredCards = SurvivalClock.rebaseDemoDeadlines(
                    boardId: boardId,
                    cards: cards,
                    anchorNowMs: self.demoClockAnchorMs,
                    isDemoBoard: self.boardMeta.isDemo
                )
                self.cards = anchoredCards
                self.recomputeMapPhysics(rebuildBaseGraph: false)
                self.isFromCache = fromCache
                if !fromCache || !cards.isEmpty || self.isEffectivelyOffline {
                    self.loadWatchdogTask?.cancel()
                    self.isLoadingBoard = false
                    self.boardLoadError = nil
                }
                if !fromCache {
                    let heardNow = Int64(Date().timeIntervalSince1970 * 1000)
                    self.recordStreetTelemetry(for: anchoredCards, heardAtMs: heardNow)
                }
                self.pruneStaleSuggestions(against: anchoredCards)
                if self.relayService.isRunning {
                    self.relayService.notifyLocalCardsChanged()
                }
                let cardIds = Set(anchoredCards.map(\.id))
                let readyMergeIds = self.pendingMergeCardIds.intersection(cardIds)
                if !readyMergeIds.isEmpty {
                    self.pendingMergeCardIds.subtract(readyMergeIds)
                    Task { @MainActor [weak self] in
                        await self?.runMergeCheck(newCardIds: readyMergeIds)
                    }
                }
                self.logger.info("Board \(boardId, privacy: .public) loaded \(cards.count) cards (fromCache=\(fromCache))")
            },
            onError: { [weak self] error in
                guard let self else { return }
                self.loadWatchdogTask?.cancel()
                self.isLoadingBoard = false
                self.boardLoadError = DisplayHelpers.classifyBoardLoadError(error.localizedDescription)
            }
        )

        postsListener = repository.subscribePosts(
            boardId: boardId,
            onData: { [weak self] posts, _ in
                guard let self else { return }
                self.posts = posts
                self.triggerPendingQueueIfReady()
                if self.relayService.isRunning {
                    self.relayService.notifyLocalPendingPostsChanged()
                }
            },
            onError: { [weak self] error in
                guard let self else { return }
                self.logger.warning("Posts subscription error: \(error.localizedDescription, privacy: .public)")
                if self.cards.isEmpty && self.isLoadingBoard {
                    self.loadWatchdogTask?.cancel()
                    self.isLoadingBoard = false
                    self.boardLoadError = DisplayHelpers.classifyBoardLoadError(error.localizedDescription)
                }
            }
        )
    }

    func setSimulatedOffline(_ offline: Bool) async {
        simulatedOffline = offline
        await repository.setNetworkEnabled(!offline)
        if !offline {
            if authService.uid == nil {
                await authService.signInAnonymouslyIfNeeded()
            }
            triggerPendingQueueIfReady()
        }
    }

    func triggerPendingQueueIfReady() {
        guard !isEffectivelyOffline else { return }
        guard let uid = authService.uid else { return }
        let boardId = authService.boardId
        let currentPosts = posts
        let clientId = authService.clientId
        let streets = boardMeta.streetNames
        let cloudModelName = remoteConfig.cloudModelName

        Task {
            await pendingQueue.processPendingPosts(
                boardId: boardId,
                posts: currentPosts,
                currentUid: uid,
                clientId: clientId,
                knownStreets: streets,
                cloudModelName: cloudModelName
            )
        }
    }

    func routeForNote(_ rawText: String) -> RouteDecision {
        refreshOnDeviceAvailability()
        return Router.routeNote(
            RouteInput(
                text: rawText,
                onDeviceStatus: effectiveOnDeviceStatus,
                isOnline: networkMonitor.isOnline,
                simulatedOffline: simulatedOffline,
                forceCloud: remoteConfig.forceCloud
            )
        )
    }

    func structureNote(
        _ rawText: String,
        decision: RouteDecision,
        onConformalDeferral: (@MainActor (NonConformityResult) -> Void)? = nil
    ) async -> StructureResult {
        let profile = calibrationProfilesByFamily[.appleFoundationModels]
        return await structurer.structureNote(
            rawText: rawText,
            decision: decision,
            allowCloudFallback: !isEffectivelyOffline,
            knownStreets: boardMeta.streetNames,
            cloudModelName: remoteConfig.cloudModelName,
            calibrationProfile: profile,
            conformalEnabled: remoteConfig.conformalEnabled,
            onNonConformity: { [weak self] result in
                self?.latestNoteSignalPreview = LatestNoteSignalPreview(
                    rawText: rawText,
                    modelFamily: .appleFoundationModels,
                    result: result
                )
            },
            onConformalDeferral: onConformalDeferral
        )
    }

    func publishStructuredNote(
        rawText: String,
        items: [StructuredCardDraft],
        aiSource: AiSource,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?,
        latencyMs: Int,
        modelVersion: String
    ) async -> Bool {
        guard let uid = await resolveAuthorUid() else {
            errorMessage = "Sign-in is not ready yet. Connect briefly or try again."
            return false
        }
        let authorName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
        do {
            _ = try await repository.createPostWithCards(
                boardId: authService.boardId,
                rawText: rawText,
                items: items,
                authorUid: uid,
                authorName: authorName,
                aiSource: aiSource,
                routeCode: routeCode,
                routeReason: routeReason,
                fallbackReason: fallbackReason,
                latencyMs: latencyMs,
                modelVersion: modelVersion,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send saved note yet: \(error.localizedDescription)"
                }
            )
            return true
        } catch {
            errorMessage = "Failed to post note: \(error.localizedDescription)"
            return false
        }
    }

    func publishPendingNote(
        rawText: String,
        routeCode: RouteCode,
        routeReason: String,
        fallbackReason: String?
    ) async -> Bool {
        guard let uid = await resolveAuthorUid() else {
            errorMessage = "Sign-in is not ready yet. Connect briefly once before posting offline."
            return false
        }
        let authorName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
        do {
            _ = try await repository.createPendingPost(
                boardId: authService.boardId,
                rawText: rawText,
                authorUid: uid,
                authorName: authorName,
                routeCode: routeCode,
                routeReason: routeReason,
                fallbackReason: fallbackReason,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send pending note yet: \(error.localizedDescription)"
                }
            )
            return true
        } catch {
            errorMessage = "Failed to save note offline: \(error.localizedDescription)"
            return false
        }
    }

    func updateCardStatus(_ card: CardDoc, status: CardStatus) async {
        do {
            try await repository.updateCardStatus(
                boardId: authService.boardId,
                cardId: card.id,
                status: status,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send status change yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not update status: \(error.localizedDescription)"
        }
    }

    func acceptReviewSuggestion(_ card: CardDoc, review: ReviewDoc) async {
        do {
            try await repository.acceptReviewSuggestion(
                boardId: authService.boardId,
                card: card,
                review: review,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send review change yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not accept the cloud suggestion right now."
        }
    }

    func dismissReviewSuggestion(_ cardId: String) async {
        do {
            try await repository.dismissReviewSuggestion(
                boardId: authService.boardId,
                cardId: cardId,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't save your choice yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not keep your phone's version right now."
        }
    }

    func acceptMatch(_ match: MatchDoc) async {
        do {
            try await repository.updateMatchStatus(
                boardId: authService.boardId,
                matchId: match.id,
                status: .accepted,
                cardsToMatch: (needId: match.needId, offerId: match.offerId),
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't save match yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not mark those notices as matched right now."
        }
    }

    func dismissMatch(_ match: MatchDoc) async {
        do {
            try await repository.updateMatchStatus(
                boardId: authService.boardId,
                matchId: match.id,
                status: .dismissed,
                cardsToMatch: nil,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't dismiss match yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not dismiss that suggestion right now."
        }
    }

    func markMatchedPair(needId: String, offerId: String) async {
        do {
            try await repository.markMatchedPair(
                boardId: authService.boardId,
                cardAId: needId,
                cardBId: offerId,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't save match yet: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not mark those notices as matched right now."
        }
    }

    // MARK: - Porch Relay & On-Device Merge

    func startRelay() {
        guard remoteConfig.relayEnabled else {
            errorMessage = "Nearby relay is disabled by board configuration."
            return
        }
        let displayName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
        relayService.start(
            boardId: authService.boardId,
            displayName: displayName,
            localPublicKey: signer.publicKeyBase64,
            signer: signer,
            localUidProvider: { [weak self] in
                self?.authService.uid
            },
            canLendComputeProvider: { [weak self] in
                guard let self else { return false }
                self.refreshOnDeviceAvailability()
                return self.remoteConfig.relayComputeLendingEnabled && self.effectiveOnDeviceStatus == .available
            },
            localModelVersionProvider: { [weak self] in
                guard let self, self.effectiveOnDeviceStatus == .available else { return nil }
                return "\(StructurerSpec.onDeviceModelVersionPrefix)-system-language-model"
            },
            cardsProvider: { [weak self] in
                self?.cards ?? []
            },
            pendingPostsProvider: { [weak self] in
                self?.pendingPosts ?? []
            },
            knownStreetsProvider: { [weak self] in
                self?.boardMeta.streetNames ?? []
            },
            onVerifiedCards: { [weak self] verifiedCards, _ in
                guard let self else { return RelayUpsertResult(insertedIds: [], updatedIds: []) }
                let localUid = self.authService.uid ?? self.authService.clientId
                let localName = self.authService.displayName.isEmpty ? "Neighbor" : self.authService.displayName
                let existingMap = Dictionary(self.cards.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
                do {
                    let result = try await self.repository.upsertRelayedCards(
                        boardId: self.authService.boardId,
                        cards: verifiedCards,
                        localUid: localUid,
                        localDisplayName: localName,
                        existingCardsById: existingMap,
                        isOffline: self.isEffectivelyOffline,
                        onDeferredError: { [weak self] error in
                            self?.errorMessage = "Couldn't send relayed notice yet: \(error.localizedDescription)"
                        }
                    )
                    // Synergy 12+13: Record per-street radio/relay telemetry for DTN orienteering.
                    let heardNow = Int64(Date().timeIntervalSince1970 * 1000)
                    let docsForTelemetry = verifiedCards.map { rc in
                        CardDoc(
                            id: rc.id,
                            postId: rc.postId,
                            rawText: rc.rawText,
                            kind: rc.kind,
                            category: rc.category,
                            urgency: rc.urgency,
                            summary: rc.summary,
                            peopleCount: rc.peopleCount,
                            locationHint: rc.locationHint,
                            street: rc.street,
                            status: rc.status,
                            aiSource: rc.aiSource,
                            routeCode: rc.routeCode,
                            routeReason: rc.routeReason,
                            authorUid: rc.authorUid,
                            authorName: rc.authorName,
                            clientCreatedAt: rc.clientCreatedAt,
                            hazard: rc.hazard,
                            deadline: rc.deadline,
                            supplyCapability: rc.supplyCapability
                        )
                    }
                    self.recordStreetTelemetry(for: docsForTelemetry, heardAtMs: heardNow)
                    if !result.insertedIds.isEmpty {
                        let insertedSet = Set(result.insertedIds)
                        let currentIds = Set(self.cards.map(\.id))
                        let alreadyPresent = insertedSet.intersection(currentIds)
                        let awaitingSnapshot = insertedSet.subtracting(alreadyPresent)
                        self.pendingMergeCardIds.formUnion(awaitingSnapshot)
                        if !alreadyPresent.isEmpty {
                            Task { @MainActor [weak self] in
                                await self?.runMergeCheck(newCardIds: alreadyPresent)
                            }
                        }
                    }
                    return result
                } catch {
                    self.errorMessage = "Could not save relayed notices: \(error.localizedDescription)"
                    return RelayUpsertResult(insertedIds: [], updatedIds: [])
                }
            },
            onSortRequest: { [weak self] request in
                guard let self else {
                    return .sortDeclined(RelaySortDeclined(boardId: request.boardId, postId: request.postId, reason: "Relay unavailable"))
                }
                return await self.handleIncomingSortRequest(request)
            },
            onSortResponse: { [weak self] response, peerName in
                guard let self else { return false }
                return await self.handleIncomingSortResponse(response, peerName: peerName)
            },
            calibrationProfilesProvider: { [weak self] in
                self?.calibrationProfilesByFamily ?? [:]
            },
            onCalibrationProfile: { [weak self] profile, _ in
                await self?.importCalibrationProfile(profile, origin: .relay)
            },
            onQuorumCheckRequest: { [weak self] request in
                await self?.handleQuorumCheckRequest(request)
            },
            onQuorumCheckResponse: { [weak self] response, peerName in
                self?.handleQuorumCheckResponse(response, peerName: peerName)
            }
        )
    }

    func requestComputeFromPeers() {
        relayService.requestComputeFromPeers()
    }

    private func handleIncomingSortRequest(_ request: RelaySortRequest) async -> RelayMessage {
        refreshOnDeviceAvailability()
        let validation = ComputeLending.validateIncomingRequest(
            request,
            expectedBoardId: authService.boardId,
            localOnDeviceAvailable: effectiveOnDeviceStatus == .available,
            lendingEnabled: remoteConfig.relayComputeLendingEnabled
        )
        if case let .rejected(reason) = validation {
            return .sortDeclined(RelaySortDeclined(boardId: request.boardId, postId: request.postId, reason: reason))
        }

        let result = await structurer.structureNoteOnDeviceOnly(
            rawText: request.rawText,
            knownStreets: request.knownStreets,
            calibrationProfile: calibrationProfilesByFamily[.appleFoundationModels]
        )
        switch result {
        case let .structured(items, _, _, _, _, latencyMs, modelVersion, _):
            let sorterUid = authService.uid ?? authService.clientId
            let sorterName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
            do {
                if let response = try ComputeLending.buildSignedResponse(
                    for: request,
                    drafts: items,
                    modelVersion: modelVersion,
                    latencyMs: latencyMs,
                    sorterUid: sorterUid,
                    sorterName: sorterName,
                    signer: signer
                ) {
                    return .sortResponse(response)
                }
                return .sortDeclined(
                    RelaySortDeclined(
                        boardId: request.boardId,
                        postId: request.postId,
                        reason: "Could not verify verbatim quotes on device"
                    )
                )
            } catch {
                return .sortDeclined(
                    RelaySortDeclined(
                        boardId: request.boardId,
                        postId: request.postId,
                        reason: "Signing failed"
                    )
                )
            }

        case let .queued(_, _, _, _, error):
            return .sortDeclined(
                RelaySortDeclined(
                    boardId: request.boardId,
                    postId: request.postId,
                    reason: error ?? "On-device sorting failed"
                )
            )
        }
    }

    private func handleIncomingSortResponse(_ response: RelaySortResponse, peerName: String) async -> Bool {
        guard let post = posts.first(where: { $0.id == response.postId && $0.aiSource == .pending }) else {
            return false
        }
        if let uid = authService.uid, !uid.isEmpty, post.authorUid != uid {
            return false
        }

        let verification = ComputeLending.verifyResponse(
            response,
            against: post,
            boardId: authService.boardId,
            authorKey: signer.publicKeyBase64,
            knownStreets: boardMeta.streetNames
        )

        switch verification {
        case let .rejected(reason):
            logger.warning("Rejected borrowed sort from \(peerName, privacy: .public): \(reason, privacy: .public)")
            return false

        case let .accepted(verifiedItems, sorterName, sorterKey, modelVersion, latencyMs):
            do {
                try await repository.completePendingPostFromNeighbor(
                    boardId: authService.boardId,
                    post: post,
                    verifiedItems: verifiedItems,
                    sorterName: sorterName,
                    sorterKey: sorterKey,
                    modelVersion: modelVersion,
                    latencyMs: latencyMs,
                    isOffline: isEffectivelyOffline,
                    onDeferredError: { [weak self] error in
                        self?.errorMessage = "Couldn't send neighbor-sorted notice yet: \(error.localizedDescription)"
                    }
                )
                return true
            } catch {
                logger.warning("Failed to commit neighbor-sorted cards: \(error.localizedDescription, privacy: .public)")
                return false
            }
        }
    }

    // MARK: - Zero-Radio, Conformal Calibration & Street Telemetry Synergies

    private func recordStreetTelemetry(for incomingCards: [CardDoc], heardAtMs: Int64) {
        guard !incomingCards.isEmpty, let map = neighborhoodMap else { return }
        for card in incomingCards {
            let placement = HazardGraph.placeCard(card, map: map)
            let streetId: String?
            switch placement {
            case let .street(stId, _, _):
                streetId = stId
            case let .house(buildingId, _):
                streetId = map.buildingById[buildingId]?.streetId
            case .unplaced:
                streetId = nil
            }
            if let streetId {
                let ts = max(heardAtMs, card.statusUpdatedAt ?? card.clientCreatedAt)
                streetLastHeardMs[streetId] = max(streetLastHeardMs[streetId] ?? 0, ts)
            }
        }
    }

    func importZeroRadioCards(_ importedCards: [CardDoc]) async {
        guard !importedCards.isEmpty else { return }
        let heardNow = Int64(Date().timeIntervalSince1970 * 1000)
        recordStreetTelemetry(for: importedCards, heardAtMs: heardNow)
        let relayCards = importedCards.compactMap(RelayCard.init(card:))
        guard !relayCards.isEmpty else { return }
        let localUid = authService.uid ?? authService.clientId
        let localName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
        let existingMap = Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
        do {
            _ = try await repository.upsertRelayedCards(
                boardId: authService.boardId,
                cards: relayCards,
                localUid: localUid,
                localDisplayName: localName,
                existingCardsById: existingMap,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send imported notice yet: \(error.localizedDescription)"
                }
            )
            if relayService.isRunning {
                relayService.notifyLocalCardsChanged()
            }
        } catch {
            errorMessage = "Could not save imported notices: \(error.localizedDescription)"
        }
    }

    func importCalibrationProfile(_ profile: CalibrationProfileDoc, origin: CalibrationPatchOrigin) async {
        guard ConformalCalibrator.verifyCalibrationProfileSignature(profile) else { return }
        if let existing = calibrationProfilesByFamily[profile.modelFamily], existing.version >= profile.version {
            return
        }
        calibrationProfilesByFamily[profile.modelFamily] = profile
        calibrationOriginByFamily[profile.modelFamily] = origin
        if relayService.isRunning {
            relayService.broadcastCalibrationProfile(profile)
        }
        if !isEffectivelyOffline, let uid = authService.uid, profile.signerUid == uid {
            try? await repository.saveCalibrationProfile(
                boardId: authService.boardId,
                profile: profile,
                isOffline: isEffectivelyOffline
            )
        }
    }

    func handleZeroRadioSortRequest(_ request: RelaySortRequest) async -> RelaySortResponse? {
        if case let .sortResponse(response) = await handleIncomingSortRequest(request) {
            return response
        }
        return nil
    }

    func handleZeroRadioSortResponse(_ response: RelaySortResponse) async {
        _ = await handleIncomingSortResponse(response, peerName: response.sorterName)
    }

    private func handleQuorumCheckRequest(_ request: RelayQuorumCheckRequest) async -> RelayQuorumCheckResponse? {
        refreshOnDeviceAvailability()
        guard effectiveOnDeviceStatus == .available else { return nil }
        let result = await structurer.structureNoteOnDeviceOnly(
            rawText: request.rawText,
            knownStreets: request.knownStreets,
            calibrationProfile: calibrationProfilesByFamily[.appleFoundationModels]
        )
        guard case let .structured(items, _, _, _, _, latencyMs, modelVersion, _) = result else {
            return nil
        }
        let rawTextHash = SHA256.hash(data: Data(request.rawText.utf8))
            .map { String(format: "%02x", $0) }
            .joined()
        let responderUid = authService.uid ?? authService.clientId
        let responderName = authService.displayName.isEmpty ? "Neighbor" : authService.displayName
        guard let sig = try? signer.signQuorumResponse(
            boardId: request.boardId,
            cardId: request.cardId,
            postId: request.postId,
            rawTextHash: rawTextHash,
            modelVersion: modelVersion
        ) else {
            return nil
        }
        let quorumItems = items.map { draft in
            RelayQuorumDraftItem(
                kind: draft.kind,
                category: draft.category,
                urgency: draft.urgency,
                summary: draft.summary,
                peopleCount: draft.peopleCount,
                locationHint: draft.locationHint,
                street: draft.street,
                quote: draft.quote
            )
        }
        return RelayQuorumCheckResponse(
            boardId: request.boardId,
            cardId: request.cardId,
            postId: request.postId,
            rawTextHash: rawTextHash,
            items: quorumItems,
            responderModelFamily: .appleFoundationModels,
            modelVersion: modelVersion,
            latencyMs: latencyMs,
            responderUid: responderUid,
            responderName: responderName,
            responderKey: sig.responderKey,
            responseSig: sig.sig
        )
    }

    private func handleQuorumCheckResponse(_ response: RelayQuorumCheckResponse, peerName: String) {
        guard let card = cards.first(where: { $0.id == response.cardId }) else { return }
        let peerDrafts = response.items.map {
            StructuredCardDraft(
                kind: $0.kind,
                category: $0.category,
                urgency: $0.urgency,
                summary: $0.summary,
                peopleCount: $0.peopleCount,
                locationHint: $0.locationHint,
                street: $0.street,
                quote: $0.quote
            )
        }
        let localDraft = StructuredCardDraft(
            kind: card.kind,
            category: card.category,
            urgency: card.urgency,
            summary: card.summary,
            peopleCount: card.peopleCount,
            locationHint: card.locationHint,
            street: card.street,
            quote: nil
        )
        let threshold = calibrationProfilesByFamily[.appleFoundationModels]?.threshold ?? ConformalCalibrator.defaultPriorThreshold
        let nc = ConformalCalibrator.computeNonConformityScore(
            rawText: card.rawText,
            drafts: [localDraft],
            knownStreets: boardMeta.streetNames,
            threshold: threshold,
            peerQuorumDrafts: peerDrafts
        )
        latestNoteSignalPreview = LatestNoteSignalPreview(
            rawText: card.rawText,
            modelFamily: .appleFoundationModels,
            result: nc
        )
        logger.info("Peer quorum response from \(peerName, privacy: .public) for \(card.id, privacy: .public): score=\(nc.score, format: .fixed(precision: 2))")
    }

    func stopRelay() {
        relayService.stop()
    }

    func setRelayForeground(_ isActive: Bool) {
        if isActive {
            relayService.resumeForForeground()
        } else {
            relayService.pauseForBackground()
        }
    }

    func resyncRelay() {
        relayService.resyncNow()
    }

    func runMergeCheck(newCardIds: Set<String>? = nil) async {
        guard !isCheckingMerges else { return }
        isCheckingMerges = true
        mergeNote = nil
        defer { isCheckingMerges = false }

        refreshOnDeviceAvailability()
        let result = await mergeAdvisor.advise(
            newCardIds: newCardIds,
            allCards: cards,
            allowCloudFallback: !isEffectivelyOffline,
            onDeviceAvailable: effectiveOnDeviceStatus == .available,
            cloudModelName: remoteConfig.cloudModelName
        )

        switch result {
        case .noCandidates:
            if mergeSuggestions.isEmpty {
                mergeNote = "No overlapping reports or nearby matches to review yet."
            }

        case .unavailableOffline:
            if mergeSuggestions.isEmpty {
                mergeNote = "No signal and no on-device model on this phone to check matches."
            }

        case let .completed(suggestions, aiSource, _):
            lastMergeSource = aiSource
            let openIds = Set(cards.filter { $0.status == .open && ($0.duplicateOf?.isEmpty ?? true) }.map(\.id))
            let fresh = suggestions.filter {
                !dismissedSuggestionIds.contains($0.id)
                && openIds.contains($0.cardAId)
                && openIds.contains($0.cardBId)
            }
            var byId = Dictionary(mergeSuggestions.map { ($0.id, $0) }, uniquingKeysWith: { _, new in new })
            for item in fresh {
                byId[item.id] = item
            }
            mergeSuggestions = Array(byId.values).sorted { $0.id < $1.id }
            if mergeSuggestions.isEmpty {
                mergeNote = aiSource == .onDevice
                    ? "Checked on this phone · no overlapping reports or matches found."
                    : "Checked in the cloud · no overlapping reports or matches found."
            }

        case let .failed(reason):
            mergeNote = "Could not check matches right now: \(reason)"
        }
    }

    func confirmDuplicate(_ suggestion: MergeSuggestion) async {
        guard let cardA = cards.first(where: { $0.id == suggestion.cardAId }),
              let cardB = cards.first(where: { $0.id == suggestion.cardBId }) else {
            dismissSuggestion(suggestion)
            return
        }
        let aIsOlder = cardA.clientCreatedAt < cardB.clientCreatedAt ||
            (cardA.clientCreatedAt == cardB.clientCreatedAt && cardA.id < cardB.id)
        let original = aIsOlder ? cardA : cardB
        let duplicate = aIsOlder ? cardB : cardA

        do {
            try await repository.markDuplicate(
                boardId: authService.boardId,
                cardId: duplicate.id,
                duplicateOfId: original.id,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send duplicate update yet: \(error.localizedDescription)"
                }
            )
            mergeSuggestions.removeAll { $0.id == suggestion.id }
        } catch {
            errorMessage = "Could not mark duplicate: \(error.localizedDescription)"
        }
    }

    func confirmMatch(_ suggestion: MergeSuggestion) async {
        do {
            try await repository.markMatchedPair(
                boardId: authService.boardId,
                cardAId: suggestion.cardAId,
                cardBId: suggestion.cardBId,
                isOffline: isEffectivelyOffline,
                onDeferredError: { [weak self] error in
                    self?.errorMessage = "Couldn't send match update yet: \(error.localizedDescription)"
                }
            )
            mergeSuggestions.removeAll { $0.id == suggestion.id }
        } catch {
            errorMessage = "Could not mark matched: \(error.localizedDescription)"
        }
    }

    func dismissSuggestion(_ suggestion: MergeSuggestion) {
        dismissedSuggestionIds.insert(suggestion.id)
        mergeSuggestions.removeAll { $0.id == suggestion.id }
    }

    private func pruneStaleSuggestions(against currentCards: [CardDoc]) {
        guard !mergeSuggestions.isEmpty else { return }
        let openIds = Set(currentCards.filter { $0.status == .open && ($0.duplicateOf?.isEmpty ?? true) }.map(\.id))
        mergeSuggestions.removeAll { !openIds.contains($0.cardAId) || !openIds.contains($0.cardBId) }
    }

    private func resolveAuthorUid() async -> String? {
        if let uid = authService.uid {
            return uid
        }
        if !isEffectivelyOffline {
            await authService.signInAnonymouslyIfNeeded()
        }
        return authService.uid
    }
}
