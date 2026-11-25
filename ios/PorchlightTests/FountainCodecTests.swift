import Foundation
import XCTest
@testable import Porchlight

final class FountainCodecTests: XCTestCase {
    private struct VectorFile: Decodable {
        struct Base45Case: Decodable {
            let text: String
            let base45: String
        }
        struct DropletVector: Decodable {
            let seed: UInt32
            let indices: [Int]
            let dropletHex: String
            let base45: String
        }
        struct FountainContainer: Decodable {
            let blockSize: Int
            let mulberry32Seed: UInt32
            let mulberry32Outputs: [UInt32]
            let base45Cases: [Base45Case]
            let sessionId: UInt16
            let k: Int
            let totalBytes: Int
            let payloadHex: String
            let droplets: [DropletVector]
        }
        let fountain: FountainContainer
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

    func testMatchesSharedVectorsMulberry32Base45AndDroplets() throws {
        let v = try loadVectors()
        var rng = Mulberry32(seed: v.fountain.mulberry32Seed)
        let seq = (0..<v.fountain.mulberry32Outputs.count).map { _ in rng.nextUint32() }
        XCTAssertEqual(seq, v.fountain.mulberry32Outputs)

        for c in v.fountain.base45Cases {
            let enc = FountainCodec.base45Encode(Data(c.text.utf8))
            XCTAssertEqual(enc, c.base45)
            let dec = try FountainCodec.base45Decode(enc)
            XCTAssertEqual(String(data: dec, encoding: .utf8), c.text)
        }

        let payload = try dataFromHex(v.fountain.payloadHex)
        let encoder = try FountainEncoder(data: payload, sessionId: v.fountain.sessionId)
        XCTAssertEqual(encoder.k, v.fountain.k)
        XCTAssertEqual(encoder.totalBytes, v.fountain.totalBytes)

        for d in v.fountain.droplets {
            XCTAssertEqual(FountainCodec.dropletBlockIndices(seed: d.seed, k: encoder.k), d.indices)
            let data = encoder.dropletData(forSeed: d.seed)
            XCTAssertEqual(hexString(data), d.dropletHex)
            XCTAssertEqual(FountainCodec.base45Encode(data), d.base45)
        }
    }

    func testRecovers45PercentRandomDropsAndReorderingAcrossBlockCounts() throws {
        var rng = Mulberry32(seed: 0xF001_BA11)
        for k in [1, 5, 18, 60] {
            let totalBytes = max(42, k * FountainCodec.blockSize - 37)
            let payload = Data((0..<totalBytes).map { _ in UInt8(rng.nextUint32() & 0xFF) })
            let encoder = try FountainEncoder(data: payload, sessionId: UInt16(0x3000 + k))
            XCTAssertEqual(encoder.k, k)

            let keptTarget = max(k + 4, Int(ceil(Double(k) * 1.35)) + 4)
            let totalGen = Int(ceil(Double(keptTarget) / 0.55)) + 12
            var surviving: [String] = []
            for _ in 0..<totalGen {
                let d = encoder.nextDroplet()
                if rng.nextFloat() >= 0.45 {
                    surviving.append(d.base45)
                }
            }

            // Shuffle surviving frames
            if surviving.count > 1 {
                for i in stride(from: surviving.count - 1, through: 1, by: -1) {
                    let j = Int(rng.nextUint32() % UInt32(i + 1))
                    surviving.swapAt(i, j)
                }
            }

            let decoder = FountainDecoder()
            var finalStatus = decoder.currentStatus()
            for frame in surviving {
                finalStatus = try decoder.addBase45Droplet(frame)
                if case .complete = finalStatus { break }
            }

            guard case let .complete(_, _, _, decodedData, _) = finalStatus else {
                return XCTFail("Fountain decode failed for K=\(k)")
            }
            XCTAssertEqual(decodedData, payload)
        }
    }
}
