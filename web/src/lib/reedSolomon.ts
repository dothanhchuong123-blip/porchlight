/**
 * Pure TypeScript Reed-Solomon FEC over GF(2^8) with primitive polynomial
 * p(x) = x^8 + x^4 + x^3 + x^2 + 1 (0x11D), primitive element alpha = 2,
 * and first consecutive root b_0 = 0 (alpha^0 = 1).
 */

export const RS_PRIMITIVE_POLY = 0x11d;
export const RS_DEFAULT_PARITY_LEN = 32;
export const RS_MINI_HEADER_PARITY_LEN = 12;
export const RS_MAX_BLOCK_LEN = 255;

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);

(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = x;
    EXP[i + 255] = x;
    LOG[x] = i;
    x <<= 1;
    if ((x & 0x100) !== 0) {
      x ^= RS_PRIMITIVE_POLY;
    }
  }
  EXP[510] = EXP[0];
  EXP[511] = EXP[1];
  LOG[0] = 0;
})();

export function gfExp(power: number): number {
  const mod = ((power % 255) + 255) % 255;
  return EXP[mod];
}

export function gfLog(value: number): number {
  if (value <= 0 || value > 255) {
    throw new RangeError(`GF(2^8) log undefined for ${value}`);
  }
  return LOG[value];
}

export function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

export function gfDiv(a: number, b: number): number {
  if (b === 0) {
    throw new RangeError("GF(2^8) division by zero");
  }
  if (a === 0) return 0;
  return EXP[(LOG[a] + 255 - LOG[b]) % 255];
}

export function gfInv(a: number): number {
  if (a === 0) {
    throw new RangeError("GF(2^8) inverse of zero");
  }
  return EXP[255 - LOG[a]];
}

export function gfPow(a: number, power: number): number {
  if (power === 0) return 1;
  if (a === 0) return 0;
  const mod = ((power % 255) + 255) % 255;
  return EXP[(LOG[a] * mod) % 255];
}

const GENERATOR_CACHE = new Map<number, Uint8Array>();

function validateParityLen(parityLen: number, requireEven: boolean = false): void {
  if (
    !Number.isInteger(parityLen) ||
    parityLen < 1 ||
    parityLen > 254 ||
    (requireEven && parityLen % 2 !== 0)
  ) {
    throw new RangeError(`Invalid Reed-Solomon parityLen: ${parityLen}`);
  }
}

/**
 * Generator polynomial g(x) = prod_{i=0}^{parityLen-1} (x - alpha^i), stored big-degree-first
 * so g[0] = 1 (x^parityLen) and g[parityLen] is the constant term.
 */
export function rsGeneratorPoly(parityLen: number = RS_DEFAULT_PARITY_LEN): Uint8Array {
  validateParityLen(parityLen);
  const cached = GENERATOR_CACHE.get(parityLen);
  if (cached) return cached;

  let poly = new Uint8Array([1]);
  for (let i = 0; i < parityLen; i += 1) {
    const root = EXP[i];
    const next = new Uint8Array(poly.length + 1);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }

  GENERATOR_CACHE.set(parityLen, poly);
  return poly;
}

/**
 * Systematic RS(k + parityLen, k) block encoder.
 * Output layout: data || parity, where k + parityLen <= 255.
 */
export function encodeBlock(
  data: Uint8Array,
  parityLen: number = RS_DEFAULT_PARITY_LEN,
): Uint8Array {
  validateParityLen(parityLen);
  if (data.length < 1 || data.length + parityLen > RS_MAX_BLOCK_LEN) {
    throw new RangeError(
      `Invalid RS block data length ${data.length} with parityLen ${parityLen}`,
    );
  }

  const gen = rsGeneratorPoly(parityLen);
  const out = new Uint8Array(data.length + parityLen);
  out.set(data, 0);

  for (let i = 0; i < data.length; i += 1) {
    const coef = out[i];
    if (coef === 0) continue;
    for (let j = 1; j < gen.length; j += 1) {
      out[i + j] ^= gfMul(gen[j], coef);
    }
  }

  // Restore systematic message bytes in front of the computed parity remainder.
  out.set(data, 0);
  return out;
}

export type RsDecodeResult =
  | { ok: true; data: Uint8Array; errorsCorrected: number }
  | { ok: false; reason: string };

