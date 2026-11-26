import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import { FountainEncoder } from "./fountain";
import { decodeQrFromRgba, encodeQrAlphanumeric, renderQrToCanvas } from "./qrBridge";
import { hexToBytes } from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  if (!bytes) throw new Error(`Invalid hex: ${hex}`);
  return bytes;
}

describe("qrBridge pure-TS ISO 18004 QR Alphanumeric encoder", () => {
  it("encodes 291-char Base45 LT-Fountain droplets cleanly (V9 auto-fit and V11 61x61)", () => {
    const payload = fromHex(vectors.fountain.payloadHex);
    const encoder = new FountainEncoder(payload, 0x1234);
    const droplet = encoder.nextDroplet();
    expect(droplet.base45.length).toBe(291);

    const autoMatrix = encodeQrAlphanumeric(droplet.base45);
    expect(autoMatrix.version).toBe(9);
    expect(autoMatrix.size).toBe(53);
    expect(autoMatrix.modules.length).toBe(53 * 53);

    const matrix = encodeQrAlphanumeric(droplet.base45, { minVersion: 11 });
    expect(matrix.version).toBe(11);
    expect(matrix.size).toBe(61);
    expect(matrix.modules.length).toBe(61 * 61);

    // Top-left 7x7 finder pattern outer ring & 3x3 core
    expect(matrix.modules[0]).toBe(1);
    expect(matrix.modules[6]).toBe(1);
    expect(matrix.modules[1 * 61 + 1]).toBe(0);
    expect(matrix.modules[3 * 61 + 3]).toBe(1);

    // Timing strip on row 6 alternates 1,0,1...
    for (let c = 8; c < 61 - 8; c += 1) {
      expect(matrix.modules[6 * 61 + c]).toBe(c % 2 === 0 ? 1 : 0);
    }

    // Mandatory dark module at (size - 8, 8)
    expect(matrix.modules[(61 - 8) * 61 + 8]).toBe(1);
  });

  it("renders Porchlight #1a1814 on #f6f2ea canvas cleanly", () => {
    const matrix = encodeQrAlphanumeric("BB8");
    expect(matrix.version).toBe(1);
    expect(matrix.size).toBe(21);

    const fillCalls: Array<{ color: string; x: number; y: number; w: number; h: number }> = [];
    let currentColor = "";
    const mockCtx = {
      imageSmoothingEnabled: true,
      set fillStyle(val: string) {
        currentColor = val;
      },
      get fillStyle() {
        return currentColor;
      },
      fillRect(x: number, y: number, w: number, h: number) {
        fillCalls.push({ color: currentColor, x, y, w, h });
      },
    };
    const fakeCanvas = {
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    renderQrToCanvas(fakeCanvas, matrix, { modulePx: 4, quietZoneModules: 4 });
    expect(fakeCanvas.width).toBe((21 + 8) * 4);
    expect(fakeCanvas.height).toBe((21 + 8) * 4);
    expect(fillCalls[0]).toEqual({ color: "#f6f2ea", x: 0, y: 0, w: 116, h: 116 });
    expect(fillCalls.some((c) => c.color === "#1a1814" && c.w === 4 && c.h === 4)).toBe(true);
  });

  it("rejects non-alphanumeric QR characters cleanly", () => {
    expect(() => encodeQrAlphanumeric("lowercase_invalid")).toThrow();
    expect(() => encodeQrAlphanumeric("")).toThrow();
  });

  it("decodes an encoded LT-Fountain QR matrix back via pure-JS decodeQrFromRgba fallback", () => {
    const payload = fromHex(vectors.fountain.payloadHex);
    const encoder = new FountainEncoder(payload, 0x1234);
    const droplet = encoder.nextDroplet();
    const matrix = encodeQrAlphanumeric(droplet.base45);

    const quiet = 4;
    const modulePx = 4;
    const dim = (matrix.size + quiet * 2) * modulePx;
    const rgba = new Uint8ClampedArray(dim * dim * 4);
    rgba.fill(255); // Light background (#ffffff)

    for (let r = 0; r < matrix.size; r += 1) {
      for (let c = 0; c < matrix.size; c += 1) {
        if (matrix.modules[r * matrix.size + c] !== 1) continue;
        const startY = (r + quiet) * modulePx;
        const startX = (c + quiet) * modulePx;
        for (let dy = 0; dy < modulePx; dy += 1) {
          for (let dx = 0; dx < modulePx; dx += 1) {
            const idx = ((startY + dy) * dim + (startX + dx)) * 4;
            rgba[idx] = 26;
            rgba[idx + 1] = 24;
            rgba[idx + 2] = 20;
            rgba[idx + 3] = 255;
          }
        }
      }
    }

    expect(decodeQrFromRgba(rgba, dim, dim)).toBe(droplet.base45);
  });
});
