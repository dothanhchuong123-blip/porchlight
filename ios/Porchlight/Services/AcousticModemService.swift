import AVFoundation
import Foundation

enum AcousticProfile: String, CaseIterable, Sendable {
    case radioSafe = "radio_safe"
    case roomFast = "room_fast"

    var idByte: UInt8 {
        switch self {
        case .radioSafe: return 0x00
        case .roomFast: return 0x01
        }
    }

    init?(idByte: UInt8) {
        switch idByte {
        case 0x00: self = .radioSafe
        case 0x01: self = .roomFast
        default: return nil
        }
    }

    var displayLabel: String {
        switch self {
        case .radioSafe: return "Walkie-talkie safe"
        case .roomFast: return "Across a table"
        }
    }
}

enum AcousticRxPhase: Equatable, Sendable {
    case listening
    case chirpLocked
    case receiving
    case verified
    case error
}

struct AcousticRxProgress: Equatable, Sendable {
    let phase: AcousticRxPhase
    let message: String
    let bytesReceived: Int
    let bytesExpected: Int
    let errorsCorrected: Int
}

struct AcousticDecodeSuccess: Equatable, Sendable {
    let packetData: Data
    let profile: AcousticProfile
    let headerErrorsFixed: Int
    let payloadErrorsFixed: Int
    let chirpStartSample: Int
    let barkerStartSample: Int
}

enum AcousticDecodeResult: Equatable, Sendable {
    case success(AcousticDecodeSuccess)
    case failure(String)
}

enum AcousticModemDSP {
    static let sampleRate = 48_000
    static let coreSamples = 768
    static let guardSamples = 192
    static let cpSamples = 96
    static let edgeTaperSamples = 64
    static let symbolSamples = 960

    static let chirpSamples = 7680
    static let chirpF0Hz = 900.0
    static let chirpF1Hz = 2400.0
    static let chirpAmplitude: Float = 0.45
    static let chirpTukeySamples = 480

    static let barker13: [Double] = [1, 1, 1, 1, 1, -1, -1, 1, 1, -1, 1, -1, 1]
    static let barkerChipSamples = 240
    static let barkerTotalSamples = barker13.count * barkerChipSamples
    static let barkerFreqPosHz = 1375.0
    static let barkerFreqNegHz = 1875.0

    static let miniHeaderMagic: UInt8 = 0x5A
    static let miniHeaderDataLen = 4
    static let miniHeaderTotalLen = 16
    static let miniHeaderSymbols = 32
    static let postambleSilenceSamples = 1920

    static let radioSafeBaseBin = 19
    static let roomFastBankABin = 19
    static let roomFastBankBBin = 29

    static let lfsrSeed: UInt16 = 0xA55A
    static let lfsrPoly: UInt16 = 0xB400

    private static let chirpDecim = 4
    private static let chirpSegments = 8
    private static let chirpSegLen12k = chirpSamples / chirpDecim / chirpSegments // 240

    private static let chirpRef12k: (segCos: [[Float]], segSin: [[Float]], refEnergy: Double) = {
        let duration = Double(chirpSamples) / Double(sampleRate)
        let sweepRate = (chirpF1Hz - chirpF0Hz) / duration
        let fs12k = Double(sampleRate / chirpDecim)
        var segCos: [[Float]] = []
        var segSin: [[Float]] = []
        var refEnergy = 0.0

        for s in 0..<chirpSegments {
            var cArr = [Float](repeating: 0, count: chirpSegLen12k)
            var sArr = [Float](repeating: 0, count: chirpSegLen12k)
            for m in 0..<chirpSegLen12k {
                let idx = s * chirpSegLen12k + m
                let t = (Double(idx) + 0.375) / fs12k
                let phase = 2.0 * Double.pi * (chirpF0Hz * t + 0.5 * sweepRate * t * t)
                cArr[m] = Float(cos(phase))
                sArr[m] = Float(-sin(phase))
                refEnergy += 1.0
            }
            segCos.append(cArr)
            segSin.append(sArr)
        }
        return (segCos, segSin, refEnergy)
    }()

    static func whitenBytes(_ data: Data) -> Data {
        let bytes = [UInt8](data)
        var out = [UInt8](repeating: 0, count: bytes.count)
        var lfsr = lfsrSeed
        for i in 0..<bytes.count {
            var maskByte: UInt8 = 0
            for _ in 0..<8 {
                let lsb = lfsr & 1
                lfsr >>= 1
                if lsb != 0 {
                    lfsr ^= lfsrPoly
                }
                maskByte = (maskByte << 1) | UInt8(lfsr & 1)
            }
            out[i] = bytes[i] ^ maskByte
        }
        return Data(out)
    }

    static func encodeMiniHeaderBytes(packetLen: Int, profile: AcousticProfile) throws -> Data {
        guard packetLen >= 1, packetLen <= 65535 else {
            throw PorchCodecError.payloadTooLarge
        }
        let payload = Data([
            miniHeaderMagic,
            profile.idByte,
            UInt8((packetLen >> 8) & 0xFF),
            UInt8(packetLen & 0xFF),
        ])
        let rsHeader = try ReedSolomon.encodeBlock(payload, parityLen: ReedSolomon.miniHeaderParityLen)
        return whitenBytes(rsHeader)
    }

