import Foundation

enum OrienteeringStopKind: String, Equatable, Sendable {
    case pickup
    case dropoff
    case needCheckin = "need_checkin"
    case dtnSweep = "dtn_sweep"
}

struct OrienteeringOptions: Equatable, Sendable {
    var startNodeIdx: Int
    var budgetMinutes: Double
    var nowMs: Int64
    var walkSpeedMps: Double = VolunteerRoutePlanner.defaultWalkSpeedMps
    var dwellMinutesPerStop: Double = VolunteerRoutePlanner.defaultDwellMinutesPerStop
    var beta: Double = VolunteerRoutePlanner.defaultDtnBeta
    var seed: UInt32 = VolunteerRoutePlanner.defaultSeed
    var maxStops: Int = VolunteerRoutePlanner.maxStops
    var pinnedCardIds: Set<String> = []
    var streetLastHeardMs: [String: Int64] = [:]
    var defaultStaleHours: Double = 0.0
}

struct OrienteeringTourStop: Equatable, Identifiable, Sendable {
    var id: String { "\(order)-\(kind.rawValue)-\(nodeIdx)" }
    let order: Int
    let kind: OrienteeringStopKind
    let nodeIdx: Int
    let cardId: String?
    let pairedWithCardId: String?
    let streetId: String?
    let streetName: String?
    let label: String
    let arriveMinutes: Double
    let survivalClock: SurvivalClockEvaluation?
}

struct SweptStreetSummary: Equatable, Sendable {
    let streetId: String
    let streetName: String
    let buildingCount: Int
    let staleHours: Double
    let dtnGain: Double
}

struct OrienteeringResult: Equatable, Sendable {
    let stops: [OrienteeringTourStop]
    let polylinePoints: [MapXY]
    let stitchedEdgeIds: [Int]
    let servedNeedIds: [String]
    let pickupOfferIds: [String]
    let sweptStreets: [SweptStreetSummary]
    let avoidedHazardCardIds: [String]
    let unreachableCardIds: [String]
    let unreachableCriticalCardIds: [String]
    let totalDistanceM: Int
    let walkMinutes: Double
    let totalMinutes: Double
    let budgetMinutes: Double
    let objectiveScore: Double
    let supplyUtility: Double
    let dtnUtility: Double
    let solverRuntimeMs: Double

    static func == (lhs: OrienteeringResult, rhs: OrienteeringResult) -> Bool {
        lhs.stops == rhs.stops &&
        lhs.polylinePoints == rhs.polylinePoints &&
        lhs.stitchedEdgeIds == rhs.stitchedEdgeIds &&
        lhs.servedNeedIds == rhs.servedNeedIds &&
        lhs.pickupOfferIds == rhs.pickupOfferIds &&
        lhs.sweptStreets == rhs.sweptStreets &&
        lhs.avoidedHazardCardIds == rhs.avoidedHazardCardIds &&
        lhs.unreachableCardIds == rhs.unreachableCardIds &&
        lhs.unreachableCriticalCardIds == rhs.unreachableCriticalCardIds &&
        lhs.totalDistanceM == rhs.totalDistanceM &&
        lhs.walkMinutes == rhs.walkMinutes &&
        lhs.totalMinutes == rhs.totalMinutes &&
        lhs.budgetMinutes == rhs.budgetMinutes &&
        lhs.objectiveScore == rhs.objectiveScore &&
        lhs.supplyUtility == rhs.supplyUtility &&
        lhs.dtnUtility == rhs.dtnUtility
    }
}

struct Mulberry32PRNG: Sendable {
    private var state: UInt32

    init(seed: UInt32 = VolunteerRoutePlanner.defaultSeed) {
        self.state = seed
    }

    mutating func nextDouble() -> Double {
        state = state &+ 0x6D2B79F5
        var t = (state ^ (state >> 15)) &* (1 | state)
        t = (t &+ ((t ^ (t >> 7)) &* (61 | t))) ^ t
        let out = t ^ (t >> 14)
        return Double(out) / 4_294_967_296.0
    }
}

enum VolunteerRoutePlanner {
    static let defaultSeed: UInt32 = 0x504F5243
    static let defaultWalkSpeedMps = 1.25
    static let defaultDwellMinutesPerStop = 3.0
    static let defaultDtnBeta = 0.35
    static let maxStops = 40
    static let ilsIterations = 150
    private static let msPerHour = 3_600_000.0
    private static let maxPairWalkM = 600.0

    static func computeStreetDtnGain(buildingCount: Int, staleHours: Double) -> Double {
        let clampedStale = min(12.0, max(0.0, staleHours))
        return log2(1.0 + Double(max(0, buildingCount))) * clampedStale
    }

    private struct CandidateStop {
        let stopIdx: Int
        let kind: OrienteeringStopKind
        let nodeIdx: Int
        let card: CardDoc?
        let streetId: String?
        let streetName: String?
        let partnerStopIdx: Int?
        let label: String
    }

