import XCTest
@testable import Porchlight

final class ClockStripLayoutTests: XCTestCase {
    private func makeCard(
        id: String,
        resource: String,
        street: String,
        deadlineAtMs: Int64,
        urgency: CardUrgency = .critical
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: "post-\(id)",
            rawText: "\(resource) on \(street)",
            kind: .need,
            category: .medical,
            urgency: urgency,
            summary: "\(resource) on \(street)",
            locationHint: street,
            street: street,
            status: .open,
            aiSource: .onDevice,
            authorUid: "u1",
            authorName: "Neighbor",
            clientCreatedAt: 1000,
            deadline: CardDeadline(
                hoursRemaining: 1.5,
                deadlineAtMs: deadlineAtMs,
                resourceLabel: resource,
                quote: resource
            )
        )
    }

    func testTimelineReservesPastGutterLeftOfNow() {
        let now: Int64 = 1_000_000_000
        let c1 = makeCard(id: "1", resource: "oxygen", street: "Whitson Ave", deadlineAtMs: now + 90 * 60_000)
        let layout = ClockStripLayout.computeTimeline(
            stripWidth: 720,
            hasOverdue: true,
            hasFuture: true,
            inWindow: [.init(card: c1, remainingMs: 90 * 60_000)]
        )
        XCTAssertGreaterThanOrEqual(layout.axisLeft, 116)
        XCTAssertLessThanOrEqual(layout.axisRight, 720 - 118)
        XCTAssertEqual(layout.clusters.count, 1)
        XCTAssertGreaterThanOrEqual(layout.clusters[0].centerX, layout.axisLeft + 10)
    }

    func testTimelineSeparatesOrMergesOverlappingClusters() {
        let now: Int64 = 1_000_000_000
        let entries: [ClockStripLayout.DeadlineEntry] = [
            .init(card: makeCard(id: "a", resource: "oxygen", street: "Whitson", deadlineAtMs: now + 60 * 60_000), remainingMs: 60 * 60_000),
            .init(card: makeCard(id: "b", resource: "formula", street: "Whitson", deadlineAtMs: now + 75 * 60_000), remainingMs: 75 * 60_000),
            .init(card: makeCard(id: "c", resource: "insulin", street: "Pine", deadlineAtMs: now + 90 * 60_000), remainingMs: 90 * 60_000),
        ]
        let layout = ClockStripLayout.computeTimeline(
            stripWidth: 680,
            hasOverdue: true,
            hasFuture: true,
            inWindow: entries
        )

        for i in 0 ..< layout.clusters.count {
            for j in (i + 1) ..< layout.clusters.count {
                let a = layout.clusters[i]
                let b = layout.clusters[j]
                if a.row != b.row { continue }
                let aRight = a.centerX + 4 + ClockStripLayout.estimateLabelWidth(a.label)
                XCTAssertGreaterThanOrEqual(b.centerX + 4, aRight)
            }
        }
    }

    func testSortDeadlineCardsOrdersPastThenSoonest() {
        let now: Int64 = 1_000_000_000
        let late = makeCard(id: "late", resource: "propane", street: "Oak", deadlineAtMs: now + 8 * 3_600_000, urgency: .high)
        let soon = makeCard(id: "soon", resource: "oxygen", street: "Whitson", deadlineAtMs: now + 90 * 60_000, urgency: .critical)
        let past = makeCard(id: "past", resource: "insulin", street: "Whitson", deadlineAtMs: now - 25 * 60_000, urgency: .critical)

        let sorted = ClockStripLayout.sortDeadlineCards([late, soon, past], nowMs: now)
        XCTAssertEqual(sorted.map(\.card.id), ["past", "soon", "late"])
    }
}
