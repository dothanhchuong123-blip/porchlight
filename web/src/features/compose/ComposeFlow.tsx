import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import { getKindVerb, getMarginBadge, NO_STREET_LABEL, streetOf } from "../../lib/display";
import { checkDuplicateForDraft, type DuplicateMatch } from "../../lib/duplicates";
import {
  CATEGORY_LABELS,
  formatRelativeTime,
  KIND_LABELS,
  URGENCY_LABELS,
} from "../../lib/format";
import { countMarkSteps, findMarks } from "../../lib/marks";
import {
  hasUnclearMarker,
  preparePhotoForReading,
  revokePhotoPreview,
  splitTranscript,
  type PreparedPhoto,
  type TranscriptNote,
} from "../../lib/photo";
import type { MapWithOptionalCenter } from "../../lib/placement";
import { ON_DEVICE_MAX_CHARS, routeNote } from "../../lib/router";
import {
  PHOTO_OFFLINE_NO_MODEL_MESSAGE,
  readPhotoNotes,
  structureNote,
} from "../../lib/structurer";
import {
  CATEGORIES,
  KINDS,
  URGENCIES,
  type CardDoc,
  type Category,
  type GeoPoint,
  type InputKind,
  type Kind,
  type OnDeviceStatus,
  type OptimisticStructuringItem,
  type ReadBy,
  type RouteCode,
  type StructuredCardDraft,
  type Urgency,
} from "../../lib/types";
import { clampCardDraft, MAX_LOCATION_LENGTH, MAX_SUMMARY_LENGTH } from "../../lib/validator";
import { MARK_LEAD_MS, MARK_STEP_MS, NoteMarkup } from "./NoteMarkup";

const USE_GPS_STORAGE_KEY = "porchlight.useGps";
const GPS_READ_TIMEOUT_MS = 8000;

export type ComposeStep =
  | "write"
  | "photo-reading"
  | "photo-transcript"
  | "structuring"
  | "review";

function readStoredUseGps(): boolean {
  try {
    return window.localStorage.getItem(USE_GPS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeStoredUseGps(enabled: boolean): void {
  try {
    window.localStorage.setItem(USE_GPS_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Ignore storage quota / private mode failures.
  }
}

interface GpsReadResult {
  geo: GeoPoint | null;
  denied: boolean;
}

function readGpsPosition(): Promise<GpsReadResult> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    return Promise.resolve({ geo: null, denied: false });
  }
  return new Promise((resolve) => {
    let settled = false;
    const guardTimer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve({ geo: null, denied: false });
      }
    }, GPS_READ_TIMEOUT_MS + 200);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(guardTimer);
        const { latitude, longitude, accuracy } = pos.coords;
        if (
          Number.isFinite(latitude) &&
          Number.isFinite(longitude) &&
          Number.isFinite(accuracy) &&
          accuracy >= 0 &&
          accuracy <= 5000
        ) {
          resolve({
            geo: { lat: latitude, lng: longitude, accuracyM: Math.round(accuracy) },
            denied: false,
          });
        } else {
          resolve({ geo: null, denied: false });
        }
      },
      (err) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(guardTimer);
        resolve({ geo: null, denied: err.code === 1 });
      },
      {
        enableHighAccuracy: true,
        timeout: GPS_READ_TIMEOUT_MS,
        maximumAge: 60_000,
      },
    );
  });
}