    static func estimateDurationSec(packetLen: Int, profile: AcousticProfile = .radioSafe) -> Double {
        let rsLen = ReedSolomon.encodedLength(dataLen: packetLen, parityLen: ReedSolomon.defaultParityLen)
        let payloadSyms = profile == .roomFast ? (rsLen * 8 + 5) / 6 : rsLen * 2
        let totalSamples =
            chirpSamples +
            barkerTotalSamples +
            (miniHeaderSymbols + payloadSyms) * symbolSamples +
            postambleSilenceSamples
        return Double(totalSamples) / Double(sampleRate)
    }

    private static func bytesToNibbles(_ data: Data) -> [Int] {
        var out = [Int](repeating: 0, count: data.count * 2)
        for (i, b) in data.enumerated() {
            out[i * 2] = Int((b >> 4) & 0x0F)
            out[i * 2 + 1] = Int(b & 0x0F)
        }
        return out
    }

    static func nibblesToData(_ nibbles: [Int]) -> Data {
        let len = nibbles.count / 2
        var out = [UInt8](repeating: 0, count: len)
        for i in 0..<len {
            out[i] = UInt8(((nibbles[i * 2] & 0x0F) << 4) | (nibbles[i * 2 + 1] & 0x0F))
        }
        return Data(out)
    }

    private static func bytesToSixBitSymbols(_ data: Data) -> [Int] {
        let bytes = [UInt8](data)
        let totalBits = bytes.count * 8
        let numSyms = (totalBits + 5) / 6
        var syms = [Int](repeating: 0, count: numSyms)
        for bit in 0..<totalBits {
            let bitVal = Int((bytes[bit >> 3] >> (7 - (bit & 7))) & 1)
            let symIdx = bit / 6
            let symBit = 5 - (bit % 6)
            syms[symIdx] |= bitVal << symBit
        }
        return syms
    }

    private static func sixBitSymbolsToData(_ syms: [Int], byteCount: Int) -> Data {
        var out = [UInt8](repeating: 0, count: byteCount)
        let totalBits = byteCount * 8
        for bit in 0..<totalBits {
            let symIdx = bit / 6
            let symBit = 5 - (bit % 6)
            let symVal = symIdx < syms.count ? syms[symIdx] : 0
            let bitVal = (symVal >> symBit) & 1
            if bitVal != 0 {
                out[bit >> 3] |= UInt8(1 << (7 - (bit & 7)))
            }
        }
        return Data(out)
    }

    private static func symbolEnvelope(_ n: Int) -> Float {
        if n < edgeTaperSamples {
            return Float(0.5 * (1.0 - cos(Double.pi * (Double(n) + 0.5) / Double(edgeTaperSamples))))
        }
        if n >= symbolSamples - edgeTaperSamples {
            let dist = symbolSamples - 1 - n
            return Float(0.5 * (1.0 - cos(Double.pi * (Double(dist) + 0.5) / Double(edgeTaperSamples))))
        }
        return 1.0
    }