    private struct StreetInfo {
        let idx: Int
        let streetId: String
        let streetName: String
        let buildingCount: Int
        let staleHours: Double
        let dtnGain: Double
        let repNodeIdx: Int?
    }

    private struct FastHeap {
        private var nodes: [Int] = []
        private var keys: [Double] = []

        var isEmpty: Bool { nodes.isEmpty }

        mutating func push(node: Int, key: Double) {
            nodes.append(node)
            keys.append(key)
            var i = nodes.count - 1
            while i > 0 {
                let p = (i - 1) >> 1
                if keys[p] <= keys[i] { break }
                nodes.swapAt(i, p)
                keys.swapAt(i, p)
                i = p
            }
        }

        mutating func pop() -> (node: Int, key: Double)? {
            guard !nodes.isEmpty else { return nil }
            let n = nodes[0]
            let k = keys[0]
            let ln = nodes.removeLast()
            let lk = keys.removeLast()
            if !nodes.isEmpty {
                nodes[0] = ln
                keys[0] = lk
                var i = 0
                let count = nodes.count
                while true {
                    let l = (i << 1) + 1
                    let r = l + 1
                    var s = i
                    if l < count && keys[l] < keys[s] { s = l }
                    if r < count && keys[r] < keys[s] { s = r }
                    if s == i { break }
                    nodes.swapAt(i, s)
                    keys.swapAt(i, s)
                    i = s
                }
            }
            return (n, k)
        }
    }

    private struct DijkstraMasksResult {
        let dist: [Double]
        let prevNode: [Int]
        let prevEdge: [Int]
        let masks: [UInt32]
    }

    private static func dijkstraWithMasks(
        graph: AttributedStreetGraph,
        startNode: Int,
        streetIndexById: [String: Int],
        numWords: Int
    ) -> DijkstraMasksResult {
        let n = graph.nodes.count
        var dist = Array(repeating: Double.infinity, count: n)
        var prevNode = Array(repeating: -1, count: n)
        var prevEdge = Array(repeating: -1, count: n)
        var masks = Array(repeating: UInt32(0), count: n * numWords)

        guard startNode >= 0, startNode < n else {
            return DijkstraMasksResult(dist: dist, prevNode: prevNode, prevEdge: prevEdge, masks: masks)
        }

        dist[startNode] = 0
        var heap = FastHeap()
        heap.push(node: startNode, key: 0)

        while let top = heap.pop() {
            let u = top.node
            if top.key > dist[u] { continue }

            for entry in graph.adj[u] {
                let edge = graph.edges[entry.edgeId]
                if !edge.passableFoot { continue }
                let alt = top.key + entry.weight
                if alt < dist[entry.to] {
                    dist[entry.to] = alt
                    prevNode[entry.to] = u
                    prevEdge[entry.to] = entry.edgeId

                    let uBase = u * numWords
                    let vBase = entry.to * numWords
                    for w in 0..<numWords {
                        masks[vBase + w] = masks[uBase + w]
                    }
                    if let sIdx = streetIndexById[edge.streetId] {
                        masks[vBase + (sIdx >> 5)] |= UInt32(1) << (sIdx & 31)
                    }
                    heap.push(node: entry.to, key: alt)
                }
            }
        }

        return DijkstraMasksResult(dist: dist, prevNode: prevNode, prevEdge: prevEdge, masks: masks)
    }

    private struct TourEval {
        let objective: Double
        let supplyUtility: Double
        let dtnUtility: Double
        let walkMinutes: Double
        let totalMinutes: Double
        let totalDistanceM: Double
        let arriveMinutes: [Double]
        let sweptMask: [UInt32]
    }

