import Foundation

enum SupplyChainKind: String, Equatable, Sendable {
    case capacitated
    case compoundChain = "compound_chain"
}

struct SupplyChainProposal: Equatable, Identifiable, Sendable {
    let id: String
    let kind: SupplyChainKind
    let offerIds: [String]
    let needIds: [String]
    let totalWalkMeters: Int
    let totalUrgencyScore: Double
    let verifiedQuotesSummary: [String]
    let reason: String
}

enum SupplyChainSolver {
    static let maxCapacitatedWalkM = 600.0
    static let maxPowerBridgeWalkM = 500.0
    static let minPowerGapM = 25.0
    static let minMobilityGapM = 250.0
    static let maxCompoundTotalWalkM = 1500.0

    private static let powerBridgeRegex = try! NSRegularExpression(
        pattern: #"\b(cord|cords|cable|cables|inverter|gas|gasoline|fuel|canister|surge|splitter)\b"#,
        options: [.caseInsensitive]
    )

    private static let mobilityBridgeRegex = try! NSRegularExpression(
        pattern: #"\b(truck|van|4wd|4x4|awd|atv|utv|boat|kayak|cart|wagon|wheelbarrow|hand\s*truck|trailer|suv)\b"#,
        options: [.caseInsensitive]
    )

    private static let medicalSuppliesRegex = try! NSRegularExpression(
        pattern: #"\b(oxygen|insulin|medical|first\s*aid|bandage|cooler|ice|battery|batteries|cord|cords|cable|cables|inverter|fuel|gas|gasoline|canister|surge|splitter|solar|charger|generator|heater|cpap)\b"#,
        options: [.caseInsensitive]
    )

    private static let powerSuppliesRegex = try! NSRegularExpression(
        pattern: #"\b(battery|batteries|cord|cords|cable|cables|inverter|fuel|gas|gasoline|canister|surge|splitter|solar|charger|generator|propane)\b"#,
        options: [.caseInsensitive]
    )

    private struct SnappedOpenCard {
        let item: PlacedHazardCard
        let nodeIdx: Int
        let anchor: MapXY
        let anchorOffsetM: Double
    }

    private static func matchesRegex(_ regex: NSRegularExpression, text: String) -> Bool {
        let range = NSRange(text.startIndex..<text.endIndex, in: text)
        return regex.firstMatch(in: text, options: [], range: range) != nil
    }

    private static func equipmentText(for card: CardDoc) -> String {
        "\(card.rawText) \(card.summary) \(card.supplyCapability?.item ?? "")"
    }

    static func isRelevantPair(need: CardDoc, offer: CardDoc) -> Bool {
        guard MergeAdvisor.isCompatibleMatch(need: need.category, offer: offer.category) else {
            return false
        }
        if need.category == .medical && offer.category == .supplies {
            return matchesRegex(medicalSuppliesRegex, text: equipmentText(for: offer))
        }
        if need.category == .power && offer.category == .supplies {
            return matchesRegex(powerSuppliesRegex, text: equipmentText(for: offer))
        }
        return true
    }

    private static func quoteSnippet(for card: CardDoc) -> String {
        if let q = card.supplyCapability?.quote { return q }
        if let q = card.deadline?.quote { return q }
        if let q = card.hazard?.quote { return q }
        return card.summary
    }

    private static func footDistance(
        _ a: SnappedOpenCard,
        _ b: SnappedOpenCard,
        cache: inout [Int: SingleSourceDijkstraResult],
        graph: AttributedStreetGraph
    ) -> Double {
        if a.nodeIdx == b.nodeIdx {
            return hypot(a.anchor.x - b.anchor.x, a.anchor.y - b.anchor.y)
        }
        let res: SingleSourceDijkstraResult
        if let existing = cache[a.nodeIdx] {
            res = existing
        } else {
            let computed = HazardGraph.runSingleSourceDijkstra(graph: graph, startNode: a.nodeIdx, mode: .foot)
            cache[a.nodeIdx] = computed
            res = computed
        }
        let graphDist = res.dist[b.nodeIdx]
        guard graphDist.isFinite else { return .infinity }
        return graphDist + a.anchorOffsetM + b.anchorOffsetM
    }

