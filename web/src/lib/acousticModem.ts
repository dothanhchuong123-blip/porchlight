import { ACOUSTIC_SAMPLE_RATE } from "./acousticChannelSim";
import {
  RS_DEFAULT_PARITY_LEN,
  RS_MINI_HEADER_PARITY_LEN,
  decodeBlock,
  encodeBlock,
  rsDecode,
  rsEncode,
  rsEncodedLength,
} from "./reedSolomon";

export const MODEM_FS = ACOUSTIC_SAMPLE_RATE; // 48,000 Hz
export const MODEM_CORE_SAMPLES = 768; // 16.0 ms -> df = 62.5 Hz
export const MODEM_GUARD_SAMPLES = 192; // 4.0 ms total (96 pre + 96 post)
export const MODEM_CP_SAMPLES = 96;
export const MODEM_EDGE_TAPER_SAMPLES = 64;
export const MODEM_SYMBOL_SAMPLES = 960; // 20.0 ms = 50 sym/sec

export const MODEM_CHIRP_SAMPLES = 7680; // 160 ms
export const MODEM_CHIRP_F0_HZ = 900;
export const MODEM_CHIRP_F1_HZ = 2400;
export const MODEM_CHIRP_AMPLITUDE = 0.45;
export const MODEM_CHIRP_TUKEY_SAMPLES = 480; // 10 ms

export const BARKER_13: readonly number[] = [1, 1, 1, 1, 1, -1, -1, 1, 1, -1, 1, -1, 1];
export const BARKER_CHIP_SAMPLES = 240; // 5 ms per chip
export const BARKER_TOTAL_SAMPLES = BARKER_13.length * BARKER_CHIP_SAMPLES; // 3120 (65 ms)
export const BARKER_FREQ_POS_HZ = 1375;
export const BARKER_FREQ_NEG_HZ = 1875;

export const MINI_HEADER_MAGIC = 0x5a;
export const MINI_HEADER_DATA_LEN = 4;
export const MINI_HEADER_TOTAL_LEN = MINI_HEADER_DATA_LEN + RS_MINI_HEADER_PARITY_LEN; // 16 B
export const MINI_HEADER_SYMBOLS = MINI_HEADER_TOTAL_LEN * 2; // 32 symbols in radio_safe

export const POSTAMBLE_SILENCE_SAMPLES = 1920; // 40 ms

export const RADIO_SAFE_BASE_BIN = 19; // 1187.5 Hz .. 2125.0 Hz (k = 19..34)
export const ROOM_FAST_BANK_A_BIN = 19; // 1187.5 Hz .. 1625.0 Hz (k = 19..26)
export const ROOM_FAST_BANK_B_BIN = 29; // 1812.5 Hz .. 2250.0 Hz (k = 29..36)

export const LFSR_WHITEN_SEED = 0xa55a;
export const LFSR_WHITEN_POLY = 0xb400;

export type AcousticProfile = "radio_safe" | "room_fast";

export type AcousticRxPhase =
  | "listening"
  | "chirp_locked"
  | "receiving"
  | "verified"
  | "error";

export interface AcousticRxProgress {
  phase: AcousticRxPhase;
  message: string;
  bytesReceived: number;
  bytesExpected: number;
  errorsCorrected: number;
}

export interface AcousticDecodeSuccess {
  ok: true;
  packetBytes: Uint8Array;
  profile: AcousticProfile;
  headerErrorsFixed: number;
  payloadErrorsFixed: number;
  rawByteMismatches: number;
  chirpStartSample: number;
  barkerStartSample: number;
}

export interface AcousticDecodeFailure {
  ok: false;
  reason: string;
}

export type AcousticDecodeResult = AcousticDecodeSuccess | AcousticDecodeFailure;

/**
 * Deterministic 16-bit Galois LFSR whitener/de-whitener (seed=0xA55A, poly=0xB400)
 * matching Swift `AcousticModemDSP.whitenBytes` bit-for-bit.
 */
export function whitenBytes(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.length);
  let lfsr = LFSR_WHITEN_SEED;
  for (let i = 0; i < bytes.length; i += 1) {
    let maskByte = 0;
    for (let b = 0; b < 8; b += 1) {
      const lsb = lfsr & 1;
      lfsr >>>= 1;
      if (lsb !== 0) {
        lfsr ^= LFSR_WHITEN_POLY;
      }
      maskByte = (maskByte << 1) | (lfsr & 1);
    }
    out[i] = bytes[i] ^ maskByte;
  }
  return out;
}

