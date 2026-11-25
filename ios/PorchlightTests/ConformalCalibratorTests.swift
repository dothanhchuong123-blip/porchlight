import CryptoKit
import XCTest
@testable import Porchlight

final class ConformalCalibratorTests: XCTestCase {
    private func makeDraft(
        kind: CardKind = .need,
        category: CardCategory = .medical,
        urgency: CardUrgency = .normal,
        summary: String = "Needs medical support",
        peopleCount: Int? = 1,
        locationHint: String? = "14 Elm Rd",
        street: String? = "Elm Rd",
        quote: String? = nil
    ) -> StructuredCardDraft {
        StructuredCardDraft(
            kind: kind,
            category: category,
            urgency: urgency,
            summary: summary,
            peopleCount: peopleCount,
            locationHint: locationHint,
            street: street,
            quote: quote
        )
    }

    func testCueDeficitMatchesWebOnInsulinOxygenAndDownedLine() {
        let insulinText = "Mrs. Lopez on Elm Rd needs her insulin kept cold."
        let underTriaged = ConformalCalibrator.computeNonConformityScore(
            rawText: insulinText,
            drafts: [makeDraft(urgency: .normal, quote: "needs her insulin kept cold")]
        )
        XCTAssertEqual(underTriaged.breakdown.cueDeficit, 1.0, accuracy: 1e-6)
        XCTAssertTrue(underTriaged.exceeded)
        XCTAssertTrue(underTriaged.needsSecondCheck)

        let properCritical = ConformalCalibrator.computeNonConformityScore(
            rawText: insulinText,
            drafts: [makeDraft(urgency: .critical, quote: "needs her insulin kept cold")]
        )
        XCTAssertEqual(properCritical.breakdown.cueDeficit, 0.0, accuracy: 1e-6)

        let oxygenText = "Home oxygen concentrator battery blinking at 8 Pine St."
        let oxygenNormal = ConformalCalibrator.computeNonConformityScore(
            rawText: oxygenText,
            drafts: [makeDraft(urgency: .normal, quote: "oxygen concentrator battery blinking")]
        )
        XCTAssertEqual(oxygenNormal.breakdown.cueDeficit, 1.0, accuracy: 1e-6)

        let oxygenCritical = ConformalCalibrator.computeNonConformityScore(
            rawText: oxygenText,
            drafts: [makeDraft(urgency: .critical, quote: "oxygen concentrator battery blinking")]
        )
        XCTAssertEqual(oxygenCritical.breakdown.cueDeficit, 0.0, accuracy: 1e-6)

        let downedWireText = "Downed power line sparking across Bee Tree Rd."
        let wireNormal = ConformalCalibrator.computeNonConformityScore(
            rawText: downedWireText,
            drafts: [makeDraft(kind: .info, category: .power, urgency: .normal, quote: "Downed power line sparking")]
        )
        XCTAssertEqual(wireNormal.breakdown.cueDeficit, 0.65, accuracy: 1e-6)

        let wireHigh = ConformalCalibrator.computeNonConformityScore(
            rawText: downedWireText,
            drafts: [makeDraft(kind: .info, category: .power, urgency: .high, quote: "Downed power line sparking")]
        )
        XCTAssertEqual(wireHigh.breakdown.cueDeficit, 0.0, accuracy: 1e-6)
    }

    func testQuoteDeficitFloorAndOverlappingSpanMerging() {
        let raw = "Need bottled water at 14 Elm Rd for three elders."
        let missingQuote = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: [makeDraft(category: .water, quote: "paraphrased text not in note")]
        )
        XCTAssertGreaterThanOrEqual(missingQuote.breakdown.quoteDeficit, 0.70)