    static func encodePacketToAudio(_ packetData: Data, profile: AcousticProfile = .radioSafe) throws -> [Float] {
        guard !packetData.isEmpty, packetData.count <= 65535 else {
            throw PorchCodecError.payloadTooLarge
        }

        let miniHeader = try encodeMiniHeaderBytes(packetLen: packetData.count, profile: profile)
        let headerSyms = bytesToNibbles(miniHeader)

        let rsPayload = try ReedSolomon.encode(packetData, parityLen: ReedSolomon.defaultParityLen)
        let whitenedPayload = whitenBytes(rsPayload)
        let payloadSyms = profile == .roomFast
            ? bytesToSixBitSymbols(whitenedPayload)
            : bytesToNibbles(whitenedPayload)

        let totalSamples =
            chirpSamples +
            barkerTotalSamples +
            (headerSyms.count + payloadSyms.count) * symbolSamples +
            postambleSilenceSamples
        var pcm = [Float](repeating: 0, count: totalSamples)

        // 1. Chirp preamble
        let duration = Double(chirpSamples) / Double(sampleRate)
        let sweepRate = (chirpF1Hz - chirpF0Hz) / duration
        for n in 0..<chirpSamples {
            let t = Double(n) / Double(sampleRate)
            let phase = 2.0 * Double.pi * (chirpF0Hz * t + 0.5 * sweepRate * t * t)
            var env = 1.0
            if n < chirpTukeySamples {
                env = 0.5 * (1.0 - cos(Double.pi * (Double(n) + 0.5) / Double(chirpTukeySamples)))
            } else if n >= chirpSamples - chirpTukeySamples {
                let dist = chirpSamples - 1 - n
                env = 0.5 * (1.0 - cos(Double.pi * (Double(dist) + 0.5) / Double(chirpTukeySamples)))
            }
            pcm[n] = chirpAmplitude * Float(env * sin(phase))
        }

        // 2. 13-chip Barker timing lock
        var cursor = chirpSamples
        let taper = 16
        for chip in barker13 {
            let freq = chip > 0 ? barkerFreqPosHz : barkerFreqNegHz
            for n in 0..<barkerChipSamples {
                var env = 1.0
                if n < taper {
                    env = 0.5 * (1.0 - cos(Double.pi * (Double(n) + 0.5) / Double(taper)))
                } else if n >= barkerChipSamples - taper {
                    let dist = barkerChipSamples - 1 - n
                    env = 0.5 * (1.0 - cos(Double.pi * (Double(dist) + 0.5) / Double(taper)))
                }
                pcm[cursor + n] = chirpAmplitude * Float(env * sin(2.0 * Double.pi * freq * Double(n) / Double(sampleRate)))
            }
            cursor += barkerChipSamples
        }

        // 3. Mini-header symbols (always radio_safe)
        for nib in headerSyms {
            let k = radioSafeBaseBin + (nib & 0x0F)
            let w = 2.0 * Double.pi * Double(k) / Double(coreSamples)
            for n in 0..<symbolSamples {
                pcm[cursor + n] = 0.5 * symbolEnvelope(n) * Float(sin(w * Double(n - cpSamples)))
            }
            cursor += symbolSamples
        }

        // 4. Payload symbols
        for sym in payloadSyms {
            if profile == .roomFast {
                let kA = roomFastBankABin + ((sym >> 3) & 0x07)
                let kB = roomFastBankBBin + (sym & 0x07)
                let wA = 2.0 * Double.pi * Double(kA) / Double(coreSamples)
                let wB = 2.0 * Double.pi * Double(kB) / Double(coreSamples)
                for n in 0..<symbolSamples {
                    let phaseIdx = Double(n - cpSamples)
                    pcm[cursor + n] = 0.35 * symbolEnvelope(n) * Float(sin(wA * phaseIdx) + sin(wB * phaseIdx))
                }
            } else {
                let k = radioSafeBaseBin + (sym & 0x0F)
                let w = 2.0 * Double.pi * Double(k) / Double(coreSamples)
                for n in 0..<symbolSamples {
                    pcm[cursor + n] = 0.5 * symbolEnvelope(n) * Float(sin(w * Double(n - cpSamples)))
                }
            }
            cursor += symbolSamples
        }

        return pcm
    }

    private static func chirpScore12k(_ rx12k: [Float], pos12k: Int) -> Double {
        var magSum = 0.0
        var energySum = 0.0
        for s in 0..<chirpSegments {
            let base = pos12k + s * chirpSegLen12k
            let cArr = chirpRef12k.segCos[s]
            let sArr = chirpRef12k.segSin[s]
            var re = 0.0
            var im = 0.0
            for m in 0..<chirpSegLen12k {
                let v = Double(rx12k[base + m])
                re += v * Double(cArr[m])
                im += v * Double(sArr[m])
                energySum += v * v
            }
            magSum += hypot(re, im)
        }
        let denom = sqrt(energySum * (chirpRef12k.refEnergy / Double(chirpSegments))) + 1e-9
        return magSum / (denom * sqrt(Double(chirpSegments)))
    }

    static func findChirpStartSample(_ samples: [Float]) -> Int? {
        let len12k = samples.count / chirpDecim
        let totalChirp12k = chirpSamples / chirpDecim
        guard len12k >= totalChirp12k + 32 else { return nil }

        var rx12k = [Float](repeating: 0, count: len12k)
        for i in 0..<len12k {
            let b = i * chirpDecim
            rx12k[i] = 0.25 * (samples[b] + samples[b + 1] + samples[b + 2] + samples[b + 3])
        }

        let maxPos = len12k - totalChirp12k
        var firstCross = -1
        var pos = 0
        while pos <= maxPos {
            if chirpScore12k(rx12k, pos12k: pos) > 0.36 {
                firstCross = pos
                break
            }
            pos += 8
        }
        guard firstCross >= 0 else { return nil }

        let refineStart = max(0, firstCross - 24)
        let refineEnd = min(maxPos, firstCross + 240)
        var bestPos = refineStart
        var bestScore = -1.0
        for p in refineStart...refineEnd {
            let sc = chirpScore12k(rx12k, pos12k: p)
            if sc > bestScore {
                bestScore = sc
                bestPos = p
            }
        }
        return bestScore > 0.38 ? bestPos * chirpDecim : nil
    }