export function profileToId(profile: AcousticProfile): number {
  return profile === "room_fast" ? 0x01 : 0x00;
}

export function idToProfile(id: number): AcousticProfile | null {
  if (id === 0x00) return "radio_safe";
  if (id === 0x01) return "room_fast";
  return null;
}

export function encodeMiniHeaderBytes(packetLen: number, profile: AcousticProfile): Uint8Array {
  if (packetLen < 1 || packetLen > 65535) {
    throw new RangeError(`Invalid acoustic packet length ${packetLen}`);
  }
  const headerPayload = new Uint8Array([
    MINI_HEADER_MAGIC,
    profileToId(profile),
    (packetLen >>> 8) & 0xff,
    packetLen & 0xff,
  ]);
  const rsHeader = encodeBlock(headerPayload, RS_MINI_HEADER_PARITY_LEN);
  return whitenBytes(rsHeader);
}

function bytesToNibbles(bytes: Uint8Array): number[] {
  const nibbles: number[] = new Array(bytes.length * 2);
  for (let i = 0; i < bytes.length; i += 1) {
    nibbles[i * 2] = (bytes[i] >>> 4) & 0x0f;
    nibbles[i * 2 + 1] = bytes[i] & 0x0f;
  }
  return nibbles;
}

function nibblesToBytes(nibbles: readonly number[]): Uint8Array {
  const len = Math.floor(nibbles.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = ((nibbles[i * 2] & 0x0f) << 4) | (nibbles[i * 2 + 1] & 0x0f);
  }
  return out;
}

function bytesToSixBitSymbols(bytes: Uint8Array): number[] {
  const totalBits = bytes.length * 8;
  const numSyms = Math.ceil(totalBits / 6);
  const syms: number[] = new Array(numSyms).fill(0);
  for (let bit = 0; bit < totalBits; bit += 1) {
    const byteIdx = bit >>> 3;
    const bitVal = (bytes[byteIdx] >>> (7 - (bit & 7))) & 1;
    const symIdx = Math.floor(bit / 6);
    const symBit = 5 - (bit % 6);
    syms[symIdx] |= bitVal << symBit;
  }
  return syms;
}

function sixBitSymbolsToBytes(syms: readonly number[], byteCount: number): Uint8Array {
  const out = new Uint8Array(byteCount);
  const totalBits = byteCount * 8;
  for (let bit = 0; bit < totalBits; bit += 1) {
    const symIdx = Math.floor(bit / 6);
    const symBit = 5 - (bit % 6);
    const symVal = symIdx < syms.length ? syms[symIdx] : 0;
    const bitVal = (symVal >>> symBit) & 1;
    if (bitVal !== 0) {
      out[bit >>> 3] |= 1 << (7 - (bit & 7));
    }
  }
  return out;
}

function writeChirp(out: Float32Array, offset: number): void {
  const duration = MODEM_CHIRP_SAMPLES / MODEM_FS;
  const sweepRate = (MODEM_CHIRP_F1_HZ - MODEM_CHIRP_F0_HZ) / duration;
  for (let n = 0; n < MODEM_CHIRP_SAMPLES; n += 1) {
    const t = n / MODEM_FS;
    const phase = 2 * Math.PI * (MODEM_CHIRP_F0_HZ * t + 0.5 * sweepRate * t * t);
    let env = 1;
    if (n < MODEM_CHIRP_TUKEY_SAMPLES) {
      env = 0.5 * (1 - Math.cos((Math.PI * (n + 0.5)) / MODEM_CHIRP_TUKEY_SAMPLES));
    } else if (n >= MODEM_CHIRP_SAMPLES - MODEM_CHIRP_TUKEY_SAMPLES) {
      const dist = MODEM_CHIRP_SAMPLES - 1 - n;
      env = 0.5 * (1 - Math.cos((Math.PI * (dist + 0.5)) / MODEM_CHIRP_TUKEY_SAMPLES));
    }
    out[offset + n] = MODEM_CHIRP_AMPLITUDE * env * Math.sin(phase);
  }
}

