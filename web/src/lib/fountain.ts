/**
 * Rateless Luby Transform (LT) Optical Fountain Codec + RFC 9285 Base45
 * with Hybrid Belief-Propagation Peeling + Bit-Packed GF(2) Gaussian Elimination.
 */

export const FOUNTAIN_BLOCK_SIZE = 180;
export const FOUNTAIN_DROPLET_HEADER_SIZE = 14;
export const FOUNTAIN_DROPLET_SIZE = FOUNTAIN_DROPLET_HEADER_SIZE + FOUNTAIN_BLOCK_SIZE; // 194 B
export const FOUNTAIN_MAGIC = [0x50, 0x46] as const; // "PF"
export const FOUNTAIN_SOLITON_C = 0.05;
export const FOUNTAIN_SOLITON_DELTA = 0.05;
export const FOUNTAIN_MAX_GAUSS_BLOCKS = 256;

const BASE45_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const BASE45_LOOKUP = (() => {
  const table = new Int16Array(128).fill(-1);
  for (let i = 0; i < BASE45_ALPHABET.length; i += 1) {
    table[BASE45_ALPHABET.charCodeAt(i)] = i;
  }
  return table;
})();

/**
 * Deterministic 32-bit Mulberry32 PRNG matching Swift `Mulberry32` bit-for-bit.
 */
export class Mulberry32 {
  private state: number;

  constructor(seed: number) {
    const u = seed >>> 0;
    this.state = u === 0 ? 1 : u;
  }

  nextUint32(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
    t = (t ^ (t + Math.imul(t ^ (t >>> 7), t | 61))) >>> 0;
    return (t ^ (t >>> 14)) >>> 0;
  }

  nextFloat(): number {
    return this.nextUint32() / 4294967296;
  }
}

/**
 * RFC 9285 Base45 encoder (produces 291 chars for a 194-byte droplet).
 */
export function base45Encode(bytes: Uint8Array): string {
  let out = "";
  let i = 0;
  while (i + 1 < bytes.length) {
    const val = (bytes[i] << 8) | bytes[i + 1];
    const c0 = val % 45;
    const val1 = Math.floor(val / 45);
    const c1 = val1 % 45;
    const c2 = Math.floor(val1 / 45);
    out += BASE45_ALPHABET[c0] + BASE45_ALPHABET[c1] + BASE45_ALPHABET[c2];
    i += 2;
  }
  if (i < bytes.length) {
    const val = bytes[i];
    const c0 = val % 45;
    const c1 = Math.floor(val / 45);
    out += BASE45_ALPHABET[c0] + BASE45_ALPHABET[c1];
  }
  return out;
}

/**
 * RFC 9285 Base45 decoder.
 */
export function base45Decode(text: string): Uint8Array {
  if (text.length % 3 === 1) {
    throw new Error("Invalid Base45 string length");
  }
  const vals: number[] = new Array(text.length);
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 128 || BASE45_LOOKUP[code] < 0) {
      throw new Error(`Invalid Base45 character at index ${i}`);
    }
    vals[i] = BASE45_LOOKUP[code];
  }

  const fullTriplets = Math.floor(vals.length / 3);
  const hasPair = vals.length % 3 === 2;
  const out = new Uint8Array(fullTriplets * 2 + (hasPair ? 1 : 0));
  let outIdx = 0;

  for (let i = 0; i + 2 < vals.length; i += 3) {
    const n = vals[i] + vals[i + 1] * 45 + vals[i + 2] * 2025;
    if (n > 65535) {
      throw new Error("Base45 triplet overflows uint16");
    }
    out[outIdx] = (n >>> 8) & 0xff;
    out[outIdx + 1] = n & 0xff;
    outIdx += 2;
  }
  if (hasPair) {
    const idx = fullTriplets * 3;
    const n = vals[idx] + vals[idx + 1] * 45;
    if (n > 255) {
      throw new Error("Base45 pair overflows uint8");
    }
    out[outIdx] = n & 0xff;
  }

  return out;
}

const SOLITON_CDF_CACHE = new Map<number, Float64Array>();

/**
 * Precomputes the Robust Soliton CDF over degrees 1..K (with c=0.05, delta=0.05).
 */