    static func lockBarkerTiming(_ samples: [Float], estBarkerStart: Int) -> Int {
        let searchRadius = 768
        let searchStart = max(0, estBarkerStart - searchRadius)
        let searchEnd = min(samples.count - barkerTotalSamples - 1, estBarkerStart + searchRadius)
        guard searchEnd > searchStart else { return estBarkerStart }

        let spanLen = searchEnd + barkerTotalSamples - searchStart
        let w1 = 2.0 * Double.pi * barkerFreqPosHz / Double(sampleRate)
        let w2 = 2.0 * Double.pi * barkerFreqNegHz / Double(sampleRate)

        var c1 = [Double](repeating: 0, count: spanLen)
        var s1 = [Double](repeating: 0, count: spanLen)
        var c2 = [Double](repeating: 0, count: spanLen)
        var s2 = [Double](repeating: 0, count: spanLen)
        for i in 0..<spanLen {
            let x = Double(samples[searchStart + i])
            let absIdx = Double(searchStart + i)
            c1[i] = x * cos(w1 * absIdx)
            s1[i] = -x * sin(w1 * absIdx)
            c2[i] = x * cos(w2 * absIdx)
            s2[i] = -x * sin(w2 * absIdx)
        }

        let diffLen = spanLen - barkerChipSamples + 1
        var chipDiff = [Double](repeating: 0, count: diffLen)
        var sumC1 = 0.0, sumS1 = 0.0, sumC2 = 0.0, sumS2 = 0.0
        for i in 0..<barkerChipSamples {
            sumC1 += c1[i]; sumS1 += s1[i]
            sumC2 += c2[i]; sumS2 += s2[i]
        }
        for i in 0..<diffLen {
            let p1 = sumC1 * sumC1 + sumS1 * sumS1
            let p2 = sumC2 * sumC2 + sumS2 * sumS2
            chipDiff[i] = (p1 - p2) / (p1 + p2 + 1e-12)
            if i + 1 < diffLen {
                let inIdx = i + barkerChipSamples
                sumC1 += c1[inIdx] - c1[i]
                sumS1 += s1[inIdx] - s1[i]
                sumC2 += c2[inIdx] - c2[i]
                sumS2 += s2[inIdx] - s2[i]
            }
        }

        var bestOffset = estBarkerStart
        var bestScore = -Double.infinity
        let maxRel = searchEnd - searchStart
        var rel = 0
        while rel <= maxRel {
            var acc = 0.0
            for c in 0..<barker13.count {
                acc += barker13[c] * chipDiff[rel + c * barkerChipSamples]
            }
            if acc > bestScore {
                bestScore = acc
                bestOffset = searchStart + rel
            }
            rel += 2
        }
        return bestOffset
    }

    private static func goertzelMagSq(_ samples: [Float], start: Int, bin: Double) -> Double {
        guard start >= 0, start + coreSamples <= samples.count else { return 0 }
        let omega = 2.0 * Double.pi * bin / Double(coreSamples)
        let coeff = 2.0 * cos(omega)
        var s1 = 0.0
        var s2 = 0.0
        for n in 0..<coreSamples {
            let s0 = Double(samples[start + n]) + coeff * s1 - s2
            s2 = s1
            s1 = s0
        }
        return s1 * s1 + s2 * s2 - coeff * s1 * s2
    }

    struct DllSymbolReader {
        var symStart: Double
        var symStride: Double
    }

    static func readSymbolWithDll(
        _ samples: [Float],
        dll: inout DllSymbolReader,
        profile: AcousticProfile
    ) -> Int? {
        let coreOffsetScaled = Double(cpSamples) * (dll.symStride / Double(symbolSamples))
        let coreStart = Int((dll.symStart + coreOffsetScaled).rounded())
        guard coreStart >= 0, coreStart + coreSamples <= samples.count else { return nil }

        let freqScale = Double(symbolSamples) / dll.symStride
        let symValue: Int
        let dominantBin: Int

        if profile == .radioSafe {
            var bestMag = -1.0
            var bestIdx = 0
            for idx in 0..<16 {
                let k = radioSafeBaseBin + idx
                let mag = goertzelMagSq(samples, start: coreStart, bin: Double(k) * freqScale)
                if mag > bestMag {
                    bestMag = mag
                    bestIdx = idx
                }
            }
            symValue = bestIdx
            dominantBin = radioSafeBaseBin + bestIdx
        } else {
            var bestMagA = -1.0
            var bestA = 0
            for idx in 0..<8 {
                let k = roomFastBankABin + idx
                let mag = goertzelMagSq(samples, start: coreStart, bin: Double(k) * freqScale)
                if mag > bestMagA {
                    bestMagA = mag
                    bestA = idx
                }
            }
            var bestMagB = -1.0
            var bestB = 0
            for idx in 0..<8 {
                let k = roomFastBankBBin + idx
                let mag = goertzelMagSq(samples, start: coreStart, bin: Double(k) * freqScale)
                if mag > bestMagB {
                    bestMagB = mag
                    bestB = idx
                }
            }
            symValue = (bestA << 3) | bestB
            dominantBin = bestMagA >= bestMagB ? (roomFastBankABin + bestA) : (roomFastBankBBin + bestB)
        }

        let earlySq = goertzelMagSq(samples, start: coreStart - 160, bin: Double(dominantBin) * freqScale)
        let lateSq = goertzelMagSq(samples, start: coreStart + 160, bin: Double(dominantBin) * freqScale)
        let magEarly = sqrt(max(0.0, earlySq))
        let magLate = sqrt(max(0.0, lateSq))
        let err = (magLate - magEarly) / (magLate + magEarly + 1e-9)
        let deltaSamples = max(-24.0, min(24.0, 420.0 * err))

        dll.symStart += dll.symStride + 0.45 * deltaSamples
        dll.symStride = max(
            Double(symbolSamples) * 0.992,
            min(Double(symbolSamples) * 1.008, dll.symStride + 0.12 * deltaSamples)
        )
        return symValue
    }