function formatSeconds(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`;
}

/** Says plainly where the note was sorted. On-device runs also say the words stayed put. */
function sortedStatus(
  group: Pick<ReviewNoteGroup, "aiSource" | "routeCode" | "latencyMs">,
  offline: boolean,
): string {
  const time = formatSeconds(group.latencyMs);
  if (group.aiSource === "on_device") {
    return offline
      ? `Sorted on this phone in ${time}, with no signal. Your note never left it.`
      : `Sorted on this phone in ${time}. Your note never left it.`;
  }
  if (group.routeCode === "cloud_retry_invalid_output") {
    return `Sorted in the cloud in ${time}. This phone's answer didn't check out.`;
  }
  return `Sorted in the cloud in ${time}.`;
}

/** True when the summary already reads like the quote, so "from …" would just repeat it. */
function quoteEchoesSummary(quote: string, summary: string): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const q = norm(quote);
  const s = norm(summary);
  return s.includes(q) || q.includes(s);
}

function tallyFor(items: readonly StructuredCardDraft[]): string {
  const count = (k: Kind) => items.filter((i) => i.kind === k).length;
  const parts = [`${items.length} ${items.length === 1 ? "post" : "posts"} found`];
  const needs = count("need");
  const offers = count("offer");
  const updates = count("info");
  if (needs) parts.push(`${needs} ${needs === 1 ? "need" : "needs"}`);
  if (offers) parts.push(`${offers} ${offers === 1 ? "offer" : "offers"}`);
  if (updates) parts.push(`${updates} ${updates === 1 ? "update" : "updates"}`);
  const streets = new Set(
    items.map((i) => streetOf(i.locationHint)).filter((s) => s !== NO_STREET_LABEL),
  );
  if (streets.size > 0) parts.push(`${streets.size} ${streets.size === 1 ? "street" : "streets"}`);
  return parts.join(" · ");
}

function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(file.name);
}

interface ReviewNoteGroup {
  groupId: string;
  rawText: string;
  items: StructuredCardDraft[];
  aiSource: "on_device" | "cloud";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number;
  modelVersion: string;
  warnings: string[];
}

interface ReviewSession {
  inputKind: InputKind;
  readBy: ReadBy;
  readLatencyMs: number | null;
  geo: GeoPoint | null;
  groups: ReviewNoteGroup[];
}

interface PhotoNotice {
  message: string;
  canRetry: boolean;
}

export interface ComposeConfirmPayload {
  rawText: string;
  items: StructuredCardDraft[];
  aiSource: "on_device" | "cloud";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number;
  modelVersion: string;
  inputKind?: InputKind;
  readBy?: ReadBy;
  geo: GeoPoint | null;
}

export interface ComposeQueuePayload {
  rawText: string;
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  inputKind?: InputKind;
  readBy?: ReadBy;
  geo: GeoPoint | null;
}

export interface ComposeFlowProps {
  boardName: string;
  knownStreets?: readonly string[];
  cards?: readonly CardDoc[];
  map?: MapWithOptionalCenter | null;
  displayName: string;
  onEditName: () => void;
  draftText: string;
  onDraftTextChange: (next: string) => void;
  onDeviceStatus: OnDeviceStatus | null;
  photoOnDeviceStatus: OnDeviceStatus | null;
  isOnline: boolean;
  simulatedOffline: boolean;
  authorReady: boolean;
  onStartOptimistic: (item: OptimisticStructuringItem) => void;
  onUpdateOptimistic: (tempId: string, patch: Partial<OptimisticStructuringItem>) => void;
  onClearOptimistic: (tempId: string) => void;
  onConfirmCards: (payloads: readonly ComposeConfirmPayload[]) => Promise<void>;
  onQueueOfflinePost: (payload: ComposeQueuePayload) => Promise<void>;
  onCancelMobile?: () => void;
  onStepChange?: (step: ComposeStep) => void;
}

function draftKey(groupId: string, index: number): string {
  return `${groupId}:${index}`;
}

export function ComposeFlow({
  boardName,
  knownStreets,
  cards = [],
  map = null,
  displayName,
  onEditName,
  draftText,
  onDraftTextChange,
  onDeviceStatus,
  photoOnDeviceStatus,
  isOnline,
  simulatedOffline,
  authorReady,
  onStartOptimistic,
  onUpdateOptimistic,
  onClearOptimistic,
  onConfirmCards,
  onQueueOfflinePost,
  onCancelMobile,
  onStepChange,
}: ComposeFlowProps) {
  const headingId = useId();
  const textareaId = useId();
  const hintId = useId();
  const errorId = useId();
  const gpsCheckboxId = useId();
  const photoReadingHeadingId = useId();
  const photoTranscriptHeadingId = useId();

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const readingHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const transcriptHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const dragDepthRef = useRef(0);
  const readAbortRef = useRef<AbortController | null>(null);
  const lastPreparedPhotoRef = useRef<PreparedPhoto | null>(null);
  const photoPreviewUrlRef = useRef<string | null>(null);

  const [step, setStep] = useState<ComposeStep>("write");
  const [structuringText, setStructuringText] = useState("");
  const [structuringLabel, setStructuringLabel] = useState("Sorting in the cloud…");
  const [sortSource, setSortSource] = useState<"on_device" | "cloud">("cloud");
  const [activeItemKey, setActiveItemKey] = useState<string | null>(null);
  const [activeTempId, setActiveTempId] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewSession | null>(null);
  const [editingKeys, setEditingKeys] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [useGps, setUseGps] = useState<boolean>(() => readStoredUseGps());
  const [gpsDeniedNote, setGpsDeniedNote] = useState<string | null>(null);
  const [duplicateByKey, setDuplicateByKey] = useState<Record<string, DuplicateMatch>>({});
  const [dismissedDuplicates, setDismissedDuplicates] = useState<Record<string, boolean>>({});

  const [isDragOver, setIsDragOver] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [readingSource, setReadingSource] = useState<"on_device" | "cloud" | null>(null);
  const [readBy, setReadBy] = useState<ReadBy>(null);
  const [readLatencyMs, setReadLatencyMs] = useState<number | null>(null);
  const [transcriptNotes, setTranscriptNotes] = useState<TranscriptNote[]>([]);
  const [photoNotice, setPhotoNotice] = useState<PhotoNotice | null>(null);

  const reviewSessionIdRef = useRef(0);
  const sortAttemptIdRef = useRef(0);

  useEffect(() => {
    photoPreviewUrlRef.current = photoPreviewUrl;
  }, [photoPreviewUrl]);

  useEffect(() => {
    return () => {
      readAbortRef.current?.abort();
      revokePhotoPreview(photoPreviewUrlRef.current);
      lastPreparedPhotoRef.current = null;
    };
  }, []);

  useEffect(() => {
    onStepChange?.(step);
    if (step === "photo-reading") {
      window.requestAnimationFrame(() => readingHeadingRef.current?.focus());
    } else if (step === "photo-transcript") {
      window.requestAnimationFrame(() => transcriptHeadingRef.current?.focus());
    }
  }, [step, onStepChange]);

  const effectiveStatus: OnDeviceStatus = onDeviceStatus ?? "unavailable";
  const effectivePhotoStatus: OnDeviceStatus = photoOnDeviceStatus ?? "unavailable";
  const effectiveOnline = isOnline && !simulatedOffline;

  const previewDecision = useMemo(
    () =>
      routeNote({
        text: draftText,
        onDeviceStatus: effectiveStatus,
        isOnline,
        simulatedOffline,
      }),
    [draftText, effectiveStatus, isOnline, simulatedOffline],
  );

  const trimmed = draftText.trim();
  const charCount = draftText.length;

  function clearPhotoState() {
    readAbortRef.current?.abort();
    readAbortRef.current = null;
    revokePhotoPreview(photoPreviewUrlRef.current);
    photoPreviewUrlRef.current = null;
    lastPreparedPhotoRef.current = null;
    setPhotoPreviewUrl(null);
    setStreamingText("");
    setReadingSource(null);
    setReadBy(null);
    setReadLatencyMs(null);
    setTranscriptNotes([]);
    setPhotoNotice(null);
  }

  async function runPhotoRead(prepared: PreparedPhoto) {
    readAbortRef.current?.abort();
    const controller = new AbortController();
    readAbortRef.current = controller;

    setFormError(null);
    setPhotoNotice(null);
    setStreamingText("");
    setReadingSource(null);
    setReadBy(null);
    setReadLatencyMs(null);

    if (!effectiveOnline && effectivePhotoStatus !== "available") {
      setPhotoNotice({
        message: PHOTO_OFFLINE_NO_MODEL_MESSAGE,
        canRetry: false,
      });
      setStep("write");
      return;
    }

    setStep("photo-reading");

    const result = await readPhotoNotes({
      imageBase64: prepared.base64,
      mimeType: prepared.mimeType,
      photoOnDeviceStatus: effectivePhotoStatus,
      allowCloud: effectiveOnline,
      signal: controller.signal,
      onProgress: (progress) => {
        if (controller.signal.aborted) return;
        setStreamingText(progress.text);
        setReadingSource(progress.source);
      },
    });

    if (controller.signal.aborted) {
      return;
    }
    readAbortRef.current = null;

    if (!result.ok) {
      if (result.reason === "aborted") {
        return;
      }
      setPhotoNotice({
        message: result.message,
        canRetry: result.reason !== "offline_no_model",
      });
      setStep("write");
      return;
    }

    const parsedNotes = splitTranscript(result.rawTranscript);
    setReadBy(result.readBy);
    setReadLatencyMs(result.latencyMs);
    setTranscriptNotes(parsedNotes);
    setStep("photo-transcript");
  }

  async function handleSelectedPhotoFile(file: File) {
    if (!isImageFile(file)) {
      setFormError("Choose a JPEG or PNG photo of a paper note.");
      return;
    }

    setFormError(null);
    setPhotoNotice(null);
    setPreparingPhoto(true);
    try {
      const prepared = await preparePhotoForReading(file);
      revokePhotoPreview(photoPreviewUrlRef.current);
      photoPreviewUrlRef.current = prepared.previewUrl;
      lastPreparedPhotoRef.current = prepared;
      setPhotoPreviewUrl(prepared.previewUrl);
      await runPhotoRead(prepared);
    } catch {
      setFormError("Couldn't open that photo. Try another image or type the note.");
    } finally {
      setPreparingPhoto(false);
    }
  }

  function handlePhotoInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    void handleSelectedPhotoFile(file);
  }

  function handleDragEnter(event: DragEvent<HTMLElement>) {
    if (step !== "write") return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  }

  function handleDragOver(event: DragEvent<HTMLElement>) {
    if (step !== "write") return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  }

  function handleDragLeave(event: DragEvent<HTMLElement>) {
    if (step !== "write") return;
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragOver(false);
    }
  }

  function handleDrop(event: DragEvent<HTMLElement>) {
    if (step !== "write") return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const files = Array.from(event.dataTransfer.files);
    const image = files.find(isImageFile);
    if (!image) {
      if (files.length > 0) {
        setFormError("Drop a photo image (JPEG or PNG) to read it.");
      }
      return;
    }
    void handleSelectedPhotoFile(image);
  }

  function cancelPhotoReading() {
    clearPhotoState();
    setFormError(null);
    setStep("write");
  }

  function updateTranscriptNoteText(index: number, nextText: string) {
    setFormError(null);
    setTranscriptNotes((prev) =>
      prev.map((note, idx) =>
        idx === index
          ? { text: nextText, hasUnclear: hasUnclearMarker(nextText) }
          : note,
      ),
    );
  }

  function removeTranscriptNote(index: number) {
    setFormError(null);
    setTranscriptNotes((prev) => prev.filter((_, idx) => idx !== index));
  }

  function scheduleDuplicateChecks(
    groups: readonly ReviewNoteGroup[],
    geo: GeoPoint | null,
    sessionId: number,
  ) {
    groups.forEach((group) => {
      group.items.forEach((draftItem, idx) => {
        const key = draftKey(group.groupId, idx);
        void checkDuplicateForDraft({
          rawText: group.rawText,
          draft: draftItem,
          cards,
          map,
          geo,
          onDeviceStatus: effectiveStatus,
          isOnline,
          simulatedOffline,
        }).then((match) => {
          if (!match || reviewSessionIdRef.current !== sessionId) return;
          setDuplicateByKey((prev) => ({ ...prev, [key]: match }));
        });
      });
    });
  }

  async function beginStructuring() {
    setFormError(null);
    setGpsDeniedNote(null);
    if (!trimmed) {
      setFormError("Write a few words first.");
      return;
    }
    if (!authorReady) {
      setFormError("Still connecting to the board. Try again in a moment.");
      return;
    }

    const decision = routeNote({
      text: trimmed,
      onDeviceStatus: effectiveStatus,
      isOnline,
      simulatedOffline,
    });

    const gpsPromise: Promise<GpsReadResult> = useGps
      ? readGpsPosition()
      : Promise.resolve({ geo: null, denied: false });

    if (decision.route === "queue") {
      setSubmitting(true);
      try {
        const gpsResult = await gpsPromise;
        if (gpsResult.denied) {
          setGpsDeniedNote("Location wasn't shared. We'll place it by the street name.");
        }
        await onQueueOfflinePost({
          rawText: trimmed,
          routeCode: decision.code,
          routeReason: decision.reason,
          fallbackReason: null,
          inputKind: "typed",
          readBy: null,
          geo: gpsResult.geo,
        });
        clearPhotoState();
        onDraftTextChange("");
        setStep("write");
        onCancelMobile?.();
      } catch {
        setFormError("Couldn't save your note on this phone. Try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const tempId = `opt-${Date.now()}`;
    const routeTarget: "on_device" | "cloud" =
      decision.route === "on_device" ? "on_device" : "cloud";
    const statusText =
      routeTarget === "on_device"
        ? effectiveOnline
          ? "Sorting on this phone…"
          : "No signal. Sorting on this phone…"
        : "Sorting in the cloud…";

    setActiveTempId(tempId);
    setStructuringText(trimmed);
    setStructuringLabel(statusText);
    setSortSource(routeTarget);
    setStep("structuring");
    sortAttemptIdRef.current += 1;
    const attemptId = sortAttemptIdRef.current;
    onStartOptimistic({
      tempId,
      rawText: trimmed,
      routeTarget,
      routeReason: decision.reason,
      status: "structuring",
      createdAtMs: Date.now(),
    });

    const [result, gpsResult] = await Promise.all([
      structureNote(trimmed, {
        decision,
        allowCloudFallback: effectiveOnline,
        knownStreets,
      }),
      gpsPromise,
    ]);

    if (sortAttemptIdRef.current !== attemptId) {
      return;
    }

    if (gpsResult.denied) {
      setGpsDeniedNote("Location wasn't shared. We'll place it by the street name.");
    }

    if (result.status === "queued") {
      onClearOptimistic(tempId);
      setActiveTempId(null);
      try {
        await onQueueOfflinePost({
          rawText: trimmed,
          routeCode: result.routeCode,
          routeReason: result.routeReason,
          fallbackReason: result.fallbackReason,
          inputKind: "typed",
          readBy: null,
          geo: gpsResult.geo,
        });
        clearPhotoState();
        onDraftTextChange("");
        setStep("write");
        onCancelMobile?.();
      } catch {
        setStep("write");
        setFormError("Couldn't save your note on this phone. Try again.");
      }
      return;
    }

    onUpdateOptimistic(tempId, {
      status: "review",
      draftCount: result.items.length,
    });

    reviewSessionIdRef.current += 1;
    const sessionId = reviewSessionIdRef.current;
    setDuplicateByKey({});
    setDismissedDuplicates({});

    const groups: ReviewNoteGroup[] = [
      {
        groupId: "g-0",
        rawText: trimmed,
        items: result.items,
        aiSource: result.aiSource,
        routeCode: result.routeCode,
        routeReason: result.routeReason,
        fallbackReason: result.fallbackReason,
        latencyMs: result.latencyMs,
        modelVersion: result.modelVersion,
        warnings: result.warnings,
      },
    ];

    setReview({
      inputKind: "typed",
      readBy: null,
      readLatencyMs: null,
      geo: gpsResult.geo,
      groups,
    });
    setEditingKeys([]);
    setActiveItemKey(null);
    setStep("review");

    scheduleDuplicateChecks(groups, gpsResult.geo, sessionId);
  }

  async function beginSortingPhotoNotes() {
    setFormError(null);
    setGpsDeniedNote(null);

    const confirmedNotes = transcriptNotes.map((n) => n.text.trim()).filter(Boolean);
    if (confirmedNotes.length === 0) {
      setFormError("Keep at least one note, or type a note instead.");
      return;
    }
    if (!authorReady) {
      setFormError("Still connecting to the board. Try again in a moment.");
      return;
    }

    const decisions = confirmedNotes.map((noteText) =>
      routeNote({
        text: noteText,
        onDeviceStatus: effectiveStatus,
        isOnline,
        simulatedOffline,
      }),
    );

    const gpsPromise: Promise<GpsReadResult> = useGps
      ? readGpsPosition()
      : Promise.resolve({ geo: null, denied: false });

    if (decisions.every((d) => d.route === "queue")) {
      setSubmitting(true);
      try {
        const gpsResult = await gpsPromise;
        if (gpsResult.denied) {
          setGpsDeniedNote("Location wasn't shared. We'll place it by the street name.");
        }
        for (let i = 0; i < confirmedNotes.length; i += 1) {
          const decision = decisions[i];
          await onQueueOfflinePost({
            rawText: confirmedNotes[i],
            routeCode: decision.code,
            routeReason: decision.reason,
            fallbackReason: null,
            inputKind: "photo",
            readBy,
            geo: gpsResult.geo,
          });
        }
        clearPhotoState();
        setStep("write");
        onCancelMobile?.();
      } catch {
        setFormError("Couldn't save your notes on this phone. Try again.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const tempId = `opt-${Date.now()}`;
    const anyOnDevice = decisions.some((d) => d.route === "on_device");
    const routeTarget: "on_device" | "cloud" = anyOnDevice ? "on_device" : "cloud";
    const total = confirmedNotes.length;

    setActiveTempId(tempId);
    setSortSource(routeTarget);
    setStructuringText(confirmedNotes[0] ?? "");
    setStructuringLabel(
      routeTarget === "on_device"
        ? total === 1
          ? effectiveOnline
            ? "Sorting on this phone…"
            : "No signal. Sorting on this phone…"
          : `Sorting note 1 of ${total} on this phone…`
        : total === 1
          ? "Sorting in the cloud…"
          : `Sorting ${total} notes in the cloud…`,
    );
    setStep("structuring");

    sortAttemptIdRef.current += 1;
    const attemptId = sortAttemptIdRef.current;
    onStartOptimistic({
      tempId,
      rawText:
        total === 1 ? confirmedNotes[0] : `${total} notes from a photo of a paper note`,
      routeTarget,
      routeReason: decisions[0]?.reason ?? "Photo transcript",
      status: "structuring",
      createdAtMs: Date.now(),
    });

    const gpsResult = await gpsPromise;
    if (sortAttemptIdRef.current !== attemptId) return;
    if (gpsResult.denied) {
      setGpsDeniedNote("Location wasn't shared. We'll place it by the street name.");
    }

    let results: Awaited<ReturnType<typeof structureNote>>[];
    if (anyOnDevice) {
      // Run on-device calls sequentially because Chrome's LanguageModel holds one active session.
      results = [];
      for (let i = 0; i < total; i += 1) {
        if (sortAttemptIdRef.current !== attemptId) return;
        const d = decisions[i];
        setStructuringText(confirmedNotes[i]);
        setStructuringLabel(
          d.route === "on_device"
            ? total === 1
              ? effectiveOnline
                ? "Sorting on this phone…"
                : "No signal. Sorting on this phone…"
              : `Sorting note ${i + 1} of ${total} on this phone…`
            : total === 1
              ? "Sorting in the cloud…"
              : `Sorting note ${i + 1} of ${total} in the cloud…`,
        );
        const res = await structureNote(confirmedNotes[i], {
          decision: d,
          allowCloudFallback: effectiveOnline,
          knownStreets,
        });
        results.push(res);
      }
    } else {
      results = await Promise.all(
        confirmedNotes.map((noteText, i) =>
          structureNote(noteText, {
            decision: decisions[i],
            allowCloudFallback: effectiveOnline,
            knownStreets,
          }),
        ),
      );
    }

    if (sortAttemptIdRef.current !== attemptId) return;

    const groups: ReviewNoteGroup[] = [];
    for (let i = 0; i < results.length; i += 1) {
      const res = results[i];
      const noteText = confirmedNotes[i];
      if (res.status === "queued") {
        try {
          await onQueueOfflinePost({
            rawText: noteText,
            routeCode: res.routeCode,
            routeReason: res.routeReason,
            fallbackReason: res.fallbackReason,
            inputKind: "photo",
            readBy,
            geo: gpsResult.geo,
          });
        } catch {
          // Continue collecting any structured groups; surface error if nothing succeeded.
        }
        continue;
      }

      groups.push({
        groupId: `g-${i}`,
        rawText: noteText,
        items: res.items,
        aiSource: res.aiSource,
        routeCode: res.routeCode,
        routeReason: res.routeReason,
        fallbackReason: res.fallbackReason,
        latencyMs: res.latencyMs,
        modelVersion: res.modelVersion,
        warnings: res.warnings,
      });
    }

    if (groups.length === 0) {
      onClearOptimistic(tempId);
      setActiveTempId(null);
      clearPhotoState();
      setStep("write");
      onCancelMobile?.();
      return;
    }

    const totalDrafts = groups.reduce((acc, g) => acc + g.items.length, 0);
    onUpdateOptimistic(tempId, {
      status: "review",
      draftCount: totalDrafts,
    });

    reviewSessionIdRef.current += 1;
    const sessionId = reviewSessionIdRef.current;
    setDuplicateByKey({});
    setDismissedDuplicates({});

    setReview({
      inputKind: "photo",
      readBy,
      readLatencyMs,
      geo: gpsResult.geo,
      groups,
    });
    setEditingKeys([]);
    setActiveItemKey(null);
    setStep("review");

    scheduleDuplicateChecks(groups, gpsResult.geo, sessionId);
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void beginStructuring();
  }

  function handleTextareaKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
      event.preventDefault();
      void beginStructuring();
    }
  }

  function toggleEditKey(key: string) {
    setEditingKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  function updateDraftItem(groupId: string, index: number, patch: Partial<StructuredCardDraft>) {
    setReview((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        groups: prev.groups.map((group) =>
          group.groupId === groupId
            ? {
                ...group,
                items: group.items.map((item, idx) =>
                  idx === index ? { ...item, ...patch } : item,
                ),
              }
            : group,
        ),
      };
    });
  }

  function removeDraftItem(groupId: string, index: number) {
    setReview((prev) => {
      if (!prev) return prev;
      const totalDrafts = prev.groups.reduce((sum, g) => sum + g.items.length, 0);
      if (totalDrafts <= 1) return prev;
      const nextGroups = prev.groups
        .map((group) =>
          group.groupId === groupId
            ? { ...group, items: group.items.filter((_, idx) => idx !== index) }
            : group,
        )
        .filter((group) => group.items.length > 0);
      return { ...prev, groups: nextGroups };
    });

    const removedKey = draftKey(groupId, index);
    setEditingKeys((prev) =>
      prev
        .filter((k) => k !== removedKey)
        .map((k) => {
          const [gId, rawIdx] = k.split(":");
          if (gId !== groupId) return k;
          const num = Number(rawIdx);
          return num > index ? draftKey(gId, num - 1) : k;
        }),
    );
  }

  function cancelStructuring() {
    sortAttemptIdRef.current += 1;
    if (activeTempId) {
      onClearOptimistic(activeTempId);
      setActiveTempId(null);
    }
    setStep(readBy ? "photo-transcript" : "write");
    setFormError(null);
  }

  function returnToEdit() {
    reviewSessionIdRef.current += 1;
    const wasPhoto = review?.inputKind === "photo";
    if (activeTempId) {
      onClearOptimistic(activeTempId);
      setActiveTempId(null);
    }
    setReview(null);
    setDuplicateByKey({});
    setDismissedDuplicates({});
    setEditingKeys([]);
    setStep(wasPhoto ? "photo-transcript" : "write");
    setFormError(null);
  }

  async function handleConfirm() {
    if (!review) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const payloads: ComposeConfirmPayload[] = review.groups
        .filter((group) => group.items.length > 0)
        .map((group) => ({
          rawText: group.rawText,
          items: group.items.map((item) => clampCardDraft(item, knownStreets)),
          aiSource: group.aiSource,
          routeCode: group.routeCode,
          routeReason: group.routeReason,
          fallbackReason: group.fallbackReason,
          latencyMs: group.latencyMs,
          modelVersion: group.modelVersion,
          inputKind: review.inputKind,
          readBy: review.readBy,
          geo: review.geo,
        }));

      await onConfirmCards(payloads);

      if (activeTempId) {
        onClearOptimistic(activeTempId);
        setActiveTempId(null);
      }
      clearPhotoState();
      reviewSessionIdRef.current += 1;
      setReview(null);
      setDuplicateByKey({});
      setDismissedDuplicates({});
      setEditingKeys([]);
      onDraftTextChange("");
      setStep("write");
      onCancelMobile?.();
    } catch {
      setFormError("Couldn't post. Your note is saved on this phone. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleToggleMyVoice(groupId: string, index: number, duplicateCardId: string) {
    if (!review) return;
    setReview({
      ...review,
      groups: review.groups.map((group) =>
        group.groupId === groupId
          ? {
              ...group,
              items: group.items.map((item, idx) => {
                if (idx !== index) return item;
                const nextDup = item.duplicateOf === duplicateCardId ? null : duplicateCardId;
                return { ...item, duplicateOf: nextDup };
              }),
            }
          : group,
      ),
    });
  }

  function handleDismissDuplicate(groupId: string, index: number) {
    updateDraftItem(groupId, index, { duplicateOf: null });
    setDismissedDuplicates((prev) => ({ ...prev, [draftKey(groupId, index)]: true }));
  }

  const routePreviewText =
    previewDecision.route === "on_device"
      ? "Will be sorted on this phone. Works without signal."
      : previewDecision.route === "cloud"
        ? "Will be sorted in the cloud."
        : "No signal. We'll save it now and sort it when you're back online.";

  const buttonLabel = previewDecision.route === "queue" ? "Save note" : "Sort and review";

  const photoPass2PreviewText = useMemo(() => {
    if (!effectiveOnline && effectiveStatus !== "available") {
      return "No signal. Notes will be saved and sorted when you're back online.";
    }
    if (effectiveStatus === "available") {
      return "Will be sorted on this phone. Works without signal.";
    }
    return "Will be sorted in the cloud.";
  }, [effectiveOnline, effectiveStatus]);

  const readingStatusText =
    readingSource === "on_device"
      ? "Reading on this device…"
      : readingSource === "cloud"
        ? "Reading in the cloud…"
        : "Reading…";

  const readCompleteLabel =
    readBy === "on_device"
      ? readLatencyMs
        ? `Read on this device in ${formatSeconds(readLatencyMs)}`
        : "Read on this device"
      : readLatencyMs
        ? `Read in the cloud in ${formatSeconds(readLatencyMs)}`
        : "Read in the cloud";

  const totalReviewDrafts = review
    ? review.groups.reduce((sum, g) => sum + g.items.length, 0)
    : 0;

  const allReviewItems = review ? review.groups.flatMap((g) => g.items) : [];
  const allMarkedAsDuplicate =
    allReviewItems.length > 0 && allReviewItems.every((item) => Boolean(item.duplicateOf));

  // Keep total delay modest for multi-note photo reviews while preserving single-note markup pacing.
  const reviewTailDelayMs = useMemo(() => {
    if (!review || review.groups.length === 0) return 0;
    const lastGroup = review.groups[review.groups.length - 1];
    const segs = findMarks(lastGroup.rawText, lastGroup.items);
    const baseDelay = MARK_LEAD_MS + countMarkSteps(segs) * MARK_STEP_MS + 150;
    return baseDelay + lastGroup.items.length * 90;
  }, [review]);

  return (
    <section
      className={`compose-stack${step === "write" && isDragOver ? " compose-dropzone--active" : ""}`}
      aria-labelledby={
        step === "photo-reading"
          ? photoReadingHeadingId
          : step === "photo-transcript"
            ? photoTranscriptHeadingId
            : headingId
      }
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={handlePhotoInputChange}
      />

      <button type="button" className="compose-author-link" onClick={onEditName}>
        Posting as {displayName || "Neighbor"} · change
      </button>

      {step === "write" && (
        <form className="compose-stack" onSubmit={handleFormSubmit} noValidate>
          {isDragOver && (
            <p className="compose-photo-cue" role="status">
              Drop a photo to read it
            </p>
          )}

          {photoPreviewUrl && (
            <div className="photo-ref-box">
              <img
                src={photoPreviewUrl}
                alt="Photo of paper note"
                className="photo-thumb photo-thumb--compact"
              />
              {photoNotice && (
                <p className="photo-flag" role="status">
                  {photoNotice.message}
                </p>
              )}
              <div className="photo-ref-actions">
                {photoNotice?.canRetry && effectiveOnline && (
                  <button
                    type="button"
                    className="btn-text"
                    onClick={() => {
                      const prepared = lastPreparedPhotoRef.current;
                      if (prepared) void runPhotoRead(prepared);
                    }}
                  >
                    Try reading again
                  </button>
                )}
                <button
                  type="button"
                  className="btn-text btn-text--muted"
                  onClick={clearPhotoState}
                >
                  Remove photo
                </button>
              </div>
            </div>
          )}

          <div className="field-group">
            <label htmlFor={textareaId} id={headingId} className="compose-heading">
              What do you need, or what can you share?
            </label>
            <p id={hintId} className="compose-helper">
              Write it however you like. Include the street. If you mention a need and an offer,
              we'll post them separately.
            </p>
            <textarea
              id={textareaId}
              className="compose-textarea"
              name="note"
              rows={5}
              maxLength={2000}
              required
              value={draftText}
              onChange={(event) => {
                onDraftTextChange(event.target.value);
                if (formError) setFormError(null);
              }}
              onKeyDown={handleTextareaKeyDown}
              aria-describedby={formError ? `${hintId} ${errorId}` : hintId}
              aria-invalid={formError ? "true" : undefined}
              placeholder="Mrs. Lopez on Elm Rd needs her insulin kept cold. I have a generator at 14 Oak St."
            />
            <div className="compose-photo-entry">
              <button
                type="button"
                className="btn-secondary compose-photo-btn"
                disabled={preparingPhoto || submitting}
                onClick={() => photoInputRef.current?.click()}
              >
                {preparingPhoto ? "Preparing photo…" : "Photo of a paper note"}
              </button>
              <span className="compose-photo-hint">or drop an image here</span>
            </div>
          </div>

          <label htmlFor={gpsCheckboxId} className="compose-gps-label">
            <input
              id={gpsCheckboxId}
              type="checkbox"
              className="compose-gps-checkbox"
              checked={useGps}
              onChange={(event) => {
                const next = event.target.checked;
                setUseGps(next);
                writeStoredUseGps(next);
                if (!next) setGpsDeniedNote(null);
              }}
            />
            <span>This is at my location (uses GPS, works without signal)</span>
          </label>

          {gpsDeniedNote && (
            <p className="compose-gps-note" role="status">
              {gpsDeniedNote}
            </p>
          )}

          <div className="compose-route-row">
            <span>{routePreviewText}</span>
            {charCount > 1000 && (
              <span className="compose-char-count">
                {charCount} / {ON_DEVICE_MAX_CHARS}
              </span>
            )}
          </div>

          {formError && (
            <div id={errorId} className="field-error" role="alert">
              {formError}
            </div>
          )}

          <div className="compose-actions">
            <button type="submit" className="btn-primary" disabled={submitting || preparingPhoto}>
              {buttonLabel}
            </button>
          </div>
        </form>
      )}

      {step === "photo-reading" && (
        <div
          className="compose-stack"
          data-source={readingSource ?? "unknown"}
        >
          <h2
            ref={readingHeadingRef}
            id={photoReadingHeadingId}
            tabIndex={-1}
            className="photo-status-line"
            data-source={readingSource ?? "unknown"}
            aria-live="polite"
            aria-atomic="true"
          >
            {readingStatusText}
          </h2>

          {photoPreviewUrl && (
            <div className="photo-thumb-wrap">
              <img src={photoPreviewUrl} alt="Photo of paper note" className="photo-thumb" />
            </div>
          )}

          <div
            className="sort-note"
            data-phase="sorting"
            data-source={readingSource ?? "cloud"}
          >
            <div className="sort-note__lamp" aria-hidden="true">
              <span />
            </div>
          </div>

          <pre
            className={`photo-stream${streamingText ? "" : " photo-stream--empty"}`}
            data-source={readingSource ?? "unknown"}
            aria-live="polite"
          >
            {streamingText || "Waiting for words…"}
          </pre>

          <div className="compose-actions">
            <button type="button" className="btn-text" onClick={cancelPhotoReading}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "photo-transcript" && (
        <div className="compose-stack">
          <h2
            ref={transcriptHeadingRef}
            id={photoTranscriptHeadingId}
            tabIndex={-1}
            className="photo-status-line"
            data-source={readBy ?? "unknown"}
          >
            {readCompleteLabel}
          </h2>

          {photoPreviewUrl && (
            <div className="photo-thumb-wrap">
              <img
                src={photoPreviewUrl}
                alt="Photo of paper note"
                className="photo-thumb photo-thumb--compact"
              />
            </div>
          )}

          {transcriptNotes.length === 0 ? (
            <div className="compose-stack">
              <p className="compose-helper">
                No handwritten notes were found in this photo. You can try another photo or type
                the note instead.
              </p>
              <div className="compose-actions">
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => photoInputRef.current?.click()}
                >
                  Try another photo
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setPhotoNotice(null);
                    setStep("write");
                  }}
                >
                  Type a note instead
                </button>
                <button type="button" className="btn-text" onClick={cancelPhotoReading}>
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div className="compose-stack">
              <p className="compose-helper">
                Check each note against the photo before sorting.
              </p>

              <ul className="transcript-list" role="list">
                {transcriptNotes.map((note, idx) => {
                  const noteFieldId = `${photoTranscriptHeadingId}-note-${idx}`;
                  const unclear = hasUnclearMarker(note.text);
                  return (
                    <li key={idx} className="transcript-note">
                      <div className="transcript-note__head">
                        <label htmlFor={noteFieldId} className="field-label">
                          Note {idx + 1}
                        </label>
                        <button
                          type="button"
                          className="btn-text btn-text--muted"
                          aria-label={`Remove note ${idx + 1}`}
                          onClick={() => removeTranscriptNote(idx)}
                        >
                          Remove
                        </button>
                      </div>
                      <textarea
                        id={noteFieldId}
                        className="transcript-note__textarea"
                        rows={3}
                        maxLength={2000}
                        value={note.text}
                        onChange={(event) => updateTranscriptNoteText(idx, event.target.value)}
                      />
                      {unclear && (
                        <p className="photo-flag" role="status">
                          Some words couldn't be read. Fix them or remove the note.
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>

              <label htmlFor={gpsCheckboxId} className="compose-gps-label">
                <input
                  id={gpsCheckboxId}
                  type="checkbox"
                  className="compose-gps-checkbox"
                  checked={useGps}
                  onChange={(event) => {
                    const next = event.target.checked;
                    setUseGps(next);
                    writeStoredUseGps(next);
                    if (!next) setGpsDeniedNote(null);
                  }}
                />
                <span>This is at my location (uses GPS, works without signal)</span>
              </label>

              {gpsDeniedNote && (
                <p className="compose-gps-note" role="status">
                  {gpsDeniedNote}
                </p>
              )}

              <div className="compose-route-row">
                <span>{photoPass2PreviewText}</span>
              </div>

              {formError && (
                <div className="field-error" role="alert">
                  {formError}
                </div>
              )}

              <div className="compose-actions">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={submitting}
                  onClick={() => void beginSortingPhotoNotes()}
                >
                  Sort these notes
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={submitting}
                  onClick={() => photoInputRef.current?.click()}
                >
                  Try another photo
                </button>
                <button
                  type="button"
                  className="btn-text"
                  disabled={submitting}
                  onClick={cancelPhotoReading}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {step === "structuring" && (
        <div className="compose-stack">
          <NoteMarkup
            rawText={structuringText}
            segments={null}
            source={sortSource}
            status={structuringLabel}
            headingId={headingId}
          />
          <div className="compose-actions">
            <button type="button" className="btn-text" onClick={cancelStructuring}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {step === "review" && review && (
        <div className="compose-stack" aria-live="polite">
          {review.inputKind === "photo" && (
            <p className="photo-status-line" data-source={review.readBy ?? "unknown"}>
              {review.readBy === "on_device"
                ? review.readLatencyMs
                  ? `Read on this device in ${formatSeconds(review.readLatencyMs)}`
                  : "Read on this device"
                : review.readLatencyMs
                  ? `Read in the cloud in ${formatSeconds(review.readLatencyMs)}`
                  : "Read in the cloud"}
            </p>
          )}

          {review.groups.map((group, gIdx) => {
            const segments = findMarks(group.rawText, group.items);
            const listDelayMs = MARK_LEAD_MS + countMarkSteps(segments) * MARK_STEP_MS + 150;
            const activeItemInGroup =
              activeItemKey && activeItemKey.startsWith(`${group.groupId}:`)
                ? Number(activeItemKey.slice(group.groupId.length + 1))
                : null;

            return (
              <div key={group.groupId} className="review-group">
                {review.groups.length > 1 && (
                  <p className="review-group__label">
                    Note {gIdx + 1} of {review.groups.length}
                  </p>
                )}

                <NoteMarkup
                  rawText={group.rawText}
                  segments={segments}
                  source={group.aiSource}
                  status={sortedStatus(group, !effectiveOnline)}
                  tally={tallyFor(group.items)}
                  activeItem={activeItemInGroup}
                  headingId={gIdx === 0 ? headingId : undefined}
                  tallyDelayMs={Math.max(0, listDelayMs - 200)}
                />

                {gIdx === 0 && gpsDeniedNote && (
                  <p className="compose-gps-note" role="status">
                    {gpsDeniedNote}
                  </p>
                )}

                <ul className="review-list" role="list">
                  {group.items.map((item, idx) => {
                    const key = draftKey(group.groupId, idx);
                    const badge = getMarginBadge(item);
                    const verb = getKindVerb(item.kind);
                    const categoryWord = CATEGORY_LABELS[item.category].toLowerCase();
                    const street = streetOf(item.locationHint);
                    const isEditing = editingKeys.includes(key);
                    const dupMatch = duplicateByKey[key];
                    const isDupDismissed = Boolean(dismissedDuplicates[key]);
                    const rawDupStreet = dupMatch
                      ? streetOf(dupMatch.card.locationHint)
                      : NO_STREET_LABEL;
                    const dupStreet = dupMatch
                      ? rawDupStreet !== NO_STREET_LABEL
                        ? rawDupStreet
                        : dupMatch.card.street ?? null
                      : null;

                    return (
                      <li
                        key={key}
                        className="review-item"
                        style={{ "--enter-delay": `${listDelayMs + idx * 90}ms` } as CSSProperties}
                        onMouseEnter={() => setActiveItemKey(key)}
                        onMouseLeave={() => setActiveItemKey(null)}
                        onFocus={() => setActiveItemKey(key)}
                        onBlur={() => setActiveItemKey(null)}
                      >
                        <div className="notice-row__grid notice-row__grid--compact">
                          <span className={`notice-row__margin margin--${badge.tone}`}>
                            {badge.word}
                          </span>
                          <div className="notice-row__body">
                            <span className="notice-row__kind">
                              <strong>{verb}</strong> {categoryWord}
                              {street !== NO_STREET_LABEL ? ` · ${street}` : ""}
                              {item.peopleCount !== null && item.peopleCount > 1
                                ? ` · ${item.peopleCount} people`
                                : ""}
                            </span>
                            <p className="notice-row__summary">{item.summary}</p>
                            {item.quote && !quoteEchoesSummary(item.quote, item.summary) && (
                              <p className="review-item__from">from “{item.quote}”</p>
                            )}

                            <div className="review-item__actions">
                              <button
                                type="button"
                                className="btn-text btn-text--muted"
                                onClick={() => toggleEditKey(key)}
                                aria-expanded={isEditing}
                                aria-label={
                                  isEditing
                                    ? `Done editing: ${item.summary}`
                                    : `Edit: ${item.summary}`
                                }
                              >
                                {isEditing ? "Done editing" : "Edit"}
                              </button>
                              {totalReviewDrafts > 1 && (
                                <button
                                  type="button"
                                  className="btn-text btn-text--muted"
                                  aria-label={`Remove: ${item.summary}`}
                                  onClick={() => removeDraftItem(group.groupId, idx)}
                                >
                                  Remove
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {dupMatch && !isDupDismissed && (
                          <div
                            className="review-dup"
                            data-source={dupMatch.aiSource}
                            data-dup-latency-ms={dupMatch.latencyMs}
                          >
                            <p className="review-dup__lead">
                              Looks like {dupMatch.card.authorName} already posted this,{" "}
                              {formatRelativeTime(dupMatch.card.clientCreatedAt)}
                            </p>
                            <p className="review-dup__card">
                              "{dupMatch.card.summary}"
                              {dupStreet ? ` · ${dupStreet}` : ""}
                            </p>
                            <div className="review-dup__actions">
                              <button
                                type="button"
                                className="review-dup__btn review-dup__btn--primary"
                                aria-pressed={item.duplicateOf === dupMatch.card.id}
                                disabled={submitting}
                                onClick={() =>
                                  handleToggleMyVoice(group.groupId, idx, dupMatch.card.id)
                                }
                              >
                                {item.duplicateOf === dupMatch.card.id
                                  ? "Adding your voice (tap to undo)"
                                  : "Same thing: add my voice"}
                              </button>
                              <button
                                type="button"
                                className="review-dup__btn"
                                disabled={submitting}
                                onClick={() => handleDismissDuplicate(group.groupId, idx)}
                              >
                                It's different
                              </button>
                            </div>
                            <p className="review-dup__prov">
                              {dupMatch.aiSource === "on_device"
                                ? "Checked on this phone"
                                : "Checked in the cloud"}
                            </p>
                          </div>
                        )}

                        {isEditing && (
                          <div className="review-edit-form">
                            <div className="field-group">
                              <span className="field-label">Type</span>
                              <div className="segmented" role="group" aria-label="Post type">
                                {KINDS.map((k) => (
                                  <button
                                    key={k}
                                    type="button"
                                    className="segmented__btn"
                                    aria-pressed={item.kind === k}
                                    onClick={() =>
                                      updateDraftItem(group.groupId, idx, { kind: k as Kind })
                                    }
                                  >
                                    {KIND_LABELS[k]}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="review-edit-grid">
                              <label className="field-group">
                                <span className="field-label">Category</span>
                                <select
                                  value={item.category}
                                  onChange={(event) =>
                                    updateDraftItem(group.groupId, idx, {
                                      category: event.target.value as Category,
                                    })
                                  }
                                >
                                  {CATEGORIES.map((c) => (
                                    <option key={c} value={c}>
                                      {CATEGORY_LABELS[c]}
                                    </option>
                                  ))}
                                </select>
                              </label>

                              <label className="field-group">
                                <span className="field-label">Urgency</span>
                                <select
                                  value={item.urgency}
                                  onChange={(event) =>
                                    updateDraftItem(group.groupId, idx, {
                                      urgency: event.target.value as Urgency,
                                    })
                                  }
                                >
                                  {URGENCIES.map((u) => (
                                    <option key={u} value={u}>
                                      {URGENCY_LABELS[u]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            </div>

                            <label className="field-group">
                              <span className="field-label">Summary</span>
                              <input
                                type="text"
                                maxLength={MAX_SUMMARY_LENGTH}
                                value={item.summary}
                                onChange={(event) =>
                                  updateDraftItem(group.groupId, idx, {
                                    summary: event.target.value,
                                  })
                                }
                              />
                            </label>

                            <div className="review-edit-grid">
                              <label className="field-group">
                                <span className="field-label">Street</span>
                                <input
                                  type="text"
                                  maxLength={MAX_LOCATION_LENGTH}
                                  value={item.locationHint ?? ""}
                                  placeholder="Street or landmark"
                                  onChange={(event) =>
                                    updateDraftItem(group.groupId, idx, {
                                      locationHint: event.target.value || null,
                                    })
                                  }
                                />
                              </label>

                              <label className="field-group">
                                <span className="field-label">People</span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  pattern="[0-9]*"
                                  value={item.peopleCount === null ? "" : String(item.peopleCount)}
                                  placeholder="Optional"
                                  onChange={(event) => {
                                    const digits = event.target.value.replace(/\D+/g, "");
                                    if (!digits) {
                                      updateDraftItem(group.groupId, idx, { peopleCount: null });
                                      return;
                                    }
                                    const parsed = Number.parseInt(digits, 10);
                                    updateDraftItem(group.groupId, idx, {
                                      peopleCount:
                                        Number.isFinite(parsed) && parsed > 0 ? parsed : null,
                                    });
                                  }}
                                />
                              </label>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}

          {formError && (
            <div className="field-error" role="alert">
              {formError}
            </div>
          )}

          <div
            className="compose-actions compose-actions--delayed"
            style={{ "--enter-delay": `${reviewTailDelayMs}ms` } as CSSProperties}
          >
            <button
              type="button"
              className="btn-primary"
              disabled={submitting}
              onClick={() => void handleConfirm()}
            >
              {submitting
                ? "Posting…"
                : allMarkedAsDuplicate
                  ? `Add my voice to ${boardName}`
                  : `Post to ${boardName}`}
            </button>
            <button
              type="button"
              className="btn-text"
              disabled={submitting}
              onClick={returnToEdit}
            >
              Back to edit
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
