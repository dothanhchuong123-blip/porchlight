import jsQR from "jsqr";
import { encodeBlock } from "./reedSolomon";

const ALPHANUMERIC_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";
const ALPHANUMERIC_MAP = (() => {
  const map = new Map<string, number>();
  for (let i = 0; i < ALPHANUMERIC_CHARS.length; i += 1) {
    map.set(ALPHANUMERIC_CHARS[i], i);
  }
  return map;
})();

interface QrVersionSpec {
  version: number;
  totalDataCW: number;
  ecPerBlock: number;
  g1Blocks: number;
  g1DataCW: number;
  g2Blocks: number;
  g2DataCW: number;
  align: readonly number[];
}

// ISO/IEC 18004 ECC Level L specs for Versions 1..15
const QR_VERSION_SPECS: readonly QrVersionSpec[] = [
  { version: 1, totalDataCW: 19, ecPerBlock: 7, g1Blocks: 1, g1DataCW: 19, g2Blocks: 0, g2DataCW: 0, align: [] },
  { version: 2, totalDataCW: 34, ecPerBlock: 10, g1Blocks: 1, g1DataCW: 34, g2Blocks: 0, g2DataCW: 0, align: [6, 18] },
  { version: 3, totalDataCW: 55, ecPerBlock: 15, g1Blocks: 1, g1DataCW: 55, g2Blocks: 0, g2DataCW: 0, align: [6, 22] },
  { version: 4, totalDataCW: 80, ecPerBlock: 20, g1Blocks: 1, g1DataCW: 80, g2Blocks: 0, g2DataCW: 0, align: [6, 26] },
  { version: 5, totalDataCW: 108, ecPerBlock: 26, g1Blocks: 1, g1DataCW: 108, g2Blocks: 0, g2DataCW: 0, align: [6, 30] },
  { version: 6, totalDataCW: 136, ecPerBlock: 18, g1Blocks: 2, g1DataCW: 68, g2Blocks: 0, g2DataCW: 0, align: [6, 34] },
  { version: 7, totalDataCW: 156, ecPerBlock: 20, g1Blocks: 2, g1DataCW: 78, g2Blocks: 0, g2DataCW: 0, align: [6, 22, 38] },
  { version: 8, totalDataCW: 194, ecPerBlock: 24, g1Blocks: 2, g1DataCW: 97, g2Blocks: 0, g2DataCW: 0, align: [6, 24, 42] },
  { version: 9, totalDataCW: 232, ecPerBlock: 30, g1Blocks: 2, g1DataCW: 116, g2Blocks: 0, g2DataCW: 0, align: [6, 26, 46] },
  { version: 10, totalDataCW: 274, ecPerBlock: 18, g1Blocks: 2, g1DataCW: 68, g2Blocks: 2, g2DataCW: 69, align: [6, 28, 50] },
  { version: 11, totalDataCW: 324, ecPerBlock: 20, g1Blocks: 4, g1DataCW: 81, g2Blocks: 0, g2DataCW: 0, align: [6, 30, 54] },
  { version: 12, totalDataCW: 370, ecPerBlock: 24, g1Blocks: 2, g1DataCW: 92, g2Blocks: 2, g2DataCW: 93, align: [6, 32, 58] },
  { version: 13, totalDataCW: 428, ecPerBlock: 26, g1Blocks: 4, g1DataCW: 107, g2Blocks: 0, g2DataCW: 0, align: [6, 34, 62] },
  { version: 14, totalDataCW: 461, ecPerBlock: 30, g1Blocks: 3, g1DataCW: 115, g2Blocks: 1, g2DataCW: 116, align: [6, 26, 46, 66] },
  { version: 15, totalDataCW: 523, ecPerBlock: 22, g1Blocks: 5, g1DataCW: 87, g2Blocks: 1, g2DataCW: 88, align: [6, 26, 48, 70] },
];

export interface QrMatrix {
  version: number;
  size: number;
  modules: Uint8Array; // row-major size*size, 1 = dark, 0 = light
}

function pushBits(bits: number[], value: number, count: number): void {
  for (let i = count - 1; i >= 0; i -= 1) {
    bits.push((value >>> i) & 1);
  }
}

