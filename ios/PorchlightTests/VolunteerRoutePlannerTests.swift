import XCTest
@testable import Porchlight

final class VolunteerRoutePlannerTests: XCTestCase {
    private let nowMs: Int64 = 1_764_000_000_000

    private func encodeCoords(_ pts: [(Double, Double)]) -> String {
        var ints: [Int] = []
        var px = 0
        var py = 0
        for (idx, pt) in pts.enumerated() {
            let qx = Int((pt.0 * 2.0).rounded())
            let qy = Int((pt.1 * 2.0).rounded())
            if idx == 0 {
                ints.append(qx)
                ints.append(qy)
            } else {
                let dx = qx - px
                let dy = qy - py
                if dx == 0 && dy == 0 { continue }
                ints.append(dx)
                ints.append(dy)
            }
            px = qx
            py = qy
        }
        return ints.map(String.init).joined(separator: ",")
    }

    private func rectRing(cx: Double, cy: Double) -> String {
        encodeCoords([(cx - 5, cy - 5), (cx + 5, cy - 5), (cx + 5, cy + 5), (cx - 5, cy + 5)])
    }

    private func makeGridNeighborhood() -> DecodedNeighborhoodMap {
        var streets: [EncodedMapV1.EncodedStreet] = []
        for row in 0...3 {
            let y = Double(row * 100)
            streets.append(
                .init(
                    id: "st-h-\(row)",
                    name: "Horizontal \(row) Ave",
                    normalizedKey: "horizontal \(row) avenue",
                    roadClass: "residential",
                    polylines: [encodeCoords([(0, y), (300, y)])],
                    unnamed: false
                )
            )
        }
        for col in 0...3 {
            let x = Double(col * 100)
            streets.append(
                .init(
                    id: "st-v-\(col)",
                    name: "Vertical \(col) St",
                    normalizedKey: "vertical \(col) street",
                    roadClass: "residential",
                    polylines: [encodeCoords([(x, 0), (x, 300)])],
                    unnamed: false
                )
            )
        }

        var buildings: [EncodedMapV1.EncodedBuilding] = []
        var idx = 0
        for row in 0...3 {
            for col in 0...2 {
                let cx = Double(col * 100 + 35)
                let cy = Double(row * 100 + 12)
                for sub in 0..<3 {
                    let bx = cx + Double(sub * 15)
                    buildings.append(
                        .init(
                            id: "b-\(idx)",
                            ring: rectRing(cx: bx, cy: cy),
                            cx: bx,
                            cy: cy,
                            areaM2: 100,
                            houseNumber: idx + 1,
                            houseNumberText: "\(idx + 1)",
                            addrStreet: "Horizontal \(row) Ave",
                            streetId: "st-h-\(row)",
                            distToStreetM: 12,
                            side: 1,
                            streetPosM: bx
                        )
                    )
                    idx += 1
                }
            }
        }

        return HazardGraph.decodeMapV1(
            EncodedMapV1(
                streets: streets,
                buildings: buildings,
                addresses: [],
                bounds: .init(minX: -20, minY: -20, maxX: 340, maxY: 340),
                encoding: "q0.5-delta-v1",
                attribution: "© OpenStreetMap contributors"
            )
        )
    }

