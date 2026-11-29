import AVFoundation
import CoreImage.CIFilterBuiltins
import SwiftUI
import UIKit
import Vision

enum CarryInitialView: Equatable, Sendable {
    case hub
    case round
    case nearby
    case sound
    case picture
}

private enum CarryActiveView: Equatable {
    case hub
    case nearby
    case sound
    case picture
}

private enum CarryRoundMode: String, CaseIterable {
    case balanced = "Supplies and check-ins"
    case supplies = "Supplies only"

    var beta: Double {
        switch self {
        case .balanced: return 0.35
        case .supplies: return 0.0
        }
    }
}

private enum CarryTransferRole: Equatable {
    case send
    case receive
}

private struct CarryVerifiedNotice: Equatable {
    let summary: String
    let detail: String
}

private enum CarryTransferAlertKind: Equatable {
    case cameraDenied
    case micDenied
    case noise
    case signature
    case generic
}

private struct CarryTransferAlert: Equatable {
    let kind: CarryTransferAlertKind
    let message: String
}

private let carryTimeBudgets = [15, 20, 30, 45]

struct CarrySheet: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var initialView: CarryInitialView = .hub
    var initialSoundCardId: String? = nil
    #if DEBUG
    var initialSoundProfile: AcousticProfile? = nil
    #endif
    var onSelectCard: (CardDoc) -> Void

    @State private var activeView: CarryActiveView
    @State private var budgetMinutes: Int = 30
    @State private var roundMode: CarryRoundMode = .balanced
    @State private var nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    @State private var cachedTour: OrienteeringResult?

    @State private var packetScope: CarryPacketScope = .urgent
    @State private var singleCardId: String?

    // Sound state
    @StateObject private var acousticService = AcousticModemService()
    @State private var soundRole: CarryTransferRole
    @State private var soundProfile: AcousticProfile
    @State private var soundPlayProgress: Double = 0
    @State private var soundPlayTimer: Timer?
    @State private var soundVerified: CarryVerifiedNotice?
    @State private var soundAlert: CarryTransferAlert?

    #if DEBUG
    init(
        store: AppStore,
        initialView: CarryInitialView = .hub,
        initialSoundCardId: String? = nil,
        initialSoundProfile: AcousticProfile? = nil,
        onSelectCard: @escaping (CardDoc) -> Void
    ) {
        self.store = store
        self.initialView = initialView
        self.initialSoundCardId = initialSoundCardId
        self.initialSoundProfile = initialSoundProfile
        self.onSelectCard = onSelectCard

        let initialActive: CarryActiveView = switch initialView {
        case .hub, .round: .hub
        case .nearby: .nearby
        case .sound: .sound
        case .picture: .picture
        }
        _activeView = State(initialValue: initialActive)
        _singleCardId = State(initialValue: initialView == .sound ? initialSoundCardId : nil)
        _soundRole = State(initialValue: .send)
        _soundProfile = State(
            initialValue: initialSoundProfile ?? (initialSoundCardId != nil ? .roomFast : .radioSafe)
        )
    }
    #else
    init(
        store: AppStore,
        initialView: CarryInitialView = .hub,
        initialSoundCardId: String? = nil,
        onSelectCard: @escaping (CardDoc) -> Void
    ) {
        self.store = store
        self.initialView = initialView
        self.initialSoundCardId = initialSoundCardId
        self.onSelectCard = onSelectCard

        let initialActive: CarryActiveView = switch initialView {
        case .hub, .round: .hub
        case .nearby: .nearby
        case .sound: .sound
        case .picture: .picture
        }
        _activeView = State(initialValue: initialActive)
        _singleCardId = State(initialValue: initialView == .sound ? initialSoundCardId : nil)
        _soundRole = State(initialValue: .send)
        _soundProfile = State(initialValue: initialSoundCardId != nil ? .roomFast : .radioSafe)
    }
    #endif

    // Picture state
    @State private var pictureRole: CarryTransferRole = .send
    @State private var qrEncoder: FountainEncoder?
    @State private var qrPartIndex: Int = 0
    @State private var qrTotalParts: Int = 1
    @State private var qrCurrentCode: String = ""
    @State private var qrImage: UIImage?
    @State private var qrCycleTimer: Timer?
    @State private var qrCopied: Bool = false

    @State private var qrDecoder: FountainDecoder?
    @State private var qrScanning: Bool = false
    @State private var qrSolvedParts: Int = 0
    @State private var qrExpectedParts: Int = 0
    @State private var qrLastPartAtMs: Int64 = 0
    @State private var qrStalled: Bool = false
    @State private var qrStallTimer: Timer?
    @State private var manualCodeText: String = ""
    @State private var pictureVerified: CarryVerifiedNotice?
    @State private var pictureAlert: CarryTransferAlert?

    private var openCount: Int {
        store.cards.filter { $0.status != .resolved && ($0.duplicateOf?.isEmpty ?? true) }.count
    }

    private var unsentCount: Int {
        store.cards.filter(\.hasPendingWrites).count
    }

    private var hazardCount: Int {
        store.cards.filter { $0.status != .resolved && $0.hazard != nil }.count
    }

    private var streetDict: StreetDictionary {
        PorchCodec.buildStreetDictionary(store.boardMeta.streetNames)
    }

    private var activeSingleCard: CardDoc? {
        singleCardId.flatMap { id in store.cards.first { $0.id == id } }
    }

    private var outgoingCards: [CardDoc] {
        CarryPacketSelection.selectCards(from: store.cards, scope: packetScope, singleCard: activeSingleCard)
    }

    private var outgoingPacketData: Data? {
        try? CarryPacketSelection.encodeCompactCardsPacket(
            cards: store.cards,
            scope: packetScope,
            singleCard: activeSingleCard,
            boardId: store.authService.boardId,
            streetDict: streetDict,
            privateKey: store.signer.signingPrivateKey
        )?.data
    }

    private struct TourComputeKey: Equatable {
        let budgetMinutes: Int
        let roundMode: CarryRoundMode
        let nowMs: Int64
        let startNodeIdx: Int
        let pinnedCardIds: Set<String>
        let cardStateFingerprint: [String]
        let streetLastHeardMs: [String: Int64]
        let edgeCount: Int
        let streetCount: Int
    }

    private var tourComputeKey: TourComputeKey? {
        guard let map = store.neighborhoodMap, let graph = store.attributedStreetGraph else {
            return nil
        }
        return TourComputeKey(
            budgetMinutes: budgetMinutes,
            roundMode: roundMode,
            nowMs: nowMs,
            startNodeIdx: store.walkingRoundStartNodeIdx,
            pinnedCardIds: store.pinnedRoundCardIds,
            cardStateFingerprint: store.cards.map { "\($0.id)|\($0.status.rawValue)|\($0.urgency.rawValue)|\($0.duplicateOf ?? "")" },
            streetLastHeardMs: store.streetLastHeardMs,
            edgeCount: graph.edges.count,
            streetCount: map.streets.count
        )
    }

    private var severedCriticalCount: Int {
        var ids = Set<String>()
        if let topology = store.topologyAnalysis {
            for island in topology.isolatedIslands {
                ids.formUnion(island.criticalCardIds)
            }
        }
        if let tour = cachedTour {
            ids.formUnion(tour.unreachableCriticalCardIds)
        }
        return ids.count
    }

    private var staleStreetsSummary: [(id: String, name: String, hours: Int)] {
        guard let map = store.neighborhoodMap else { return [] }
        let nameById = Dictionary(uniqueKeysWithValues: map.streets.map { ($0.id, $0.name.isEmpty ? "Unnamed road" : $0.name) })
        return store.streetLastHeardMs.compactMap { (stId, ts) in
            let hours = Int((nowMs - ts) / 3_600_000)
            guard hours >= 2 else { return nil }
            return (stId, nameById[stId] ?? stId, hours)
        }
        .sorted { $0.hours > $1.hours }
        .prefix(3)
        .map { $0 }
    }

    private var activeNavigationBarHeightPreview: CGFloat { 220 }

    var body: some View {
        VStack(spacing: 0) {
            if activeView == .hub, let map = store.neighborhoodMap {
                ZStack(alignment: .top) {
                    NightMapView(
                        map: map,
                        placedCards: store.placedHazardCards,
                        hazardGraph: store.attributedStreetGraph,
                        topology: store.topologyAnalysis,
                        walkingTour: cachedTour,
                        hideKey: true,
                        mapHeight: activeNavigationBarHeightPreview,
                        onSelectCard: { card in
                            dismiss()
                            onSelectCard(card)
                        }
                    )
                    HStack {
                        Text("\(store.boardMeta.name) round")
                            .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.mapText)
                        Spacer()
                        Text(roundCaptionText)
                            .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote).monospacedDigit())
                            .foregroundStyle(PorchlightColor.mapText2)
                    }
                    .padding(.horizontal, 18)
                    .padding(.top, 14)
                }
                .frame(height: activeNavigationBarHeightPreview)
                .clipped()
                HairlineDivider()
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    SheetHeading(title: "Carry") {
                        stopAllSessions()
                        dismiss()
                    }

                    switch activeView {
                    case .hub:
                        hubSection
                    case .nearby:
                        nearbySubView
                    case .sound:
                        soundSubView
                    case .picture:
                        pictureSubView
                    }
                }
                .padding(.horizontal, 24)
                .padding(.top, 16)
                .padding(.bottom, 136)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .onAppear {
            nowMs = Int64(Date().timeIntervalSince1970 * 1000)
            singleCardId = initialView == .sound ? initialSoundCardId : nil
            switch initialView {
            case .hub, .round: activeView = .hub
            case .nearby:
                activeView = .nearby
                store.startRelay()
            case .sound:
                soundRole = .send
                #if DEBUG
                soundProfile = initialSoundProfile ?? (initialSoundCardId != nil ? .roomFast : .radioSafe)
                #else
                soundProfile = initialSoundCardId != nil ? .roomFast : .radioSafe
                #endif
                activeView = .sound
            case .picture:
                activeView = .picture
                startQrSenderLoop()
            }
        }
        .onDisappear {
            stopAllSessions()
        }
        .task(id: tourComputeKey) {
            guard let map = store.neighborhoodMap, let graph = store.attributedStreetGraph else {
                cachedTour = nil
                return
            }
            let placed = store.placedHazardCards
            let options = OrienteeringOptions(
                startNodeIdx: store.walkingRoundStartNodeIdx,
                budgetMinutes: Double(budgetMinutes),
                nowMs: nowMs,
                beta: roundMode.beta,
                pinnedCardIds: store.pinnedRoundCardIds,
                streetLastHeardMs: store.streetLastHeardMs
            )
            let tour = await Task.detached(priority: .userInitiated) {
                VolunteerRoutePlanner.solve(
                    placedCards: placed,
                    map: map,
                    graph: graph,
                    options: options
                )
            }.value
            guard !Task.isCancelled else { return }
            cachedTour = tour
            if store.activeWalkingTour != tour {
                store.activeWalkingTour = tour
            }
        }
        .onChange(of: acousticService.lastError) { _, newError in
            guard let newError, !newError.isEmpty else { return }
            acousticService.stopListening()
            soundAlert = CarryTransferAlert(
                kind: .noise,
                message: "Couldn't catch a clear signal over background noise. Hold closer, turn speaker up, or try Walkie-talkie safe."
            )
        }
    }

    private var roundCaptionText: String {
        if let tour = cachedTour, !tour.stops.isEmpty {
            return "\(tour.totalDistanceM) m · \(Int(tour.totalMinutes.rounded())) min"
        }
        return "No loop yet"
    }

    // MARK: - Hub View

    @ViewBuilder
    private var hubSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            sectionHeader("Your round", trailing: "On foot · no signal needed")

            if store.neighborhoodMap != nil, store.attributedStreetGraph != nil {
                if severedCriticalCount > 0 {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("\(severedCriticalCount) urgent \(severedCriticalCount == 1 ? "need is" : "needs are") in a cut-off area behind blocked roads.")
                            .font(PorchlightFont.sans(14, weight: .medium, relativeTo: .subheadline))
                            .foregroundStyle(PorchlightColor.critical)
                        Button("Send word by sound") {
                            singleCardId = nil
                            packetScope = .urgent
                            soundRole = .send
                            soundAlert = nil
                            soundVerified = nil
                            activeView = .sound
                        }
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.critical)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(PorchlightColor.critical, lineWidth: 1.5)
                        )
                        .buttonStyle(.plain)
                    }
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) {
                        Rectangle().fill(PorchlightColor.critical).frame(width: 3)
                    }
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 14) {
                        ForEach(carryTimeBudgets, id: \.self) { minVal in
                            underlinedTab(label: "\(minVal) min", selected: budgetMinutes == minVal) {
                                budgetMinutes = minVal
                                nowMs = Int64(Date().timeIntervalSince1970 * 1000)
                            }
                        }
                    }
                }
                .overlay(alignment: .bottom) { HairlineDivider() }

                HStack(spacing: 18) {
                    ForEach(CarryRoundMode.allCases, id: \.rawValue) { m in
                        underlinedTab(label: m.rawValue, selected: roundMode == m) {
                            roundMode = m
                        }
                    }
                    Spacer()
                }
                .overlay(alignment: .bottom) { HairlineDivider() }

                if let tour = cachedTour {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(
                            tour.stops.isEmpty
                            ? "No reachable stops within \(budgetMinutes) min"
                            : "\(tour.totalDistanceM) m · \(Int(tour.totalMinutes.rounded())) min round (\(tour.stops.count) \(tour.stops.count == 1 ? "stop" : "stops"))"
                        )
                        .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline).monospacedDigit())
                        .foregroundStyle(PorchlightColor.ink)

                        if !tour.avoidedHazardCardIds.isEmpty {
                            Text("Avoids \(tour.avoidedHazardCardIds.count) road \(tour.avoidedHazardCardIds.count == 1 ? "hazard" : "hazards")")
                                .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .caption))
                                .foregroundStyle(PorchlightColor.critical)
                        }
                    }
                    .padding(.top, 2)

                    if !tour.stops.isEmpty {
                        VStack(spacing: 0) {
                            ForEach(tour.stops) { stop in
                                stopRow(stop)
                                HairlineDivider()
                            }
                        }
                    }
                }
            } else {
                Text("Walking round planning unlocks when this board has a street map.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 8)
            }
        }

        VStack(alignment: .leading, spacing: 0) {
            sectionHeader("Hand it over", trailing: "Without signal")
            actionRow(
                title: "Phones nearby",
                trailing: "Open",
                detail: "Same street, iPhone or iPad. Swaps automatically nearby."
            ) {
                store.startRelay()
                activeView = .nearby
            }
            HairlineDivider()
            actionRow(
                title: "By sound",
                trailing: "Send or listen",
                detail: "Works across a room or through a walkie-talkie."
            ) {
                singleCardId = nil
                soundProfile = .radioSafe
                soundAlert = nil
                activeView = .sound
            }
            HairlineDivider()
            actionRow(
                title: "By picture",
                trailing: "Show or scan",
                detail: "Any phone or laptop with a camera."
            ) {
                pictureAlert = nil
                activeView = .picture
                if pictureRole == .send {
                    startQrSenderLoop()
                }
            }
        }

        VStack(alignment: .leading, spacing: 8) {
            sectionHeader("What you're carrying", trailing: "On this phone")
            VStack(alignment: .leading, spacing: 10) {
                Text("\(openCount) open \(openCount == 1 ? "notice" : "notices") ready · \(unsentCount) not sent yet · \(hazardCount) road \(hazardCount == 1 ? "hazard" : "hazards")")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
                HairlineDivider()
                Text(rulesLineText)
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
                HairlineDivider()
                Text(staleStreetsLineText)
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
            }
            .padding(.top, 2)
        }
    }

    private var rulesLineText: String {
        if let profile = store.calibrationProfilesList.first {
            let date = Date(timeIntervalSince1970: Double(profile.updatedAtMs) / 1000.0)
            let formatted = date.formatted(.dateTime.month(.abbreviated).day())
            return "Second-look rules from \(formatted) (helps phones spot urgent needs)"
        }
        return "Using starting second-look rules on this phone"
    }

    private var staleStreetsLineText: String {
        if staleStreetsSummary.isEmpty {
            return "All mapped streets have recent word."
        }
        let joined = staleStreetsSummary.map { "\($0.name) (\($0.hours)h)" }.joined(separator: ", ")
        return "Streets waiting to hear back: \(joined)"
    }

    private func stopRow(_ stop: OrienteeringTourStop) -> some View {
        let isPinned = stop.cardId.map { store.pinnedRoundCardIds.contains($0) } ?? false
        let card = stop.cardId.flatMap { cid in store.cards.first { $0.id == cid } }
        let isUrgentClock = stop.survivalClock?.state == .imminent || stop.survivalClock?.state == .overdue

        return HStack(alignment: .top, spacing: 12) {
            Text("\(stop.order)")
                .font(PorchlightFont.sans(12, weight: .bold, relativeTo: .caption).monospacedDigit())
                .foregroundStyle(PorchlightColor.ink)
                .frame(width: 22, height: 22)
                .background(PorchlightColor.paper)
                .overlay(
                    RoundedRectangle(cornerRadius: 3, style: .continuous)
                        .strokeBorder(PorchlightColor.night, lineWidth: 1.5)
                )
                .padding(.top, 2)

            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(stopKindWord(stop.kind) + (stop.streetName.map { " · \($0)" } ?? ""))
                        .font(PorchlightFont.sans(12.5, weight: .semibold, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                    Spacer()
                    Text("+\(Int(stop.arriveMinutes.rounded())) min")
                        .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
                        .foregroundStyle(PorchlightColor.ink2)
                }

                if let card {
                    Button {
                        dismiss()
                        onSelectCard(card)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(stop.label)
                                .font(PorchlightFont.sans(15, weight: .medium, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                                .multilineTextAlignment(.leading)
                            if isPinned {
                                Text("Added by you")
                                    .font(PorchlightFont.sans(12.5, weight: .semibold, relativeTo: .caption))
                                    .foregroundStyle(PorchlightColor.lampInk)
                            }
                            if let clockLabel = stop.survivalClock?.label {
                                Text(clockLabel)
                                    .font(PorchlightFont.sans(13, weight: isUrgentClock ? .semibold : .regular, relativeTo: .caption).monospacedDigit())
                                    .foregroundStyle(isUrgentClock ? PorchlightColor.critical : PorchlightColor.ink2)
                            }
                        }
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                } else {
                    Text(stop.label)
                        .font(PorchlightFont.sans(15, weight: .medium, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                }
            }

            if isPinned, let cid = stop.cardId {
                Button("Remove") {
                    store.togglePinToRound(cid)
                }
                .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.ink2)
                .underline()
                .frame(minWidth: 44, minHeight: 44)
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 10)
    }

    private func stopKindWord(_ kind: OrienteeringStopKind) -> String {
        switch kind {
        case .pickup: return "Pick up"
        case .dropoff: return "Deliver"
        case .needCheckin: return "Check in"
        case .dtnSweep: return "Walk street"
        }
    }

    // MARK: - Phones Nearby Sub-View

    private var nearbySubView: some View {
        VStack(alignment: .leading, spacing: 16) {
            subViewTopBar(title: "Phones nearby")

            Text(store.relayService.statusMessage)
                .font(PorchlightFont.sans(15, weight: .medium, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink)

            if let summary = store.relayService.summaryLine {
                Text(summary)
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                    .foregroundStyle(PorchlightColor.share)
            }

            if store.relayService.peers.isEmpty {
                Text("Looking for nearby iPhones and iPads on the same neighborhood board.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
            } else {
                VStack(spacing: 0) {
                    ForEach(store.relayService.peers) { peer in
                        HStack {
                            Text(peer.displayName)
                                .font(PorchlightFont.sans(15.5, weight: .semibold, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                            Spacer()
                            Text(nearbyPeerStatus(peer))
                                .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .subheadline).monospacedDigit())
                                .foregroundStyle(peer.state == .synced ? PorchlightColor.share : PorchlightColor.ink2)
                        }
                        .frame(minHeight: 44)
                        HairlineDivider()
                    }
                }
            }

            HStack(spacing: 12) {
                Button("Swap again") {
                    store.resyncRelay()
                }
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                .foregroundStyle(PorchlightColor.paper)
                .frame(maxWidth: .infinity, minHeight: 48)
                .background(PorchlightColor.ink)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .buttonStyle(.plain)

                if store.relayService.peers.contains(where: { ($0.state == .connected || $0.state == .synced) && $0.canLendCompute }) {
                    Button("Ask neighbor to sort") {
                        store.requestComputeFromPeers()
                    }
                    .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink)
                    .padding(.horizontal, 14)
                    .frame(minHeight: 48)
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(PorchlightColor.rule, lineWidth: 1.5)
                    )
                    .buttonStyle(.plain)
                }
            }
        }
    }

    private func nearbyPeerStatus(_ peer: RelayPeerInfo) -> String {
        switch peer.state {
        case .synced:
            let noun = peer.swappedCount == 1 ? "notice" : "notices"
            return "Swapped · \(peer.swappedCount) \(noun)"
        case .connected:
            return "Connected"
        case .connecting:
            return "Connecting…"
        case .nearby:
            return "In range"
        }
    }

    // MARK: - By Sound Sub-View

    private var soundSubView: some View {
        VStack(alignment: .leading, spacing: 16) {
            subViewTopBar(title: "By sound")

            roleTabPair(
                leftLabel: "Play to another phone",
                rightLabel: "Listen for another phone",
                selection: soundRole
            ) { newRole in
                stopAllSessions()
                soundAlert = nil
                soundRole = newRole
            }

            Text(
                soundRole == .send
                ? "Ask your neighbor to open Carry → By sound → Listen for another phone, then press Play."
                : "Hold your microphone near the other speaker or walkie-talkie before they press Play."
            )
            .font(PorchlightFont.sans(14, relativeTo: .subheadline))
            .foregroundStyle(PorchlightColor.ink2)

            if let alert = soundAlert {
                alertBox(alert) {
                    switch alert.kind {
                    case .noise:
                        Button("Listen again (walkie-talkie safe)") {
                            soundProfile = .radioSafe
                            startSoundListening()
                        }
                        .buttonStyle(.bordered)
                        Button("Switch to By picture") {
                            stopAllSessions()
                            pictureRole = .receive
                            activeView = .picture
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(PorchlightColor.ink2)
                    case .micDenied, .generic:
                        Button("Switch to By picture") {
                            stopAllSessions()
                            pictureRole = soundRole
                            activeView = .picture
                            if pictureRole == .send { startQrSenderLoop() }
                        }
                        .buttonStyle(.bordered)
                    case .signature:
                        Button("Discard") {
                            soundAlert = nil
                        }
                        .buttonStyle(.bordered)
                    case .cameraDenied:
                        EmptyView()
                    }
                }
            }

            if let verified = soundVerified {
                verifiedBox(verified, restartLabel: soundRole == .send ? "Send again" : "Listen for more") {
                    soundVerified = nil
                }
            }

            if soundRole == .send {
                HStack(spacing: 18) {
                    underlinedTab(label: "Walkie-talkie safe", selected: soundProfile == .radioSafe) {
                        soundProfile = .radioSafe
                    }
                    underlinedTab(label: "Across a table", selected: soundProfile == .roomFast) {
                        soundProfile = .roomFast
                    }
                    Spacer()
                }
                .overlay(alignment: .bottom) { HairlineDivider() }

                if acousticService.isPlaying || soundPlayProgress > 0, soundVerified == nil {
                    progressHairline(fraction: soundPlayProgress, isDevice: false, label: "Playing notices…")
                }

                if let data = outgoingPacketData {
                    let estSec = AcousticModemDSP.estimateDurationSec(packetLen: data.count, profile: soundProfile)
                    let sendingValue = activeSingleCard != nil
                        ? "1 notice (~\(String(format: "%.1f", estSec)) s)"
                        : "\(outgoingCards.count) \(packetScope == .urgent ? "urgent" : "open") \(outgoingCards.count == 1 ? "notice" : "notices") (~\(String(format: "%.1f", estSec)) s)"
                    VStack(spacing: 0) {
                        HairlineDivider()
                        kvRow("Sending", value: sendingValue)
                        if let single = activeSingleCard {
                            HairlineDivider()
                            kvRow("Notice", value: single.summary)
                        }
                        HairlineDivider()
                        kvRow("Check", value: "Signed by this phone · error-protected")
                        HairlineDivider()
                    }

                    Button {
                        playSoundPacket(data)
                    } label: {
                        Text(acousticService.isPlaying ? "Playing sound…" : "Play sound now")
                            .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .headline))
                            .foregroundStyle(PorchlightColor.paper)
                            .frame(maxWidth: .infinity, minHeight: 56)
                            .background(PorchlightColor.ink)
                            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    }
                    .accessibilityIdentifier("play-sound-now-button")
                    .disabled(acousticService.isPlaying)
                    .buttonStyle(.plain)
                } else {
                    Text("No open notices on this board to send yet.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)
                }
            } else {
                if acousticService.isListening, soundVerified == nil {
                    let expected = max(1, acousticService.rxProgress.bytesExpected)
                    let frac = acousticService.rxProgress.bytesExpected > 0
                        ? Double(acousticService.rxProgress.bytesReceived) / Double(expected)
                        : (acousticService.rxProgress.phase == .chirpLocked ? 0.15 : 0.05)
                    progressHairline(
                        fraction: frac,
                        isDevice: true,
                        label: acousticService.rxProgress.phase == .chirpLocked
                            ? "Signal caught — reading parts…"
                            : "Listening for nearby sound…"
                    )
                }

                Button {
                    if acousticService.isListening {
                        acousticService.stopListening()
                    } else {
                        startSoundListening()
                    }
                } label: {
                    Text(acousticService.isListening ? "Stop listening" : "Listen now")
                        .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .headline))
                        .foregroundStyle(PorchlightColor.paper)
                        .frame(maxWidth: .infinity, minHeight: 56)
                        .background(PorchlightColor.ink)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)
            }

            DisclosureGroup("More options") {
                VStack(alignment: .leading, spacing: 12) {
                    if activeSingleCard == nil {
                        scopeTabs
                    }
                    if let data = outgoingPacketData {
                        Button("Check sound signal on this phone") {
                            runLocalSoundCheck(data)
                        }
                        .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink)
                        .frame(minHeight: 44)
                        .buttonStyle(.bordered)
                    }
                }
                .padding(.top, 8)
            }
            .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
            .foregroundStyle(PorchlightColor.ink2)
        }
    }

    // MARK: - By Picture Sub-View

    private var pictureSubView: some View {
        VStack(alignment: .leading, spacing: 16) {
            subViewTopBar(title: "By picture")

            roleTabPair(
                leftLabel: "Show code on this screen",
                rightLabel: "Scan another screen",
                selection: pictureRole
            ) { newRole in
                stopAllSessions()
                pictureAlert = nil
                pictureRole = newRole
                if newRole == .send {
                    startQrSenderLoop()
                }
            }

            Text(
                pictureRole == .send
                ? "Ask your neighbor to open Carry → By picture → Scan another screen."
                : "Hold your camera steady toward the code on the other phone."
            )
            .font(PorchlightFont.sans(14, relativeTo: .subheadline))
            .foregroundStyle(PorchlightColor.ink2)

            if let alert = pictureAlert {
                alertBox(alert) {
                    switch alert.kind {
                    case .cameraDenied, .generic:
                        Button("Switch to By sound") {
                            stopAllSessions()
                            soundRole = pictureRole
                            activeView = .sound
                        }
                        .buttonStyle(.bordered)
                    case .signature:
                        Button("Discard & restart") {
                            pictureAlert = nil
                        }
                        .buttonStyle(.bordered)
                    case .micDenied, .noise:
                        EmptyView()
                    }
                }
            }

            if let verified = pictureVerified {
                verifiedBox(verified, restartLabel: pictureRole == .receive ? "Scan another" : "Show again") {
                    pictureVerified = nil
                    if pictureRole == .receive {
                        startCameraScanning()
                    }
                }
            }

            if pictureRole == .send {
                if let qrImage {
                    Image(uiImage: qrImage)
                        .interpolation(.none)
                        .resizable()
                        .scaledToFit()
                        .frame(maxWidth: 268, maxHeight: 268)
                        .padding(14)
                        .background(PorchlightColor.paper)
                        .overlay(
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .strokeBorder(PorchlightColor.rule, lineWidth: 1.5)
                        )
                        .frame(maxWidth: .infinity)
                        .accessibilityLabel("Code picture part \(max(1, qrPartIndex)) of \(max(1, qrTotalParts))")

                    Text("Showing part \(max(1, qrPartIndex)) of \(max(1, qrTotalParts)) · \(outgoingCards.count) \(outgoingCards.count == 1 ? "notice" : "notices") signed by this phone")
                        .font(PorchlightFont.sans(13.5, relativeTo: .subheadline).monospacedDigit())
                        .foregroundStyle(PorchlightColor.ink2)
                } else {
                    Text("No open notices on this board to hand over yet.")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)
                }
            } else {
                Button {
                    if qrScanning {
                        stopCameraScanning()
                    } else {
                        startCameraScanning()
                    }
                } label: {
                    Text(qrScanning ? "Pause camera scan" : "Start camera scan")
                        .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .headline))
                        .foregroundStyle(PorchlightColor.paper)
                        .frame(maxWidth: .infinity, minHeight: 56)
                        .background(PorchlightColor.ink)
                        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                }
                .buttonStyle(.plain)

                if qrScanning {
                    CarryCameraScannerView { scanned in
                        ingestScannedCode(scanned)
                    }
                    .frame(height: 240)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                    .overlay(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .strokeBorder(PorchlightColor.rule, lineWidth: 1.5)
                    )
                }

                if (qrScanning || qrSolvedParts > 0), pictureVerified == nil {
                    let frac = qrExpectedParts > 0 ? Double(qrSolvedParts) / Double(qrExpectedParts) : 0.1
                    let msg = qrExpectedParts > 0
                        ? "Read \(qrSolvedParts) of \(qrExpectedParts) parts"
                        : "Aim at the screen code…"
                    progressHairline(fraction: frac, isDevice: false, label: msg)
                }

                if qrStalled {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Scan paused — keeping \(qrSolvedParts) of \(max(1, qrExpectedParts)) parts")
                            .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline).monospacedDigit())
                            .foregroundStyle(PorchlightColor.ink)
                        Text("Keep the frame steady, tilt away from screen glare, or turn up brightness on the other phone.")
                            .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                            .foregroundStyle(PorchlightColor.ink2)
                        HStack(spacing: 12) {
                            Button("Keep waiting") {
                                qrLastPartAtMs = Int64(Date().timeIntervalSince1970 * 1000)
                                qrStalled = false
                            }
                            .buttonStyle(.bordered)
                            Button("Restart scan") {
                                startCameraScanning()
                            }
                            .buttonStyle(.plain)
                            .foregroundStyle(PorchlightColor.ink2)
                        }
                    }
                    .padding(.leading, 12)
                    .overlay(alignment: .leading) {
                        Rectangle().fill(PorchlightColor.ink2).frame(width: 3)
                    }
                }
            }

            DisclosureGroup("More options") {
                VStack(alignment: .leading, spacing: 12) {
                    scopeTabs
                    if pictureRole == .send, !qrCurrentCode.isEmpty {
                        Button(qrCopied ? "Copied code text" : "Copy code text") {
                            UIPasteboard.general.string = qrCurrentCode
                            qrCopied = true
                        }
                        .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                        .frame(minHeight: 44)
                        .buttonStyle(.bordered)
                    }
                    if pictureRole == .receive {
                        Text("Paste code text instead")
                            .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline))
                            .foregroundStyle(PorchlightColor.ink2)
                        TextField("Paste code text from another phone", text: $manualCodeText, axis: .vertical)
                            .lineLimit(3...5)
                            .textFieldStyle(.roundedBorder)
                        Button("Import code") {
                            ingestScannedCode(manualCodeText)
                        }
                        .disabled(manualCodeText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                        .buttonStyle(.bordered)
                    }
                }
                .padding(.top, 8)
            }
            .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
            .foregroundStyle(PorchlightColor.ink2)
        }
    }

    // MARK: - Shared UI Helpers

    private var scopeTabs: some View {
        HStack(spacing: 18) {
            underlinedTab(label: "Urgent first", selected: packetScope == .urgent) {
                packetScope = .urgent
                if activeView == .picture && pictureRole == .send { startQrSenderLoop() }
            }
            underlinedTab(label: "All open", selected: packetScope == .all) {
                packetScope = .all
                if activeView == .picture && pictureRole == .send { startQrSenderLoop() }
            }
            Spacer()
        }
        .overlay(alignment: .bottom) { HairlineDivider() }
    }

    private func subViewTopBar(title: String) -> some View {
        VStack(spacing: 0) {
            HStack {
                Button {
                    stopAllSessions()
                    singleCardId = nil
                    activeView = .hub
                } label: {
                    Text("← Back to Carry")
                        .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink2)
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                Spacer()
                Text(title)
                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
            }
            HairlineDivider()
        }
    }

    private func roleTabPair(
        leftLabel: String,
        rightLabel: String,
        selection: CarryTransferRole,
        onSelect: @escaping (CarryTransferRole) -> Void
    ) -> some View {
        HStack(spacing: 0) {
            underlinedTab(label: leftLabel, selected: selection == .send, fullWidth: true) {
                onSelect(.send)
            }
            underlinedTab(label: rightLabel, selected: selection == .receive, fullWidth: true) {
                onSelect(.receive)
            }
        }
        .overlay(alignment: .bottom) { HairlineDivider() }
    }

    private func underlinedTab(
        label: String,
        selected: Bool,
        fullWidth: Bool = false,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            Text(label)
                .font(PorchlightFont.sans(14, weight: selected ? .semibold : .medium, relativeTo: .subheadline).monospacedDigit())
                .foregroundStyle(selected ? PorchlightColor.ink : PorchlightColor.ink2)
                .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
                .frame(minWidth: 48)
                .overlay(alignment: .bottom) {
                    if selected {
                        Rectangle()
                            .fill(PorchlightColor.ink)
                            .frame(height: 2)
                    }
                }
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private func progressHairline(fraction: Double, isDevice: Bool, label: String) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label)
                .font(PorchlightFont.sans(14, relativeTo: .subheadline).monospacedDigit())
                .foregroundStyle(isDevice ? PorchlightColor.lampInk : PorchlightColor.ink2)
            GeometryReader { geo in
                let w = max(8, geo.size.width * min(1, max(0.05, fraction)))
                ZStack(alignment: .leading) {
                    Rectangle().fill(PorchlightColor.rule).frame(height: 2)
                    Rectangle()
                        .fill(isDevice ? PorchlightColor.lampEdge : PorchlightColor.ink)
                        .frame(width: w, height: 2)
                        .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: fraction)
                }
            }
            .frame(height: 4)
        }
    }

    private func alertBox<Actions: View>(_ alert: CarryTransferAlert, @ViewBuilder actions: () -> Actions) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(alert.message)
                .font(PorchlightFont.sans(14, weight: .medium, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.critical)
            HStack(spacing: 12) {
                actions()
            }
        }
        .padding(.leading, 12)
        .overlay(alignment: .leading) {
            Rectangle().fill(PorchlightColor.critical).frame(width: 3)
        }
    }

    private func verifiedBox(_ notice: CarryVerifiedNotice, restartLabel: String, onRestart: @escaping () -> Void) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(notice.summary)
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                .foregroundStyle(PorchlightColor.share)
            Text(notice.detail)
                .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.ink2)
            HStack(spacing: 12) {
                Button("Done") {
                    soundVerified = nil
                    pictureVerified = nil
                    singleCardId = nil
                    activeView = .hub
                }
                .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.paper)
                .padding(.horizontal, 18)
                .frame(minHeight: 44)
                .background(PorchlightColor.ink)
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .buttonStyle(.plain)

                Button(restartLabel, action: onRestart)
                    .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink)
                    .frame(minHeight: 44)
                    .buttonStyle(.plain)
            }
        }
        .padding(.leading, 12)
        .overlay(alignment: .leading) {
            Rectangle().fill(PorchlightColor.share).frame(width: 3)
        }
    }

    private func kvRow(_ label: String, value: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label)
                .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                .foregroundStyle(PorchlightColor.ink2)
            Spacer()
            Text(value)
                .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline).monospacedDigit())
                .foregroundStyle(PorchlightColor.ink)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
        }
        .padding(.vertical, 10)
    }

    private func sectionHeader(_ title: String, trailing: String) -> some View {
        VStack(spacing: 6) {
            HStack(alignment: .firstTextBaseline) {
                Text(title)
                    .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                    .foregroundStyle(PorchlightColor.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer()
                Text(trailing)
                    .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink2)
            }
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
        }
    }

    private func actionRow(title: String, trailing: String, detail: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 3) {
                HStack(alignment: .firstTextBaseline) {
                    Text(title)
                        .font(PorchlightFont.sans(15.5, weight: .semibold, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.ink)
                    Spacer()
                    Text(trailing)
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                }
                Text(detail)
                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
            }
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .padding(.vertical, 10)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    // MARK: - Actions & Wire Handling

    private func stopAllSessions() {
        soundPlayTimer?.invalidate()
        soundPlayTimer = nil
        qrCycleTimer?.invalidate()
        qrCycleTimer = nil
        qrStallTimer?.invalidate()
        qrStallTimer = nil
        qrScanning = false
        acousticService.stopListening()
        if activeView == .nearby {
            store.stopRelay()
        }
    }

    private func playSoundPacket(_ data: Data) {
        soundAlert = nil
        soundVerified = nil
        soundPlayProgress = 0.05
        let est = max(0.5, AcousticModemDSP.estimateDurationSec(packetLen: data.count, profile: soundProfile))
        let start = Date()
        soundPlayTimer?.invalidate()
        soundPlayTimer = Timer.scheduledTimer(withTimeInterval: 0.15, repeats: true) { _ in
            Task { @MainActor in
                let elapsed = Date().timeIntervalSince(start)
                soundPlayProgress = min(0.96, elapsed / est)
            }
        }
        Task {
            await acousticService.sendPacket(data, profile: soundProfile)
            soundPlayTimer?.invalidate()
            soundPlayTimer = nil
            soundPlayProgress = 1.0
            if let err = acousticService.lastError, !err.isEmpty {
                soundAlert = CarryTransferAlert(kind: .generic, message: "Could not play sound cleanly.")
            } else {
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                soundVerified = CarryVerifiedNotice(
                    summary: "Played \(outgoingCards.count) \(outgoingCards.count == 1 ? "notice" : "notices") · signed by this phone",
                    detail: "Ask the neighbor if their phone saved them cleanly."
                )
            }
        }
    }

    private func startSoundListening() {
        soundAlert = nil
        soundVerified = nil
        AVAudioApplication.requestRecordPermission { granted in
            Task { @MainActor in
                guard granted else {
                    soundAlert = CarryTransferAlert(
                        kind: .micDenied,
                        message: "Microphone access is blocked. Allow microphone in Settings or switch to By picture."
                    )
                    return
                }
                acousticService.startListening { decoded in
                    Task { @MainActor in
                        acousticService.stopListening()
                        handleIncomingWireData(decoded.packetData, carrier: .sound)
                    }
                }
            }
        }
    }

    private func runLocalSoundCheck(_ data: Data) {
        soundAlert = nil
        guard let samples = try? AcousticModemDSP.encodePacketToAudio(data, profile: soundProfile),
              case let .success(decoded) = AcousticModemDSP.decodeAudioToPacket(samples) else {
            soundAlert = CarryTransferAlert(
                kind: .noise,
                message: "Local sound check did not pass cleanly. Try Walkie-talkie safe mode."
            )
            return
        }
        handleIncomingWireData(decoded.packetData, carrier: .sound, isSelfCheck: true)
    }

    private func startQrSenderLoop() {
        qrCycleTimer?.invalidate()
        qrCycleTimer = nil
        guard let data = outgoingPacketData,
              let encoder = try? FountainEncoder(data: data, sessionId: UInt16.random(in: 1...UInt16.max)) else {
            qrImage = nil
            qrCurrentCode = ""
            return
        }
        qrEncoder = encoder
        qrTotalParts = encoder.k
        qrPartIndex = 1
        stepQrFrame(encoder: encoder, part: 1)

        guard encoder.k > 1 else { return }
        let interval = reduceMotion ? 0.75 : 0.28
        var nextPart = 1
        qrCycleTimer = Timer.scheduledTimer(withTimeInterval: interval, repeats: true) { _ in
            Task { @MainActor in
                nextPart = (nextPart % encoder.k) + 1
                stepQrFrame(encoder: encoder, part: nextPart)
            }
        }
    }

    private func stepQrFrame(encoder: FountainEncoder, part: Int) {
        let drop = encoder.nextDroplet()
        qrPartIndex = part
        qrCurrentCode = drop.base45
        qrImage = makeQrImage(from: drop.base45)
    }

    private func makeQrImage(from string: String) -> UIImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(string.utf8)
        filter.correctionLevel = "L"
        guard let outputImage = filter.outputImage else { return nil }
        let scaled = outputImage.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        let ctx = CIContext()
        guard let cg = ctx.createCGImage(scaled, from: scaled.extent) else { return nil }
        return UIImage(cgImage: cg)
    }

    private func startCameraScanning() {
        pictureAlert = nil
        pictureVerified = nil
        qrStalled = false
        qrSolvedParts = 0
        qrExpectedParts = 0
        qrLastPartAtMs = 0
        qrDecoder = FountainDecoder()

        let status = AVCaptureDevice.authorizationStatus(for: .video)
        if status == .denied || status == .restricted {
            pictureAlert = CarryTransferAlert(
                kind: .cameraDenied,
                message: "Camera access is blocked. Allow Camera in Settings or switch to By sound."
            )
            return
        }
        qrScanning = true
        qrStallTimer?.invalidate()
        qrStallTimer = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { _ in
            Task { @MainActor in
                guard qrScanning, qrSolvedParts > 0, qrExpectedParts > 0, pictureVerified == nil else { return }
                let now = Int64(Date().timeIntervalSince1970 * 1000)
                if qrLastPartAtMs > 0 && now - qrLastPartAtMs > 4000 {
                    qrStalled = true
                }
            }
        }
    }

    private func stopCameraScanning() {
        qrStallTimer?.invalidate()
        qrStallTimer = nil
        qrScanning = false
        qrStalled = false
    }

    private func ingestScannedCode(_ rawCode: String) {
        let trimmed = rawCode.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        if qrDecoder == nil { qrDecoder = FountainDecoder() }
        guard let decoder = qrDecoder,
              let status = try? decoder.addBase45Droplet(trimmed) else {
            return
        }
        qrLastPartAtMs = Int64(Date().timeIntervalSince1970 * 1000)
        qrStalled = false
        switch status {
        case let .inProgress(_, k, solvedCount, _):
            qrExpectedParts = k
            qrSolvedParts = solvedCount
        case let .complete(_, k, _, data, _):
            qrExpectedParts = k
            qrSolvedParts = k
            stopCameraScanning()
            qrDecoder = nil
            handleIncomingWireData(data, carrier: .qr)
        }
    }

    private func handleIncomingWireData(_ data: Data, carrier: ZeroRadioCarrier, isSelfCheck: Bool = false) {
        do {
            let decoded = try PorchCodec.decodeWirePacket(
                data,
                expectedBoardId: store.authService.boardId,
                streetDict: streetDict
            )
            let now = Int64(Date().timeIntervalSince1970 * 1000)
            switch decoded.body {
            case let .compactCards(compact):
                let docs = compact.map {
                    PorchCodec.compactCardToCardDoc(
                        $0,
                        carrier: carrier,
                        senderPubKeyBase64: decoded.senderPubKeyBase64,
                        signatureBase64: decoded.signatureBase64,
                        receivedAtMs: now
                    )
                }
                if !isSelfCheck {
                    Task { await store.importZeroRadioCards(docs) }
                }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let notice = CarryVerifiedNotice(
                    summary: isSelfCheck
                        ? "Sound check passed (\(docs.count) \(docs.count == 1 ? "notice" : "notices"))"
                        : "Added \(docs.count) \(docs.count == 1 ? "notice" : "notices") · signatures checked",
                    detail: isSelfCheck
                        ? "Speaker packet encoding and signature verification worked on this phone."
                        : "Saved onto this phone without signal."
                )
                if carrier == .sound { soundVerified = notice } else { pictureVerified = notice }

            case let .calibrationProfile(profile):
                Task { await store.importCalibrationProfile(profile, origin: .relay) }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let notice = CarryVerifiedNotice(
                    summary: "Received second-look rules · signatures checked",
                    detail: "Saved onto this phone for sorting offline."
                )
                if carrier == .sound { soundVerified = notice } else { pictureVerified = notice }

            case let .sortRequest(request):
                Task { await store.handleZeroRadioSortRequest(request) }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let notice = CarryVerifiedNotice(
                    summary: "Sorted neighbor's note · signature checked",
                    detail: "Prepared a signed reply you can hand back."
                )
                if carrier == .sound { soundVerified = notice } else { pictureVerified = notice }

            case let .sortResponse(response):
                Task { await store.handleZeroRadioSortResponse(response) }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let notice = CarryVerifiedNotice(
                    summary: "Received help for your note from \(response.sorterName)",
                    detail: "Verified and saved onto this phone."
                )
                if carrier == .sound { soundVerified = notice } else { pictureVerified = notice }

            case let .fullRelayBundle(relayCards):
                let docs = relayCards.map { rc in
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
                        duplicateOf: rc.duplicateOf,
                        geo: rc.geo,
                        status: rc.status,
                        aiSource: rc.aiSource,
                        routeCode: rc.routeCode,
                        routeReason: rc.routeReason,
                        fallbackReason: rc.fallbackReason,
                        latencyMs: rc.latencyMs,
                        modelVersion: rc.modelVersion,
                        authorUid: rc.authorUid,
                        authorName: rc.authorName,
                        clientCreatedAt: rc.clientCreatedAt,
                        createdAtMs: rc.clientCreatedAt,
                        hasPendingWrites: true,
                        authorKey: rc.authorKey,
                        sig: rc.sig,
                        relayedBy: rc.relayedBy,
                        relayedByName: rc.relayedByName,
                        relayHops: rc.relayHops,
                        statusUpdatedAt: rc.statusUpdatedAt,
                        sortedByName: rc.sortedByName,
                        sortedByKey: rc.sortedByKey,
                        sortedBySig: rc.sortedBySig,
                        conformalScore: rc.conformalScore,
                        conformalThreshold: rc.conformalThreshold,
                        needsSecondCheck: rc.needsSecondCheck ?? false,
                        deferredFromOnDevice: rc.deferredFromOnDevice ?? false,
                        calibrationProfileVersion: rc.calibrationProfileVersion,
                        hazard: rc.hazard,
                        deadline: rc.deadline,
                        supplyCapability: rc.supplyCapability
                    )
                }
                Task { await store.importZeroRadioCards(docs) }
                UINotificationFeedbackGenerator().notificationOccurred(.success)
                let notice = CarryVerifiedNotice(
                    summary: "Added \(docs.count) \(docs.count == 1 ? "notice" : "notices") · signatures checked",
                    detail: "Saved onto this phone without signal."
                )
                if carrier == .sound { soundVerified = notice } else { pictureVerified = notice }
            }
        } catch {
            let alert = CarryTransferAlert(
                kind: .signature,
                message: "Signature check did not match — could be from another neighborhood board or changed. Check in person before acting."
            )
            if carrier == .sound { soundAlert = alert } else { pictureAlert = alert }
        }
    }
}

