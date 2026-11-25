import Foundation
import MultipeerConnectivity
import Observation
import os

enum RelayPeerState: String, Equatable, Sendable {
    case nearby
    case connecting
    case connected
    case synced

    var label: String {
        switch self {
        case .nearby: return "In range"
        case .connecting: return "Connecting"
        case .connected: return "Connected"
        case .synced: return "Swapped"
        }
    }
}

struct RelayPeerInfo: Identifiable, Equatable, Sendable {
    let id: String
    let displayName: String
    var state: RelayPeerState
    var swappedCount: Int
    var canLendCompute: Bool
    var lentSortCount: Int
}

struct RelaySyncEvent: Equatable, Sendable {
    let peerName: String
    let sentCount: Int
    let receivedCount: Int
    let insertedCardIds: [String]
    let timestampMs: Int64
}

@MainActor
@Observable
final class RelayService {
    private struct PeerSessionContext {
        let infoId: String
        var displayName: String
        var discoveryKeyPrefix: String
        var discoveryNonce: String
        var state: RelayPeerState
        var swappedCount: Int
        var canLendCompute: Bool
        var modelVersion: String?
        var lentSortCount: Int
        var lentRequestsCount: Int
        var isServingSortRequest: Bool
        var pendingBorrowedPostIds: Set<String>
        var remoteVersions: [String: String]?
        var lastSentHaveVersions: [String: String]?
        var lastSentCount: Int
        var lastReceivedCount: Int
        var lastInsertedIds: [String]
        var outboundFinished: Bool
        var inboundFinished: Bool
        var fallbackInviteTask: Task<Void, Never>?
    }

    private let logger = Logger(subsystem: "com.porchlight.app", category: "Relay")

    private(set) var isRunning: Bool = false
    private(set) var peers: [RelayPeerInfo] = []
    private(set) var lastEvent: RelaySyncEvent?
    private(set) var statusMessage: String = "Nearby sharing is off."
    private(set) var errorMessage: String?
    private(set) var isBorrowingCompute: Bool = false
    private(set) var borrowedSummaryLine: String?
    private(set) var computeStatusNote: String?

    var summaryLine: String? {
        guard let event = lastEvent else { return nil }
        let total = event.sentCount + event.receivedCount
        let noun = total == 1 ? "notice" : "notices"
        return "Near \(event.peerName). Swapped \(total) \(noun)."
    }

    private var activeBoardId: String?
    private var activeBoardHash: String = ""
    private var localDisplayName: String = "Neighbor"
    private var localPublicKey: String = ""
    private var sessionNonce: String = ""
    private var signer: CardSigner?
    private var localUidProvider: (@MainActor () -> String?)?
    private var canLendComputeProvider: (@MainActor () -> Bool)?
    private var localModelVersionProvider: (@MainActor () -> String?)?
    private var cardsProvider: (@MainActor () -> [CardDoc])?
    private var pendingPostsProvider: (@MainActor () -> [PostDoc])?
    private var knownStreetsProvider: (@MainActor () -> [String])?
    private var onVerifiedCards: (@MainActor ([RelayCard], String) async -> RelayUpsertResult)?
    private var onSortRequest: (@MainActor (RelaySortRequest) async -> RelayMessage)?
    private var onSortResponse: (@MainActor (RelaySortResponse, String) async -> Bool)?
    private var calibrationProfilesProvider: (@MainActor () -> [ModelFamily: CalibrationProfileDoc])?
    private var onCalibrationProfile: (@MainActor (CalibrationProfileDoc, String) async -> Void)?
    private var onQuorumCheckRequest: (@MainActor (RelayQuorumCheckRequest) async -> RelayQuorumCheckResponse?)?
    private var onQuorumCheckResponse: (@MainActor (RelayQuorumCheckResponse, String) async -> Void)?
    private var shouldResumeOnForeground = false
    private var inFlightBorrowedPostIds: Set<String> = []
    private var borrowedPostCount: Int = 0

    private var localPeerID: MCPeerID?
    private var session: MCSession?
    private var advertiser: MCNearbyServiceAdvertiser?
    private var browser: MCNearbyServiceBrowser?
    private var delegateAdapter: SessionDelegateAdapter?
    private var peerContexts: [MCPeerID: PeerSessionContext] = [:]

