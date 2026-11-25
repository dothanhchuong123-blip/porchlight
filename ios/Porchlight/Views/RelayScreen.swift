import SwiftUI

struct RelayScreen: View {
    @Bindable var store: AppStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @State private var showingZeroRadio = false

    private var hasConnectedPeer: Bool {
        store.relayService.peers.contains { $0.state == .connected || $0.state == .synced }
    }

    private var openUniqueCount: Int {
        store.cards.filter { $0.status == .open && ($0.duplicateOf?.isEmpty ?? true) }.count
    }

    private var computeLendingPeer: RelayPeerInfo? {
        store.relayService.peers.first {
            ($0.state == .connected || $0.state == .synced) && $0.canLendCompute
        }
    }

    private var ownPendingCount: Int {
        let uid = store.authService.uid
        return store.pendingPosts.filter { post in
            if let uid, !uid.isEmpty {
                return post.authorUid == uid
            }
            return true
        }.count
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SheetHeading(title: "Nearby") { dismiss() }

                statusSection

                if let error = store.relayService.errorMessage {
                    Text(error)
                        .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.critical)
                }

                peersSection

                actionsSection

                suggestionsSection
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .foregroundStyle(PorchlightColor.ink)
        .onAppear {
            store.startRelay()
        }
        .onDisappear {
            store.stopRelay()
        }
        .onChange(of: scenePhase) { _, newPhase in
            store.setRelayForeground(newPhase == .active)
        }
        .sheet(isPresented: $showingZeroRadio) {
            ZeroRadioShareSheet(
                boardId: store.authService.boardId,
                streetNames: store.boardMeta.streetNames,
                cards: store.cards,
                calibrationProfile: store.calibrationProfilesByFamily[.appleFoundationModels] ?? store.calibrationProfilesList.first,
                signingPrivateKey: store.signer.signingPrivateKey,
                onImportedCards: { imported in
                    Task { await store.importZeroRadioCards(imported) }
                },
                onImportedCalibration: { profile in
                    Task { await store.importCalibrationProfile(profile, origin: .relay) }
                },
                onSortRequestReceived: { request in
                    await store.handleZeroRadioSortRequest(request)
                },
                onSortResponseReceived: { response in
                    Task { await store.handleZeroRadioSortResponse(response) }
                }
            )
            .presentationDetents([.large])
            .presentationCornerRadius(26)
        }
    }

    private var statusSection: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(store.boardMeta.name)
                .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.ink3)

            Text(store.relayService.summaryLine ?? store.relayService.statusMessage)
                .font(PorchlightFont.quote)
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityIdentifier("relay-summary-line")

            if store.isEffectivelyOffline {
                Text("Works in airplane mode when Wi-Fi and Bluetooth are turned on.")
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
            }

            if store.relayService.isBorrowingCompute {
                VStack(alignment: .leading, spacing: 6) {
                    ProgressRuleView(color: PorchlightColor.lampEdge)
                    Text(store.relayService.computeStatusNote ?? "Borrowing a nearby device's on-device model…")
                        .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.lampInk)
                }
                .padding(.top, 4)
            } else if let borrowed = store.relayService.borrowedSummaryLine {
                Text(borrowed)
                    .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.lampInk)
                    .accessibilityIdentifier("relay-borrowed-summary")
            } else if let note = store.relayService.computeStatusNote {
                Text(note)
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
            }
        }
    }

    private var peersSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Phones in range")
                        .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    if !store.relayService.peers.isEmpty {
                        Text("\(store.relayService.peers.count)")
                            .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
                            .foregroundStyle(PorchlightColor.ink3)
                    }
                }
                HairlineDivider(color: PorchlightColor.ink, height: 1.5)
            }

            if store.relayService.peers.isEmpty {
                Text("Open Relay on another Porchlight device on this board to swap notices in person.")
                    .font(PorchlightFont.sans(14.5, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 6)
            } else {
                ForEach(store.relayService.peers) { peer in
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(peer.displayName)
                                .font(PorchlightFont.sans(15.5, weight: .medium, relativeTo: .body))
                                .foregroundStyle(PorchlightColor.ink)
                            Spacer()
                            Text(peerStatusText(peer))
                                .font(PorchlightFont.sans(13.5, relativeTo: .footnote).monospacedDigit())
                                .foregroundStyle(peer.state == .synced ? PorchlightColor.share : PorchlightColor.ink3)
                        }
                        if peer.canLendCompute || peer.lentSortCount > 0 {
                            let details = [
                                peer.canLendCompute ? "Ready to sort" : nil,
                                peer.lentSortCount > 0 ? "Sorted \(peer.lentSortCount)" : nil,
                            ].compactMap { $0 }.joined(separator: " · ")
                            Text(details)
                                .font(PorchlightFont.sans(12.5, weight: .medium, relativeTo: .caption))
                                .foregroundStyle(PorchlightColor.lampInk)
                        }
                    }
                    .padding(.vertical, 8)
                    if peer.id != store.relayService.peers.last?.id {
                        HairlineDivider()
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var actionsSection: some View {
        let canBorrow = ownPendingCount > 0 && computeLendingPeer != nil
        VStack(spacing: 10) {
            Button("Share by QR or sound") {
                showingZeroRadio = true
            }
            .buttonStyle(PorchlightButtonStyle(primary: false))
            .accessibilityIdentifier("relay-zero-radio-button")

            if canBorrow, let peer = computeLendingPeer {
                let noun = ownPendingCount == 1 ? "note" : "notes"
                Button("Sort \(ownPendingCount) saved \(noun) on \(peer.displayName)") {
                    store.requestComputeFromPeers()
                }
                .buttonStyle(PorchlightButtonStyle())
                .disabled(store.relayService.isBorrowingCompute)
                .accessibilityIdentifier("relay-borrow-compute-button")
            }

            if hasConnectedPeer {
                Button("Swap again") {
                    store.resyncRelay()
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))
                .accessibilityIdentifier("relay-resync-button")
            }

            if openUniqueCount >= 2 {
                Button("Check board for matches") {
                    Task {
                        await store.runMergeCheck(newCardIds: nil)
                    }
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))
                .disabled(store.isCheckingMerges)
                .accessibilityIdentifier("relay-check-matches-button")
            }
        }
    }

    private var suggestionsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Suggested connections")
                        .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink)
                        .accessibilityAddTraits(.isHeader)
                    Spacer()
                    if let source = store.lastMergeSource {
                        Text(source == .onDevice ? "Checked on this phone" : "Checked in the cloud")
                            .font(PorchlightFont.sans(12.5, weight: .medium, relativeTo: .caption))
                            .foregroundStyle(source == .onDevice ? PorchlightColor.lampInk : PorchlightColor.cloudInk)
                    }
                }
                HairlineDivider(color: PorchlightColor.ink, height: 1.5)
            }

            if store.isCheckingMerges {
                VStack(alignment: .leading, spacing: 8) {
                    ProgressRuleView(
                        color: store.effectiveOnDeviceStatus == .available
                            ? PorchlightColor.lampEdge
                            : PorchlightColor.cloudInk
                    )
                    Text("Checking nearby notices…")
                        .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink2)
                }
                .padding(.vertical, 6)
            }

            if store.mergeSuggestions.isEmpty && !store.isCheckingMerges {
                Text(store.mergeNote ?? "Possible duplicate reports and nearby matches will appear here after notices swap.")
                    .font(PorchlightFont.sans(14.5, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 6)
            } else {
                ForEach(store.mergeSuggestions) { suggestion in
                    suggestionRow(suggestion)
                    if suggestion.id != store.mergeSuggestions.last?.id {
                        HairlineDivider()
                    }
                }
            }
        }
    }

    private func suggestionRow(_ suggestion: MergeSuggestion) -> some View {
        let cardA = store.cards.first { $0.id == suggestion.cardAId }
        let cardB = store.cards.first { $0.id == suggestion.cardBId }
        let authorA = cardA?.authorName ?? "Neighbor"
        let authorB = cardB?.authorName ?? "Neighbor"
        let verdictTitle = suggestion.verdict == .same ? "Same report" : "Possible match"
        let verdictColor = suggestion.verdict == .same ? PorchlightColor.ink : PorchlightColor.share
        let confirmTitle = suggestion.verdict == .same ? "Same report" : "Mark matched"

        return VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Text(verdictTitle)
                    .font(PorchlightFont.urgency)
                    .foregroundStyle(verdictColor)
                Spacer()
                Text(suggestion.provenanceLabel)
                    .font(PorchlightFont.sans(12.5, weight: .medium, relativeTo: .caption))
                    .foregroundStyle(
                        suggestion.aiSource == .onDevice ? PorchlightColor.lampInk : PorchlightColor.cloudInk
                    )
            }

            Text(suggestion.reason)
                .font(PorchlightFont.quote)
                .foregroundStyle(PorchlightColor.ink)

            VStack(alignment: .leading, spacing: 6) {
                Text("\(authorA): “\(suggestion.quoteA)”")
                    .font(PorchlightFont.italic)
                    .foregroundStyle(PorchlightColor.ink2)
                Text("\(authorB): “\(suggestion.quoteB)”")
                    .font(PorchlightFont.italic)
                    .foregroundStyle(PorchlightColor.ink2)
            }

            HStack(spacing: 12) {
                Button(confirmTitle) {
                    Task {
                        if suggestion.verdict == .same {
                            await store.confirmDuplicate(suggestion)
                        } else {
                            await store.confirmMatch(suggestion)
                        }
                    }
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))

                Button("Dismiss") {
                    store.dismissSuggestion(suggestion)
                }
                .buttonStyle(PorchlightTextButtonStyle())
            }
            .padding(.top, 2)
        }
        .padding(.leading, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .leading) {
            if suggestion.aiSource == .onDevice {
                OnDeviceEdge().padding(.vertical, 12)
            }
        }
    }

    private func peerStatusText(_ peer: RelayPeerInfo) -> String {
        if peer.state == .synced {
            let noun = peer.swappedCount == 1 ? "notice" : "notices"
            return "Swapped · \(peer.swappedCount) \(noun)"
        }
        return peer.state.label
    }
}
