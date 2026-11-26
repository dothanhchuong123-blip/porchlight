import XCTest
@testable import Porchlight

final class ValidatorTests: XCTestCase {
    func testParsesMultiCardLopezGeneratorPayloadIntact() throws {
        let payload: [String: Any] = [
            "items": [
                [
                    "kind": "need",
                    "category": "medical",
                    "urgency": "critical",
                    "summary": "Needs insulin kept cold after power outage",
                    "peopleCount": 1,
                    "locationHint": "Elm Rd",
                ],
                [
                    "kind": "offer",
                    "category": "power",
                    "urgency": "normal",
                    "summary": "Generator available to share",
                    "peopleCount": NSNull(),
                    "locationHint": "14 Oak St",
                ],
            ]
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        let json = String(data: data, encoding: .utf8)!

        let result = Validator.validateStructuredOutput(json)
        guard case let .success(items, _) = result else {
            return XCTFail("Expected success, got \(result)")
        }
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].kind, .need)
        XCTAssertEqual(items[0].category, .medical)
        XCTAssertEqual(items[0].urgency, .critical)
        XCTAssertEqual(items[0].summary, "Needs insulin kept cold after power outage")
        XCTAssertEqual(items[0].peopleCount, 1)
        XCTAssertEqual(items[0].locationHint, "Elm Rd")
        XCTAssertNil(items[0].street)
        XCTAssertNil(items[0].quote)