function writeBarker(out: Float32Array, offset: number): void {
  const taper = 16;
  for (let c = 0; c < BARKER_13.length; c += 1) {
    const freq = BARKER_13[c] > 0 ? BARKER_FREQ_POS_HZ : BARKER_FREQ_NEG_HZ;
    const base = offset + c * BARKER_CHIP_SAMPLES;
    for (let n = 0; n < BARKER_CHIP_SAMPLES; n += 1) {
      let env = 1;
      if (n < taper) {
        env = 0.5 * (1 - Math.cos((Math.PI * (n + 0.5)) / taper));
      } else if (n >= BARKER_CHIP_SAMPLES - taper) {
        const dist = BARKER_CHIP_SAMPLES - 1 - n;
        env = 0.5 * (1 - Math.cos((Math.PI * (dist + 0.5)) / taper));
      }
      out[base + n] =
        MODEM_CHIRP_AMPLITUDE * env * Math.sin((2 * Math.PI * freq * n) / MODEM_FS);
    }
  }
}

function symbolEnvelope(n: number): number {
  if (n < MODEM_EDGE_TAPER_SAMPLES) {
    return 0.5 * (1 - Math.cos((Math.PI * (n + 0.5)) / MODEM_EDGE_TAPER_SAMPLES));
  }
  if (n >= MODEM_SYMBOL_SAMPLES - MODEM_EDGE_TAPER_SAMPLES) {
    const dist = MODEM_SYMBOL_SAMPLES - 1 - n;
    return 0.5 * (1 - Math.cos((Math.PI * (dist + 0.5)) / MODEM_EDGE_TAPER_SAMPLES));
  }
  return 1;
}

function writeRadioSafeSymbol(out: Float32Array, offset: number, nibble: number): void {
  const k = RADIO_SAFE_BASE_BIN + (nibble & 0x0f);
  const w = (2 * Math.PI * k) / MODEM_CORE_SAMPLES;
  for (let n = 0; n < MODEM_SYMBOL_SAMPLES; n += 1) {
    const env = symbolEnvelope(n);
    out[offset + n] = 0.5 * env * Math.sin(w * (n - MODEM_CP_SAMPLES));
  }
}

function writeRoomFastSymbol(out: Float32Array, offset: number, sixBit: number): void {
  const kA = ROOM_FAST_BANK_A_BIN + ((sixBit >>> 3) & 0x07);
  const kB = ROOM_FAST_BANK_B_BIN + (sixBit & 0x07);
  const wA = (2 * Math.PI * kA) / MODEM_CORE_SAMPLES;
  const wB = (2 * Math.PI * kB) / MODEM_CORE_SAMPLES;
  for (let n = 0; n < MODEM_SYMBOL_SAMPLES; n += 1) {
    const env = symbolEnvelope(n);
    const phaseIdx = n - MODEM_CP_SAMPLES;
    out[offset + n] = 0.35 * env * (Math.sin(wA * phaseIdx) + Math.sin(wB * phaseIdx));
  }
}

export function estimateAcousticDurationSec(
  packetLen: number,
  profile: AcousticProfile = "radio_safe",
): number {
  const rsLen = rsEncodedLength(packetLen, RS_DEFAULT_PARITY_LEN);
  const payloadSyms =
    profile === "room_fast" ? Math.ceil((rsLen * 8) / 6) : rsLen * 2;
  const totalSamples =
    MODEM_CHIRP_SAMPLES +
    BARKER_TOTAL_SAMPLES +
    (MINI_HEADER_SYMBOLS + payloadSyms) * MODEM_SYMBOL_SAMPLES +
    POSTAMBLE_SILENCE_SAMPLES;
  return totalSamples / MODEM_FS;
}

/**
 * Encodes a `PorchWirePacket` into a 48 kHz Float32 PCM waveform ready for
 * walkie-talkie mic or direct acoustic transmission.
 */
export function encodePacketToAudio(
  packetBytes: Uint8Array,
  profile: AcousticProfile = "radio_safe",
): Float32Array {
  if (packetBytes.length < 1 || packetBytes.length > 65535) {
    throw new RangeError(`Invalid packet length ${packetBytes.length}`);
  }

  const miniHeader = encodeMiniHeaderBytes(packetBytes.length, profile);
  const headerSyms = bytesToNibbles(miniHeader);

  const rsPayload = rsEncode(packetBytes, RS_DEFAULT_PARITY_LEN);
  const whitenedPayload = whitenBytes(rsPayload);
  const payloadSyms =
    profile === "room_fast"
      ? bytesToSixBitSymbols(whitenedPayload)
      : bytesToNibbles(whitenedPayload);

  const totalSamples =
    MODEM_CHIRP_SAMPLES +
    BARKER_TOTAL_SAMPLES +
    (headerSyms.length + payloadSyms.length) * MODEM_SYMBOL_SAMPLES +
    POSTAMBLE_SILENCE_SAMPLES;

  const pcm = new Float32Array(totalSamples);
  let cursor = 0;

  writeChirp(pcm, cursor);
  cursor += MODEM_CHIRP_SAMPLES;

  writeBarker(pcm, cursor);
  cursor += BARKER_TOTAL_SAMPLES;

  for (let i = 0; i < headerSyms.length; i += 1) {
    writeRadioSafeSymbol(pcm, cursor, headerSyms[i]);
    cursor += MODEM_SYMBOL_SAMPLES;
  }

  for (let i = 0; i < payloadSyms.length; i += 1) {
    if (profile === "room_fast") {
      writeRoomFastSymbol(pcm, cursor, payloadSyms[i]);
    } else {
      writeRadioSafeSymbol(pcm, cursor, payloadSyms[i]);
    }
    cursor += MODEM_SYMBOL_SAMPLES;
  }

  return pcm;
}