    private func makeCard(
        id: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency = .high,
        summary: String,
        rawText: String? = nil,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil,
        supplyCapability: CardSupplyCapability? = nil
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: "post-\(id)",
            rawText: rawText ?? summary,
            kind: kind,
            category: category,
            urgency: urgency,
            summary: summary,
            status: .open,
            authorUid: "u1",
            authorName: "Tester",
            clientCreatedAt: nowMs,
            hazard: hazard,
            deadline: deadline,
            supplyCapability: supplyCapability
        )
    }

    func testSupplyChainSynthesizesCapacitatedAndPowerBridgeProposals() {
        let map = makeGridNeighborhood()
        let graph = HazardGraph.buildAttributedStreetGraph(map: map)

        let placed: [PlacedHazardCard] = [
            PlacedHazardCard(
                card: makeCard(
                    id: "off-gen",
                    kind: .offer,
                    category: .power,
                    urgency: .normal,
                    summary: "Honda generator",
                    rawText: "Generator can power 3 fridges",
                    supplyCapability: CardSupplyCapability(item: "generator", capacityCount: 3, quote: "can power 3 fridges")
                ),
                placement: .house(buildingId: "b-0", precision: .address)
            ),
            PlacedHazardCard(
                card: makeCard(
                    id: "off-cord",
                    kind: .offer,
                    category: .supplies,
                    urgency: .normal,
                    summary: "100 ft heavy extension cord",
                    rawText: "Have 100 ft heavy extension cord",
                    supplyCapability: CardSupplyCapability(item: "extension cord", capacityCount: 1, quote: "100 ft heavy extension cord")
                ),
                placement: .house(buildingId: "b-3", precision: .address)
            ),
            PlacedHazardCard(
                card: makeCard(id: "need-1", kind: .need, category: .medical, urgency: .critical, summary: "Insulin fridge"),
                placement: .house(buildingId: "b-4", precision: .address)
            ),
            PlacedHazardCard(
                card: makeCard(id: "need-2", kind: .need, category: .medical, urgency: .high, summary: "CPAP battery"),
                placement: .house(buildingId: "b-5", precision: .address)
            ),
            PlacedHazardCard(
                card: makeCard(id: "need-3", kind: .need, category: .medical, urgency: .high, summary: "Nebulizer"),
                placement: .house(buildingId: "b-6", precision: .address)
            ),
        ]

        let proposals = SupplyChainSolver.synthesize(placedCards: placed, map: map, graph: graph, nowMs: nowMs)
        let cap = proposals.first { $0.kind == .capacitated && $0.offerIds == ["off-gen"] }
        XCTAssertEqual(cap?.needIds.count, 3)

        let chain = proposals.first {
            $0.kind == .compoundChain &&
                $0.offerIds.contains("off-gen") &&
                $0.offerIds.contains("off-cord") &&
                $0.needIds == ["need-1"]
        }
        XCTAssertNotNil(chain)
    }

    func testOrienteeringEnforcesBudgetPrecedenceNoHazardsDeterminismAndSpeed() {
        let map = makeGridNeighborhood()
        let base = HazardGraph.buildAttributedStreetGraph(map: map)

        var placed: [PlacedHazardCard] = []
        for i in 0..<10 {
            let offCat: CardCategory = i % 2 == 0 ? .power : .water
            let needCat: CardCategory = i % 2 == 0 ? .medical : .water
            placed.append(
                PlacedHazardCard(
                    card: makeCard(id: "off-\(i)", kind: .offer, category: offCat, urgency: .normal, summary: "Offer \(i)"),
                    placement: .house(buildingId: "b-\(i)", precision: .address)
                )
            )
            placed.append(
                PlacedHazardCard(
                    card: makeCard(
                        id: "need-\(i)",
                        kind: .need,
                        category: needCat,
                        urgency: i < 3 ? .critical : .high,
                        summary: "Need \(i)",
                        deadline: i < 4 ? CardDeadline(hoursRemaining: 2.0, deadlineAtMs: nowMs + 7_200_000, resourceLabel: "oxygen", quote: "2 hours") : nil
                    ),
                    placement: .house(buildingId: "b-\((i + 10) % map.buildings.count)", precision: .address)
                )
            )
        }
        for i in 20..<30 {
            placed.append(
                PlacedHazardCard(
                    card: makeCard(id: "chk-\(i)", kind: .need, category: .medical, urgency: .high, summary: "Check \(i)"),
                    placement: .house(buildingId: "b-\(i)", precision: .address)
                )
            )
        }

        // Sever a middle horizontal street edge
        placed.append(
            PlacedHazardCard(
                card: makeCard(
                    id: "haz-mid",
                    kind: .info,
                    category: .transport,
                    urgency: .high,
                    summary: "Live wire across Horizontal 1 Ave",
                    hazard: CardHazard(blockage: .liveWireAvoid, quote: "Live wire across Horizontal 1 Ave")
                ),
                placement: .street(streetId: "st-h-1", from: 110, to: 190)
            )
        )

        let applied = HazardGraph.applyHazardsToGraph(baseGraph: base, map: map, placedCards: placed)
        let lastHeard: [String: Int64] = [
            "st-h-0": nowMs - 60_000,
            "st-h-3": nowMs - 10 * 3_600_000,
        ]

        for budget in [15.0, 20.0, 30.0, 45.0] {
            let tour = VolunteerRoutePlanner.solve(
                placedCards: placed,
                map: map,
                graph: applied.graph,
                options: OrienteeringOptions(
                    startNodeIdx: 0,
                    budgetMinutes: budget,
                    nowMs: nowMs,
                    beta: 0.35,
                    streetLastHeardMs: lastHeard
                )
            )

            XCTAssertLessThanOrEqual(tour.totalMinutes, budget + 1e-6)
            for eid in tour.stitchedEdgeIds {
                XCTAssertTrue(applied.graph.edges[eid].passableFoot)
            }

            var indexByCard: [String: Int] = [:]
            for (idx, stop) in tour.stops.enumerated() {
                if let cid = stop.cardId { indexByCard[cid] = idx }
            }
            for stop in tour.stops {
                if stop.kind == .dropoff, let paired = stop.pairedWithCardId, let cid = stop.cardId {
                    let pIdx = indexByCard[paired]
                    let dIdx = indexByCard[cid]
                    XCTAssertNotNil(pIdx)
                    XCTAssertNotNil(dIdx)
                    if let pIdx, let dIdx {
                        XCTAssertLessThan(pIdx, dIdx)
                    }
                }
            }

            XCTAssertLessThan(tour.solverRuntimeMs, 15.0)
        }

        // Deterministic repeatability
        let run1 = VolunteerRoutePlanner.solve(
            placedCards: placed,
            map: map,
            graph: applied.graph,
            options: OrienteeringOptions(startNodeIdx: 0, budgetMinutes: 30, nowMs: nowMs, beta: 0.35, streetLastHeardMs: lastHeard)
        )
        let run2 = VolunteerRoutePlanner.solve(
            placedCards: placed,
            map: map,
            graph: applied.graph,
            options: OrienteeringOptions(startNodeIdx: 0, budgetMinutes: 30, nowMs: nowMs, beta: 0.35, streetLastHeardMs: lastHeard)
        )
        XCTAssertEqual(run1.stops.map { "\($0.kind.rawValue):\($0.cardId ?? $0.streetId ?? "")" }, run2.stops.map { "\($0.kind.rawValue):\($0.cardId ?? $0.streetId ?? "")" })
        XCTAssertEqual(run1.totalDistanceM, run2.totalDistanceM)

        // DTN responsiveness: beta = 0.7 sweeps stale st-h-3 over fresh st-h-0 when no cards present
        let dtnOnly = VolunteerRoutePlanner.solve(
            placedCards: [],
            map: map,
            graph: base,
            options: OrienteeringOptions(
                startNodeIdx: 0,
                budgetMinutes: 20,
                nowMs: nowMs,
                beta: 0.7,
                streetLastHeardMs: ["st-h-0": nowMs - 60_000, "st-h-3": nowMs - 11 * 3_600_000]
            )
        )
        XCTAssertTrue(dtnOnly.sweptStreets.contains { $0.streetId == "st-h-3" })
    }

    func testPinnedCardIdsPullsOpenAndMatchedCardsIntoRoute() {
        let map = makeGridNeighborhood()
        let graph = HazardGraph.buildAttributedStreetGraph(map: map)
        let openCard = makeCard(id: "pin-open", kind: .need, category: .water, urgency: .normal, summary: "Bottle refill")
        let matchedCard = CardDoc(
            id: "pin-matched",
            postId: "post-pin-matched",
            rawText: "Check insulin cooler battery",
            kind: .need,
            category: .medical,
            urgency: .high,
            summary: "Check insulin battery",
            status: .matched,
            authorUid: "u1",
            authorName: "Tester",
            clientCreatedAt: nowMs
        )
        let placed: [PlacedHazardCard] = [
            PlacedHazardCard(card: openCard, placement: .house(buildingId: "b-0", precision: .address)),
            PlacedHazardCard(card: matchedCard, placement: .house(buildingId: "b-1", precision: .address)),
        ]
        let tour = VolunteerRoutePlanner.solve(
            placedCards: placed,
            map: map,
            graph: graph,
            options: OrienteeringOptions(
                startNodeIdx: 0,
                budgetMinutes: 20,
                nowMs: nowMs,
                pinnedCardIds: Set(["pin-open", "pin-matched"])
            )
        )
        let stopIds = Set(tour.stops.compactMap(\.cardId))
        XCTAssertTrue(stopIds.contains("pin-open"))
        XCTAssertTrue(stopIds.contains("pin-matched"))
    }

    func testSolveEqualityIgnoresWallClockSolverRuntimeMs() {
        let map = makeGridNeighborhood()
        let graph = HazardGraph.buildAttributedStreetGraph(map: map)
        let card = makeCard(id: "eq-need", kind: .need, category: .medical, urgency: .critical, summary: "Need oxygen")
        let placed = [PlacedHazardCard(card: card, placement: .house(buildingId: "b-0", precision: .address))]
        let opts = OrienteeringOptions(startNodeIdx: 0, budgetMinutes: 30, nowMs: nowMs, beta: 0.35)

        let first = VolunteerRoutePlanner.solve(placedCards: placed, map: map, graph: graph, options: opts)
        let second = VolunteerRoutePlanner.solve(placedCards: placed, map: map, graph: graph, options: opts)
        XCTAssertEqual(first, second)

        let differentRuntime = OrienteeringResult(
            stops: first.stops,
            polylinePoints: first.polylinePoints,
            stitchedEdgeIds: first.stitchedEdgeIds,
            servedNeedIds: first.servedNeedIds,
            pickupOfferIds: first.pickupOfferIds,
            sweptStreets: first.sweptStreets,
            avoidedHazardCardIds: first.avoidedHazardCardIds,
            unreachableCardIds: first.unreachableCardIds,
            unreachableCriticalCardIds: first.unreachableCriticalCardIds,
            totalDistanceM: first.totalDistanceM,
            walkMinutes: first.walkMinutes,
            totalMinutes: first.totalMinutes,
            budgetMinutes: first.budgetMinutes,
            objectiveScore: first.objectiveScore,
            supplyUtility: first.supplyUtility,
            dtnUtility: first.dtnUtility,
            solverRuntimeMs: first.solverRuntimeMs + 42.5
        )
        XCTAssertEqual(first, differentRuntime)

        let differentBudget = VolunteerRoutePlanner.solve(
            placedCards: placed,
            map: map,
            graph: graph,
            options: OrienteeringOptions(startNodeIdx: 0, budgetMinutes: 15, nowMs: nowMs, beta: 0.35)
        )
        XCTAssertNotEqual(first, differentBudget)
    }
}
