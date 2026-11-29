import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  decodeAudioToPacket,
  encodePacketToAudio,
  estimateAcousticDurationSec,
  type AcousticProfile,
} from "../../lib/acousticModem";
import { startAcousticCapture, playAcousticWaveform, type AcousticCaptureHandle } from "../../lib/acousticWorklet";
import { FountainDecoder, FountainEncoder } from "../../lib/fountain";
import type { DecodedMap } from "../../lib/mapdata";
import {
  solveVolunteerOrienteering,
  type OrienteeringResult,
  type OrienteeringStopKind,
} from "../../lib/orienteering";
import {
  buildStreetDictionary,
  compactCardToCardDoc,
  decodeWirePacket,
  encodeWirePacket,
  PACKET_TYPE_COMPACT_CARDS,
  selectCardsForCarry,
  type CarryPacketScope,
} from "../../lib/porchCodec";
import {
  createQrCameraScanner,
  encodeQrAlphanumeric,
  isCameraQrScanningAvailable,
  renderQrToCanvas,
} from "../../lib/qrBridge";
import type {
  CalibrationProfileDoc,
  CardDoc,
} from "../../lib/types";
import { useModalDialog } from "../../lib/useModalDialog";
import {
  generateEd25519Identity,
  type Ed25519KeyIdentity,
  type RelaySortRequest,
  type RelaySortResponse,
} from "../../lib/zeroRadioLending";
import type {
  AttributedStreetGraph,
  PlacedHazardCard,
  TopologyAnalysis,
} from "../map/hazardGraph";
import { NightMap } from "../map/NightMap";
import "../map/walkingRound.css";
import "../zeroradio/zeroradio.css";

export type CarryInitialView = "hub" | "round" | "sound" | "picture";
type CarrySubView = "hub" | "sound" | "picture";
type WalkingRoundMode = "balanced" | "supplies";
type TransferRole = "send" | "receive";

const WALKING_ROUND_BUDGETS = [15, 20, 30, 45] as const;
type WalkingRoundBudget = (typeof WALKING_ROUND_BUDGETS)[number];

const MODE_LABELS: Record<WalkingRoundMode, string> = {
  balanced: "Supplies and check-ins",
  supplies: "Supplies only",
};

const MODE_BETAS: Record<WalkingRoundMode, number> = {
  balanced: 0.35,
  supplies: 0.0,
};

const EMPTY_DIMMED_IDS = new Set<string>();

interface TransferVerificationState {
  summary: string;
  detail: string;
}

interface TransferAlertState {
  kind: "camera_denied" | "camera_unsupported" | "mic_denied" | "noise" | "signature" | "generic";
  message: string;
}

export interface CarryPanelProps {
  isOpen: boolean;
  inline?: boolean;
  initialView?: CarryInitialView;
  initialSoundRole?: "send" | "receive";
  initialSoundCardId?: string | null;
  initialSoundProfile?: AcousticProfile;
  boardName?: string;
  boardId: string;
  streetNames: readonly string[];
  cards: readonly CardDoc[];
  placedCards?: readonly PlacedHazardCard[];
  map?: DecodedMap | null;
  graph?: AttributedStreetGraph | null;
  topology?: TopologyAnalysis | null;
  startNodeIdx?: number;
  streetLastHeardMs?: ReadonlyMap<string, number>;
  pinnedCardIds?: ReadonlySet<string>;
  onTogglePinCard?: (cardId: string) => void;
  onTourComputed?: (tour: OrienteeringResult | null) => void;
  calibrationProfile?: CalibrationProfileDoc | null;
  signingIdentity?: Ed25519KeyIdentity | null;
  hasMap?: boolean;
  onSelectCardId?: (cardId: string) => void;
  onImportedCards?: (cards: CardDoc[]) => void;
  onImportedCalibration?: (profile: CalibrationProfileDoc) => void;
  onSortRequestReceived?: (request: RelaySortRequest) => Promise<RelaySortResponse | null>;
  onSortResponseReceived?: (response: RelaySortResponse) => void;
  onClose: () => void;
  onOpenRoundPlanner?: () => void;
  onOpenShareSubView?: () => void;
}

function stopKindLabel(kind: OrienteeringStopKind): string {
  switch (kind) {
    case "pickup":
      return "Pick up";
    case "dropoff":
      return "Deliver";
    case "need_checkin":
      return "Check in";
    case "dtn_sweep":
      return "Walk street";
  }
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true
  );
}

function milestonePct(pct: number): number {
  if (pct >= 100) return 100;
  if (pct >= 75) return 75;
  if (pct >= 50) return 50;
  if (pct >= 25) return 25;
  return 0;
}