        let halfMissing = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: [
                makeDraft(category: .water, quote: "Need bottled water at 14 Elm Rd for three elders"),
                makeDraft(category: .medical, quote: nil),
            ]
        )
        XCTAssertEqual(halfMissing.breakdown.quoteDeficit, 0.70, accuracy: 1e-6)

        let overlappingQuotes = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: [
                makeDraft(category: .water, quote: "Need bottled water at 14 Elm Rd"),
                makeDraft(category: .medical, quote: "water at 14 Elm Rd for three elders"),
            ]
        )
        XCTAssertEqual(overlappingQuotes.breakdown.quoteDeficit, 1.0 - 48.0 / 49.0, accuracy: 1e-6)
    }

    func testWeightRenormalizationAcross34And5Signals() {
        let raw = "Bridge on Bee Tree Road is washed out; also 14 Elm Rd and 22 Oak St need water."
        let baseDraft = [
            makeDraft(
                kind: .info,
                category: .transport,
                urgency: .normal,
                street: "Bee Tree Road",
                quote: "Bridge on Bee Tree Road is washed out"
            )
        ]
        let probeDraft = [
            makeDraft(
                kind: .info,
                category: .transport,
                urgency: .high,
                street: "Park Street",
                quote: "Bridge on Bee Tree Road is washed out"
            )
        ]
        let quorumDraft = [
            makeDraft(
                kind: .need,
                category: .water,
                urgency: .high,
                street: "Elm Rd",
                quote: "14 Elm Rd and 22 Oak St need water"
            )
        ]

        let res3 = ConformalCalibrator.computeNonConformityScore(rawText: raw, drafts: baseDraft)
        let w3 = ConformalCalibrator.quoteWeight + ConformalCalibrator.cueWeight + ConformalCalibrator.complexityWeight
        let expected3 = (
            ConformalCalibrator.quoteWeight * res3.breakdown.quoteDeficit +
            ConformalCalibrator.cueWeight * res3.breakdown.cueDeficit +
            ConformalCalibrator.complexityWeight * res3.breakdown.complexityRisk
        ) / w3
        XCTAssertNil(res3.breakdown.selfDisagreement)
        XCTAssertNil(res3.breakdown.quorumDisagreement)
        XCTAssertEqual(res3.score, expected3, accuracy: 1e-6)

        let res4Self = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: baseDraft,
            selfProbeDrafts: probeDraft
        )
        let w4Self = w3 + ConformalCalibrator.selfWeight
        let expectedSelf = ConformalCalibrator.computeStructuredDisagreement(baseDraft, probeDraft)
        XCTAssertEqual(res4Self.breakdown.selfDisagreement ?? -1, expectedSelf, accuracy: 1e-6)
        let expectedScore4Self = (
            ConformalCalibrator.quoteWeight * res4Self.breakdown.quoteDeficit +
            ConformalCalibrator.cueWeight * res4Self.breakdown.cueDeficit +
            ConformalCalibrator.complexityWeight * res4Self.breakdown.complexityRisk +
            ConformalCalibrator.selfWeight * expectedSelf
        ) / w4Self
        XCTAssertEqual(res4Self.score, expectedScore4Self, accuracy: 1e-6)

        let res4Quorum = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: baseDraft,
            peerQuorumDrafts: quorumDraft
        )
        let w4Quorum = w3 + ConformalCalibrator.quorumWeight
        let expectedQuorum = ConformalCalibrator.computeStructuredDisagreement(baseDraft, quorumDraft)
        let expectedScore4Quorum = (
            ConformalCalibrator.quoteWeight * res4Quorum.breakdown.quoteDeficit +
            ConformalCalibrator.cueWeight * res4Quorum.breakdown.cueDeficit +
            ConformalCalibrator.complexityWeight * res4Quorum.breakdown.complexityRisk +
            ConformalCalibrator.quorumWeight * expectedQuorum
        ) / w4Quorum
        XCTAssertEqual(res4Quorum.score, expectedScore4Quorum, accuracy: 1e-6)

        let res5 = ConformalCalibrator.computeNonConformityScore(
            rawText: raw,
            drafts: baseDraft,
            selfProbeDrafts: probeDraft,
            peerQuorumDrafts: quorumDraft
        )
        let expectedScore5 =
            ConformalCalibrator.quoteWeight * res5.breakdown.quoteDeficit +
            ConformalCalibrator.cueWeight * res5.breakdown.cueDeficit +
            ConformalCalibrator.complexityWeight * res5.breakdown.complexityRisk +
            ConformalCalibrator.selfWeight * expectedSelf +
            ConformalCalibrator.quorumWeight * expectedQuorum
        XCTAssertEqual(res5.score, expectedScore5, accuracy: 1e-6)

        XCTAssertFalse(ConformalCalibrator.shouldRunSelfProbe(fastScore: 0.24, knownStreetsCount: 5))
        XCTAssertTrue(ConformalCalibrator.shouldRunSelfProbe(fastScore: 0.25, knownStreetsCount: 2))
        XCTAssertTrue(ConformalCalibrator.shouldRunSelfProbe(fastScore: 0.75, knownStreetsCount: 2))
        XCTAssertFalse(ConformalCalibrator.shouldRunSelfProbe(fastScore: 0.50, knownStreetsCount: 1))
        XCTAssertFalse(ConformalCalibrator.shouldRunSelfProbe(fastScore: 0.76, knownStreetsCount: 5))
    }

    func testWarmStartGuardAndAciAdaptation() {
        let safeNine = (0..<9).map { _ in CalibrationPair(score: 0.2, loss: 0.0) }
        let warm0 = ConformalCalibrator.calibrateConformalThreshold(pairs: [], targetAlpha: 0.05)
        XCTAssertTrue(warm0.isWarmStart)
        XCTAssertEqual(warm0.threshold, ConformalCalibrator.defaultPriorThreshold, accuracy: 1e-6)

        let warm9 = ConformalCalibrator.calibrateConformalThreshold(pairs: safeNine, targetAlpha: 0.05)
        XCTAssertTrue(warm9.isWarmStart)
        XCTAssertEqual(warm9.crcThreshold, 0.08, accuracy: 1e-6)
        XCTAssertEqual(
            warm9.threshold,
            0.1 * ConformalCalibrator.defaultPriorThreshold + 0.9 * 0.08,
            accuracy: 1e-6
        )

        let ready10 = ConformalCalibrator.calibrateConformalThreshold(
            pairs: safeNine + [CalibrationPair(score: 0.2, loss: 0.0)],
            targetAlpha: 0.05
        )
        XCTAssertFalse(ready10.isWarmStart)
        XCTAssertEqual(ready10.threshold, 0.08, accuracy: 1e-6)

        let ready20 = ConformalCalibrator.calibrateConformalThreshold(
            pairs: (0..<20).map { idx in CalibrationPair(score: Double(idx + 1) * 0.03, loss: 0.0) },
            targetAlpha: 0.05
        )
        XCTAssertFalse(ready20.isWarmStart)
        XCTAssertEqual(ready20.threshold, 0.92, accuracy: 1e-6)

        var lambda = 0.42
        for _ in 0..<8 {
            lambda = ConformalCalibrator.stepAciThreshold(
                currentThreshold: lambda,
                pair: CalibrationPair(score: 0.2, loss: 1.0),
                targetAlpha: 0.05,
                stepSize: 0.05
            )
        }
        XCTAssertLessThan(lambda, 0.20)
        let postShift = lambda
        for _ in 0..<40 {
            lambda = ConformalCalibrator.stepAciThreshold(
                currentThreshold: lambda,
                pair: CalibrationPair(score: 0.1, loss: 0.0),
                targetAlpha: 0.05,
                stepSize: 0.05
            )
        }
        XCTAssertGreaterThan(lambda, postShift)
    }

    func testCanonicalCalibrationJSONAndCrossPlatformEd25519Vector() throws {
        let seed = Data((0..<32).map { UInt8($0 + 1) })
        let privateKey = try Curve25519.Signing.PrivateKey(rawRepresentation: seed)
        let pubBase64 = privateKey.publicKey.rawRepresentation.base64EncodedString()
        XCTAssertEqual(pubBase64, "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=")

        let goldenSig = "NvN/ll8kxppky9dnYMApWtw4BNKEx3m/gaOqEL2zXkd1byA6c/tUCyfLjTLjU73yTdcJvz9vcyKAR6j8A7GjCA=="
        let profile = CalibrationProfileDoc(
            modelFamily: .appleFoundationModels,
            version: 3,
            targetAlpha: 0.05,
            threshold: 0.3825,
            sampleCount: 42,
            isWarmStart: false,
            empiricalRisk: 0.024,
            onDeviceCoverage: 0.8095238,
            criticalRecall: 0.98,
            patches: [
                DistilledPatch(
                    patternLabel: "Powered medical devices are critical",
                    syntheticExampleInput: "Neighbor on Pine Ln needs CPAP tonight while power is out.",
                    expectedKind: .need,
                    expectedCategory: .medical,
                    expectedUrgency: .critical,
                    rationale: "Breathing support without electricity is life-critical."
                )
            ],
            updatedAtMs: 1_732_440_500_000,
            signerUid: "coord-1",
            signerKey: pubBase64,
            sig: goldenSig
        )

        let canonical = ConformalCalibrator.canonicalCalibrationPayloadJSON(for: profile)
        let expected = #"porchlight:cal:v1:{"criticalRecall":0.980000,"empiricalRisk":0.024000,"isWarmStart":false,"modelFamily":"apple-foundation-models","onDeviceCoverage":0.809524,"patches":[{"expectedCategory":"medical","expectedKind":"need","expectedUrgency":"critical","patternLabel":"Powered medical devices are critical","rationale":"Breathing support without electricity is life-critical.","syntheticExampleInput":"Neighbor on Pine Ln needs CPAP tonight while power is out."}],"sampleCount":42,"signerUid":"coord-1","targetAlpha":0.050000,"threshold":0.382500,"updatedAtMs":1732440500000,"version":3}"#
        XCTAssertEqual(canonical, expected)

        // Verify cross-platform golden signature and fresh CryptoKit signature
        XCTAssertTrue(ConformalCalibrator.verifyCalibrationProfileSignature(profile))
        let freshSig = try privateKey.signature(for: ConformalCalibrator.canonicalCalibrationPayloadData(for: profile))
            .base64EncodedString()
        let freshProfile = CalibrationProfileDoc(
            modelFamily: profile.modelFamily,
            version: profile.version,
            targetAlpha: profile.targetAlpha,
            threshold: profile.threshold,
            sampleCount: profile.sampleCount,
            isWarmStart: profile.isWarmStart,
            empiricalRisk: profile.empiricalRisk,
            onDeviceCoverage: profile.onDeviceCoverage,
            criticalRecall: profile.criticalRecall,
            patches: profile.patches,
            updatedAtMs: profile.updatedAtMs,
            signerUid: profile.signerUid,
            signerKey: pubBase64,
            sig: freshSig
        )
        XCTAssertTrue(ConformalCalibrator.verifyCalibrationProfileSignature(freshProfile))

        let tampered = CalibrationProfileDoc(
            modelFamily: profile.modelFamily,
            version: profile.version,
            targetAlpha: profile.targetAlpha,
            threshold: 0.90,
            sampleCount: profile.sampleCount,
            isWarmStart: profile.isWarmStart,
            empiricalRisk: profile.empiricalRisk,
            onDeviceCoverage: profile.onDeviceCoverage,
            criticalRecall: profile.criticalRecall,
            patches: profile.patches,
            updatedAtMs: profile.updatedAtMs,
            signerUid: profile.signerUid,
            signerKey: profile.signerKey,
            sig: profile.sig
        )
        XCTAssertFalse(ConformalCalibrator.verifyCalibrationProfileSignature(tampered))
    }

    func testDistilledPromptBlockRespects900CharBudget() {
        let maxLenPatches = (0..<3).map { idx in
            DistilledPatch(
                patternLabel: "Long pattern title \(idx) " + String(repeating: "x", count: 25),
                syntheticExampleInput: "Synthetic emergency example \(idx) " + String(repeating: "word ", count: 21) + "end",
                expectedKind: .need,
                expectedCategory: .medical,
                expectedUrgency: .critical,
                rationale: "Clear factual rationale \(idx) " + String(repeating: "y", count: 55)
            )
        }
        let block = ConformalCalibrator.formatDistilledPromptBlock(maxLenPatches)
        XCTAssertFalse(block.isEmpty)
        XCTAssertLessThanOrEqual(block.count, ConformalCalibrator.distilledPromptMaxChars)
    }
}
