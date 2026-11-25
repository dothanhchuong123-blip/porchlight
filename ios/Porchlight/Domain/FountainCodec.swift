import Foundation

/// Pure Swift Rateless Luby Transform (LT) Optical Fountain Codec + RFC 9285 Base45
/// matching `web/src/lib/fountain.ts` bit-for-bit.
enum FountainError: Error, Equatable, Sendable {
    case invalidBase45
    case invalidDroplet
    case emptyPayload
}

struct Mulberry32: Sendable {
    private var state: UInt32

    init(seed: UInt32) {
        self.state = seed == 0 ? 1 : seed
    }

    mutating func nextUint32() -> UInt32 {
        state = state &+ 0x6D2B79F5
        var t = state
        t = (t ^ (t >> 15)) &* (t | 1)
        t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
        return t ^ (t >> 14)
    }

    mutating func nextFloat() -> Double {
        Double(nextUint32()) / 4294967296.0
    }
}

enum FountainDecodeStatus: Equatable, Sendable {
    case inProgress(sessionId: UInt16?, k: Int, solvedCount: Int, receivedDroplets: Int)
    case complete(sessionId: UInt16, k: Int, receivedDroplets: Int, data: Data, usedGaussianElimination: Bool)
}

enum FountainCodec {
    static let blockSize = 180
    static let dropletHeaderSize = 14
    static let dropletSize = dropletHeaderSize + blockSize // 194 B
    static let magic: (UInt8, UInt8) = (0x50, 0x46) // "PF"
    static let solitonC = 0.05
    static let solitonDelta = 0.05
    static let maxGaussBlocks = 256

    private static let base45AlphabetBytes = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:".utf8)
    private static let base45Lookup: [Int] = {
        var table = [Int](repeating: -1, count: 128)
        for (idx, byte) in base45AlphabetBytes.enumerated() {
            table[Int(byte)] = idx
        }
        return table
    }()

    static func base45Encode(_ data: Data) -> String {
        let bytes = [UInt8](data)
        var out: [UInt8] = []
        out.reserveCapacity((bytes.count / 2) * 3 + 2)
        var i = 0
        while i + 1 < bytes.count {
            let val = (Int(bytes[i]) << 8) | Int(bytes[i + 1])
            let c0 = val % 45
            let val1 = val / 45
            let c1 = val1 % 45
            let c2 = val1 / 45
            out.append(base45AlphabetBytes[c0])
            out.append(base45AlphabetBytes[c1])
            out.append(base45AlphabetBytes[c2])
            i += 2
        }
        if i < bytes.count {
            let val = Int(bytes[i])
            out.append(base45AlphabetBytes[val % 45])
            out.append(base45AlphabetBytes[val / 45])
        }
        return String(decoding: out, as: UTF8.self)
    }

    static func base45Decode(_ text: String) throws -> Data {
        let utf8 = Array(text.utf8)
        guard utf8.count % 3 != 1 else {
            throw FountainError.invalidBase45
        }
        var vals: [Int] = []
        vals.reserveCapacity(utf8.count)
        for byte in utf8 {
            guard byte < 128 else { throw FountainError.invalidBase45 }
            let v = base45Lookup[Int(byte)]
            guard v >= 0 else { throw FountainError.invalidBase45 }
            vals.append(v)
        }

        let fullTriplets = vals.count / 3
        let hasPair = vals.count % 3 == 2
        var out: [UInt8] = []
        out.reserveCapacity(fullTriplets * 2 + (hasPair ? 1 : 0))

        var i = 0
        while i + 2 < vals.count {
            let n = vals[i] + vals[i + 1] * 45 + vals[i + 2] * 2025
            guard n <= 65535 else { throw FountainError.invalidBase45 }
            out.append(UInt8((n >> 8) & 0xFF))
            out.append(UInt8(n & 0xFF))
            i += 3
        }
        if hasPair {
            let idx = fullTriplets * 3
            let n = vals[idx] + vals[idx + 1] * 45
            guard n <= 255 else { throw FountainError.invalidBase45 }
            out.append(UInt8(n))
        }
        return Data(out)
    }

    private static let cdfLock = NSLock()
    private static nonisolated(unsafe) var cdfCache: [Int: [Double]] = [:]