    private static func isVehicleBlocked(
        _ a: SnappedOpenCard,
        _ b: SnappedOpenCard,
        cache: inout [Int: SingleSourceDijkstraResult],
        graph: AttributedStreetGraph
    ) -> Bool {
        if a.nodeIdx == b.nodeIdx { return false }
        let res: SingleSourceDijkstraResult
        if let existing = cache[a.nodeIdx] {
            res = existing
        } else {
            let computed = HazardGraph.runSingleSourceDijkstra(graph: graph, startNode: a.nodeIdx, mode: .vehicle)
            cache[a.nodeIdx] = computed
            res = computed
        }
        return !res.dist[b.nodeIdx].isFinite
    }

    static func synthesize(
        placedCards: [PlacedHazardCard],
        map: DecodedNeighborhoodMap,
        graph: AttributedStreetGraph,
        nowMs: Int64
    ) -> [SupplyChainProposal] {
        guard !graph.nodes.isEmpty else { return [] }

        var openCards: [SnappedOpenCard] = []
        for item in placedCards {
            guard item.card.status == .open else { continue }
            if let dup = item.card.duplicateOf, !dup.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                continue
            }
            guard let anchor = HazardGraph.getPlacementAnchor(item.placement, map: map),
                  let nodeIdx = HazardGraph.snapPassablePlacementNode(item.placement, map: map, graph: graph, mode: .foot) else {
                continue
            }
            let nodePt = graph.nodes[nodeIdx]
            openCards.append(
                SnappedOpenCard(
                    item: item,
                    nodeIdx: nodeIdx,
                    anchor: anchor,
                    anchorOffsetM: hypot(anchor.x - nodePt.x, anchor.y - nodePt.y)
                )
            )
        }

        let offers = openCards.filter { $0.item.card.kind == .offer }
        let needs = openCards.filter { $0.item.card.kind == .need }
        guard !offers.isEmpty, !needs.isEmpty else { return [] }

        var footCache: [Int: SingleSourceDijkstraResult] = [:]
        var vehicleCache: [Int: SingleSourceDijkstraResult] = [:]
        var needUrgencyById: [String: Double] = [:]
        for n in needs {
            needUrgencyById[n.item.card.id] = SurvivalClock.computeSurvivalDecayScore(
                urgency: n.item.card.urgency,
                deadlineAtMs: n.item.card.deadline?.deadlineAtMs,
                nowMs: nowMs,
                needsSecondCheck: n.item.card.needsSecondCheck
            )
        }

        var proposals: [SupplyChainProposal] = []

        // 1. Capacitated 1-to-many allocation
        for offer in offers {
            let cap = max(1, offer.item.card.supplyCapability?.capacityCount ?? 1)
            var candidates: [(need: SnappedOpenCard, dist: Double, rank: Double, urgency: Double)] = []

            for need in needs {
                if need.item.card.id == offer.item.card.id { continue }
                if need.item.card.postId == offer.item.card.postId { continue }
                if !isRelevantPair(need: need.item.card, offer: offer.item.card) {
                    continue
                }
                let dist = footDistance(offer, need, cache: &footCache, graph: graph)
                guard dist.isFinite, dist <= maxCapacitatedWalkM else { continue }
                let urgency = needUrgencyById[need.item.card.id] ?? 2.0
                let rank = urgency / (1.0 + dist / 200.0)
                candidates.append((need, dist, rank, urgency))
            }

            guard !candidates.isEmpty else { continue }
            candidates.sort { lhs, rhs in
                if lhs.rank != rhs.rank { return lhs.rank > rhs.rank }
                if lhs.dist != rhs.dist { return lhs.dist < rhs.dist }
                return lhs.need.item.card.id < rhs.need.item.card.id
            }

            let chosen = Array(candidates.prefix(cap))
            let totalWalkM = Int(floor(chosen.reduce(0.0) { $0 + $1.dist } + 0.5))
            let totalUrgency = chosen.reduce(0.0) { $0 + $1.urgency }
            let quotes = [quoteSnippet(for: offer.item.card)] + chosen.map { quoteSnippet(for: $0.need.item.card) }

            let reason = chosen.count > 1
                ? "\(offer.item.card.summary) (capacity \(cap)) can serve \(chosen.count) nearby needs (\(totalWalkM) m total walk)."
                : "\(offer.item.card.summary) matches \(chosen[0].need.item.card.summary) (\(totalWalkM) m walk)."

            proposals.append(
                SupplyChainProposal(
                    id: "cap-\(offer.item.card.id)",
                    kind: .capacitated,
                    offerIds: [offer.item.card.id],
                    needIds: chosen.map(\.need.item.card.id),
                    totalWalkMeters: totalWalkM,
                    totalUrgencyScore: totalUrgency,
                    verifiedQuotesSummary: quotes,
                    reason: reason
                )
            )
        }