export function robustSolitonCdf(k: number): Float64Array {
  if (k < 1) {
    throw new RangeError(`Invalid block count K=${k}`);
  }
  const cached = SOLITON_CDF_CACHE.get(k);
  if (cached) return cached;

  const cdf = new Float64Array(k);
  if (k === 1) {
    cdf[0] = 1;
    SOLITON_CDF_CACHE.set(1, cdf);
    return cdf;
  }

  const c = FOUNTAIN_SOLITON_C;
  const delta = FOUNTAIN_SOLITON_DELTA;
  const r = c * Math.log(k / delta) * Math.sqrt(k);
  const sMax = Math.max(1, Math.min(k, Math.floor(k / r)));

  const weights = new Float64Array(k);
  let sum = 0;

  for (let d = 1; d <= k; d += 1) {
    const rho = d === 1 ? 1 / k : 1 / (d * (d - 1));
    let tau = 0;
    if (d < sMax) {
      tau = r / (d * k);
    } else if (d === sMax) {
      tau = (r * Math.max(0, Math.log(r / delta))) / k;
    }
    const w = rho + tau;
    weights[d - 1] = w;
    sum += w;
  }

  let running = 0;
  for (let i = 0; i < k; i += 1) {
    running += weights[i] / sum;
    cdf[i] = running;
  }
  cdf[k - 1] = 1;

  SOLITON_CDF_CACHE.set(k, cdf);
  return cdf;
}

/**
 * Deterministically maps `(seed, K)` to sorted unique source block indices in `0..K-1`.
 * Forces degree 1 whenever `(seed >>> 0) % 8 === 1` so tiny packets prime immediately.
 */
export function dropletBlockIndices(seed: number, k: number): number[] {
  if (k < 1) {
    throw new RangeError(`Invalid block count K=${k}`);
  }
  if (k === 1) return [0];

  const normalizedSeed = (seed >>> 0) || 1;
  const rng = new Mulberry32(normalizedSeed);
  const u = rng.nextFloat();

  let degree = 1;
  if (normalizedSeed % 8 !== 1) {
    const cdf = robustSolitonCdf(k);
    degree = k;
    for (let i = 0; i < k; i += 1) {
      if (u <= cdf[i]) {
        degree = i + 1;
        break;
      }
    }
  }

  const pool = new Int32Array(k);
  for (let i = 0; i < k; i += 1) {
    pool[i] = i;
  }
  const picked: number[] = new Array(degree);
  for (let i = 0; i < degree; i += 1) {
    const j = i + (rng.nextUint32() % (k - i));
    const tmp = pool[i];
    pool[i] = pool[j];
    pool[j] = tmp;
    picked[i] = pool[i];
  }

  picked.sort((a, b) => a - b);
  return picked;
}

export interface ParsedDroplet {
  sessionId: number;
  k: number;
  totalBytes: number;
  seed: number;
  xorBlock: Uint8Array;
}

export function serializeDroplet(droplet: ParsedDroplet): Uint8Array {
  if (droplet.xorBlock.length !== FOUNTAIN_BLOCK_SIZE) {
    throw new RangeError(`Droplet xorBlock must be ${FOUNTAIN_BLOCK_SIZE} bytes`);
  }
  const out = new Uint8Array(FOUNTAIN_DROPLET_SIZE);
  out[0] = FOUNTAIN_MAGIC[0];
  out[1] = FOUNTAIN_MAGIC[1];
  out[2] = (droplet.sessionId >>> 8) & 0xff;
  out[3] = droplet.sessionId & 0xff;
  out[4] = (droplet.k >>> 8) & 0xff;
  out[5] = droplet.k & 0xff;
  out[6] = (droplet.totalBytes >>> 24) & 0xff;
  out[7] = (droplet.totalBytes >>> 16) & 0xff;
  out[8] = (droplet.totalBytes >>> 8) & 0xff;
  out[9] = droplet.totalBytes & 0xff;
  const s = droplet.seed >>> 0;
  out[10] = (s >>> 24) & 0xff;
  out[11] = (s >>> 16) & 0xff;
  out[12] = (s >>> 8) & 0xff;
  out[13] = s & 0xff;
  out.set(droplet.xorBlock, FOUNTAIN_DROPLET_HEADER_SIZE);
  return out;
}

