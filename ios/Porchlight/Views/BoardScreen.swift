import SwiftUI

struct BoardScreen: View {
    @Bindable var store: AppStore
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    @State private var selectedCard: CardDoc?
    @State private var showingCompose = false
    @State private var composeInitialDraft = ""
    @State private var demoIntroDismissed = false
    @State private var showingMenu = false

    private static let sampleDemoNote =
        "Need 2 cases of drinking water at 22 Whitson Ave, family of 4. My dad has 2 hours left on oxygen."
    @State private var showingDemo = false
    @State private var showingBoards = false
    @State private var showingCreateBoard = false
    @State private var showingLedger = false
    private struct CarrySheetRoute: Identifiable, Equatable {
        let id = UUID()
        let initialView: CarryInitialView
        let soundCardId: String?
    }

    @State private var carryRoute: CarrySheetRoute? = nil
    @State private var pendingSoundCardId: String? = nil

    private var showPendingPosts: Bool {
        store.activeFilter == .all && !store.pendingPosts.isEmpty
    }

    private var streetSections: [(name: String, cards: [CardDoc])] {
        let cards = store.filteredCards
        let groups = Dictionary(grouping: cards) { $0.street ?? DisplayHelpers.noStreetLabel }
        var seen = Set<String>()
        return cards.compactMap { card in
            let name = card.street ?? DisplayHelpers.noStreetLabel
            guard seen.insert(name).inserted, let group = groups[name] else { return nil }
            return (name, group)
        }
    }

    private var carryCount: Int {
        store.cards.filter { $0.status != .resolved && ($0.duplicateOf?.isEmpty ?? true) }.count
    }

