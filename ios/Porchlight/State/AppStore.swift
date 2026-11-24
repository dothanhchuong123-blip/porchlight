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
    private var started = false
    private var dismissedSuggestionIds: Set<String> = []
    private var pendingMergeCardIds: Set<String> = []

    private(set) var boardMeta: BoardMeta
    private(set) var cards: [CardDoc] = []
    private(set) var posts: [PostDoc] = []
    private(set) var isLoadingBoard: Bool = true
    private(set) var isFromCache: Bool = false
    private(set) var onDeviceStatus: OnDeviceStatus = .unavailable
    private(set) var availabilityDetail: String = ""
    private(set) var mergeSuggestions: [MergeSuggestion] = []
    private(set) var isCheckingMerges: Bool = false
    private(set) var lastMergeSource: AiSource?
    private(set) var mergeNote: String?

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
                self.pruneStaleSuggestions(against: cards)
                if self.relayService.isRunning {
                    self.relayService.notifyLocalCardsChanged()
                }
                let cardIds = Set(cards.map(\.id))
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
                if self.relayService.isRunning {
                    self.relayService.notifyLocalPendingPostsChanged()
                }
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

    func structureNote(_ rawText: String, decision: RouteDecision) async -> StructureResult {
        await structurer.structureNote(
            rawText: rawText,
            decision: decision,
            allowCloudFallback: !isEffectivelyOffline,
            knownStreets: boardMeta.streetNames,
            cloudModelName: remoteConfig.cloudModelName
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
                            self?.errorMessage = "Relayed notice failed to sync: \(error.localizedDescription)"
                        }
                    )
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
            knownStreets: request.knownStreets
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
                        self?.errorMessage = "Neighbor-sorted notice failed to sync: \(error.localizedDescription)"
                    }
                )
                return true
            } catch {
                logger.warning("Failed to commit neighbor-sorted cards: \(error.localizedDescription, privacy: .public)")
                return false
            }
        }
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
                    self?.errorMessage = "Duplicate update failed to sync: \(error.localizedDescription)"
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
                    self?.errorMessage = "Match update failed to sync: \(error.localizedDescription)"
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
