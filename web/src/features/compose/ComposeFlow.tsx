import { useId, useMemo, useState, type CSSProperties, type FormEvent, type KeyboardEvent } from "react";
import { getKindVerb, getMarginBadge, NO_STREET_LABEL, streetOf } from "../../lib/display";
import { CATEGORY_LABELS, KIND_LABELS, URGENCY_LABELS } from "../../lib/format";
import { countMarkSteps, findMarks } from "../../lib/marks";
import { ON_DEVICE_MAX_CHARS, routeNote } from "../../lib/router";
import { structureNote } from "../../lib/structurer";
import {
  CATEGORIES,
  KINDS,
  URGENCIES,
  type Category,
  type GeoPoint,
  type Kind,
  type OnDeviceStatus,
  type OptimisticStructuringItem,
  type RouteCode,
  type StructuredCardDraft,
  type Urgency,
} from "../../lib/types";
import { clampCardDraft, MAX_LOCATION_LENGTH, MAX_SUMMARY_LENGTH } from "../../lib/validator";
import { MARK_LEAD_MS, MARK_STEP_MS, NoteMarkup } from "./NoteMarkup";

const USE_GPS_STORAGE_KEY = "porchlight.useGps";
const GPS_READ_TIMEOUT_MS = 8000;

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
function sortedStatus(review: ReviewSession, offline: boolean): string {
  const time = formatSeconds(review.latencyMs);
  if (review.aiSource === "on_device") {
    return offline
      ? `Sorted on this phone in ${time}, with no signal. Your note never left it.`
      : `Sorted on this phone in ${time}. Your note never left it.`;
  }
  if (review.routeCode === "cloud_retry_invalid_output") {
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

interface ReviewSession {
  rawText: string;
  items: StructuredCardDraft[];
  aiSource: "on_device" | "cloud";
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  latencyMs: number;
  modelVersion: string;
  warnings: string[];
  geo: GeoPoint | null;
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
  geo: GeoPoint | null;
}

export interface ComposeQueuePayload {
  rawText: string;
  routeCode: RouteCode;
  routeReason: string;
  fallbackReason: string | null;
  geo: GeoPoint | null;
}

export interface ComposeFlowProps {
  boardName: string;
  knownStreets?: readonly string[];
  displayName: string;
  onEditName: () => void;
  draftText: string;
  onDraftTextChange: (next: string) => void;
  onDeviceStatus: OnDeviceStatus | null;
  isOnline: boolean;
  simulatedOffline: boolean;
  authorReady: boolean;
  onStartOptimistic: (item: OptimisticStructuringItem) => void;
  onUpdateOptimistic: (tempId: string, patch: Partial<OptimisticStructuringItem>) => void;
  onClearOptimistic: (tempId: string) => void;
  onConfirmCards: (payload: ComposeConfirmPayload) => Promise<void>;
  onQueueOfflinePost: (payload: ComposeQueuePayload) => Promise<void>;
  onCancelMobile?: () => void;
}

export function ComposeFlow({
  boardName,
  knownStreets,
  displayName,
  onEditName,
  draftText,
  onDraftTextChange,
  onDeviceStatus,
  isOnline,
  simulatedOffline,
  authorReady,
  onStartOptimistic,
  onUpdateOptimistic,
  onClearOptimistic,
  onConfirmCards,
  onQueueOfflinePost,
  onCancelMobile,
}: ComposeFlowProps) {
  const headingId = useId();
  const textareaId = useId();
  const hintId = useId();
  const errorId = useId();
  const gpsCheckboxId = useId();

  const [step, setStep] = useState<"write" | "structuring" | "review">("write");
  const [structuringLabel, setStructuringLabel] = useState("Sorting in the cloud…");
  const [sortSource, setSortSource] = useState<"on_device" | "cloud">("cloud");
  const [activeItem, setActiveItem] = useState<number | null>(null);
  const [activeTempId, setActiveTempId] = useState<string | null>(null);
  const [review, setReview] = useState<ReviewSession | null>(null);
  const [editingIndices, setEditingIndices] = useState<number[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [useGps, setUseGps] = useState<boolean>(() => readStoredUseGps());
  const [gpsDeniedNote, setGpsDeniedNote] = useState<string | null>(null);

  const effectiveStatus: OnDeviceStatus = onDeviceStatus ?? "unavailable";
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
          geo: gpsResult.geo,
        });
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
    setStructuringLabel(statusText);
    setSortSource(routeTarget);
    setStep("structuring");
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
          geo: gpsResult.geo,
        });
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

    setReview({
      rawText: trimmed,
      items: result.items,
      aiSource: result.aiSource,
      routeCode: result.routeCode,
      routeReason: result.routeReason,
      fallbackReason: result.fallbackReason,
      latencyMs: result.latencyMs,
      modelVersion: result.modelVersion,
      warnings: result.warnings,
      geo: gpsResult.geo,
    });
    setEditingIndices([]);
    setActiveItem(null);
    setStep("review");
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

  function toggleEditIndex(idx: number) {
    setEditingIndices((prev) =>
      prev.includes(idx) ? prev.filter((i) => i !== idx) : [...prev, idx],
    );
  }

  function updateDraftItem(index: number, patch: Partial<StructuredCardDraft>) {
    setReview((prev) => {
      if (!prev) return prev;
      const nextItems = prev.items.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      );
      return { ...prev, items: nextItems };
    });
  }

  function removeDraftItem(index: number) {
    setReview((prev) => {
      if (!prev || prev.items.length <= 1) return prev;
      return {
        ...prev,
        items: prev.items.filter((_, idx) => idx !== index),
      };
    });
    setEditingIndices((prev) => prev.filter((i) => i !== index).map((i) => (i > index ? i - 1 : i)));
  }

  function returnToEdit() {
    if (activeTempId) {
      onClearOptimistic(activeTempId);
      setActiveTempId(null);
    }
    setReview(null);
    setEditingIndices([]);
    setStep("write");
    setFormError(null);
  }

  async function handleConfirm() {
    if (!review) return;
    setFormError(null);
    setSubmitting(true);
    try {
      const sanitizedItems = review.items.map((item) => clampCardDraft(item, knownStreets));
      await onConfirmCards({
        rawText: review.rawText,
        items: sanitizedItems,
        aiSource: review.aiSource,
        routeCode: review.routeCode,
        routeReason: review.routeReason,
        fallbackReason: review.fallbackReason,
        latencyMs: review.latencyMs,
        modelVersion: review.modelVersion,
        geo: review.geo,
      });
      if (activeTempId) {
        onClearOptimistic(activeTempId);
        setActiveTempId(null);
      }
      setReview(null);
      setEditingIndices([]);
      onDraftTextChange("");
      setStep("write");
      onCancelMobile?.();
    } catch {
      setFormError("Couldn't post. Your note is saved on this phone. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const segments = useMemo(
    () => (review ? findMarks(review.rawText, review.items) : null),
    [review],
  );
  // Posts appear once the last phrase has been marked, so the eye goes note -> posts.
  const listDelayMs = segments ? MARK_LEAD_MS + countMarkSteps(segments) * MARK_STEP_MS + 150 : 0;

  const routePreviewText =
    previewDecision.route === "on_device"
      ? "Will be sorted on this phone. Works without signal."
      : previewDecision.route === "cloud"
        ? "Will be sorted in the cloud."
        : "No signal. We'll save it now and sort it when you're back online.";

  const buttonLabel =
    previewDecision.route === "queue" ? "Save note" : "Sort and review";

  return (
    <section className="compose-stack" aria-labelledby={headingId}>
      <button type="button" className="compose-author-link" onClick={onEditName}>
        Posting as {displayName || "Neighbor"} · change
      </button>

      {step === "write" && (
        <form className="compose-stack" onSubmit={handleFormSubmit} noValidate>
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
            <button type="submit" className="btn-primary" disabled={submitting}>
              {buttonLabel}
            </button>
            {onCancelMobile && (
              <button type="button" className="btn-text" onClick={onCancelMobile}>
                Cancel
              </button>
            )}
          </div>
        </form>
      )}

      {step === "structuring" && (
        <NoteMarkup
          rawText={trimmed}
          segments={null}
          source={sortSource}
          status={structuringLabel}
          headingId={headingId}
        />
      )}

      {step === "review" && review && (
        <div className="compose-stack" aria-live="polite">
          <NoteMarkup
            rawText={review.rawText}
            segments={segments}
            source={review.aiSource}
            status={sortedStatus(review, !effectiveOnline)}
            tally={tallyFor(review.items)}
            activeItem={activeItem}
            headingId={headingId}
            tallyDelayMs={Math.max(0, listDelayMs - 200)}
          />

          {gpsDeniedNote && (
            <p className="compose-gps-note" role="status">
              {gpsDeniedNote}
            </p>
          )}

          <ul className="review-list">
            {review.items.map((item, idx) => {
              const badge = getMarginBadge(item);
              const verb = getKindVerb(item.kind);
              const categoryWord = CATEGORY_LABELS[item.category].toLowerCase();
              const street = streetOf(item.locationHint);
              const isEditing = editingIndices.includes(idx);

              return (
                <li
                  key={idx}
                  className="review-item"
                  style={{ "--enter-delay": `${listDelayMs + idx * 90}ms` } as CSSProperties}
                  onMouseEnter={() => setActiveItem(idx)}
                  onMouseLeave={() => setActiveItem(null)}
                  onFocus={() => setActiveItem(idx)}
                  onBlur={() => setActiveItem(null)}
                >
                  <div className="notice-row__grid notice-row__grid--compact">
                    <span className={`notice-row__margin margin--${badge.tone}`}>{badge.word}</span>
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
                          onClick={() => toggleEditIndex(idx)}
                          aria-expanded={isEditing}
                        >
                          {isEditing ? "Done editing" : "Edit"}
                        </button>
                        {review.items.length > 1 && (
                          <button
                            type="button"
                            className="btn-text btn-text--muted"
                            onClick={() => removeDraftItem(idx)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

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
                              onClick={() => updateDraftItem(idx, { kind: k as Kind })}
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
                              updateDraftItem(idx, { category: event.target.value as Category })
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
                              updateDraftItem(idx, { urgency: event.target.value as Urgency })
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
                            updateDraftItem(idx, { summary: event.target.value })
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
                              updateDraftItem(idx, {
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
                                updateDraftItem(idx, { peopleCount: null });
                                return;
                              }
                              const parsed = Number.parseInt(digits, 10);
                              updateDraftItem(idx, {
                                peopleCount: Number.isFinite(parsed) && parsed > 0 ? parsed : null,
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
              onClick={() => void handleConfirm()}
            >
              {submitting ? "Posting…" : `Post to ${boardName}`}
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