    static func solve(
        placedCards: [PlacedHazardCard],
        map: DecodedNeighborhoodMap,
        graph: AttributedStreetGraph,
        options: OrienteeringOptions
    ) -> OrienteeringResult {
        let t0 = CFAbsoluteTimeGetCurrent()
        let budgetMinutes = max(1.0, options.budgetMinutes)
        let walkSpeedMps = options.walkSpeedMps
        let dwellMinutes = options.dwellMinutesPerStop
        let beta = max(0.0, min(1.0, options.beta))
        let stopCap = max(1, min(maxStops, options.maxStops))
        var rng = Mulberry32PRNG(seed: options.seed)
        let nowMs = options.nowMs

        guard !graph.nodes.isEmpty,
              options.startNodeIdx >= 0,
              options.startNodeIdx < graph.nodes.count else {
            let tEnd = CFAbsoluteTimeGetCurrent()
            return OrienteeringResult(
                stops: [],
                polylinePoints: [],
                stitchedEdgeIds: [],
                servedNeedIds: [],
                pickupOfferIds: [],
                sweptStreets: [],
                avoidedHazardCardIds: [],
                unreachableCardIds: [],
                unreachableCriticalCardIds: [],
                totalDistanceM: 0,
                walkMinutes: 0,
                totalMinutes: 0,
                budgetMinutes: budgetMinutes,
                objectiveScore: 0,
                supplyUtility: 0,
                dtnUtility: 0,
                solverRuntimeMs: max(0.01, (tEnd - t0) * 1000.0)
            )
        }

        var streetIndexById: [String: Int] = [:]
        var streetBuildings: [String: Int] = [:]
        for (idx, s) in map.streets.enumerated() {
            streetIndexById[s.id] = idx
            streetBuildings[s.id] = 0
        }
        for b in map.buildings {
            if let stId = b.streetId, let count = streetBuildings[stId] {
                streetBuildings[stId] = count + 1
            }
        }

        let numStreets = max(1, map.streets.count)
        let numWords = (numStreets + 31) / 32

        let startDijk = dijkstraWithMasks(
            graph: graph,
            startNode: options.startNodeIdx,
            streetIndexById: streetIndexById,
            numWords: numWords
        )

        var streetNodes: [String: [Int]] = [:]
        for edge in graph.edges where edge.passableFoot {
            if startDijk.dist[edge.u].isFinite {
                streetNodes[edge.streetId, default: []].append(edge.u)
            }
            if startDijk.dist[edge.v].isFinite {
                streetNodes[edge.streetId, default: []].append(edge.v)
            }
        }

        let streetsInfo: [StreetInfo] = map.streets.enumerated().map { idx, s in
            let bCount = streetBuildings[s.id] ?? 0
            let staleHours: Double
            if let lastHeard = options.streetLastHeardMs[s.id] {
                staleHours = min(12.0, max(0.0, Double(nowMs - lastHeard) / msPerHour))
            } else {
                staleHours = options.defaultStaleHours
            }
            let dtnGain = computeStreetDtnGain(buildingCount: bCount, staleHours: staleHours)
            let candidates = streetNodes[s.id] ?? []
            let rep = candidates.isEmpty ? nil : candidates[candidates.count / 2]
            return StreetInfo(
                idx: idx,
                streetId: s.id,
                streetName: s.name.isEmpty ? "Unnamed road" : s.name,
                buildingCount: bCount,
                staleHours: staleHours,
                dtnGain: dtnGain,
                repNodeIdx: rep
            )
        }

        var openNeeds: [(card: CardDoc, nodeIdx: Int, anchor: MapXY, score: Double)] = []
        var openOffers: [(card: CardDoc, nodeIdx: Int, anchor: MapXY, remainingCap: Int)] = []
        var unreachableCardIds: [String] = []
        var unreachableCriticalCardIds: [String] = []

        let pinnedIds = options.pinnedCardIds
        for item in placedCards {
            let card = item.card
            let isPinned = pinnedIds.contains(card.id)
            if card.status != .open && !(card.status == .matched && isPinned) { continue }
            if let dup = card.duplicateOf, !dup.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                continue
            }
            if !isPinned && card.kind == .info && !card.needsSecondCheck && card.deadline == nil {
                continue
            }
            let anchor = HazardGraph.getPlacementAnchor(item.placement, map: map)
            let nodeIdx = HazardGraph.snapPassablePlacementNode(item.placement, map: map, graph: graph, mode: .foot)
            guard let anchor, let nodeIdx, startDijk.dist[nodeIdx].isFinite else {
                if card.kind == .need {
                    unreachableCardIds.append(card.id)
                    if card.urgency == .critical {
                        unreachableCriticalCardIds.append(card.id)
                    }
                }
                continue
            }

            if card.kind == .need || (isPinned && card.kind == .info) {
                let baseScore = SurvivalClock.computeSurvivalDecayScore(
                    urgency: card.urgency,
                    deadlineAtMs: card.deadline?.deadlineAtMs,
                    nowMs: nowMs,
                    needsSecondCheck: card.needsSecondCheck
                )
                openNeeds.append((card, nodeIdx, anchor, isPinned ? baseScore * 2.5 : baseScore))
            } else if card.kind == .offer {
                openOffers.append((card, nodeIdx, anchor, max(1, card.supplyCapability?.capacityCount ?? 1)))
            }
        }

        openNeeds.sort { lhs, rhs in
            if lhs.score != rhs.score { return lhs.score > rhs.score }
            return lhs.card.id < rhs.card.id
        }

        let dtnCandidates: [StreetInfo] = beta > 0
            ? streetsInfo
                .filter { $0.dtnGain > 0 && $0.repNodeIdx != nil }
                .sorted { lhs, rhs in
                    if lhs.dtnGain != rhs.dtnGain { return lhs.dtnGain > rhs.dtnGain }
                    return lhs.streetId < rhs.streetId
                }
            : []