function buildAlphanumericDataCodewords(text: string, spec: QrVersionSpec): Uint8Array {
  const bits: number[] = [];
  const countBits = spec.version <= 9 ? 9 : 11;
  pushBits(bits, 0b0010, 4);
  pushBits(bits, text.length, countBits);

  let i = 0;
  while (i + 1 < text.length) {
    const a = ALPHANUMERIC_MAP.get(text[i]);
    const b = ALPHANUMERIC_MAP.get(text[i + 1]);
    if (a === undefined || b === undefined) {
      throw new Error(`Unsupported QR alphanumeric character in "${text.slice(i, i + 2)}"`);
    }
    pushBits(bits, a * 45 + b, 11);
    i += 2;
  }
  if (i < text.length) {
    const a = ALPHANUMERIC_MAP.get(text[i]);
    if (a === undefined) {
      throw new Error(`Unsupported QR alphanumeric character "${text[i]}"`);
    }
    pushBits(bits, a, 6);
  }

  const maxBits = spec.totalDataCW * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let t = 0; t < term; t += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(spec.totalDataCW);
  let byteIdx = 0;
  for (let b = 0; b < bits.length; b += 8) {
    let val = 0;
    for (let k = 0; k < 8; k += 1) {
      val = (val << 1) | bits[b + k];
    }
    out[byteIdx] = val;
    byteIdx += 1;
  }

  let padToggle = 0;
  while (byteIdx < spec.totalDataCW) {
    out[byteIdx] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
    byteIdx += 1;
  }
  return out;
}

function interleaveCodewords(dataCW: Uint8Array, spec: QrVersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const block = dataCW.subarray(offset, offset + spec.g1DataCW);
    dataBlocks.push(block);
    ecBlocks.push(encodeBlock(block, spec.ecPerBlock).subarray(block.length));
    offset += spec.g1DataCW;
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const block = dataCW.subarray(offset, offset + spec.g2DataCW);
    dataBlocks.push(block);
    ecBlocks.push(encodeBlock(block, spec.ecPerBlock).subarray(block.length));
    offset += spec.g2DataCW;
  }

  const totalBlocks = spec.g1Blocks + spec.g2Blocks;
  const totalBytes = spec.totalDataCW + totalBlocks * spec.ecPerBlock;
  const out = new Uint8Array(totalBytes);
  let writeIdx = 0;

  const maxDataLen = Math.max(spec.g1DataCW, spec.g2DataCW);
  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      if (col < dataBlocks[b].length) {
        out[writeIdx] = dataBlocks[b][col];
        writeIdx += 1;
      }
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col += 1) {
    for (let b = 0; b < totalBlocks; b += 1) {
      out[writeIdx] = ecBlocks[b][col];
      writeIdx += 1;
    }
  }
  return out;
}

function bchFormatBits(maskPattern: number): number {
  const data = (0b01 << 3) | (maskPattern & 0x07); // ECC L = 01
  let d = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((d & (1 << (i + 10))) !== 0) {
      d ^= 0x537 << i;
    }
  }
  return ((data << 10) | d) ^ 0x5412;
}

function bchVersionBits(version: number): number {
  let d = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((d & (1 << (i + 12))) !== 0) {
      d ^= 0x1f25 << i;
    }
  }
  return (version << 12) | d;
}

function drawFinderPattern(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  topRow: number,
  leftCol: number,
): void {
  for (let dr = -1; dr <= 7; dr += 1) {
    for (let dc = -1; dc <= 7; dc += 1) {
      const r = topRow + dr;
      const c = leftCol + dc;
      if (r < 0 || r >= size || c < 0 || c >= size) continue;
      const inOuter = dr === 0 || dr === 6 || dc === 0 || dc === 6;
      const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
      const isSep = dr === -1 || dr === 7 || dc === -1 || dc === 7;
      const dark = !isSep && (inOuter || inCore);
      modules[r * size + c] = dark ? 1 : 0;
      isFunction[r * size + c] = 1;
    }
  }
}