        // 2. 2-Offer Compound Chains
        var seenChainKeys: Set<String> = []
        for offerA in offers {
            for offerB in offers {
                if offerA.item.card.id == offerB.item.card.id { continue }
                if offerA.item.card.postId == offerB.item.card.postId { continue }

                let isPowerBridge =
                    offerA.item.card.category == .power &&
                    offerB.item.card.category == .supplies &&
                    matchesRegex(powerBridgeRegex, text: equipmentText(for: offerB.item.card))

                let isMobilityBridge =
                    (offerA.item.card.category == .water ||
                        offerA.item.card.category == .food ||
                        offerA.item.card.category == .supplies) &&
                    offerB.item.card.category == .transport &&
                    matchesRegex(mobilityBridgeRegex, text: equipmentText(for: offerB.item.card))

                if !isPowerBridge && !isMobilityBridge { continue }

                let distAB = footDistance(offerA, offerB, cache: &footCache, graph: graph)
                guard distAB.isFinite else { continue }

                for needC in needs {
                    if needC.item.card.postId == offerA.item.card.postId ||
                        needC.item.card.postId == offerB.item.card.postId {
                        continue
                    }

                    let catC = needC.item.card.category
                    if isPowerBridge && catC != .medical && catC != .power && catC != .shelter {
                        continue
                    }
                    if isMobilityBridge && catC != .water && catC != .food && catC != .medical {
                        continue
                    }

                    let distAC = footDistance(offerA, needC, cache: &footCache, graph: graph)
                    let distBC = footDistance(offerB, needC, cache: &footCache, graph: graph)
                    guard distAC.isFinite, distBC.isFinite else { continue }

                    if isPowerBridge {
                        if distAC <= minPowerGapM || distBC > maxPowerBridgeWalkM { continue }
                    } else {
                        let vehicleBlocked = isVehicleBlocked(offerA, needC, cache: &vehicleCache, graph: graph)
                        if distAC <= minMobilityGapM && !vehicleBlocked { continue }
                    }

                    let totalWalk = Int(floor(min(distAB + distBC, distAB + distAC) + 0.5))
                    guard Double(totalWalk) <= maxCompoundTotalWalkM else { continue }

                    let key = "\(offerA.item.card.id)+\(offerB.item.card.id)->\(needC.item.card.id)"
                    guard seenChainKeys.insert(key).inserted else { continue }

                    let urgency = needUrgencyById[needC.item.card.id] ?? 2.0
                    let bridgeLabel = isPowerBridge ? "power-bridge" : "mobility-bridge"
                    proposals.append(
                        SupplyChainProposal(
                            id: "chain-\(offerA.item.card.id)-\(offerB.item.card.id)-\(needC.item.card.id)",
                            kind: .compoundChain,
                            offerIds: [offerA.item.card.id, offerB.item.card.id],
                            needIds: [needC.item.card.id],
                            totalWalkMeters: totalWalk,
                            totalUrgencyScore: urgency,
                            verifiedQuotesSummary: [
                                quoteSnippet(for: offerA.item.card),
                                quoteSnippet(for: offerB.item.card),
                                quoteSnippet(for: needC.item.card),
                            ],
                            reason: "2-offer \(bridgeLabel): \(offerA.item.card.summary) + \(offerB.item.card.summary) -> \(needC.item.card.summary) (\(totalWalk) m walk)."
                        )
                    )
                }
            }
        }

        proposals.sort { lhs, rhs in
            let lScore = lhs.totalUrgencyScore * (lhs.kind == .compoundChain ? 1.1 : 1.0) + Double(lhs.needIds.count) * 2.0
            let rScore = rhs.totalUrgencyScore * (rhs.kind == .compoundChain ? 1.1 : 1.0) + Double(rhs.needIds.count) * 2.0
            if lScore != rScore { return lScore > rScore }
            return lhs.totalWalkMeters < rhs.totalWalkMeters
        }

        return proposals
    }
}