    static func robustSolitonCDF(k: Int) -> [Double] {
        precondition(k >= 1)
        cdfLock.lock()
        if let cached = cdfCache[k] {
            cdfLock.unlock()
            return cached
        }
        cdfLock.unlock()

        if k == 1 {
            cdfLock.lock()
            cdfCache[1] = [1.0]
            cdfLock.unlock()
            return [1.0]
        }

        let kd = Double(k)
        let r = solitonC * log(kd / solitonDelta) * sqrt(kd)
        let sMax = max(1, min(k, Int(floor(kd / r))))

        var weights = [Double](repeating: 0.0, count: k)
        var sum = 0.0
        for d in 1...k {
            let dd = Double(d)
            let rho = d == 1 ? 1.0 / kd : 1.0 / (dd * Double(d - 1))
            var tau = 0.0
            if d < sMax {
                tau = r / (dd * kd)
            } else if d == sMax {
                tau = (r * max(0.0, log(r / solitonDelta))) / kd
            }
            let w = rho + tau
            weights[d - 1] = w
            sum += w
        }

        var cdf = [Double](repeating: 0.0, count: k)
        var running = 0.0
        for i in 0..<k {
            running += weights[i] / sum
            cdf[i] = running
        }
        cdf[k - 1] = 1.0

        cdfLock.lock()
        cdfCache[k] = cdf
        cdfLock.unlock()
        return cdf
    }

    static func dropletBlockIndices(seed: UInt32, k: Int) -> [Int] {
        precondition(k >= 1)
        if k == 1 { return [0] }

        let safeSeed: UInt32 = seed == 0 ? 1 : seed
        var rng = Mulberry32(seed: safeSeed)
        let u = rng.nextFloat()

        var degree = 1
        if safeSeed % 8 != 1 {
            let cdf = robustSolitonCDF(k: k)
            degree = k
            for i in 0..<k where u <= cdf[i] {
                degree = i + 1
                break
            }
        }

        var pool = Array(0..<k)
        var picked = [Int](repeating: 0, count: degree)
        for i in 0..<degree {
            let span = UInt32(k - i)
            let j = i + Int(rng.nextUint32() % span)
            pool.swapAt(i, j)
            picked[i] = pool[i]
        }
        picked.sort()
        return picked
    }
}

struct ParsedFountainDroplet: Equatable, Sendable {
    let sessionId: UInt16
    let k: Int
    let totalBytes: Int
    let seed: UInt32
    let xorBlock: [UInt8]
}

final class FountainEncoder: @unchecked Sendable {
    let sessionId: UInt16
    let totalBytes: Int
    let k: Int
    private let blocks: [[UInt8]]
    private var seq: UInt32 = 1

    init(data: Data, sessionId: UInt16 = 0x1001) throws {
        guard !data.isEmpty else {
            throw FountainError.emptyPayload
        }
        self.sessionId = sessionId
        self.totalBytes = data.count
        let bs = FountainCodec.blockSize
        self.k = max(1, (data.count + bs - 1) / bs)

        let raw = [UInt8](data)
        var builtBlocks: [[UInt8]] = []
        builtBlocks.reserveCapacity(self.k)
        for i in 0..<self.k {
            var block = [UInt8](repeating: 0, count: bs)
            let start = i * bs
            let end = min(raw.count, start + bs)
            for j in start..<end {
                block[j - start] = raw[j]
            }
            builtBlocks.append(block)
        }
        self.blocks = builtBlocks
    }

    func dropletData(forSeed seed: UInt32) -> Data {
        let safeSeed: UInt32 = seed == 0 ? 1 : seed
        let indices = FountainCodec.dropletBlockIndices(seed: safeSeed, k: k)
        var xorBlock = [UInt8](repeating: 0, count: FountainCodec.blockSize)
        for idx in indices {
            let b = blocks[idx]
            for j in 0..<FountainCodec.blockSize {
                xorBlock[j] ^= b[j]
            }
        }

        var out = [UInt8](repeating: 0, count: FountainCodec.dropletSize)
        out[0] = FountainCodec.magic.0
        out[1] = FountainCodec.magic.1
        out[2] = UInt8((sessionId >> 8) & 0xFF)
        out[3] = UInt8(sessionId & 0xFF)
        out[4] = UInt8((k >> 8) & 0xFF)
        out[5] = UInt8(k & 0xFF)
        let tb = UInt32(totalBytes)
        out[6] = UInt8((tb >> 24) & 0xFF)
        out[7] = UInt8((tb >> 16) & 0xFF)
        out[8] = UInt8((tb >> 8) & 0xFF)
        out[9] = UInt8(tb & 0xFF)
        out[10] = UInt8((safeSeed >> 24) & 0xFF)
        out[11] = UInt8((safeSeed >> 16) & 0xFF)
        out[12] = UInt8((safeSeed >> 8) & 0xFF)
        out[13] = UInt8(safeSeed & 0xFF)
        for j in 0..<FountainCodec.blockSize {
            out[FountainCodec.dropletHeaderSize + j] = xorBlock[j]
        }
        return Data(out)
    }

