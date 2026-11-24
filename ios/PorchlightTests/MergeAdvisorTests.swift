import XCTest
@testable import Porchlight

final class MergeAdvisorTests: XCTestCase {
    private func makeCard(
        id: String,
        postId: String? = nil,
        rawText: String,
        kind: CardKind,
        category: CardCategory,
        urgency: CardUrgency = .normal,
        summary: String = "Summary",
        locationHint: String? = nil,
        street: String? = nil,
        geo: CardGeoPoint? = nil,
        status: CardStatus = .open,
        duplicateOf: String? = nil,
        authorName: String = "Neighbor",
        clientCreatedAt: Int64 = 1_732_440_000_000
    ) -> CardDoc {
        CardDoc(
            id: id,
            postId: postId ?? "post-\(id)",
            rawText: rawText,
            kind: kind,
            category: category,
            urgency: urgency,
            summary: summary,
            locationHint: locationHint,
            street: street,
            duplicateOf: duplicateOf,
            geo: geo,
            status: status,
            authorUid: "u-\(authorName.lowercased())",
            authorName: authorName,
            clientCreatedAt: clientCreatedAt
        )
    }

    func testPicksDemoDuplicateAndMatchCandidatesWithStreetNormalization() {
        let rayNeed = makeCard(
            id: "c-ray-need",
            rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
            kind: .need,
            category: .medical,
            urgency: .critical,
            locationHint: "Elm Rd",
            authorName: "Ray"
        )
        let anaOffer = makeCard(
            id: "c-ana-offer",
            rawText: "I have a generator and an extension cord, Ana at 14 Elm",
            kind: .offer,
            category: .power,
            urgency: .normal,
            locationHint: "14 Elm",
            authorName: "Ana"
        )
        let rayLine = makeCard(
            id: "c-ray-line",
            rawText: "Elm Rd line down near the church",
            kind: .info,
            category: .power,
            urgency: .high,
            locationHint: "Elm Rd near the church",
            authorName: "Ray"
        )
        let anaLine = makeCard(
            id: "c-ana-line",
            rawText: "Elm Rd line down near the church",
            kind: .info,
            category: .power,
            urgency: .high,
            locationHint: "Elm Rd near the church",
            authorName: "Ana"
        )

        let candidates = MergeAdvisor.pickCandidates(
            newCardIds: Set(["c-ray-need", "c-ray-line"]),
            allCards: [rayNeed, anaOffer, rayLine, anaLine]
        )

        XCTAssertEqual(candidates.count, 2)
        XCTAssertTrue(candidates.contains(where: { $0.candidateKind == .duplicate && Set([$0.a.id, $0.b.id]) == Set(["c-ray-line", "c-ana-line"]) }))
        XCTAssertTrue(candidates.contains(where: { $0.candidateKind == .match && $0.a.id == "c-ray-need" && $0.b.id == "c-ana-offer" }))
    }

