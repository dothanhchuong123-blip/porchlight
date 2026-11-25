import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  decodeAudioToPacket,
  encodePacketToAudio,
  estimateAcousticDurationSec,
  type AcousticProfile,
  type AcousticRxProgress,
} from "../../lib/acousticModem";
import { playAcousticWaveform, startAcousticCapture } from "../../lib/acousticWorklet";
import { FountainDecoder, FountainEncoder } from "../../lib/fountain";
import {
  PACKET_TYPE_CALIBRATION_PROFILE,
  PACKET_TYPE_COMPACT_CARDS,
  PACKET_TYPE_SORT_REQUEST,
  PACKET_TYPE_SORT_RESPONSE,
  buildStreetDictionary,
  compactCardToCardDoc,
  decodeWirePacket,
  encodeWirePacket,
  type CompactCardInput,
} from "../../lib/porchCodec";
import {
  createQrCameraScanner,
  encodeQrAlphanumeric,
  isNativeBarcodeDetectorAvailable,
  renderQrToCanvas,
} from "../../lib/qrBridge";
import type { CalibrationProfileDoc, CardDoc } from "../../lib/types";
import { useModalDialog } from "../../lib/useModalDialog";
import {
  generateEd25519Identity,
  type Ed25519KeyIdentity,
  type RelaySortRequest,
  type RelaySortResponse,
} from "../../lib/zeroRadioLending";
import "./zeroradio.css";

export type ZeroRadioCarrierTab = "qr" | "sound";
export type ZeroRadioDirection = "send" | "receive";
export type QrCadence = "slow" | "standard" | "manual";

