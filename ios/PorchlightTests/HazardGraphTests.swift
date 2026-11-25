import XCTest
@testable import Porchlight

final class HazardGraphTests: XCTestCase {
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

    private func makeBridgeLoopMap() throws -> DecodedNeighborhoodMap {
        let encoded = EncodedMapV1(
            streets: [
                .init(id: "st-north", name: "North Ave", normalizedKey: "north avenue", roadClass: "residential", polylines: [encodeCoords([(0, 0), (200, 0)])], unnamed: false),
                .init(id: "st-east", name: "East St", normalizedKey: "east street", roadClass: "residential", polylines: [encodeCoords([(200, 0), (200, 50), (200, 100)])], unnamed: false),
                .init(id: "st-south", name: "South Ave", normalizedKey: "south avenue", roadClass: "residential", polylines: [encodeCoords([(0, 100), (200, 100)])], unnamed: false),
                .init(id: "st-west", name: "West St", normalizedKey: "west street", roadClass: "residential", polylines: [encodeCoords([(0, 0), (0, 100)])], unnamed: false),
                .init(id: "st-bridge", name: "Creek Bridge Rd", normalizedKey: "creek bridge road", roadClass: "secondary", polylines: [encodeCoords([(200, 50), (320, 50)])], unnamed: false),
                .init(id: "st-island", name: "Island Rd", normalizedKey: "island road", roadClass: "residential", polylines: [encodeCoords([(320, 50), (370, 50)])], unnamed: false),
            ],
            buildings: [
                .init(id: "b-hub-nw", ring: rectRing(cx: 15, cy: 12), cx: 15, cy: 12, areaM2: 100, houseNumber: 10, houseNumberText: "10", addrStreet: "North Ave", streetId: "st-north", distToStreetM: 12, side: 1, streetPosM: 15),
                .init(id: "b-hub-ne", ring: rectRing(cx: 185, cy: 12), cx: 185, cy: 12, areaM2: 100, houseNumber: 190, houseNumberText: "190", addrStreet: "North Ave", streetId: "st-north", distToStreetM: 12, side: 1, streetPosM: 185),
                .init(id: "b-island-1", ring: rectRing(cx: 330, cy: 35), cx: 330, cy: 35, areaM2: 100, houseNumber: 1, houseNumberText: "1", addrStreet: "Island Rd", streetId: "st-island", distToStreetM: 15, side: -1, streetPosM: 10),
                .init(id: "b-island-2", ring: rectRing(cx: 345, cy: 35), cx: 345, cy: 35, areaM2: 100, houseNumber: 2, houseNumberText: "2", addrStreet: "Island Rd", streetId: "st-island", distToStreetM: 15, side: -1, streetPosM: 25),
                .init(id: "b-island-3", ring: rectRing(cx: 360, cy: 35), cx: 360, cy: 35, areaM2: 100, houseNumber: 3, houseNumberText: "3", addrStreet: "Island Rd", streetId: "st-island", distToStreetM: 15, side: -1, streetPosM: 40),
                .init(id: "b-island-4", ring: rectRing(cx: 330, cy: 65), cx: 330, cy: 65, areaM2: 100, houseNumber: 4, houseNumberText: "4", addrStreet: "Island Rd", streetId: "st-island", distToStreetM: 15, side: 1, streetPosM: 10),
                .init(id: "b-island-5", ring: rectRing(cx: 355, cy: 65), cx: 355, cy: 65, areaM2: 100, houseNumber: 5, houseNumberText: "5", addrStreet: "Island Rd", streetId: "st-island", distToStreetM: 15, side: 1, streetPosM: 35),
            ],
            addresses: [],
            bounds: .init(minX: -20, minY: -20, maxX: 400, maxY: 140),
            encoding: "q0.5-delta-v1",
            attribution: "© OpenStreetMap contributors"
        )
        let data = try JSONEncoder().encode(encoded)
        return try HazardGraph.decodeMapV1(data: data)
    }

