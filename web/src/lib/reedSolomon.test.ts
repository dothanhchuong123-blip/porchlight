import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import { Mulberry32 } from "./fountain";
import {
  decodeBlock,
  encodeBlock,
  rsDecode,
  rsEncode,
} from "./reedSolomon";
import { bytesToHex, hexToBytes } from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  if (!bytes) throw new Error(`Invalid hex: ${hex}`);
  return bytes;
}

describe("reedSolomon GF(2^8)", () => {
  it("matches shared-vectors/zero-radio-vectors.json byte-for-byte", () => {
    for (const block of vectors.reedSolomon.blocks) {
      const data = fromHex(block.dataHex);
      const expectedEncoded = fromHex(block.encodedHex);
      const corrupted = fromHex(block.corruptedHex);

      const encoded = encodeBlock(data, block.parityLen);
      expect(bytesToHex(encoded)).toBe(block.encodedHex);
      expect(encoded.length).toBe(expectedEncoded.length);

      const cleanDecoded = decodeBlock(encoded, block.parityLen);
      expect(cleanDecoded).toEqual({
        ok: true,
        data,
        errorsCorrected: 0,
      });

      const repaired = decodeBlock(corrupted, block.parityLen);
      expect(repaired.ok).toBe(true);
      if (repaired.ok) {
        expect(bytesToHex(repaired.data)).toBe(block.dataHex);
        expect(repaired.errorsCorrected).toBe(block.expectedErrorsCorrected);
      }
    }
  });

  it("recovers 100% of random 1..16 byte corruptions across 200 fuzz iterations", () => {
    const rng = new Mulberry32(0xc0de_f00d);

    for (let iter = 0; iter < 200; iter += 1) {
      const dataLen = 20 + (iter % 180); // shortened and full blocks
      const data = new Uint8Array(dataLen);
      for (let i = 0; i < dataLen; i += 1) {
        data[i] = rng.nextUint32() & 0xff;
      }

      const encoded = encodeBlock(data, 32);
      const corrupted = encoded.slice();
      const numErrors = 1 + (iter % 16);

      const chosen = new Set<number>();
      while (chosen.size < numErrors) {
        chosen.add(rng.nextUint32() % encoded.length);
      }
      for (const pos of chosen) {
        const delta = 1 + (rng.nextUint32() % 255);
        corrupted[pos] ^= delta;
      }

      const decoded = decodeBlock(corrupted, 32);
      expect(decoded.ok).toBe(true);
      if (decoded.ok) {
        expect(decoded.errorsCorrected).toBe(numErrors);
        expect(decoded.data).toEqual(data);
      }
    }
  });

  it("cleanly rejects uncorrectable >= 17 byte corruptions without returning garbage", () => {
    const data = new Uint8Array(120);
    for (let i = 0; i < data.length; i += 1) {
      data[i] = (i * 11 + 3) & 0xff;
    }
    const encoded = encodeBlock(data, 32);

    const rng = new Mulberry32(0xdead_beef);
    let rejectedCount = 0;

    for (let iter = 0; iter < 40; iter += 1) {
      const corrupted = encoded.slice();
      const chosen = new Set<number>();
      const numErrors = 17 + (iter % 6);
      while (chosen.size < numErrors) {
        chosen.add(rng.nextUint32() % encoded.length);
      }
      for (const pos of chosen) {
        corrupted[pos] ^= 1 + (rng.nextUint32() % 255);
      }
      const res = decodeBlock(corrupted, 32);
      if (!res.ok) {
        rejectedCount += 1;
      } else {
        // Post-correction syndrome verification guarantees RS never silently outputs garbage
        // matching a wrong payload unless it accidentally landed on a valid codeword (prob ~2^-256).
        expect(res.data).toEqual(data);
      }
    }

    expect(rejectedCount).toBe(40);
  });

  it("handles multi-block rsEncode/rsDecode > 223 bytes with distributed errors", () => {
    const payload = new Uint8Array(715);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 29 + 5) & 0xff;
    }
    const encoded = rsEncode(payload, 32);
    expect(encoded.length).toBe(715 + 4 * 32);

    // Corrupt 14 bytes in block 0 and 15 bytes in block 3
    for (let i = 0; i < 14; i += 1) {
      encoded[i * 11] ^= 0x55;
    }
    const block3Start = 3 * 255;
    for (let i = 0; i < 15; i += 1) {
      encoded[block3Start + i * 5] ^= 0xa3;
    }

    const decoded = rsDecode(encoded, 32);
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.errorsCorrected).toBe(29);
      expect(decoded.data).toEqual(payload);
    }
  });
});
