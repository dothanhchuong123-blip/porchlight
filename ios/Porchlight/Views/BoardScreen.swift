import SwiftUI

struct BoardScreen: View {
    @Bindable var store: AppStore

    @State private var selectedCard: CardDoc?
    @State private var showingCompose: Bool = false
    @State private var showingDemo: Bool = false

    private var showPendingPosts: Bool {
        store.activeFilter == .all && !store.pendingPosts.isEmpty
    }

    var body: some View {
        VStack(spacing: 0) {
            headerView
            HairlineDivider(color: PorchlightColor.ruleStrong, height: 1)
            filterBarView
            HairlineDivider(color: PorchlightColor.rule, height: 1)

            if let error = store.errorMessage {
                errorBannerView(error)
                HairlineDivider(color: PorchlightColor.rule, height: 1)
            }

            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if store.isLoadingBoard && store.cards.isEmpty && store.pendingPosts.isEmpty {
                        Text("Loading \(store.boardMeta.name)…")
                            .font(PorchlightFont.mono(12, relativeTo: .caption))
                            .foregroundStyle(PorchlightColor.ink3)
                            .padding(20)
                    } else if store.filteredCards.isEmpty && !showPendingPosts {
                        emptyStateView
                    } else {
                        if showPendingPosts {
                            ForEach(store.pendingPosts) { post in
                                PendingPostRowView(post: post)
                                HairlineDivider()
                                    .padding(.horizontal, 16)
                            }
                        }

                        ForEach(store.filteredCards) { card in
                            CardRowView(card: card, viewerUid: store.authService.uid) {
                                selectedCard = card
                            }
                            HairlineDivider()
                                .padding(.horizontal, 16)
                        }
                    }
                }
                .padding(.bottom, 24)
            }
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
        .sheet(item: $selectedCard) { card in
            CardDetailSheet(store: store, cardId: card.id)
        }
        .sheet(isPresented: $showingCompose) {
            ComposeSheet(store: store)
        }
        .sheet(isPresented: $showingDemo) {
            DemoSheet(store: store)
        }
    }

    private var headerView: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 12) {
                Text("PORCHLIGHT")
                    .font(PorchlightFont.mono(11, weight: .medium, relativeTo: .caption2))
                    .tracking(1.2)
                    .foregroundStyle(PorchlightColor.ink3)

                Spacer()

                Button {
                    showingDemo = true
                } label: {
                    Text(store.simulatedOffline || store.demoForceNoModel ? "Demo (on)" : "Demo")
                        .font(PorchlightFont.mono(12, weight: .medium, relativeTo: .caption))
                        .foregroundStyle(PorchlightColor.ink2)
                        .underline()
                        .padding(.horizontal, 6)
                        .frame(minHeight: 44)
                }
                .accessibilityIdentifier("board-demo-button")
                .buttonStyle(.plain)

                Button {
                    showingCompose = true
                } label: {
                    Text("Post a note")
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.onInk)
                        .padding(.horizontal, 14)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.ink)
                }
                .accessibilityIdentifier("board-post-button")
                .buttonStyle(.plain)
            }

            Text(store.boardMeta.name)
                .font(PorchlightFont.sans(26, weight: .bold, relativeTo: .title))
                .foregroundStyle(PorchlightColor.ink)

            Text(store.topStatusLine)
                .font(PorchlightFont.mono(12, relativeTo: .caption))
                .foregroundStyle(PorchlightColor.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 12)
        .background(PorchlightColor.paper)
    }

    private var filterBarView: some View {
        HStack(spacing: 0) {
            ForEach(BoardFilter.allCases) { tab in
                let isSelected = store.activeFilter == tab
                let count = store.filterCounts[tab] ?? 0
                Button {
                    store.activeFilter = tab
                } label: {
                    VStack(spacing: 0) {
                        HStack(spacing: 5) {
                            Text(tab.label)
                                .font(PorchlightFont.sans(14, weight: isSelected ? .bold : .medium, relativeTo: .subheadline))
                                .foregroundStyle(
                                    tab == .critical && isSelected
                                        ? PorchlightColor.critical
                                        : (isSelected ? PorchlightColor.ink : PorchlightColor.ink3)
                                )
                            Text("\(count)")
                                .font(PorchlightFont.mono(11, relativeTo: .caption2))
                                .foregroundStyle(PorchlightColor.ink3)
                        }
                        .frame(maxWidth: .infinity, minHeight: 44)

                        Rectangle()
                            .fill(isSelected ? (tab == .critical ? PorchlightColor.critical : PorchlightColor.ink) : Color.clear)
                            .frame(height: 2)
                    }
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 8)
        .background(PorchlightColor.paper)
    }

    private func errorBannerView(_ message: String) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Text(message)
                .font(PorchlightFont.sans(13, relativeTo: .footnote))
                .foregroundStyle(PorchlightColor.critical)
                .frame(maxWidth: .infinity, alignment: .leading)

            Button {
                store.errorMessage = nil
            } label: {
                Text("Dismiss")
                    .font(PorchlightFont.mono(12, weight: .medium, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.ink)
                    .underline()
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 4)
        .background(PorchlightColor.paperRaised)
    }

    private var emptyStateView: some View {
        VStack(alignment: .leading, spacing: 12) {
            if store.activeFilter == .all {
                Text("No notices yet on this board.")
                    .font(PorchlightFont.sans(18, weight: .semibold, relativeTo: .headline))
                    .foregroundStyle(PorchlightColor.ink)

                Text("Post what you need or what you can share. On-device AI works without signal.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)

                Button {
                    showingCompose = true
                } label: {
                    Text("Post a note")
                        .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                        .foregroundStyle(PorchlightColor.onInk)
                        .padding(.horizontal, 18)
                        .frame(minHeight: 44)
                        .background(PorchlightColor.ink)
                }
                .buttonStyle(.plain)
            } else {
                Text("No \(store.activeFilter.label.lowercased()) notices right now.")
                    .font(PorchlightFont.sans(15, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)

                Button {
                    store.activeFilter = .all
                } label: {
                    Text("Show all")
                        .font(PorchlightFont.mono(13, weight: .medium, relativeTo: .footnote))
                        .foregroundStyle(PorchlightColor.ink)
                        .underline()
                        .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(20)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
