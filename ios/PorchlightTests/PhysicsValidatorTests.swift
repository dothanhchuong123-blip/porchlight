import XCTest
@testable import Porchlight

final class PhysicsValidatorTests: XCTestCase {
    private let createdMs: Int64 = 1_764_000_000_000

    func testAcceptsVerifiedDeadlineAndComputesExactDeadlineAtMs() {
        let rawText = "Mrs. Lopez on Elm Rd says husband's oxygen tank has 3 hours left."
        let deadline = PhysicsValidator.validateDeadline(
            [
                "hoursRemaining": 3.0,
                "resourceLabel": "oxygen tank",
                "quote": "oxygen tank has 3 hours left",
            ],
            rawText: rawText,
            cardClientCreatedAtMs: createdMs
        )

        XCTAssertEqual(deadline?.hoursRemaining, 3.0)
        XCTAssertEqual(deadline?.deadlineAtMs, createdMs + 3 * 3_600_000)
        XCTAssertEqual(deadline?.resourceLabel, "oxygen tank")
        XCTAssertEqual(deadline?.quote, "oxygen tank has 3 hours left")
    }

    func testAcceptsMinutesAndDaylightWindowPhrases() {
        let minText = "Generator fuel runs out in 90 mins at 18 Oak St."
        let minDeadline = PhysicsValidator.validateDeadline(
            [
                "hoursRemaining": 1.5,
                "resourceLabel": "generator fuel",
                "quote": "generator fuel runs out in 90 mins",
            ],
            rawText: minText,
            cardClientCreatedAtMs: createdMs
        )
        XCTAssertEqual(minDeadline?.hoursRemaining, 1.5)
        XCTAssertEqual(minDeadline?.deadlineAtMs, createdMs + 5_400_000)

        let windowText = "Elderly neighbor needs asthma nebulizer battery before dark."
        let windowDeadline = PhysicsValidator.validateDeadline(
            [
                "hoursRemaining": 4.0,
                "resourceLabel": "nebulizer battery",
                "quote": "nebulizer battery before dark",
            ],
            rawText: windowText,
            cardClientCreatedAtMs: createdMs
        )
        XCTAssertEqual(windowDeadline?.hoursRemaining, 4.0)
    }

    func testRejectsFabricatedDeadlineWithoutExplicitDurationPhrase() {
        let rawText = "Mrs. Lopez on Elm Rd needs insulin kept cold."
        let deadline = PhysicsValidator.validateDeadline(
            [
                "hoursRemaining": 2.0,
                "resourceLabel": "insulin",
                "quote": "needs insulin kept cold",
            ],
            rawText: rawText,
            cardClientCreatedAtMs: createdMs
        )
        XCTAssertNil(deadline)
    }

    func testDoesNotLeakDurationAcrossSentenceBoundary() {
        let rawText = "Needs insulin kept cold. Road crew arrives in 2 hours."
        XCTAssertFalse(PhysicsValidator.hasExplicitDuration(quote: "Needs insulin kept cold", rawText: rawText))
        let deadline = PhysicsValidator.validateDeadline(
            [
                "hoursRemaining": 2.0,
                "resourceLabel": "insulin",
                "quote": "Needs insulin kept cold",
            ],
            rawText: rawText,
            cardClientCreatedAtMs: createdMs
        )
        XCTAssertNil(deadline)
    }

    func testValidatesHazardsAndSupplyCapabilitiesWithQuoteGatingAndClamping() {
        let note = "Bridge washed out, passable only on foot. Can power 3 fridges."
        let hazard = PhysicsValidator.validateHazard(
            ["blockage": "vehicle_only", "quote": "Bridge washed out, passable only on foot"],
            rawText: note
        )
        XCTAssertEqual(hazard?.blockage, .vehicleOnly)

        XCTAssertNil(
            PhysicsValidator.validateHazard(
                ["blockage": "impassable_all", "quote": "Fabricated quote"],
                rawText: note
            )
        )

        let supply = PhysicsValidator.validateSupplyCapability(
            ["item": String(repeating: "X", count: 55), "capacityCount": 900, "quote": "Can power 3 fridges"],
            rawText: note
        )
        XCTAssertEqual(supply?.capacityCount, 500)
        XCTAssertEqual(supply?.item.count, 40)
        XCTAssertNil(
            PhysicsValidator.validateSupplyCapability(
                ["item": "generator", "capacityCount": 0, "quote": "Can power 3 fridges"],
                rawText: note
            )
        )

        let extracted = PhysicsValidator.extractValidatedPhysics(
            rawItem: [
                "hazard": ["blockage": "impassable_all", "quote": "invented"],
                "deadline": ["hoursRemaining": 2.0, "resourceLabel": "insulin", "quote": "needs insulin"],
                "supplyCapability": ["item": "gen", "capacityCount": 2, "quote": "nope"],
            ],
            rawText: "Neighbor needs insulin.",
            cardClientCreatedAtMs: createdMs
        )
        XCTAssertNil(extracted.hazard)
        XCTAssertNil(extracted.deadline)
        XCTAssertNil(extracted.supplyCapability)
        XCTAssertEqual(extracted.warnings.count, 3)
    }

