import Foundation

enum ReedSolomonError: Error, Equatable, Sendable {
    case invalidParityLength(Int)
    case invalidBlockLength(Int)
    case truncatedPayload
    case tooManyErrors
    case rootMismatch(found: Int, expected: Int)
    case degenerateErrorEvaluator
    case syndromeCheckFailed
}

enum ReedSolomonDecodeResult: Equatable, Sendable {
    case success(data: Data, errorsCorrected: Int)
    case failure(ReedSolomonError)
}

/// Pure Swift Reed-Solomon FEC over GF(2^8) matching `web/src/lib/reedSolomon.ts` byte-for-byte.
/// Primitive polynomial: x^8 + x^4 + x^3 + x^2 + 1 (0x11D), primitive element alpha = 2, FCR b0 = 0.
enum ReedSolomon {
    static let primitivePoly = 0x11D
    static let defaultParityLen = 32
    static let miniHeaderParityLen = 12
    static let maxBlockLen = 255

    private static let tables: (exp: [UInt8], log: [UInt8]) = {
        var exp = [UInt8](repeating: 0, count: 512)
        var log = [UInt8](repeating: 0, count: 256)
        var x = 1
        for i in 0..<255 {
            let b = UInt8(x & 0xFF)
            exp[i] = b
            exp[i + 255] = b
            log[Int(b)] = UInt8(i)
            x <<= 1
            if (x & 0x100) != 0 {
                x ^= primitivePoly
            }
        }
        exp[510] = exp[0]
        exp[511] = exp[1]
        return (exp, log)
    }()

    static func gfMul(_ a: UInt8, _ b: UInt8) -> UInt8 {
        if a == 0 || b == 0 { return 0 }
        let sum = Int(tables.log[Int(a)]) + Int(tables.log[Int(b)])
        return tables.exp[sum]
    }

    static func gfDiv(_ a: UInt8, _ b: UInt8) throws -> UInt8 {
        if b == 0 { throw ReedSolomonError.degenerateErrorEvaluator }
        if a == 0 { return 0 }
        let idx = (Int(tables.log[Int(a)]) + 255 - Int(tables.log[Int(b)])) % 255
        return tables.exp[idx]
    }

    private static let generatorCacheLock = NSLock()
    private static nonisolated(unsafe) var generatorCache: [Int: [UInt8]] = [:]

    static func generatorPoly(parityLen: Int = defaultParityLen) throws -> [UInt8] {
        guard parityLen >= 1, parityLen <= 254 else {
            throw ReedSolomonError.invalidParityLength(parityLen)
        }
        generatorCacheLock.lock()
        if let cached = generatorCache[parityLen] {
            generatorCacheLock.unlock()
            return cached
        }
        generatorCacheLock.unlock()

        var poly: [UInt8] = [1]
        for i in 0..<parityLen {
            let root = tables.exp[i]
            var next = [UInt8](repeating: 0, count: poly.count + 1)
            for j in 0..<poly.count {
                next[j] ^= poly[j]
                next[j + 1] ^= gfMul(poly[j], root)
            }
            poly = next
        }

        generatorCacheLock.lock()
        generatorCache[parityLen] = poly
        generatorCacheLock.unlock()
        return poly
    }

    static func encodeBlock(_ data: Data, parityLen: Int = defaultParityLen) throws -> Data {
        guard parityLen >= 1, parityLen <= 254 else {
            throw ReedSolomonError.invalidParityLength(parityLen)
        }
        guard !data.isEmpty, data.count + parityLen <= maxBlockLen else {
            throw ReedSolomonError.invalidBlockLength(data.count)
        }

        let gen = try generatorPoly(parityLen: parityLen)
        let dataBytes = [UInt8](data)
        var out = [UInt8](repeating: 0, count: dataBytes.count + parityLen)
        for i in 0..<dataBytes.count {
            out[i] = dataBytes[i]
        }

        for i in 0..<dataBytes.count {
            let coef = out[i]
            if coef == 0 { continue }
            for j in 1..<gen.count {
                out[i + j] ^= gfMul(gen[j], coef)
            }
        }

        for i in 0..<dataBytes.count {
            out[i] = dataBytes[i]
        }
        return Data(out)
    }