    func start(
        boardId: String,
        displayName: String,
        localPublicKey: String,
        signer: CardSigner,
        localUidProvider: @escaping @MainActor () -> String?,
        canLendComputeProvider: @escaping @MainActor () -> Bool,
        localModelVersionProvider: @escaping @MainActor () -> String?,
        cardsProvider: @escaping @MainActor () -> [CardDoc],
        pendingPostsProvider: @escaping @MainActor () -> [PostDoc],
        knownStreetsProvider: @escaping @MainActor () -> [String],
        onVerifiedCards: @escaping @MainActor ([RelayCard], String) async -> RelayUpsertResult,
        onSortRequest: @escaping @MainActor (RelaySortRequest) async -> RelayMessage,
        onSortResponse: @escaping @MainActor (RelaySortResponse, String) async -> Bool,
        calibrationProfilesProvider: (@MainActor () -> [ModelFamily: CalibrationProfileDoc])? = nil,
        onCalibrationProfile: (@MainActor (CalibrationProfileDoc, String) async -> Void)? = nil,
        onQuorumCheckRequest: (@MainActor (RelayQuorumCheckRequest) async -> RelayQuorumCheckResponse?)? = nil,
        onQuorumCheckResponse: (@MainActor (RelayQuorumCheckResponse, String) async -> Void)? = nil
    ) {
        let cleanedBoard = DisplayHelpers.sanitizeBoardId(boardId)
        if isRunning && activeBoardId == cleanedBoard && localPublicKey == self.localPublicKey {
            self.signer = signer
            self.localUidProvider = localUidProvider
            self.canLendComputeProvider = canLendComputeProvider
            self.localModelVersionProvider = localModelVersionProvider
            self.cardsProvider = cardsProvider
            self.pendingPostsProvider = pendingPostsProvider
            self.knownStreetsProvider = knownStreetsProvider
            self.onVerifiedCards = onVerifiedCards
            self.onSortRequest = onSortRequest
            self.onSortResponse = onSortResponse
            self.calibrationProfilesProvider = calibrationProfilesProvider
            self.onCalibrationProfile = onCalibrationProfile
            self.onQuorumCheckRequest = onQuorumCheckRequest
            self.onQuorumCheckResponse = onQuorumCheckResponse
            return
        }

        stopTransport()

        let safeName = Self.sanitizePeerDisplayName(displayName)
        let hash = RelayProtocol.boardHash(cleanedBoard)
        let nonce = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(8)).lowercased()

        self.activeBoardId = cleanedBoard
        self.activeBoardHash = hash
        self.localDisplayName = safeName
        self.localPublicKey = localPublicKey
        self.sessionNonce = nonce
        self.signer = signer
        self.localUidProvider = localUidProvider
        self.canLendComputeProvider = canLendComputeProvider
        self.localModelVersionProvider = localModelVersionProvider
        self.cardsProvider = cardsProvider
        self.pendingPostsProvider = pendingPostsProvider
        self.knownStreetsProvider = knownStreetsProvider
        self.onVerifiedCards = onVerifiedCards
        self.onSortRequest = onSortRequest
        self.onSortResponse = onSortResponse
        self.calibrationProfilesProvider = calibrationProfilesProvider
        self.onCalibrationProfile = onCalibrationProfile
        self.onQuorumCheckRequest = onQuorumCheckRequest
        self.onQuorumCheckResponse = onQuorumCheckResponse
        self.shouldResumeOnForeground = true
        self.errorMessage = nil