    func testCandidatePickingRespectsRadiusCategoryAndMax4Cap() {
        let baseGeo = CardGeoPoint(lat: 35.598, lng: -82.400, accuracyM: 10)
        // ~45m north
        let nearGeo = CardGeoPoint(lat: 35.5984, lng: -82.400, accuracyM: 10)
        // ~500m north
        let farGeo = CardGeoPoint(lat: 35.6025, lng: -82.400, accuracyM: 10)

        let a = makeCard(id: "a", rawText: "Water out", kind: .need, category: .water, geo: baseGeo)
        let bNear = makeCard(id: "b-near", rawText: "No water", kind: .need, category: .water, geo: nearGeo)
        let cFar = makeCard(id: "c-far", rawText: "Water out far", kind: .need, category: .water, geo: farGeo)
        let dResolved = makeCard(id: "d-res", rawText: "No water", kind: .need, category: .water, geo: nearGeo, status: .resolved)
        let eSamePost = makeCard(id: "e-same", postId: "post-a", rawText: "Water out", kind: .need, category: .water, geo: nearGeo)

        let filtered = MergeAdvisor.pickCandidates(
            newCardIds: nil,
            allCards: [a, bNear, cFar, dResolved]
        )
        XCTAssertEqual(filtered.count, 1)
        XCTAssertEqual(Set([filtered[0].a.id, filtered[0].b.id]), Set(["a", "b-near"]))

        // Cards from the same post are never paired against each other.
        XCTAssertTrue(MergeAdvisor.pickCandidates(newCardIds: nil, allCards: [a, eSamePost]).isEmpty)

        // Category compatibility check
        XCTAssertTrue(MergeAdvisor.isCompatibleMatch(need: .medical, offer: .power))
        XCTAssertTrue(MergeAdvisor.isCompatibleMatch(need: .medical, offer: .transport))
        XCTAssertFalse(MergeAdvisor.isCompatibleMatch(need: .water, offer: .power))

        // Max 4 cap across many pairs
        let many = (0..<6).map { idx in
            makeCard(
                id: "m-\(idx)",
                rawText: "Power out \(idx)",
                kind: .need,
                category: .power,
                street: "Oak St",
                clientCreatedAt: Int64(1000 + idx)
            )
        }
        let capped = MergeAdvisor.pickCandidates(newCardIds: nil, allCards: many)
        XCTAssertEqual(capped.count, 4)
    }

    func testValidateSuggestionsDropsBadQuotesAndPreservesTruthfulLabels() {
        let rayNeed = makeCard(
            id: "c1",
            rawText: "Ray on Elm Rd, insulin needs a fridge, power out 3 days",
            kind: .need,
            category: .medical,
            locationHint: "Elm Rd",
            authorName: "Ray"
        )
        let anaOffer = makeCard(
            id: "c2",
            rawText: "I have a generator and an extension cord, Ana at 14 Elm",
            kind: .offer,
            category: .power,
            locationHint: "14 Elm",
            authorName: "Ana"
        )
        let candidate = MergeCandidatePair(a: rayNeed, b: anaOffer, candidateKind: .match)

        // Bad paraphrased quote in quoteA must be dropped
        let badJson = #"""
        {"pairs":[{"a":"c1","b":"c2","verdict":"match","quoteA":"needs refrigeration for medicine","quoteB":"I have a generator","reason":"Ana's generator could help Ray's insulin fridge"}]}
        """#
        XCTAssertTrue(
            MergeAdvisor.validateSuggestions(
                rawJsonText: badJson,
                candidates: [candidate],
                aiSource: .onDevice,
                modelVersion: "apple-foundation-models-system-language-model"
            ).isEmpty
        )

        // Swapped (b, a) with exact quotes succeeds and maps quotes to the right cards
        let goodJson = #"""
        {"pairs":[
          {"a":"c2","b":"c1","verdict":"match","quoteA":"I have a generator","quoteB":"insulin needs a fridge","reason":"Ana's generator could help Ray's insulin fridge"},
          {"a":"c1","b":"c2","verdict":"neither","quoteA":"Elm Rd","quoteB":"14 Elm","reason":"Should be dropped"}
        ]}
        """#
        let valid = MergeAdvisor.validateSuggestions(
            rawJsonText: goodJson,
            candidates: [candidate],
            aiSource: .onDevice,
            modelVersion: "apple-foundation-models-system-language-model"
        )
        XCTAssertEqual(valid.count, 1)
        XCTAssertEqual(valid[0].cardAId, "c1")
        XCTAssertEqual(valid[0].cardBId, "c2")
        XCTAssertEqual(valid[0].quoteA, "insulin needs a fridge")
        XCTAssertEqual(valid[0].quoteB, "I have a generator")
        XCTAssertEqual(valid[0].provenanceLabel, "Checked on this phone")

        let cloudValid = MergeAdvisor.validateSuggestions(
            rawJsonText: goodJson,
            candidates: [candidate],
            aiSource: .cloud,
            modelVersion: "gemini-3.5-flash-lite"
        )
        XCTAssertEqual(cloudValid.first?.provenanceLabel, "Checked in the cloud")
    }
}