export function parseDroplet(bytes: Uint8Array): ParsedDroplet {
  if (bytes.length !== FOUNTAIN_DROPLET_SIZE) {
    throw new Error(`Invalid droplet byte length ${bytes.length}`);
  }
  if (bytes[0] !== FOUNTAIN_MAGIC[0] || bytes[1] !== FOUNTAIN_MAGIC[1]) {
    throw new Error("Invalid droplet magic header");
  }
  const sessionId = (bytes[2] << 8) | bytes[3];
  const k = (bytes[4] << 8) | bytes[5];
  const totalBytes =
    (((bytes[6] << 24) >>> 0) | (bytes[7] << 16) | (bytes[8] << 8) | bytes[9]) >>> 0;
  const seed =
    (((bytes[10] << 24) >>> 0) | (bytes[11] << 16) | (bytes[12] << 8) | bytes[13]) >>> 0;

  if (k < 1 || seed === 0) {
    throw new Error("Invalid droplet parameters");
  }
  if (totalBytes < (k - 1) * FOUNTAIN_BLOCK_SIZE + 1 || totalBytes > k * FOUNTAIN_BLOCK_SIZE) {
    throw new Error("Droplet totalBytes inconsistent with K");
  }

  return {
    sessionId,
    k,
    totalBytes,
    seed,
    xorBlock: bytes.slice(FOUNTAIN_DROPLET_HEADER_SIZE),
  };
}

export class FountainEncoder {
  readonly sessionId: number;
  readonly totalBytes: number;
  readonly k: number;
  private readonly blocks: Uint8Array[];
  private seq = 1;

  constructor(data: Uint8Array, sessionId: number = 0x1001) {
    if (data.length === 0) {
      throw new RangeError("Cannot fountain-encode empty payload");
    }
    this.sessionId = sessionId & 0xffff;
    this.totalBytes = data.length;
    this.k = Math.max(1, Math.ceil(data.length / FOUNTAIN_BLOCK_SIZE));
    this.blocks = new Array(this.k);

    for (let i = 0; i < this.k; i += 1) {
      const block = new Uint8Array(FOUNTAIN_BLOCK_SIZE);
      const start = i * FOUNTAIN_BLOCK_SIZE;
      const end = Math.min(data.length, start + FOUNTAIN_BLOCK_SIZE);
      block.set(data.subarray(start, end), 0);
      this.blocks[i] = block;
    }
  }

  dropletForSeed(seed: number): Uint8Array {
    const safeSeed = (seed >>> 0) || 1;
    const indices = dropletBlockIndices(safeSeed, this.k);
    const xorBlock = new Uint8Array(FOUNTAIN_BLOCK_SIZE);
    for (const idx of indices) {
      const block = this.blocks[idx];
      for (let j = 0; j < FOUNTAIN_BLOCK_SIZE; j += 1) {
        xorBlock[j] ^= block[j];
      }
    }
    return serializeDroplet({
      sessionId: this.sessionId,
      k: this.k,
      totalBytes: this.totalBytes,
      seed: safeSeed,
      xorBlock,
    });
  }

  nextDroplet(): { seed: number; bytes: Uint8Array; base45: string } {
    const seed = this.seq >>> 0;
    this.seq = this.seq === 0xffffffff ? 1 : this.seq + 1;
    const bytes = this.dropletForSeed(seed);
    return { seed, bytes, base45: base45Encode(bytes) };
  }
}

interface ActiveEquation {
  indices: Set<number>;
  data: Uint8Array;
}

export type FountainDecodeStatus =
  | {
      complete: false;
      sessionId: number | null;
      k: number;
      solvedCount: number;
      receivedDroplets: number;
    }
  | {
      complete: true;
      sessionId: number;
      k: number;
      solvedCount: number;
      receivedDroplets: number;
      data: Uint8Array;
      usedGaussianElimination: boolean;
    };

function xorBytesInto(target: Uint8Array, source: Uint8Array): void {
  for (let i = 0; i < FOUNTAIN_BLOCK_SIZE; i += 1) {
    target[i] ^= source[i];
  }
}