        startTransport()
    }

    func stop() {
        shouldResumeOnForeground = false
        stopTransport()
        statusMessage = "Nearby sharing is off."
    }

    func pauseForBackground() {
        guard isRunning else { return }
        stopTransport()
        statusMessage = "Paused while Porchlight is in the background."
    }

    func resumeForForeground() {
        guard shouldResumeOnForeground, !isRunning, activeBoardId != nil else { return }
        startTransport()
    }

    func notifyLocalCardsChanged() {
        guard isRunning, let boardId = activeBoardId, let session, let cardsProvider else { return }
        let localVersions = RelayProtocol.buildHaveVersions(from: cardsProvider())

        for peerID in session.connectedPeers {
            guard var ctx = peerContexts[peerID] else { continue }
            if ctx.lastSentHaveVersions == localVersions {
                continue
            }
            if let remoteVersions = ctx.remoteVersions,
               RelayProtocol.computeWant(localVersions: remoteVersions, remoteVersions: localVersions).isEmpty,
               RelayProtocol.computeWant(localVersions: localVersions, remoteVersions: remoteVersions).isEmpty {
                ctx.lastSentHaveVersions = localVersions
                peerContexts[peerID] = ctx
                continue
            }

            ctx.lastSentHaveVersions = localVersions
            ctx.lastSentCount = 0
            ctx.lastReceivedCount = 0
            ctx.lastInsertedIds = []
            ctx.outboundFinished = false
            ctx.inboundFinished = false
            peerContexts[peerID] = ctx
            sendMessage(.have(RelayHave(boardId: boardId, versions: localVersions)), to: peerID)
        }
    }

    func resyncNow() {
        guard isRunning, let boardId = activeBoardId, let session, let cardsProvider else { return }
        let localVersions = RelayProtocol.buildHaveVersions(from: cardsProvider())
        for peerID in session.connectedPeers {
            guard var ctx = peerContexts[peerID] else { continue }
            ctx.lastSentHaveVersions = localVersions
            ctx.lastSentCount = 0
            ctx.lastReceivedCount = 0
            ctx.lastInsertedIds = []
            ctx.outboundFinished = false
            ctx.inboundFinished = false
            peerContexts[peerID] = ctx
            sendMessage(.have(RelayHave(boardId: boardId, versions: localVersions)), to: peerID)
        }
    }

    func requestComputeFromPeers() {
        guard isRunning, let session else { return }
        for peerID in session.connectedPeers {
            if peerContexts[peerID]?.canLendCompute == true {
                requestComputeForPendingPosts(from: peerID)
            }
        }
    }

    func notifyLocalPendingPostsChanged() {
        guard isRunning, !(canLendComputeProvider?() ?? false) else { return }
        requestComputeFromPeers()
    }

    // MARK: - Transport Lifecycle

    private func startTransport() {
        guard activeBoardId != nil else { return }
        let peerID = MCPeerID(displayName: localDisplayName)
        let mcSession = MCSession(peer: peerID, securityIdentity: nil, encryptionPreference: .required)
        let canLend = canLendComputeProvider?() ?? false
        let discoveryInfo: [String: String] = [
            "b": activeBoardHash,
            "k": String(localPublicKey.prefix(8)),
            "n": sessionNonce,
            "c": canLend ? "1" : "0",
        ]
        let advertiser = MCNearbyServiceAdvertiser(
            peer: peerID,
            discoveryInfo: discoveryInfo,
            serviceType: RelayProtocol.serviceType
        )
        let browser = MCNearbyServiceBrowser(
            peer: peerID,
            serviceType: RelayProtocol.serviceType
        )
        let adapter = SessionDelegateAdapter(owner: self)

        mcSession.delegate = adapter
        advertiser.delegate = adapter
        browser.delegate = adapter

        self.localPeerID = peerID
        self.session = mcSession
        self.advertiser = advertiser
        self.browser = browser
        self.delegateAdapter = adapter

        advertiser.startAdvertisingPeer()
        browser.startBrowsingForPeers()

        isRunning = true
        statusMessage = "Looking for nearby phones on this board…"
        publishPeers()
    }

    private func stopTransport() {
        for (_, ctx) in peerContexts {
            ctx.fallbackInviteTask?.cancel()
        }
        peerContexts.removeAll()
        inFlightBorrowedPostIds.removeAll()
        borrowedPostCount = 0
        isBorrowingCompute = false
        borrowedSummaryLine = nil
        computeStatusNote = nil
        advertiser?.stopAdvertisingPeer()
        browser?.stopBrowsingForPeers()
        session?.disconnect()
        advertiser?.delegate = nil
        browser?.delegate = nil
        session?.delegate = nil

        advertiser = nil
        browser = nil
        session = nil
        localPeerID = nil
        delegateAdapter = nil
        isRunning = false
        publishPeers()
    }

    // MARK: - Delegate Handlers (MainActor)

    fileprivate func handleFoundPeer(_ peerID: MCPeerID, discoveryInfo: [String: String]?) {
        guard isRunning, let info = discoveryInfo, info["b"] == activeBoardHash else {
            return
        }

        let peerKey = info["k"] ?? ""
        let peerNonce = info["n"] ?? ""
        let peerCanLend = info["c"] == "1"

        var ctx = peerContexts[peerID] ?? PeerSessionContext(
            infoId: Self.peerIdentifier(for: peerID),
            displayName: peerID.displayName,
            discoveryKeyPrefix: peerKey,
            discoveryNonce: peerNonce,
            state: .nearby,
            swappedCount: 0,
            canLendCompute: peerCanLend,
            modelVersion: nil,
            lentSortCount: 0,
            lentRequestsCount: 0,
            isServingSortRequest: false,
            pendingBorrowedPostIds: [],
            remoteVersions: nil,
            lastSentHaveVersions: nil,
            lastSentCount: 0,
            lastReceivedCount: 0,
            lastInsertedIds: [],
            outboundFinished: false,
            inboundFinished: false,
            fallbackInviteTask: nil
        )
        ctx.discoveryKeyPrefix = peerKey
        ctx.discoveryNonce = peerNonce
        if peerCanLend {
            ctx.canLendCompute = true
        }
        peerContexts[peerID] = ctx
        publishPeers()

        guard ctx.state == .nearby else { return }

        if shouldInitiateInvite(to: peerID, peerKeyPrefix: peerKey, peerNonce: peerNonce) {
            invitePeer(peerID)
        } else {
            ctx.fallbackInviteTask?.cancel()
            ctx.fallbackInviteTask = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(4))
                guard let self, self.isRunning else { return }
                if self.peerContexts[peerID]?.state == .nearby {
                    self.invitePeer(peerID)
                }
            }
            peerContexts[peerID] = ctx
        }
    }

    fileprivate func handleLostPeer(_ peerID: MCPeerID) {
        guard let ctx = peerContexts[peerID] else { return }
        ctx.fallbackInviteTask?.cancel()
        if ctx.state == .nearby {
            peerContexts.removeValue(forKey: peerID)
            publishPeers()
        }
    }

    fileprivate func handleInvitation(
        from peerID: MCPeerID,
        context: Data?,
        invitationHandler: @escaping (Bool, MCSession?) -> Void
    ) {
        guard isRunning,
              let session,
              let context,
              let incomingHash = String(data: context, encoding: .utf8),
              incomingHash == activeBoardHash else {
            invitationHandler(false, nil)
            return
        }

        if var existing = peerContexts[peerID] {
            existing.fallbackInviteTask?.cancel()
            existing.fallbackInviteTask = nil
            if existing.state == .nearby {
                existing.state = .connecting
            }
            peerContexts[peerID] = existing
        } else {
            peerContexts[peerID] = PeerSessionContext(
                infoId: Self.peerIdentifier(for: peerID),
                displayName: peerID.displayName,
                discoveryKeyPrefix: "",
                discoveryNonce: "",
                state: .connecting,
                swappedCount: 0,
                canLendCompute: false,
                modelVersion: nil,
                lentSortCount: 0,
                lentRequestsCount: 0,
                isServingSortRequest: false,
                pendingBorrowedPostIds: [],
                remoteVersions: nil,
                lastSentHaveVersions: nil,
                lastSentCount: 0,
                lastReceivedCount: 0,
                lastInsertedIds: [],
                outboundFinished: false,
                inboundFinished: false,
                fallbackInviteTask: nil
            )
        }
        publishPeers()
        invitationHandler(true, session)
    }

    fileprivate func handlePeerStateChange(_ peerID: MCPeerID, state: MCSessionState) {
        guard isRunning else { return }
        switch state {
        case .notConnected:
            if var ctx = peerContexts[peerID] {
                ctx.fallbackInviteTask?.cancel()
                ctx.state = .nearby
                ctx.remoteVersions = nil
                ctx.lastSentHaveVersions = nil
                ctx.isServingSortRequest = false
                if !ctx.pendingBorrowedPostIds.isEmpty {
                    inFlightBorrowedPostIds.subtract(ctx.pendingBorrowedPostIds)
                    ctx.pendingBorrowedPostIds.removeAll()
                    isBorrowingCompute = !inFlightBorrowedPostIds.isEmpty
                }
                peerContexts[peerID] = ctx
            }
            publishPeers()

        case .connecting:
            peerContexts[peerID]?.state = .connecting
            publishPeers()

        case .connected:
            var ctx = peerContexts[peerID] ?? PeerSessionContext(
                infoId: Self.peerIdentifier(for: peerID),
                displayName: peerID.displayName,
                discoveryKeyPrefix: "",
                discoveryNonce: "",
                state: .connected,
                swappedCount: 0,
                canLendCompute: false,
                modelVersion: nil,
                lentSortCount: 0,
                lentRequestsCount: 0,
                isServingSortRequest: false,
                pendingBorrowedPostIds: [],
                remoteVersions: nil,
                lastSentHaveVersions: nil,
                lastSentCount: 0,
                lastReceivedCount: 0,
                lastInsertedIds: [],
                outboundFinished: false,
                inboundFinished: false,
                fallbackInviteTask: nil
            )
            ctx.fallbackInviteTask?.cancel()
            ctx.fallbackInviteTask = nil
            ctx.state = .connected
            ctx.lastSentCount = 0
            ctx.lastReceivedCount = 0
            ctx.lastInsertedIds = []
            ctx.outboundFinished = false
            ctx.inboundFinished = false
            peerContexts[peerID] = ctx
            publishPeers()
            beginHandshake(with: peerID)

        @unknown default:
            break
        }
    }

    fileprivate func handleReceivedData(_ data: Data, from peerID: MCPeerID) {
        guard isRunning, let boardId = activeBoardId else { return }
        let message: RelayMessage
        do {
            message = try RelayProtocol.decodeWire(data)
        } catch {
            logger.warning("Dropped malformed/oversized relay message from \(peerID.displayName, privacy: .public)")
            return
        }

        Task { @MainActor [weak self] in
            await self?.processMessage(message, from: peerID, activeBoardId: boardId)
        }
    }

    fileprivate func handleTransportError(_ error: Error, context: String) {
        logger.warning("\(context, privacy: .public): \(error.localizedDescription, privacy: .public)")
        errorMessage = "Could not scan nearby: \(error.localizedDescription)"
    }

    // MARK: - Protocol Exchange

    private func beginHandshake(with peerID: MCPeerID) {
        guard let boardId = activeBoardId else { return }
        let canLend = canLendComputeProvider?() ?? false
        let modelVersion = canLend ? localModelVersionProvider?() : nil
        let calibrationProfiles = calibrationProfilesProvider?() ?? [:]
        let calibrationVersions: [String: Int]? = calibrationProfiles.isEmpty
            ? nil
            : Dictionary(uniqueKeysWithValues: calibrationProfiles.map { ($0.key.rawValue, $0.value.version) })
        let hello = RelayHello(
            protocolVersion: RelayProtocol.protocolVersion,
            boardId: boardId,
            displayName: localDisplayName,
            devicePublicKey: localPublicKey,
            canLendCompute: canLend,
            modelVersion: modelVersion,
            calibrationVersions: calibrationVersions
        )
        sendMessage(.hello(hello), to: peerID)

        let cards = cardsProvider?() ?? []
        let versions = RelayProtocol.buildHaveVersions(from: cards)
        peerContexts[peerID]?.lastSentHaveVersions = versions
        sendMessage(.have(RelayHave(boardId: boardId, versions: versions)), to: peerID)
    }

    private func processMessage(_ message: RelayMessage, from peerID: MCPeerID, activeBoardId: String) async {
        switch message {
        case let .hello(hello):
            guard hello.protocolVersion == RelayProtocol.protocolVersion,
                  hello.boardId == activeBoardId else {
                return
            }
            let cleanName = hello.displayName.trimmingCharacters(in: .whitespacesAndNewlines)
            if !cleanName.isEmpty {
                peerContexts[peerID]?.displayName = cleanName
            }
            peerContexts[peerID]?.canLendCompute = hello.canLendCompute
            peerContexts[peerID]?.modelVersion = hello.modelVersion
            publishPeers()

            // Synergy 11+12: Push newer calibration profiles than peer advertised.
            if let localProfiles = calibrationProfilesProvider?(), !localProfiles.isEmpty {
                let peerVersions = hello.calibrationVersions ?? [:]
                for (family, profile) in localProfiles where ConformalCalibrator.verifyCalibrationProfileSignature(profile) {
                    let remoteVersion = peerVersions[family.rawValue] ?? 0
                    if profile.version > remoteVersion {
                        sendMessage(
                            .calibrationProfile(RelayCalibrationProfile(boardId: activeBoardId, profile: profile)),
                            to: peerID
                        )
                    }
                }
            }

            if hello.canLendCompute && !(canLendComputeProvider?() ?? false) {
                requestComputeForPendingPosts(from: peerID)
            }

        case let .have(have):
            guard have.boardId == activeBoardId else { return }
            let localCards = cardsProvider?() ?? []
            let localVersions = RelayProtocol.buildHaveVersions(from: localCards)
            peerContexts[peerID]?.remoteVersions = have.versions

            let wantIds = RelayProtocol.computeWant(localVersions: localVersions, remoteVersions: have.versions)
            sendMessage(.want(RelayWant(boardId: activeBoardId, cardIds: wantIds)), to: peerID)

            if wantIds.isEmpty {
                peerContexts[peerID]?.lastReceivedCount = 0
                peerContexts[peerID]?.lastInsertedIds = []
                peerContexts[peerID]?.inboundFinished = true
                let sentCount = peerContexts[peerID]?.lastSentCount ?? 0
                sendMessage(.done(RelayDone(boardId: activeBoardId, sentCount: sentCount, receivedCount: 0)), to: peerID)
                finalizeExchangeIfReady(for: peerID)
            }

        case let .want(want):
            guard want.boardId == activeBoardId else { return }
            let wantedIds = Array(want.cardIds.prefix(RelayProtocol.maxCardsPerMessage))
            if wantedIds.isEmpty {
                peerContexts[peerID]?.lastSentCount = 0
                peerContexts[peerID]?.outboundFinished = true
                finalizeExchangeIfReady(for: peerID)
                return
            }

            let wantedSet = Set(wantedIds)
            let localCards = cardsProvider?() ?? []
            let cardsToSend = localCards
                .filter { wantedSet.contains($0.id) }
                .compactMap { RelayCard(card: $0) }
                .filter { $0.isWithinHopLimit() }

            do {
                let packed = try RelayProtocol.packCardsMessage(boardId: activeBoardId, cards: cardsToSend)
                sendRawWire(packed.data, to: peerID)
                peerContexts[peerID]?.lastSentCount = packed.sentCount
                peerContexts[peerID]?.outboundFinished = true
                finalizeExchangeIfReady(for: peerID)
            } catch {
                logger.error("Failed to pack cards message: \(error.localizedDescription, privacy: .public)")
                errorMessage = "Could not package notices for transfer."
            }

        case let .cards(cardsPayload):
            guard cardsPayload.boardId == activeBoardId else { return }
            let peerName = peerContexts[peerID]?.displayName ?? peerID.displayName
            let boundedCards = Array(cardsPayload.cards.prefix(RelayProtocol.maxCardsPerMessage))
            let validCards = boundedCards.filter { $0.isWithinHopLimit() && $0.verifySignature() }
            if validCards.count < boundedCards.count {
                logger.warning("Rejected \(boundedCards.count - validCards.count) invalid or over-hop relayed cards")
            }

            let result: RelayUpsertResult
            if let onVerifiedCards, !validCards.isEmpty {
                result = await onVerifiedCards(validCards, peerName)
            } else {
                result = RelayUpsertResult(insertedIds: [], updatedIds: [])
            }

            let appliedCount = result.insertedIds.count + result.updatedIds.count
            peerContexts[peerID]?.lastReceivedCount = appliedCount
            peerContexts[peerID]?.lastInsertedIds = result.insertedIds
            peerContexts[peerID]?.inboundFinished = true

            // Keep remoteVersions aligned with newly received cards so notifyLocalCardsChanged doesn't loop.
            for card in validCards {
                peerContexts[peerID]?.remoteVersions?[card.id] = RelayProtocol.versionHash(for: card)
            }

            let sentCount = peerContexts[peerID]?.lastSentCount ?? 0
            sendMessage(.done(RelayDone(boardId: activeBoardId, sentCount: sentCount, receivedCount: appliedCount)), to: peerID)
            finalizeExchangeIfReady(for: peerID)

        case let .done(done):
            guard done.boardId == activeBoardId else { return }
            if let ctx = peerContexts[peerID], done.receivedCount > ctx.lastSentCount {
                peerContexts[peerID]?.lastSentCount = done.receivedCount
            }
            if peerContexts[peerID]?.outboundFinished == true || peerContexts[peerID]?.inboundFinished == true {
                finalizeExchangeIfReady(for: peerID)
            }

        case let .sortRequest(request):
            guard request.boardId == activeBoardId else { return }
            guard let ctx = peerContexts[peerID] else { return }
            if ctx.isServingSortRequest {
                sendMessage(
                    .sortDeclined(RelaySortDeclined(boardId: activeBoardId, postId: request.postId, reason: "Busy sorting another note")),
                    to: peerID
                )
                return
            }
            if ctx.lentRequestsCount >= ComputeLending.maxRequestsPerPeerPerSession {
                sendMessage(
                    .sortDeclined(RelaySortDeclined(boardId: activeBoardId, postId: request.postId, reason: "Session lending limit reached")),
                    to: peerID
                )
                return
            }

            peerContexts[peerID]?.isServingSortRequest = true
            peerContexts[peerID]?.lentRequestsCount += 1
            defer {
                peerContexts[peerID]?.isServingSortRequest = false
            }

            guard let onSortRequest else {
                sendMessage(
                    .sortDeclined(RelaySortDeclined(boardId: activeBoardId, postId: request.postId, reason: "Sorting handler unavailable")),
                    to: peerID
                )
                return
            }

            let reply = await onSortRequest(request)
            sendMessage(reply, to: peerID)
            if case .sortResponse = reply {
                peerContexts[peerID]?.lentSortCount += 1
                publishPeers()
            }

        case let .sortResponse(response):
            guard response.boardId == activeBoardId else { return }
            inFlightBorrowedPostIds.remove(response.postId)
            peerContexts[peerID]?.pendingBorrowedPostIds.remove(response.postId)
            isBorrowingCompute = !inFlightBorrowedPostIds.isEmpty

            let peerName = peerContexts[peerID]?.displayName ?? peerID.displayName
            guard let onSortResponse else { return }
            let accepted = await onSortResponse(response, peerName)
            if accepted {
                peerContexts[peerID]?.lentSortCount += 1
                borrowedPostCount += 1
                let noun = borrowedPostCount == 1 ? "note" : "notes"
                borrowedSummaryLine = "Sorted \(borrowedPostCount) saved \(noun) on \(peerName) (dual-signed)."
                computeStatusNote = nil
                publishPeers()
            } else {
                computeStatusNote = "Rejected unverified sort result from \(peerName)."
            }

        case let .sortDeclined(declined):
            guard declined.boardId == activeBoardId else { return }
            inFlightBorrowedPostIds.remove(declined.postId)
            peerContexts[peerID]?.pendingBorrowedPostIds.remove(declined.postId)
            isBorrowingCompute = !inFlightBorrowedPostIds.isEmpty
            let peerName = peerContexts[peerID]?.displayName ?? peerID.displayName
            computeStatusNote = "\(peerName): \(declined.reason)"

        case let .calibrationProfile(payload):
            guard payload.boardId == activeBoardId,
                  ConformalCalibrator.verifyCalibrationProfileSignature(payload.profile) else {
                logger.warning("Rejected calibrationProfile with invalid board or signature")
                return
            }
            let peerName = peerContexts[peerID]?.displayName ?? peerID.displayName
            logger.debug("Received calibrationProfile v\(payload.profile.version) for \(payload.profile.modelFamily.rawValue, privacy: .public)")
            if let onCalibrationProfile {
                await onCalibrationProfile(payload.profile, peerName)
            }

        case let .quorumCheckRequest(request):
            guard request.boardId == activeBoardId,
                  CardSigner.verifyQuorumRequest(request) else {
                logger.warning("Rejected quorumCheckRequest with invalid signature")
                return
            }
            logger.debug("Received quorumCheckRequest for card \(request.cardId, privacy: .public)")
            if let onQuorumCheckRequest,
               let response = await onQuorumCheckRequest(request) {
                sendMessage(.quorumCheckResponse(response), to: peerID)
            }

        case let .quorumCheckResponse(response):
            guard response.boardId == activeBoardId,
                  CardSigner.verifyQuorumResponse(response) else {
                logger.warning("Rejected quorumCheckResponse with invalid signature")
                return
            }
            let peerName = peerContexts[peerID]?.displayName ?? peerID.displayName
            logger.debug("Received quorumCheckResponse for card \(response.cardId, privacy: .public)")
            if let onQuorumCheckResponse {
                await onQuorumCheckResponse(response, peerName)
            }
        }
    }

    func broadcastCalibrationProfile(_ profile: CalibrationProfileDoc) {
        guard isRunning,
              let boardId = activeBoardId,
              let session,
              ConformalCalibrator.verifyCalibrationProfileSignature(profile) else {
            return
        }
        let message = RelayMessage.calibrationProfile(
            RelayCalibrationProfile(boardId: boardId, profile: profile)
        )
        for peerID in session.connectedPeers {
            sendMessage(message, to: peerID)
        }
    }

    func requestQuorumCheck(_ request: RelayQuorumCheckRequest) {
        guard isRunning,
              let boardId = activeBoardId,
              request.boardId == boardId,
              CardSigner.verifyQuorumRequest(request),
              let session else {
            return
        }
        let message = RelayMessage.quorumCheckRequest(request)
        for peerID in session.connectedPeers {
            sendMessage(message, to: peerID)
        }
    }

    private func requestComputeForPendingPosts(from peerID: MCPeerID) {
        guard isRunning,
              let boardId = activeBoardId,
              let signer,
              let session,
              session.connectedPeers.contains(peerID),
              let ctx = peerContexts[peerID],
              ctx.canLendCompute else {
            return
        }

        let localUid = localUidProvider?()
        let pending = (pendingPostsProvider?() ?? [])
            .filter { post in
                guard post.aiSource == .pending else { return false }
                if let localUid, !localUid.isEmpty, post.authorUid != localUid { return false }
                if inFlightBorrowedPostIds.contains(post.id) { return false }
                let trimmed = post.rawText.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty, trimmed.count <= Router.onDeviceMaxChars else { return false }
                return !Router.isLikelyUnsupportedLanguage(post.rawText)
            }
            .prefix(4)

        guard !pending.isEmpty else { return }

        let knownStreets = knownStreetsProvider?() ?? []
        for post in pending {
            do {
                let req = try ComputeLending.makeSignedRequest(
                    boardId: boardId,
                    post: post,
                    knownStreets: knownStreets,
                    signer: signer
                )
                inFlightBorrowedPostIds.insert(post.id)
                peerContexts[peerID]?.pendingBorrowedPostIds.insert(post.id)
                isBorrowingCompute = true
                computeStatusNote = "Borrowing \(ctx.displayName)'s on-device model…"
                sendMessage(.sortRequest(req), to: peerID)
            } catch {
                logger.warning("Failed to sign sort request for post \(post.id, privacy: .public): \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    private func finalizeExchangeIfReady(for peerID: MCPeerID) {
        guard var ctx = peerContexts[peerID],
              ctx.outboundFinished,
              ctx.inboundFinished else {
            return
        }

        let total = ctx.lastSentCount + ctx.lastReceivedCount
        ctx.state = .synced
        ctx.swappedCount = total
        peerContexts[peerID] = ctx

        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        lastEvent = RelaySyncEvent(
            peerName: ctx.displayName,
            sentCount: ctx.lastSentCount,
            receivedCount: ctx.lastReceivedCount,
            insertedCardIds: ctx.lastInsertedIds,
            timestampMs: nowMs
        )
        publishPeers()
    }

    private func invitePeer(_ peerID: MCPeerID) {
        guard let browser, let session, let contextData = activeBoardHash.data(using: .utf8) else { return }
        peerContexts[peerID]?.fallbackInviteTask?.cancel()
        peerContexts[peerID]?.fallbackInviteTask = nil
        peerContexts[peerID]?.state = .connecting
        publishPeers()
        browser.invitePeer(peerID, to: session, withContext: contextData, timeout: 15)
    }

    private func shouldInitiateInvite(to peerID: MCPeerID, peerKeyPrefix: String, peerNonce: String) -> Bool {
        let localTuple = (localDisplayName, String(localPublicKey.prefix(8)), sessionNonce)
        let remoteTuple = (peerID.displayName, peerKeyPrefix, peerNonce)
        return localTuple < remoteTuple
    }

    private func sendMessage(_ message: RelayMessage, to peerID: MCPeerID) {
        do {
            let wire = try RelayProtocol.encodeWire(message)
            sendRawWire(wire, to: peerID)
        } catch {
            logger.error("Failed to encode relay message: \(error.localizedDescription, privacy: .public)")
        }
    }

    private func sendRawWire(_ data: Data, to peerID: MCPeerID) {
        guard let session, session.connectedPeers.contains(peerID) else { return }
        do {
            try session.send(data, toPeers: [peerID], with: .reliable)
        } catch {
            logger.warning("Failed to send \(data.count) bytes to \(peerID.displayName, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    private func publishPeers() {
        peers = peerContexts
            .values
            .map {
                RelayPeerInfo(
                    id: $0.infoId,
                    displayName: $0.displayName,
                    state: $0.state,
                    swappedCount: $0.swappedCount,
                    canLendCompute: $0.canLendCompute,
                    lentSortCount: $0.lentSortCount
                )
            }
            .sorted { lhs, rhs in
                lhs.displayName.localizedCaseInsensitiveCompare(rhs.displayName) == .orderedAscending
            }
    }

    private static func peerIdentifier(for peerID: MCPeerID) -> String {
        "\(peerID.displayName)-\(UInt(bitPattern: peerID.hash))"
    }

    static func sanitizePeerDisplayName(_ raw: String) -> String {
        let collapsed = raw
            .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let base = collapsed.isEmpty ? "Neighbor" : collapsed
        var bytesCount = 0
        var result = ""
        for ch in base {
            let len = String(ch).utf8.count
            if bytesCount + len > 63 { break }
            result.append(ch)
            bytesCount += len
        }
        return result.isEmpty ? "Neighbor" : result
    }
}

private final class SessionDelegateAdapter: NSObject,
    MCSessionDelegate,
    MCNearbyServiceAdvertiserDelegate,
    MCNearbyServiceBrowserDelegate,
    @unchecked Sendable {
    weak var owner: RelayService?

    init(owner: RelayService) {
        self.owner = owner
    }

    func session(_ session: MCSession, peer peerID: MCPeerID, didChange state: MCSessionState) {
        Task { @MainActor [weak owner] in
            owner?.handlePeerStateChange(peerID, state: state)
        }
    }

    func session(_ session: MCSession, didReceive data: Data, fromPeer peerID: MCPeerID) {
        Task { @MainActor [weak owner] in
            owner?.handleReceivedData(data, from: peerID)
        }
    }

    func session(
        _ session: MCSession,
        didReceive stream: InputStream,
        withName streamName: String,
        fromPeer peerID: MCPeerID
    ) {}

    func session(
        _ session: MCSession,
        didStartReceivingResourceWithName resourceName: String,
        fromPeer peerID: MCPeerID,
        with progress: Progress
    ) {}

    func session(
        _ session: MCSession,
        didFinishReceivingResourceWithName resourceName: String,
        fromPeer peerID: MCPeerID,
        at localURL: URL?,
        withError error: Error?
    ) {}

    func advertiser(
        _ advertiser: MCNearbyServiceAdvertiser,
        didReceiveInvitationFromPeer peerID: MCPeerID,
        withContext context: Data?,
        invitationHandler: @escaping (Bool, MCSession?) -> Void
    ) {
        Task { @MainActor [weak owner] in
            if let owner {
                owner.handleInvitation(from: peerID, context: context, invitationHandler: invitationHandler)
            } else {
                invitationHandler(false, nil)
            }
        }
    }

    func advertiser(_ advertiser: MCNearbyServiceAdvertiser, didNotStartAdvertisingPeer error: Error) {
        Task { @MainActor [weak owner] in
            owner?.handleTransportError(error, context: "Advertising failed")
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, foundPeer peerID: MCPeerID, withDiscoveryInfo info: [String: String]?) {
        Task { @MainActor [weak owner] in
            owner?.handleFoundPeer(peerID, discoveryInfo: info)
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, lostPeer peerID: MCPeerID) {
        Task { @MainActor [weak owner] in
            owner?.handleLostPeer(peerID)
        }
    }

    func browser(_ browser: MCNearbyServiceBrowser, didNotStartBrowsingForPeers error: Error) {
        Task { @MainActor [weak owner] in
            owner?.handleTransportError(error, context: "Browsing failed")
        }
    }
}
