import XCTest
@testable import Porchlight

/// Mirrors the computeBoardTally tests in web/src/lib/display.test.ts.
final class BoardTallyTests: XCTestCase {
    func testCountsUnresolvedNeedsFoldingDuplicateReports() {
        let cards = [
            TallyCard(id: "a", kind: .need, urgency: .critical, status: .open),
            TallyCard(id: "b", kind: .need, urgency: .critical, status: .matched),
            TallyCard(id: "c", kind: .need, urgency: .normal, status: .resolved),
            TallyCard(id: "d", kind: .need, urgency: .high, status: .open, duplicateOf: "a"),
            TallyCard(id: "e", kind: .offer, urgency: .normal, status: .open),
            TallyCard(id: "f", kind: .offer, urgency: .normal, status: .resolved),
            TallyCard(id: "g", kind: .info, urgency: .high, status: .open),
        ]
        XCTAssertEqual(DisplayHelpers.boardTally(cards), BoardTally(litPorches: 2, needHelpNow: 2, canShare: 1))
    }

    func testDuplicateStandsAloneOnceOriginalIsResolved() {
        let cards = [
            TallyCard(id: "a", kind: .need, urgency: .normal, status: .resolved),
            TallyCard(id: "d", kind: .need, urgency: .normal, status: .open, duplicateOf: "a"),
        ]
        XCTAssertEqual(DisplayHelpers.boardTally(cards).litPorches, 1)
    }

    func testFormatCountMatchesWeb() {
        XCTAssertEqual(DisplayHelpers.formatCount(0), "Zero")
        XCTAssertEqual(DisplayHelpers.formatCount(9), "Nine")
        XCTAssertEqual(DisplayHelpers.formatCount(11), "11")
    }
}
