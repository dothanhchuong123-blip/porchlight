import Foundation
import XCTest
@testable import Porchlight

final class ReedSolomonTests: XCTestCase {
    private struct VectorFile: Decodable {
        struct RSBlock: Decodable {
            let dataLen: Int
            let parityLen: Int
            let dataHex: String
            let encodedHex: String
            let corruptedHex: String
            let expectedErrorsCorrected: Int
        }
        struct RSContainer: Decodable {
            let primitivePoly: Int
            let blocks: [RSBlock]
        }
        let reedSolomon: RSContainer
    }

    private func loadVectors() throws -> VectorFile {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("shared-vectors/zero-radio-vectors.json")
        let data = try Data(contentsOf: url)
        return try JSONDecoder().decode(VectorFile.self, from: data)
    }

    private func dataFromHex(_ hex: String) throws -> Data {
        var out = Data()
        var idx = hex.startIndex
        while idx < hex.endIndex {
            let next = hex.index(idx, offsetBy: 2)
            let b = try XCTUnwrap(UInt8(hex[idx..<next], radix: 16))
            out.append(b)
            idx = next
        }
        return out
    }

    private func hexString(_ data: Data) -> String {
        data.map { String(format: "%02x", $0) }.joined()
    }

    func testMatchesSharedVectorsByteForByte() throws {
        let vectors = try loadVectors()
        XCTAssertEqual(vectors.reedSolomon.primitivePoly, ReedSolomon.primitivePoly)

        for block in vectors.reedSolomon.blocks {
            let data = try dataFromHex(block.dataHex)
            let corrupted = try dataFromHex(block.corruptedHex)

            let encoded = try ReedSolomon.encodeBlock(data, parityLen: block.parityLen)
            XCTAssertEqual(hexString(encoded), block.encodedHex)

            XCTAssertEqual(
                ReedSolomon.decodeBlock(encoded, parityLen: block.parityLen),
                .success(data: data, errorsCorrected: 0)
            )
            XCTAssertEqual(
                ReedSolomon.decodeBlock(corrupted, parityLen: block.parityLen),
                .success(data: data, errorsCorrected: block.expectedErrorsCorrected)
            )
        }
    }

    func testRecoversAllRandom1To16ByteErrorsAcross200Iterations() throws {
        var rng = Mulberry32(seed: 0xC0DE_F00D)

        for iter in 0..<200 {
            let dataLen = 20 + (iter % 180)
            var bytes = [UInt8](repeating: 0, count: dataLen)
            for i in 0..<dataLen {
                bytes[i] = UInt8(rng.nextUint32() & 0xFF)
            }
            let data = Data(bytes)
            let encoded = try ReedSolomon.encodeBlock(data, parityLen: 32)
            var corrupted = [UInt8](encoded)
            let numErrors = 1 + (iter % 16)

            var chosen = Set<Int>()
            while chosen.count < numErrors {
                chosen.insert(Int(rng.nextUint32()) % encoded.count)
            }
            for pos in chosen {
                let delta = UInt8(1 + (Int(rng.nextUint32()) % 255))
                corrupted[pos] ^= delta
            }

            let res = ReedSolomon.decodeBlock(Data(corrupted), parityLen: 32)
            XCTAssertEqual(res, .success(data: data, errorsCorrected: numErrors))
        }
    }

    func testRejects17PlusByteCorruptionsCleanly() throws {
        let data = Data((0..<120).map { UInt8(($0 * 11 + 3) & 0xFF) })
        let encoded = try ReedSolomon.encodeBlock(data, parityLen: 32)
        var rng = Mulberry32(seed: 0xDEAD_BEEF)
        var rejectedCount = 0

        for iter in 0..<40 {
            var corrupted = [UInt8](encoded)
            var chosen = Set<Int>()
            let numErrors = 17 + (iter % 6)
            while chosen.count < numErrors {
                chosen.insert(Int(rng.nextUint32()) % encoded.count)
            }
            for pos in chosen {
                corrupted[pos] ^= UInt8(1 + (Int(rng.nextUint32()) % 255))
            }
            if case .failure = ReedSolomon.decodeBlock(Data(corrupted), parityLen: 32) {
                rejectedCount += 1
            }
        }
        XCTAssertEqual(rejectedCount, 40)
    }

    func testMultiBlockEncodeDecode() throws {
        let payload = Data((0..<715).map { UInt8(($0 * 29 + 5) & 0xFF) })
        var encoded = [UInt8](try ReedSolomon.encode(payload, parityLen: 32))
        XCTAssertEqual(encoded.count, 715 + 4 * 32)

        for i in 0..<14 { encoded[i * 11] ^= 0x55 }
        let block3Start = 3 * 255
        for i in 0..<15 { encoded[block3Start + i * 5] ^= 0xA3 }

        XCTAssertEqual(
            ReedSolomon.decode(Data(encoded), parityLen: 32),
            .success(data: payload, errorsCorrected: 29)
        )
    }
}
