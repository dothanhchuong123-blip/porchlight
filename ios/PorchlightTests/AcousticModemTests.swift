import Foundation
import XCTest
@testable import Porchlight

final class AcousticModemTests: XCTestCase {
    private struct VectorFile: Decodable {
        struct AcousticContainer: Decodable {
            let whitenInputHex: String
            let whitenOutputHex: String
            let miniHeaderSafeHex: String
            let miniHeaderSafeLen: Int
            let miniHeaderFastHex: String
            let miniHeaderFastLen: Int
        }
        struct WirePacketsContainer: Decodable {
            struct PacketHexHolder: Decodable { let packetHex: String }
            let boardId: String
            let knownStreets: [String]
            let compactCardsPacket: PacketHexHolder
            let calibrationProfilePacket: PacketHexHolder
        }
        let acoustic: AcousticContainer
        let wirePackets: WirePacketsContainer
    }

    private func loadVectors() throws -> VectorFile {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/zero-radio-vectors.json")
        return try JSONDecoder().decode(VectorFile.self, from: Data(contentsOf: url))
    }

    private func dataFromHex(_ hex: String) throws -> Data {
        var out = Data()
        var idx = hex.startIndex
        while idx < hex.endIndex {
            let next = hex.index(idx, offsetBy: 2)
            out.append(try XCTUnwrap(UInt8(hex[idx..<next], radix: 16)))
            idx = next
        }
        return out
    }

    private func hexString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    func testMatchesSharedVectorsWhitenerAndMiniHeaders() throws {
        let v = try loadVectors()
        let whitened = AcousticModemDSP.whitenBytes(try dataFromHex(v.acoustic.whitenInputHex))
        XCTAssertEqual(hexString(whitened), v.acoustic.whitenOutputHex)
        XCTAssertEqual(hexString(AcousticModemDSP.whitenBytes(whitened)), v.acoustic.whitenInputHex)

        let hdrSafe = try AcousticModemDSP.encodeMiniHeaderBytes(packetLen: v.acoustic.miniHeaderSafeLen, profile: .radioSafe)
        XCTAssertEqual(hexString(hdrSafe), v.acoustic.miniHeaderSafeHex)

        let hdrFast = try AcousticModemDSP.encodeMiniHeaderBytes(packetLen: v.acoustic.miniHeaderFastLen, profile: .roomFast)
        XCTAssertEqual(hexString(hdrFast), v.acoustic.miniHeaderFastHex)
    }

    func testRecoversSigned3CardPacketOver8dBWalkieTalkieChannelWithMultipathAndDrift() throws {
        let v = try loadVectors()
        let packetData = try dataFromHex(v.wirePackets.compactCardsPacket.packetHex)
        let streetDict = PorchCodec.buildStreetDictionary(v.wirePackets.knownStreets)

        let cleanAudio = try AcousticModemDSP.encodePacketToAudio(packetData, profile: .radioSafe)
        let degraded = AcousticChannelSim.simulate(
            cleanAudio,
            snrDb: 8.0,
            bandpass: true,
            multipath: true,
            clockDriftFraction: 0.005,
            leadingSilenceMs: 180.0,
            trailingSilenceMs: 120.0,
            seed: 101
        )

        var phases: [AcousticRxPhase] = []
        let res = AcousticModemDSP.decodeAudioToPacket(degraded) { progress in
            phases.append(progress.phase)
        }
        guard case let .success(decoded) = res else {
            return XCTFail("Expected acoustic decode success, got \(res)")
        }

        XCTAssertEqual(decoded.profile, .radioSafe)
        XCTAssertEqual(decoded.packetData, packetData)
        XCTAssertTrue(phases.contains(.chirpLocked))
        XCTAssertTrue(phases.contains(.verified))

        // Verify Reed-Solomon actively fixes a 60 ms payload dropout burst under -0.5% drift
        var burst = AcousticChannelSim.simulate(
            cleanAudio,
            snrDb: 10.0,
            bandpass: true,
            multipath: true,
            clockDriftFraction: -0.005,
            leadingSilenceMs: 120.0,
            trailingSilenceMs: 80.0,
            seed: 404
        )
        let burstStart = burst.count / 2
        for i in 0..<2880 where (burstStart + i) < burst.count {
            burst[burstStart + i] = 0
        }
        guard case let .success(burstDecoded) = AcousticModemDSP.decodeAudioToPacket(burst) else {
            return XCTFail("Expected RS burst recovery success")
        }
        XCTAssertEqual(burstDecoded.packetData, packetData)
        XCTAssertGreaterThan(burstDecoded.payloadErrorsFixed, 0)

        let wire = try PorchCodec.decodeWirePacket(
            decoded.packetData,
            expectedBoardId: v.wirePackets.boardId,
            streetDict: streetDict
        )
        guard case let .compactCards(cards) = wire.body else {
            return XCTFail("Expected compact cards")
        }
        XCTAssertEqual(cards.count, 3)
    }

    func testRecoversSignedCalibrationPacketOverRoomFastStreamingChannel() throws {
        let v = try loadVectors()
        let calData = try dataFromHex(v.wirePackets.calibrationProfilePacket.packetHex)
        let streetDict = PorchCodec.buildStreetDictionary(v.wirePackets.knownStreets)

        let cleanAudio = try AcousticModemDSP.encodePacketToAudio(calData, profile: .roomFast)
        let degraded = AcousticChannelSim.simulate(
            cleanAudio,
            snrDb: 12.0,
            bandpass: true,
            multipath: true,
            clockDriftFraction: -0.003,
            leadingSilenceMs: 150.0,
            trailingSilenceMs: 100.0,
            seed: 202
        )

        let streamDecoder = AcousticStreamDecoder()
        var finalResult: AcousticDecodeResult?
        var offset = 0
        while offset < degraded.count {
            let end = min(degraded.count, offset + 2048)
            let chunk = Array(degraded[offset..<end])
            if let res = streamDecoder.pushSamples(chunk) {
                finalResult = res
                break
            }
            offset = end
        }

        guard case let .success(decoded) = finalResult else {
            return XCTFail("Expected roomFast streaming decode success, got \(String(describing: finalResult))")
        }
        XCTAssertEqual(decoded.profile, .roomFast)
        XCTAssertEqual(decoded.packetData, calData)

        let wire = try PorchCodec.decodeWirePacket(
            decoded.packetData,
            expectedBoardId: v.wirePackets.boardId,
            streetDict: streetDict
        )
        guard case .calibrationProfile = wire.body else {
            return XCTFail("Expected calibrationProfile")
        }
    }
}