    static func decodeAudioToPacket(
        _ samples: [Float],
        onProgress: ((AcousticRxProgress) -> Void)? = nil
    ) -> AcousticDecodeResult {
        onProgress?(AcousticRxProgress(
            phase: .listening,
            message: "Listening for radio/sound signal…",
            bytesReceived: 0,
            bytesExpected: 0,
            errorsCorrected: 0
        ))

        guard let chirpStart = findChirpStartSample(samples) else {
            return .failure("No acoustic chirp preamble detected")
        }

        let barkerStart = lockBarkerTiming(samples, estBarkerStart: chirpStart + chirpSamples)
        onProgress?(AcousticRxProgress(
            phase: .chirpLocked,
            message: "Chirp locked · reading header",
            bytesReceived: 0,
            bytesExpected: 0,
            errorsCorrected: 0
        ))

        var dll = DllSymbolReader(
            symStart: Double(barkerStart + barkerTotalSamples),
            symStride: Double(symbolSamples)
        )

        var headerNibbles: [Int] = []
        headerNibbles.reserveCapacity(miniHeaderSymbols)
        for _ in 0..<miniHeaderSymbols {
            guard let sym = readSymbolWithDll(samples, dll: &dll, profile: .radioSafe) else {
                return .failure("Audio ended before mini-header completed")
            }
            headerNibbles.append(sym)
        }

        let rawRsHeader = whitenBytes(nibblesToData(headerNibbles))
        let headerErrorsFixed: Int
        let hdrData: Data
        switch ReedSolomon.decodeBlock(rawRsHeader, parityLen: ReedSolomon.miniHeaderParityLen) {
        case let .success(data, errorsCorrected):
            hdrData = data
            headerErrorsFixed = errorsCorrected
        case .failure:
            return .failure("Couldn't read the start of the sound — move phones closer and try again.")
        }

        let hdr = [UInt8](hdrData)
        guard hdr.count == 4, hdr[0] == miniHeaderMagic else {
            return .failure("Sound signal header didn't match — ask the sender to play it again.")
        }
        guard let profile = AcousticProfile(idByte: hdr[1]) else {
            return .failure("Unknown acoustic profile id")
        }
        let packetLen = (Int(hdr[2]) << 8) | Int(hdr[3])
        guard packetLen >= 1, packetLen <= 65535 else {
            return .failure("Invalid acoustic packet length \(packetLen)")
        }

        let rsPayloadLen = ReedSolomon.encodedLength(dataLen: packetLen, parityLen: ReedSolomon.defaultParityLen)
        let expectedSyms = profile == .roomFast ? (rsPayloadLen * 8 + 5) / 6 : rsPayloadLen * 2
        var payloadSyms: [Int] = []
        payloadSyms.reserveCapacity(expectedSyms)
        let reportInterval = max(8, expectedSyms / 8)

        for i in 0..<expectedSyms {
            guard let sym = readSymbolWithDll(samples, dll: &dll, profile: profile) else {
                return .failure("Audio truncated at symbol \(i)/\(expectedSyms)")
            }
            payloadSyms.append(sym)
            if (i + 1) % reportInterval == 0 || (i + 1) == expectedSyms {
                let approxBytes = min(packetLen, Int((Double(i + 1) / Double(expectedSyms) * Double(packetLen)).rounded()))
                onProgress?(AcousticRxProgress(
                    phase: .receiving,
                    message: "Receiving \(approxBytes) / \(packetLen) bytes…",
                    bytesReceived: approxBytes,
                    bytesExpected: packetLen,
                    errorsCorrected: headerErrorsFixed
                ))
            }
        }

        let whitenedPayload = profile == .roomFast
            ? sixBitSymbolsToData(payloadSyms, byteCount: rsPayloadLen)
            : nibblesToData(payloadSyms)
        let rsPayload = whitenBytes(whitenedPayload)

        let payloadData: Data
        let payloadErrorsFixed: Int
        switch ReedSolomon.decode(rsPayload, parityLen: ReedSolomon.defaultParityLen) {
        case let .success(data, errorsCorrected):
            payloadData = data
            payloadErrorsFixed = errorsCorrected
        case .failure:
            return .failure("Too much noise to read the sound — move closer or switch to picture.")
        }

        let totalFixed = headerErrorsFixed + payloadErrorsFixed
        onProgress?(AcousticRxProgress(
            phase: .verified,
            message: totalFixed > 0
                ? "Cleaned up background noise · checking signature…"
                : "Received cleanly · checking signature…",
            bytesReceived: packetLen,
            bytesExpected: packetLen,
            errorsCorrected: totalFixed
        ))

        return .success(AcousticDecodeSuccess(
            packetData: payloadData,
            profile: profile,
            headerErrorsFixed: headerErrorsFixed,
            payloadErrorsFixed: payloadErrorsFixed,
            chirpStartSample: chirpStart,
            barkerStartSample: barkerStart
        ))
    }

