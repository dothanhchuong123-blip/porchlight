import SwiftUI

struct ClockStripView: View {
    let cards: [CardDoc]
    let onSelectCard: (CardDoc) -> Void
    var onSelectCluster: (([CardDoc]) -> Void)? = nil

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var stripWidth: CGFloat = 340

    private static let twelveHoursMs: Int64 = 12 * 3_600_000
    private static let axisLeft: CGFloat = 46
    private static let axisRightPad: CGFloat = 44
    private static let minSeparation: CGFloat = 44

    private struct DeadlineItem {
        let card: CardDoc
        let remainingMs: Int64
    }

    private struct PlacedCluster: Identifiable {
        let id: String
        let centerX: CGFloat
        let row: Int
        var cards: [CardDoc]
        var isCritical: Bool
        var label: String
    }

    var body: some View {
        let hasDeadlines = cards.contains { $0.status != .resolved && $0.deadline != nil }
        if hasDeadlines {
            TimelineView(.everyMinute) { context in
                let nowMs = Int64(context.date.timeIntervalSince1970 * 1000)
                content(nowMs: nowMs)
            }
        }
    }

    @ViewBuilder
    private func content(nowMs: Int64) -> some View {
        let items: [DeadlineItem] = cards.compactMap { card in
            guard card.status != .resolved, let deadline = card.deadline else { return nil }
            return DeadlineItem(card: card, remainingMs: deadline.deadlineAtMs - nowMs)
        }
        .sorted { $0.remainingMs < $1.remainingMs }

        if items.isEmpty {
            EmptyView()
        } else if dynamicTypeSize.isAccessibilitySize || stripWidth < 360 {
            verticalFallback(items: items)
        } else {
            horizontalStrip(items: items)
        }
    }

    private func verticalFallback(items: [DeadlineItem]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Rectangle()
                .fill(PorchlightColor.mapHouseEdge)
                .frame(height: 1)
                .accessibilityHidden(true)

            ForEach(Array(items.prefix(3).enumerated()), id: \.element.card.id) { _, item in
                let isCrit = item.remainingMs <= 0 || item.card.urgency == .critical || item.remainingMs <= 2 * 3_600_000
                let res = shortResource(item.card.deadline?.resourceLabel ?? "")
                let st = shortStreet(item.card)
                let prefix = item.remainingMs <= 0
                    ? "Past window · \(res)"
                    : "~\(SurvivalClock.formatDuration(absMs: item.remainingMs)) left · \(res)"

                Button {
                    onSelectCard(item.card)
                } label: {
                    Text("\(prefix) · \(st)")
                        .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .footnote).monospacedDigit())
                        .foregroundStyle(isCrit ? PorchlightColor.nightCritical : PorchlightColor.mapText)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)