function drawAlignmentPattern(
  modules: Uint8Array,
  isFunction: Uint8Array,
  size: number,
  centerR: number,
  centerC: number,
): void {
  for (let dr = -2; dr <= 2; dr += 1) {
    for (let dc = -2; dc <= 2; dc += 1) {
      const r = centerR + dr;
      const c = centerC + dc;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r * size + c] = dist === 0 || dist === 2 ? 1 : 0;
      isFunction[r * size + c] = 1;
    }
  }
}

function applyMaskPredicate(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function writeFormatModules(modules: Uint8Array, size: number, mask: number): void {
  const fmt = bchFormatBits(mask);
  const topLeftRowCols = [0, 1, 2, 3, 4, 5, 7, 8];
  for (let i = 0; i < 8; i += 1) {
    const bit = (fmt >>> (14 - i)) & 1;
    modules[8 * size + topLeftRowCols[i]] = bit;
  }
  const topLeftColRows = [7, 5, 4, 3, 2, 1, 0];
  for (let i = 0; i < 7; i += 1) {
    const bit = (fmt >>> (6 - i)) & 1;
    modules[topLeftColRows[i] * size + 8] = bit;
  }

  for (let i = 0; i < 7; i += 1) {
    const bit = (fmt >>> (14 - i)) & 1;
    modules[(size - 1 - i) * size + 8] = bit;
  }
  modules[(size - 8) * size + 8] = 1; // Dark module
  for (let i = 0; i < 8; i += 1) {
    const bit = (fmt >>> (7 - i)) & 1;
    modules[8 * size + (size - 8 + i)] = bit;
  }
}

function penaltyScore(modules: Uint8Array, size: number): number {
  let score = 0;

  // Rule 1: 5+ adjacent same-color modules in rows/columns
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      const v = modules[r * size + c];
      if (v === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = modules[c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      const v = modules[r * size + c];
      if (v === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }

  // Rule 2: 2x2 same-color blocks
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const v = modules[r * size + c];
      if (
        v === modules[r * size + c + 1] &&
        v === modules[(r + 1) * size + c] &&
        v === modules[(r + 1) * size + c + 1]
      ) {
        score += 3;
      }
    }
  }

  // Rule 4: dark module balance
  let darkCount = 0;
  for (let i = 0; i < modules.length; i += 1) {
    darkCount += modules[i];
  }
  const pct = (darkCount * 100) / (size * size);
  const diff5 = Math.floor(Math.abs(pct - 50) / 5);
  score += diff5 * 10;

  return score;
}

export interface EncodeQrOptions {
  minVersion?: number;
}

/**
 * Pure TypeScript ISO/IEC 18004 QR Alphanumeric encoder (ECC Level L, Versions 1..15).
 * Encodes 291-char Base45 droplets cleanly (Version 9 53x53 auto-fit or Version 11 61x61 if requested).
 */
export function encodeQrAlphanumeric(text: string, opts?: EncodeQrOptions): QrMatrix {
  if (text.length === 0) {
    throw new RangeError("Cannot encode empty QR payload");
  }

  const minVersion = opts?.minVersion ?? 1;
  let selectedSpec: QrVersionSpec | null = null;
  for (const spec of QR_VERSION_SPECS) {
    if (spec.version < minVersion) continue;
    const countBits = spec.version <= 9 ? 9 : 11;
    const neededBits =
      4 + countBits + Math.floor(text.length / 2) * 11 + (text.length % 2 === 1 ? 6 : 0);
    if (neededBits <= spec.totalDataCW * 8) {
      selectedSpec = spec;
      break;
    }
  }

  if (!selectedSpec) {
    throw new RangeError(`Text length ${text.length} exceeds Version 15 Alphanumeric L capacity`);
  }

  const dataCW = buildAlphanumericDataCodewords(text, selectedSpec);
  const codewords = interleaveCodewords(dataCW, selectedSpec);
  const size = selectedSpec.version * 4 + 17;
  const baseModules = new Uint8Array(size * size);
  const isFunction = new Uint8Array(size * size);

  // Finder patterns + separators
  drawFinderPattern(baseModules, isFunction, size, 0, 0);
  drawFinderPattern(baseModules, isFunction, size, 0, size - 7);
  drawFinderPattern(baseModules, isFunction, size, size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0 ? 1 : 0;
    baseModules[6 * size + i] = dark;
    isFunction[6 * size + i] = 1;
    baseModules[i * size + 6] = dark;
    isFunction[i * size + 6] = 1;
  }

  // Alignment patterns
  const align = selectedSpec.align;
  for (let i = 0; i < align.length; i += 1) {
    for (let j = 0; j < align.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0) ||
        (i === 0 && j === align.length - 1) ||
        (i === align.length - 1 && j === 0);
      if (!isCorner) {
        drawAlignmentPattern(baseModules, isFunction, size, align[i], align[j]);
      }
    }
  }

  // Reserve format info + dark module
  for (let i = 0; i <= 8; i += 1) {
    isFunction[8 * size + i] = 1;
    isFunction[i * size + 8] = 1;
    if (i < 8) {
      isFunction[(size - 1 - i) * size + 8] = 1;
      isFunction[8 * size + (size - 8 + i)] = 1;
    }
  }
  baseModules[(size - 8) * size + 8] = 1;
  isFunction[(size - 8) * size + 8] = 1;

  // Version info for V >= 7
  if (selectedSpec.version >= 7) {
    const verBits = bchVersionBits(selectedSpec.version);
    for (let i = 0; i < 18; i += 1) {
      const bit = (verBits >>> i) & 1;
      const a = Math.floor(i / 3);
      const b = i % 3;
      baseModules[(size - 11 + b) * size + a] = bit;
      isFunction[(size - 11 + b) * size + a] = 1;
      baseModules[a * size + (size - 11 + b)] = bit;
      isFunction[a * size + (size - 11 + b)] = 1;
    }
  }

  // Place interleaved codeword bits in zigzag scan
  let bitIdx = 0;
  const totalCodewordBits = codewords.length * 8;
  let upward = true;
  for (let rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
    if (rightCol === 6) rightCol = 5;
    for (let step = 0; step < size; step += 1) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc += 1) {
        const c = rightCol - dc;
        if (isFunction[r * size + c] === 0) {
          let bit = 0;
          if (bitIdx < totalCodewordBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx += 1;
          }
          baseModules[r * size + c] = bit;
        }
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 masks and pick lowest ISO penalty
  let bestMask = 0;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestModules = baseModules;

  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = baseModules.slice();
    for (let r = 0; r < size; r += 1) {
      for (let c = 0; c < size; c += 1) {
        if (isFunction[r * size + c] === 0 && applyMaskPredicate(mask, r, c)) {
          candidate[r * size + c] ^= 1;
        }
      }
    }
    writeFormatModules(candidate, size, mask);
    const score = penaltyScore(candidate, size);
    if (score < bestScore) {
      bestScore = score;
      bestMask = mask;
      bestModules = candidate;
    }
  }

  void bestMask;
  return {
    version: selectedSpec.version,
    size,
    modules: bestModules,
  };
}

