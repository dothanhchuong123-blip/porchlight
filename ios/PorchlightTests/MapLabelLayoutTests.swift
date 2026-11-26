import XCTest
@testable import Porchlight

final class MapLabelLayoutTests: XCTestCase {
    func testDropsLowerPriorityOverlapAndNudgesWithOffsets() {
        let obstacle = CGRect(x: 100, y: 100, width: 14, height: 14)
        let candidates: [MapLabelCandidate<String>] = [
            MapLabelCandidate(
                id: "street-a",
                kind: .street,
                priority: 200,
                rect: CGRect(x: 100, y: 100, width: 90, height: 16),
                value: "Whitson Avenue"
            ),
            MapLabelCandidate(
                id: "island-a",
                kind: .island,
                priority: 400,
                rect: CGRect(x: 96, y: 98, width: 108, height: 18),
                offsets: [CGSize(width: 0, height: -24), CGSize(width: 0, height: 24)],
                value: "Cut off · 3 homes"
            ),
        ]

        let result = MapLabelLayout.place(
            candidates: candidates,
            obstacles: [obstacle],
            viewport: CGSize(width: 390, height: 240)
        )
        XCTAssertEqual(result.placed.map(\.id), ["island-a"])
        XCTAssertEqual(result.hiddenCount, 1)
        XCTAssertFalse(MapLabelLayout.intersects(result.placed[0].rect, obstacle, pad: 3))
    }
}