    private var isInitialLoading: Bool {
        store.isLoadingBoard && store.cards.isEmpty && store.pendingPosts.isEmpty
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                header
                VStack(spacing: 0) {
                    filters
                    if let error = store.errorMessage {
                        errorBanner(error)
                    }
                    boardList
                }
                .padding(.horizontal, 24)
                .padding(.top, 8)
                .padding(.bottom, 136)
                .frame(maxWidth: .infinity)
                .background(PorchlightColor.paper, in: UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26))
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            postDock
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .sheet(item: $selectedCard, onDismiss: {
            if let cardId = pendingSoundCardId {
                pendingSoundCardId = nil
                carryRoute = CarrySheetRoute(initialView: .sound, soundCardId: cardId)
            }
        }) { card in
            CardDetailSheet(store: store, cardId: card.id) { cardToSend in
                pendingSoundCardId = cardToSend.id
                selectedCard = nil
            }
            .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingCompose) {
            ComposeSheet(store: store, initialDraft: composeInitialDraft)
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingMenu) {
            BoardMenuSheet(
                store: store,
                onOpenBoards: { showingBoards = true },
                onOpenCreateBoard: { showingCreateBoard = true },
                onOpenLedger: { showingLedger = true },
                onOpenYourName: { showingBoards = true },
                onOpenDemo: { showingDemo = true }
            )
            .presentationDetents([.medium, .large])
            .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingBoards) {
            FirstRunView(
                store: store,
                onDone: { showingBoards = false },
                onStartNewBoard: {
                    showingBoards = false
                    showingCreateBoard = true
                }
            )
            .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingCreateBoard) {
            CreateBoardSheet(store: store)
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingDemo) {
            DemoSheet(store: store)
                .presentationDetents([.large])
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingLedger) {
            CalibrationSheet(
                profiles: store.calibrationProfilesList,
                activeModelFamily: .appleFoundationModels,
                patchOriginByFamily: store.calibrationOriginByFamily,
                latestNotePreview: store.latestNoteSignalPreview,
                latestBrief: store.latestBrief,
                matches: store.boardMatches,
                cards: store.cards,
                placedCards: store.placedHazardCards,
                map: store.neighborhoodMap,
                graph: store.attributedStreetGraph,
                topology: store.topologyAnalysis,
                reviewsByCardId: store.reviewsByCardId,
                deviceKeyFingerprint: String(store.signer.publicKeyBase64.prefix(12)),
                onSelectCard: { card in
                    showingLedger = false
                    selectedCard = card
                },
                onAcceptMatch: { match in
                    await store.acceptMatch(match)
                },
                onDismissMatch: { match in
                    await store.dismissMatch(match)
                },
                onMarkMatchedPair: { needId, offerId in
                    await store.markMatchedPair(needId: needId, offerId: offerId)
                }
            )
            .presentationDetents([.large])
            .presentationCornerRadius(26)
        }
        .sheet(item: $carryRoute) { route in
            #if DEBUG
            CarrySheet(
                store: store,
                initialView: route.initialView,
                initialSoundCardId: route.soundCardId,
                initialSoundProfile: store.demoInitialSoundProfile
            ) { card in
                selectedCard = card
            }
            .presentationDetents([.large])
            .presentationCornerRadius(26)
            #else
            CarrySheet(
                store: store,
                initialView: route.initialView,
                initialSoundCardId: route.soundCardId
            ) { card in
                selectedCard = card
            }
            .presentationDetents([.large])
            .presentationCornerRadius(26)
            #endif
        }
        #if DEBUG
        .onAppear {
            applyDemoPendingScreenIfReady()
        }
        .onChange(of: store.cards) { _, _ in
            applyDemoPendingScreenIfReady()
        }
        .onChange(of: store.demoPendingScreen) { _, _ in
            applyDemoPendingScreenIfReady()
        }
        #endif
    }

    #if DEBUG
    private func applyDemoPendingScreenIfReady() {
        if store.demoDismissIntro {
            demoIntroDismissed = true
        }
        guard let target = store.demoPendingScreen else { return }
        switch target {
        case .board:
            store.demoPendingScreen = nil
        case .compose:
            composeInitialDraft = store.demoComposeInitialDraft
            showingCompose = true
            store.demoPendingScreen = nil
        case .relay:
            carryRoute = CarrySheetRoute(initialView: .nearby, soundCardId: nil)
            store.demoPendingScreen = nil
        case .shareSound:
            carryRoute = CarrySheetRoute(initialView: .sound, soundCardId: nil)
            store.demoPendingScreen = nil
        case .soundCard(let cardId):
            if store.cards.contains(where: { $0.id == cardId }) {
                carryRoute = CarrySheetRoute(initialView: .sound, soundCardId: cardId)
                store.demoPendingScreen = nil
            }
        case .card(let cardId):
            if let match = store.cards.first(where: { $0.id == cardId }) {
                selectedCard = match
                store.demoPendingScreen = nil
            }
        }
    }
    #endif

    private var header: some View {
        let isInitialLoading = store.isLoadingBoard && store.cards.isEmpty && store.boardLoadError == nil
        let isBlocked = store.boardLoadError != nil && store.cards.isEmpty
        let tally = DisplayHelpers.boardTally(store.cards)
        let needsNow = tally.needHelpNow
        let offers = tally.canShare
        let count = tally.litPorches
        let title: String = if isInitialLoading || isBlocked {
            store.boardMeta.name
        } else {
            "\(DisplayHelpers.formatCount(count)) \(count == 1 ? "porch" : "porches") lit tonight."
        }
        let criticalTally = Text("\(needsNow) need help now.")
            .foregroundColor(needsNow > 0 ? PorchlightColor.nightCritical : PorchlightColor.mapText2)
        let offerTally = Text(offers == 1 ? "1 neighbor can share." : "\(offers) neighbors can share.")
            .foregroundColor(PorchlightColor.mapText2)
        return VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Button {
                        showingMenu = true
                    } label: {
                        Text("\(store.boardMeta.name) · Menu")
                            .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.mapText)
                            .frame(minWidth: 44, minHeight: 44, alignment: .leading)
                            .overlay(alignment: .bottom) {
                                Rectangle()
                                    .fill(PorchlightColor.mapHouseEdge)
                                    .frame(height: 1)
                            }
                            .contentShape(Rectangle())
                    }
                    .accessibilityLabel("\(store.boardMeta.name) menu")
                    .accessibilityIdentifier("board-menu-button")
                    .buttonStyle(.plain)

                    Spacer()

                    let unsentCount = store.posts.filter(\.hasPendingWrites).count
                    let unsentSuffix = unsentCount > 0 ? " · \(unsentCount) not sent yet" : ""
                    Text(statusLine + unsentSuffix)
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote).monospacedDigit())
                        .foregroundStyle(PorchlightColor.mapText2)
                        .multilineTextAlignment(.trailing)
                }
                Text(title)
                    .font(PorchlightFont.headline.monospacedDigit())
                    .accessibilityAddTraits(.isHeader)
                VStack(alignment: .leading, spacing: 4) {
                    if isInitialLoading {
                        Text("Loading \(store.boardMeta.name)…")
                            .font(PorchlightFont.sans(14.5, relativeTo: .subheadline))
                            .foregroundStyle(PorchlightColor.mapText2)
                    } else if isBlocked {
                        Text("Board unavailable")
                            .font(PorchlightFont.sans(14.5, relativeTo: .subheadline))
                            .foregroundStyle(PorchlightColor.nightCritical)
                    } else {
                        Text("\(criticalTally) \(offerTally)")
                            .font(PorchlightFont.sans(14.5, relativeTo: .subheadline).monospacedDigit())
                    }
                    if let islands = store.topologyAnalysis?.isolatedIslands, !islands.isEmpty {
                        let headerIslands: [IsolatedIsland] = {
                            var seen = Set<String>()
                            var picked: [IsolatedIsland] = []
                            for island in islands {
                                let key = (island.streetNames.first ?? "An area").lowercased()
                                if seen.insert(key).inserted {
                                    picked.append(island)
                                    if picked.count == 2 { break }
                                }
                            }
                            return picked
                        }()
                        let extraCount = max(0, islands.count - headerIslands.count)
                        HStack(spacing: 8) {
                            ForEach(headerIslands, id: \.componentId) { island in
                                Button {
                                    store.focusedDeadlineIds = nil
                                    store.focusedIsland = store.focusedIsland?.componentId == island.componentId ? nil : island
                                } label: {
                                    Text("\(island.streetNames.first ?? "An area") is cut off")
                                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                                        .foregroundStyle(PorchlightColor.mapHazard)
                                        .underline()
                                        .frame(minWidth: 44, minHeight: 44)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                            }
                            if extraCount > 0 {
                                Text("and \(extraCount) \(extraCount == 1 ? "more place" : "more places") cut off")
                                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                                    .foregroundStyle(PorchlightColor.mapText2)
                            }
                        }
                    }
                }

                ClockStripView(
                    cards: store.cards,
                    onSelectCard: { card in
                        selectedCard = card
                    },
                    onSelectCluster: { clusterCards in
                        store.focusedIsland = nil
                        store.focusedDeadlineIds = Set(clusterCards.map(\.id))
                        store.activeFilter = .all
                    }
                )
            }
            .padding(.horizontal, 24)
            .padding(.bottom, (store.neighborhoodMap == nil && !store.isLoadingMap) ? 42 : 12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(PorchlightColor.night)

            if let map = store.neighborhoodMap {
                NightMapView(
                    map: map,
                    placedCards: store.placedHazardCards,
                    hazardGraph: store.attributedStreetGraph,
                    topology: store.topologyAnalysis,
                    walkingTour: store.activeWalkingTour,
                    focusedIsland: store.focusedIsland,
                    selectedCardId: selectedCard?.id,
                    mapHeight: 240,
                    onSelectCard: { card in
                        selectedCard = card
                    }
                )
                .padding(.bottom, 26)
                .background(PorchlightColor.night)
            } else if store.isLoadingMap {
                ZStack {
                    PorchlightColor.night
                    Text("Loading neighborhood map…")
                        .font(PorchlightFont.sans(13, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.mapText2)
                }
                .frame(height: 240)
                .frame(maxWidth: .infinity)
                .padding(.bottom, 26)
                .background(PorchlightColor.night)
            }
        }
        .padding(.bottom, -26)
        .foregroundStyle(PorchlightColor.mapText)
    }

    private var statusLine: String {
        if store.isEffectivelyOffline {
            return store.effectiveOnDeviceStatus == .available
                ? "No signal · sorts offline"
                : "No signal · saves offline"
        }
        if store.boardLoadError != nil && store.cards.isEmpty {
            return "Could not connect"
        }
        if store.isLoadingBoard && store.cards.isEmpty {
            return "Loading…"
        }
        switch store.effectiveAppleIntelligenceAvailability {
        case .ready:
            return "Up to date · sorts offline"
        case .downloading:
            return "Up to date · downloading offline sorting"
        case .turnedOffInSettings:
            return "Up to date · offline sorting off"
        case .deviceUnsupported:
            return "Up to date · cloud sorting only"
        }
    }

    private var filters: some View {
        ScrollViewReader { proxy in
            ScrollView(.horizontal) {
                HStack(spacing: 10) {
                    ForEach(BoardFilter.allCases) { filter in
                        let selected = store.activeFilter == filter
                        let count = (store.filterCounts[filter] ?? 0) + (filter == .all ? store.pendingPosts.count : 0)
                        Button {
                            store.activeFilter = filter
                        } label: {
                            HStack(spacing: 3) {
                                Text(filter.label)
                                    .font(PorchlightFont.sans(13.5, weight: selected ? .semibold : .medium, relativeTo: .subheadline))
                                    .foregroundStyle(selected ? PorchlightColor.ink : PorchlightColor.ink2)
                                if !isInitialLoading {
                                    Text(count.formatted())
                                        .font(PorchlightFont.sans(12, weight: .medium, relativeTo: .footnote).monospacedDigit())
                                        .foregroundStyle(PorchlightColor.ink3)
                                }
                            }
                            .fixedSize()
                            .frame(minHeight: 44)
                            .contentShape(Rectangle())
                            .overlay(alignment: .bottom) {
                                if selected { HairlineDivider(color: PorchlightColor.ink, height: 2) }
                            }
                        }
                        .id(filter)
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
            }
            .scrollIndicators(.hidden)
            .onChange(of: store.activeFilter) { _, next in
                withAnimation(.easeOut(duration: 0.15)) {
                    proxy.scrollTo(next, anchor: .center)
                }
            }
        }
        .background(alignment: .bottom) { HairlineDivider() }
    }

    private var boardList: some View {
        let sections = streetSections
        let pendingPosts = showPendingPosts ? store.pendingPosts : []
        let unsent = pendingPosts.filter(\.hasPendingWrites)
        let sent = pendingPosts.filter { !$0.hasPendingWrites }
        return LazyVStack(alignment: .leading, spacing: 0) {
            if let focused = store.focusedIsland {
                HStack {
                    Text("Showing \(focused.streetNames.first ?? "this") cut-off area")
                        .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.critical)
                    Spacer()
                    Button("Show all") {
                        store.focusedIsland = nil
                    }
                    .buttonStyle(PorchlightTextButtonStyle())
                }
                .padding(.top, 10)
                HairlineDivider()
            } else if let deadlineIds = store.focusedDeadlineIds {
                HStack {
                    Text("Showing \(deadlineIds.count) urgent deadlines")
                        .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.critical)
                    Spacer()
                    Button("Show all") {
                        store.focusedDeadlineIds = nil
                    }
                    .buttonStyle(PorchlightTextButtonStyle())
                }
                .padding(.top, 10)
                HairlineDivider()
            }

            if store.isLoadingBoard && store.cards.isEmpty && store.pendingPosts.isEmpty {
                Text("Loading \(store.boardMeta.name)…")
                    .font(PorchlightFont.sans(14.5))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 24)
            } else if let loadError = store.boardLoadError, store.cards.isEmpty && store.pendingPosts.isEmpty {
                VStack(alignment: .leading, spacing: 12) {
                    Text(loadError.isEmpty ? "Couldn't load this board. Check your connection, then try again." : loadError)
                        .font(PorchlightFont.sans(14.5, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.critical)
                    Button("Try again") {
                        store.retryBoardConnection()
                    }
                    .buttonStyle(PorchlightTextButtonStyle())
                }
                .padding(.vertical, 24)
            } else if sections.isEmpty && !showPendingPosts {
                emptyState
            } else {
                if (store.boardMeta.isDemo || store.authService.boardId == "swannanoa-demo") && !demoIntroDismissed {
                    demoIntroCard
                }
                if !sections.isEmpty {
                    Text("Amber edge: sorted on a phone offline · Slate edge: sorted in the cloud")
                        .font(PorchlightFont.sans(12.5, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink3)
                        .padding(.top, 14)
                }
                pendingSection(unsent)
                ForEach(sections, id: \.name) { section in
                    streetHeading(section.name, cards: section.cards)
                    ForEach(section.cards) { card in
                        CardRowView(
                            card: card,
                            viewerUid: store.authService.uid,
                            review: store.reviewsByCardId[card.id]
                        ) {
                            selectedCard = card
                        }
                        if card.id != section.cards.last?.id { HairlineDivider() }
                    }
                }
                pendingSection(sent)
            }
        }
    }

    @ViewBuilder
    private func pendingSection(_ posts: [PostDoc]) -> some View {
        if !posts.isEmpty {
            streetHeading("Notes waiting to sort")
            ForEach(posts) { post in
                PendingPostRowView(post: post)
                if post.id != posts.last?.id { HairlineDivider() }
            }
        }
    }

    private func streetHeading(_ name: String, cards: [CardDoc] = []) -> some View {
        let needs = cards.filter { $0.kind == .need }.count
        let offers = cards.filter { $0.kind == .offer }.count
        let updates = cards.count - needs - offers
        let tally = [needs > 0 ? "\(needs) asking" : nil,
                     offers > 0 ? "\(offers) sharing" : nil,
                     updates == 1 ? "1 update" : (updates > 1 ? "\(updates) updates" : nil)]
            .compactMap { $0 }.joined(separator: ", ")
        return VStack(spacing: 8) {
            HStack(alignment: .firstTextBaseline) {
                Text(name)
                    .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 8)
                if !tally.isEmpty {
                    Text(tally)
                        .font(PorchlightFont.sans(12.5, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink3)
                        .multilineTextAlignment(.trailing)
                }
            }
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
        }
        .padding(.top, 22)
    }

    @ViewBuilder
    private var postDock: some View {
        VStack(spacing: 0) {
            HairlineDivider()
            Group {
                if dynamicTypeSize.isAccessibilitySize {
                    VStack(spacing: 10) {
                        postDockPrimaryButton
                        postDockCarryButton
                            .frame(maxWidth: .infinity)
                    }
                } else {
                    HStack(spacing: 10) {
                        postDockPrimaryButton
                        postDockCarryButton
                            .fixedSize(horizontal: true, vertical: false)
                    }
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 12)
            .padding(.bottom, 8)
            .background(PorchlightColor.paper.ignoresSafeArea(edges: .bottom))
        }
    }

    private var postDockPrimaryButton: some View {
        Button {
            composeInitialDraft = ""
            showingCompose = true
        } label: {
            VStack(spacing: 2) {
                Text("Post a note")
                    .font(PorchlightFont.sans(15.5, weight: .semibold))
                Text("works without signal")
                    .font(PorchlightFont.sans(12, weight: .medium))
                    .foregroundStyle(PorchlightColor.dockText)
            }
        }
        .accessibilityIdentifier("board-post-button")
        .buttonStyle(PorchlightButtonStyle())
    }

    private var demoIntroCard: some View {
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text("This is Swannanoa, NC, the night after a flood. Cell service is down.")
                    .font(PorchlightFont.sans(14, weight: .bold, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink)
                Text("Neighbors post what they need or can share. Each phone sorts the note itself.")
                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
                Text("Try it: post a note, then turn off signal from the Menu.")
                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)
            }
            HStack(spacing: 14) {
                Button {
                    composeInitialDraft = Self.sampleDemoNote
                    showingCompose = true
                } label: {
                    Text("Post a sample note")
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.ink)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.paper, in: .rect(cornerRadius: 12))
                        .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
                }
                .buttonStyle(.plain)

                Button("Dismiss") {
                    demoIntroDismissed = true
                }
                .buttonStyle(PorchlightTextButtonStyle())
                .frame(minHeight: 44)
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, 12)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(PorchlightColor.paperRaised)
        .overlay(
            Rectangle()
                .strokeBorder(PorchlightColor.rule, lineWidth: 1)
        )
        .overlay(alignment: .leading) {
            Rectangle()
                .fill(PorchlightColor.ink)
                .frame(width: 4)
                .accessibilityHidden(true)
        }
        .padding(.top, 12)
    }

    private var postDockCarryButton: some View {
        Button {
            carryRoute = CarrySheetRoute(initialView: .hub, soundCardId: nil)
        } label: {
            VStack(spacing: 2) {
                Text(isInitialLoading ? "Carry" : "Carry · \(carryCount)")
                    .font(PorchlightFont.sans(15, weight: .semibold).monospacedDigit())
                Text("walk or share")
                    .font(PorchlightFont.sans(12, weight: .medium))
                    .foregroundStyle(PorchlightColor.ink2)
            }
            .padding(.horizontal, 16)
            .frame(minHeight: 56)
            .background(PorchlightColor.paper, in: .rect(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(PorchlightColor.rule, lineWidth: 1.5))
        }
        .buttonStyle(.plain)
        .foregroundStyle(PorchlightColor.ink)
        .accessibilityIdentifier("board-carry-button")
    }

    private func errorBanner(_ message: String) -> some View {
        HStack(spacing: 12) {
            Text(message)
                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.critical)
                .frame(maxWidth: .infinity, alignment: .leading)
            Button("Dismiss") { store.errorMessage = nil }
                .buttonStyle(PorchlightTextButtonStyle())
        }
        .padding(.vertical, 4)
    }

    private var emptyState: some View {
        VStack(alignment: .leading, spacing: 8) {
            if store.activeFilter == .all {
                Text("No notices posted yet")
                    .font(PorchlightFont.title)
                    .foregroundStyle(PorchlightColor.ink)
                Text("Post what you need or what you can share. It works without signal.")
                    .font(PorchlightFont.sans(14.5, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
            } else {
                Text("No notices match this filter.")
                    .font(PorchlightFont.sans(15, weight: .medium, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink)
                Button("Show all") { store.activeFilter = .all }
                    .buttonStyle(PorchlightTextButtonStyle())
            }
        }
        .padding(.vertical, 24)
    }
}
