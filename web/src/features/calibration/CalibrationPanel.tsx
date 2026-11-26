import { useId, useMemo, useState } from "react";
import {
  CONFORMAL_WEIGHTS,
  DEFAULT_MIN_CALIBRATION_SAMPLES,
  DEFAULT_PRIOR_THRESHOLD,
  DEFAULT_TARGET_ALPHA,
  computeRiskCoverageCurve,
  type NonConformityResult,
} from "../../lib/conformal";
import type { DecodedMap } from "../../lib/mapdata";
import { buildCalibrationSamplesForFamily } from "../../lib/review";
import { synthesizeSupplyChains } from "../../lib/supplyChain";
import type {
  BriefDoc,
  CalibrationProfileDoc,
  CardDoc,
  MatchDoc,
  ModelFamily,
  ReviewDoc,
} from "../../lib/types";
import { useModalDialog } from "../../lib/useModalDialog";
import { SituationBriefPanel } from "../board/SituationBriefPanel";
import type { AttributedStreetGraph, TopologyAnalysis } from "../map/hazardGraph";
import type { PlacedCardItem } from "../map/NightMap";
import "./calibration.css";

export type CalibrationPatchOrigin = "coordinator" | "relay";

export interface LatestNoteSignalPreview {
  rawText: string;
  modelFamily: ModelFamily;
  result: NonConformityResult;
}

export interface CalibrationPanelProps {
  isOpen: boolean;
  inline?: boolean;
  onClose: () => void;
  profiles: readonly CalibrationProfileDoc[];
  activeModelFamily?: ModelFamily;
  patchOriginByFamily?: Partial<Record<ModelFamily, CalibrationPatchOrigin>>;
  latestNotePreview?: LatestNoteSignalPreview | null;
  brief?: BriefDoc | null;
  matches?: readonly MatchDoc[];
  cards?: readonly CardDoc[];
  placedCards?: readonly PlacedCardItem[];
  map?: DecodedMap | null;
  graph?: AttributedStreetGraph | null;
  reviewsByCardId?: ReadonlyMap<string, ReviewDoc>;
  isOffline?: boolean;
  isGeneratingBrief?: boolean;
  briefError?: string | null;
  onGenerateBrief?: () => Promise<void>;
  onSelectCard?: (card: CardDoc) => void;
  onAcceptMatch?: (match: MatchDoc) => Promise<void>;
  onDismissMatch?: (match: MatchDoc) => Promise<void>;
  onMarkMatchedPair?: (needId: string, offerId: string) => Promise<void>;
  topology?: TopologyAnalysis | null;
  deviceKeyFingerprint?: string | null;
  nowMs?: number;
}

const SPARKLINE_ALPHAS = [0.02, 0.05, 0.1, 0.15] as const;

function buildWarmStartPlaceholder(family: ModelFamily): CalibrationProfileDoc {
  return {
    modelFamily: family,
    version: 0,
    targetAlpha: DEFAULT_TARGET_ALPHA,
    threshold: DEFAULT_PRIOR_THRESHOLD,
    sampleCount: 0,
    isWarmStart: true,
    empiricalRisk: 0,
    onDeviceCoverage: 1,
    criticalRecall: null,
    patches: [],
    updatedAtMs: 0,
    signerUid: "",
    signerKey: "",
    sig: "",
  };
}

function getPlainDeviceLabel(family: ModelFamily, isActive: boolean): string {
  if (family === "gemini-nano") {
    return isActive ? "This browser" : "Other browsers";
  }
  return isActive ? "This phone" : "Other devices";
}

function formatPercent(fraction: number, decimals: number = 0): string {
  const pct = Math.max(0, Math.min(100, fraction * 100));
  return `${pct.toFixed(decimals)}%`;
}

function formatSignalValue(value: number | null): string {
  return value === null ? "Not run" : value.toFixed(2);
}