    static func resampleToModemRate(_ samples: [Float], srcRate: Double, dstRate: Double = Double(sampleRate)) -> [Float] {
        guard abs(srcRate - dstRate) > 1.0, !samples.isEmpty else { return samples }
        let ratio = srcRate / dstRate
        let outLen = max(1, Int(floor(Double(samples.count) / ratio)))
        var out = [Float](repeating: 0, count: outLen)
        let maxIdx = samples.count - 1
        for i in 0..<outLen {
            let srcPos = Double(i) * ratio
            let idx = Int(floor(srcPos))
            if idx >= maxIdx {
                out[i] = samples[maxIdx]
            } else {
                let frac = Float(srcPos - Double(idx))
                out[i] = samples[idx] * (1 - frac) + samples[idx + 1] * frac
            }
        }
        return out
    }
}

final class AcousticStreamDecoder: @unchecked Sendable {
    private var buffer: [Float] = []
    private let maxSamples = AcousticModemDSP.sampleRate * 45
    private var cachedChirpStart: Int?
    private var cachedHeader: (
        profile: AcousticProfile,
        packetLen: Int,
        headerErrorsFixed: Int,
        payloadSymStart: Double,
        expectedTotalSamples: Int
    )?

    func reset() {
        buffer.removeAll(keepingCapacity: false)
        cachedChirpStart = nil
        cachedHeader = nil
    }

    func pushSamples(
        _ chunk: [Float],
        onProgress: ((AcousticRxProgress) -> Void)? = nil
    ) -> AcousticDecodeResult? {
        buffer.append(contentsOf: chunk)
        if buffer.count > maxSamples {
            let trim = buffer.count - maxSamples
            buffer.removeFirst(trim)
            if let cs = cachedChirpStart {
                let shifted = cs - trim
                if shifted < 0 {
                    cachedChirpStart = nil
                    cachedHeader = nil
                } else {
                    cachedChirpStart = shifted
                }
            }
        }

        if cachedChirpStart == nil {
            if buffer.count < AcousticModemDSP.chirpSamples + 128 {
                onProgress?(AcousticRxProgress(
                    phase: .listening,
                    message: "Listening for radio/sound signal…",
                    bytesReceived: 0,
                    bytesExpected: 0,
                    errorsCorrected: 0
                ))
                return nil
            }
            guard let found = AcousticModemDSP.findChirpStartSample(buffer) else {
                let keep = AcousticModemDSP.sampleRate
                if buffer.count > keep {
                    buffer.removeFirst(buffer.count - keep)
                }
                onProgress?(AcousticRxProgress(
                    phase: .listening,
                    message: "Listening for radio/sound signal…",
                    bytesReceived: 0,
                    bytesExpected: 0,
                    errorsCorrected: 0
                ))
                return nil
            }
            cachedChirpStart = found
            onProgress?(AcousticRxProgress(
                phase: .chirpLocked,
                message: "Chirp locked · reading header",
                bytesReceived: 0,
                bytesExpected: 0,
                errorsCorrected: 0
            ))
        }

        if cachedHeader == nil, let chirpStart = cachedChirpStart {
            let ready =
                chirpStart +
                AcousticModemDSP.chirpSamples +
                AcousticModemDSP.barkerTotalSamples +
                AcousticModemDSP.miniHeaderSymbols * AcousticModemDSP.symbolSamples +
                768
            if buffer.count < ready { return nil }

            let barkerStart = AcousticModemDSP.lockBarkerTiming(
                buffer,
                estBarkerStart: chirpStart + AcousticModemDSP.chirpSamples
            )
            var dll = AcousticModemDSP.DllSymbolReader(
                symStart: Double(barkerStart + AcousticModemDSP.barkerTotalSamples),
                symStride: Double(AcousticModemDSP.symbolSamples)
            )
            var headerNibbles: [Int] = []
            for _ in 0..<AcousticModemDSP.miniHeaderSymbols {
                guard let sym = AcousticModemDSP.readSymbolWithDll(buffer, dll: &dll, profile: .radioSafe) else {
                    return nil
                }
                headerNibbles.append(sym)
            }
            let nibbleData = AcousticModemDSP.nibblesToData(headerNibbles)
            let rawRsHeader = AcousticModemDSP.whitenBytes(nibbleData)
            guard case let .success(hdrData, hdrErr) = ReedSolomon.decodeBlock(rawRsHeader, parityLen: ReedSolomon.miniHeaderParityLen),
                  hdrData.count == 4,
                  hdrData[0] == AcousticModemDSP.miniHeaderMagic,
                  let profile = AcousticProfile(idByte: hdrData[1]) else {
                reset()
                return nil
            }
            let packetLen = (Int(hdrData[2]) << 8) | Int(hdrData[3])
            guard packetLen >= 1 else {
                reset()
                return nil
            }
            let rsLen = ReedSolomon.encodedLength(dataLen: packetLen, parityLen: ReedSolomon.defaultParityLen)
            let expectedSyms = profile == .roomFast ? (rsLen * 8 + 5) / 6 : rsLen * 2
            let expectedTotal = Int(ceil(dll.symStart + Double(expectedSyms) * dll.symStride + 256.0))
            cachedHeader = (profile, packetLen, hdrErr, dll.symStart, expectedTotal)
        }

        guard let hdr = cachedHeader else { return nil }
        if buffer.count < hdr.expectedTotalSamples {
            let elapsed = max(0.0, Double(buffer.count) - hdr.payloadSymStart)
            let span = max(1.0, Double(hdr.expectedTotalSamples) - hdr.payloadSymStart)
            let bytesReceived = min(hdr.packetLen, Int((elapsed / span * Double(hdr.packetLen)).rounded()))
            onProgress?(AcousticRxProgress(
                phase: .receiving,
                message: "Receiving \(bytesReceived) / \(hdr.packetLen) bytes…",
                bytesReceived: bytesReceived,
                bytesExpected: hdr.packetLen,
                errorsCorrected: hdr.headerErrorsFixed
            ))
            return nil
        }

        let result = AcousticModemDSP.decodeAudioToPacket(buffer, onProgress: onProgress)
        reset()
        return result
    }
}