function packBytesToU32Words(bytes: Uint8Array): Uint32Array {
  const words = new Uint32Array(FOUNTAIN_BLOCK_SIZE / 4);
  for (let i = 0; i < words.length; i += 1) {
    const base = i * 4;
    words[i] =
      ((bytes[base] << 24) |
        (bytes[base + 1] << 16) |
        (bytes[base + 2] << 8) |
        bytes[base + 3]) >>>
      0;
  }
  return words;
}

function unpackU32WordsToBytes(words: Uint32Array): Uint8Array {
  const out = new Uint8Array(FOUNTAIN_BLOCK_SIZE);
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    const base = i * 4;
    out[base] = (w >>> 24) & 0xff;
    out[base + 1] = (w >>> 16) & 0xff;
    out[base + 2] = (w >>> 8) & 0xff;
    out[base + 3] = w & 0xff;
  }
  return out;
}

/**
 * Hybrid LT-Fountain decoder: Belief Propagation peeling + bit-packed GF(2) Gauss-Jordan fallback.
 */
export class FountainDecoder {
  private sessionId: number | null = null;
  private k = 0;
  private totalBytes = 0;
  private readonly seenSeeds = new Set<number>();
  private readonly solvedBlocks = new Map<number, Uint8Array>();
  private activeEquations: ActiveEquation[] = [];
  private assembledData: Uint8Array | null = null;
  private usedGaussian = false;

  get isComplete(): boolean {
    return this.assembledData !== null;
  }

  addBase45Droplet(encoded: string): FountainDecodeStatus {
    return this.addDroplet(base45Decode(encoded.trim()));
  }

  addDroplet(rawBytes: Uint8Array): FountainDecodeStatus {
    const droplet = parseDroplet(rawBytes);

    if (this.sessionId === null) {
      this.sessionId = droplet.sessionId;
      this.k = droplet.k;
      this.totalBytes = droplet.totalBytes;
    } else if (
      droplet.sessionId !== this.sessionId ||
      droplet.k !== this.k ||
      droplet.totalBytes !== this.totalBytes
    ) {
      // Ignore droplets belonging to a different optical session.
      return this.currentStatus();
    }

    if (this.assembledData !== null || this.seenSeeds.has(droplet.seed)) {
      return this.currentStatus();
    }
    this.seenSeeds.add(droplet.seed);

    const indices = dropletBlockIndices(droplet.seed, this.k);
    const remaining = new Set<number>();
    const data = droplet.xorBlock.slice();

    for (const idx of indices) {
      const solved = this.solvedBlocks.get(idx);
      if (solved) {
        xorBytesInto(data, solved);
      } else {
        remaining.add(idx);
      }
    }

    if (remaining.size === 1) {
      const [onlyIdx] = remaining;
      this.propagateSolved(onlyIdx, data);
    } else if (remaining.size > 1) {
      this.activeEquations.push({ indices: remaining, data });
    }

    if (
      this.solvedBlocks.size < this.k &&
      this.seenSeeds.size >= this.k &&
      this.k <= FOUNTAIN_MAX_GAUSS_BLOCKS
    ) {
      this.tryGaussianElimination();
    }

    if (this.solvedBlocks.size === this.k && this.assembledData === null) {
      this.assembleOutput();
    }

    return this.currentStatus();
  }

  private propagateSolved(initialIdx: number, initialData: Uint8Array): void {
    const queue: Array<{ idx: number; data: Uint8Array }> = [
      { idx: initialIdx, data: initialData },
    ];

    while (queue.length > 0) {
      const next = queue.shift();
      if (!next || this.solvedBlocks.has(next.idx)) continue;
      this.solvedBlocks.set(next.idx, next.data);

      const retained: ActiveEquation[] = [];
      for (const eq of this.activeEquations) {
        if (eq.indices.delete(next.idx)) {
          xorBytesInto(eq.data, next.data);
        }
        if (eq.indices.size === 1) {
          const [onlyIdx] = eq.indices;
          if (!this.solvedBlocks.has(onlyIdx)) {
            queue.push({ idx: onlyIdx, data: eq.data });
          }
        } else if (eq.indices.size > 1) {
          retained.push(eq);
        }
      }
      this.activeEquations = retained;
    }
  }