export interface ZeroRadioModalProps {
  isOpen: boolean;
  onClose: () => void;
  boardId: string;
  streetNames: readonly string[];
  cards: readonly CardDoc[];
  calibrationProfile?: CalibrationProfileDoc | null;
  signingIdentity?: Ed25519KeyIdentity | null;
  onImportedCards?: (cards: CardDoc[]) => void;
  onImportedCalibration?: (profile: CalibrationProfileDoc) => void;
  onSortRequestReceived?: (request: RelaySortRequest) => Promise<RelaySortResponse | null> | void;
  onSortResponseReceived?: (response: RelaySortResponse) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function cardsToCompactInputs(cards: readonly CardDoc[]): CompactCardInput[] {
  return cards.slice(0, 60).map((card) => ({
    id: card.id,
    kind: card.kind,
    category: card.category,
    urgency: card.urgency,
    status: card.status,
    aiSource: card.aiSource,
    relayHops: card.relayHops ?? 0,
    street: card.street ?? null,
    locationHint: card.locationHint ?? null,
    peopleCount: card.peopleCount ?? null,
    clientCreatedAt: card.clientCreatedAt,
    summary: card.summary,
    authorName: card.authorName,
    hazard: card.hazard ? { blockage: card.hazard.blockage } : null,
    deadline: card.deadline ? { hoursRemaining: card.deadline.hoursRemaining } : null,
    needsSecondCheck: Boolean(card.needsSecondCheck),
  }));
}

export function ZeroRadioModal({
  isOpen,
  onClose,
  boardId,
  streetNames,
  cards,
  calibrationProfile = null,
  signingIdentity = null,
  onImportedCards,
  onImportedCalibration,
  onSortRequestReceived,
  onSortResponseReceived,
}: ZeroRadioModalProps) {
  const titleId = useId();
  const dialogRef = useModalDialog({
    isOpen,
    onClose,
    lightDismiss: true,
  });

  const [tab, setTab] = useState<ZeroRadioCarrierTab>("qr");
  const [direction, setDirection] = useState<ZeroRadioDirection>("send");
  const [includeCalibration, setIncludeCalibration] = useState(Boolean(calibrationProfile));
  const [qrCadence, setQrCadence] = useState<QrCadence>(() =>
    prefersReducedMotion() ? "manual" : "standard",
  );
  const [acousticProfile, setAcousticProfile] = useState<AcousticProfile>("radio_safe");

  const [ephemeralIdentity, setEphemeralIdentity] = useState<Ed25519KeyIdentity | null>(null);
  const activeIdentity = signingIdentity ?? ephemeralIdentity;

  const streetDict = useMemo(() => buildStreetDictionary(streetNames), [streetNames]);

  // Packet building state
  const [qrSendPayloadKind, setQrSendPayloadKind] = useState<"cards" | "calibration" | "sort_response">("cards");
  const [cardsPacket, setCardsPacket] = useState<Uint8Array | null>(null);
  const [calPacket, setCalPacket] = useState<Uint8Array | null>(null);
  const [sortResponsePacket, setSortResponsePacket] = useState<Uint8Array | null>(null);
  const [frameIndex, setFrameIndex] = useState(0);
  const [totalParts, setTotalParts] = useState(1);
  const [qrCurrentDroplet, setQrCurrentDroplet] = useState<string>("");

  // QR receiver state
  const [qrScanProgress, setQrScanProgress] = useState<{
    solved: number;
    k: number;
    received: number;
  }>({ solved: 0, k: 0, received: 0 });
  const [qrStatusText, setQrStatusText] = useState("Point camera at a Porchlight optical QR stream");
  const [qrErrorText, setQrErrorText] = useState<string | null>(null);
  const [manualDropletInput, setManualDropletInput] = useState("");
  const [cameraActive, setCameraActive] = useState(false);

  // Sound sender/receiver state
  const [isSendingAudio, setIsSendingAudio] = useState(false);
  const [isListeningAudio, setIsListeningAudio] = useState(false);
  const [soundProgress, setSoundProgress] = useState<AcousticRxProgress>({
    phase: "listening",
    message: "Ready to send or listen by sound",
    bytesReceived: 0,
    bytesExpected: 0,
    errorsCorrected: 0,
  });
  const [soundError, setSoundError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const encoderRef = useRef<FountainEncoder | null>(null);
  const decoderRef = useRef<FountainDecoder>(new FountainDecoder());
  const audioStopRef = useRef<(() => Promise<void>) | null>(null);

  // Ensure an Ed25519 identity is available when modal opens
  useEffect(() => {
    if (!isOpen || signingIdentity || ephemeralIdentity) return;
    let cancelled = false;
    void generateEd25519Identity().then((id) => {
      if (!cancelled) setEphemeralIdentity(id);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, signingIdentity, ephemeralIdentity]);

  // Encode outgoing PorchWirePacket whenever inputs change while open
  useEffect(() => {
    if (!isOpen || !activeIdentity) return;
    let cancelled = false;

    const buildPackets = async () => {
      const compactInputs = cardsToCompactInputs(cards);
      const encodedCards = await encodeWirePacket({
        boardId,
        streetDict,
        identity: activeIdentity,
        body: { packetType: PACKET_TYPE_COMPACT_CARDS, cards: compactInputs },
      });

      let encodedCal: Uint8Array | null = null;
      if (includeCalibration && calibrationProfile && calibrationProfile.sig) {
        encodedCal = await encodeWirePacket({
          boardId,
          streetDict,
          identity: activeIdentity,
          body: { packetType: PACKET_TYPE_CALIBRATION_PROFILE, profile: calibrationProfile },
        });
      }

      if (cancelled) return;
      setCardsPacket(encodedCards);
      setCalPacket(encodedCal);

      const primary =
        qrSendPayloadKind === "calibration" && encodedCal
          ? encodedCal
          : qrSendPayloadKind === "sort_response" && sortResponsePacket
            ? sortResponsePacket
            : encodedCards;
      const enc = new FountainEncoder(primary, (Date.now() & 0xffff) || 0x1234);
      encoderRef.current = enc;
      const first = enc.nextDroplet();
      setFrameIndex(1);
      setTotalParts(enc.k);
      setQrCurrentDroplet(first.base45);
    };

    void buildPackets();
    return () => {
      cancelled = true;
    };
  }, [
    isOpen,
    activeIdentity,
    boardId,
    streetDict,
    cards,
    includeCalibration,
    calibrationProfile,
    qrSendPayloadKind,
    sortResponsePacket,
  ]);

  // Render active QR droplet onto canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !qrCurrentDroplet || !isOpen || tab !== "qr" || direction !== "send") return;
    const matrix = encodeQrAlphanumeric(qrCurrentDroplet);
    renderQrToCanvas(canvas, matrix, {
      darkColor: "#1a1814",
      lightColor: "#f6f2ea",
      modulePx: 4,
      quietZoneModules: 4,
    });
  }, [qrCurrentDroplet, isOpen, tab, direction]);

  // Animate QR droplets when cadence is slow (4 fps) or standard (6 fps)
  useEffect(() => {
    if (!isOpen || tab !== "qr" || direction !== "send" || qrCadence === "manual") return;
    const intervalMs = qrCadence === "slow" ? 250 : 167;
    const id = window.setInterval(() => {
      const enc = encoderRef.current;
      if (!enc) return;
      const droplet = enc.nextDroplet();
      setFrameIndex((prev) => prev + 1);
      setQrCurrentDroplet(droplet.base45);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [isOpen, tab, direction, qrCadence]);

  const handleVerifiedWirePacket = async (
    packetBytes: Uint8Array,
    carrier: "qr" | "sound",
    errorsFixed: number = 0,
  ) => {
    const decoded = await decodeWirePacket({
      packetBytes,
      expectedBoardId: boardId,
      streetDict,
    });
    if (!decoded.ok) {
      if (carrier === "qr") {
        setQrErrorText(decoded.reason);
      } else {
        setSoundError(decoded.reason);
      }
      return;
    }

    const nowMs = Date.now();
    switch (decoded.packet.body.packetType) {
      case PACKET_TYPE_COMPACT_CARDS: {
        const imported = decoded.packet.body.cards.map((compact) =>
          compactCardToCardDoc(compact, {
            carrier,
            senderPubKeyBase64: decoded.packet.senderPubKeyBase64,
            signatureBase64: decoded.packet.signatureBase64,
            receivedAtMs: nowMs,
          }),
        );
        onImportedCards?.(imported);
        const msg =
          errorsFixed > 0
            ? `Reed-Solomon fixed ${errorsFixed} byte errors · Verified Ed25519 · added ${imported.length} notices`
            : `Verified Ed25519 · added ${imported.length} notices`;
        if (carrier === "qr") {
          setQrStatusText(msg);
          setQrErrorText(null);
        } else {
          setSoundProgress({
            phase: "verified",
            message: msg,
            bytesReceived: packetBytes.length,
            bytesExpected: packetBytes.length,
            errorsCorrected: errorsFixed,
          });
          setSoundError(null);
        }
        break;
      }
      case PACKET_TYPE_CALIBRATION_PROFILE: {
        onImportedCalibration?.(decoded.packet.body.profile);
        const msg = `Verified coordinator Ed25519 · updated safety rules v${decoded.packet.body.profile.version}`;
        if (carrier === "qr") {
          setQrStatusText(msg);
          setQrErrorText(null);
        } else {
          setSoundProgress({
            phase: "verified",
            message: msg,
            bytesReceived: packetBytes.length,
            bytesExpected: packetBytes.length,
            errorsCorrected: errorsFixed,
          });
          setSoundError(null);
        }
        break;
      }
      case PACKET_TYPE_SORT_REQUEST: {
        const reply = await onSortRequestReceived?.(decoded.packet.body.request);
        let msg = "Verified neighbor compute request";
        if (reply && activeIdentity) {
          const encodedReply = await encodeWirePacket({
            boardId,
            streetDict,
            identity: activeIdentity,
            body: { packetType: PACKET_TYPE_SORT_RESPONSE, response: reply },
          });
          setSortResponsePacket(encodedReply);
          setQrSendPayloadKind("sort_response");
          msg = "Sorted neighbor note · reply ready to send back";
        }
        if (carrier === "qr") {
          setQrStatusText(msg);
        } else {
          setSoundProgress({
            phase: "verified",
            message: msg,
            bytesReceived: packetBytes.length,
            bytesExpected: packetBytes.length,
            errorsCorrected: errorsFixed,
          });
        }
        break;
      }
      case PACKET_TYPE_SORT_RESPONSE: {
        onSortResponseReceived?.(decoded.packet.body.response);
        const msg = "Verified neighbor on-device sort response";
        if (carrier === "qr") {
          setQrStatusText(msg);
        } else {
          setSoundProgress({
            phase: "verified",
            message: msg,
            bytesReceived: packetBytes.length,
            bytesExpected: packetBytes.length,
            errorsCorrected: errorsFixed,
          });
        }
        break;
      }
      default: {
        const msg = `Verified full relay bundle (${decoded.packet.body.cards.length} notices)`;
        if (carrier === "qr") setQrStatusText(msg);
        break;
      }
    }
  };

  const ingestQrDroplet = (raw: string) => {
    try {
      const status = decoderRef.current.addBase45Droplet(raw);
      const droppedEst = Math.max(0, status.receivedDroplets - status.solvedCount);
      setQrScanProgress({
        solved: status.solvedCount,
        k: status.k,
        received: status.receivedDroplets,
      });
      if (!status.complete) {
        setQrStatusText(
          status.k > 0
            ? `Scanned ${status.solvedCount} of ${status.k} parts (${droppedEst} drops auto-recovering)`
            : "Reading optical QR frame…",
        );
        return;
      }
      setQrStatusText("All parts received · checking Ed25519 signature…");
      void handleVerifiedWirePacket(status.data, "qr", 0);
    } catch (err) {
      setQrErrorText(err instanceof Error ? err.message : "Invalid QR droplet frame");
    }
  };

  // Manage QR camera scanner lifecycle when in QR receive mode
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!isOpen || tab !== "qr" || direction !== "receive" || !cameraActive || !videoEl) {
      return;
    }
    const scanner = createQrCameraScanner(
      videoEl,
      (rawValue) => ingestQrDroplet(rawValue),
      (errMsg) => {
        setQrErrorText(errMsg);
        setCameraActive(false);
      },
    );
    return () => {
      scanner.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, tab, direction, cameraActive]);

  // Clean up audio capture when modal closes or switches
  useEffect(() => {
    if (!isOpen) {
      void audioStopRef.current?.();
      audioStopRef.current = null;
      setIsListeningAudio(false);
      setCameraActive(false);
    }
  }, [isOpen]);

  const handleStepNextFrame = () => {
    const enc = encoderRef.current;
    if (!enc) return;
    const droplet = enc.nextDroplet();
    setFrameIndex((prev) => prev + 1);
    setQrCurrentDroplet(droplet.base45);
  };

  const handleResetQrScanner = () => {
    decoderRef.current = new FountainDecoder();
    setQrScanProgress({ solved: 0, k: 0, received: 0 });
    setQrErrorText(null);
    setQrStatusText("Point camera at a Porchlight optical QR stream");
  };

  const handleSendSound = async () => {
    const packet = cardsPacket;
    if (!packet || isSendingAudio) return;
    setSoundError(null);
    setIsSendingAudio(true);
    try {
      const pcm = encodePacketToAudio(packet, acousticProfile);
      await playAcousticWaveform(pcm);
      if (calPacket) {
        const calPcm = encodePacketToAudio(calPacket, acousticProfile);
        await playAcousticWaveform(calPcm);
      }
    } catch (err) {
      setSoundError(err instanceof Error ? err.message : "Unable to play audio");
    } finally {
      setIsSendingAudio(false);
    }
  };

  const handleToggleListenSound = async () => {
    if (isListeningAudio) {
      await audioStopRef.current?.();
      audioStopRef.current = null;
      setIsListeningAudio(false);
      return;
    }

    setSoundError(null);
    setSoundProgress({
      phase: "listening",
      message: "Listening for radio/sound signal…",
      bytesReceived: 0,
      bytesExpected: 0,
      errorsCorrected: 0,
    });

    try {
      const handle = await startAcousticCapture({
        onProgress: (p) => setSoundProgress(p),
        onPacket: (decoded) => {
          void handleVerifiedWirePacket(
            decoded.packetBytes,
            "sound",
            decoded.headerErrorsFixed + decoded.payloadErrorsFixed,
          );
        },
        onError: (msg) => setSoundError(msg),
      });
      audioStopRef.current = handle.stop;
      setIsListeningAudio(true);
    } catch (err) {
      setSoundError(err instanceof Error ? err.message : "Microphone unavailable");
    }
  };

  const handleDecodeTestLoopback = async () => {
    if (!cardsPacket) return;
    setSoundError(null);
    const pcm = encodePacketToAudio(cardsPacket, acousticProfile);
    const res = decodeAudioToPacket(pcm, (p) => setSoundProgress(p));
    if (!res.ok) {
      setSoundError(res.reason);
      return;
    }
    await handleVerifiedWirePacket(
      res.packetBytes,
      "sound",
      res.headerErrorsFixed + res.payloadErrorsFixed,
    );
  };

  const totalPacketBytes = (cardsPacket?.length ?? 0) + (calPacket?.length ?? 0);
  const estDurationSec =
    cardsPacket !== null ? estimateAcousticDurationSec(cardsPacket.length, acousticProfile) : 0;
  const noticeCount = Math.min(cards.length, 60);
  const hasCal = Boolean(calibrationProfile && calibrationProfile.sig);
  const qrProgressPct =
    qrScanProgress.k > 0
      ? Math.min(100, Math.round((qrScanProgress.solved / qrScanProgress.k) * 100))
      : 0;
  const soundProgressPct =
    soundProgress.bytesExpected > 0
      ? Math.min(100, Math.round((soundProgress.bytesReceived / soundProgress.bytesExpected) * 100))
      : 0;

  return (
    <dialog
      ref={dialogRef}
      className="sheet-dialog zeroradio-dialog"
      aria-labelledby={titleId}
    >
      <div className="dialog-header">
        <h2 id={titleId} className="firstrun-heading">
          Share without signal
        </h2>
        <button type="button" className="btn-text" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="dialog-body">
        <div className="zeroradio-tabs" role="tablist" aria-label="Zero-radio carrier">
          <button
            type="button"
            role="tab"
            className="zeroradio-tab"
            aria-selected={tab === "qr"}
            onClick={() => setTab("qr")}
          >
            Optical QR
          </button>
          <button
            type="button"
            role="tab"
            className="zeroradio-tab"
            aria-selected={tab === "sound"}
            onClick={() => setTab("sound")}
          >
            Sound
          </button>
        </div>

        <div className="zeroradio-mode-row">
          <div className="zeroradio-toggle-group">
            <button
              type="button"
              className="zeroradio-subtab"
              aria-pressed={direction === "send"}
              onClick={() => setDirection("send")}
            >
              Send
            </button>
            <button
              type="button"
              className="zeroradio-subtab"
              aria-pressed={direction === "receive"}
              onClick={() => setDirection("receive")}
            >
              Receive
            </button>
          </div>

          {direction === "send" && hasCal ? (
            <label>
              <input
                type="checkbox"
                checked={includeCalibration}
                onChange={(e) => setIncludeCalibration(e.target.checked)}
              />{" "}
              Include safety rules
            </label>
          ) : null}
        </div>

        <div className="zeroradio-meta-row">
          <span>
            {qrSendPayloadKind === "sort_response"
              ? "Signed neighbor sort reply ready"
              : qrSendPayloadKind === "calibration"
                ? "Signed safety calibration bundle"
                : `${noticeCount} board notices packed`}
          </span>
          <span>
            {qrSendPayloadKind === "sort_response"
              ? `${sortResponsePacket?.length ?? 0} bytes · Ed25519 signed`
              : qrSendPayloadKind === "calibration"
                ? `${calPacket?.length ?? 0} bytes · Ed25519 signed`
                : `${totalPacketBytes} bytes · Ed25519 signed`}
          </span>
        </div>

        {direction === "send" && (hasCal || sortResponsePacket) ? (
          <div className="zeroradio-toggle-group" role="group" aria-label="Outgoing packet type">
            <button
              type="button"
              className="zeroradio-subtab"
              aria-pressed={qrSendPayloadKind === "cards"}
              onClick={() => setQrSendPayloadKind("cards")}
            >
              Board notices
            </button>
            {hasCal && calPacket ? (
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={qrSendPayloadKind === "calibration"}
                onClick={() => setQrSendPayloadKind("calibration")}
              >
                Safety rules
              </button>
            ) : null}
            {sortResponsePacket ? (
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={qrSendPayloadKind === "sort_response"}
                onClick={() => setQrSendPayloadKind("sort_response")}
              >
                Sort reply
              </button>
            ) : null}
          </div>
        ) : null}

        {tab === "qr" && direction === "send" ? (
          <>
            <div className="zeroradio-qr-frame">
              <canvas
                ref={canvasRef}
                className="zeroradio-qr-canvas"
                aria-label="Porchlight rateless optical QR stream"
              />
            </div>

            <p className="zeroradio-status-line">
              Showing {noticeCount} notices
              {includeCalibration && hasCal ? " + safety rules" : ""} · {totalParts} parts · frame{" "}
              {frameIndex} · keep screen steady
            </p>

            <div className="zeroradio-toggle-group" aria-label="QR playback speed">
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={qrCadence === "slow"}
                onClick={() => setQrCadence("slow")}
              >
                Slow 4 fps
              </button>
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={qrCadence === "standard"}
                onClick={() => setQrCadence("standard")}
              >
                Standard 6 fps
              </button>
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={qrCadence === "manual"}
                onClick={() => setQrCadence("manual")}
              >
                Step manually
              </button>
            </div>

            {qrCadence === "manual" ? (
              <div className="zeroradio-actions">
                <button type="button" className="btn-secondary" onClick={handleStepNextFrame}>
                  Next frame
                </button>
              </div>
            ) : null}
          </>
        ) : null}

        {tab === "qr" && direction === "receive" ? (
          <>
            <div className="zeroradio-rule-track" aria-hidden="true">
              <div
                className="zeroradio-rule-fill"
                style={{ width: `${qrProgressPct}%` }}
              />
            </div>

            <p
              className={`zeroradio-status-line ${qrErrorText ? "is-error" : qrStatusText.startsWith("Verified") ? "is-verified" : ""}`}
            >
              {qrErrorText ?? qrStatusText}
            </p>

            {cameraActive ? (
              <div className="zeroradio-camera-box">
                <video ref={videoRef} className="zeroradio-camera-video" playsInline muted />
              </div>
            ) : null}

            <div className="zeroradio-actions">
              {isNativeBarcodeDetectorAvailable() ? (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setQrErrorText(null);
                    setCameraActive((prev) => !prev);
                  }}
                >
                  {cameraActive ? "Stop camera" : "Start QR camera"}
                </button>
              ) : null}

              <div className="zeroradio-field">
                <label htmlFor="zr-droplet-paste">Paste droplet code (Base45 fallback)</label>
                <textarea
                  id="zr-droplet-paste"
                  className="zeroradio-textarea"
                  value={manualDropletInput}
                  onChange={(e) => setManualDropletInput(e.target.value)}
                  placeholder="Paste one Base45 QR payload line…"
                />
              </div>
              <button
                type="button"
                className="btn-secondary"
                disabled={!manualDropletInput.trim()}
                onClick={() => {
                  ingestQrDroplet(manualDropletInput);
                  setManualDropletInput("");
                }}
              >
                Add QR droplet
              </button>
              <button type="button" className="btn-text" onClick={handleResetQrScanner}>
                Reset scan session
              </button>
            </div>
          </>
        ) : null}

        {tab === "sound" && direction === "send" ? (
          <>
            <div className="zeroradio-toggle-group" aria-label="Sound modulation mode">
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={acousticProfile === "radio_safe"}
                onClick={() => setAcousticProfile("radio_safe")}
              >
                Walkie-talkie safe (200 bps)
              </button>
              <button
                type="button"
                className="zeroradio-subtab"
                aria-pressed={acousticProfile === "room_fast"}
                onClick={() => setAcousticProfile("room_fast")}
              >
                Room fast (300 bps)
              </button>
            </div>

            <div className="zeroradio-rule-track" aria-hidden="true">
              <div
                className={`zeroradio-rule-fill ${isSendingAudio ? "is-indeterminate" : ""}`}
                style={isSendingAudio ? undefined : { width: "0%" }}
              />
            </div>

            <p className={`zeroradio-status-line ${soundError ? "is-error" : ""}`}>
              {soundError ??
                `Sending ${noticeCount} notices by sound (${estDurationSec.toFixed(1)} s) — hold near walkie-talkie mic`}
            </p>

            <div className="zeroradio-actions">
              <button
                type="button"
                className="btn-primary"
                disabled={!cardsPacket || isSendingAudio}
                onClick={() => {
                  void handleSendSound();
                }}
              >
                {isSendingAudio ? "Playing sound burst…" : "Send by sound"}
              </button>
            </div>
          </>
        ) : null}

        {tab === "sound" && direction === "receive" ? (
          <>
            <div className="zeroradio-rule-track" aria-hidden="true">
              <div
                className={`zeroradio-rule-fill ${
                  isListeningAudio && soundProgress.bytesExpected === 0
                    ? "is-indeterminate"
                    : ""
                }`}
                style={
                  isListeningAudio && soundProgress.bytesExpected === 0
                    ? undefined
                    : { width: `${soundProgressPct}%` }
                }
              />
            </div>

            <p
              className={`zeroradio-status-line ${
                soundError
                  ? "is-error"
                  : soundProgress.phase === "verified"
                    ? "is-verified"
                    : ""
              }`}
            >
              {soundError ?? soundProgress.message}
            </p>

            <div className="zeroradio-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  void handleToggleListenSound();
                }}
              >
                {isListeningAudio ? "Stop listening" : "Listen with microphone"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                disabled={!cardsPacket}
                onClick={() => {
                  void handleDecodeTestLoopback();
                }}
              >
                Verify local DSP loopback
              </button>
            </div>
          </>
        ) : null}
      </div>
    </dialog>
  );
}