/// Deterministic acoustic channel simulator for XCTest & on-device loopback verification.
enum AcousticChannelSim {
    private struct Biquad {
        let b0: Double, b1: Double, b2: Double, a1: Double, a2: Double
    }

    private static func applyBiquad(_ samples: inout [Double], c: Biquad) {
        var x1 = 0.0, x2 = 0.0, y1 = 0.0, y2 = 0.0
        for i in 0..<samples.count {
            let x0 = samples[i]
            let y0 = c.b0 * x0 + c.b1 * x1 + c.b2 * x2 - c.a1 * y1 - c.a2 * y2
            x2 = x1; x1 = x0; y2 = y1; y1 = y0
            samples[i] = y0
        }
    }

    static func applyVoiceBandpass(_ samples: [Float], fs: Double = Double(AcousticModemDSP.sampleRate)) -> [Float] {
        var buf = samples.map(Double.init)
        let qs = [0.5411961, 1.30656296]
        for q in qs {
            let w0 = 2.0 * Double.pi * 300.0 / fs
            let cw = cos(w0), alpha = sin(w0) / (2.0 * q), a0 = 1.0 + alpha
            applyBiquad(&buf, c: Biquad(b0: (1 + cw) / (2 * a0), b1: -(1 + cw) / a0, b2: (1 + cw) / (2 * a0), a1: -2 * cw / a0, a2: (1 - alpha) / a0))
        }
        for q in qs {
            let w0 = 2.0 * Double.pi * 2700.0 / fs
            let cw = cos(w0), alpha = sin(w0) / (2.0 * q), a0 = 1.0 + alpha
            applyBiquad(&buf, c: Biquad(b0: (1 - cw) / (2 * a0), b1: (1 - cw) / a0, b2: (1 - cw) / (2 * a0), a1: -2 * cw / a0, a2: (1 - alpha) / a0))
        }
        return buf.map(Float.init)
    }

    static func simulate(
        _ cleanSignal: [Float],
        snrDb: Double = 12.0,
        bandpass: Bool = true,
        multipath: Bool = true,
        clockDriftFraction: Double = 0.0,
        leadingSilenceMs: Double = 120.0,
        trailingSilenceMs: Double = 80.0,
        seed: UInt32 = 0x5A17_C0DE
    ) -> [Float] {
        let fs = Double(AcousticModemDSP.sampleRate)
        let leadSamples = max(0, Int((leadingSilenceMs * fs / 1000.0).rounded()))
        let trailSamples = max(0, Int((trailingSilenceMs * fs / 1000.0).rounded()))

        var processed = [Float](repeating: 0, count: leadSamples + cleanSignal.count + trailSamples)
        for i in 0..<cleanSignal.count {
            processed[leadSamples + i] = cleanSignal[i]
        }

        if multipath {
            let d1 = Int((0.012 * fs).rounded())
            let d2 = Int((0.028 * fs).rounded())
            var echoed = [Float](repeating: 0, count: processed.count)
            for i in 0..<processed.count {
                var val = processed[i]
                if i >= d1 { val += 0.30 * processed[i - d1] }
                if i >= d2 { val += 0.15 * processed[i - d2] }
                echoed[i] = val
            }
            processed = echoed
        }

        if bandpass {
            processed = applyVoiceBandpass(processed, fs: fs)
        }

        if abs(clockDriftFraction) >= 1e-9 {
            let ratio = 1.0 + clockDriftFraction
            let outLen = max(1, Int(floor(Double(processed.count) * ratio)))
            var drifted = [Float](repeating: 0, count: outLen)
            let maxIdx = processed.count - 1
            for i in 0..<outLen {
                let pos = Double(i) / ratio
                let idx = Int(floor(pos))
                if idx >= maxIdx {
                    drifted[i] = processed[maxIdx]
                } else {
                    let frac = Float(pos - Double(idx))
                    drifted[i] = processed[idx] * (1 - frac) + processed[idx + 1] * frac
                }
            }
            processed = drifted
        }

        if snrDb.isFinite {
            let activeStart = min(processed.count, Int((Double(leadSamples) * (1.0 + clockDriftFraction)).rounded()))
            let activeEnd = min(processed.count, Int((Double(leadSamples + cleanSignal.count) * (1.0 + clockDriftFraction)).rounded()))
            var powerSum = 0.0
            var count = 0
            for i in activeStart..<activeEnd {
                let s = Double(processed[i])
                if abs(s) > 1e-5 {
                    powerSum += s * s
                    count += 1
                }
            }
            let sigPower = count > 0 ? powerSum / Double(count) : 0.1
            let noiseStd = sqrt(sigPower / pow(10.0, snrDb / 10.0))
            var rng = Mulberry32(seed: seed)
            var i = 0
            while i < processed.count {
                let u1 = max(1e-12, rng.nextFloat())
                let u2 = rng.nextFloat()
                let mag = noiseStd * sqrt(-2.0 * log(u1))
                let theta = 2.0 * Double.pi * u2
                processed[i] += Float(mag * cos(theta))
                if i + 1 < processed.count {
                    processed[i + 1] += Float(mag * sin(theta))
                }
                i += 2
            }
        }

        return processed
    }
}