  private tryGaussianElimination(): void {
    const unknownCols: number[] = [];
    const colOfBlock = new Int32Array(this.k).fill(-1);
    for (let idx = 0; idx < this.k; idx += 1) {
      if (!this.solvedBlocks.has(idx)) {
        colOfBlock[idx] = unknownCols.length;
        unknownCols.push(idx);
      }
    }

    const m = unknownCols.length;
    if (m === 0 || this.activeEquations.length < m) return;

    const numMaskWords = Math.ceil(m / 32);
    const payloadWords = FOUNTAIN_BLOCK_SIZE / 4;
    const pivots: Array<{ mask: Uint32Array; payload: Uint32Array } | null> = new Array(m).fill(
      null,
    );
    let rank = 0;

    for (const eq of this.activeEquations) {
      const mask = new Uint32Array(numMaskWords);
      for (const idx of eq.indices) {
        const col = colOfBlock[idx];
        if (col >= 0) {
          mask[col >>> 5] |= 1 << (col & 31);
        }
      }
      const payload = packBytesToU32Words(eq.data);

      // Forward elimination against existing pivot rows.
      let pivotCol = -1;
      for (let w = 0; w < numMaskWords; w += 1) {
        while (mask[w] !== 0) {
          const lsb = mask[w] & -mask[w];
          const bit = 31 - Math.clz32(lsb);
          const col = (w << 5) + bit;
          const existing = pivots[col];
          if (existing) {
            for (let pw = w; pw < numMaskWords; pw += 1) {
              mask[pw] ^= existing.mask[pw];
            }
            for (let j = 0; j < payloadWords; j += 1) {
              payload[j] ^= existing.payload[j];
            }
          } else {
            pivotCol = col;
            break;
          }
        }
        if (pivotCol >= 0) break;
      }

      if (pivotCol >= 0) {
        pivots[pivotCol] = { mask, payload };
        rank += 1;
        if (rank === m) break;
      }
    }

    if (rank !== m) return;

    // Back-substitution from highest column to 0 yields identity mask per pivot.
    for (let c = m - 1; c >= 0; c -= 1) {
      const pivotC = pivots[c];
      if (!pivotC) return;
      const wordIdx = c >>> 5;
      const bitMask = 1 << (c & 31);
      for (let upper = 0; upper < c; upper += 1) {
        const rowUpper = pivots[upper];
        if (rowUpper && (rowUpper.mask[wordIdx] & bitMask) !== 0) {
          for (let pw = 0; pw < numMaskWords; pw += 1) {
            rowUpper.mask[pw] ^= pivotC.mask[pw];
          }
          for (let j = 0; j < payloadWords; j += 1) {
            rowUpper.payload[j] ^= pivotC.payload[j];
          }
        }
      }
    }

    for (let c = 0; c < m; c += 1) {
      const pivotC = pivots[c];
      if (pivotC) {
        this.solvedBlocks.set(unknownCols[c], unpackU32WordsToBytes(pivotC.payload));
      }
    }
    this.activeEquations = [];
    this.usedGaussian = true;
  }

  private assembleOutput(): void {
    const out = new Uint8Array(this.totalBytes);
    for (let i = 0; i < this.k; i += 1) {
      const block = this.solvedBlocks.get(i);
      if (!block) return;
      const start = i * FOUNTAIN_BLOCK_SIZE;
      const len = Math.min(FOUNTAIN_BLOCK_SIZE, this.totalBytes - start);
      out.set(block.subarray(0, len), start);
    }
    this.assembledData = out;
  }

  currentStatus(): FountainDecodeStatus {
    if (this.assembledData !== null && this.sessionId !== null) {
      return {
        complete: true,
        sessionId: this.sessionId,
        k: this.k,
        solvedCount: this.k,
        receivedDroplets: this.seenSeeds.size,
        data: this.assembledData,
        usedGaussianElimination: this.usedGaussian,
      };
    }
    return {
      complete: false,
      sessionId: this.sessionId,
      k: this.k,
      solvedCount: this.solvedBlocks.size,
      receivedDroplets: this.seenSeeds.size,
    };
  }
}