    func nextDroplet() -> (seed: UInt32, data: Data, base45: String) {
        let seed = seq
        seq = (seq == UInt32.max) ? 1 : (seq + 1)
        let data = dropletData(forSeed: seed)
        return (seed, data, FountainCodec.base45Encode(data))
    }
}

final class FountainDecoder: @unchecked Sendable {
    private struct ActiveEquation {
        var indices: Set<Int>
        var data: [UInt8]
    }

    private var sessionId: UInt16?
    private var k = 0
    private var totalBytes = 0
    private var seenSeeds = Set<UInt32>()
    private var solvedBlocks: [Int: [UInt8]] = [:]
    private var activeEquations: [ActiveEquation] = []
    private var assembledData: Data?
    private var usedGaussian = false

    var isComplete: Bool { assembledData != nil }

    func addBase45Droplet(_ encoded: String) throws -> FountainDecodeStatus {
        let trimmed = encoded.trimmingCharacters(in: .whitespacesAndNewlines)
        let raw = try FountainCodec.base45Decode(trimmed)
        return try addDroplet(raw)
    }

    func addDroplet(_ rawData: Data) throws -> FountainDecodeStatus {
        let droplet = try parseDroplet(rawData)

        if let expectedSession = sessionId {
            if droplet.sessionId != expectedSession || droplet.k != k || droplet.totalBytes != totalBytes {
                return currentStatus()
            }
        } else {
            sessionId = droplet.sessionId
            k = droplet.k
            totalBytes = droplet.totalBytes
        }

        if assembledData != nil || seenSeeds.contains(droplet.seed) {
            return currentStatus()
        }
        seenSeeds.insert(droplet.seed)

        let indices = FountainCodec.dropletBlockIndices(seed: droplet.seed, k: k)
        var remaining = Set<Int>()
        var buf = droplet.xorBlock

        for idx in indices {
            if let solved = solvedBlocks[idx] {
                for j in 0..<FountainCodec.blockSize {
                    buf[j] ^= solved[j]
                }
            } else {
                remaining.insert(idx)
            }
        }

        if remaining.count == 1, let onlyIdx = remaining.first {
            propagateSolved(initialIdx: onlyIdx, initialData: buf)
        } else if remaining.count > 1 {
            activeEquations.append(ActiveEquation(indices: remaining, data: buf))
        }

        if solvedBlocks.count < k && seenSeeds.count >= k && k <= FountainCodec.maxGaussBlocks {
            tryGaussianElimination()
        }

        if solvedBlocks.count == k && assembledData == nil {
            assembleOutput()
        }

        return currentStatus()
    }

    private func parseDroplet(_ rawData: Data) throws -> ParsedFountainDroplet {
        guard rawData.count == FountainCodec.dropletSize else {
            throw FountainError.invalidDroplet
        }
        let bytes = [UInt8](rawData)
        guard bytes[0] == FountainCodec.magic.0, bytes[1] == FountainCodec.magic.1 else {
            throw FountainError.invalidDroplet
        }
        let session = (UInt16(bytes[2]) << 8) | UInt16(bytes[3])
        let kVal = (Int(bytes[4]) << 8) | Int(bytes[5])
        let total =
            (Int(bytes[6]) << 24) |
            (Int(bytes[7]) << 16) |
            (Int(bytes[8]) << 8) |
            Int(bytes[9])
        let seed =
            (UInt32(bytes[10]) << 24) |
            (UInt32(bytes[11]) << 16) |
            (UInt32(bytes[12]) << 8) |
            UInt32(bytes[13])

        let bs = FountainCodec.blockSize
        guard kVal >= 1, seed != 0, total >= (kVal - 1) * bs + 1, total <= kVal * bs else {
            throw FountainError.invalidDroplet
        }
        return ParsedFountainDroplet(
            sessionId: session,
            k: kVal,
            totalBytes: total,
            seed: seed,
            xorBlock: Array(bytes[FountainCodec.dropletHeaderSize..<bytes.count])
        )
    }

    private func propagateSolved(initialIdx: Int, initialData: [UInt8]) {
        var queue: [(idx: Int, data: [UInt8])] = [(initialIdx, initialData)]
        var head = 0

        while head < queue.count {
            let next = queue[head]
            head += 1
            if solvedBlocks[next.idx] != nil { continue }
            solvedBlocks[next.idx] = next.data

            var retained: [ActiveEquation] = []
            retained.reserveCapacity(activeEquations.count)
            for var eq in activeEquations {
                if eq.indices.remove(next.idx) != nil {
                    for j in 0..<FountainCodec.blockSize {
                        eq.data[j] ^= next.data[j]
                    }
                }
                if eq.indices.count == 1, let onlyIdx = eq.indices.first, solvedBlocks[onlyIdx] == nil {
                    queue.append((onlyIdx, eq.data))
                } else if eq.indices.count > 1 {
                    retained.append(eq)
                }
            }
            activeEquations = retained
        }
    }