// --- Pure-DSP Receiver (Segmented Chirp Detector + Barker Lock + Early/Late DLL Goertzel) ---

const CHIRP_DECIM = 4; // 48 kHz -> 12 kHz
const CHIRP_SEGMENTS = 8;
const CHIRP_SEG_LEN_12K = MODEM_CHIRP_SAMPLES / CHIRP_DECIM / CHIRP_SEGMENTS; // 240

interface SegmentedChirpRef {
  segCos: Float32Array[];
  segSin: Float32Array[];
  refEnergy: number;
}

const CHIRP_REF_12K: SegmentedChirpRef = (() => {
  const duration = MODEM_CHIRP_SAMPLES / MODEM_FS;
  const sweepRate = (MODEM_CHIRP_F1_HZ - MODEM_CHIRP_F0_HZ) / duration;
  const fs12k = MODEM_FS / CHIRP_DECIM;
  const segCos: Float32Array[] = [];
  const segSin: Float32Array[] = [];
  let refEnergy = 0;

  for (let s = 0; s < CHIRP_SEGMENTS; s += 1) {
    const cArr = new Float32Array(CHIRP_SEG_LEN_12K);
    const sArr = new Float32Array(CHIRP_SEG_LEN_12K);
    for (let m = 0; m < CHIRP_SEG_LEN_12K; m += 1) {
      const idx = s * CHIRP_SEG_LEN_12K + m;
      const t = (idx + 0.375) / fs12k;
      const phase = 2 * Math.PI * (MODEM_CHIRP_F0_HZ * t + 0.5 * sweepRate * t * t);
      cArr[m] = Math.cos(phase);
      sArr[m] = -Math.sin(phase);
      refEnergy += 1;
    }
    segCos.push(cArr);
    segSin.push(sArr);
  }

  return { segCos, segSin, refEnergy };
})();

function chirpScore12k(rx12k: Float32Array, pos12k: number): number {
  let magSum = 0;
  let energySum = 0;

  for (let s = 0; s < CHIRP_SEGMENTS; s += 1) {
    const base = pos12k + s * CHIRP_SEG_LEN_12K;
    const cArr = CHIRP_REF_12K.segCos[s];
    const sArr = CHIRP_REF_12K.segSin[s];
    let re = 0;
    let im = 0;
    for (let m = 0; m < CHIRP_SEG_LEN_12K; m += 1) {
      const v = rx12k[base + m];
      re += v * cArr[m];
      im += v * sArr[m];
      energySum += v * v;
    }
    magSum += Math.hypot(re, im);
  }

  const denom = Math.sqrt(energySum * (CHIRP_REF_12K.refEnergy / CHIRP_SEGMENTS)) + 1e-9;
  return magSum / (denom * Math.sqrt(CHIRP_SEGMENTS));
}

function findChirpStartSample(samples: Float32Array): number | null {
  const len12k = Math.floor(samples.length / CHIRP_DECIM);
  const totalChirp12k = MODEM_CHIRP_SAMPLES / CHIRP_DECIM; // 1920
  if (len12k < totalChirp12k + 32) return null;

  const rx12k = new Float32Array(len12k);
  for (let i = 0; i < len12k; i += 1) {
    const base = i * CHIRP_DECIM;
    rx12k[i] =
      0.25 * (samples[base] + samples[base + 1] + samples[base + 2] + samples[base + 3]);
  }

  const maxPos = len12k - totalChirp12k;
  let firstCross = -1;
  for (let pos = 0; pos <= maxPos; pos += 8) {
    if (chirpScore12k(rx12k, pos) > 0.36) {
      firstCross = pos;
      break;
    }
  }
  if (firstCross < 0) return null;

  const refineStart = Math.max(0, firstCross - 24);
  const refineEnd = Math.min(maxPos, firstCross + 240); // covers direct peak past echoes
  let bestPos = refineStart;
  let bestScore = -1;
  for (let pos = refineStart; pos <= refineEnd; pos += 1) {
    const sc = chirpScore12k(rx12k, pos);
    if (sc > bestScore) {
      bestScore = sc;
      bestPos = pos;
    }
  }

  return bestScore > 0.38 ? bestPos * CHIRP_DECIM : null;
}

