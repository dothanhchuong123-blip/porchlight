import SwiftUI

enum WalkingRoundMode: String, CaseIterable, Identifiable, Sendable {
    case balanced
    case supplies
    case dtn

    var id: String { rawValue }

    var label: String {
        switch self {
        case .balanced: return "Supplies + radio check"
        case .supplies: return "Supplies only"
        case .dtn: return "Radio check"
        }
    }

    var beta: Double {
        switch self {
        case .balanced: return 0.35
        case .supplies: return 0.0
        case .dtn: return 0.7
        }
    }
}

struct IsolatedIslandBannerView: View {
    let islands: [IsolatedIsland]
    var onFocusIsland: ((IsolatedIsland) -> Void)?

    var body: some View {
        if !islands.isEmpty {
            let streetSet = Set(islands.flatMap(\.streetNames))
            let streetCount = max(islands.count, streetSet.count)
            let totalBuildings = islands.reduce(0) { $0 + $1.buildingCount }
            let totalCritical = islands.reduce(0) { $0 + $1.criticalCardIds.count }
            let streetWord = streetCount == 1 ? "street" : "streets"
            let homeWord = totalBuildings == 1 ? "home" : "homes"
            let critWord = totalCritical == 1 ? "critical need" : "critical needs"

            Button {
                onFocusIsland?(islands[0])
            } label: {
                VStack(alignment: .leading, spacing: 0) {
                    HairlineDivider()
                    Text("\(streetCount) \(streetWord) cut off from main roads (\(totalBuildings) \(homeWord) · \(totalCritical) \(critWord)) — passable detour unavailable")
                        .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
                        .foregroundStyle(PorchlightColor.critical)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                        .padding(.horizontal, 24)
                        .padding(.vertical, 12)
                    HairlineDivider(color: PorchlightColor.critical, height: 1.5)
                }
                .background(PorchlightColor.paperRaised)
            }
            .buttonStyle(.plain)
        }
    }
}