        let reservedDtnSlots = min(12, dtnCandidates.count)
        let physicalCap = max(2, stopCap - reservedDtnSlots)

        func findStreetMeta(_ nodeIdx: Int) -> (id: String?, name: String?) {
            for entry in graph.adj[nodeIdx] {
                let e = graph.edges[entry.edgeId]
                if !e.streetName.isEmpty { return (e.streetId, e.streetName) }
            }
            return (nil, nil)
        }

        let speedMPerMin = walkSpeedMps * 60.0

        var stops: [CandidateStop] = []
        for need in openNeeds {
            if stops.count >= physicalCap { break }

            var bestOfferIdx: Int?
            var bestEuclid = Double.infinity
            for oi in 0..<openOffers.count {
                let off = openOffers[oi]
                if off.remainingCap <= 0 { continue }
                if off.card.postId == need.card.postId { continue }
                if !MergeAdvisor.isCompatibleMatch(need: need.card.category, offer: off.card.category) {
                    continue
                }
                let d = hypot(off.anchor.x - need.anchor.x, off.anchor.y - need.anchor.y)
                if d > maxPairWalkM { continue }
                let estPairMin = (startDijk.dist[off.nodeIdx] + d + startDijk.dist[need.nodeIdx]) / speedMPerMin + 2.0 * dwellMinutes
                if estPairMin > budgetMinutes { continue }
                if d < bestEuclid {
                    bestEuclid = d
                    bestOfferIdx = oi
                }
            }

            if let oi = bestOfferIdx, stops.count + 2 <= physicalCap {
                openOffers[oi].remainingCap -= 1
                let offer = openOffers[oi]
                let pIdx = stops.count
                let dIdx = pIdx + 1
                let pStreet = findStreetMeta(offer.nodeIdx)
                let dStreet = findStreetMeta(need.nodeIdx)
                stops.append(
                    CandidateStop(
                        stopIdx: pIdx,
                        kind: .pickup,
                        nodeIdx: offer.nodeIdx,
                        card: offer.card,
                        streetId: offer.card.street == nil ? pStreet.id : nil,
                        streetName: offer.card.street ?? pStreet.name,
                        partnerStopIdx: dIdx,
                        label: "Pick up \(offer.card.summary)"
                    )
                )
                stops.append(
                    CandidateStop(
                        stopIdx: dIdx,
                        kind: .dropoff,
                        nodeIdx: need.nodeIdx,
                        card: need.card,
                        streetId: need.card.street == nil ? dStreet.id : nil,
                        streetName: need.card.street ?? dStreet.name,
                        partnerStopIdx: pIdx,
                        label: "Deliver to \(need.card.summary)"
                    )
                )
            } else {
                let nStreet = findStreetMeta(need.nodeIdx)
                stops.append(
                    CandidateStop(
                        stopIdx: stops.count,
                        kind: .needCheckin,
                        nodeIdx: need.nodeIdx,
                        card: need.card,
                        streetId: need.card.street == nil ? nStreet.id : nil,
                        streetName: need.card.street ?? nStreet.name,
                        partnerStopIdx: nil,
                        label: "Check in: \(need.card.summary)"
                    )
                )
            }
        }

        for dc in dtnCandidates {
            if stops.count >= stopCap { break }
            guard let repNode = dc.repNodeIdx else { continue }
            stops.append(
                CandidateStop(
                    stopIdx: stops.count,
                    kind: .dtnSweep,
                    nodeIdx: repNode,
                    card: nil,
                    streetId: dc.streetId,
                    streetName: dc.streetName,
                    partnerStopIdx: nil,
                    label: "Sweep \(dc.streetName)"
                )
            )
        }

        guard !stops.isEmpty else {
            let tEnd = CFAbsoluteTimeGetCurrent()
            return OrienteeringResult(
                stops: [],
                polylinePoints: [],
                stitchedEdgeIds: [],
                servedNeedIds: [],
                pickupOfferIds: [],
                sweptStreets: [],
                avoidedHazardCardIds: [],
                unreachableCardIds: unreachableCardIds,
                unreachableCriticalCardIds: unreachableCriticalCardIds,
                totalDistanceM: 0,
                walkMinutes: 0,
                totalMinutes: 0,
                budgetMinutes: budgetMinutes,
                objectiveScore: 0,
                supplyUtility: 0,
                dtnUtility: 0,
                solverRuntimeMs: max(0.01, (tEnd - t0) * 1000.0)
            )
        }

        var uniqueNodes: [Int] = [options.startNodeIdx]
        var nodeToSlot: [Int: Int] = [options.startNodeIdx: 0]
        var stopSlot = Array(repeating: 0, count: stops.count)
        var stopStreetBitIdx = Array(repeating: -1, count: stops.count)