function computeSyndromes(codeword: Uint8Array, parityLen: number): Uint8Array {
  const syndromes = new Uint8Array(parityLen);
  for (let j = 0; j < parityLen; j += 1) {
    const alphaJ = EXP[j];
    let acc = 0;
    for (let i = 0; i < codeword.length; i += 1) {
      acc = gfMul(acc, alphaJ) ^ codeword[i];
    }
    syndromes[j] = acc;
  }
  return syndromes;
}

function evalLowDegreePoly(poly: Uint8Array, deg: number, x: number): number {
  let acc = 0;
  for (let i = deg; i >= 0; i -= 1) {
    acc = gfMul(acc, x) ^ poly[i];
  }
  return acc;
}

/**
 * Full algebraic RS(k + parityLen, k) decoder using Horner syndromes, Berlekamp-Massey,
 * shortened-code Chien search, Forney error evaluation, and post-correction syndrome check.
 */
export function decodeBlock(
  received: Uint8Array,
  parityLen: number = RS_DEFAULT_PARITY_LEN,
): RsDecodeResult {
  try {
    validateParityLen(parityLen, true);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "Invalid parity length" };
  }

  const n = received.length;
  const k = n - parityLen;
  if (k < 1 || n > RS_MAX_BLOCK_LEN) {
    return {
      ok: false,
      reason: `Invalid RS codeword length ${n} for parityLen ${parityLen}`,
    };
  }

  const syndromes = computeSyndromes(received, parityLen);
  let hasError = false;
  for (let i = 0; i < parityLen; i += 1) {
    if (syndromes[i] !== 0) {
      hasError = true;
      break;
    }
  }
  if (!hasError) {
    return { ok: true, data: received.slice(0, k), errorsCorrected: 0 };
  }

  // Berlekamp-Massey algorithm producing low-degree-first error locator Lambda(x).
  const lambda = new Uint8Array(parityLen + 1);
  let prevB = new Uint8Array(parityLen + 1);
  lambda[0] = 1;
  prevB[0] = 1;

  let l = 0;
  let m = 1;
  let b = 1;

  for (let iter = 0; iter < parityLen; iter += 1) {
    let discrepancy = syndromes[iter];
    for (let i = 1; i <= l; i += 1) {
      discrepancy ^= gfMul(lambda[i], syndromes[iter - i]);
    }
    if (discrepancy === 0) {
      m += 1;
      continue;
    }

    const temp = lambda.slice();
    const scale = gfDiv(discrepancy, b);
    for (let i = 0; i < prevB.length - m; i += 1) {
      if (prevB[i] !== 0) {
        lambda[i + m] ^= gfMul(scale, prevB[i]);
      }
    }

    if (2 * l <= iter) {
      l = iter + 1 - l;
      prevB = temp;
      b = discrepancy;
      m = 1;
    } else {
      m += 1;
    }
  }

  let deg = 0;
  for (let i = parityLen; i >= 0; i -= 1) {
    if (lambda[i] !== 0) {
      deg = i;
      break;
    }
  }

  const maxErrors = parityLen / 2;
  if (deg === 0 || deg > maxErrors || deg !== l) {
    return { ok: false, reason: "Too many Reed-Solomon errors to correct" };
  }

  // Shortened-code Chien search: index idx has power p = n - 1 - idx.
  const errorIndices: number[] = [];
  const errorXInvs: number[] = [];
  const errorXLocs: number[] = [];

  for (let idx = 0; idx < n; idx += 1) {
    const p = n - 1 - idx;
    const xLoc = EXP[p % 255];
    const xInv = p % 255 === 0 ? 1 : EXP[255 - (p % 255)];
    if (evalLowDegreePoly(lambda, deg, xInv) === 0) {
      errorIndices.push(idx);
      errorXInvs.push(xInv);
      errorXLocs.push(xLoc);
    }
  }

  if (errorIndices.length !== deg) {
    return {
      ok: false,
      reason: `Reed-Solomon root mismatch (${errorIndices.length} vs degree ${deg})`,
    };
  }

  // Compute Omega(x) = S(x) * Lambda(x) mod x^parityLen.
  const omega = new Uint8Array(parityLen);
  for (let i = 0; i < parityLen; i += 1) {
    let acc = 0;
    const limit = Math.min(i, deg);
    for (let j = 0; j <= limit; j += 1) {
      acc ^= gfMul(syndromes[i - j], lambda[j]);
    }
    omega[i] = acc;
  }

  // Formal derivative Lambda'(x) in GF(2^8): keep odd-index terms shifted down by 1.
  const lambdaDeriv = new Uint8Array(deg);
  for (let i = 1; i <= deg; i += 2) {
    lambdaDeriv[i - 1] = lambda[i];
  }
  const derivDeg = Math.max(0, deg - 1);

  const corrected = received.slice();
  for (let e = 0; e < errorIndices.length; e += 1) {
    const idx = errorIndices[e];
    const xInv = errorXInvs[e];
    const xLoc = errorXLocs[e];

    const den = evalLowDegreePoly(lambdaDeriv, derivDeg, xInv);
    if (den === 0) {
      return { ok: false, reason: "Zero denominator in Forney algorithm" };
    }
    const num = evalLowDegreePoly(omega, parityLen - 1, xInv);
    const magnitude = gfDiv(gfMul(xLoc, num), den);
    if (magnitude === 0) {
      return { ok: false, reason: "Degenerate zero error magnitude" };
    }
    corrected[idx] ^= magnitude;
  }

  // Re-verify all syndromes are strictly zero after correction.
  const verify = computeSyndromes(corrected, parityLen);
  for (let i = 0; i < parityLen; i += 1) {
    if (verify[i] !== 0) {
      return { ok: false, reason: "Post-correction Reed-Solomon syndrome check failed" };
    }
  }

  return {
    ok: true,
    data: corrected.slice(0, k),
    errorsCorrected: errorIndices.length,
  };
}