function lockBarkerTiming(samples: Float32Array, estBarkerStart: number): number {
  const searchRadius = 768; // ±16 ms
  const searchStart = Math.max(0, estBarkerStart - searchRadius);
  const searchEnd = Math.min(
    samples.length - BARKER_TOTAL_SAMPLES - 1,
    estBarkerStart + searchRadius,
  );
  if (searchEnd <= searchStart) return estBarkerStart;

  const spanLen = searchEnd + BARKER_TOTAL_SAMPLES - searchStart;
  const w1 = (2 * Math.PI * BARKER_FREQ_POS_HZ) / MODEM_FS;
  const w2 = (2 * Math.PI * BARKER_FREQ_NEG_HZ) / MODEM_FS;

  const c1 = new Float64Array(spanLen);
  const s1 = new Float64Array(spanLen);
  const c2 = new Float64Array(spanLen);
  const s2 = new Float64Array(spanLen);
  for (let i = 0; i < spanLen; i += 1) {
    const sample = samples[searchStart + i];
    const absIdx = searchStart + i;
    c1[i] = sample * Math.cos(w1 * absIdx);
    s1[i] = -sample * Math.sin(w1 * absIdx);
    c2[i] = sample * Math.cos(w2 * absIdx);
    s2[i] = -sample * Math.sin(w2 * absIdx);
  }

  const diffLen = spanLen - BARKER_CHIP_SAMPLES + 1;
  const chipDiff = new Float64Array(diffLen);
  let sumC1 = 0;
  let sumS1 = 0;
  let sumC2 = 0;
  let sumS2 = 0;

  for (let i = 0; i < BARKER_CHIP_SAMPLES; i += 1) {
    sumC1 += c1[i];
    sumS1 += s1[i];
    sumC2 += c2[i];
    sumS2 += s2[i];
  }

  for (let i = 0; i < diffLen; i += 1) {
    const p1 = sumC1 * sumC1 + sumS1 * sumS1;
    const p2 = sumC2 * sumC2 + sumS2 * sumS2;
    chipDiff[i] = (p1 - p2) / (p1 + p2 + 1e-12);
    if (i + 1 < diffLen) {
      const outIdx = i;
      const inIdx = i + BARKER_CHIP_SAMPLES;
      sumC1 += c1[inIdx] - c1[outIdx];
      sumS1 += s1[inIdx] - s1[outIdx];
      sumC2 += c2[inIdx] - c2[outIdx];
      sumS2 += s2[inIdx] - s2[outIdx];
    }
  }

  let bestOffset = estBarkerStart;
  let bestScore = Number.NEGATIVE_INFINITY;
  const maxRel = searchEnd - searchStart;
  for (let rel = 0; rel <= maxRel; rel += 2) {
    let acc = 0;
    for (let c = 0; c < BARKER_13.length; c += 1) {
      acc += BARKER_13[c] * chipDiff[rel + c * BARKER_CHIP_SAMPLES];
    }
    if (acc > bestScore) {
      bestScore = acc;
      bestOffset = searchStart + rel;
    }
  }

  return bestOffset;
}