        for (i, st) in stops.enumerated() {
            let slot: Int
            if let existing = nodeToSlot[st.nodeIdx] {
                slot = existing
            } else {
                slot = uniqueNodes.count
                uniqueNodes.append(st.nodeIdx)
                nodeToSlot[st.nodeIdx] = slot
            }
            stopSlot[i] = slot
            if let sid = st.streetId {
                stopStreetBitIdx[i] = streetIndexById[sid] ?? -1
            }
        }

        let K = uniqueNodes.count
        var pairDist = Array(repeating: Double.infinity, count: K * K)
        var pairMasks = Array(repeating: UInt32(0), count: K * K * numWords)
        var dijkBySlot: [DijkstraMasksResult] = []
        dijkBySlot.reserveCapacity(K)

        for sk in 0..<K {
            let res = sk == 0
                ? startDijk
                : dijkstraWithMasks(graph: graph, startNode: uniqueNodes[sk], streetIndexById: streetIndexById, numWords: numWords)
            dijkBySlot.append(res)
            for tk in 0..<K {
                let targetNode = uniqueNodes[tk]
                pairDist[sk * K + tk] = res.dist[targetNode]
                let dstOff = (sk * K + tk) * numWords
                let srcOff = targetNode * numWords
                for w in 0..<numWords {
                    pairMasks[dstOff + w] = res.masks[srcOff + w]
                }
            }
        }

        var streetGains = Array(repeating: 0.0, count: numStreets)
        for si in streetsInfo {
            streetGains[si.idx] = si.dtnGain
        }

        let S = stops.count
        var seenStamp = Array(repeating: 0, count: S)
        var stampCounter = 0

        func evaluateTour(_ seq: [Int]) -> TourEval? {
            stampCounter += 1
            let stamp = stampCounter
            var prevSlot = 0
            var walkMin = 0.0
            var totalMin = 0.0
            var totalDistM = 0.0
            var supplyUtil = 0.0
            var openPickups = 0
            var arriveMinutes = Array(repeating: 0.0, count: seq.count)
            var sweptMask = Array(repeating: UInt32(0), count: numWords)

            for i in 0..<seq.count {
                let sIdx = seq[i]
                if seenStamp[sIdx] == stamp { return nil }
                let stop = stops[sIdx]
                if stop.kind == .dropoff {
                    guard let partner = stop.partnerStopIdx, seenStamp[partner] == stamp else {
                        return nil
                    }
                    openPickups -= 1
                } else if stop.kind == .pickup {
                    openPickups += 1
                }
                seenStamp[sIdx] = stamp

                let curSlot = stopSlot[sIdx]
                let d = pairDist[prevSlot * K + curSlot]
                guard d.isFinite else { return nil }

                let legMin = d / speedMPerMin
                walkMin += legMin
                totalDistM += d
                let arrMin = totalMin + legMin
                arriveMinutes[i] = arrMin
                let stopDwell = stop.kind == .dtnSweep ? 0.0 : dwellMinutes
                totalMin = arrMin + stopDwell
                if totalMin > budgetMinutes + 1e-6 { return nil }

                if let card = stop.card, stop.kind == .dropoff || stop.kind == .needCheckin {
                    let arriveMs = nowMs + Int64(floor(arrMin * 60_000.0 + 0.5))
                    let baseUtil = SurvivalClock.computeSurvivalDecayScore(
                        urgency: card.urgency,
                        deadlineAtMs: card.deadline?.deadlineAtMs,
                        nowMs: arriveMs,
                        needsSecondCheck: card.needsSecondCheck
                    )
                    supplyUtil += pinnedIds.contains(card.id) ? baseUtil * 2.5 : baseUtil
                }

                let maskOff = (prevSlot * K + curSlot) * numWords
                for w in 0..<numWords {
                    sweptMask[w] |= pairMasks[maskOff + w]
                }
                let stBit = stopStreetBitIdx[sIdx]
                if stBit >= 0 {
                    sweptMask[stBit >> 5] |= UInt32(1) << (stBit & 31)
                }
                prevSlot = curSlot
            }

            if openPickups != 0 { return nil }

            let retD = pairDist[prevSlot * K + 0]
            guard retD.isFinite else { return nil }
            let retMin = retD / speedMPerMin
            walkMin += retMin
            totalMin += retMin
            totalDistM += retD
            if totalMin > budgetMinutes + 1e-6 { return nil }

            let retOff = (prevSlot * K + 0) * numWords
            for w in 0..<numWords {
                sweptMask[w] |= pairMasks[retOff + w]
            }

            var dtnUtil = 0.0
            if beta > 0 {
                for w in 0..<numWords {
                    var word = sweptMask[w]
                    while word != 0 {
                        let bit = word.trailingZeroBitCount
                        let idx = (w << 5) + bit
                        if idx < numStreets {
                            dtnUtil += streetGains[idx]
                        }
                        word &= word - 1
                    }
                }
            }

            let objective = supplyUtil + beta * dtnUtil - 0.02 * walkMin
            return TourEval(
                objective: objective,
                supplyUtility: supplyUtil,
                dtnUtility: dtnUtil,
                walkMinutes: walkMin,
                totalMinutes: totalMin,
                totalDistanceM: totalDistM,
                arriveMinutes: arriveMinutes,
                sweptMask: sweptMask
            )
        }