    private func tryGaussianElimination() {
        var unknownCols: [Int] = []
        var colOfBlock = [Int](repeating: -1, count: k)
        for idx in 0..<k where solvedBlocks[idx] == nil {
            colOfBlock[idx] = unknownCols.count
            unknownCols.append(idx)
        }

        let m = unknownCols.count
        guard m > 0, activeEquations.count >= m else { return }

        let numMaskWords = (m + 63) / 64
        let payloadWords = FountainCodec.blockSize / 4 // 45 UInt32 words

        struct PivotRow {
            var mask: [UInt64]
            var payload: [UInt32]
        }

        var pivots = [PivotRow?](repeating: nil, count: m)
        var rank = 0

        for eq in activeEquations {
            var mask = [UInt64](repeating: 0, count: numMaskWords)
            for idx in eq.indices {
                let col = colOfBlock[idx]
                if col >= 0 {
                    mask[col >> 6] |= (1 as UInt64) << (col & 63)
                }
            }
            var payload = [UInt32](repeating: 0, count: payloadWords)
            for w in 0..<payloadWords {
                let base = w * 4
                payload[w] =
                    (UInt32(eq.data[base]) << 24) |
                    (UInt32(eq.data[base + 1]) << 16) |
                    (UInt32(eq.data[base + 2]) << 8) |
                    UInt32(eq.data[base + 3])
            }

            var pivotCol = -1
            for w in 0..<numMaskWords {
                while mask[w] != 0 {
                    let bit = mask[w].trailingZeroBitCount
                    let col = (w << 6) + bit
                    if let existing = pivots[col] {
                        for pw in w..<numMaskWords {
                            mask[pw] ^= existing.mask[pw]
                        }
                        for j in 0..<payloadWords {
                            payload[j] ^= existing.payload[j]
                        }
                    } else {
                        pivotCol = col
                        break
                    }
                }
                if pivotCol >= 0 { break }
            }

            if pivotCol >= 0 {
                pivots[pivotCol] = PivotRow(mask: mask, payload: payload)
                rank += 1
                if rank == m { break }
            }
        }

        guard rank == m else { return }

        for c in stride(from: m - 1, through: 0, by: -1) {
            guard let pivotC = pivots[c] else { return }
            let wordIdx = c >> 6
            let bitMask = (1 as UInt64) << (c & 63)
            for upper in 0..<c {
                if var rowUpper = pivots[upper], (rowUpper.mask[wordIdx] & bitMask) != 0 {
                    for pw in 0..<numMaskWords {
                        rowUpper.mask[pw] ^= pivotC.mask[pw]
                    }
                    for j in 0..<payloadWords {
                        rowUpper.payload[j] ^= pivotC.payload[j]
                    }
                    pivots[upper] = rowUpper
                }
            }
        }

        for c in 0..<m {
            guard let pivotC = pivots[c] else { continue }
            var block = [UInt8](repeating: 0, count: FountainCodec.blockSize)
            for w in 0..<payloadWords {
                let word = pivotC.payload[w]
                let base = w * 4
                block[base] = UInt8((word >> 24) & 0xFF)
                block[base + 1] = UInt8((word >> 16) & 0xFF)
                block[base + 2] = UInt8((word >> 8) & 0xFF)
                block[base + 3] = UInt8(word & 0xFF)
            }
            solvedBlocks[unknownCols[c]] = block
        }
        activeEquations.removeAll()
        usedGaussian = true
    }

    private func assembleOutput() {
        var out = Data()
        out.reserveCapacity(totalBytes)
        for i in 0..<k {
            guard let block = solvedBlocks[i] else { return }
            let start = i * FountainCodec.blockSize
            let len = min(FountainCodec.blockSize, totalBytes - start)
            out.append(contentsOf: block.prefix(len))
        }
        assembledData = out
    }

    func currentStatus() -> FountainDecodeStatus {
        if let data = assembledData, let sid = sessionId {
            return .complete(
                sessionId: sid,
                k: k,
                receivedDroplets: seenSeeds.count,
                data: data,
                usedGaussianElimination: usedGaussian
            )
        }
        return .inProgress(
            sessionId: sessionId,
            k: k,
            solvedCount: solvedBlocks.count,
            receivedDroplets: seenSeeds.count
        )
    }
}
