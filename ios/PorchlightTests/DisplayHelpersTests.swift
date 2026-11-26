import XCTest
@testable import Porchlight

final class DisplayHelpersTests: XCTestCase {
    private let nowMs: Int64 = 1_764_000_000_000

    private func makeCard(
        id: String = "c1",
        status: CardStatus = .open,
        aiSource: AiSource = .onDevice,
        authorUid: String = "u1",
        authorName: String = "Ana",
        clientCreatedAt: Int64? = nil,
        hasPendingWrites: Bool = false,
        relayedBy: String? = nil,
        relayedByName: String? = nil,
        relayHops: Int? = nil,
        sortedByName: String? = nil,
        needsSecondCheck: Bool = false,
        deferredFromOnDevice: Bool = false,
        hazard: CardHazard? = nil,
        deadline: CardDeadline? = nil
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: "post-\(id)",
            rawText: "Sample neighborhood note",
            kind: .need,
            category: .medical,
            urgency: .high,
            summary: "Need backup power",
            status: status,
            aiSource: aiSource,
            authorUid: authorUid,
            authorName: authorName,
            clientCreatedAt: clientCreatedAt ?? (nowMs - 120_000),
            hasPendingWrites: hasPendingWrites,
            relayedBy: relayedBy,
            relayedByName: relayedByName,
            relayHops: relayHops,
            sortedByName: sortedByName,
            needsSecondCheck: needsSecondCheck,
            deferredFromOnDevice: deferredFromOnDevice,
            hazard: hazard,
            deadline: deadline
        )
    }

    func testFormatDisplayRawTextStripsZeroRadioPacketPrefix() {
        XCTAssertEqual(
            DisplayHelpers.formatDisplayRawText("[Synced via zero-radio packet] Need insulin cooler on Bee Tree Rd"),
            "Need insulin cooler on Bee Tree Rd"
        )
        XCTAssertEqual(
            DisplayHelpers.formatDisplayRawText("Plain neighborhood note"),
            "Plain neighborhood note"
        )
    }

    func testSelectRowFootnotePrioritizesClockHazardSecondLookAndNotSentYet() {
        let deadlineAndHazard = makeCard(
            id: "c-clock",
            needsSecondCheck: true,
            hazard: CardHazard(blockage: .impassableAll, quote: "Bridge out"),
            deadline: CardDeadline(
                hoursRemaining: 1.25,
                deadlineAtMs: nowMs + 75 * 60_000,
                resourceLabel: "oxygen",
                quote: "75 mins left of oxygen"
            )
        )
        let pendingDeadline = makeCard(
            id: "c-clock-pending",
            hasPendingWrites: true,
            needsSecondCheck: true,
            hazard: CardHazard(blockage: .impassableAll, quote: "Bridge out"),
            deadline: deadlineAndHazard.deadline
        )
        let rClock = DisplayHelpers.selectRowFootnote(card: pendingDeadline, viewerUid: "u1", nowMs: nowMs)
        XCTAssertTrue(rClock.hasPendingSuffix)
        XCTAssertTrue(rClock.text.contains("oxygen"))
        XCTAssertTrue(rClock.text.contains("Not sent yet"))
        XCTAssertEqual(rClock.tone, .critical)

        let hazardOnly = makeCard(
            id: "c-haz",
            needsSecondCheck: true,
            hazard: CardHazard(blockage: .liveWireAvoid, quote: "Live wire across road")
        )
        let rHaz = DisplayHelpers.selectRowFootnote(card: hazardOnly, viewerUid: "u1", nowMs: nowMs)
        XCTAssertEqual(rHaz.text, "Keep clear · live wire")
        XCTAssertEqual(rHaz.tone, .critical)

        let deferredPending = makeCard(
            id: "c-def",
            hasPendingWrites: true,
            deferredFromOnDevice: true
        )
        let rDef = DisplayHelpers.selectRowFootnote(card: deferredPending, viewerUid: "u1", nowMs: nowMs)
        XCTAssertEqual(rDef.text, "Phone unsure · asked the cloud · Not sent yet")
        XCTAssertEqual(rDef.tone, .cloud)
    }

    func testBuildChainOfHandsStaysHonestCompactAndFlagsInvalidSig() {
        let routine = makeCard(id: "c-routine", aiSource: .cloud, authorUid: "u1", authorName: "Ana")
        let routineChain = DisplayHelpers.buildChainOfHands(card: routine, viewerUid: "u2", nowMs: nowMs)
        XCTAssertTrue(routineChain.compact)
        XCTAssertFalse(routineChain.hasFailure)
        XCTAssertEqual(routineChain.steps.count, 2)

        let relayed = makeCard(
            id: "c-relayed",
            aiSource: .onDevice,
            authorUid: "u1",
            authorName: "Ana",
            relayedBy: "u-ray",
            relayedByName: "Ray",
            relayHops: 2,
            sortedByName: "Ray's iPad"
        )
        let badChain = DisplayHelpers.buildChainOfHands(
            card: relayed,
            sigStatus: CardSignatureCheckResult(
                author: .invalid,
                sorter: .verified,
                summary: "Signature check failed",
                hasFailure: true
            ),
            viewerUid: "u-me",
            nowMs: nowMs
        )
        XCTAssertFalse(badChain.compact)
        XCTAssertTrue(badChain.hasFailure)
        XCTAssertTrue(badChain.steps.contains { $0.id == "carried" && $0.detail.contains("2 hops") })
        XCTAssertEqual(badChain.steps.first?.tone, .invalid)
    }

    func testClassifyBoardLoadErrorSurfacesVerificationFailureClearly() {
        let perm = DisplayHelpers.classifyBoardLoadError("Missing or insufficient permissions.")
        XCTAssertTrue(perm.contains("this device isn't verified yet"))
        XCTAssertTrue(perm.contains("App Check debug token"))

        let appCheck = DisplayHelpers.classifyBoardLoadError("Failed to exchange debug token (403)")
        XCTAssertTrue(appCheck.contains("this device isn't verified yet"))

        let other = DisplayHelpers.classifyBoardLoadError("The Internet connection appears to be offline.")
        XCTAssertEqual(other, "Can't reach the board right now: The Internet connection appears to be offline.")
    }

    func testFormatSortResultBannerAndSourceTags() {
        let onDevice = DisplayHelpers.formatSortResultBanner(
            source: .onDevice,
            latencyMs: 2100,
            routeCode: .onDeviceReady
        )
        XCTAssertEqual(onDevice.kicker, "ON THIS PHONE")
        XCTAssertEqual(onDevice.headline, "Sorted on this phone in 2.1 s. Nothing left the device.")

        let cloudUnavailable = DisplayHelpers.formatSortResultBanner(
            source: .cloud,
            latencyMs: 1400,
            routeCode: .onDeviceUnavailable
        )
        XCTAssertEqual(cloudUnavailable.kicker, "CLOUD")
        XCTAssertEqual(cloudUnavailable.headline, "Sorted in the cloud in 1.4 s. This phone can't sort offline yet.")

        let queued = DisplayHelpers.formatSortResultBanner(source: .pending, offlineQueued: true)
        XCTAssertEqual(queued.kicker, "SAVED ON PHONE")
        XCTAssertTrue(queued.headline.contains("Saved on this phone"))

        let tagMine = DisplayHelpers.formatCardSourceTag(card: makeCard(aiSource: .onDevice, authorUid: "u1"), viewerUid: "u1")
        XCTAssertEqual(tagMine.label, "ON THIS PHONE")

        let tagNeighbor = DisplayHelpers.formatCardSourceTag(card: makeCard(aiSource: .onDevice, sortedByName: "Maya"), viewerUid: "u1")
        XCTAssertEqual(tagNeighbor.label, "NEIGHBOR'S PHONE")

        let borrowed = makeCard(
            authorUid: "u1",
            relayedBy: "u-maya",
            relayedByName: "Maya",
            relayHops: 1,
            sortedByName: "Maya"
        )
        XCTAssertEqual(DisplayHelpers.formatBorrowedSortLine(card: borrowed), "Sorted on Maya's phone, carried here by hand.")
    }
}