function goertzelMagSq(samples: Float32Array, start: number, bin: number): number {
  if (start < 0 || start + MODEM_CORE_SAMPLES > samples.length) {
    return 0;
  }
  const omega = (2 * Math.PI * bin) / MODEM_CORE_SAMPLES;
  const coeff = 2 * Math.cos(omega);
  let s1 = 0;
  let s2 = 0;
  for (let n = 0; n < MODEM_CORE_SAMPLES; n += 1) {
    const s0 = samples[start + n] + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - coeff * s1 * s2;
}

interface DllSymbolReader {
  symStart: number;
  symStride: number;
}

function readSymbolWithDll(
  samples: Float32Array,
  dll: DllSymbolReader,
  profile: AcousticProfile,
): number | null {
  const coreOffsetScaled = MODEM_CP_SAMPLES * (dll.symStride / MODEM_SYMBOL_SAMPLES);
  const coreStart = Math.round(dll.symStart + coreOffsetScaled);
  if (coreStart < 0 || coreStart + MODEM_CORE_SAMPLES > samples.length) {
    return null;
  }

  const freqScale = MODEM_SYMBOL_SAMPLES / dll.symStride;
  let symValue = 0;
  let dominantBin = RADIO_SAFE_BASE_BIN;

  if (profile === "radio_safe") {
    let bestMag = -1;
    let bestIdx = 0;
    for (let idx = 0; idx < 16; idx += 1) {
      const k = RADIO_SAFE_BASE_BIN + idx;
      const mag = goertzelMagSq(samples, coreStart, k * freqScale);
      if (mag > bestMag) {
        bestMag = mag;
        bestIdx = idx;
      }
    }
    symValue = bestIdx;
    dominantBin = RADIO_SAFE_BASE_BIN + bestIdx;
  } else {
    let bestMagA = -1;
    let bestA = 0;
    for (let idx = 0; idx < 8; idx += 1) {
      const k = ROOM_FAST_BANK_A_BIN + idx;
      const mag = goertzelMagSq(samples, coreStart, k * freqScale);
      if (mag > bestMagA) {
        bestMagA = mag;
        bestA = idx;
      }
    }
    let bestMagB = -1;
    let bestB = 0;
    for (let idx = 0; idx < 8; idx += 1) {
      const k = ROOM_FAST_BANK_B_BIN + idx;
      const mag = goertzelMagSq(samples, coreStart, k * freqScale);
      if (mag > bestMagB) {
        bestMagB = mag;
        bestB = idx;
      }
    }
    symValue = (bestA << 3) | bestB;
    dominantBin =
      bestMagA >= bestMagB
        ? ROOM_FAST_BANK_A_BIN + bestA
        : ROOM_FAST_BANK_B_BIN + bestB;
  }

  // Symmetric Early-Late DLL timing update around ±160 samples so ±0.5% clock drift locks fast.
  const earlySq = goertzelMagSq(samples, coreStart - 160, dominantBin * freqScale);
  const lateSq = goertzelMagSq(samples, coreStart + 160, dominantBin * freqScale);
  const magEarly = Math.sqrt(Math.max(0, earlySq));
  const magLate = Math.sqrt(Math.max(0, lateSq));
  const err = (magLate - magEarly) / (magLate + magEarly + 1e-9);
  const deltaSamples = Math.max(-24, Math.min(24, 420 * err));

  dll.symStart += dll.symStride + 0.45 * deltaSamples;
  dll.symStride = Math.max(
    MODEM_SYMBOL_SAMPLES * 0.992,
    Math.min(MODEM_SYMBOL_SAMPLES * 1.008, dll.symStride + 0.12 * deltaSamples),
  );

  return symValue;
}

/**
 * Demodulates a 48 kHz Float32 PCM buffer back into verified `PorchWirePacket` bytes.
 */
export function decodeAudioToPacket(
  samples: Float32Array,
  onProgress?: (progress: AcousticRxProgress) => void,
): AcousticDecodeResult {
  onProgress?.({
    phase: "listening",
    message: "Listening for radio/sound signal…",
    bytesReceived: 0,
    bytesExpected: 0,
    errorsCorrected: 0,
  });

  const chirpStart = findChirpStartSample(samples);
  if (chirpStart === null) {
    return { ok: false, reason: "No acoustic chirp preamble detected" };
  }

  const barkerStart = lockBarkerTiming(samples, chirpStart + MODEM_CHIRP_SAMPLES);
  onProgress?.({
    phase: "chirp_locked",
    message: "Chirp locked · reading header",
    bytesReceived: 0,
    bytesExpected: 0,
    errorsCorrected: 0,
  });

  const dll: DllSymbolReader = {
    symStart: barkerStart + BARKER_TOTAL_SAMPLES,
    symStride: MODEM_SYMBOL_SAMPLES,
  };

  const headerNibbles: number[] = [];
  for (let i = 0; i < MINI_HEADER_SYMBOLS; i += 1) {
    const sym = readSymbolWithDll(samples, dll, "radio_safe");
    if (sym === null) {
      return { ok: false, reason: "Audio ended before mini-header completed" };
    }
    headerNibbles.push(sym);
  }

  const whitenedHeader = nibblesToBytes(headerNibbles);
  const rawRsHeader = whitenBytes(whitenedHeader);
  const headerDecoded = decodeBlock(rawRsHeader, RS_MINI_HEADER_PARITY_LEN);
  if (!headerDecoded.ok) {
    return {
      ok: false,
      reason: "Couldn't read the start of the sound — move phones closer and try again.",
    };
  }

  const hdr = headerDecoded.data;
  if (hdr[0] !== MINI_HEADER_MAGIC) {
    return {
      ok: false,
      reason: "Sound signal header didn't match — ask the sender to play it again.",
    };
  }
  const profile = idToProfile(hdr[1]);
  if (!profile) {
    return { ok: false, reason: `Unknown acoustic profile id 0x${hdr[1].toString(16)}` };
  }
  const packetLen = (hdr[2] << 8) | hdr[3];
  if (packetLen < 1 || packetLen > 65535) {
    return { ok: false, reason: `Invalid acoustic packet length ${packetLen}` };
  }

  const rsPayloadLen = rsEncodedLength(packetLen, RS_DEFAULT_PARITY_LEN);
  const expectedSyms =
    profile === "room_fast" ? Math.ceil((rsPayloadLen * 8) / 6) : rsPayloadLen * 2;
  const payloadSyms: number[] = [];
  const reportInterval = Math.max(8, Math.floor(expectedSyms / 8));

  for (let i = 0; i < expectedSyms; i += 1) {
    const sym = readSymbolWithDll(samples, dll, profile);
    if (sym === null) {
      return {
        ok: false,
        reason: `Audio truncated at symbol ${i}/${expectedSyms}`,
      };
    }
    payloadSyms.push(sym);
    if ((i + 1) % reportInterval === 0 || i + 1 === expectedSyms) {
      const approxBytes = Math.min(
        packetLen,
        Math.round(((i + 1) / expectedSyms) * packetLen),
      );
      onProgress?.({
        phase: "receiving",
        message: `Receiving ${approxBytes} / ${packetLen} bytes…`,
        bytesReceived: approxBytes,
        bytesExpected: packetLen,
        errorsCorrected: headerDecoded.errorsCorrected,
      });
    }
  }

  const whitenedPayload =
    profile === "room_fast"
      ? sixBitSymbolsToBytes(payloadSyms, rsPayloadLen)
      : nibblesToBytes(payloadSyms);
  const rsPayload = whitenBytes(whitenedPayload);
  const payloadDecoded = rsDecode(rsPayload, RS_DEFAULT_PARITY_LEN);
  if (!payloadDecoded.ok) {
    return {
      ok: false,
      reason: "Too much noise to read the sound — move closer or switch to picture.",
    };
  }

  const totalFixed = headerDecoded.errorsCorrected + payloadDecoded.errorsCorrected;
  onProgress?.({
    phase: "verified",
    message:
      totalFixed > 0
        ? "Cleaned up background noise · checking signature…"
        : "Received cleanly · checking signature…",
    bytesReceived: packetLen,
    bytesExpected: packetLen,
    errorsCorrected: totalFixed,
  });

  return {
    ok: true,
    packetBytes: payloadDecoded.data,
    profile,
    headerErrorsFixed: headerDecoded.errorsCorrected,
    payloadErrorsFixed: payloadDecoded.errorsCorrected,
    rawByteMismatches: totalFixed,
    chirpStartSample: chirpStart,
    barkerStartSample: barkerStart,
  };
}

/**
 * Incremental streaming decoder fed from `AudioWorklet` / `AVAudioEngine` chunks.
 * Caps ring buffer at 45 seconds of 48 kHz mono audio and avoids re-scanning empty silence.
 */
export class AcousticStreamDecoder {
  private buffer: Float32Array = new Float32Array(0);
  private readonly maxSamples = MODEM_FS * 45;
  private cachedChirpStart: number | null = null;
  private cachedHeader:
    | {
        profile: AcousticProfile;
        packetLen: number;
        headerErrorsFixed: number;
        barkerStart: number;
        payloadSymStart: number;
        payloadSymStride: number;
        expectedTotalSamples: number;
      }
    | null = null;

  reset(): void {
    this.buffer = new Float32Array(0);
    this.cachedChirpStart = null;
    this.cachedHeader = null;
  }

  pushSamples(
    chunk: Float32Array,
    onProgress?: (progress: AcousticRxProgress) => void,
  ): AcousticDecodeResult | null {
    const merged = new Float32Array(this.buffer.length + chunk.length);
    merged.set(this.buffer, 0);
    merged.set(chunk, this.buffer.length);

    if (merged.length > this.maxSamples) {
      const trim = merged.length - this.maxSamples;
      this.buffer = merged.slice(trim);
      if (this.cachedChirpStart !== null) {
        this.cachedChirpStart -= trim;
        if (this.cachedChirpStart < 0) {
          this.cachedChirpStart = null;
          this.cachedHeader = null;
        }
      }
    } else {
      this.buffer = merged;
    }

    if (this.cachedChirpStart === null) {
      if (this.buffer.length < MODEM_CHIRP_SAMPLES + 128) {
        onProgress?.({
          phase: "listening",
          message: "Listening for radio/sound signal…",
          bytesReceived: 0,
          bytesExpected: 0,
          errorsCorrected: 0,
        });
        return null;
      }
      const found = findChirpStartSample(this.buffer);
      if (found === null) {
        // Keep last 1.0s of audio to avoid missing chirp boundary on next chunk
        const keep = MODEM_FS;
        if (this.buffer.length > keep) {
          this.buffer = this.buffer.slice(this.buffer.length - keep);
        }
        onProgress?.({
          phase: "listening",
          message: "Listening for radio/sound signal…",
          bytesReceived: 0,
          bytesExpected: 0,
          errorsCorrected: 0,
        });
        return null;
      }
      this.cachedChirpStart = found;
      onProgress?.({
        phase: "chirp_locked",
        message: "Chirp locked · reading header",
        bytesReceived: 0,
        bytesExpected: 0,
        errorsCorrected: 0,
      });
    }

    if (this.cachedHeader === null) {
      const headerReadySamples =
        this.cachedChirpStart +
        MODEM_CHIRP_SAMPLES +
        BARKER_TOTAL_SAMPLES +
        MINI_HEADER_SYMBOLS * MODEM_SYMBOL_SAMPLES +
        768;
      if (this.buffer.length < headerReadySamples) {
        return null;
      }
      const barkerStart = lockBarkerTiming(
        this.buffer,
        this.cachedChirpStart + MODEM_CHIRP_SAMPLES,
      );
      const dll: DllSymbolReader = {
        symStart: barkerStart + BARKER_TOTAL_SAMPLES,
        symStride: MODEM_SYMBOL_SAMPLES,
      };
      const headerNibbles: number[] = [];
      for (let i = 0; i < MINI_HEADER_SYMBOLS; i += 1) {
        const sym = readSymbolWithDll(this.buffer, dll, "radio_safe");
        if (sym === null) return null;
        headerNibbles.push(sym);
      }
      const rawRsHeader = whitenBytes(nibblesToBytes(headerNibbles));
      const hdrRes = decodeBlock(rawRsHeader, RS_MINI_HEADER_PARITY_LEN);
      if (!hdrRes.ok || hdrRes.data[0] !== MINI_HEADER_MAGIC) {
        // False chirp trigger; advance past and reset
        this.reset();
        return null;
      }
      const profile = idToProfile(hdrRes.data[1]);
      const packetLen = (hdrRes.data[2] << 8) | hdrRes.data[3];
      if (!profile || packetLen < 1) {
        this.reset();
        return null;
      }

      const rsPayloadLen = rsEncodedLength(packetLen, RS_DEFAULT_PARITY_LEN);
      const expectedSyms =
        profile === "room_fast" ? Math.ceil((rsPayloadLen * 8) / 6) : rsPayloadLen * 2;
      const expectedTotalSamples = Math.ceil(dll.symStart + expectedSyms * dll.symStride + 256);

      this.cachedHeader = {
        profile,
        packetLen,
        headerErrorsFixed: hdrRes.errorsCorrected,
        barkerStart,
        payloadSymStart: dll.symStart,
        payloadSymStride: dll.symStride,
        expectedTotalSamples,
      };
    }

    if (this.buffer.length < this.cachedHeader.expectedTotalSamples) {
      const elapsed = Math.max(0, this.buffer.length - this.cachedHeader.payloadSymStart);
      const totalSpan = Math.max(
        1,
        this.cachedHeader.expectedTotalSamples - this.cachedHeader.payloadSymStart,
      );
      const bytesReceived = Math.min(
        this.cachedHeader.packetLen,
        Math.round((elapsed / totalSpan) * this.cachedHeader.packetLen),
      );
      onProgress?.({
        phase: "receiving",
        message: `Receiving ${bytesReceived} / ${this.cachedHeader.packetLen} bytes…`,
        bytesReceived,
        bytesExpected: this.cachedHeader.packetLen,
        errorsCorrected: this.cachedHeader.headerErrorsFixed,
      });
      return null;
    }

    const result = decodeAudioToPacket(this.buffer, onProgress);
    this.reset();
    return result;
  }
}
