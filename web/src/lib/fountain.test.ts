import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import {
  FOUNTAIN_BLOCK_SIZE,
  FountainDecoder,
  FountainEncoder,
  Mulberry32,
  base45Decode,
  base45Encode,
  dropletBlockIndices,
} from "./fountain";
import { bytesToHex, hexToBytes } from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  if (!bytes) throw new Error(`Invalid hex: ${hex}`);
  return bytes;
}

describe("LT-Fountain codec & Base45", () => {
  it("matches shared-vectors Mulberry32, Base45, and droplet byte vectors exactly", () => {
    const rng = new Mulberry32(vectors.fountain.mulberry32Seed);
    const seq: number[] = [];
    for (let i = 0; i < vectors.fountain.mulberry32Outputs.length; i += 1) {
      seq.push(rng.nextUint32());
    }
    expect(seq).toEqual(vectors.fountain.mulberry32Outputs);

    for (const c of vectors.fountain.base45Cases) {
      const encoded = base45Encode(new TextEncoder().encode(c.text));
      expect(encoded).toBe(c.base45);
      expect(new TextDecoder().decode(base45Decode(encoded))).toBe(c.text);
    }

    const payload = fromHex(vectors.fountain.payloadHex);
    const enc = new FountainEncoder(payload, vectors.fountain.sessionId);
    expect(enc.k).toBe(vectors.fountain.k);
    expect(enc.totalBytes).toBe(vectors.fountain.totalBytes);

    for (const d of vectors.fountain.droplets) {
      expect(dropletBlockIndices(d.seed, enc.k)).toEqual(d.indices);
      const bytes = enc.dropletForSeed(d.seed);
      expect(bytesToHex(bytes)).toBe(d.dropletHex);
      expect(base45Encode(bytes)).toBe(d.base45);
      expect(bytes.length).toBe(194);
      expect(d.base45.length).toBe(291);
    }
  });

  it("recovers 100% of data under 45% random droplet loss + reordering across K = 1, 5, 18, 60", () => {
    const rng = new Mulberry32(0xf001_ba11);
    const blockCounts = [1, 5, 18, 60];

    for (const k of blockCounts) {
      const totalBytes = Math.max(42, k * FOUNTAIN_BLOCK_SIZE - 37);
      const payload = new Uint8Array(totalBytes);
      for (let i = 0; i < totalBytes; i += 1) {
        payload[i] = rng.nextUint32() & 0xff;
      }

      const encoder = new FountainEncoder(payload, 0x3000 + k);
      expect(encoder.k).toBe(k);

      // Generate enough droplets that after dropping 45% we still keep ~1.35*K + 6 droplets
      const keptCountTarget = Math.max(k + 4, Math.ceil(k * 1.35) + 4);
      const totalGenerated = Math.ceil(keptCountTarget / 0.55) + 12;
      const stream: string[] = [];
      for (let i = 0; i < totalGenerated; i += 1) {
        stream.push(encoder.nextDroplet().base45);
      }

      // Drop ~45% at random and Fisher-Yates shuffle the remaining frames
      const surviving: string[] = [];
      for (const frame of stream) {
        if (rng.nextFloat() >= 0.45) {
          surviving.push(frame);
        }
      }
      for (let i = surviving.length - 1; i > 0; i -= 1) {
        const j = rng.nextUint32() % (i + 1);
        const tmp = surviving[i];
        surviving[i] = surviving[j];
        surviving[j] = tmp;
      }

      const decoder = new FountainDecoder();
      let finalStatus = decoder.currentStatus();
      for (const frame of surviving) {
        finalStatus = decoder.addBase45Droplet(frame);
        if (finalStatus.complete) break;
      }

      expect(finalStatus.complete).toBe(true);
      if (finalStatus.complete) {
        expect(finalStatus.data).toEqual(payload);
      }
    }
  });
});