    private func makeCard(
        id: String,
        status: CardStatus = .open,
        urgency: CardUrgency = .high,
        blockage: CardHazardBlockage? = nil,
        quote: String = "Road blocked"
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: "p-\(id)",
            rawText: quote,
            kind: blockage != nil ? .info : .need,
            category: blockage != nil ? .transport : .medical,
            urgency: urgency,
            summary: "Card \(id)",
            status: status,
            authorUid: "u1",
            authorName: "Tester",
            clientCreatedAt: 1_764_000_000_000,
            hazard: blockage.map { CardHazard(blockage: $0, quote: quote) }
        )
    }

    func testTarjanDetectsCriticalBridgeAndCutIslandThenHealsOnResolve() throws {
        let map = try makeBridgeLoopMap()
        let base = HazardGraph.buildAttributedStreetGraph(map: map)
        let critNeed = makeCard(id: "need-island-crit", urgency: .critical)

        let preTopo = HazardGraph.analyzeTopology(
            graph: base,
            map: map,
            placedCards: [
                PlacedHazardCard(card: critNeed, placement: .house(buildingId: "b-island-2", precision: .address))
            ]
        )

        let bridge = preTopo.criticalBridges.first { $0.streetId == "st-bridge" }
        XCTAssertNotNil(bridge)
        XCTAssertEqual(bridge?.cutBuildingCount, 5)
        XCTAssertEqual(bridge?.cutCriticalCount, 1)
        XCTAssertTrue(preTopo.isolatedIslands.isEmpty)

        // Sever the bridge -> Island Rd becomes an isolated island with 5 homes and 1 critical need
        let hazCard = makeCard(id: "haz-bridge", blockage: .impassableAll, quote: "Creek Bridge washed out")
        let severed = HazardGraph.applyHazardsToGraph(
            baseGraph: base,
            map: map,
            placedCards: [
                PlacedHazardCard(card: hazCard, placement: .street(streetId: "st-bridge", from: 20, to: 100)),
                PlacedHazardCard(card: critNeed, placement: .house(buildingId: "b-island-2", precision: .address)),
            ]
        )
        let postTopo = HazardGraph.analyzeTopology(
            graph: severed.graph,
            map: map,
            placedCards: [
                PlacedHazardCard(card: critNeed, placement: .house(buildingId: "b-island-2", precision: .address))
            ]
        )

        XCTAssertEqual(postTopo.isolatedIslands.count, 1)
        XCTAssertEqual(postTopo.isolatedIslands[0].buildingCount, 5)
        XCTAssertTrue(postTopo.isolatedIslands[0].criticalCardIds.contains("need-island-crit"))

        // Resolve hazard -> island disappears automatically
        let resolvedHaz = makeCard(id: "haz-bridge", status: .resolved, blockage: .impassableAll, quote: "Creek Bridge washed out")
        let healed = HazardGraph.applyHazardsToGraph(
            baseGraph: base,
            map: map,
            placedCards: [
                PlacedHazardCard(card: resolvedHaz, placement: .street(streetId: "st-bridge", from: 20, to: 100))
            ]
        )
        let healedTopo = HazardGraph.analyzeTopology(graph: healed.graph, map: map, placedCards: [])
        XCTAssertTrue(healedTopo.isolatedIslands.isEmpty)
    }

    func testHazardAwareRoutingDetoursAndRespectsVehicleOnlyMode() throws {
        let map = try makeBridgeLoopMap()
        let base = HazardGraph.buildAttributedStreetGraph(map: map)
        let from = MapPlacement.house(buildingId: "b-hub-nw", precision: .address)
        let to = MapPlacement.house(buildingId: "b-hub-ne", precision: .address)

        let baseline = HazardGraph.computeHazardAwareRoute(from: from, to: to, map: map, graph: base, mode: .foot)
        XCTAssertEqual(baseline?.reachable, true)
        XCTAssertEqual(baseline?.detourDeltaM, 0)

        let northBlocked = makeCard(id: "haz-north", blockage: .impassableAll, quote: "North Ave blocked")
        let mutated = HazardGraph.applyHazardsToGraph(
            baseGraph: base,
            map: map,
            placedCards: [
                PlacedHazardCard(card: northBlocked, placement: .street(streetId: "st-north", from: 80, to: 120))
            ]
        )
        let detour = HazardGraph.computeHazardAwareRoute(from: from, to: to, map: map, graph: mutated.graph, mode: .foot)
        XCTAssertEqual(detour?.reachable, true)
        XCTAssertGreaterThan(detour?.detourDeltaM ?? 0, 150)
        XCTAssertEqual(detour?.avoidedHazardCardIds, ["haz-north"])

        // vehicle_only keeps foot open while blocking vehicle
        let vehOnly = makeCard(id: "haz-veh", blockage: .vehicleOnly, quote: "Foot only across bridge")
        let vehApplied = HazardGraph.applyHazardsToGraph(
            baseGraph: base,
            map: map,
            placedCards: [
                PlacedHazardCard(card: vehOnly, placement: .street(streetId: "st-bridge", from: 0, to: 120))
            ]
        )
        let islandHouse = MapPlacement.house(buildingId: "b-island-1", precision: .address)
        let footToIsland = HazardGraph.computeHazardAwareRoute(from: to, to: islandHouse, map: map, graph: vehApplied.graph, mode: .foot)
        let driveToIsland = HazardGraph.computeHazardAwareRoute(from: to, to: islandHouse, map: map, graph: vehApplied.graph, mode: .vehicle)
        XCTAssertEqual(footToIsland?.reachable, true)
        XCTAssertEqual(driveToIsland?.reachable, false)
        XCTAssertEqual(driveToIsland?.isIsolatedIsland, true)
    }
}
