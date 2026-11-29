import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import {
  FLAG_SUMMARY_ONLY,
  PACKET_TYPE_CALIBRATION_PROFILE,
  PACKET_TYPE_COMPACT_CARDS,
  PACKET_TYPE_FULL_RELAY_BUNDLE,
  PACKET_TYPE_SORT_REQUEST,
  PACKET_TYPE_SORT_RESPONSE,
  PORCH_DICT_V1,
  buildStreetDictionary,
  compactCardToCardDoc,
  compressDisasterText,
  computeBoardHash4,
  crc16CcittFalse,
  decodeCompactCard,
  decodeWirePacket,
  decompressDisasterText,
  encodeCompactCard,
  encodeWirePacket,
  selectCardsForCarry,
  type CompactCardInput,
} from "./porchCodec";
import type { CalibrationProfileDoc, CardDoc } from "./types";
import { verifyCardSignatures } from "./cardCrypto";
import {
  bytesToHex,
  hexToBytes,
  importEd25519Seed,
  type RelayCard,
  type RelaySortRequest,
  type RelaySortResponse,
} from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const out = hexToBytes(hex);
  if (!out) throw new Error(`Invalid hex: ${hex}`);
  return out;
}

describe("PorchCodec cross-platform parity & wire security", () => {
  it("matches PORCH_DICT_V1 entries, compression bytes, CRC-16, and street dictionary vectors", () => {
    expect([...PORCH_DICT_V1]).toEqual(vectors.porchDict.entries);

    for (const c of vectors.porchDict.cases) {
      const compressed = compressDisasterText(c.text);
      expect(bytesToHex(compressed)).toBe(c.compressedHex);
      expect(decompressDisasterText(compressed)).toBe(c.text);
    }

    for (const c of vectors.crc16.cases) {
      const crc = crc16CcittFalse(fromHex(c.inputHex));
      expect(crc.toString(16).padStart(4, "0")).toBe(c.crc16Hex);
    }

    const streetDict = buildStreetDictionary(vectors.streetDict.rawStreets);
    expect([...streetDict.entries]).toEqual(vectors.streetDict.expectedEntries);
  });

  it("matches house number extraction and compact card binary bytes exactly", async () => {
    const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);
    const cards = vectors.wirePackets.compactCardsPacket.cards as unknown as CompactCardInput[];

    for (let i = 0; i < cards.length; i += 1) {
      const encoded = await encodeCompactCard(cards[i], streetDict);
      expect(bytesToHex(encoded)).toBe(vectors.wirePackets.compactCardsPacket.compactCardHexes[i]);

      const decoded = decodeCompactCard(encoded, streetDict);
      expect(decoded.summary).toBe(cards[i].summary);
      expect(decoded.street).toBe(cards[i].street);
      expect(decoded.kind).toBe(cards[i].kind);
      expect(decoded.urgency).toBe(cards[i].urgency);
      expect(decoded.needsSecondCheck).toBe(Boolean(cards[i].needsSecondCheck));
    }

    const boardHash4 = await computeBoardHash4(vectors.wirePackets.boardId);
    expect(bytesToHex(boardHash4)).toBe(vectors.wirePackets.boardHash4Hex);
  });

  it("matches golden Ed25519 keys and all 5 PorchWirePacket types byte-for-byte", async () => {
    const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);
    const authorId = await importEd25519Seed(fromHex(vectors.wirePackets.authorSeedHex));
    const sorterId = await importEd25519Seed(fromHex(vectors.wirePackets.sorterSeedHex));

    expect(authorId.publicKeyBase64).toBe(vectors.wirePackets.authorPubKeyBase64);
    expect(sorterId.publicKeyBase64).toBe(vectors.wirePackets.sorterPubKeyBase64);

    // 0x01 COMPACT_CARDS
    const compactEncoded = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: authorId,
      body: {
        packetType: PACKET_TYPE_COMPACT_CARDS,
        cards: vectors.wirePackets.compactCardsPacket.cards as unknown as CompactCardInput[],
      },
    });
    expect(bytesToHex(compactEncoded)).toBe(vectors.wirePackets.compactCardsPacket.packetHex);

    const compactDecoded = await decodeWirePacket({
      packetBytes: compactEncoded,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(compactDecoded.ok).toBe(true);
    if (compactDecoded.ok && compactDecoded.packet.body.packetType === 0x01) {
      expect(compactDecoded.packet.flags & FLAG_SUMMARY_ONLY).toBe(FLAG_SUMMARY_ONLY);
      expect(compactDecoded.packet.body.cards).toHaveLength(3);
      const imported = compactCardToCardDoc(compactDecoded.packet.body.cards[0], {
        carrier: "sound",
        senderPubKeyBase64: compactDecoded.packet.senderPubKeyBase64,
        signatureBase64: compactDecoded.packet.signatureBase64,
        receivedAtMs: 1767250000000,
      });
      expect(imported.rawText.startsWith("[Synced via zero-radio packet] ")).toBe(true);
      expect(imported.routeReason).toBe("Carried via sound");
      expect(imported.needsSecondCheck).toBe(true);

      // The packet signature was checked on arrival; the card detail must not
      // re-check it as a per-card signature and report a false mismatch.
      const status = await verifyCardSignatures(imported);
      expect(status.hasFailure).toBe(false);
      expect(status.author).toBe("none");
      expect(status.summary).toBe("Carried as a signed packet, checked by the phone that received it");

      // A normal card carrying the same (wrong-domain) signature still fails.
      const plain = { ...imported, id: "plain-card", rawText: imported.summary };
      expect((await verifyCardSignatures(plain)).hasFailure).toBe(true);
    }

    // 0x02 CALIBRATION_PROFILE
    const calProfile = vectors.wirePackets.calibrationProfilePacket
      .profile as unknown as CalibrationProfileDoc;
    const calEncoded = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: authorId,
      body: {
        packetType: PACKET_TYPE_CALIBRATION_PROFILE,
        profile: calProfile,
      },
    });
    expect(bytesToHex(calEncoded)).toBe(vectors.wirePackets.calibrationProfilePacket.packetHex);
    const calDecoded = await decodeWirePacket({
      packetBytes: calEncoded,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(calDecoded.ok).toBe(true);
    if (calDecoded.ok && calDecoded.packet.body.packetType === 0x02) {
      expect(calDecoded.packet.body.profile).toEqual(calProfile);
    }

    // 0x03 SORT_REQUEST
    const sortReq = vectors.wirePackets.sortRequestPacket.request as unknown as RelaySortRequest;
    const reqEncoded = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: authorId,
      body: { packetType: PACKET_TYPE_SORT_REQUEST, request: sortReq },
    });
    expect(bytesToHex(reqEncoded)).toBe(vectors.wirePackets.sortRequestPacket.packetHex);
    const reqDecoded = await decodeWirePacket({
      packetBytes: reqEncoded,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(reqDecoded.ok).toBe(true);

    // 0x04 SORT_RESPONSE
    const sortResp = vectors.wirePackets.sortResponsePacket.response as unknown as RelaySortResponse;
    const respEncoded = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: sorterId,
      body: { packetType: PACKET_TYPE_SORT_RESPONSE, response: sortResp },
    });
    expect(bytesToHex(respEncoded)).toBe(vectors.wirePackets.sortResponsePacket.packetHex);
    const respDecoded = await decodeWirePacket({
      packetBytes: respEncoded,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(respDecoded.ok).toBe(true);

    // 0x05 FULL_RELAY_BUNDLE
    const fullCards = vectors.wirePackets.fullRelayBundlePacket.cards as unknown as RelayCard[];
    const fullEncoded = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: authorId,
      body: { packetType: PACKET_TYPE_FULL_RELAY_BUNDLE, cards: fullCards, gzip: false },
    });
    expect(bytesToHex(fullEncoded)).toBe(vectors.wirePackets.fullRelayBundlePacket.packetHex);
    const fullDecoded = await decodeWirePacket({
      packetBytes: fullEncoded,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(fullDecoded.ok).toBe(true);
    if (fullDecoded.ok && fullDecoded.packet.body.packetType === 0x05) {
      expect(fullDecoded.packet.body.cards).toEqual(fullCards);
    }
  });

  it("rejects board mismatch, CRC tamper, wire signature tamper, and forged inner calibration sig", async () => {
    const streetDict = buildStreetDictionary(vectors.wirePackets.knownStreets);
    const authorId = await importEd25519Seed(fromHex(vectors.wirePackets.authorSeedHex));
    const calBytes = fromHex(vectors.wirePackets.calibrationProfilePacket.packetHex);

    // Board mismatch
    const wrongBoard = await decodeWirePacket({
      packetBytes: calBytes,
      expectedBoardId: "other-board",
      streetDict,
    });
    expect(wrongBoard.ok).toBe(false);

    // Tampered payload -> CRC failure
    const tamperedCrc = calBytes.slice();
    tamperedCrc[20] ^= 0x01;
    const crcFail = await decodeWirePacket({
      packetBytes: tamperedCrc,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(crcFail.ok).toBe(false);

    // Tampered Ed25519 signature -> sig failure
    const tamperedSig = calBytes.slice();
    tamperedSig[tamperedSig.length - 1] ^= 0x80;
    const sigFail = await decodeWirePacket({
      packetBytes: tamperedSig,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(sigFail.ok).toBe(false);

    // Valid outer signature wrapping a forged inner calibration signature
    const forgedCal: CalibrationProfileDoc = {
      ...(vectors.wirePackets.calibrationProfilePacket.profile as unknown as CalibrationProfileDoc),
      threshold: 0.99,
    };
    const wrappedForged = await encodeWirePacket({
      boardId: vectors.wirePackets.boardId,
      streetDict,
      identity: authorId,
      body: { packetType: PACKET_TYPE_CALIBRATION_PROFILE, profile: forgedCal },
    });
    const innerFail = await decodeWirePacket({
      packetBytes: wrappedForged,
      expectedBoardId: vectors.wirePackets.boardId,
      streetDict,
    });
    expect(innerFail.ok).toBe(false);
  });

  it("builds a one-card packet for a chosen card while Carry urgent still packs all urgent notices", async () => {
    const nowMs = 1_767_260_000_000;
    const chosenNormal: CardDoc = {
      id: "card-normal-chosen",
      postId: "post-1",
      rawText: "Have bottled water at 204 Whitson Ave.",
      kind: "offer",
      category: "water",
      urgency: "normal",
      summary: "Bottled water at 204 Whitson Ave",
      peopleCount: null,
      locationHint: "204 Whitson Ave",
      street: "Whitson Ave",
      status: "open",
      aiSource: "on_device",
      routeCode: "on_device_ready",
      routeReason: "Sorted offline",
      fallbackReason: null,
      latencyMs: 500,
      modelVersion: "gemini-nano",
      authorUid: "u-maya",
      authorName: "Maya",
      clientCreatedAt: nowMs,
      createdAtMs: nowMs,
      hasPendingWrites: false,
    };
    const urgentOne: CardDoc = {
      ...chosenNormal,
      id: "card-urgent-1",
      kind: "need",
      category: "medical",
      urgency: "critical",
      summary: "Oxygen battery low at 112 Whitson Ave",
      locationHint: "112 Whitson Ave",
    };
    const urgentTwo: CardDoc = {
      ...chosenNormal,
      id: "card-urgent-2",
      kind: "info",
      category: "transport",
      urgency: "high",
      summary: "Bridge washed out on Asheville Rd",
      locationHint: "Asheville Rd",
      street: "Asheville Rd",
      hazard: { blockage: "impassable_all", quote: "washed out" },
    };

    const boardCards = [chosenNormal, urgentOne, urgentTwo];
    expect(selectCardsForCarry(boardCards, "urgent").map((c) => c.id)).toEqual([
      "card-urgent-1",
      "card-urgent-2",
    ]);

    const singleSelected = selectCardsForCarry(boardCards, "urgent", chosenNormal);
    expect(singleSelected.map((c) => c.id)).toEqual(["card-normal-chosen"]);

    const streetDict = buildStreetDictionary(["Whitson Ave", "Asheville Rd"]);
    const authorId = await importEd25519Seed(fromHex(vectors.wirePackets.authorSeedHex));
    const encoded = await encodeWirePacket({
      boardId: "swannanoa-demo",
      streetDict,
      identity: authorId,
      body: { packetType: PACKET_TYPE_COMPACT_CARDS, cards: singleSelected },
    });
    const decoded = await decodeWirePacket({
      packetBytes: encoded,
      expectedBoardId: "swannanoa-demo",
      streetDict,
    });
    expect(decoded.ok).toBe(true);
    if (decoded.ok && decoded.packet.body.packetType === 0x01) {
      expect(decoded.packet.body.cards).toHaveLength(1);
      expect(decoded.packet.body.cards[0].summary).toBe(chosenNormal.summary);
      expect(decoded.packet.body.cards[0].houseNumber).toBe(204);
    }
  });
});