    private static func computeSyndromes(_ codeword: [UInt8], parityLen: Int) -> [UInt8] {
        var syndromes = [UInt8](repeating: 0, count: parityLen)
        for j in 0..<parityLen {
            let alphaJ = tables.exp[j]
            var acc: UInt8 = 0
            for byte in codeword {
                acc = gfMul(acc, alphaJ) ^ byte
            }
            syndromes[j] = acc
        }
        return syndromes
    }

    private static func evalLowDegreePoly(_ poly: [UInt8], deg: Int, x: UInt8) -> UInt8 {
        var acc: UInt8 = 0
        for i in stride(from: deg, through: 0, by: -1) {
            acc = gfMul(acc, x) ^ poly[i]
        }
        return acc
    }

    static func decodeBlock(_ received: Data, parityLen: Int = defaultParityLen) -> ReedSolomonDecodeResult {
        guard parityLen >= 2, parityLen <= 254, parityLen % 2 == 0 else {
            return .failure(.invalidParityLength(parityLen))
        }
        let n = received.count
        let k = n - parityLen
        guard k >= 1, n <= maxBlockLen else {
            return .failure(.invalidBlockLength(n))
        }

        let rxBytes = [UInt8](received)
        let syndromes = computeSyndromes(rxBytes, parityLen: parityLen)
        if syndromes.allSatisfy({ $0 == 0 }) {
            return .success(data: Data(rxBytes.prefix(k)), errorsCorrected: 0)
        }

        // Berlekamp-Massey
        var lambda = [UInt8](repeating: 0, count: parityLen + 1)
        var prevB = [UInt8](repeating: 0, count: parityLen + 1)
        lambda[0] = 1
        prevB[0] = 1

        var l = 0
        var m = 1
        var b: UInt8 = 1

        for iter in 0..<parityLen {
            var discrepancy = syndromes[iter]
            if l >= 1 {
                for i in 1...l {
                    discrepancy ^= gfMul(lambda[i], syndromes[iter - i])
                }
            }
            if discrepancy == 0 {
                m += 1
                continue
            }

            let temp = lambda
            guard let scale = try? gfDiv(discrepancy, b) else {
                return .failure(.degenerateErrorEvaluator)
            }
            if prevB.count - m > 0 {
                for i in 0..<(prevB.count - m) where prevB[i] != 0 {
                    lambda[i + m] ^= gfMul(scale, prevB[i])
                }
            }

            if 2 * l <= iter {
                l = iter + 1 - l
                prevB = temp
                b = discrepancy
                m = 1
            } else {
                m += 1
            }
        }

        var deg = 0
        for i in stride(from: parityLen, through: 0, by: -1) where lambda[i] != 0 {
            deg = i
            break
        }

        let maxErrors = parityLen / 2
        guard deg > 0, deg <= maxErrors, deg == l else {
            return .failure(.tooManyErrors)
        }

        // Shortened-code Chien search: index idx has power p = n - 1 - idx
        var errorIndices: [Int] = []
        var errorXInvs: [UInt8] = []
        var errorXLocs: [UInt8] = []

        for idx in 0..<n {
            let p = n - 1 - idx
            let xLoc = tables.exp[p % 255]
            let xInv: UInt8 = (p % 255 == 0) ? 1 : tables.exp[255 - (p % 255)]
            if evalLowDegreePoly(lambda, deg: deg, x: xInv) == 0 {
                errorIndices.append(idx)
                errorXInvs.append(xInv)
                errorXLocs.append(xLoc)
            }
        }

        guard errorIndices.count == deg else {
            return .failure(.rootMismatch(found: errorIndices.count, expected: deg))
        }

        // Error evaluator Omega(x) = S(x) * Lambda(x) mod x^parityLen
        var omega = [UInt8](repeating: 0, count: parityLen)
        for i in 0..<parityLen {
            var acc: UInt8 = 0
            let limit = min(i, deg)
            for j in 0...limit {
                acc ^= gfMul(syndromes[i - j], lambda[j])
            }
            omega[i] = acc
        }

        var lambdaDeriv = [UInt8](repeating: 0, count: deg)
        var oddIdx = 1
        while oddIdx <= deg {
            lambdaDeriv[oddIdx - 1] = lambda[oddIdx]
            oddIdx += 2
        }
        let derivDeg = max(0, deg - 1)

        var corrected = rxBytes
        for e in 0..<errorIndices.count {
            let idx = errorIndices[e]
            let xInv = errorXInvs[e]
            let xLoc = errorXLocs[e]

            let den = evalLowDegreePoly(lambdaDeriv, deg: derivDeg, x: xInv)
            guard den != 0, let ratio = try? gfDiv(gfMul(xLoc, evalLowDegreePoly(omega, deg: parityLen - 1, x: xInv)), den) else {
                return .failure(.degenerateErrorEvaluator)
            }
            guard ratio != 0 else {
                return .failure(.degenerateErrorEvaluator)
            }
            corrected[idx] ^= ratio
        }

        let verify = computeSyndromes(corrected, parityLen: parityLen)
        guard verify.allSatisfy({ $0 == 0 }) else {
            return .failure(.syndromeCheckFailed)
        }

        return .success(data: Data(corrected.prefix(k)), errorsCorrected: errorIndices.count)
    }