struct WalkingRoundSheet: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    let map: DecodedNeighborhoodMap
    let graph: AttributedStreetGraph
    let placedCards: [PlacedHazardCard]
    let startNodeIdx: Int
    var streetLastHeardMs: [String: Int64] = [:]
    var onSelectCardId: ((String) -> Void)?

    @State private var budgetMinutes: Int = 30
    @State private var mode: WalkingRoundMode = .balanced
    @State private var computeNowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)

    private let budgets = [15, 20, 30, 45]

    private var tour: OrienteeringResult {
        VolunteerRoutePlanner.solve(
            placedCards: placedCards,
            map: map,
            graph: graph,
            options: OrienteeringOptions(
                startNodeIdx: startNodeIdx,
                budgetMinutes: Double(budgetMinutes),
                nowMs: computeNowMs,
                beta: mode.beta,
                streetLastHeardMs: streetLastHeardMs
            )
        )
    }

    private var supplyChains: [SupplyChainProposal] {
        Array(
            SupplyChainSolver.synthesize(
                placedCards: placedCards,
                map: map,
                graph: graph,
                nowMs: computeNowMs
            ).prefix(4)
        )
    }

    var body: some View {
        let currentTour = tour
        let chains = supplyChains

        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                SheetHeading(title: "Plan a walking round") {
                    dismiss()
                }

                Text("Plans a safe closed loop on foot around blocked roads, ticking survival clocks, and streets that need a local radio sweep.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)

                budgetTabStrip
                modeTabStrip
                summaryBlock(currentTour)

                if !currentTour.stops.isEmpty {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(currentTour.stops) { stop in
                            stopRow(stop)
                            HairlineDivider()
                        }
                    }
                }

                if !chains.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("Suggested supply pairings")
                            .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                            .foregroundStyle(PorchlightColor.ink)
                        HairlineDivider(color: PorchlightColor.ink, height: 1.5)
                        ForEach(chains) { chain in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(chain.reason)
                                    .font(PorchlightFont.quote)
                                    .foregroundStyle(PorchlightColor.ink)
                                if !chain.verifiedQuotesSummary.isEmpty {
                                    Text("Quotes: \(chain.verifiedQuotesSummary.prefix(3).joined(separator: " · "))")
                                        .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                                        .foregroundStyle(PorchlightColor.ink3)
                                }
                            }
                            .padding(.vertical, 10)
                            HairlineDivider()
                        }
                    }
                }

                Button("Recompute offline") {
                    let update = {
                        computeNowMs = Int64(Date().timeIntervalSince1970 * 1000)
                    }
                    if reduceMotion {
                        update()
                    } else {
                        withAnimation(.timingCurve(0.2, 0.8, 0.2, 1, duration: 0.2), update)
                    }
                }
                .buttonStyle(PorchlightButtonStyle(primary: false))
                .padding(.top, 4)
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private var budgetTabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 20) {
                ForEach(budgets, id: \.self) { min in
                    tabButton(
                        title: "\(min) min",
                        isSelected: budgetMinutes == min
                    ) {
                        budgetMinutes = min
                    }
                }
            }
        }
        .overlay(alignment: .bottom) { HairlineDivider() }
    }

    private var modeTabStrip: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 20) {
                ForEach(WalkingRoundMode.allCases) { m in
                    tabButton(
                        title: m.label,
                        isSelected: mode == m
                    ) {
                        mode = m
                    }
                }
            }
        }
        .overlay(alignment: .bottom) { HairlineDivider() }
    }

    private func tabButton(
        title: String,
        isSelected: Bool,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Text(title)
                    .font(PorchlightFont.sans(14.5, weight: isSelected ? .semibold : .regular, relativeTo: .subheadline))
                    .foregroundStyle(isSelected ? PorchlightColor.ink : PorchlightColor.ink2)
                Rectangle()
                    .fill(isSelected ? PorchlightColor.ink : Color.clear)
                    .frame(height: 2)
            }
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    private func summaryBlock(_ currentTour: OrienteeringResult) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)
            HStack(alignment: .top, spacing: 12) {
                Rectangle()
                    .fill(PorchlightColor.lampEdge)
                    .frame(width: 3)
                    .clipShape(.rect(cornerRadius: 1.5))
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 6) {
                    Text(
                        currentTour.stops.isEmpty
                            ? "No reachable stops within \(budgetMinutes) min"
                            : "\(currentTour.totalDistanceM) m · \(Int(currentTour.totalMinutes.rounded())) min round (\(currentTour.stops.count) stops)"
                    )
                    .font(PorchlightFont.quote.monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink)

                    Text(String(format: "Planned on this phone in %.1f ms", currentTour.solverRuntimeMs))
                        .font(PorchlightFont.sans(13.5, weight: .medium, relativeTo: .footnote).monospacedDigit())
                        .foregroundStyle(PorchlightColor.lampInk)

                    if !currentTour.avoidedHazardCardIds.isEmpty {
                        let c = currentTour.avoidedHazardCardIds.count
                        Text("Avoided \(c) blocked \(c == 1 ? "hazard" : "hazards")")
                            .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.critical)
                    }

                    if !currentTour.unreachableCriticalCardIds.isEmpty {
                        let c = currentTour.unreachableCriticalCardIds.count
                        Text("\(c) critical \(c == 1 ? "need" : "needs") cut off behind impassable roads")
                            .font(PorchlightFont.sans(14, weight: .semibold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.critical)
                    }
                }
            }
            HairlineDivider()
        }
    }

    @ViewBuilder
    private func stopRow(_ stop: OrienteeringTourStop) -> some View {
        let content = VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text("\(stop.order). \(stopKindLabel(stop.kind))")
                    .font(PorchlightFont.urgency)
                    .foregroundStyle(stopKindColor(stop.kind))
                Spacer()
                Text("+\(Int(stop.arriveMinutes.rounded())) min")
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote).monospacedDigit())
                    .foregroundStyle(PorchlightColor.ink3)
            }

            Text(stop.label)
                .font(PorchlightFont.quote)
                .foregroundStyle(PorchlightColor.ink)
                .multilineTextAlignment(.leading)

            if let clockLabel = stop.survivalClock?.label {
                let isUrgent = stop.survivalClock?.state == .imminent || stop.survivalClock?.state == .overdue
                Text(clockLabel)
                    .font(PorchlightFont.sans(13.5, weight: isUrgent ? .semibold : .regular, relativeTo: .footnote).monospacedDigit())
                    .foregroundStyle(isUrgent ? PorchlightColor.critical : PorchlightColor.ink2)
            }

            if let street = stop.streetName {
                Text(street)
                    .font(PorchlightFont.sans(13.5, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink3)
            }
        }
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())

        if let cardId = stop.cardId, let onSelectCardId {
            Button {
                onSelectCardId(cardId)
            } label: {
                content
            }
            .buttonStyle(.plain)
        } else {
            content
        }
    }

    private func stopKindLabel(_ kind: OrienteeringStopKind) -> String {
        switch kind {
        case .pickup: return "Pick up"
        case .dropoff: return "Deliver"
        case .needCheckin: return "Check in"
        case .dtnSweep: return "Radio check"
        }
    }

    private func stopKindColor(_ kind: OrienteeringStopKind) -> Color {
        switch kind {
        case .pickup: return PorchlightColor.share
        case .dropoff, .needCheckin: return PorchlightColor.critical
        case .dtnSweep: return PorchlightColor.ink2
        }
    }
}