private struct CarryCameraScannerView: UIViewRepresentable {
    let onCode: (String) -> Void

    func makeCoordinator() -> Coordinator {
        Coordinator(onCode: onCode)
    }

    func makeUIView(context: Context) -> PreviewView {
        let view = PreviewView()
        context.coordinator.start(in: view)
        return view
    }

    func updateUIView(_ uiView: PreviewView, context: Context) {}

    static func dismantleUIView(_ uiView: PreviewView, coordinator: Coordinator) {
        coordinator.stop()
    }

    final class PreviewView: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var previewLayer: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
    }

    final class Coordinator: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate, @unchecked Sendable {
        private let onCode: (String) -> Void
        private let session = AVCaptureSession()
        private let queue = DispatchQueue(label: "com.porchlight.carry.scanner")
        private var started = false

        init(onCode: @escaping (String) -> Void) {
            self.onCode = onCode
        }

        func start(in container: PreviewView) {
            guard !started else { return }
            started = true
            container.previewLayer.session = session
            container.previewLayer.videoGravity = .resizeAspectFill
            queue.async { [session, self] in
                guard let device = AVCaptureDevice.default(for: .video),
                      let input = try? AVCaptureDeviceInput(device: device),
                      session.canAddInput(input) else { return }
                session.addInput(input)
                let output = AVCaptureVideoDataOutput()
                output.setSampleBufferDelegate(self, queue: self.queue)
                if session.canAddOutput(output) {
                    session.addOutput(output)
                }
                session.startRunning()
            }
        }

        func stop() {
            queue.async { [session] in
                if session.isRunning { session.stopRunning() }
            }
        }

        func captureOutput(
            _ output: AVCaptureOutput,
            didOutput sampleBuffer: CMSampleBuffer,
            from connection: AVCaptureConnection
        ) {
            guard let px = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
            let request = VNDetectBarcodesRequest()
            request.symbologies = [.qr]
            let handler = VNImageRequestHandler(cvPixelBuffer: px, orientation: .up)
            try? handler.perform([request])
            for obs in request.results ?? [] {
                if let payload = obs.payloadStringValue {
                    Task { @MainActor in
                        onCode(payload)
                    }
                }
            }
        }
    }
}