    static func encodedLength(dataLen: Int, parityLen: Int = defaultParityLen) -> Int {
        guard dataLen > 0, parityLen >= 1, parityLen <= 254 else { return 0 }
        let maxDataPerBlock = maxBlockLen - parityLen
        let blocks = (dataLen + maxDataPerBlock - 1) / maxDataPerBlock
        return dataLen + blocks * parityLen
    }

    static func encode(_ bytes: Data, parityLen: Int = defaultParityLen) throws -> Data {
        guard parityLen >= 1, parityLen <= 254 else {
            throw ReedSolomonError.invalidParityLength(parityLen)
        }
        if bytes.isEmpty { return Data() }
        let maxDataPerBlock = maxBlockLen - parityLen
        var out = Data()
        out.reserveCapacity(encodedLength(dataLen: bytes.count, parityLen: parityLen))

        var offset = 0
        while offset < bytes.count {
            let chunkLen = min(maxDataPerBlock, bytes.count - offset)
            let chunk = bytes.subdata(in: offset..<(offset + chunkLen))
            out.append(try encodeBlock(chunk, parityLen: parityLen))
            offset += chunkLen
        }
        return out
    }

    static func decode(_ encoded: Data, parityLen: Int = defaultParityLen) -> ReedSolomonDecodeResult {
        guard parityLen >= 2, parityLen <= 254, parityLen % 2 == 0 else {
            return .failure(.invalidParityLength(parityLen))
        }
        guard !encoded.isEmpty else {
            return .failure(.truncatedPayload)
        }

        var out = Data()
        var totalErrors = 0
        var offset = 0

        while offset < encoded.count {
            let remaining = encoded.count - offset
            let blockLen = min(maxBlockLen, remaining)
            guard blockLen > parityLen else {
                return .failure(.truncatedPayload)
            }
            let block = encoded.subdata(in: offset..<(offset + blockLen))
            switch decodeBlock(block, parityLen: parityLen) {
            case let .success(data, errorsCorrected):
                out.append(data)
                totalErrors += errorsCorrected
            case let .failure(err):
                return .failure(err)
            }
            offset += blockLen
        }

        return .success(data: out, errorsCorrected: totalErrors)
    }
}