export interface RenderQrOptions {
  darkColor?: string;
  lightColor?: string;
  quietZoneModules?: number;
  modulePx?: number;
}

/**
 * Renders a `QrMatrix` crisply to an HTMLCanvasElement using Porchlight ink `#1a1814`
 * on warm paper `#f6f2ea` with zero blur or glow.
 */
export function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  matrix: QrMatrix,
  opts?: RenderQrOptions,
): void {
  const darkColor = opts?.darkColor ?? "#1a1814";
  const lightColor = opts?.lightColor ?? "#f6f2ea";
  const quiet = opts?.quietZoneModules ?? 4;
  const modulePx = opts?.modulePx ?? 4;

  const totalModules = matrix.size + quiet * 2;
  const dim = totalModules * modulePx;
  if (canvas.width !== dim || canvas.height !== dim) {
    canvas.width = dim;
    canvas.height = dim;
  }

  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = lightColor;
  ctx.fillRect(0, 0, dim, dim);

  ctx.fillStyle = darkColor;
  for (let r = 0; r < matrix.size; r += 1) {
    for (let c = 0; c < matrix.size; c += 1) {
      if (matrix.modules[r * matrix.size + c] === 1) {
        ctx.fillRect((c + quiet) * modulePx, (r + quiet) * modulePx, modulePx, modulePx);
      }
    }
  }
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorLike;
}

