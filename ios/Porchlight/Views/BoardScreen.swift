import SwiftUI

struct BoardScreen: View {
    @Bindable var store: AppStore

    @State private var selectedCard: CardDoc?
    @State private var showingCompose = false
    @State private var showingDemo = false
    @State private var showingRelay = false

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
                .padding(.bottom, 12)
                .frame(maxWidth: .infinity)
                .background(PorchlightColor.paper, in: UnevenRoundedRectangle(topLeadingRadius: 26, topTrailingRadius: 26))
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            postDock
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .sheet(item: $selectedCard) { card in
            CardDetailSheet(store: store, cardId: card.id)
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingCompose) {
            ComposeSheet(store: store)
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingDemo) {
            DemoSheet(store: store)
                .presentationDetents([.large])
                .presentationCornerRadius(26)
        }
        .sheet(isPresented: $showingRelay) {
            RelayScreen(store: store)
                .presentationDetents([.large])
                .presentationCornerRadius(26)
        }
    }

    private var header: some View {
        let tally = DisplayHelpers.boardTally(store.cards)
        let needsNow = tally.needHelpNow
        let offers = tally.canShare
        let count = tally.litPorches
        let title = "\(DisplayHelpers.formatCount(count)) \(count == 1 ? "porch" : "porches") lit tonight."
        let criticalTally = Text("\(needsNow) need help now.")
            .foregroundColor(needsNow > 0 ? PorchlightColor.nightCritical : PorchlightColor.mapText2)
        let offerTally = Text(offers == 1 ? "1 neighbor can share." : "\(offers) neighbors can share.")
            .foregroundColor(PorchlightColor.mapText2)
        return VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(store.boardMeta.name)
                    .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .footnote))
                Spacer()
                Button {
                    showingRelay = true
                } label: {
                    Text(store.relayService.isRunning ? "Relay (on)" : "Relay")
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("board-relay-button")
                .buttonStyle(.plain)
                Button {
                    showingDemo = true
                } label: {
                    Text(store.simulatedOffline || store.demoForceNoModel ? "Demo (on)" : "Demo")
                        .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                }
                .accessibilityIdentifier("board-demo-button")
                .buttonStyle(.plain)
            }
            Text(title)
                .font(PorchlightFont.headline)
                .accessibilityAddTraits(.isHeader)
            Text("\(criticalTally) \(offerTally)")
                .font(PorchlightFont.sans(14.5, relativeTo: .subheadline))
            let unsentCount = store.posts.filter(\.hasPendingWrites).count
            let sync = unsentCount > 0 ? " · \(unsentCount) waiting to sync" : ""
            Text(statusLine + sync)
                .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.mapText2)
                .padding(.top, 4)
        }
        .padding(.horizontal, 24)
        .padding(.bottom, 50)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(PorchlightColor.night)
        .padding(.bottom, -26)
        .foregroundStyle(PorchlightColor.mapText)
    }

    private var statusLine: String {
        if store.isEffectivelyOffline {
            return store.effectiveOnDeviceStatus == .available
                ? "No signal · sorting on this phone"
                : "No signal · notes will wait to sort"
        }
        return store.effectiveOnDeviceStatus == .available
            ? "This phone is ready to sort notes"
            : "The cloud can sort notes"
    }

    private var filters: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 20) {
                ForEach(BoardFilter.allCases) { filter in
                    let selected = store.activeFilter == filter
                    let count = (store.filterCounts[filter] ?? 0) + (filter == .all ? store.pendingPosts.count : 0)
                    Button {
                        store.activeFilter = filter
                    } label: {
                        HStack(spacing: 4) {
                            Text(filter == .offer ? "Can share" : filter.label)
                                .font(PorchlightFont.sans(14.5, weight: selected ? .semibold : .medium, relativeTo: .subheadline))
                                .foregroundStyle(selected ? PorchlightColor.ink : PorchlightColor.ink3)
                            Text(count.formatted())
                                .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote).monospacedDigit())
                                .foregroundStyle(PorchlightColor.ink3)
                        }
                        .fixedSize()
                        .frame(minWidth: 44, minHeight: 44)
                        .contentShape(Rectangle())
                        .overlay(alignment: .bottom) {
                            if selected { HairlineDivider(color: PorchlightColor.ink, height: 2) }
                        }
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
        }
        .scrollIndicators(.hidden)
        .background(alignment: .bottom) { HairlineDivider() }
    }

    private var boardList: some View {
        let sections = streetSections
        let pendingPosts = showPendingPosts ? store.pendingPosts : []
        let unsent = pendingPosts.filter(\.hasPendingWrites)
        let sent = pendingPosts.filter { !$0.hasPendingWrites }
        return LazyVStack(alignment: .leading, spacing: 0) {
            if store.isLoadingBoard && store.cards.isEmpty && store.pendingPosts.isEmpty {
                Text("Loading \(store.boardMeta.name)…")
                    .font(PorchlightFont.sans(14.5))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.vertical, 24)
            } else if sections.isEmpty && !showPendingPosts {
                emptyState
            } else {
                if sections.contains(where: { $0.cards.contains { $0.aiSource == .onDevice } }) {
                    HStack(spacing: 10) {
                        OnDeviceEdge().frame(height: 16)
                        Text("Amber edge: sorted on a phone, no signal needed")
                            .font(PorchlightFont.sans(12.5, relativeTo: .caption))
                            .foregroundStyle(PorchlightColor.ink3)
                    }
                    .padding(.top, 14)
                }
                pendingSection(unsent)
                ForEach(sections, id: \.name) { section in
                    streetHeading(section.name, cards: section.cards)
                    ForEach(section.cards) { card in
                        CardRowView(card: card, viewerUid: store.authService.uid) {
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

    private var postDock: some View {
        Button {
            showingCompose = true
        } label: {
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text("Post a note")
                    dockHint.fixedSize()
                }
                VStack(spacing: 3) {
                    Text("Post a note")
                    dockHint
                }
            }
        }
        .accessibilityIdentifier("board-post-button")
        .buttonStyle(PorchlightButtonStyle())
        .padding(.horizontal, 20)
        .padding(.top, 16)
        .padding(.bottom, 4)
        .background(alignment: .bottom) {
            LinearGradient(stops: [.init(color: PorchlightColor.paper.opacity(0), location: 0),
                                   .init(color: PorchlightColor.paper, location: 0.28)],
                           startPoint: .top, endPoint: .bottom)
                .ignoresSafeArea(edges: .bottom)
        }
    }

    private var dockHint: some View {
        Text("works without signal")
            .font(PorchlightFont.sans(13, weight: .medium, relativeTo: .footnote))
            .foregroundStyle(PorchlightColor.dockText)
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
            Text(store.activeFilter == .all ? "No notices yet on this board." : "No notices match this filter.")
                .font(PorchlightFont.title)
                .foregroundStyle(PorchlightColor.ink)
            if store.activeFilter != .all {
                Button("Show all") { store.activeFilter = .all }
                    .buttonStyle(PorchlightTextButtonStyle())
            }
        }
        .padding(.vertical, 24)
    }
}