                Rectangle()
                    .fill(PorchlightColor.mapHouseEdge)
                    .frame(height: 1)
                    .accessibilityHidden(true)
            }
        }
        .background(
            GeometryReader { proxy in
                Color.clear
                    .onAppear { stripWidth = proxy.size.width }
                    .onChange(of: proxy.size.width) { _, w in stripWidth = w }
            }
        )
        .padding(.top, 8)
    }

    private func horizontalStrip(items: [DeadlineItem]) -> some View {
        let overdue = items.filter { $0.remainingMs <= 0 }
        let inWindow = items.filter { $0.remainingMs > 0 && $0.remainingMs <= Self.twelveHoursMs }
        let future = items.filter { $0.remainingMs > Self.twelveHoursMs }

        let axisRight = max(Self.axisLeft + 80, stripWidth - Self.axisRightPad)
        let axisSpan = max(80, axisRight - Self.axisLeft)
        let minWinX = overdue.isEmpty ? Self.axisLeft + 12 : Self.axisLeft + Self.minSeparation
        let maxWinX = future.isEmpty ? axisRight : axisRight - Self.minSeparation

        var clusters: [PlacedCluster] = []
        for item in inWindow {
            let frac = max(0, min(1, Double(item.remainingMs) / Double(Self.twelveHoursMs)))
            let rawX = Self.axisLeft + CGFloat(frac) * axisSpan
            let clampedX = max(minWinX, min(maxWinX, rawX))

            if let lastIdx = clusters.indices.last, clampedX - clusters[lastIdx].centerX < Self.minSeparation {
                clusters[lastIdx].cards.append(item.card)
                if item.card.urgency == .critical || item.remainingMs <= 2 * 3_600_000 {
                    clusters[lastIdx].isCritical = true
                }
                let first = clusters[lastIdx].cards[0]
                clusters[lastIdx].label = "\(shortTitle(first)) +\(clusters[lastIdx].cards.count - 1)"
            } else {
                let crit = item.card.urgency == .critical || item.remainingMs <= 2 * 3_600_000
                let row = clusters.count % 2 == 0 ? 1 : 2
                clusters.append(
                    PlacedCluster(
                        id: item.card.id,
                        centerX: clampedX,
                        row: row,
                        cards: [item.card],
                        isCritical: crit,
                        label: shortTitle(item.card)
                    )
                )
            }
        }

        let hourMarks: [(String, CGFloat)] = [
            ("Now", Self.axisLeft),
            ("+3h", Self.axisLeft + axisSpan * 0.25),
            ("+6h", Self.axisLeft + axisSpan * 0.50),
            ("+9h", Self.axisLeft + axisSpan * 0.75),
            ("+12h", axisRight),
        ]

        return ZStack(alignment: .topLeading) {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { stripWidth = proxy.size.width }
                    .onChange(of: proxy.size.width) { _, w in stripWidth = w }
            }

            VStack(spacing: 0) {
                Rectangle().fill(PorchlightColor.mapHouseEdge).frame(height: 1)
                Spacer()
                Rectangle().fill(PorchlightColor.mapHouseEdge).frame(height: 1)
            }
            .accessibilityHidden(true)

            Rectangle()
                .fill(PorchlightColor.mapHouseEdge)
                .frame(width: axisSpan, height: 1)
                .offset(x: Self.axisLeft, y: 36)
                .accessibilityHidden(true)

            Rectangle()
                .fill(PorchlightColor.mapText2)
                .frame(width: 1.5, height: 40)
                .offset(x: Self.axisLeft, y: 8)
                .accessibilityHidden(true)

            ForEach(hourMarks, id: \.0) { mark, xPos in
                Text(mark)
                    .font(PorchlightFont.sans(11, weight: .medium, relativeTo: .caption2).monospacedDigit())
                    .foregroundStyle(PorchlightColor.mapText2)
                    .position(x: xPos, y: 46)
                    .accessibilityHidden(true)
            }

            if let firstPast = overdue.first?.card {
                let pastCards = overdue.map(\.card)
                let label = "\(shortResource(firstPast.deadline?.resourceLabel ?? "")) · past" +
                    (pastCards.count > 1 ? " +\(pastCards.count - 1)" : "")
                Button {
                    activate(pastCards)
                } label: {
                    ZStack(alignment: .topLeading) {
                        Rectangle()
                            .fill(PorchlightColor.nightCritical)
                            .frame(width: 1.5, height: 28)
                            .offset(x: 2, y: 8)
                        Text(label)
                            .font(PorchlightFont.sans(12, weight: .semibold, relativeTo: .caption).monospacedDigit())
                            .foregroundStyle(PorchlightColor.nightCritical)
                            .fixedSize()
                            .offset(x: 6, y: 4)
                    }
                    .frame(minWidth: 44, minHeight: 56, maxHeight: 56, alignment: .topLeading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .offset(x: 2, y: 0)
            }

            ForEach(clusters) { cluster in
                Button {
                    activate(cluster.cards)
                } label: {
                    ZStack(alignment: .topLeading) {
                        Rectangle()
                            .fill(cluster.isCritical ? PorchlightColor.nightCritical : PorchlightColor.mapText)
                            .frame(width: 1.5, height: 28)
                            .offset(x: 22, y: 8)
                        Text(cluster.label)
                            .font(PorchlightFont.sans(12, weight: .semibold, relativeTo: .caption).monospacedDigit())
                            .foregroundStyle(cluster.isCritical ? PorchlightColor.nightCritical : PorchlightColor.mapText)
                            .fixedSize()
                            .offset(x: 26, y: cluster.row == 1 ? 4 : 19)
                    }
                    .frame(minWidth: 44, minHeight: 56, maxHeight: 56, alignment: .topLeading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .offset(x: cluster.centerX - 22, y: 0)
            }

            if let firstFuture = future.first?.card {
                let futureCards = future.map(\.card)
                let label = "\(shortResource(firstFuture.deadline?.resourceLabel ?? "")) · +12h+" +
                    (futureCards.count > 1 ? " +\(futureCards.count - 1)" : "")
                Button {
                    activate(futureCards)
                } label: {
                    ZStack(alignment: .topTrailing) {
                        Rectangle()
                            .fill(firstFuture.urgency == .critical ? PorchlightColor.nightCritical : PorchlightColor.mapText)
                            .frame(width: 1.5, height: 28)
                            .offset(x: -2, y: 8)
                        Text(label)
                            .font(PorchlightFont.sans(12, weight: .semibold, relativeTo: .caption).monospacedDigit())
                            .foregroundStyle(firstFuture.urgency == .critical ? PorchlightColor.nightCritical : PorchlightColor.mapText)
                            .fixedSize()
                            .offset(x: -6, y: 19)
                    }
                    .frame(minWidth: 44, minHeight: 56, maxHeight: 56, alignment: .topTrailing)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(maxWidth: .infinity, alignment: .topTrailing)
            }
        }
        .frame(height: 56)
        .padding(.top, 8)
    }

    private func activate(_ group: [CardDoc]) {
        if group.count == 1 {
            onSelectCard(group[0])
        } else if let onSelectCluster {
            onSelectCluster(group)
        } else if let first = group.first {
            onSelectCard(first)
        }
    }

    private func shortResource(_ raw: String) -> String {
        let words = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased().split(separator: " ")
        guard let first = words.first else { return "clock" }
        return String(first.prefix(10))
    }

    private func shortStreet(_ card: CardDoc) -> String {
        let base = card.street?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? card.locationHint?.trimmingCharacters(in: .whitespacesAndNewlines)
            ?? "area"
        return String(base.split(separator: " ").first ?? "area")
    }

    private func shortTitle(_ card: CardDoc) -> String {
        "\(shortResource(card.deadline?.resourceLabel ?? "")) · \(shortStreet(card))"
    }
}
