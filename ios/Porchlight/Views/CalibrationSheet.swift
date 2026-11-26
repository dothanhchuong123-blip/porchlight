import SwiftUI

enum CalibrationPatchOrigin: Equatable, Sendable {
    case coordinator
    case relay
}

struct LatestNoteSignalPreview: Equatable, Sendable {
    let rawText: String
    let modelFamily: ModelFamily
    let result: NonConformityResult
}

struct CalibrationSheet: View {
    @Environment(\.dismiss) private var dismiss

    let profiles: [CalibrationProfileDoc]
    var activeModelFamily: ModelFamily = .appleFoundationModels
    var patchOriginByFamily: [ModelFamily: CalibrationPatchOrigin] = [:]
    var latestNotePreview: LatestNoteSignalPreview? = nil
    var latestBrief: BriefDoc? = nil
    var matches: [MatchDoc] = []
    var cards: [CardDoc] = []
    var placedCards: [PlacedHazardCard] = []
    var map: DecodedNeighborhoodMap? = nil
    var graph: AttributedStreetGraph? = nil
    var topology: TopologyAnalysis? = nil
    var reviewsByCardId: [String: ReviewDoc] = [:]
    var deviceKeyFingerprint: String? = nil
    var onSelectCard: ((CardDoc) -> Void)? = nil
    var onAcceptMatch: ((MatchDoc) async -> Void)? = nil
    var onDismissMatch: ((MatchDoc) async -> Void)? = nil
    var onMarkMatchedPair: ((String, String) async -> Void)? = nil

    @State private var busyMatchId: String? = nil
    @State private var busySupplyId: String? = nil
    @State private var matchedSupplyIds: Set<String> = []
    @State private var showTechDetails = false

    private let sparklineAlphas: [Double] = [0.02, 0.05, 0.10, 0.15]

    private var cardById: [String: CardDoc] {
        Dictionary(cards.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }

    private var activeMatches: [MatchDoc] {
        let lookup = cardById
        return matches.filter { match in
            guard match.status != .dismissed,
                  let needCard = lookup[match.needId],
                  let offerCard = lookup[match.offerId] else {
                return false
            }
            return needCard.status != .resolved && offerCard.status != .resolved
        }
    }

    private var supplyProposals: [SupplyChainProposal] {
        guard let map, let graph, !placedCards.isEmpty else { return [] }
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        return Array(
            SupplyChainSolver.synthesize(
                placedCards: placedCards,
                map: map,
                graph: graph,
                nowMs: nowMs
            ).prefix(5)
        )
    }

    private var orderedSections: [CalibrationProfileDoc] {
        guard !profiles.isEmpty else {
            return [warmStartPlaceholder(for: activeModelFamily)]
        }
        return profiles.sorted { lhs, rhs in
            if lhs.modelFamily == activeModelFamily && rhs.modelFamily != activeModelFamily {
                return true
            }
            if rhs.modelFamily == activeModelFamily && lhs.modelFamily != activeModelFamily {
                return false
            }
            return lhs.modelFamily.rawValue < rhs.modelFamily.rawValue
        }
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                SheetHeading(title: "Ledger") {
                    dismiss()
                }

                Text("Plain-language summary of open needs, nearby matches, cut-off streets, and phone vs. cloud checks.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink2)

                if latestBrief != nil || !activeMatches.isEmpty || !cards.isEmpty {
                    briefAndMatchesSection
                }

                supplyPairingsSection

                topologySection

                secondLookPlainSummarySection

                technicalDetailsSection
            }
            .padding(.horizontal, 24)
            .padding(.vertical, 16)
        }
        .background(PorchlightColor.paper.ignoresSafeArea())
    }