/** Returns exact multi-block RS encoded length for a payload of `dataLen` bytes. */
export function rsEncodedLength(
  dataLen: number,
  parityLen: number = RS_DEFAULT_PARITY_LEN,
): number {
  validateParityLen(parityLen);
  if (dataLen <= 0) return 0;
  const maxDataPerBlock = RS_MAX_BLOCK_LEN - parityLen;
  const blocks = Math.ceil(dataLen / maxDataPerBlock);
  return dataLen + blocks * parityLen;
}

/**
 * Multi-block Reed-Solomon encoder splitting payloads > (255 - parityLen) bytes into sequential blocks.
 */
export function rsEncode(
  bytes: Uint8Array,
  parityLen: number = RS_DEFAULT_PARITY_LEN,
): Uint8Array {
  validateParityLen(parityLen);
  if (bytes.length === 0) return new Uint8Array(0);

  const maxDataPerBlock = RS_MAX_BLOCK_LEN - parityLen;
  const out = new Uint8Array(rsEncodedLength(bytes.length, parityLen));
  let inOffset = 0;
  let outOffset = 0;

  while (inOffset < bytes.length) {
    const chunkLen = Math.min(maxDataPerBlock, bytes.length - inOffset);
    const block = encodeBlock(bytes.subarray(inOffset, inOffset + chunkLen), parityLen);
    out.set(block, outOffset);
    inOffset += chunkLen;
    outOffset += block.length;
  }

  return out;
}

/**
 * Multi-block Reed-Solomon decoder matching `rsEncode`.
 */
export function rsDecode(
  encoded: Uint8Array,
  parityLen: number = RS_DEFAULT_PARITY_LEN,
): RsDecodeResult {
  try {
    validateParityLen(parityLen);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "Invalid parity length" };
  }

  if (encoded.length === 0) {
    return { ok: false, reason: "Empty RS payload" };
  }

  const maxDataPerBlock = RS_MAX_BLOCK_LEN - parityLen;
  const maxBlockLen = RS_MAX_BLOCK_LEN;
  const chunks: Uint8Array[] = [];
  let totalErrors = 0;
  let offset = 0;

  while (offset < encoded.length) {
    const remaining = encoded.length - offset;
    const blockLen = Math.min(maxBlockLen, remaining);
    if (blockLen <= parityLen) {
      return { ok: false, reason: "Truncated Reed-Solomon block" };
    }
    const decoded = decodeBlock(encoded.subarray(offset, offset + blockLen), parityLen);
    if (!decoded.ok) {
      return decoded;
    }
    if (decoded.data.length > maxDataPerBlock) {
      return { ok: false, reason: "Invalid decoded block size" };
    }
    chunks.push(decoded.data);
    totalErrors += decoded.errorsCorrected;
    offset += blockLen;
  }

  const totalLen = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(totalLen);
  let writeOffset = 0;
  for (const chunk of chunks) {
    out.set(chunk, writeOffset);
    writeOffset += chunk.length;
  }
  return { ok: true, data: out, errorsCorrected: totalErrors };
}