function formatHeadline(profile: CalibrationProfileDoc): string {
  if (profile.isWarmStart || profile.sampleCount < DEFAULT_MIN_CALIBRATION_SAMPLES) {
    return `Using starting safety rules until ${DEFAULT_MIN_CALIBRATION_SAMPLES} notes are double-checked (${profile.sampleCount} of ${DEFAULT_MIN_CALIBRATION_SAMPLES} done)`;
  }
  const alphaPct = Math.round(profile.targetAlpha * 100);
  const keptCount = Math.round(profile.onDeviceCoverage * profile.sampleCount);
  const keptPct = Math.round(profile.onDeviceCoverage * 100);
  return `Keeping missed urgent notes under ${alphaPct}% across ${profile.sampleCount} checked notes · ${keptCount} of ${profile.sampleCount} kept on device (${keptPct}%)`;
}

export function CalibrationPanel({
  isOpen,
  inline = false,
  onClose,
  profiles,
  activeModelFamily = "gemini-nano",
  patchOriginByFamily,
  latestNotePreview = null,
  brief = null,
  matches = [],
  cards = [],
  placedCards = [],
  map = null,
  graph = null,
  reviewsByCardId,
  isOffline = false,
  isGeneratingBrief = false,
  briefError = null,
  onGenerateBrief,
  onSelectCard,
  onAcceptMatch,
  onDismissMatch,
  onMarkMatchedPair,
  topology = null,
  deviceKeyFingerprint = null,
  nowMs,
}: CalibrationPanelProps) {
  const titleId = useId();
  const [fallbackNowMs] = useState(() => Date.now());
  const effectiveNowMs = nowMs ?? fallbackNowMs;
  const [busySupplyId, setBusySupplyId] = useState<string | null>(null);
  const [matchedSupplyIds, setMatchedSupplyIds] = useState<ReadonlySet<string>>(() => new Set());

  const handleClose = () => {
    onClose();
  };

  const dialogRef = useModalDialog({
    isOpen: !inline && isOpen,
    onClose: handleClose,
    lightDismiss: true,
  });

  const cardById = useMemo(() => new Map(cards.map((c) => [c.id, c])), [cards]);

  const supplyProposals = useMemo(() => {
    if (!map || !graph || placedCards.length === 0) return [];
    return synthesizeSupplyChains(placedCards, map, graph, effectiveNowMs).slice(0, 5);
  }, [placedCards, map, graph, effectiveNowMs]);

  if (inline && !isOpen) return null;

  const SectionHeadingTag = inline ? "h3" : "h2";
  const SubHeadingTag = inline ? "h4" : "h3";

  const sections: CalibrationProfileDoc[] =
    profiles.length > 0
      ? [...profiles].sort((a, b) => {
          if (a.modelFamily === activeModelFamily && b.modelFamily !== activeModelFamily) {
            return -1;
          }
          if (b.modelFamily === activeModelFamily && a.modelFamily !== activeModelFamily) {
            return 1;
          }
          return a.modelFamily.localeCompare(b.modelFamily);
        })
      : [buildWarmStartPlaceholder(activeModelFamily)];

  const emptyReviews = reviewsByCardId ?? new Map<string, ReviewDoc>();
  const isolatedIslands = topology?.isolatedIslands ?? [];
  const criticalBridges = topology?.criticalBridges ?? [];
  const isolatedHomesCount = isolatedIslands.reduce((sum, isl) => sum + isl.buildingCount, 0);
  const primarySection = sections[0];
  const totalCheckedNotes = sections.reduce((sum, sec) => sum + sec.sampleCount, 0);
  const isWarmSummary =
    !primarySection ||
    primarySection.isWarmStart ||
    primarySection.sampleCount < DEFAULT_MIN_CALIBRATION_SAMPLES;

  const renderCalibrationSection = (profile: CalibrationProfileDoc) => {
    const isActive = profile.modelFamily === activeModelFamily;
    const isWarm =
      profile.isWarmStart || profile.sampleCount < DEFAULT_MIN_CALIBRATION_SAMPLES;
    const origin: CalibrationPatchOrigin =
      patchOriginByFamily?.[profile.modelFamily] ?? "coordinator";
    const provenanceText =
      origin === "relay"
        ? "Carried from a neighbor nearby"
        : `Checked by coordinator · update ${profile.version}`;

    const deviceLabel = getPlainDeviceLabel(profile.modelFamily, isActive);
    const keptCount = Math.round(profile.onDeviceCoverage * profile.sampleCount);
    const keptPct = Math.round(profile.onDeviceCoverage * 100);
    const targetMissPct = Math.round(profile.targetAlpha * 100);
    const { pairs } = buildCalibrationSamplesForFamily(
      cards,
      emptyReviews,
      profile.modelFamily,
    );
    const curve = !isWarm && pairs.length >= 2
      ? computeRiskCoverageCurve(pairs, SPARKLINE_ALPHAS)
      : [];

    let activeDotIdx = 0;
    let bestAlphaDist = Infinity;
    curve.forEach((pt, idx) => {
      const d = Math.abs(pt.alpha - profile.targetAlpha);
      if (d < bestAlphaDist) {
        bestAlphaDist = d;
        activeDotIdx = idx;
      }
    });

    const sparkPoints = curve.map((pt, idx) => {
      const x = curve.length > 1 ? 12 + (idx / (curve.length - 1)) * 216 : 120;
      const cov = Math.max(0, Math.min(1, pt.onDeviceCoverage));
      const y = 42 - cov * 32;
      return { x, y, pt };
    });
    const polylinePoints = sparkPoints
      .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");
    const activeDot = sparkPoints[activeDotIdx];
    const firstCurve = curve[0];
    const lastCurve = curve[curve.length - 1];

    return (
      <section
        key={profile.modelFamily}
        className="calibration-section"
        data-active={isActive ? "true" : "false"}
        aria-label={`Second look — ${deviceLabel}`}
      >
        <SectionHeadingTag className="calibration-section__heading">
          Second look · {deviceLabel}
        </SectionHeadingTag>

        <p className="calibration-headline">{formatHeadline(profile)}</p>

        {isWarm ? (
          <dl className="calibration-metrics">
            <div className="calibration-metric-row">
              <dt>Notes double-checked</dt>
              <dd>
                {profile.sampleCount} of {DEFAULT_MIN_CALIBRATION_SAMPLES} needed
              </dd>
            </div>
          </dl>
        ) : (
          <>
            <dl className="calibration-metrics">
              <div className="calibration-metric-row">
                <dt>Kept on phone</dt>
                <dd className={isActive ? "is-device" : undefined}>
                  {keptCount} of {profile.sampleCount} ({keptPct}%)
                </dd>
              </div>
              <div className="calibration-metric-row">
                <dt>Missed urgent goal</dt>
                <dd>Under {targetMissPct}%</dd>
              </div>
              <div className="calibration-metric-row">
                <dt>Urgent notes caught</dt>
                <dd className={profile.criticalRecall === null ? "is-muted" : undefined}>
                  {profile.criticalRecall === null
                    ? "Waiting for urgent notes"
                    : formatPercent(profile.criticalRecall, 0)}
                </dd>
              </div>
            </dl>

            {curve.length >= 2 && firstCurve && lastCurve ? (
              <div className="ledger-sparkline-wrap">
                <svg
                  className="ledger-sparkline"
                  viewBox="0 0 240 52"
                  role="img"
                  aria-label={`Safety vs. phone coverage curve: Strict 2% keeps ${Math.round(firstCurve.onDeviceCoverage * 100)}% on device, Loose 15% keeps ${Math.round(lastCurve.onDeviceCoverage * 100)}% on device. Current setting keeps ${keptPct}%.`}
                >
                  <polyline
                    fill="none"
                    stroke="var(--ink)"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylinePoints}
                  />
                  {activeDot ? (
                    <circle
                      cx={activeDot.x}
                      cy={activeDot.y}
                      r="4.5"
                      fill="var(--lamp-edge)"
                    />
                  ) : null}
                </svg>
                <div className="ledger-sparkline__ends">
                  <span>Strict 2%</span>
                  <span>Loose 15%</span>
                </div>
              </div>
            ) : (
              <p className="calibration-empty">
                Safety trade-off line needs checked notes loaded on this board.
              </p>
            )}
          </>
        )}

        <div className="calibration-lessons">
          <SubHeadingTag className="calibration-subhead">
            Notes learned from recent double-checks
          </SubHeadingTag>
          {profile.patches.length > 0 ? (
            <ul className="calibration-lesson-list" role="list">
              {profile.patches.slice(0, 3).map((patch) => (
                <li key={patch.patternLabel} className="calibration-lesson-item">
                  <span className="calibration-lesson-item__title">
                    {patch.patternLabel}
                  </span>
                  <span className="calibration-lesson-item__rationale">
                    {patch.rationale}
                  </span>
                  <span
                    className="calibration-lesson-item__provenance"
                    data-relay={origin === "relay" ? "true" : "false"}
                  >
                    {provenanceText}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="calibration-empty">No rule updates added yet.</p>
          )}
        </div>
      </section>
    );
  };

  const bodyContent = (
    <div className={inline ? "ledger-panel" : "dialog-body ledger-panel"}>
      <p className="calibration-subtitle">
        Plain-language summary of open needs, nearby matches, cut-off streets, and phone vs. cloud checks.
      </p>

      {onGenerateBrief && onSelectCard && onAcceptMatch && onDismissMatch ? (
        <SituationBriefPanel
          brief={brief}
          matches={matches}
          cards={cards}
          isOffline={isOffline}
          isGenerating={isGeneratingBrief}
          briefError={briefError}
          onGenerate={onGenerateBrief}
          onSelectCard={onSelectCard}
          onAcceptMatch={onAcceptMatch}
          onDismissMatch={onDismissMatch}
          isolatedHomesCount={isolatedHomesCount}
          headingTag={inline ? "h3" : "h2"}
        />
      ) : null}

      <section className="calibration-section" aria-label="Nearby supply pairings">
        <SectionHeadingTag className="calibration-section__heading">
          Nearby supply pairings
        </SectionHeadingTag>

        {supplyProposals.length > 0 ? (
          <ul className="coord-matches__list" role="list">
            {supplyProposals.map((proposal) => {
              const primaryNeedId = proposal.needIds[0];
              const primaryOfferId = proposal.offerIds[0];
              const primaryNeedCard = primaryNeedId ? cardById.get(primaryNeedId) : undefined;
              const primaryOfferCard = primaryOfferId ? cardById.get(primaryOfferId) : undefined;
              const isBusy = busySupplyId === proposal.id;
              const isMatched =
                matchedSupplyIds.has(proposal.id) ||
                (primaryNeedCard?.status === "matched" && primaryOfferCard?.status === "matched");

              return (
                <li key={proposal.id} className="coord-match">
                  <p className="coord-match__reason">{proposal.reason}</p>
                  {proposal.verifiedQuotesSummary.length > 0 && (
                    <p className="coord-match__quotes">
                      {proposal.verifiedQuotesSummary.map((q, idx) => (
                        <span key={`${proposal.id}-q-${idx}`}>
                          {idx > 0 ? " · " : ""}
                          <q>{q}</q>
                        </span>
                      ))}
                    </p>
                  )}
                  <div className="coord-match__actions">
                    {primaryNeedCard && onSelectCard ? (
                      <button
                        type="button"
                        className="btn-text coord-match__link"
                        onClick={() => onSelectCard(primaryNeedCard)}
                      >
                        View notice
                      </button>
                    ) : null}
                    {isMatched ? (
                      <span className="coord-match__accepted">Matched</span>
                    ) : onMarkMatchedPair && primaryNeedId && primaryOfferId ? (
                      <button
                        type="button"
                        className="coord-brief__btn coord-brief__btn--primary"
                        disabled={isBusy}
                        onClick={() => {
                          setBusySupplyId(proposal.id);
                          void onMarkMatchedPair(primaryNeedId, primaryOfferId)
                            .then(() => {
                              setMatchedSupplyIds((prev) => new Set(prev).add(proposal.id));
                            })
                            .finally(() => setBusySupplyId(null));
                        }}
                      >
                        Mark matched
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="calibration-empty">
            No nearby supply pairings found among open notices right now.
          </p>
        )}
      </section>

      <section className="calibration-section" aria-label="Cut-off places and single bridges">
        <SectionHeadingTag className="calibration-section__heading">
          Cut-off places &amp; single bridges
        </SectionHeadingTag>

        {isolatedIslands.length > 0 || criticalBridges.length > 0 ? (
          <ul className="ledger-bridges" role="list">
            {Array.from(
              isolatedIslands.reduce((acc, island) => {
                const label = island.streetNames.slice(0, 2).join(", ") || "Side street";
                const key = label.toLowerCase();
                const existing = acc.get(key);
                if (existing) {
                  existing.buildingCount += island.buildingCount;
                  existing.criticalCount += island.criticalCardIds.length;
                } else {
                  acc.set(key, {
                    key,
                    label,
                    buildingCount: island.buildingCount,
                    criticalCount: island.criticalCardIds.length,
                  });
                }
                return acc;
              }, new Map<string, { key: string; label: string; buildingCount: number; criticalCount: number }>()).values(),
            ).map((group) => (
              <li key={`island-${group.key}`} className="ledger-bridge-row">
                <span>
                  <strong>Cut off:</strong> {group.label}
                </span>
                <span>
                  {group.buildingCount} {group.buildingCount === 1 ? "home" : "homes"} can't be reached by road
                  {group.criticalCount > 0 ? ` · ${group.criticalCount} urgent` : ""}
                </span>
              </li>
            ))}
            {Array.from(
              criticalBridges.reduce((acc, bridge) => {
                const key = bridge.streetName.trim().toLowerCase();
                const existing = acc.get(key);
                if (existing) {
                  existing.cutBuildingCount = Math.max(existing.cutBuildingCount, bridge.cutBuildingCount);
                  existing.cutCriticalCount = Math.max(existing.cutCriticalCount, bridge.cutCriticalCount);
                } else {
                  acc.set(key, {
                    key,
                    streetName: bridge.streetName,
                    cutBuildingCount: bridge.cutBuildingCount,
                    cutCriticalCount: bridge.cutCriticalCount,
                  });
                }
                return acc;
              }, new Map<string, { key: string; streetName: string; cutBuildingCount: number; cutCriticalCount: number }>()).values(),
            ).map((bridge) => (
              <li key={`bridge-${bridge.key}`} className="ledger-bridge-row">
                <span>
                  <strong>Single link:</strong> {bridge.streetName}
                </span>
                <span>
                  Sole route for {bridge.cutBuildingCount}{" "}
                  {bridge.cutBuildingCount === 1 ? "home" : "homes"}
                  {bridge.cutCriticalCount > 0 ? ` · ${bridge.cutCriticalCount} urgent` : ""}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="calibration-empty">
            No cut-off areas or single-bridge bottlenecks right now.
          </p>
        )}
      </section>

      <section className="calibration-section" aria-label="How notes are checked">
        <SectionHeadingTag className="calibration-section__heading">
          Second look
        </SectionHeadingTag>
        <p className="calibration-subtitle">
          Phones sort routine notes on their own. When a note looks tricky, the cloud gives it a second look so urgent requests aren't missed.
        </p>
        <p className="calibration-empty">
          {isWarmSummary
            ? `Starting safety rules are active until ${DEFAULT_MIN_CALIBRATION_SAMPLES} notes are double-checked (${primarySection?.sampleCount ?? 0} of ${DEFAULT_MIN_CALIBRATION_SAMPLES} done).`
            : `Double-checked ${totalCheckedNotes} notes so far across neighborhood phones and browsers.`}
        </p>
      </section>

      <details className="ledger-tech-details">
        <summary>Technical details</summary>
        <div className="calibration-probe-box">
          {sections.map(renderCalibrationSection)}

          <dl className="calibration-metrics">
            <div className="calibration-metric-row">
              <dt>Coordinator brief model</dt>
              <dd>{brief?.model || "None"}</dd>
            </div>
            <div className="calibration-metric-row">
              <dt>Device signing key (Ed25519)</dt>
              <dd>{deviceKeyFingerprint ? `${deviceKeyFingerprint}…` : "Not initialized"}</dd>
            </div>
            <div className="calibration-metric-row">
              <dt>Conformal scoring weights</dt>
              <dd>
                quote {CONFORMAL_WEIGHTS.quote.toFixed(2)} · cue {CONFORMAL_WEIGHTS.cue.toFixed(2)} ·
                complex {CONFORMAL_WEIGHTS.complex.toFixed(2)} · self{" "}
                {CONFORMAL_WEIGHTS.self.toFixed(2)} · quorum {CONFORMAL_WEIGHTS.quorum.toFixed(2)}
              </dd>
            </div>
          </dl>

          {sections.map((profile) => (
            <dl key={`tech-${profile.modelFamily}`} className="calibration-metrics">
              <div className="calibration-metric-row">
                <dt>Model family</dt>
                <dd>{profile.modelFamily}</dd>
              </div>
              <div className="calibration-metric-row">
                <dt>Profile version &amp; sampleCount</dt>
                <dd>
                  v{profile.version} · n={profile.sampleCount}
                </dd>
              </div>
              <div className="calibration-metric-row">
                <dt>Safety bar (λ) &amp; target α</dt>
                <dd>
                  λ {profile.threshold.toFixed(2)} · α {(profile.targetAlpha * 100).toFixed(0)}%
                </dd>
              </div>
              <div className="calibration-metric-row">
                <dt>Empirical risk</dt>
                <dd>{formatPercent(profile.empiricalRisk, 1)}</dd>
              </div>
            </dl>
          ))}

          {latestNotePreview ? (
            <>
              <p className="calibration-probe-quote">
                {latestNotePreview.rawText.slice(0, 140)}
                {latestNotePreview.rawText.length > 140 ? "…" : ""}
              </p>
              <p
                className="calibration-probe-verdict"
                data-deferred={latestNotePreview.result.exceeded ? "true" : "false"}
              >
                {latestNotePreview.result.exceeded
                  ? `Conformal score ${latestNotePreview.result.score.toFixed(2)} > threshold ${latestNotePreview.result.threshold.toFixed(2)} · deferred or flagged`
                  : `Conformal score ${latestNotePreview.result.score.toFixed(2)} ≤ threshold ${latestNotePreview.result.threshold.toFixed(2)} · kept on device`}
              </p>
              <dl className="calibration-metrics">
                <div className="calibration-metric-row">
                  <dt>Quote grounding deficit</dt>
                  <dd>{latestNotePreview.result.breakdown.quoteDeficit.toFixed(2)}</dd>
                </div>
                <div className="calibration-metric-row">
                  <dt>Life-safety cue deficit</dt>
                  <dd>{latestNotePreview.result.breakdown.cueDeficit.toFixed(2)}</dd>
                </div>
                <div className="calibration-metric-row">
                  <dt>Compound complexity</dt>
                  <dd>{latestNotePreview.result.breakdown.complexityRisk.toFixed(2)}</dd>
                </div>
                <div className="calibration-metric-row">
                  <dt>Self-consistency probe</dt>
                  <dd>{formatSignalValue(latestNotePreview.result.breakdown.selfDisagreement)}</dd>
                </div>
                <div className="calibration-metric-row">
                  <dt>Peer quorum disagreement</dt>
                  <dd>
                    {formatSignalValue(latestNotePreview.result.breakdown.quorumDisagreement)}
                  </dd>
                </div>
              </dl>
            </>
          ) : null}
        </div>
      </details>
    </div>
  );

  if (inline) {
    return (
      <section aria-labelledby={titleId}>
        <div className="sec-head" style={{ paddingTop: 0 }}>
          <h2 id={titleId} className="firstrun-heading" style={{ fontSize: "1.4rem" }}>
            Ledger
          </h2>
          <button type="button" className="btn-text" onClick={handleClose}>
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
      className="sheet-dialog sheet-dialog--mobile-full calibration-dialog"
      aria-labelledby={titleId}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="firstrun-heading">
          Ledger
        </h1>
        <button type="button" className="btn-text" onClick={handleClose}>
          Close
        </button>
      </div>
      {bodyContent}
    </dialog>
  );
}