        func findBestInsertion(_ seq: [Int], _ curEval: TourEval) -> (candSeq: [Int], candEval: TourEval)? {
            var inTour = Array(repeating: false, count: S)
            for id in seq { inTour[id] = true }

            var bestCandSeq: [Int]?
            var bestCandEval: TourEval?
            var bestRatio = 0.0

            for sIdx in 0..<S where !inTour[sIdx] {
                let st = stops[sIdx]
                if st.kind == .pickup || st.kind == .dropoff { continue }
                if st.kind == .dtnSweep {
                    let stBit = stopStreetBitIdx[sIdx]
                    if stBit >= 0 && (curEval.sweptMask[stBit >> 5] & (UInt32(1) << (stBit & 31))) != 0 {
                        continue
                    }
                }
                let cSlot = stopSlot[sIdx]
                let stopDwell = st.kind == .dtnSweep ? 0.0 : dwellMinutes
                var posChoices: [(pos: Int, deltaD: Double)] = []
                for pos in 0...seq.count {
                    let prevSlot = pos == 0 ? 0 : stopSlot[seq[pos - 1]]
                    let nextSlot = pos == seq.count ? 0 : stopSlot[seq[pos]]
                    let deltaD = pairDist[prevSlot * K + cSlot] + pairDist[cSlot * K + nextSlot] - pairDist[prevSlot * K + nextSlot]
                    guard deltaD.isFinite else { continue }
                    if curEval.totalMinutes + deltaD / speedMPerMin + stopDwell > budgetMinutes + 1e-6 { continue }
                    posChoices.append((pos, deltaD))
                }
                posChoices.sort { $0.deltaD < $1.deltaD }

                for pc in posChoices.prefix(3) {
                    var cand = seq
                    cand.insert(sIdx, at: pc.pos)
                    guard let ev = evaluateTour(cand) else { continue }
                    let gain = ev.objective - curEval.objective
                    if gain <= 1e-6 { continue }
                    let ratio = gain / max(0.25, ev.totalMinutes - curEval.totalMinutes)
                    if ratio > bestRatio {
                        bestRatio = ratio
                        bestCandSeq = cand
                        bestCandEval = ev
                    }
                }
            }

            for pIdx in 0..<S where !inTour[pIdx] && stops[pIdx].kind == .pickup {
                guard let dIdx = stops[pIdx].partnerStopIdx, !inTour[dIdx] else { continue }
                let pSlot = stopSlot[pIdx]
                let dSlot = stopSlot[dIdx]
                if curEval.totalMinutes + pairDist[pSlot * K + dSlot] / speedMPerMin + 2 * dwellMinutes > budgetMinutes + 1e-6 {
                    continue
                }

                var pPosChoices: [(pos: Int, deltaM: Double)] = []
                for pPos in 0...seq.count {
                    let prevSlot = pPos == 0 ? 0 : stopSlot[seq[pPos - 1]]
                    let nextSlot = pPos == seq.count ? 0 : stopSlot[seq[pPos]]
                    let deltaM = pairDist[prevSlot * K + pSlot] + pairDist[pSlot * K + nextSlot] - pairDist[prevSlot * K + nextSlot]
                    if deltaM.isFinite {
                        pPosChoices.append((pPos, deltaM))
                    }
                }
                pPosChoices.sort { $0.deltaM < $1.deltaM }

                for pChoice in pPosChoices.prefix(3) {
                    var withP = seq
                    withP.insert(pIdx, at: pChoice.pos)
                    var dPosChoices: [(dPos: Int, deltaD2: Double)] = []
                    for dPos in (pChoice.pos + 1)...withP.count {
                        let prevSlot = stopSlot[withP[dPos - 1]]
                        let nextSlot = dPos == withP.count ? 0 : stopSlot[withP[dPos]]
                        let deltaD2 = pairDist[prevSlot * K + dSlot] + pairDist[dSlot * K + nextSlot] - pairDist[prevSlot * K + nextSlot]
                        guard deltaD2.isFinite else { continue }
                        if curEval.totalMinutes + (pChoice.deltaM + deltaD2) / speedMPerMin + 2 * dwellMinutes > budgetMinutes + 1e-6 {
                            continue
                        }
                        dPosChoices.append((dPos, deltaD2))
                    }
                    dPosChoices.sort { $0.deltaD2 < $1.deltaD2 }

                    for dc in dPosChoices.prefix(3) {
                        var cand = withP
                        cand.insert(dIdx, at: dc.dPos)
                        guard let ev = evaluateTour(cand) else { continue }
                        let gain = ev.objective - curEval.objective
                        if gain <= 1e-6 { continue }
                        let ratio = gain / max(0.25, ev.totalMinutes - curEval.totalMinutes)
                        if ratio > bestRatio {
                            bestRatio = ratio
                            bestCandSeq = cand
                            bestCandEval = ev
                        }
                    }
                }
            }

            if let bestCandSeq, let bestCandEval {
                return (bestCandSeq, bestCandEval)
            }
            return nil
        }