export function isNativeBarcodeDetectorAvailable(): boolean {
  return typeof globalThis !== "undefined" && "BarcodeDetector" in globalThis;
}

export function isCameraQrScanningAvailable(): boolean {
  return typeof navigator !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia);
}

/**
 * Pure-JS fallback QR decoder using `jsqr` so camera scanning works in browsers
 * without `window.BarcodeDetector` (Safari, Firefox, Windows/Linux Chrome).
 */
export function decodeQrFromRgba(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;
  const decoded = jsQR(data, width, height, { inversionAttempts: "dontInvert" });
  return decoded?.data ?? null;
}

export function createQrCameraScanner(
  videoEl: HTMLVideoElement,
  onCode: (rawValue: string) => void,
  onError?: (message: string) => void,
): { stop: () => void } {
  let stopped = false;
  let stream: MediaStream | null = null;
  let rafId = 0;
  let lastScanMs = 0;
  let offscreenCanvas: HTMLCanvasElement | null = null;
  let offscreenCtx: CanvasRenderingContext2D | null = null;

  const stop = () => {
    stopped = true;
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      stream = null;
    }
    offscreenCtx = null;
    offscreenCanvas = null;
  };

  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    onError?.("Camera access is unavailable in this browser.");
    return { stop };
  }

  const Ctor = (globalThis as unknown as { BarcodeDetector?: BarcodeDetectorConstructorLike })
    .BarcodeDetector;
  const detector = Ctor ? new Ctor({ formats: ["qr_code"] }) : null;

  void navigator.mediaDevices
    .getUserMedia({ video: { facingMode: "environment" }, audio: false })
    .then(async (mediaStream) => {
      if (stopped) {
        for (const t of mediaStream.getTracks()) t.stop();
        return;
      }
      stream = mediaStream;
      videoEl.srcObject = mediaStream;
      await videoEl.play();

      const tick = async (now: number) => {
        if (stopped) return;
        const scanIntervalMs = detector ? 90 : 100;
        if (now - lastScanMs >= scanIntervalMs && videoEl.readyState >= 2) {
          lastScanMs = now;
          try {
            if (detector) {
              const barcodes = await detector.detect(videoEl);
              for (const item of barcodes) {
                if (item.rawValue) {
                  onCode(item.rawValue);
                }
              }
            } else {
              const vw = videoEl.videoWidth;
              const vh = videoEl.videoHeight;
              if (vw > 0 && vh > 0) {
                const maxDim = 720;
                const scale = Math.min(1, maxDim / Math.max(vw, vh));
                const cw = Math.max(1, Math.round(vw * scale));
                const ch = Math.max(1, Math.round(vh * scale));
                if (!offscreenCanvas) {
                  offscreenCanvas = document.createElement("canvas");
                  offscreenCtx = offscreenCanvas.getContext("2d", { willReadFrequently: true });
                }
                if (offscreenCanvas.width !== cw || offscreenCanvas.height !== ch) {
                  offscreenCanvas.width = cw;
                  offscreenCanvas.height = ch;
                }
                if (offscreenCtx) {
                  offscreenCtx.drawImage(videoEl, 0, 0, cw, ch);
                  const imageData = offscreenCtx.getImageData(0, 0, cw, ch);
                  const raw = decodeQrFromRgba(imageData.data, cw, ch);
                  if (raw) {
                    onCode(raw);
                  }
                }
              }
            }
          } catch {
            // Transient frame detect error; continue polling
          }
        }
        if (!stopped) {
          rafId = requestAnimationFrame((t) => {
            void tick(t);
          });
        }
      };

      rafId = requestAnimationFrame((t) => {
        void tick(t);
      });
    })
    .catch((err: unknown) => {
      onError?.(err instanceof Error ? err.message : "Unable to access camera");
    });

  return { stop };
}
