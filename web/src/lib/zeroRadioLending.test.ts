import { describe, expect, it } from "vitest";
import vectors from "../../../shared-vectors/zero-radio-vectors.json";
import {
  PACKET_TYPE_SORT_REQUEST,
  PACKET_TYPE_SORT_RESPONSE,
  buildStreetDictionary,
  decodeWirePacket,
  encodeWirePacket,
} from "./porchCodec";
import {
  buildSignedSortResponse,
  hexToBytes,
  importEd25519Seed,
  validateIncomingSortRequest,
  verifySignedSortResponse,
  type RelaySortRequest,
} from "./zeroRadioLending";

function fromHex(hex: string): Uint8Array {
  const bytes = hexToBytes(hex);
  if (!bytes) throw new Error(`Invalid hex: ${hex}`);
  return bytes;
}

describe("zeroRadioLending cross-platform SORT_REQUEST / SORT_RESPONSE", () => {
  it("verifies a complete SORT_REQUEST (0x03) -> on-device Gemini Nano SORT_RESPONSE (0x04) round-trip", async () => {
    const boardId = vectors.wirePackets.boardId;
    const knownStreets = vectors.wirePackets.knownStreets;
    const streetDict = buildStreetDictionary(knownStreets);
    const sorterId = await importEd25519Seed(fromHex(vectors.wirePackets.sorterSeedHex));

    // Decode incoming 0x03 SORT_REQUEST packet
    const decodedReq = await decodeWirePacket({
      packetBytes: fromHex(vectors.wirePackets.sortRequestPacket.packetHex),
      expectedBoardId: boardId,
      streetDict,
    });
    expect(decodedReq.ok).toBe(true);
    if (!decodedReq.ok || decodedReq.packet.body.packetType !== PACKET_TYPE_SORT_REQUEST) {
      throw new Error("Expected decoded SORT_REQUEST");
    }
    const req = decodedReq.packet.body.request;

    const reqValidation = await validateIncomingSortRequest(req, boardId, true, true);
    expect(reqValidation).toEqual({ valid: true });

    // Chrome Gemini Nano structures the note & signs SORT_RESPONSE (0x04)
    const response = await buildSignedSortResponse({
      request: req,
      drafts: [
        {
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Needs drinking water for 3 people on Elm Road",
          peopleCount: 3,
          locationHint: "14 Elm Road",
          street: "Elm Road",
          quote: "Need drinking water for 3 people",
        },
      ],
      modelVersion: "gemini-nano",
      latencyMs: 640,
      sorterUid: "u-chrome",
      sorterName: "Neighbor Chromebook",
      identity: sorterId,
    });
    expect(response).not.toBeNull();
    if (!response) return;

    const respBytes = await encodeWirePacket({
      boardId,
      streetDict,
      identity: sorterId,
      body: { packetType: PACKET_TYPE_SORT_RESPONSE, response },
    });
    expect(respBytes).toEqual(fromHex(vectors.wirePackets.sortResponsePacket.packetHex));

    const decodedResp = await decodeWirePacket({
      packetBytes: respBytes,
      expectedBoardId: boardId,
      streetDict,
    });
    expect(decodedResp.ok).toBe(true);
    if (!decodedResp.ok || decodedResp.packet.body.packetType !== PACKET_TYPE_SORT_RESPONSE) {
      throw new Error("Expected decoded SORT_RESPONSE");
    }

    const verification = await verifySignedSortResponse({
      response: decodedResp.packet.body.response,
      post: {
        id: req.postId,
        rawText: req.rawText,
        clientCreatedAt: req.clientCreatedAt,
      },
      boardId,
      authorKey: req.authorKey,
      knownStreets,
    });

    expect(verification.accepted).toBe(true);
    if (verification.accepted) {
      expect(verification.items).toHaveLength(1);
      expect(verification.items[0].draft.quote).toBe("Need drinking water for 3 people");
      expect(verification.modelVersion).toBe("gemini-nano");
    }
  });

  it("rejects fabricated quotes, cloud model versions, and tampered request signatures", async () => {
    const req = vectors.wirePackets.sortRequestPacket.request as unknown as RelaySortRequest;
    const sorterId = await importEd25519Seed(fromHex(vectors.wirePackets.sorterSeedHex));

    const tamperedReq: RelaySortRequest = {
      ...req,
      rawText: "Different tampered text",
    };
    const invalidSig = await validateIncomingSortRequest(
      tamperedReq,
      vectors.wirePackets.boardId,
      true,
      true,
    );
    expect(invalidSig.valid).toBe(false);

    // Fabricated quote gets dropped before response creation
    const droppedAll = await buildSignedSortResponse({
      request: req,
      drafts: [
        {
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Water needed",
          peopleCount: 3,
          locationHint: "14 Elm Road",
          street: "Elm Road",
          quote: "paraphrased quote missing from original text",
        },
      ],
      modelVersion: "gemini-nano",
      latencyMs: 500,
      sorterUid: "u-chrome",
      sorterName: "Neighbor Chromebook",
      identity: sorterId,
    });
    expect(droppedAll).toBeNull();

    // Cloud model response cannot masquerade as neighbor on-device compute
    const cloudRefused = await buildSignedSortResponse({
      request: req,
      drafts: [
        {
          kind: "need",
          category: "water",
          urgency: "high",
          summary: "Needs drinking water",
          peopleCount: 3,
          locationHint: "14 Elm Road",
          street: "Elm Road",
          quote: "Need drinking water for 3 people",
        },
      ],
      modelVersion: "gemini-3.5-flash-lite",
      latencyMs: 500,
      sorterUid: "u-cloud",
      sorterName: "Cloud Proxy",
      identity: sorterId,
    });
    expect(cloudRefused).toBeNull();
  });
});