@MainActor
final class AcousticModemService: ObservableObject {
    @Published private(set) var isPlaying = false
    @Published private(set) var isListening = false
    @Published private(set) var rxProgress = AcousticRxProgress(
        phase: .listening,
        message: "Ready to send or listen by sound",
        bytesReceived: 0,
        bytesExpected: 0,
        errorsCorrected: 0
    )
    @Published var lastError: String?

    private var engine: AVAudioEngine?
    private let streamDecoder = AcousticStreamDecoder()

    func sendPacket(_ packetData: Data, profile: AcousticProfile) async {
        guard !isPlaying else { return }
        lastError = nil
        isPlaying = true
        defer { isPlaying = false }

        do {
            let samples = try AcousticModemDSP.encodePacketToAudio(packetData, profile: profile)
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
            try session.setActive(true)

            let playbackEngine = AVAudioEngine()
            let player = AVAudioPlayerNode()
            playbackEngine.attach(player)

            guard let format = AVAudioFormat(
                standardFormatWithSampleRate: Double(AcousticModemDSP.sampleRate),
                channels: 1
            ),
            let pcmBuffer = AVAudioPCMBuffer(
                pcmFormat: format,
                frameCapacity: AVAudioFrameCount(samples.count)
            ) else {
                lastError = "Unable to allocate audio playback buffer"
                return
            }

            pcmBuffer.frameLength = AVAudioFrameCount(samples.count)
            if let ch = pcmBuffer.floatChannelData?[0] {
                for i in 0..<samples.count {
                    ch[i] = samples[i]
                }
            }

            playbackEngine.connect(player, to: playbackEngine.mainMixerNode, format: format)
            try playbackEngine.start()

            await withCheckedContinuation { continuation in
                player.scheduleBuffer(pcmBuffer) {
                    continuation.resume()
                }
                player.play()
            }

            player.stop()
            playbackEngine.stop()
        } catch {
            lastError = error.localizedDescription
        }
    }

    func startListening(onPacket: @escaping @Sendable (AcousticDecodeSuccess) -> Void) {
        guard !isListening else { return }
        lastError = nil
        streamDecoder.reset()
        rxProgress = AcousticRxProgress(
            phase: .listening,
            message: "Listening for radio/sound signal…",
            bytesReceived: 0,
            bytesExpected: 0,
            errorsCorrected: 0
        )

        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
            try session.setPreferredSampleRate(Double(AcousticModemDSP.sampleRate))
            try session.setActive(true)

            let captureEngine = AVAudioEngine()
            let inputNode = captureEngine.inputNode
            let hwFormat = inputNode.outputFormat(forBus: 0)
            let hwRate = hwFormat.sampleRate

            let decoder = streamDecoder
            inputNode.installTap(onBus: 0, bufferSize: 2048, format: hwFormat) { [weak self] buffer, _ in
                guard let channelData = buffer.floatChannelData?[0] else { return }
                let count = Int(buffer.frameLength)
                let raw = Array(UnsafeBufferPointer(start: channelData, count: count))
                let mono48k = AcousticModemDSP.resampleToModemRate(raw, srcRate: hwRate)

                let result = decoder.pushSamples(mono48k) { progress in
                    Task { @MainActor [weak self] in
                        self?.rxProgress = progress
                    }
                }
                if let result {
                    switch result {
                    case let .success(decoded):
                        Task { @MainActor in
                            onPacket(decoded)
                        }
                    case let .failure(reason):
                        Task { @MainActor [weak self] in
                            self?.lastError = reason
                        }
                    }
                }
            }

            captureEngine.prepare()
            try captureEngine.start()
            engine = captureEngine
            isListening = true
        } catch {
            lastError = error.localizedDescription
            stopListening()
        }
    }

    func stopListening() {
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        engine = nil
        isListening = false
    }
}
