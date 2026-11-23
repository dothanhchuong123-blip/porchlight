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
    private let pendingQueue: PendingQueueService
    private let logger = Logger(subsystem: "com.porchlight.app", category: "AppStore")

    private var boardMetaListener: ListenerRegistration?
    private var cardsListener: ListenerRegistration?
    private var postsListener: ListenerRegistration?
    private var started = false

    private(set) var boardMeta: BoardMeta
    private(set) var cards: [CardDoc] = []
    private(set) var posts: [PostDoc] = []
    private(set) var isLoadingBoard: Bool = true
    private(set) var isFromCache: Bool = false
    private(set) var onDeviceStatus: OnDeviceStatus = .unavailable
    private(set) var availabilityDetail: String = ""

    var simulatedOffline: Bool = false
    var demoForceNoModel: Bool = false
    var activeFilter: BoardFilter = .all
    var errorMessage: String?

    var isEffectivelyOffline: Bool {
        simulatedOffline || !networkMonitor.isOnline
    }

    var effectiveOnDeviceStatus: OnDeviceStatus {
        demoForceNoModel ? .unavailable : onDeviceStatus
    }

    /// Truthful top status line per brief section 2.
    var topStatusLine: String {
        switch (isEffectivelyOffline, effectiveOnDeviceStatus == .available) {
        case (true, true):
            return "Offline · notes will be sorted on this phone"
        case (true, false):
            return "Offline"
        case (false, true):
            return "On-device model ready"
        case (false, false):
            return "On-device model not available on this iPhone"
        }
    }

    var pendingPosts: [PostDoc] {
        posts
            .filter { $0.aiSource == .pending }
            .sorted { $0.clientCreatedAt > $1.clientCreatedAt }
    }

    var filteredCards: [CardDoc] {
        let sorted = DisplayHelpers.sortCards(cards)
        return sorted.filter { card in
            switch activeFilter {
            case .all:
                return true
            case .need:
                return card.kind == .need
            case .offer:
                return card.kind == .offer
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
            .critical: cards.filter { $0.urgency == .critical }.count,
        ]
    }

    init() {
        let auth = AuthService()
        let monitor = NetworkMonitor()
        let repo = BoardRepository()
        let structurer = NoteStructurer()
        self.authService = auth
        self.networkMonitor = monitor
        self.repository = repo
        self.structurer = structurer
        self.pendingQueue = PendingQueueService(repository: repo, structurer: structurer)
        self.boardMeta = BoardMeta.empty(boardId: auth.boardId)
    }

    func start() {
        guard !started else { return }
        started = true
        networkMonitor.start()
        refreshOnDeviceAvailability()
        if authService.uid != nil || isEffectivelyOffline {
            subscribeToActiveBoard()
        }
        authService.start { [weak self] _ in
            guard let self else { return }
            self.subscribeToActiveBoard()
            self.triggerPendingQueueIfReady()
        }
    }

    func refreshOnDeviceAvailability() {
        onDeviceStatus = structurer.currentOnDeviceStatus()
        availabilityDetail = structurer.availabilityDescription()
        logger.info("SystemLanguageModel.default.availability = \(self.availabilityDetail, privacy: .public)")
    }

    func handleIncomingURL(_ url: URL) {
        guard url.scheme?.lowercased() == "porchlight" else { return }
        // Accept porchlight://board/<id>
        let host = url.host?.lowercased()
        let parts = url.pathComponents.filter { $0 != "/" }
        if host == "board", let rawBoard = parts.first {
            switchBoard(rawBoard)
        } else if let rawBoard = host, !rawBoard.isEmpty, rawBoard != "board" {
            switchBoard(rawBoard)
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

    func switchBoard(_ rawBoardId: String) {
        let cleaned = DisplayHelpers.sanitizeBoardId(rawBoardId)
        guard cleaned != authService.boardId else { return }
        authService.setBoardId(cleaned)
        subscribeToActiveBoard()
    }

    func subscribeToActiveBoard() {
        boardMetaListener?.remove()
        cardsListener?.remove()
        postsListener?.remove()

        let boardId = authService.boardId
        boardMeta = BoardMeta.empty(boardId: boardId)
        cards = []
        posts = []
        isLoadingBoard = true
        errorMessage = nil

        Task {
            await repository.ensureBoardDoc(boardId: boardId, isOffline: isEffectivelyOffline)
        }

        boardMetaListener = repository.subscribeBoardMeta(boardId: boardId) { [weak self] meta in
            self?.boardMeta = meta
        }

        cardsListener = repository.subscribeCards(
            boardId: boardId,
            onData: { [weak self] cards, fromCache in
                guard let self else { return }
                self.cards = cards
                self.isFromCache = fromCache
                self.isLoadingBoard = false
                self.logger.info("Board \(boardId, privacy: .public) loaded \(cards.count) cards (fromCache=\(fromCache))")
            },
            onError: { [weak self] error in
                guard let self else { return }
                self.isLoadingBoard = false
                self.errorMessage = "Could not load board: \(error.localizedDescription)"
            }
        )

        postsListener = repository.subscribePosts(
            boardId: boardId,
            onData: { [weak self] posts, _ in
                guard let self else { return }
                self.posts = posts
                self.triggerPendingQueueIfReady()
            },
            onError: { [weak self] error in
                self?.logger.warning("Posts subscription error: \(error.localizedDescription, privacy: .public)")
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

        Task {
            await pendingQueue.processPendingPosts(
                boardId: boardId,
                posts: currentPosts,
                currentUid: uid,
                clientId: clientId,
                knownStreets: streets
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
                simulatedOffline: simulatedOffline
            )
        )
    }

    func structureNote(_ rawText: String, decision: RouteDecision) async -> StructureResult {
        await structurer.structureNote(
            rawText: rawText,
            decision: decision,
            allowCloudFallback: !isEffectivelyOffline,
            knownStreets: boardMeta.streetNames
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
                    self?.errorMessage = "Saved note failed to sync: \(error.localizedDescription)"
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
                    self?.errorMessage = "Pending note failed to sync: \(error.localizedDescription)"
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
                    self?.errorMessage = "Status update failed to sync: \(error.localizedDescription)"
                }
            )
        } catch {
            errorMessage = "Could not update status: \(error.localizedDescription)"
        }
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
