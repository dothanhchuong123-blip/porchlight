import XCTest
@testable import Porchlight

final class SupplyChainSolverTests: XCTestCase {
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

    private func makeNeighborhood() -> DecodedNeighborhoodMap {
        let streets: [EncodedMapV1.EncodedStreet] = [
            .init(
                id: "st-oak",
                name: "Oak St",
                normalizedKey: "oak street",
                roadClass: "residential",
                polylines: [encodeCoords([(0, 0), (200, 0)])],
                unnamed: false
            )
        ]
        let buildings: [EncodedMapV1.EncodedBuilding] = [
            .init(
                id: "b-need",
                ring: rectRing(cx: 20, cy: 12),
                cx: 20,
                cy: 12,
                areaM2: 100,
                houseNumber: 10,
                houseNumberText: "10",
                addrStreet: "Oak St",
                streetId: "st-oak",
                distToStreetM: 12,
                side: 1,
                streetPosM: 20
            ),
            .init(
                id: "b-off-1",
                ring: rectRing(cx: 60, cy: 12),
                cx: 60,
                cy: 12,
                areaM2: 100,
                houseNumber: 20,
                houseNumberText: "20",
                addrStreet: "Oak St",
                streetId: "st-oak",
                distToStreetM: 12,
                side: 1,
                streetPosM: 60
            ),
            .init(
                id: "b-off-2",
                ring: rectRing(cx: 100, cy: 12),
                cx: 100,
                cy: 12,
                areaM2: 100,
                houseNumber: 30,
                houseNumberText: "30",
                addrStreet: "Oak St",
                streetId: "st-oak",
                distToStreetM: 12,
                side: 1,
                streetPosM: 100
            ),
        ]
        return HazardGraph.decodeMapV1(
            EncodedMapV1(
                streets: streets,
                buildings: buildings,
                addresses: [],
                bounds: .init(minX: -20, minY: -20, maxX: 220, maxY: 60),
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
        rawText: String,
        supplyCapability: CardSupplyCapability? = nil
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: "post-\(id)",
            rawText: rawText,
            kind: kind,
            category: category,
            urgency: urgency,
            summary: summary,
            status: .open,
            authorUid: "u1",
            authorName: "Tester",
            clientCreatedAt: nowMs,
            supplyCapability: supplyCapability
        )
    }

    func testIsRelevantPairFiltersUnrelatedSuppliesFromMedicalNeedsWhilePreservingIsCompatibleMatch() {
        XCTAssertTrue(MergeAdvisor.isCompatibleMatch(need: .medical, offer: .supplies))

        let medNeed = makeCard(
            id: "need-med",
            kind: .need,
            category: .medical,
            urgency: .critical,
            summary: "Need insulin cooling",
            rawText: "Insulin getting warm, need cooler or backup battery"
        )
        let foldingChairs = makeCard(
            id: "off-chairs",
            kind: .offer,
            category: .supplies,
            summary: "6 folding chairs and tote bags",
            rawText: "Have 6 folding chairs and canvas tote bags to share",
            supplyCapability: CardSupplyCapability(item: "folding chairs", capacityCount: 2, quote: "6 folding chairs")
        )
        let medicalCooler = makeCard(
            id: "off-cooler",
            kind: .offer,
            category: .supplies,
            summary: "Insulated cooler with ice packs",
            rawText: "Spare insulated cooler with ice packs for insulin",
            supplyCapability: CardSupplyCapability(item: "cooler", capacityCount: 1, quote: "cooler with ice packs")
        )

        XCTAssertFalse(SupplyChainSolver.isRelevantPair(need: medNeed, offer: foldingChairs))
        XCTAssertTrue(SupplyChainSolver.isRelevantPair(need: medNeed, offer: medicalCooler))

        let powerNeed = makeCard(
            id: "need-pwr",
            kind: .need,
            category: .power,
            urgency: .critical,
            summary: "Need backup power for oxygen",
            rawText: "Mr. Hayes needs generator or backup power for home oxygen"
        )
        let campStove = makeCard(
            id: "off-stove",
            kind: .offer,
            category: .supplies,
            summary: "Camp stove available to share",
            rawText: "Spare camp stove available to share"
        )
        let cordOffer = makeCard(
            id: "off-cord",
            kind: .offer,
            category: .supplies,
            summary: "100 ft heavy extension cord",
            rawText: "Have 100 ft heavy extension cord"
        )
        XCTAssertFalse(SupplyChainSolver.isRelevantPair(need: powerNeed, offer: foldingChairs))
        XCTAssertFalse(SupplyChainSolver.isRelevantPair(need: powerNeed, offer: campStove))
        XCTAssertTrue(SupplyChainSolver.isRelevantPair(need: powerNeed, offer: cordOffer))

        let map = makeNeighborhood()
        let graph = HazardGraph.buildAttributedStreetGraph(map: map)
        let proposals = SupplyChainSolver.synthesize(
            placedCards: [
                PlacedHazardCard(card: medNeed, placement: .house(buildingId: "b-need", precision: .address)),
                PlacedHazardCard(card: foldingChairs, placement: .house(buildingId: "b-off-1", precision: .address)),
                PlacedHazardCard(card: medicalCooler, placement: .house(buildingId: "b-off-2", precision: .address)),
            ],
            map: map,
            graph: graph,
            nowMs: nowMs
        )

        XCTAssertFalse(proposals.contains { $0.offerIds.contains("off-chairs") })
        XCTAssertTrue(proposals.contains { $0.offerIds.contains("off-cooler") && $0.needIds.contains("need-med") })
    }
}