        func greedyFill(_ initialSeq: [Int], _ initialEval: TourEval) -> (seq: [Int], eval: TourEval) {
            var seq = initialSeq
            var curEval = initialEval

            while seq.count < S {
                guard let next = findBestInsertion(seq, curEval) else { break }
                seq = next.candSeq
                curEval = next.candEval
            }

            return (seq, curEval)
        }

        let emptyEval = evaluateTour([])!
        let seedTour = greedyFill([], emptyEval)
        var bestSeq = seedTour.seq
        var bestEval = seedTour.eval
        var curSeq = bestSeq
        var curEval = bestEval
        var stagnantIters = 0

        for _ in 0..<ilsIterations {
            if stagnantIters >= 25 && bestSeq.count >= 2 {
                let dropPos = Int(floor(rng.nextDouble() * Double(bestSeq.count)))
                let dropId = bestSeq[dropPos]
                let partnerId = stops[dropId].partnerStopIdx
                let cleaned = bestSeq.filter { $0 != dropId && $0 != partnerId }
                let cleanEval = evaluateTour(cleaned) ?? emptyEval
                let refilled = greedyFill(cleaned, cleanEval)
                curSeq = refilled.seq
                curEval = refilled.eval
                stagnantIters = 0
                if curEval.objective > bestEval.objective + 1e-6 {
                    bestSeq = curSeq
                    bestEval = curEval
                }
                continue
            }

            let opRoll = rng.nextDouble()
            var candSeq: [Int]?

            if opRoll < 0.3 && curSeq.count >= 2 {
                let i = Int(floor(rng.nextDouble() * Double(curSeq.count)))
                let j = Int(floor(rng.nextDouble() * Double(curSeq.count)))
                if i != j {
                    var copy = curSeq
                    copy.swapAt(i, j)
                    candSeq = copy
                }
            } else if opRoll < 0.6 && curSeq.count >= 2 {
                let from = Int(floor(rng.nextDouble() * Double(curSeq.count)))
                let to = Int(floor(rng.nextDouble() * Double(curSeq.count)))
                if from != to {
                    var copy = curSeq
                    let item = copy.remove(at: from)
                    copy.insert(item, at: to)
                    candSeq = copy
                }
            } else if opRoll < 0.8 && curSeq.count >= 3 {
                let a = Int(floor(rng.nextDouble() * Double(curSeq.count - 1)))
                let maxSpan = min(4, curSeq.count - 1 - a)
                let b = a + 1 + Int(floor(rng.nextDouble() * Double(maxSpan)))
                var copy = curSeq
                copy[a...b].reverse()
                candSeq = copy
            } else if !curSeq.isEmpty {
                let dropPos = Int(floor(rng.nextDouble() * Double(curSeq.count)))
                let dropId = curSeq[dropPos]
                let partnerId = stops[dropId].partnerStopIdx
                let cleaned = curSeq.filter { $0 != dropId && $0 != partnerId }
                let cleanEval = evaluateTour(cleaned) ?? emptyEval
                candSeq = findBestInsertion(cleaned, cleanEval)?.candSeq ?? cleaned
            }

            if let candSeq, let candEval = evaluateTour(candSeq), candEval.objective > curEval.objective + 1e-6 {
                curSeq = candSeq
                curEval = candEval
                stagnantIters = 0
                if candEval.objective > bestEval.objective + 1e-6 {
                    bestSeq = candSeq
                    bestEval = candEval
                }
                continue
            }
            stagnantIters += 1
        }

        // Stitch exact foot-passable polylines
        var polylinePoints: [MapXY] = [graph.nodes[options.startNodeIdx]]
        var stitchedEdgeIds: [Int] = []
        let slotsPath = [0] + bestSeq.map { stopSlot[$0] } + [0]

        for i in 1..<slotsPath.count {
            let fromSlot = slotsPath[i - 1]
            let toSlot = slotsPath[i]
            if fromSlot == toSlot { continue }
            let dijk = dijkBySlot[fromSlot]
            let targetNode = uniqueNodes[toSlot]

            var legNodes: [Int] = []
            var legEdges: [Int] = []
            var cur = targetNode
            while cur != -1 && cur != uniqueNodes[fromSlot] {
                legNodes.append(cur)
                if dijk.prevEdge[cur] != -1 { legEdges.append(dijk.prevEdge[cur]) }
                cur = dijk.prevNode[cur]
            }
            legNodes.reverse()
            legEdges.reverse()
            stitchedEdgeIds.append(contentsOf: legEdges)
            for nIdx in legNodes {
                let pt = graph.nodes[nIdx]
                if let prev = polylinePoints.last {
                    if hypot(pt.x - prev.x, pt.y - prev.y) > 0.3 {
                        polylinePoints.append(pt)
                    }
                } else {
                    polylinePoints.append(pt)
                }
            }
        }