function formatRuleDate(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function CarryPanel({
  isOpen,
  inline = false,
  initialView = "hub",
  initialSoundRole = "send",
  initialSoundCardId = null,
  initialSoundProfile,
  boardName = "Board",
  boardId,
  streetNames,
  cards,
  placedCards = [],
  map = null,
  graph = null,
  topology = null,
  startNodeIdx = 0,
  streetLastHeardMs,
  pinnedCardIds,
  onTogglePinCard,
  onTourComputed,
  calibrationProfile = null,
  signingIdentity = null,
  hasMap: hasMapProp,
  onSelectCardId,
  onImportedCards,
  onImportedCalibration,
  onSortRequestReceived,
  onSortResponseReceived,
  onClose,
}: CarryPanelProps) {
  const titleId = useId();
  const pasteInputId = useId();

  const [view, setView] = useState<CarrySubView>(
    initialView === "sound" || initialView === "picture" ? initialView : "hub",
  );
  const [budget, setBudget] = useState<WalkingRoundBudget>(30);
  const [mode, setMode] = useState<WalkingRoundMode>("balanced");
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [packetScope, setPacketScope] = useState<CarryPacketScope>("urgent");
  const [singleCardId, setSingleCardId] = useState<string | null>(initialSoundCardId);
  const [ephemeralIdentity, setEphemeralIdentity] = useState<Ed25519KeyIdentity | null>(null);
  const [preparedBytes, setPreparedBytes] = useState<Uint8Array | null>(null);
  const [prepareError, setPrepareError] = useState<string | null>(null);

  // Sound state
  const [soundRole, setSoundRole] = useState<TransferRole>("send");
  const [soundProfile, setSoundProfile] = useState<AcousticProfile>("radio_safe");
  const [soundPlaying, setSoundPlaying] = useState(false);
  const [soundPlayPct, setSoundPlayPct] = useState(0);
  const [soundPlaySecLeft, setSoundPlaySecLeft] = useState(0);
  const [soundListening, setSoundListening] = useState(false);
  const [soundRxPct, setSoundRxPct] = useState(0);
  const [soundStatusText, setSoundStatusText] = useState("");
  const [soundLiveStatus, setSoundLiveStatus] = useState("");
  const soundLastMilestoneRef = useRef(-1);
  const [soundVerified, setSoundVerified] = useState<TransferVerificationState | null>(null);
  const [soundAlert, setSoundAlert] = useState<TransferAlertState | null>(null);
  const soundCaptureRef = useRef<AcousticCaptureHandle | null>(null);
  const soundTimerRef = useRef<number | null>(null);

  // Picture state
  const [pictureRole, setPictureRole] = useState<TransferRole>("send");
  const [picturePartsCount, setPicturePartsCount] = useState(0);
  const [picturePartIndex, setPicturePartIndex] = useState(0);
  const [currentPictureText, setCurrentPictureText] = useState("");
  const [pictureCopied, setPictureCopied] = useState(false);
  const [pictureScanning, setPictureScanning] = useState(false);
  const [pictureSolved, setPictureSolved] = useState(0);
  const [pictureExpected, setPictureExpected] = useState(0);
  const [pictureStalled, setPictureStalled] = useState(false);
  const [pictureLiveStatus, setPictureLiveStatus] = useState("");
  const pictureLastMilestoneRef = useRef(-1);
  const [pictureVerified, setPictureVerified] = useState<TransferVerificationState | null>(null);
  const [pictureAlert, setPictureAlert] = useState<TransferAlertState | null>(null);
  const [manualCodeInput, setManualCodeInput] = useState("");

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scanVideoRef = useRef<HTMLVideoElement | null>(null);
  const cameraScannerRef = useRef<{ stop: () => void } | null>(null);
  const decoderRef = useRef<FountainDecoder | null>(null);
  const lastBlockAtRef = useRef<number>(0);

  const dialogRef = useModalDialog({
    isOpen: !inline && isOpen,
    onClose,
    lightDismiss: true,
  });

  const canPlanRound = Boolean((hasMapProp ?? (map && graph)) && map && graph);

  useEffect(() => {
    if (!isOpen) return;
    setNowMs(Date.now());
    const nextSingleId = initialView === "sound" ? (initialSoundCardId ?? null) : null;
    setSingleCardId(nextSingleId);
    setView(initialView === "sound" || initialView === "picture" ? initialView : "hub");
    if (initialView === "sound") {
      setSoundAlert(null);
      setSoundVerified(null);
      setSoundRole(nextSingleId ? "send" : initialSoundRole);
      setSoundProfile(initialSoundProfile ?? (nextSingleId ? "room_fast" : "radio_safe"));
    }
  }, [isOpen, initialView, initialSoundRole, initialSoundCardId, initialSoundProfile]);

  const stopSoundSession = useCallback(async () => {
    if (soundTimerRef.current !== null) {
      window.clearInterval(soundTimerRef.current);
      soundTimerRef.current = null;
    }
    setSoundPlaying(false);
    setSoundListening(false);
    const handle = soundCaptureRef.current;
    soundCaptureRef.current = null;
    if (handle) {
      await handle.stop().catch(() => {});
    }
  }, []);

  const stopCameraScan = useCallback(() => {
    setPictureScanning(false);
    setPictureStalled(false);
    const scanner = cameraScannerRef.current;
    cameraScannerRef.current = null;
    scanner?.stop();
  }, []);

  useEffect(() => {
    if (!isOpen) {
      void stopSoundSession();
      stopCameraScan();
    }
  }, [isOpen, stopSoundSession, stopCameraScan]);

  useEffect(() => {
    return () => {
      void stopSoundSession();
      stopCameraScan();
    };
  }, [stopSoundSession, stopCameraScan]);

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);
  const streetDict = useMemo(() => buildStreetDictionary(streetNames), [streetNames]);

  // Ensure an ephemeral key is ready if parent identity hasn't loaded
  useEffect(() => {
    if (!isOpen || signingIdentity || ephemeralIdentity) return;
    let cancelled = false;
    void generateEd25519Identity()
      .then((id) => {
        if (!cancelled) setEphemeralIdentity(id);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isOpen, signingIdentity, ephemeralIdentity]);

  const activeIdentity = signingIdentity ?? ephemeralIdentity;
  const activeSingleCard = useMemo(
    () => (singleCardId ? (cards.find((c) => c.id === singleCardId) ?? null) : null),
    [cards, singleCardId],
  );
  const compactSendList = useMemo(
    () => selectCardsForCarry(cards, packetScope, activeSingleCard),
    [cards, packetScope, activeSingleCard],
  );

  // Encode packet bytes whenever Carry opens cleanly or cards/scope change
  useEffect(() => {
    if (!isOpen || !activeIdentity || compactSendList.length === 0) {
      setPreparedBytes(null);
      return;
    }
    let cancelled = false;
    setPrepareError(null);
    void encodeWirePacket({
      boardId,
      streetDict,
      identity: activeIdentity,
      body: {
        packetType: PACKET_TYPE_COMPACT_CARDS,
        cards: compactSendList,
      },
    })
      .then((bytes) => {
        if (!cancelled) setPreparedBytes(bytes);
      })
      .catch(() => {
        if (!cancelled) setPrepareError("Could not pack notices right now.");
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeIdentity, boardId, streetDict, compactSendList]);

  const tour: OrienteeringResult | null = useMemo(() => {
    if (!map || !graph) return null;
    return solveVolunteerOrienteering(placedCards, map, graph, {
      startNodeIdx,
      budgetMinutes: budget,
      nowMs,
      beta: MODE_BETAS[mode],
      pinnedCardIds,
      streetLastHeardMs,
    });
  }, [placedCards, map, graph, startNodeIdx, budget, nowMs, mode, pinnedCardIds, streetLastHeardMs]);

  useEffect(() => {
    if (isOpen && tour) {
      onTourComputed?.(tour);
    }
  }, [isOpen, tour, onTourComputed]);

  const severedCriticalCount = useMemo(() => {
    const islandCritIds = new Set<string>();
    if (topology) {
      for (const island of topology.isolatedIslands) {
        for (const id of island.criticalCardIds) islandCritIds.add(id);
      }
    }
    if (tour) {
      for (const id of tour.unreachableCriticalCardIds) islandCritIds.add(id);
    }
    return islandCritIds.size;
  }, [topology, tour]);

  const openCount = useMemo(
    () =>
      cards.filter(
        (c) => c.status !== "resolved" && !(c.duplicateOf && c.duplicateOf.trim().length > 0),
      ).length,
    [cards],
  );
  const unsentCount = useMemo(() => cards.filter((c) => c.hasPendingWrites).length, [cards]);
  const hazardCount = useMemo(
    () => cards.filter((c) => c.status !== "resolved" && c.hazard != null).length,
    [cards],
  );

  const staleStreetsSummary = useMemo(() => {
    if (!streetLastHeardMs || !map) return [];
    const nameById = new Map(map.streets.map((s) => [s.id, s.name || "Unnamed road"]));
    const items: Array<{ id: string; name: string; hours: number }> = [];
    for (const [key, ts] of streetLastHeardMs.entries()) {
      const hours = Math.floor((nowMs - ts) / 3_600_000);
      if (hours >= 2) {
        const displayName = nameById.get(key) ?? key;
        items.push({ id: key, name: displayName, hours });
      }
    }
    items.sort((a, b) => b.hours - a.hours);
    return items.slice(0, 3);
  }, [streetLastHeardMs, map, nowMs]);

  const handleVerifiedWirePacket = useCallback(
    async (packetBytes: Uint8Array, carrier: "sound" | "qr"): Promise<TransferVerificationState | null> => {
      const decoded = await decodeWirePacket({
        packetBytes,
        expectedBoardId: boardId,
        streetDict,
      });
      if (!decoded.ok) {
        const isSig = /signature|board hash|mismatch/i.test(decoded.reason);
        const alertObj: TransferAlertState = {
          kind: isSig ? "signature" : "generic",
          message: isSig
            ? "Signature check did not match — could be from another neighborhood board or changed. Check in person before acting."
            : "Could not read that transfer cleanly. Try once more.",
        };
        if (carrier === "sound") setSoundAlert(alertObj);
        else setPictureAlert(alertObj);
        return null;
      }

      const now = Date.now();
      const body = decoded.packet.body;
      if (body.packetType === 0x01) {
        const imported = body.cards.map((c) =>
          compactCardToCardDoc(c, {
            carrier,
            senderPubKeyBase64: decoded.packet.senderPubKeyBase64,
            signatureBase64: decoded.packet.signatureBase64,
            receivedAtMs: now,
          }),
        );
        onImportedCards?.(imported);
        const n = imported.length;
        return {
          summary: `Added ${n} ${n === 1 ? "notice" : "notices"} · signatures checked`,
          detail: carrier === "sound" ? "Received across sound and saved to this phone." : "Scanned from the other screen and saved to this phone.",
        };
      }
      if (body.packetType === 0x02) {
        onImportedCalibration?.(body.profile);
        return {
          summary: "Received second-look rules · signatures checked",
          detail: "Saved on this phone for sorting offline.",
        };
      }
      if (body.packetType === 0x03 && onSortRequestReceived) {
        await onSortRequestReceived(body.request);
        return {
          summary: "Sorted neighbor's note · signature checked",
          detail: "Prepared a signed reply you can hand back.",
        };
      }
      if (body.packetType === 0x04 && onSortResponseReceived) {
        onSortResponseReceived(body.response);
        return {
          summary: `Received help for your note from ${body.response.sorterName}`,
          detail: "Verified by this phone and saved.",
        };
      }
      if (body.packetType === 0x05) {
        const imported: CardDoc[] = body.cards.map((rc) => ({
          id: rc.id,
          postId: rc.postId,
          rawText: rc.rawText,
          kind: rc.kind,
          category: rc.category,
          urgency: rc.urgency,
          summary: rc.summary,
          peopleCount: rc.peopleCount,
          locationHint: rc.locationHint,
          street: rc.street,
          duplicateOf: rc.duplicateOf,
          geo: rc.geo,
          status: rc.status,
          aiSource: rc.aiSource === "cloud" ? "cloud" : "on_device",
          routeCode: rc.routeCode,
          routeReason: rc.routeReason,
          fallbackReason: rc.fallbackReason,
          latencyMs: rc.latencyMs,
          modelVersion: rc.modelVersion,
          authorUid: rc.authorUid,
          authorName: rc.authorName,
          clientCreatedAt: rc.clientCreatedAt,
          createdAtMs: rc.clientCreatedAt,
          hasPendingWrites: true,
          authorKey: rc.authorKey,
          sig: rc.sig,
          relayedBy: rc.relayedBy,
          relayedByName: rc.relayedByName,
          relayHops: rc.relayHops,
          statusUpdatedAt: rc.statusUpdatedAt,
          sortedByName: rc.sortedByName,
          sortedByKey: rc.sortedByKey,
          sortedBySig: rc.sortedBySig,
          conformalScore: rc.conformalScore ?? null,
          conformalThreshold: rc.conformalThreshold ?? null,
          needsSecondCheck: rc.needsSecondCheck ?? false,
          deferredFromOnDevice: rc.deferredFromOnDevice ?? false,
          calibrationProfileVersion: rc.calibrationProfileVersion ?? null,
          hazard: rc.hazard ?? null,
          deadline: rc.deadline ?? null,
          supplyCapability: rc.supplyCapability ?? null,
        }));
        onImportedCards?.(imported);
        const n = imported.length;
        return {
          summary: `Added ${n} ${n === 1 ? "notice" : "notices"} · signatures checked`,
          detail: "Saved onto this phone without signal.",
        };
      }
      return {
        summary: "Transfer checked · saved on this phone",
        detail: "Ready whenever signal returns.",
      };
    },
    [boardId, streetDict, onImportedCards, onImportedCalibration, onSortRequestReceived, onSortResponseReceived],
  );

  // QR sender carousel loop
  useEffect(() => {
    if (!isOpen || view !== "picture" || pictureRole !== "send" || !preparedBytes) {
      return;
    }
    const sessionId = (Date.now() & 0xffff) || 1;
    const encoder = new FountainEncoder(preparedBytes, sessionId);
    setPicturePartsCount(encoder.k);
    setPicturePartIndex(1);

    const drawNext = (partNum: number) => {
      const frame = encoder.nextDroplet();
      setCurrentPictureText(frame.base45);
      setPicturePartIndex(partNum);
      const canvas = qrCanvasRef.current;
      if (canvas) {
        try {
          const matrix = encodeQrAlphanumeric(frame.base45);
          renderQrToCanvas(canvas, matrix, { modulePx: 4, quietZoneModules: 3 });
        } catch {
          // Canvas skip on unsupported size
        }
      }
    };

    drawNext(1);
    if (encoder.k <= 1) {
      return;
    }

    const intervalMs = prefersReducedMotion() ? 750 : 280;
    let tick = 1;
    const id = window.setInterval(() => {
      tick = (tick % encoder.k) + 1;
      drawNext(tick);
    }, intervalMs);

    return () => window.clearInterval(id);
  }, [isOpen, view, pictureRole, preparedBytes]);

  // Camera partial stall timer (>4s without new block while keeping decoded state!)
  useEffect(() => {
    if (!pictureScanning || pictureExpected <= 0 || pictureVerified) {
      return;
    }
    const id = window.setInterval(() => {
      if (
        lastBlockAtRef.current > 0 &&
        pictureSolved > 0 &&
        Date.now() - lastBlockAtRef.current > 4000
      ) {
        setPictureStalled(true);
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [pictureScanning, pictureExpected, pictureSolved, pictureVerified]);

  const processScannedCodeText = useCallback(
    async (rawCode: string) => {
      const cleaned = rawCode.trim();
      if (!cleaned) return;
      if (!decoderRef.current) {
        decoderRef.current = new FountainDecoder();
      }
      try {
        const status = decoderRef.current.addBase45Droplet(cleaned);
        lastBlockAtRef.current = Date.now();
        setPictureStalled(false);
        setPictureExpected(status.k);
        setPictureSolved(status.solvedCount);
        const pct = status.k > 0 ? Math.min(100, Math.round((status.solvedCount / status.k) * 100)) : 0;
        const m = milestonePct(pct);
        if (m !== pictureLastMilestoneRef.current) {
          pictureLastMilestoneRef.current = m;
          setPictureLiveStatus(`Scanned ${status.solvedCount} of ${status.k} parts (${m}%).`);
        }
        if (status.complete) {
          stopCameraScan();
          const okState = await handleVerifiedWirePacket(status.data, "qr");
          if (okState) {
            setPictureVerified(okState);
            setPictureLiveStatus(okState.summary);
          }
          decoderRef.current = null;
        }
      } catch {
        setPictureAlert({
          kind: "generic",
          message: "That text or code didn't match this board's format. Check that the whole code was copied.",
        });
      }
    },
    [handleVerifiedWirePacket, stopCameraScan],
  );

  const handleStartCameraScan = () => {
    setPictureAlert(null);
    setPictureVerified(null);
    setPictureStalled(false);
    setPictureSolved(0);
    setPictureExpected(0);
    pictureLastMilestoneRef.current = -1;
    decoderRef.current = new FountainDecoder();
    lastBlockAtRef.current = 0;

    if (!isCameraQrScanningAvailable()) {
      setPictureAlert({
        kind: "camera_unsupported",
        message:
          "Live camera scanning isn't supported in this browser. Switch to By sound or paste the code text under More options.",
      });
      return;
    }

    setPictureScanning(true);
    setPictureLiveStatus("Camera ready. Hold steady toward the other phone's screen.");
    window.requestAnimationFrame(() => {
      const videoEl = scanVideoRef.current;
      if (!videoEl) return;
      cameraScannerRef.current = createQrCameraScanner(
        videoEl,
        (rawValue) => {
          void processScannedCodeText(rawValue);
        },
        (msg) => {
          stopCameraScan();
          const denied = /denied|notallowed|permission/i.test(msg);
          setPictureAlert({
            kind: denied ? "camera_denied" : "generic",
            message: denied
              ? "Camera access was blocked. Allow camera permission in browser settings, or switch to By sound."
              : "Couldn't open the camera right now. Try again or switch to By sound.",
          });
        },
      );
    });
  };

  const estimatedSoundSec = useMemo(() => {
    if (!preparedBytes) return 0;
    return estimateAcousticDurationSec(preparedBytes.length, soundProfile);
  }, [preparedBytes, soundProfile]);

  const handlePlaySound = async () => {
    if (!preparedBytes || soundPlaying) return;
    await stopSoundSession();
    setSoundAlert(null);
    setSoundVerified(null);
    setSoundPlaying(true);
    setSoundPlayPct(0);
    soundLastMilestoneRef.current = 0;

    const totalSec = Math.max(0.5, estimateAcousticDurationSec(preparedBytes.length, soundProfile));
    setSoundPlaySecLeft(totalSec);
    setSoundStatusText(`Playing ${compactSendList.length} ${compactSendList.length === 1 ? "notice" : "notices"}`);
    setSoundLiveStatus(`Playing notices by sound for ${totalSec.toFixed(1)} seconds.`);

    const startedAt = Date.now();
    soundTimerRef.current = window.setInterval(() => {
      const elapsedSec = (Date.now() - startedAt) / 1000;
      const pct = Math.min(99, Math.round((elapsedSec / totalSec) * 100));
      setSoundPlayPct(pct);
      setSoundPlaySecLeft(Math.max(0, totalSec - elapsedSec));
      const m = milestonePct(pct);
      if (m >= 25 && m !== soundLastMilestoneRef.current) {
        soundLastMilestoneRef.current = m;
        setSoundLiveStatus(`Sending by sound — ${m}% played.`);
      }
    }, 150);

    try {
      const pcm = encodePacketToAudio(preparedBytes, soundProfile);
      await playAcousticWaveform(pcm);
      if (soundTimerRef.current !== null) {
        window.clearInterval(soundTimerRef.current);
        soundTimerRef.current = null;
      }
      setSoundPlayPct(100);
      setSoundPlaySecLeft(0);
      setSoundPlaying(false);
      setSoundVerified({
        summary: `Played ${compactSendList.length} ${compactSendList.length === 1 ? "notice" : "notices"} · signed by this phone`,
        detail: "Ask the neighbor if their phone saved them cleanly.",
      });
      setSoundLiveStatus("Finished playing notices by sound.");
    } catch {
      if (soundTimerRef.current !== null) {
        window.clearInterval(soundTimerRef.current);
        soundTimerRef.current = null;
      }
      setSoundPlaying(false);
      setSoundAlert({
        kind: "generic",
        message: "Couldn't play sound out of this speaker. Check volume or try By picture.",
      });
    }
  };

  const handleStartListening = async () => {
    if (soundListening) {
      await stopSoundSession();
      return;
    }
    await stopSoundSession();
    setSoundAlert(null);
    setSoundVerified(null);
    setSoundRxPct(0);
    soundLastMilestoneRef.current = -1;
    setSoundStatusText("Listening for nearby sound…");
    setSoundLiveStatus("Listening for nearby sound.");
    setSoundListening(true);

    try {
      const handle = await startAcousticCapture({
        onProgress: (prog) => {
          const pct =
            prog.bytesExpected > 0
              ? Math.min(99, Math.round((prog.bytesReceived / prog.bytesExpected) * 100))
              : prog.phase === "chirp_locked"
                ? 15
                : 0;
          setSoundRxPct(pct);
          if (prog.phase === "chirp_locked") {
            setSoundStatusText("Signal caught — reading parts…");
            if (soundLastMilestoneRef.current < 15) {
              soundLastMilestoneRef.current = 15;
              setSoundLiveStatus("Signal caught, reading notices.");
            }
          } else if (prog.phase === "receiving") {
            setSoundStatusText(
              prog.bytesExpected > 0
                ? `Reading ${prog.bytesReceived} of ${prog.bytesExpected} bytes`
                : "Reading signal…",
            );
            const m = milestonePct(pct);
            if (m >= 25 && m > soundLastMilestoneRef.current) {
              soundLastMilestoneRef.current = m;
              setSoundLiveStatus(`Receiving notices — ${m}% complete.`);
            }
          }
        },
        onPacket: (decoded) => {
          void stopSoundSession();
          setSoundRxPct(100);
          void handleVerifiedWirePacket(decoded.packetBytes, "sound").then((okState) => {
            if (okState) {
              setSoundVerified(okState);
              setSoundLiveStatus(okState.summary);
            }
          });
        },
        onError: () => {
          void stopSoundSession();
          setSoundAlert({
            kind: "noise",
            message:
              "Couldn't catch a clear signal over background noise. Hold closer, turn speaker up, or switch to Walkie-talkie safe.",
          });
        },
      });
      soundCaptureRef.current = handle;
    } catch (err) {
      setSoundListening(false);
      const msg = err instanceof Error ? err.message : "";
      const denied = /denied|notallowed|permission/i.test(msg);
      setSoundAlert({
        kind: denied ? "mic_denied" : "generic",
        message: denied
          ? "Microphone access is blocked. Allow microphone permission in browser settings, or switch to By picture."
          : "Could not start the microphone right now. Try again or switch to By picture.",
      });
    }
  };

  const handleRunSoundSelfCheck = async () => {
    if (!preparedBytes) return;
    setSoundAlert(null);
    const pcm = encodePacketToAudio(preparedBytes, soundProfile);
    const res = decodeAudioToPacket(pcm);
    if (!res.ok) {
      setSoundAlert({
        kind: "noise",
        message: "Local sound check did not pass cleanly. Try Walkie-talkie safe mode.",
      });
      return;
    }
    const okState = await handleVerifiedWirePacket(res.packetBytes, "sound");
    if (okState) {
      setSoundVerified({
        summary: `Sound check passed (${compactSendList.length} ${compactSendList.length === 1 ? "notice" : "notices"})`,
        detail: "Speaker packet encoding and signature verification both worked on this phone.",
      });
    }
  };

  const openCutOffSoundRelay = () => {
    setSingleCardId(null);
    setPacketScope("urgent");
    setSoundRole("send");
    setSoundAlert(null);
    setSoundVerified(null);
    setView("sound");
  };

  const bodyContent = (
    <>
      {view === "hub" && (
        <div className="carry-section" aria-label="Carry round and offline sharing">
          <div className="sec-head" style={{ paddingTop: 0 }}>
            <h2>Your round</h2>
            <span>On foot · works without signal</span>
          </div>

          {canPlanRound && map && graph ? (
            <>
              {severedCriticalCount > 0 && (
                <div className="carry-cutout-alert" role="region" aria-label="Cut off urgent area">
                  <span>
                    {severedCriticalCount} urgent{" "}
                    {severedCriticalCount === 1 ? "need is" : "needs are"} in a cut-off area
                    behind blocked roads.
                  </span>
                  <button
                    type="button"
                    className="carry-cutout-alert__btn"
                    onClick={openCutOffSoundRelay}
                  >
                    Send word by sound
                  </button>
                </div>
              )}

              <div className="walking-round-tabs" role="tablist" aria-label="Time budget">
                {WALKING_ROUND_BUDGETS.map((min) => (
                  <button
                    key={min}
                    type="button"
                    role="tab"
                    aria-selected={budget === min}
                    className="walking-round-tab"
                    onClick={() => setBudget(min)}
                  >
                    {min} min
                  </button>
                ))}
              </div>

              <div className="walking-round-tabs" role="tablist" aria-label="Round focus">
                {(["balanced", "supplies"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    className="walking-round-tab"
                    onClick={() => setMode(m)}
                  >
                    {MODE_LABELS[m]}
                  </button>
                ))}
              </div>

              <section className="walking-round-summary" aria-label="Round summary">
                <p className="walking-round-summary__headline">
                  {tour && tour.stops.length > 0
                    ? `${Math.round(tour.totalDistanceM).toLocaleString()} m · ${Math.round(tour.totalMinutes)} min round (${tour.stops.length} ${tour.stops.length === 1 ? "stop" : "stops"})`
                    : `No reachable stops within ${budget} min`}
                </p>
                {tour && tour.avoidedHazardCardIds.length > 0 && (
                  <p className="walking-round-summary__critical">
                    Avoids {tour.avoidedHazardCardIds.length} road{" "}
                    {tour.avoidedHazardCardIds.length === 1 ? "hazard" : "hazards"}
                  </p>
                )}
              </section>

              {tour && tour.stops.length > 0 && (
                <ol className="walking-round-list" role="list">
                  {tour.stops.map((stop) => {
                    const isPinned = Boolean(stop.cardId && pinnedCardIds?.has(stop.cardId));
                    const card = stop.cardId ? cardById.get(stop.cardId) : undefined;
                    const urgentClock =
                      stop.survivalClock?.state === "imminent" ||
                      stop.survivalClock?.state === "overdue";

                    return (
                      <li
                        key={`${stop.order}-${stop.kind}-${stop.nodeIdx}`}
                        className="walking-round-row carry-stop-row"
                      >
                        <span className="stop-badge" aria-hidden="true">
                          {stop.order}
                        </span>
                        <div className="carry-stop-main">
                          {stop.cardId && onSelectCardId ? (
                            <button
                              type="button"
                              className="walking-round-row__btn"
                              onClick={() => {
                                if (!inline) onClose();
                                onSelectCardId(stop.cardId!);
                              }}
                            >
                              <span className="walking-round-row__top">
                                <span className="walking-round-row__kind" data-kind={stop.kind}>
                                  {stopKindLabel(stop.kind)}
                                  {stop.streetName ? ` · ${stop.streetName}` : ""}
                                </span>
                                <span className="walking-round-row__eta">
                                  +{Math.round(stop.arriveMinutes)} min
                                </span>
                              </span>
                              <span className="walking-round-row__title">{stop.label}</span>
                              {isPinned && (
                                <span className="carry-stop-pin">Added by you</span>
                              )}
                              {stop.survivalClock?.label && (
                                <span
                                  className="walking-round-row__clock"
                                  data-urgent={urgentClock ? "true" : "false"}
                                >
                                  {stop.survivalClock.label}
                                </span>
                              )}
                              {!stop.survivalClock?.label && card?.authorName && (
                                <span className="walking-round-row__meta">{card.authorName}</span>
                              )}
                            </button>
                          ) : (
                            <div className="carry-stop-main">
                              <span className="walking-round-row__top">
                                <span className="walking-round-row__kind" data-kind={stop.kind}>
                                  {stopKindLabel(stop.kind)}
                                </span>
                                <span className="walking-round-row__eta">
                                  +{Math.round(stop.arriveMinutes)} min
                                </span>
                              </span>
                              <span className="walking-round-row__title">{stop.label}</span>
                              {stop.streetName && (
                                <span className="walking-round-row__meta">{stop.streetName}</span>
                              )}
                            </div>
                          )}
                        </div>
                        {isPinned && stop.cardId && onTogglePinCard && (
                          <button
                            type="button"
                            className="carry-stop-remove"
                            onClick={() => onTogglePinCard(stop.cardId!)}
                            aria-label={`Remove ${stop.label} from your round`}
                          >
                            Remove
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          ) : (
            <p className="carry-handover-note">
              Walking round planning unlocks when this board has a street map.
            </p>
          )}

          <div className="sec-head">
            <h2>Hand it over</h2>
            <span>Without signal</span>
          </div>
          <div className="carry-handover-list">
            <button
              type="button"
              className="carry-handover-row"
              onClick={() => {
                setPictureAlert(null);
                setView("picture");
              }}
            >
              <span className="carry-handover-row__top">
                <span className="carry-handover-row__title">By picture</span>
                <span>Show or scan</span>
              </span>
              <span className="carry-handover-row__desc">
                Any phone or laptop with a camera.
              </span>
            </button>

            <button
              type="button"
              className="carry-handover-row"
              onClick={() => {
                setSingleCardId(null);
                setSoundProfile("radio_safe");
                setSoundAlert(null);
                setView("sound");
              }}
            >
              <span className="carry-handover-row__top">
                <span className="carry-handover-row__title">By sound</span>
                <span>Send or listen</span>
              </span>
              <span className="carry-handover-row__desc">
                Works across a room or through a walkie-talkie.
              </span>
            </button>

            <p className="carry-handover-note">
              Phones nearby works automatically on iPhone and iPad.
            </p>
          </div>

          <div className="sec-head">
            <h2>What you&apos;re carrying</h2>
            <span>On this phone</span>
          </div>
          <ul className="carry-bag-list" role="list">
            <li>
              <b>
                {openCount} open {openCount === 1 ? "notice" : "notices"}
              </b>{" "}
              ready to hand over · {unsentCount} not sent yet · {hazardCount} road{" "}
              {hazardCount === 1 ? "hazard" : "hazards"}
            </li>
            <li>
              {calibrationProfile ? (
                <>
                  <b>Second-look rules from {formatRuleDate(calibrationProfile.updatedAtMs)}</b>{" "}
                  (helps phones decide what needs a double-check)
                </>
              ) : (
                "Using starting second-look rules on this phone"
              )}
            </li>
            <li>
              {staleStreetsSummary.length > 0 ? (
                <>
                  Streets waiting to hear back:{" "}
                  <b>
                    {staleStreetsSummary.map((s) => `${s.name} (${s.hours}h)`).join(", ")}
                  </b>
                </>
              ) : (
                "All mapped streets have recent word."
              )}
            </li>
          </ul>
        </div>
      )}

      {view === "picture" && (
        <div className="carry-section" aria-label="Hand over by picture">
          <div className="carry-back-row">
            <button
              type="button"
              className="btn-text"
              onClick={() => {
                stopCameraScan();
                setView("hub");
              }}
            >
              ← Back to Carry
            </button>
            <span className="carry-subview-label">By picture</span>
          </div>

          <div className="carry-role-tabs" role="tablist" aria-label="By picture role">
            <button
              type="button"
              role="tab"
              aria-selected={pictureRole === "send"}
              className="carry-role-tab"
              onClick={() => {
                stopCameraScan();
                setPictureAlert(null);
                setPictureRole("send");
              }}
            >
              Show code on this screen
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={pictureRole === "receive"}
              className="carry-role-tab"
              onClick={() => {
                setPictureAlert(null);
                setPictureRole("receive");
              }}
            >
              Scan another screen
            </button>
          </div>

          <p className="carry-role-cue">
            {pictureRole === "send"
              ? "Ask your neighbor to open Carry → By picture → Scan another screen."
              : "Point your camera at the screen showing the code until all parts finish."}
          </p>

          {prepareError && (
            <p className="zeroradio-status-line is-error" role="alert">
              {prepareError}
            </p>
          )}

          {pictureAlert && (
            <div className="zeroradio-stall-box" data-critical="true" role="alert">
              <p>{pictureAlert.message}</p>
              <div className="carry-action-row">
                {(pictureAlert.kind === "camera_denied" ||
                  pictureAlert.kind === "camera_unsupported" ||
                  pictureAlert.kind === "generic") && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      stopCameraScan();
                      setSoundRole("receive");
                      setView("sound");
                    }}
                  >
                    Switch to By sound
                  </button>
                )}
                {pictureAlert.kind === "signature" && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setPictureAlert(null)}
                  >
                    Discard &amp; restart
                  </button>
                )}
              </div>
            </div>
          )}

          {pictureVerified && (
            <div className="zeroradio-verified-card" role="status">
              <strong>{pictureVerified.summary}</strong>
              <span>{pictureVerified.detail}</span>
              <div className="carry-action-row">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setPictureVerified(null);
                    setView("hub");
                  }}
                >
                  Done
                </button>
                {pictureRole === "receive" && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={handleStartCameraScan}
                  >
                    Scan another
                  </button>
                )}
              </div>
            </div>
          )}

          {pictureRole === "send" ? (
            <>
              {compactSendList.length === 0 ? (
                <p className="zeroradio-status-line">
                  No open notices on this board to hand over yet.
                </p>
              ) : (
                <>
                  <div className="zeroradio-qr-frame">
                    <canvas
                      ref={qrCanvasRef}
                      className="zeroradio-qr-canvas"
                      aria-label={`Code picture part ${picturePartIndex} of ${Math.max(1, picturePartsCount)}`}
                    />
                  </div>
                  <p className="zeroradio-status-line" role="status">
                    Showing part {Math.max(1, picturePartIndex)} of {Math.max(1, picturePartsCount)} ·{" "}
                    {compactSendList.length}{" "}
                    {compactSendList.length === 1 ? "notice" : "notices"} signed by this phone
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              <div className="carry-action-row">
                {!pictureScanning ? (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleStartCameraScan}
                  >
                    Start camera scan
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={stopCameraScan}
                  >
                    Pause camera scan
                  </button>
                )}
              </div>

              {pictureScanning && (
                <div className="zeroradio-camera-box">
                  <video
                    ref={scanVideoRef}
                    className="zeroradio-camera-video"
                    playsInline
                    muted
                    aria-label="Camera viewfinder for scanning codes"
                  />
                </div>
              )}

              {(pictureScanning || pictureSolved > 0) && !pictureVerified && (
                <div>
                  <p className="zeroradio-status-line">
                    {pictureExpected > 0
                      ? `Read ${pictureSolved} of ${pictureExpected} parts (${Math.round((pictureSolved / pictureExpected) * 100)}%)`
                      : "Aim at the screen code…"}
                  </p>
                  <div className="zeroradio-rule-track" aria-hidden="true">
                    <div
                      className={`zeroradio-rule-fill${pictureExpected === 0 ? " is-indeterminate" : ""}`}
                      style={
                        pictureExpected > 0
                          ? { width: `${Math.min(100, Math.round((pictureSolved / pictureExpected) * 100))}%` }
                          : undefined
                      }
                    />
                  </div>
                </div>
              )}

              {pictureStalled && (
                <div className="zeroradio-stall-box" role="status">
                  <strong>
                    Scan paused — keeping {pictureSolved} of {pictureExpected} parts
                  </strong>
                  <span>
                    Keep the frame steady, tilt away from screen glare, or turn up brightness on
                    the sending phone.
                  </span>
                  <div className="carry-action-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        lastBlockAtRef.current = Date.now();
                        setPictureStalled(false);
                      }}
                    >
                      Keep waiting
                    </button>
                    <button
                      type="button"
                      className="btn-text"
                      onClick={handleStartCameraScan}
                    >
                      Restart scan
                    </button>
                  </div>
                </div>
              )}

              <span className="visually-hidden" role="status" aria-live="polite">
                {pictureLiveStatus}
              </span>
            </>
          )}

          <details className="zeroradio-more-options">
            <summary>More options</summary>
            <div className="carry-section">
              <div className="walking-round-tabs" role="tablist" aria-label="Which notices to send">
                <button
                  type="button"
                  role="tab"
                  aria-selected={packetScope === "urgent"}
                  className="walking-round-tab"
                  onClick={() => setPacketScope("urgent")}
                >
                  Urgent first
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={packetScope === "all"}
                  className="walking-round-tab"
                  onClick={() => setPacketScope("all")}
                >
                  All open
                </button>
              </div>

              {pictureRole === "send" && currentPictureText && (
                <div className="carry-action-row">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      void navigator.clipboard?.writeText(currentPictureText).then(() => {
                        setPictureCopied(true);
                        window.setTimeout(() => setPictureCopied(false), 2000);
                      });
                    }}
                  >
                    {pictureCopied ? "Copied code text" : "Copy code text"}
                  </button>
                </div>
              )}

              {pictureRole === "receive" && (
                <div className="zeroradio-field">
                  <label htmlFor={pasteInputId}>Paste code text instead</label>
                  <textarea
                    id={pasteInputId}
                    className="zeroradio-textarea"
                    value={manualCodeInput}
                    onChange={(e) => setManualCodeInput(e.target.value)}
                    placeholder="Paste code text copied from another screen"
                  />
                  <div className="carry-action-row">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={!manualCodeInput.trim()}
                      onClick={() => void processScannedCodeText(manualCodeInput)}
                    >
                      Import code
                    </button>
                  </div>
                </div>
              )}
            </div>
          </details>
        </div>
      )}

      {view === "sound" && (
        <div className="carry-section" aria-label="Hand over by sound">
          <div className="carry-back-row">
            <button
              type="button"
              className="btn-text"
              onClick={() => {
                void stopSoundSession();
                setSingleCardId(null);
                setView("hub");
              }}
            >
              ← Back to Carry
            </button>
            <span className="carry-subview-label">By sound</span>
          </div>

          <div className="carry-role-tabs" role="tablist" aria-label="By sound role">
            <button
              type="button"
              role="tab"
              aria-selected={soundRole === "send"}
              className="carry-role-tab"
              onClick={() => {
                void stopSoundSession();
                setSoundAlert(null);
                setSoundRole("send");
              }}
            >
              Play to another phone
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={soundRole === "receive"}
              className="carry-role-tab"
              onClick={() => {
                void stopSoundSession();
                setSoundAlert(null);
                setSoundRole("receive");
              }}
            >
              Listen for another phone
            </button>
          </div>

          <p className="carry-role-cue">
            {soundRole === "send"
              ? "Ask your neighbor to open Carry → By sound → Listen for another phone, then press Play."
              : "Hold this microphone near the other speaker or walkie-talkie before they press Play."}
          </p>

          {soundAlert && (
            <div className="zeroradio-stall-box" data-critical="true" role="alert">
              <p>{soundAlert.message}</p>
              <div className="carry-action-row">
                {soundAlert.kind === "noise" && (
                  <>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => {
                        setSoundProfile("radio_safe");
                        void handleStartListening();
                      }}
                    >
                      Listen again (walkie-talkie safe)
                    </button>
                    <button
                      type="button"
                      className="btn-text"
                      onClick={() => {
                        void stopSoundSession();
                        setPictureRole("receive");
                        setView("picture");
                      }}
                    >
                      Switch to By picture
                    </button>
                  </>
                )}
                {(soundAlert.kind === "mic_denied" || soundAlert.kind === "generic") && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      void stopSoundSession();
                      setPictureRole(soundRole === "send" ? "send" : "receive");
                      setView("picture");
                    }}
                  >
                    Switch to By picture
                  </button>
                )}
                {soundAlert.kind === "signature" && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setSoundAlert(null)}
                  >
                    Discard
                  </button>
                )}
              </div>
            </div>
          )}

          {soundVerified && (
            <div className="zeroradio-verified-card" role="status">
              <strong>{soundVerified.summary}</strong>
              <span>{soundVerified.detail}</span>
              <div className="carry-action-row">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setSoundVerified(null);
                    setSingleCardId(null);
                    setView("hub");
                  }}
                >
                  Done
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setSoundVerified(null)}
                >
                  {soundRole === "send" ? "Send again" : "Listen for more"}
                </button>
              </div>
            </div>
          )}

          {soundRole === "send" ? (
            <>
              <div className="walking-round-tabs" role="tablist" aria-label="Audio clarity">
                <button
                  type="button"
                  role="tab"
                  aria-selected={soundProfile === "radio_safe"}
                  className="walking-round-tab"
                  onClick={() => setSoundProfile("radio_safe")}
                >
                  Walkie-talkie safe
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={soundProfile === "room_fast"}
                  className="walking-round-tab"
                  onClick={() => setSoundProfile("room_fast")}
                >
                  Across a table
                </button>
              </div>

              {(soundPlaying || soundPlayPct > 0) && !soundVerified && (
                <div>
                  <p className="zeroradio-status-line">
                    {soundPlaying
                      ? `${soundStatusText} · ${soundPlaySecLeft.toFixed(1)} s left (${soundPlayPct}%)`
                      : soundStatusText}
                  </p>
                  <div className="zeroradio-rule-track" aria-hidden="true">
                    <div className="zeroradio-rule-fill" style={{ width: `${soundPlayPct}%` }} />
                  </div>
                </div>
              )}

              <div className="carry-status-table">
                <div className="carry-status-row">
                  <span>Sending</span>
                  <b>
                    {activeSingleCard
                      ? `1 notice (~${estimatedSoundSec.toFixed(1)} s)`
                      : `${compactSendList.length} ${packetScope === "urgent" ? "urgent" : "open"} ${compactSendList.length === 1 ? "notice" : "notices"} (~${estimatedSoundSec.toFixed(1)} s)`}
                  </b>
                </div>
                {activeSingleCard && (
                  <div className="carry-status-row">
                    <span>Notice</span>
                    <b>{activeSingleCard.summary}</b>
                  </div>
                )}
                <div className="carry-status-row">
                  <span>Check</span>
                  <b>Signed by this phone · error-protected</b>
                </div>
              </div>

              <div className="carry-action-row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!preparedBytes || soundPlaying}
                  onClick={() => void handlePlaySound()}
                >
                  {soundPlaying ? "Playing sound…" : "Play sound now"}
                </button>
              </div>
            </>
          ) : (
            <>
              {(soundListening || soundRxPct > 0) && !soundVerified && (
                <div>
                  <p className="zeroradio-status-line is-device">{soundStatusText}</p>
                  <div className="zeroradio-rule-track" aria-hidden="true">
                    <div
                      className={`zeroradio-rule-fill is-device${soundRxPct === 0 ? " is-indeterminate" : ""}`}
                      style={soundRxPct > 0 ? { width: `${soundRxPct}%` } : undefined}
                    />
                  </div>
                </div>
              )}

              <div className="carry-action-row">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => void handleStartListening()}
                >
                  {soundListening ? "Stop listening" : "Listen now"}
                </button>
              </div>
            </>
          )}

          <span className="visually-hidden" role="status" aria-live="polite">
            {soundLiveStatus}
          </span>

          <details className="zeroradio-more-options">
            <summary>More options</summary>
            <div className="carry-section">
              {!activeSingleCard && (
                <div className="walking-round-tabs" role="tablist" aria-label="Which notices to send">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={packetScope === "urgent"}
                    className="walking-round-tab"
                    onClick={() => setPacketScope("urgent")}
                  >
                    Urgent first
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={packetScope === "all"}
                    className="walking-round-tab"
                    onClick={() => setPacketScope("all")}
                  >
                    All open
                  </button>
                </div>
              )}
              <div className="carry-action-row">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!preparedBytes}
                  onClick={() => void handleRunSoundSelfCheck()}
                >
                  Check sound signal on this phone
                </button>
              </div>
            </div>
          </details>
        </div>
      )}
    </>
  );

  if (inline) {
    if (!isOpen) return null;
    return (
      <section aria-labelledby={titleId}>
        <div className="sec-head" style={{ paddingTop: 0 }}>
          <h2 id={titleId} className="firstrun-heading" style={{ fontSize: "1.4rem" }}>
            Carry
          </h2>
          <button type="button" className="btn-text" onClick={onClose}>
            Close
          </button>
        </div>
        {bodyContent}
      </section>
    );
  }

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog sheet-dialog--mobile-full walking-round-dialog"
      aria-labelledby={titleId}
    >
      {view === "hub" && map && (
        <div className="carry-map-preview">
          <div className="carry-map-caption">
            <b>{boardName} round</b>
            <span>
              {tour && tour.stops.length > 0
                ? `${Math.round(tour.totalDistanceM).toLocaleString()} m · ${Math.round(tour.totalMinutes)} min`
                : "No loop yet"}
            </span>
          </div>
          <NightMap
            boardName={boardName}
            map={map}
            placedCards={[...placedCards]}
            selectedCardId={null}
            dimmedCardIds={EMPTY_DIMMED_IDS}
            activeRoute={null}
            hazardGraph={graph}
            topology={topology}
            focusedIsland={null}
            streetLastHeardMs={streetLastHeardMs}
            nowMs={nowMs}
            hideKey
            compactControls
            walkingTour={tour}
            onSelectCard={(card) => {
              if (onSelectCardId) {
                onClose();
                onSelectCardId(card.id);
              }
            }}
            onClearSelection={() => {}}
          />
        </div>
      )}
      <div className="dialog-header">
        <h1 id={titleId} className="firstrun-heading">
          Carry
        </h1>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>
      <div className="dialog-body">{bodyContent}</div>
    </dialog>
  );
}