        XCTAssertEqual(items[1].kind, .offer)
        XCTAssertEqual(items[1].category, .power)
        XCTAssertEqual(items[1].urgency, .normal)
        XCTAssertEqual(items[1].summary, "Generator available to share")
        XCTAssertNil(items[1].peopleCount)
        XCTAssertEqual(items[1].locationHint, "14 Oak St")
        XCTAssertNil(items[1].street)
        XCTAssertNil(items[1].quote)
    }

    func testClampsItemsTo4SummariesTo80LocationsTo120AndNormalizesPeopleCount() throws {
        let veryLongSummary = String(repeating: "S", count: 120)
        let veryLongLocation = String(repeating: "L", count: 160)
        let payload: [String: Any] = [
            "items": [
                [
                    "kind": "NEED",
                    "category": "water",
                    "urgency": "high",
                    "summary": veryLongSummary,
                    "peopleCount": 999999,
                    "locationHint": veryLongLocation,
                ],
                ["kind": "offer", "category": "food", "urgency": "normal", "summary": "Hot soup", "peopleCount": 0],
                ["kind": "info", "category": "other", "urgency": "normal", "summary": "Road open", "locationHint": "null"],
                ["kind": "offer", "category": "supplies", "urgency": "normal", "summary": "Blankets", "peopleCount": 3.6],
                ["kind": "need", "category": "rescue", "urgency": "critical", "summary": "Fifth item dropped"],
            ]
        ]
        let data = try JSONSerialization.data(withJSONObject: payload)
        let json = String(data: data, encoding: .utf8)!

        let result = Validator.validateStructuredOutput(json)
        guard case let .success(items, warnings) = result else {
            return XCTFail("Expected success, got \(result)")
        }
        XCTAssertEqual(items.count, Validator.maxCards)
        XCTAssertLessThanOrEqual(items[0].summary.count, Validator.maxSummaryLength)
        XCTAssertEqual(items[0].summary.count, Validator.maxSummaryLength)
        XCTAssertTrue(items[0].summary.hasSuffix("…"))
        XCTAssertLessThanOrEqual(items[0].locationHint?.count ?? 0, Validator.maxLocationLength)
        XCTAssertEqual(items[0].peopleCount, Validator.maxPeopleCount)
        XCTAssertNil(items[1].peopleCount)
        XCTAssertNil(items[2].locationHint)
        XCTAssertEqual(items[3].peopleCount, 4)
        XCTAssertGreaterThan(warnings.count, 0)
    }

    func testRejectsBooleanAsPeopleCount() throws {
        let json = #"{"items":[{"kind":"need","category":"water","urgency":"normal","summary":"Need water","peopleCount":true}]}"#
        let result = Validator.validateStructuredOutput(json)
        guard case let .success(items, _) = result else {
            return XCTFail("Expected success")
        }
        XCTAssertNil(items[0].peopleCount)
    }

    func testDropsUnknownCategoryAndUrgencyToDefaultsAndDropsUnknownKind() throws {
        let json = """
        {
          "items": [
            {
              "kind": "unknown_kind",
              "category": "water",
              "urgency": "high",
              "summary": "Should be dropped"
            },
            {
              "kind": "need",
              "category": "electricity",
              "urgency": "mega_urgent",
              "summary": "Needs flashlight batteries",
              "peopleCount": null,
              "locationHint": "Maple Ave"
            }
          ]
        }
        """

        let result = Validator.validateStructuredOutput(json)
        guard case let .success(items, _) = result else {
            return XCTFail("Expected success, got \(result)")
        }
        XCTAssertEqual(items.count, 1)
        XCTAssertEqual(items[0].kind, .need)
        XCTAssertEqual(items[0].category, .other)
        XCTAssertEqual(items[0].urgency, .normal)
        XCTAssertEqual(items[0].summary, "Needs flashlight batteries")
        XCTAssertEqual(items[0].locationHint, "Maple Ave")
    }

    func testRejectsMalformedJsonMissingItemsOrEmptyValidList() {
        XCTAssertFalse(Validator.validateStructuredOutput("").isOK)
        XCTAssertFalse(Validator.validateStructuredOutput("{not json").isOK)
        XCTAssertFalse(Validator.validateStructuredOutput(#"{"items":[]}"#).isOK)
        XCTAssertFalse(Validator.validateStructuredOutput(#"{"items":[{"kind":"bogus","summary":"Invalid"}]}"#).isOK)
    }

    func testClampsManualEditsInClampCardDraft() {
        let clamped = Validator.clampCardDraft(
            StructuredCardDraft(
                kind: .offer,
                category: .power,
                urgency: .normal,
                summary: "   ",
                peopleCount: -5,
                locationHint: "   "
            )
        )
        XCTAssertEqual(clamped.summary, "Neighborhood update")
        XCTAssertNil(clamped.peopleCount)
        XCTAssertNil(clamped.locationHint)
    }

    func testVerifyQuote() {
        let note = "Mrs. Lopez on Elm Rd needs her insulin kept cold."
        XCTAssertEqual(
            Validator.verifyQuote("needs her insulin kept cold", rawText: note),
            "needs her insulin kept cold"
        )
        XCTAssertNil(Validator.verifyQuote("insulin must be refrigerated", rawText: note))
        XCTAssertEqual(
            Validator.verifyQuote(#""Needs  her insulin""#, rawText: note),
            "Needs her insulin"
        )
        XCTAssertNil(Validator.verifyQuote("needs her insulin", rawText: nil))
        // Length bounds: < 3 and > 120
        XCTAssertNil(Validator.verifyQuote("on", rawText: note))
        let longNote = String(repeating: "word ", count: 40)
        let tooLongQuote = String(longNote.prefix(121))
        XCTAssertNil(Validator.verifyQuote(tooLongQuote, rawText: longNote))
    }

    func testStreetSnapping() throws {
        let known = ["Bee Tree Road", "Whitson Avenue", "Park Street"]

        let matchingJson = #"{"items":[{"kind":"need","category":"medical","urgency":"critical","summary":"Needs insulin kept cold","peopleCount":1,"locationHint":"the road by the creek","street":"bee tree road"}]}"#
        if case let .success(items, _) = Validator.validateStructuredOutput(matchingJson, knownStreets: known) {
            XCTAssertEqual(items[0].street, "Bee Tree Road")
        } else {
            XCTFail("Expected success for matching street")
        }

        let inventedJson = #"{"items":[{"kind":"info","category":"transport","urgency":"normal","summary":"Tree down","locationHint":"Creekside Trail","street":"Imaginary Blvd"}]}"#
        if case let .success(items, _) = Validator.validateStructuredOutput(inventedJson, knownStreets: known) {
            XCTAssertNil(items[0].street)
        } else {
            XCTFail("Expected success for invented street")
        }

        let noKnownJson = #"{"items":[{"kind":"need","category":"water","urgency":"high","summary":"Need water","locationHint":"Bee Tree Road","street":"Bee Tree Road"}]}"#
        if case let .success(items, _) = Validator.validateStructuredOutput(noKnownJson) {
            XCTAssertNil(items[0].street)
        } else {
            XCTFail("Expected success when knownStreets is nil")
        }
    }

    func testStreetAbbreviationsMatchWeb() {
        let streets = ["Whitson Avenue", "Park Street", "Bee Tree Road", "Alexander Place"]
        XCTAssertEqual(Validator.verifyStreet("Whitson Ave", knownStreets: streets), "Whitson Avenue")
        XCTAssertEqual(Validator.verifyStreet("whitson ave.", knownStreets: streets), "Whitson Avenue")
        XCTAssertEqual(Validator.verifyStreet("Park St", knownStreets: streets), "Park Street")
        XCTAssertEqual(Validator.verifyStreet("bee tree rd", knownStreets: streets), "Bee Tree Road")
        XCTAssertEqual(Validator.verifyStreet("Alexander Pl", knownStreets: streets), "Alexander Place")
        XCTAssertNil(Validator.verifyStreet("Whitson Road", knownStreets: streets))
        XCTAssertNil(Validator.verifyStreet("Oak St", knownStreets: streets))
    }

    private struct StreetVectorFile: Decodable {
        struct VerifyCase: Decodable {
            let query: String
            let knownStreets: [String]
            let expected: String?
        }
        let verifyStreetCases: [VerifyCase]
    }

    func testSharedMultilingualStreetVectors() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/street-matching-vectors.json")
        let vectors = try JSONDecoder().decode(StreetVectorFile.self, from: Data(contentsOf: url))
        for item in vectors.verifyStreetCases {
            XCTAssertEqual(
                Validator.verifyStreet(item.query, knownStreets: item.knownStreets),
                item.expected,
                "Failed for query: \(item.query)"
            )
        }
    }

    func testFormatPlaceMatchesWeb() {
        XCTAssertEqual(DisplayHelpers.formatPlace(locationHint: "100 whitson", street: "Whitson Avenue"), "100 Whitson Avenue")
        XCTAssertEqual(DisplayHelpers.formatPlace(locationHint: "the road by the creek", street: "Bee Tree Road"), "Bee Tree Road")
        XCTAssertEqual(DisplayHelpers.formatPlace(locationHint: "near the church", street: nil), "near the church")
        XCTAssertNil(DisplayHelpers.formatPlace(locationHint: nil, street: nil))
    }

    func testExtractsGroundedPhysicsInValidateStructuredOutputAndPreservesInClampCardDraft() throws {
        let rawNote = "Bridge washed out on Bee Tree Road. Oxygen tank has 4 hours left. Generator can power 3 fridges."
        let nowMs: Int64 = 1_732_500_000_000
        let json = """
        {
          "items": [
            {
              "kind": "need",
              "category": "medical",
              "urgency": "critical",
              "summary": "Needs oxygen support",
              "quote": "Oxygen tank has 4 hours left",
              "street": "Bee Tree Road",
              "hazard": {
                "blockage": "impassable_all",
                "quote": "Bridge washed out on Bee Tree Road"
              },
              "deadline": {
                "hoursRemaining": 4.0,
                "resourceLabel": "oxygen tank",
                "quote": "Oxygen tank has 4 hours left"
              }
            },
            {
              "kind": "offer",
              "category": "power",
              "urgency": "normal",
              "summary": "Generator available",
              "quote": "Generator can power 3 fridges",
              "supplyCapability": {
                "item": "generator power",
                "capacityCount": 3,
                "quote": "Generator can power 3 fridges"
              },
              "hazard": {
                "blockage": "impassable_all",
                "quote": "hallucinated hazard quote not in note"
              }
            }
          ]
        }
        """

        let result = Validator.validateStructuredOutput(
            json,
            rawText: rawNote,
            knownStreets: ["Bee Tree Road"],
            cardClientCreatedAtMs: nowMs
        )
        guard case let .success(items, warnings) = result else {
            return XCTFail("Expected success, got \(result)")
        }
        XCTAssertEqual(items.count, 2)
        XCTAssertEqual(items[0].hazard?.blockage, .impassableAll)
        XCTAssertEqual(items[0].deadline?.deadlineAtMs, nowMs + 4 * 3_600_000)
        XCTAssertEqual(items[1].supplyCapability?.capacityCount, 3)
        XCTAssertNil(items[1].hazard)
        XCTAssertFalse(warnings.isEmpty)

        let clamped = Validator.clampCardDraft(
            StructuredCardDraft(
                kind: .need,
                category: .medical,
                urgency: .critical,
                summary: "Needs oxygen support",
                conformalScore: 0.72,
                conformalThreshold: 0.45,
                needsSecondCheck: true,
                deferredFromOnDevice: false,
                calibrationProfileVersion: 4,
                hazard: items[0].hazard,
                deadline: items[0].deadline
            )
        )
        XCTAssertEqual(clamped.conformalScore, 0.72)
        XCTAssertEqual(clamped.conformalThreshold, 0.45)
        XCTAssertTrue(clamped.needsSecondCheck)
        XCTAssertEqual(clamped.calibrationProfileVersion, 4)
        XCTAssertEqual(clamped.hazard?.blockage, .impassableAll)
        XCTAssertEqual(clamped.deadline?.deadlineAtMs, nowMs + 4 * 3_600_000)
    }
}