    private var localBriefSummary: String {
        let openCards = cards.filter { $0.status != .resolved && ($0.duplicateOf?.isEmpty ?? true) }
        let needCount = openCards.filter { $0.kind == .need }.count
        let urgentCount = openCards.filter { $0.kind == .need && $0.urgency == .critical }.count
        let offerCount = openCards.filter { $0.kind == .offer }.count
        let isolatedHomes = (topology?.isolatedIslands ?? []).reduce(0) { $0 + $1.buildingCount }

        let needsPart = urgentCount > 0
            ? "\(urgentCount) urgent \(urgentCount == 1 ? "need" : "needs") (\(needCount) total \(needCount == 1 ? "need" : "needs"))"
            : "\(needCount) open \(needCount == 1 ? "need" : "needs")"
        let offersPart = "\(offerCount) \(offerCount == 1 ? "offer" : "offers") to share"
        let roadSentence = isolatedHomes > 0
            ? "\(isolatedHomes) \(isolatedHomes == 1 ? "home" : "homes") on cut-off streets can't be reached by road."
            : "Open roads currently reach all active porches."
        return "\(needsPart) and \(offersPart) are active right now. \(roadSentence)"
    }

    @ViewBuilder
    private var briefAndMatchesSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)

            Text("Situation brief")
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(PorchlightColor.cloudInk)
                .accessibilityAddTraits(.isHeader)

            if let brief = latestBrief {
                Text(
                    "Cloud brief · \(DisplayHelpers.formatRelativeTime(timestampMs: brief.createdAtMs))" +
                        (brief.postCount > 0 ? " · \(brief.postCount) open" : "")
                )
                .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
                .foregroundStyle(PorchlightColor.ink3)

                Text(brief.headline)
                    .font(PorchlightFont.sans(16, weight: .semibold, relativeTo: .headline))
                    .foregroundStyle(PorchlightColor.ink)

                Text(brief.text)
                    .font(PorchlightFont.sans(14.5, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
            } else {
                Text(localBriefSummary)
                    .font(PorchlightFont.sans(14.5, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
            }

            if !activeMatches.isEmpty {
                let lookup = cardById
                Text("Suggested matches")
                    .font(PorchlightFont.sans(13.5, weight: .bold, relativeTo: .footnote))
                    .foregroundStyle(PorchlightColor.ink2)
                    .padding(.top, 4)

                VStack(alignment: .leading, spacing: 0) {
                    HairlineDivider()
                    ForEach(activeMatches) { match in
                        if let needCard = lookup[match.needId], let offerCard = lookup[match.offerId] {
                            let isAccepted = match.status == .accepted ||
                                (needCard.status == .matched && offerCard.status == .matched)
                            let isBusy = busyMatchId == match.id
                            let distText = match.distanceM.map { " · \(Int($0.rounded())) m walk" } ?? ""

                            VStack(alignment: .leading, spacing: 6) {
                                Text(match.reason + distText)
                                    .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .body).monospacedDigit())
                                    .foregroundStyle(PorchlightColor.ink)

                                Text("\(needCard.authorName): \"\(match.needQuote)\" · \(offerCard.authorName): \"\(match.offerQuote)\"")
                                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                                    .foregroundStyle(PorchlightColor.ink2)

                                HStack(spacing: 12) {
                                    if let onSelectCard {
                                        Button("View notice") {
                                            onSelectCard(needCard)
                                        }
                                        .buttonStyle(PorchlightTextButtonStyle())
                                        .frame(minHeight: 44)
                                    }

                                    if isAccepted {
                                        Text("Matched")
                                            .font(PorchlightFont.sans(13, weight: .bold, relativeTo: .footnote))
                                            .foregroundStyle(PorchlightColor.share)
                                    } else if let onAcceptMatch, let onDismissMatch {
                                        Button("Accept match") {
                                            busyMatchId = match.id
                                            Task {
                                                await onAcceptMatch(match)
                                                busyMatchId = nil
                                            }
                                        }
                                        .buttonStyle(PorchlightButtonStyle())
                                        .disabled(isBusy)

                                        Button("Dismiss") {
                                            busyMatchId = match.id
                                            Task {
                                                await onDismissMatch(match)
                                                busyMatchId = nil
                                            }
                                        }
                                        .buttonStyle(PorchlightTextButtonStyle())
                                        .frame(minHeight: 44)
                                        .disabled(isBusy)
                                    }
                                }
                            }
                            .padding(.vertical, 10)
                            HairlineDivider()
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var supplyPairingsSection: some View {
        let lookup = cardById
        VStack(alignment: .leading, spacing: 12) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)

            Text("Nearby supply pairings")
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityAddTraits(.isHeader)

            if supplyProposals.isEmpty {
                Text("No nearby supply pairings found among open notices right now.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink3)
            } else {
                VStack(alignment: .leading, spacing: 0) {
                    HairlineDivider()
                    ForEach(supplyProposals) { proposal in
                        let needId = proposal.needIds.first
                        let offerId = proposal.offerIds.first
                        let needCard = needId.flatMap { lookup[$0] }
                        let offerCard = offerId.flatMap { lookup[$0] }
                        let isMatched = matchedSupplyIds.contains(proposal.id) ||
                            (needCard?.status == .matched && offerCard?.status == .matched)
                        let isBusy = busySupplyId == proposal.id

                        VStack(alignment: .leading, spacing: 6) {
                            Text(proposal.reason)
                                .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .body).monospacedDigit())
                                .foregroundStyle(PorchlightColor.ink)

                            if !proposal.verifiedQuotesSummary.isEmpty {
                                Text(proposal.verifiedQuotesSummary.map { "\"\($0)\"" }.joined(separator: " · "))
                                    .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                                    .foregroundStyle(PorchlightColor.ink2)
                            }

                            HStack(spacing: 12) {
                                if let needCard, let onSelectCard {
                                    Button("View notice") {
                                        onSelectCard(needCard)
                                    }
                                    .buttonStyle(PorchlightTextButtonStyle())
                                    .frame(minHeight: 44)
                                }

                                if isMatched {
                                    Text("Matched")
                                        .font(PorchlightFont.sans(13, weight: .bold, relativeTo: .footnote))
                                        .foregroundStyle(PorchlightColor.share)
                                } else if let needId, let offerId, let onMarkMatchedPair {
                                    Button("Mark matched") {
                                        busySupplyId = proposal.id
                                        Task {
                                            await onMarkMatchedPair(needId, offerId)
                                            matchedSupplyIds.insert(proposal.id)
                                            busySupplyId = nil
                                        }
                                    }
                                    .buttonStyle(PorchlightButtonStyle())
                                    .disabled(isBusy)
                                }
                            }
                        }
                        .padding(.vertical, 10)
                        HairlineDivider()
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func sectionView(for profile: CalibrationProfileDoc) -> some View {
        let isActive = profile.modelFamily == activeModelFamily
        let isWarm = profile.isWarmStart || profile.sampleCount < ConformalCalibrator.defaultMinCalibrationSamples
        let origin = patchOriginByFamily[profile.modelFamily] ?? .coordinator
        let deviceLabel = plainDeviceLabel(profile.modelFamily, isActive: isActive)
        let keptCount = Int((profile.onDeviceCoverage * Double(profile.sampleCount)).rounded())
        let keptPct = Int((profile.onDeviceCoverage * 100.0).rounded())
        let alphaPct = Int((profile.targetAlpha * 100.0).rounded())
        let pairs = ConformalCalibrator.buildCalibrationPairs(
            cards: cards,
            reviewsByCardId: reviewsByCardId,
            modelFamily: profile.modelFamily
        )
        let curve = (!isWarm && pairs.count >= 2)
            ? ConformalCalibrator.computeRiskCoverageCurve(pairs: pairs, alphas: sparklineAlphas)
            : []

        VStack(alignment: .leading, spacing: 14) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)

            HStack(alignment: .top, spacing: 12) {
                if isActive {
                    Rectangle()
                        .fill(PorchlightColor.lampEdge)
                        .frame(width: 3)
                        .clipShape(.rect(cornerRadius: 1.5))
                        .accessibilityHidden(true)
                }

                VStack(alignment: .leading, spacing: 12) {
                    Text("Second look · \(deviceLabel)")
                        .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                        .foregroundStyle(isActive ? PorchlightColor.lampInk : PorchlightColor.ink)
                        .accessibilityAddTraits(.isHeader)

                    Text(headlineText(for: profile))
                        .font(PorchlightFont.quote.monospacedDigit())
                        .foregroundStyle(PorchlightColor.ink)

                    if isWarm {
                        VStack(spacing: 0) {
                            HairlineDivider()
                            metricRow(
                                "Notes double-checked",
                                value: "\(profile.sampleCount) of \(ConformalCalibrator.defaultMinCalibrationSamples) needed"
                            )
                        }
                    } else {
                        VStack(spacing: 0) {
                            HairlineDivider()
                            metricRow(
                                "Kept on phone",
                                value: "\(keptCount) of \(profile.sampleCount) (\(keptPct)%)",
                                valueColor: isActive ? PorchlightColor.lampInk : PorchlightColor.ink
                            )
                            metricRow(
                                "Missed urgent goal",
                                value: "Under \(alphaPct)%"
                            )
                            metricRow(
                                "Urgent notes caught",
                                value: profile.criticalRecall.map { "\(Int(($0 * 100.0).rounded()))%" } ?? "Waiting for urgent notes",
                                valueColor: profile.criticalRecall == nil ? PorchlightColor.ink3 : PorchlightColor.ink
                            )
                        }

                        if curve.count >= 2, let first = curve.first, let last = curve.last {
                            tufteSparklineView(
                                curve: curve,
                                targetAlpha: profile.targetAlpha,
                                firstCovPct: Int((first.onDeviceCoverage * 100.0).rounded()),
                                lastCovPct: Int((last.onDeviceCoverage * 100.0).rounded()),
                                currentKeptPct: keptPct
                            )
                        } else {
                            Text("Safety trade-off line needs checked notes loaded on this board.")
                                .font(PorchlightFont.sans(13.5, relativeTo: .subheadline))
                                .foregroundStyle(PorchlightColor.ink3)
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        Text("Notes learned from recent double-checks")
                            .font(PorchlightFont.sans(13, weight: .bold, relativeTo: .footnote))
                            .foregroundStyle(PorchlightColor.ink2)

                        if profile.patches.isEmpty {
                            Text("No rule updates added yet.")
                                .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                                .foregroundStyle(PorchlightColor.ink3)
                        } else {
                            VStack(alignment: .leading, spacing: 0) {
                                HairlineDivider()
                                ForEach(Array(profile.patches.prefix(3).enumerated()), id: \.offset) { _, patch in
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(patch.patternLabel)
                                            .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body))
                                            .foregroundStyle(PorchlightColor.ink)
                                        Text(patch.rationale)
                                            .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                                            .foregroundStyle(PorchlightColor.ink2)
                                        Text(
                                            origin == .relay
                                                ? "Carried from a neighbor nearby"
                                                : "Checked by coordinator · update \(profile.version)"
                                        )
                                        .font(PorchlightFont.sans(13, relativeTo: .footnote).monospacedDigit())
                                        .foregroundStyle(origin == .relay ? PorchlightColor.lampInk : PorchlightColor.cloudInk)
                                    }
                                    .padding(.vertical, 10)
                                    HairlineDivider()
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func tufteSparklineView(
        curve: [RiskCoveragePoint],
        targetAlpha: Double,
        firstCovPct: Int,
        lastCovPct: Int,
        currentKeptPct: Int
    ) -> some View {
        let activeIdx = curve.enumerated().min {
            abs($0.element.alpha - targetAlpha) < abs($1.element.alpha - targetAlpha)
        }?.offset ?? 0

        VStack(alignment: .leading, spacing: 6) {
            Canvas { context, size in
                let padX: CGFloat = 10
                let usableW = max(20, size.width - padX * 2)
                let bottomY = size.height - 8
                let usableH = max(12, size.height - 16)

                var points: [CGPoint] = []
                for (idx, pt) in curve.enumerated() {
                    let frac = curve.count > 1 ? CGFloat(idx) / CGFloat(curve.count - 1) : 0.5
                    let cov = max(0.0, min(1.0, pt.onDeviceCoverage))
                    let x = padX + frac * usableW
                    let y = bottomY - CGFloat(cov) * usableH
                    points.append(CGPoint(x: x, y: y))
                }

                if let start = points.first {
                    var path = Path()
                    path.move(to: start)
                    for pt in points.dropFirst() {
                        path.addLine(to: pt)
                    }
                    context.stroke(
                        path,
                        with: .color(PorchlightColor.ink),
                        style: StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round)
                    )
                }

                if activeIdx < points.count {
                    let dot = points[activeIdx]
                    let dotRect = CGRect(x: dot.x - 4.5, y: dot.y - 4.5, width: 9, height: 9)
                    context.fill(Path(ellipseIn: dotRect), with: .color(PorchlightColor.lampEdge))
                }
            }
            .frame(height: 52)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(
                "Safety vs. phone coverage curve: Strict 2% keeps \(firstCovPct)% on device, Loose 15% keeps \(lastCovPct)% on device. Current setting keeps \(currentKeptPct)%."
            )

            HStack {
                Text("Strict 2%")
                Spacer()
                Text("Loose 15%")
            }
            .font(PorchlightFont.sans(12.5, relativeTo: .caption).monospacedDigit())
            .foregroundStyle(PorchlightColor.ink3)
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder
    private var topologySection: some View {
        let islands = topology?.isolatedIslands ?? []
        let bridges = topology?.criticalBridges ?? []
        VStack(alignment: .leading, spacing: 10) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)

            Text("Cut-off places & single bridges")
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityAddTraits(.isHeader)

            if islands.isEmpty && bridges.isEmpty {
                Text("No cut-off areas or single-bridge bottlenecks right now.")
                    .font(PorchlightFont.sans(14, relativeTo: .subheadline))
                    .foregroundStyle(PorchlightColor.ink3)
            } else {
                VStack(spacing: 0) {
                    HairlineDivider()
                    let groupedIslands: [(id: String, label: String, buildings: Int, critical: Int)] = {
                        var order: [String] = []
                        var map: [String: (label: String, buildings: Int, critical: Int)] = [:]
                        for island in islands {
                            let streets = island.streetNames.prefix(2).joined(separator: ", ")
                            let label = streets.isEmpty ? "Side street" : streets
                            let key = label.lowercased()
                            if var existing = map[key] {
                                existing.buildings += island.buildingCount
                                existing.critical += island.criticalCardIds.count
                                map[key] = existing
                            } else {
                                order.append(key)
                                map[key] = (label, island.buildingCount, island.criticalCardIds.count)
                            }
                        }
                        return order.compactMap { k in map[k].map { (k, $0.label, $0.buildings, $0.critical) } }
                    }()
                    let groupedBridges: [(id: String, street: String, buildings: Int, critical: Int)] = {
                        var order: [String] = []
                        var map: [String: (street: String, buildings: Int, critical: Int)] = [:]
                        for bridge in bridges {
                            let key = bridge.streetName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
                            if var existing = map[key] {
                                existing.buildings = max(existing.buildings, bridge.cutBuildingCount)
                                existing.critical = max(existing.critical, bridge.cutCriticalCount)
                                map[key] = existing
                            } else {
                                order.append(key)
                                map[key] = (bridge.streetName, bridge.cutBuildingCount, bridge.cutCriticalCount)
                            }
                        }
                        return order.compactMap { k in map[k].map { (k, $0.street, $0.buildings, $0.critical) } }
                    }()
                    ForEach(groupedIslands, id: \.id) { group in
                        metricRow(
                            "Cut off: \(group.label)",
                            value: "\(group.buildings) \(group.buildings == 1 ? "home" : "homes") can't be reached by road" +
                                (group.critical > 0 ? " · \(group.critical) urgent" : ""),
                            valueColor: group.critical == 0 ? PorchlightColor.ink2 : PorchlightColor.critical
                        )
                    }
                    ForEach(groupedBridges, id: \.id) { bridge in
                        metricRow(
                            "Single link: \(bridge.street)",
                            value: "Sole route for \(bridge.buildings) homes" +
                                (bridge.critical > 0 ? " · \(bridge.critical) urgent" : ""),
                            valueColor: bridge.critical > 0 ? PorchlightColor.critical : PorchlightColor.ink2
                        )
                    }
                }
            }
        }
    }

    @ViewBuilder
    private var secondLookPlainSummarySection: some View {
        let primary = orderedSections.first
        let totalChecked = orderedSections.reduce(0) { $0 + $1.sampleCount }
        let isWarm = primary == nil ||
            primary?.isWarmStart == true ||
            (primary?.sampleCount ?? 0) < ConformalCalibrator.defaultMinCalibrationSamples

        VStack(alignment: .leading, spacing: 8) {
            HairlineDivider(color: PorchlightColor.ink, height: 1.5)

            Text("Second look")
                .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .headline))
                .foregroundStyle(PorchlightColor.ink)
                .accessibilityAddTraits(.isHeader)

            Text("Phones sort routine notes on their own. When a note looks tricky, the cloud gives it a second look so urgent requests aren't missed.")
                .font(PorchlightFont.sans(14.5, relativeTo: .body))
                .foregroundStyle(PorchlightColor.ink2)

            Text(
                isWarm
                    ? "Starting safety rules are active until \(ConformalCalibrator.defaultMinCalibrationSamples) notes are double-checked (\(primary?.sampleCount ?? 0) of \(ConformalCalibrator.defaultMinCalibrationSamples) done)."
                    : "Double-checked \(totalChecked) notes so far across neighborhood phones and browsers."
            )
            .font(PorchlightFont.sans(13.5, relativeTo: .subheadline).monospacedDigit())
            .foregroundStyle(PorchlightColor.ink3)
        }
    }

    @ViewBuilder
    private var technicalDetailsSection: some View {
        VStack(alignment: .leading, spacing: 10) {
            HairlineDivider()

            DisclosureGroup("Technical details", isExpanded: $showTechDetails) {
                VStack(alignment: .leading, spacing: 12) {
                    ForEach(orderedSections, id: \.modelFamily) { profile in
                        sectionView(for: profile)
                    }

                    VStack(spacing: 0) {
                        HairlineDivider()
                        metricRow(
                            "Coordinator brief model",
                            value: (latestBrief?.model.isEmpty == false) ? (latestBrief?.model ?? "None") : "None"
                        )
                        metricRow(
                            "Device signing key (Ed25519)",
                            value: deviceKeyFingerprint.map { "\($0)…" } ?? "Not initialized"
                        )
                        metricRow(
                            "Conformal weights",
                            value: "q 0.28 · c 0.32 · x 0.15 · s 0.15 · r 0.10"
                        )
                    }

                    ForEach(orderedSections, id: \.modelFamily) { profile in
                        VStack(spacing: 0) {
                            metricRow("Model family", value: profile.modelFamily.rawValue)
                            metricRow("Profile version & sampleCount", value: "v\(profile.version) · n=\(profile.sampleCount)")
                            metricRow(
                                "Safety bar (λ) & target α",
                                value: "λ \(formatDecimal2(profile.threshold)) · α \(Int((profile.targetAlpha * 100.0).rounded()))%"
                            )
                            metricRow(
                                "Empirical risk",
                                value: formatPercent(profile.empiricalRisk, decimals: 1)
                            )
                        }
                    }

                    if let preview = latestNotePreview {
                        let snippet = preview.rawText.count > 140
                            ? String(preview.rawText.prefix(140)) + "…"
                            : preview.rawText

                        Text(snippet)
                            .font(PorchlightFont.sans(15, relativeTo: .body))
                            .foregroundStyle(PorchlightColor.ink)
                            .padding(.top, 4)

                        Text(
                            preview.result.exceeded
                                ? "Conformal score \(formatDecimal2(preview.result.score)) > threshold \(formatDecimal2(preview.result.threshold)) · deferred or flagged"
                                : "Conformal score \(formatDecimal2(preview.result.score)) ≤ threshold \(formatDecimal2(preview.result.threshold)) · kept on device"
                        )
                        .font(PorchlightFont.sans(13.5, weight: .semibold, relativeTo: .footnote).monospacedDigit())
                        .foregroundStyle(preview.result.exceeded ? PorchlightColor.cloudInk : PorchlightColor.lampInk)

                        VStack(spacing: 0) {
                            HairlineDivider()
                            metricRow("Quote grounding deficit", value: formatDecimal2(preview.result.breakdown.quoteDeficit))
                            metricRow("Life-safety cue deficit", value: formatDecimal2(preview.result.breakdown.cueDeficit))
                            metricRow("Compound complexity", value: formatDecimal2(preview.result.breakdown.complexityRisk))
                            metricRow(
                                "Self-consistency probe",
                                value: preview.result.breakdown.selfDisagreement.map(formatDecimal2) ?? "Not run"
                            )
                            metricRow(
                                "Peer quorum disagreement",
                                value: preview.result.breakdown.quorumDisagreement.map(formatDecimal2) ?? "Not run"
                            )
                        }
                    }
                }
                .padding(.top, 8)
            }
            .font(PorchlightFont.sans(14.5, weight: .semibold, relativeTo: .subheadline))
            .tint(PorchlightColor.ink)
        }
    }

    private func metricRow(
        _ label: String,
        value: String,
        valueColor: Color = PorchlightColor.ink
    ) -> some View {
        VStack(spacing: 0) {
            HStack(alignment: .firstTextBaseline, spacing: 12) {
                Text(label)
                    .font(PorchlightFont.sans(15, weight: .medium, relativeTo: .body))
                    .foregroundStyle(PorchlightColor.ink2)
                Spacer()
                Text(value)
                    .font(PorchlightFont.sans(15, weight: .semibold, relativeTo: .body).monospacedDigit())
                    .foregroundStyle(valueColor)
                    .multilineTextAlignment(.trailing)
            }
            .padding(.vertical, 10)
            HairlineDivider()
        }
    }

    private func plainDeviceLabel(_ family: ModelFamily, isActive: Bool) -> String {
        switch family {
        case .appleFoundationModels:
            return isActive ? "This phone" : "Other phones & tablets"
        case .geminiNano:
            return isActive ? "This browser" : "Browser devices"
        }
    }

    private func headlineText(for profile: CalibrationProfileDoc) -> String {
        if profile.isWarmStart || profile.sampleCount < ConformalCalibrator.defaultMinCalibrationSamples {
            return "Using starting safety rules until \(ConformalCalibrator.defaultMinCalibrationSamples) notes are double-checked (\(profile.sampleCount) of \(ConformalCalibrator.defaultMinCalibrationSamples) done)"
        }
        let alphaPct = Int((profile.targetAlpha * 100.0).rounded())
        let keptCount = Int((profile.onDeviceCoverage * Double(profile.sampleCount)).rounded())
        let keptPct = Int((profile.onDeviceCoverage * 100.0).rounded())
        return "Keeping missed urgent notes under \(alphaPct)% across \(profile.sampleCount) checked notes · \(keptCount) of \(profile.sampleCount) kept on device (\(keptPct)%)"
    }

    private func formatDecimal2(_ value: Double) -> String {
        String(format: "%.2f", value)
    }

    private func formatPercent(_ fraction: Double, decimals: Int) -> String {
        let clamped = max(0.0, min(100.0, fraction * 100.0))
        return String(format: "%.\(decimals)f%%", clamped)
    }

    private func warmStartPlaceholder(for family: ModelFamily) -> CalibrationProfileDoc {
        CalibrationProfileDoc(
            modelFamily: family,
            version: 0,
            targetAlpha: ConformalCalibrator.defaultTargetAlpha,
            threshold: ConformalCalibrator.defaultPriorThreshold,
            sampleCount: 0,
            isWarmStart: true,
            empiricalRisk: 0.0,
            onDeviceCoverage: 1.0,
            criticalRecall: nil,
            patches: [],
            updatedAtMs: 0,
            signerUid: "",
            signerKey: "",
            sig: ""
        )
    }
}