    func testSurvivalClockDecayMatchesTypeScriptParityWithinTolerance() {
        let deadlineAtMs = createdMs + 4 * 3_600_000

        // Exact reference values from web/src/lib/survivalClock.test.ts: 20, 25, 30, 40
        let s4h = SurvivalClock.computeSurvivalDecayScore(urgency: .critical, deadlineAtMs: deadlineAtMs, nowMs: createdMs)
        let s2h = SurvivalClock.computeSurvivalDecayScore(urgency: .critical, deadlineAtMs: deadlineAtMs, nowMs: createdMs + 2 * 3_600_000)
        let s1h = SurvivalClock.computeSurvivalDecayScore(urgency: .critical, deadlineAtMs: deadlineAtMs, nowMs: createdMs + 3 * 3_600_000)
        let s0h = SurvivalClock.computeSurvivalDecayScore(urgency: .critical, deadlineAtMs: deadlineAtMs, nowMs: deadlineAtMs)
        let sPast = SurvivalClock.computeSurvivalDecayScore(urgency: .critical, deadlineAtMs: deadlineAtMs, nowMs: deadlineAtMs + 3_600_000)

        XCTAssertEqual(s4h, 20.0, accuracy: 1e-6)
        XCTAssertEqual(s2h, 25.0, accuracy: 1e-6)
        XCTAssertEqual(s1h, 30.0, accuracy: 1e-6)
        XCTAssertEqual(s0h, 40.0, accuracy: 1e-6)
        XCTAssertEqual(sPast, 40.0, accuracy: 1e-6)

        let card = CardDoc(
            id: "c1",
            postId: "p1",
            rawText: "oxygen tank has 4 hours left",
            kind: .need,
            category: .medical,
            urgency: .critical,
            summary: "Oxygen tank low",
            authorUid: "u1",
            authorName: "Tester",
            clientCreatedAt: createdMs,
            needsSecondCheck: true,
            deadline: CardDeadline(
                hoursRemaining: 4.0,
                deadlineAtMs: deadlineAtMs,
                resourceLabel: "oxygen tank",
                quote: "oxygen tank has 4 hours left"
            )
        )

        let ticking = SurvivalClock.evaluate(card: card, nowMs: createdMs + 30 * 60_000)
        XCTAssertEqual(ticking.state, .ticking)
        XCTAssertEqual(ticking.label, "~3h 30m window (oxygen tank)")

        let imminent = SurvivalClock.evaluate(card: card, nowMs: createdMs + 165 * 60_000)
        XCTAssertEqual(imminent.state, .imminent)
        XCTAssertEqual(imminent.label, "~1h 15m left (oxygen tank)")

        let overdue = SurvivalClock.evaluate(card: card, nowMs: deadlineAtMs + 20 * 60_000)
        XCTAssertEqual(overdue.state, .overdue)
        XCTAssertEqual(overdue.label, "Past stated oxygen tank window by 20m")
        XCTAssertEqual(overdue.urgencyScore, 46.0, accuracy: 1e-6)
    }

    func testRebaseDemoDeadlinesOnlyAffectsUnresolvedSeededCardsOnDemoBoard() {
        let anchorNowMs: Int64 = 2_000_000_000_000
        func makeCard(id: String, status: CardStatus = .open) -> CardDoc {
            CardDoc(
                id: id,
                postId: id,
                rawText: "test note with 2 hours left",
                kind: .need,
                category: .medical,
                urgency: .critical,
                summary: "Summary",
                status: status,
                authorUid: "u1",
                authorName: "Tester",
                clientCreatedAt: createdMs,
                deadline: CardDeadline(
                    hoursRemaining: 2.0,
                    deadlineAtMs: 1_000,
                    resourceLabel: "oxygen",
                    quote: "2 hours left"
                )
            )
        }

        let input = [
            makeCard(id: "seed-v2-insulin-past_0"),
            makeCard(id: "seed-v2-oxygen-imminent_0"),
            makeCard(id: "seed-v2-formula-window_0"),
            makeCard(id: "seed-v2-propane-far_0", status: .resolved),
            makeCard(id: "user-card_0"),
        ]

        let nonDemo = SurvivalClock.rebaseDemoDeadlines(boardId: "other-board", cards: input, anchorNowMs: anchorNowMs)
        XCTAssertEqual(nonDemo[0].deadline?.deadlineAtMs, 1_000)

        let customDemo = SurvivalClock.rebaseDemoDeadlines(boardId: "paradise-demo", cards: input, anchorNowMs: anchorNowMs, isDemoBoard: true)
        XCTAssertEqual(customDemo[0].deadline?.deadlineAtMs, anchorNowMs - 25 * 60_000)
        XCTAssertEqual(customDemo[1].deadline?.deadlineAtMs, anchorNowMs + 90 * 60_000)
        XCTAssertEqual(customDemo[3].deadline?.deadlineAtMs, 1_000)

        let rebased = SurvivalClock.rebaseDemoDeadlines(boardId: SurvivalClock.demoBoardId, cards: input, anchorNowMs: anchorNowMs)
        XCTAssertEqual(rebased[0].deadline?.deadlineAtMs, anchorNowMs - 25 * 60_000)
        XCTAssertEqual(rebased[1].deadline?.deadlineAtMs, anchorNowMs + 90 * 60_000)
        XCTAssertEqual(rebased[2].deadline?.deadlineAtMs, anchorNowMs + 5 * 3_600_000)
        XCTAssertEqual(rebased[3].deadline?.deadlineAtMs, 1_000)
        XCTAssertEqual(rebased[4].deadline?.deadlineAtMs, 1_000)
    }
}