        var avoidedSet: Set<String> = []
        if graph.edges.contains(where: { !$0.passableFoot }), !bestSeq.isEmpty {
            for i in 1..<slotsPath.count {
                let fromSlot = slotsPath[i - 1]
                let toSlot = slotsPath[i]
                if fromSlot == toSlot { continue }
                let baseDijk = HazardGraph.runSingleSourceDijkstra(graph: graph, startNode: uniqueNodes[fromSlot], mode: nil)
                var cur = uniqueNodes[toSlot]
                while cur != -1 && cur != uniqueNodes[fromSlot] {
                    let eid = baseDijk.prevEdge[cur]
                    if eid != -1 && !graph.edges[eid].passableFoot {
                        for hid in graph.edges[eid].hazardCardIds { avoidedSet.insert(hid) }
                    }
                    cur = baseDijk.prevNode[cur]
                }
            }
        }

        let tourStops: [OrienteeringTourStop] = bestSeq.enumerated().map { idx, sIdx in
            let stop = stops[sIdx]
            let partnerCardId = stop.partnerStopIdx.flatMap { stops[$0].card?.id }
            let arrMin = bestEval.arriveMinutes[idx]
            let arriveMs = nowMs + Int64(floor(arrMin * 60_000.0 + 0.5))
            let clock: SurvivalClockEvaluation? = if let card = stop.card, stop.kind == .dropoff || stop.kind == .needCheckin {
                SurvivalClock.evaluate(card: card, nowMs: arriveMs)
            } else {
                nil
            }
            return OrienteeringTourStop(
                order: idx + 1,
                kind: stop.kind,
                nodeIdx: stop.nodeIdx,
                cardId: stop.card?.id,
                pairedWithCardId: partnerCardId,
                streetId: stop.streetId,
                streetName: stop.streetName,
                label: stop.label,
                arriveMinutes: (arrMin * 10.0).rounded() / 10.0,
                survivalClock: clock
            )
        }

        var servedNeedIds: [String] = []
        var pickupOfferIds: [String] = []
        for ts in tourStops {
            if let cid = ts.cardId {
                if ts.kind == .dropoff || ts.kind == .needCheckin {
                    servedNeedIds.append(cid)
                } else if ts.kind == .pickup {
                    pickupOfferIds.append(cid)
                }
            }
        }

        var sweptStreets: [SweptStreetSummary] = []
        for w in 0..<numWords {
            var word = bestEval.sweptMask[w]
            while word != 0 {
                let bit = word.trailingZeroBitCount
                let idx = (w << 5) + bit
                if idx < streetsInfo.count {
                    let si = streetsInfo[idx]
                    sweptStreets.append(
                        SweptStreetSummary(
                            streetId: si.streetId,
                            streetName: si.streetName,
                            buildingCount: si.buildingCount,
                            staleHours: (si.staleHours * 10.0).rounded() / 10.0,
                            dtnGain: (si.dtnGain * 100.0).rounded() / 100.0
                        )
                    )
                }
                word &= word - 1
            }
        }
        sweptStreets.sort { $0.dtnGain > $1.dtnGain }

        let tEnd = CFAbsoluteTimeGetCurrent()
        return OrienteeringResult(
            stops: tourStops,
            polylinePoints: polylinePoints,
            stitchedEdgeIds: stitchedEdgeIds,
            servedNeedIds: servedNeedIds,
            pickupOfferIds: pickupOfferIds,
            sweptStreets: sweptStreets,
            avoidedHazardCardIds: avoidedSet.sorted(),
            unreachableCardIds: unreachableCardIds,
            unreachableCriticalCardIds: unreachableCriticalCardIds,
            totalDistanceM: Int(floor(bestEval.totalDistanceM + 0.5)),
            walkMinutes: (bestEval.walkMinutes * 100.0).rounded() / 100.0,
            totalMinutes: (bestEval.totalMinutes * 100.0).rounded() / 100.0,
            budgetMinutes: budgetMinutes,
            objectiveScore: (bestEval.objective * 1000.0).rounded() / 1000.0,
            supplyUtility: (bestEval.supplyUtility * 1000.0).rounded() / 1000.0,
            dtnUtility: (bestEval.dtnUtility * 1000.0).rounded() / 1000.0,
            solverRuntimeMs: max(0.01, (tEnd - t0) * 1000.0)
        )
    }
}
