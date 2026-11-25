import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import { simulateAcousticChannel } from "./acousticChannelSim";
import {
  AcousticStreamDecoder,
  decodeAudioToPacket,
  encodeMiniHeaderBytes,
  encodePacketToAudio,
  whitenBytes,
} from "./acousticModem";
import {
  PACKET_TYPE_CALIBRATION_PROFILE,
  PACKET_TYPE_COMPACT_CARDS,
  buildStreetDictionary,
  decodeWirePacket,
} from "./porchCodec";
import { bytesToHex, hexToBytes } from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  if (!bytes) throw new Error(`Invalid hex: ${hex}`);
  return bytes;
}

describe("AcousticModem pure-DSP walkie-talkie loopback", () => {
  it("matches shared-vectors LFSR whitener and RS mini-header bytes", () => {
    const whitened = whitenBytes(fromHex(vectors.acoustic.whitenInputHex));
    expect(bytesToHex(whitened)).toBe(vectors.acoustic.whitenOutputHex);
    expect(bytesToHex(whitenBytes(whitened))).toBe(vectors.acoustic.whitenInputHex);

    const hdrSafe = encodeMiniHeaderBytes(vectors.acoustic.miniHeaderSafeLen, "radio_safe");
    expect(bytesToHex(hdrSafe)).toBe(vectors.acoustic.miniHeaderSafeHex);

    const hdrFast = encodeMiniHeaderBytes(vectors.acoustic.miniHeaderFastLen, "room_fast");
    expect(bytesToHex(hdrFast)).toBe(vectors.acoustic.miniHeaderFastHex);
  });

  it("recovers signed 3-card PorchWirePacket (0x01) cleanly over 8 dB walkie-talkie channel with multipath & 0.3% clock drift", async () => {
    const packetBytes = fromHex(vectors.wirePackets.compactCardsPacket.packetHex);
    const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);

    const cleanAudio = encodePacketToAudio(packetBytes, "radio_safe");
    const degradedAudio = simulateAcousticChannel(cleanAudio, {
      snrDb: 8,
      bandpass: true,
      multipath: true,
      clockDriftFraction: 0.005,
      leadingSilenceMs: 180,
      trailingSilenceMs: 120,
      seed: 101,
    });

    const phases: string[] = [];
    const decoded = decodeAudioToPacket(degradedAudio, (p) => {
      phases.push(p.phase);
    });

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    expect(decoded.profile).toBe("radio_safe");
    expect(decoded.packetBytes).toEqual(packetBytes);
    expect(phases).toContain("chirp_locked");
    expect(phases).toContain("verified");

    // Also test impulsive burst clap interference where Reed-Solomon actively corrects corrupted symbols
    const burstAudio = simulateAcousticChannel(cleanAudio, {
      snrDb: 10,
      bandpass: true,
      multipath: true,
      clockDriftFraction: -0.005,
      leadingSilenceMs: 120,
      trailingSilenceMs: 80,
      seed: 404,
    });
    // Zero out a 60 ms burst (~3 symbols = 1.5 bytes) inside payload region
    const burstStart = Math.floor(burstAudio.length * 0.55);
    for (let i = 0; i < 2880 && burstStart + i < burstAudio.length; i += 1) {
      burstAudio[burstStart + i] = 0;
    }
    const burstDecoded = decodeAudioToPacket(burstAudio);
    expect(burstDecoded.ok).toBe(true);
    if (burstDecoded.ok) {
      expect(burstDecoded.packetBytes).toEqual(packetBytes);
      expect(burstDecoded.payloadErrorsFixed).toBeGreaterThan(0);
    }

    const wire = await decodeWirePacket({
      packetBytes: decoded.packetBytes,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(wire.ok).toBe(true);
    if (wire.ok && wire.packet.body.packetType === PACKET_TYPE_COMPACT_CARDS) {
      expect(wire.packet.body.cards).toHaveLength(3);
    }
  });

  it("recovers signed CalibrationProfileDoc (0x02) over room_fast profile with multipath, -0.3% clock drift, and streaming decoder", async () => {
    const calBytes = fromHex(vectors.wirePackets.calibrationProfilePacket.packetHex);
    const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);

    const cleanAudio = encodePacketToAudio(calBytes, "room_fast");
    const degradedAudio = simulateAcousticChannel(cleanAudio, {
      snrDb: 12,
      bandpass: true,
      multipath: true,
      clockDriftFraction: -0.003,
      leadingSilenceMs: 150,
      trailingSilenceMs: 100,
      seed: 202,
    });

    // Feed through streaming decoder in 2048-sample AudioWorklet chunks
    const streamDecoder = new AcousticStreamDecoder();
    let finalRes = null;
    for (let offset = 0; offset < degradedAudio.length; offset += 2048) {
      const chunk = degradedAudio.subarray(offset, Math.min(degradedAudio.length, offset + 2048));
      const res = streamDecoder.pushSamples(chunk);
      if (res) {
        finalRes = res;
        break;
      }
    }

    expect(finalRes).not.toBeNull();
    expect(finalRes?.ok).toBe(true);
    if (!finalRes || !finalRes.ok) return;

    expect(finalRes.profile).toBe("room_fast");
    expect(finalRes.packetBytes).toEqual(calBytes);

    const wire = await decodeWirePacket({
      packetBytes: finalRes.packetBytes,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(wire.ok).toBe(true);
    if (wire.ok) {
      expect(wire.packet.body.packetType).toBe(PACKET_TYPE_CALIBRATION_PROFILE);
    }
  });
});
