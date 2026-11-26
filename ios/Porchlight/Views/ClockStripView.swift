import SwiftUI

struct ClockStripView: View {
    let cards: [CardDoc]
    let onSelectCard: (CardDoc) -> Void
    var onSelectCluster: (([CardDoc]) -> Void)? = nil

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @State private var stripWidth: CGFloat = 340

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
        let items = ClockStripLayout.sortDeadlineCards(cards, nowMs: nowMs)

        if items.isEmpty {
            EmptyView()
        } else {
            VStack(alignment: .leading, spacing: 6) {
                Text("Running out: time left before each need becomes urgent")
                    .font(PorchlightFont.sans(12, weight: .semibold, relativeTo: .caption))
                    .foregroundStyle(PorchlightColor.mapText2)

                if dynamicTypeSize.isAccessibilitySize || stripWidth < 680 {
                    verticalFallback(items: items)
                } else {
                    horizontalStrip(items: items)
                }
            }
            .padding(.top, 8)
            .background(
                GeometryReader { proxy in
                    Color.clear
                        .onAppear { stripWidth = proxy.size.width }
                        .onChange(of: proxy.size.width) { _, w in stripWidth = w }
                }
            )
        }
    }

    private func verticalFallback(items: [ClockStripLayout.DeadlineEntry]) -> some View {
        let extraCount = max(0, items.count - 3)
        let extraCards = items.dropFirst(3).map(\.card)

        return VStack(alignment: .leading, spacing: 0) {
            Rectangle()
                .fill(PorchlightColor.mapHouseEdge)
                .frame(height: 1)
                .accessibilityHidden(true)

            ForEach(Array(items.prefix(3).enumerated()), id: \.element.card.id) { _, item in
                let isCrit = item.remainingMs <= 0 || item.card.urgency == .critical || item.remainingMs <= 2 * 3_600_000
                let res = ClockStripLayout.shortResource(item.card.deadline?.resourceLabel ?? "")
                let st = ClockStripLayout.shortStreet(item.card)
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

            if extraCount > 0 {
                Button {
                    activate(extraCards)
                } label: {
                    Text("+\(extraCount) more with time limits")
                        .font(PorchlightFont.sans(13, weight: .semibold, relativeTo: .caption).monospacedDigit())
                        .foregroundStyle(PorchlightColor.mapText2)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }

    private func horizontalStrip(items: [ClockStripLayout.DeadlineEntry]) -> some View {
        let overdue = items.filter { $0.remainingMs <= 0 }
        let inWindow = items.filter { $0.remainingMs > 0 && $0.remainingMs <= ClockStripLayout.twelveHoursMs }
        let future = items.filter { $0.remainingMs > ClockStripLayout.twelveHoursMs }

        let timeline = ClockStripLayout.computeTimeline(
            stripWidth: stripWidth,
            hasOverdue: !overdue.isEmpty,
            hasFuture: !future.isEmpty,
            inWindow: inWindow
        )

        let hourMarks: [(String, CGFloat)] = [
            ("Now", timeline.axisLeft),
            ("+3h", timeline.axisLeft + timeline.axisSpan * 0.25),
            ("+6h", timeline.axisLeft + timeline.axisSpan * 0.50),
            ("+9h", timeline.axisLeft + timeline.axisSpan * 0.75),
            ("+12h", timeline.axisRight),
        ]

        return ZStack(alignment: .topLeading) {
            VStack(spacing: 0) {
                Rectangle().fill(PorchlightColor.mapHouseEdge).frame(height: 1)
                Spacer()
                Rectangle().fill(PorchlightColor.mapHouseEdge).frame(height: 1)
            }
            .accessibilityHidden(true)

            Rectangle()
                .fill(PorchlightColor.mapHouseEdge)
                .frame(width: timeline.axisSpan, height: 1)
                .offset(x: timeline.axisLeft, y: 36)
                .accessibilityHidden(true)

            Rectangle()
                .fill(PorchlightColor.mapText2)
                .frame(width: 1.5, height: 40)
                .offset(x: timeline.axisLeft, y: 8)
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
                let label = "\(ClockStripLayout.shortResource(firstPast.deadline?.resourceLabel ?? "")) · past" +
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
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .frame(maxWidth: max(80, timeline.axisLeft - 14), alignment: .leading)
                            .offset(x: 6, y: 4)
                    }
                    .frame(minWidth: 44, minHeight: 56, maxHeight: 56, alignment: .topLeading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .offset(x: 2, y: 0)
            }

            ForEach(timeline.clusters) { cluster in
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
                let label = "\(ClockStripLayout.shortResource(firstFuture.deadline?.resourceLabel ?? "")) · +12h+" +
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
}
