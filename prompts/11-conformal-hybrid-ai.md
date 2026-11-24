# Agent A Brief (Moonshot 11): Zero-Logit Conformal Self-Calibrating Hybrid AI & Cloud-to-Edge Blind-Spot Distillation

Read this whole brief, `prompts/00-moonshot-orchestration.md`, `design/porch/NOTES.md`, `web/src/lib/review.ts`, `web/src/lib/structurer.ts`, `ios/Porchlight/Domain/Router.swift`, and `ios/Porchlight/AI/NoteStructurer.swift` before writing code.
Do **NOT** edit shared files outside your Wave 1 ownership matrix (`App.tsx`, `structurer.ts`, `review.ts`, `NoteStructurer.swift`, `AppStore.swift`, `CardSigner.swift`) during Wave 1; export clean pure modules + isolated UI views so Wave 2 wires them without conflicts.

---

## 1. Scientific Gap & Why Nobody Did This Before

1. **The Production Blind Spot:** Commercial hybrid AI apps (`Firebase AI Logic` with Chrome Gemini Nano and Apple Foundation Models) route between on-device and cloud with static rules (note length, language, `navigator.onLine`). Look at `web/src/lib/router.ts` (`ON_DEVICE_MAX_CHARS = 1200`) and `ios/Porchlight/Domain/Router.swift`.
2. **The Academic Gap:** Every 2025–2026 paper on *Conformal LLM Routing* and *Learning to Defer* assumes open-weights models that expose per-token **logits / logprobs**. Neither Chrome's Prompt API (`LanguageModel`) nor Apple's `FoundationModels.SystemLanguageModel` exposes token logprobs!
3. **Porchlight's Unfair Advantage:** `web/src/lib/review.ts` (`processSecondOpinions`) **already runs blind cloud second opinions** on on-device cards whenever any phone reconnects, generating paired ground-truth comparisons `compareOpinions(card, cloudItem, streetNames)`. Today that telemetry is only rendered once on a card and thrown away.
4. **This Brief Closes the Loop:**
   - Defines a **Zero-Logit Structural Non-Conformity Score** $s(x, \hat{y}) \in [0, 1]$ from verifiable linguistic, grounding, self-consistency, and peer-quorum signals.
   - Defines an **Asymmetric Life-Safety Triage Loss** $L(\hat{y}_{\text{device}}, y_{\text{cloud}}) \in [0, 1]$ over completed reviews.
   - Computes **Finite-Sample Conformal Risk Control (CRC)** + online **Adaptive Conformal Inference (ACI)** bounds per `modelFamily` (`"apple-foundation-models"` vs `"gemini-nano"`), guaranteeing $\mathbb{E}[L \mid s \le \hat{\lambda}_t] \le \alpha$ (default $\alpha = 0.05$).
   - Uses `ONLY_IN_CLOUD` Gemini to **distill recurring blind spots** into $\le 3$ PII-scrubbed, Ed25519-signed prompt patches (`CalibrationProfileDoc`) pushed back to offline phones via Firestore, Porch Relay, Optical QR, and Acoustic Chirp.

---

## 2. Hard Rules & File Ownership

### Universal Invariants (Break None)
- **No icons, no emoji, no glow.** Text, lines, rules, and porch colors only (`Atkinson Hyperlegible Next`).
- **Amber (`--lamp*` / `PorchlightColor.lamp*`) strictly means "ran on this device".** Cloud deferral uses slate (`--cloud-ink` / `PorchlightColor.cloudInk`). Critical triage uses `--critical`.
- **Never block offline help:** When offline and $s(x, \hat{y}) > \hat{\lambda}_t$, still post the card immediately on-device! Flag `needsSecondCheck: true` so it gets top review priority on reconnect or offline peer quorum—never withhold an emergency note.
- **Never fake provenance or calibration confidence:** If $n < 10$ reviewed cards exist for a model family, `isWarmStart` MUST be `true` and UI MUST explicitly say `"Prior threshold (warm-up · N/10 reviews)"` rather than claiming empirical statistical calibration.
- **PII Safety on Distilled Patches:** Never leak real neighbor names, phone numbers, emails, or street house numbers from private boards into shared `CalibrationProfileDoc` examples.

### Wave 1 Exclusive Ownership (Agent A)
- Web:
  - `web/src/lib/conformal.ts` & `web/src/lib/conformal.test.ts`
  - `web/src/lib/distiller.ts` & `web/src/lib/distiller.test.ts`
  - `web/src/features/calibration/CalibrationPanel.tsx` & `web/src/features/calibration/calibration.css` (or styles imported cleanly via Wave 2)
- iOS:
  - `ios/Porchlight/Domain/ConformalCalibrator.swift`
  - `ios/Porchlight/Views/CalibrationSheet.swift`
  - `ios/PorchlightTests/ConformalCalibratorTests.swift`
- Benchmarks:
  - `benchmarks/conformal-triage/dataset.json`
  - `benchmarks/conformal-triage/run-benchmark.ts`
  - `benchmarks/conformal-triage/README.md`

---

## 3. Mathematical Specification

### 3.1 Zero-Logit Structural Non-Conformity Function $s(x, \hat{y}) \in [0, 1]$

Given raw input note $x = \texttt{rawText}$, board context `knownStreets`, and candidate on-device output $\hat{y} = \{\texttt{items}: [\hat{y}_1, \dots, \hat{y}_k]\}$, compute five normalized signals $f_j \in [0, 1]$ with base weights $w_j$:

1. **Quote-Grounding Deficit ($f_{\text{quote}}$, weight $w_{\text{quote}} = 0.28$):**
   For each draft item $\hat{y}_i$, check `verified = verifyQuote(draft.quote, rawText)`.
   - Let `uniqueQuoteChars` be the character count of the union of verified non-overlapping quote spans (or sum of distinct verified quote lengths capped at `min(rawText.trim().length, 240)`).
   - Let `denom = max(1, min(rawText.trim().length, 240))`.
   - `rawDeficit = 1 - clamp(uniqueQuoteChars / denom, 0, 1)`.
   - If *any* extracted draft item has `verified === null`, enforce a minimum floor `max(rawDeficit, 0.70)` (an ungrounded claim is inherently high risk).

2. **Asymmetric Life-Safety Cue Deficit ($f_{\text{cue}}$, weight $w_{\text{cue}} = 0.32$):**
   Deterministic domain safety net checking whether high-stakes words in `rawText` (normalized lowercase, collapsed whitespace) were under-triaged by the SLM:
   - `CRITICAL_CUE_PATTERNS`:
     - `/\b(insulin|oxygen|concentrator|cpap|bipap|dialysis|nebulizer|epi[\s-]?pen|ventilator)\b/i`
     - `/\b(trapped|unconscious|not breathing|cannot breathe|can't breathe|chest pain|seizure|bleeding heavily|anaphylaxis|overdose)\b/i`
     - `/\b(rising water|on the roof|flooding inside|house flooded)\b/i`
     - `/\b(\d+(?:\.\d+)?|few|couple)\s*(h|hr|hrs|hour|hours|min|mins|minutes)\s*(left|remaining|of battery|of oxygen)\b/i`
   - `URGENT_CUE_PATTERNS`:
     - `/\b(downed (?:power )?line|live wire|sparking|gas leak|bridge (?:is )?(?:out|washed out|collapsed)|road washed out)\b/i`
     - `/\b(out of (?:drinking )?water|no drinking water|baby formula|elderly|wheelchair|stranded)\b/i`
   - Determine `maxUrgency` across $\hat{y}$ (`critical` > `high` > `normal`) and `hasNeedOrInfo` (check if a critical cue was mislabeled as `offer` or `info` without `need`):
     - If `rawText` matches `CRITICAL_CUE_PATTERNS` and `maxUrgency !== "critical"`: $f_{\text{cue}} = 1.0$.
     - Else if `rawText` matches `CRITICAL_CUE_PATTERNS` and no item has `kind === "need"` (unless explicitly reporting someone trapped/rescue `info` is excluded? No: if critical cue + `"needs"`/`"out"`/`"low"` phrase and `kind === "offer"`, penalize `0.85`): keep exact simple rule: if `CRITICAL_CUE_PATTERNS` matched and `maxUrgency !== "critical"` → `1.0`; else if `URGENT_CUE_PATTERNS` matched and `maxUrgency === "normal"` → `0.65`; else `0.0`.

3. **Compound Complexity & Under-Splitting Risk ($f_{\text{complex}}$, weight $w_{\text{complex}} = 0.15$):**
   Small on-device models frequently miss a second person/need inside multi-sentence notes:
   - `sentenceCount = count of [.!?;]+ or newline breaks` (min 1).
   - `clauseFactor = clamp((sentenceCount - 1) / 4, 0, 1)`.
   - `lengthFactor = clamp(rawText.trim().length / 1200, 0, 1)`.
   - `entityMatches`: count distinct street/house patterns (`/\b\d{1,5}\s+[A-Z][a-z]+\b/g`) + distinct `need`/`offer` contrast cues (`/\b(also|and i have|meanwhile|plus)\b/i`).
   - `underSplitPenalty = (items.length === 1 && entityMatches >= 2) ? 1.0 : 0.0`.
   - $f_{\text{complex}} = \text{clamp}(0.40 \cdot \text{clauseFactor} + 0.35 \cdot \text{lengthFactor} + 0.25 \cdot \text{underSplitPenalty},\; 0,\; 1)$.

4. **Perturbation Self-Consistency Probe ($f_{\text{self}}$, weight $w_{\text{self}} = 0.15$, *optional*):**
   - Compute fast preliminary score $s_{\text{fast}}$ from $\{f_{\text{quote}}, f_{\text{cue}}, f_{\text{complex}}\}$ using renormalized weights (`0.28 / 0.75`, `0.32 / 0.75`, `0.15 / 0.75`).
   - Only run the probe when `enableSelfProbe === true`, `knownStreets.length >= 2`, and $s_{\text{fast}} \in [0.25, 0.75]$ (band around threshold—saves latency on obvious safe/unsafe notes!).
   - Run a second on-device inference pass with `[...knownStreets].reverse()`.
   - Compute `structuredDisagreement(draftsA, draftsB)`:
     $$d(\hat{y}^{(1)}, \hat{y}^{(2)}) = 0.25 \cdot \mathbf{1}[|\hat{y}^{(1)}| \neq |\hat{y}^{(2)}|] + 0.75 \cdot \text{mean}_{i}\!\Big(0.45 \cdot \mathbf{1}[u_i^{(1)} \neq u_i^{(2)}] + 0.25 \cdot \mathbf{1}[k_i^{(1)} \neq k_i^{(2)}] + 0.15 \cdot \mathbf{1}[c_i^{(1)} \neq c_i^{(2)}] + 0.15 \cdot \mathbf{1}[st_i^{(1)} \neq st_i^{(2)}]\Big)$$
     (matching items greedily by order up to `min(len1, len2)`).

5. **Offline Heterogeneous Peer Quorum Disagreement ($f_{\text{quorum}}$, weight $w_{\text{quorum}} = 0.10$, *optional*):**
   - Same `structuredDisagreement(localDrafts, peerDrafts)` metric when a neighbor device (ideally different model family, e.g., Apple Foundation Models vs. Gemini Nano) returns a signed `RelayQuorumCheckResponse`.

6. **Final Score Normalization:**
   Let $A \subseteq \{\text{quote}, \text{cue}, \text{complex}, \text{self}, \text{quorum}\}$ be the signals actually computed:
   $$s(x, \hat{y}) = \frac{\sum_{j \in A} w_j \cdot f_j}{\sum_{j \in A} w_j} \in [0, 1]$$
   Return `NonConformityResult { score, threshold, exceeded, needsSecondCheck, breakdown: { quoteDeficit, cueDeficit, complexityRisk, selfDisagreement, quorumDisagreement } }`.

---

### 3.2 Asymmetric Life-Safety Triage Loss $L(\hat{y}_{\text{device}}, y_{\text{cloud}}) \in [0, 1]$

Computed deterministically from a completed `ReviewDoc` (`web/src/lib/review.ts` / `compareOpinions` output) + its paired `CardDoc`:

1. If `review.state !== "done"`: skip (cannot score).
2. If `review.outcome === "dismissed"` (human coordinator explicitly confirmed phone was right and dismissed the cloud second opinion): $L = 0.0$.
3. Otherwise extract field disagreements from `review.changes`:
   - **`urgencyLoss`:**
     - If `change.field === "urgency"`:
       - `cloud === "critical"` and `phone !== "critical"` → `1.0` (catastrophic under-triage)
       - `cloud === "high"` and `phone === "normal"` → `0.50`
       - `phone` stricter than `cloud` (e.g., `critical` vs `high`/`normal`) → `0.15` (safe false alarm, tiny cost)
     - Else `0.0`.
   - **`kindLoss`:**
     - If `change.field === "kind"`:
       - `cloud === "need"` and `phone !== "need"` → `0.60`
       - Any other `kind` mismatch → `0.35`
     - Else `0.0`.
   - **`secondaryLoss`:**
     - `+0.25` if `"category"` in `changes`
     - `+0.20` if `"street"` in `changes`
     - `+0.10` if `"peopleCount"` in `changes`
4. Total bounded loss:
   $$L = \min\!\Big(1.0,\; \max(\text{urgencyLoss}, \text{kindLoss}) + 0.5 \cdot \text{secondaryLoss}\Big) \in [0, 1]$$

Note: We MUST store `conformalScore` on `CardDoc` at creation time so historical calibration pairs $(s_i, L_i)$ are exact! For legacy cards created before Wave 0 lacking `card.conformalScore`, recompute the deterministic fast score `computeNonConformityScore(card.rawText, [draftFromCard], { enableSelfProbe: false }).score` so existing boards bootstrap immediately.

---

### 3.3 Finite-Sample Conformal Risk Control (CRC) + Online ACI Update

Let $\{(s_i, L_i)\}_{i=1}^n$ be all completed, scorable calibration pairs for a given `modelFamily` (`"apple-foundation-models"` or `"gemini-nano"`) and let target risk level $\alpha \in [0.01, 0.30]$ (default `0.05` from Remote Config `conformal_target_alpha`).

#### Exact Finite-Sample CRC Step (Angelopoulos et al. CRC bound):
For any candidate acceptance threshold $\lambda \in [0, 1]$, define the conservative empirical accepted-risk estimator (with `+1` smoothing for exact finite-sample validity since $L_i \in [0, 1]$):
$$\hat{R}_n(\lambda) = \frac{1}{n + 1}\left(1 + \sum_{i=1}^n L_i \cdot \mathbf{1}[s_i \le \lambda]\right)$$
Because $\hat{R}_n(\lambda)$ is monotonically non-decreasing in $\lambda$, evaluate at candidate breakpoints $\Lambda = \{0.0\} \cup \{s_i : 1 \le i \le n\} \cup \{1.0\}$ sorted ascending, and choose:
$$\hat{\lambda}_{\text{CRC}} = \max\!\left\{\lambda \in \Lambda : \hat{R}_n(\lambda) \le \alpha\right\}$$
Clamp $\hat{\lambda}_{\text{CRC}}$ into `[0.08, 0.92]`.

- **Warm-Start Guard (`n < 10`):**
  When $n < 10$, even $\frac{1}{n+1} > 0.09 > \alpha = 0.05$, making CRC vacuously return `0.08` (deferring almost everything). Therefore:
  - Set `isWarmStart = true` whenever $n < 10$.
  - Blend smoothly toward cold-start prior $\lambda_0 = 0.42$:
    $$\hat{\lambda}_t = \left(1 - \frac{n}{10}\right)\lambda_0 + \frac{n}{10}\hat{\lambda}_{\text{CRC}}$$
  - Once $n \ge 10$, `isWarmStart = false` and $\hat{\lambda}_{\text{CRC}}$ governs purely (or blends with ACI step below).

#### Online Adaptive Conformal Inference (ACI) Step for Storm Distribution Drift:
When new review observations arrive sequentially during an evolving storm (e.g., sudden wave of generator/medical notes shifting the note distribution), update from the most recent window (or incremental stream of newest $m$ observations since `profile.updatedAtMs`) using step size $\gamma = 0.05$:
$$\lambda_{t+1} = \text{clip}_{[0.08, 0.92]}\!\left(\lambda_t + \gamma\big(\alpha - L_t \cdot \mathbf{1}[s_t \le \lambda_t]\big)\right)$$
Note how clean and self-healing this is:
- If the phone accepts a note ($s_t \le \lambda_t$) and makes a `critical` mistake ($L_t = 1.0$), $\lambda_{t+1}$ immediately drops by $0.05(1 - \alpha) \approx 0.0475$, tightening safety!
- If the phone passes safely ($L_t = 0$), $\lambda_{t+1}$ gently relaxes by $\gamma \alpha = 0.0025$, recovering on-device coverage!

#### Summary Statistics Computed Alongside $\hat{\lambda}_t$:
- `empiricalRisk`: mean of $L_i$ over accepted subset $\{i : s_i \le \hat{\lambda}_t\}$ (0 if none accepted).
- `onDeviceCoverage`: fraction $\frac{1}{n}\sum \mathbf{1}[s_i \le \hat{\lambda}_t]$.
- `criticalRecall`: across all pairs where cloud or coordinator marked `critical`, fraction that either stayed `critical` on-device OR had $s_i > \hat{\lambda}_t$ (caught by deferral/second-check flag).
- **Multi-alpha Risk–Coverage Curve helper:** `computeRiskCoverageCurve(pairs, alphas)` returning `{ alpha, threshold, empiricalRisk, crcUpperBound, onDeviceCoverage, criticalRecall }[]` for both UI display and `benchmarks/conformal-triage/`.

---

### 3.4 Cloud-to-Edge In-Context Blind-Spot Distillation (`web/src/lib/distiller.ts`)

1. **Trigger Condition:**
   When a client finishes `processSecondOpinions` (or loads completed reviews) and finds `>= 3` high-loss (`L_i >= 0.5`) reviewed cards for `modelFamily` since the current `CalibrationProfileDoc.updatedAtMs` (and `remoteConfig.conformalDistillationEnabled === true`):
2. **Lease Guard:**
   Claim `boards/{boardId}/calibrationClaims/{modelFamily}` via Firestore transaction (2-minute lease, matching `canClaimReview` in `web/src/lib/review.ts`) so concurrent clients never duplicate Gemini calls.
3. **Cloud Distillation Call (`ONLY_IN_CLOUD`):**
   Pass ONLY the anonymized error summaries (`{ phoneKind, phoneCategory, phoneUrgency, cloudKind, cloudCategory, cloudUrgency, verifiedQuotesFromReasons }`, **never** `authorName` or full `locationHint` house numbers) and ask Cloud Gemini (using strict JSON `Schema`) for `0..3` generalized `DistilledPatch` entries:
   ```json
   {
     "patches": [
       {
         "patternLabel": "Medical devices without power are critical",
         "syntheticExampleInput": "Neighbor at 12 River Rd needs CPAP running tonight, power is out.",
         "expectedKind": "need",
         "expectedCategory": "medical",
         "expectedUrgency": "critical",
         "rationale": "Life-support or refrigerated medicine during multi-day outage is critical."
       }
     ]
   }
   ```
4. **Deterministic PII Scrubber & Budget Gate (`scrubAndValidatePatches`):**
   For each candidate patch, **reject** it if any check fails:
   - String bounds: `patternLabel` 4..48 chars, `syntheticExampleInput` 10..140 chars, `rationale` 10..90 chars, valid enums `Kind`/`Category`/`Urgency`.
   - **No leaked board names:** Build a token set of all `authorName` words (length $\ge 3$) across board cards/posts. Reject if `syntheticExampleInput` or `rationale` contains any author name token (case-insensitive word boundary).
   - **No leaked real quotes/addresses:** Reject if any 4+ consecutive digit sequence (`/\d{3,}/`) in `syntheticExampleInput` or `rationale` matches a phone/house number appearing in any source board `rawText`, OR if any email pattern matches.
   - **Total Prompt Budget Gate:** Format patches with `formatDistilledPromptBlock(patches)` capped at `<= 900 characters` total so on-device 4,000-token budgets (Chrome Nano / Apple Foundation Models) never overflow.
5. **Domain-Separated Ed25519 Signing (`"porchlight:cal:v1:"`):**
   Canonical JSON sorted alphabetically by key (`empiricalRisk`, `isWarmStart`, `modelFamily`, `onDeviceCoverage`, `patches`, `sampleCount`, `signerUid`, `targetAlpha`, `threshold`, `updatedAtMs`, `version`) with explicit `fixed(6)` rounding (`Math.round(x * 1e6) / 1e6` serialized identically across JS and Swift) so both TypeScript WebCrypto and Swift CryptoKit produce **byte-identical** bytes!
   Verify signature before applying any received `CalibrationProfileDoc` over Firestore, Porch Relay, QR, or Sound.

---

## 4. Exact Module Signatures (Pure Wave 1 Deliverables)

### Web (`web/src/lib/conformal.ts`)
- `computeNonConformityScore(rawText: string, drafts: readonly StructuredCardDraft[], opts?: { knownStreets?: readonly string[]; threshold?: number; selfProbeDrafts?: readonly StructuredCardDraft[]; peerQuorumDrafts?: readonly StructuredCardDraft[] }): NonConformityResult`
- `shouldRunSelfProbe(fastScore: number, knownStreetsCount: number): boolean`
- `computeStructuredDisagreement(a: readonly StructuredCardDraft[], b: readonly StructuredCardDraft[]): number`
- `computeTriageLoss(card: Pick<CardDoc, "kind" | "category" | "urgency">, review: Pick<ReviewDoc, "state" | "outcome" | "changes">): number | null`
- `calibrateConformalThreshold(pairs: readonly CalibrationPair[], opts: { targetAlpha: number; priorThreshold?: number; minCalibrationSamples?: number; prevThreshold?: number; aciStepSize?: number }): CalibrationOutput`
- `computeRiskCoverageCurve(pairs: readonly CalibrationPair[], alphas: readonly number[]): RiskCoveragePoint[]`
- `canonicalCalibrationPayloadJSON(profile: Omit<CalibrationProfileDoc, "signerKey" | "sig">): string`

### Web (`web/src/lib/distiller.ts`)
- `scrubAndValidatePatches(rawPatches: unknown, forbiddenAuthorNames: readonly string[], sourceRawTexts: readonly string[]): DistilledPatch[]`
- `formatDistilledPromptBlock(patches: readonly DistilledPatch[]): string` *(max 900 chars)*
- `buildDistillationPrompt(errorPairs: readonly HighLossReviewSample[]): string`
- `shouldTriggerDistillation(samples: readonly HighLossReviewSample[], currentProfile: CalibrationProfileDoc | null): boolean`

### iOS (`ios/Porchlight/Domain/ConformalCalibrator.swift`)
- Exact Swift mirror (`struct NonConformityBreakdown`, `struct NonConformityResult`, `struct CalibrationPair`, `struct CalibrationOutput`, `enum ConformalCalibrator`) matching Web calculations to `1e-6`, including `canonicalCalibrationPayloadJSON(for:)` prefixed with `"porchlight:cal:v1:"` and `formatDistilledPromptBlock(_:)` capped at 900 chars.

---

## 5. Porch-Style Calibration Inspector UI

Files: `web/src/features/calibration/CalibrationPanel.tsx` and `ios/Porchlight/Views/CalibrationSheet.swift`.

Design rules from `design/porch/NOTES.md`:
- Warm paper sheet (`--paper` / `PorchlightColor.paper`), `24px` gutter, `Atkinson Hyperlegible Next`, hairline `--rule` dividers, **zero icons/emoji/glow/pills**.
- Show one section per model family (`This device — Apple Foundation Models` / `This browser — Chrome Gemini Nano`):
  - **Risk guarantee headline (tabular numbers):**
    - Active: `"Keeping missed emergencies under 5% across 42 checked notes · deferring 19% to cloud"`
    - Warm-start ($n < 10$): `"Using initial safety bar (0.42) until 10 notes are double-checked · 4 of 10 done"`
  - **Metrics table (plain rules, no card boxes):**
    - `Safety bar (λ)`: `0.42`
    - `Checked notes`: `42`
    - `Kept on phone`: `81%`
    - `Empirical risk`: `2.4% (bound ≤ 5.0%)`
    - `Critical recall`: `98%`
  - **Distilled on-device lessons (`patches`):**
    - Plain list of up to 3 learned rules (`patternLabel`, `rationale`, `"Signed by coordinator · v3"` in slate `--cloud-ink` when cloud-distilled, or `"Received offline via Porch Relay"` when synced peer-to-peer).
  - **Live Note Breakdown Preview (optional toggle for testing/judges):**
    - Shows the 5 signal contributions ($f_{\text{quote}}, f_{\text{cue}}, f_{\text{complex}}, f_{\text{self}}, f_{\text{quorum}}$) for the most recently sorted note on the board.

*(Wave 2 integration note for `CardItem.tsx` / `CardRowView.swift` & `CardDetail`:)*
- If `card.deferredFromOnDevice`: provenance reads `"Uncertain on this phone · checked in the cloud"` in `--cloud-ink`.
- If `card.needsSecondCheck && !review`: footnote reads `"Sorted on this phone · queued for second check"` in `--lamp-ink` (`PorchlightColor.lampInk`).

---

## 6. Reproducible Research Benchmark (`benchmarks/conformal-triage/`)

1. **`benchmarks/conformal-triage/dataset.json`:**
   Author **100 realistic, non-trivial disaster notes** with ground-truth `{ items: [{ kind, category, urgency, street, locationHint, peopleCount }] }` split cleanly into:
   - `20` **Implicit medical-power decay** (`"CPAP battery blinking"`, `"husband's oxygen tank down to 2 hours"`, `"insulin warm since yesterday"` — without using the word "critical" or "emergency")
   - `20` **Compound multi-household notes** (2–3 distinct people/needs/offers in one paragraph)
   - `20` **Road & hazard infrastructure updates** (washed-out bridges, live wires, tree blocking ambulance access)
   - `20` **Colloquial / messy / typo / non-standard phrasing** (`"no h2o at 18 elm pls"`, `"granny cant get down steps"`)
   - `20` **Routine offers & status updates** (should stay on-device without wasting cloud calls!)
2. **`benchmarks/conformal-triage/run-benchmark.ts`:**
   - Supports two modes:
     - `--mode=replay` (deterministic CI-safe offline run over saved model outputs or calibrated simulated SLM perturbations so CI/agents always verify the full CRC math, Risk–Coverage curve, and distillation uplift cleanly).
     - `--mode=live` (runs against Gemini API / local model outputs when API key is provided for paper tables).
   - Evaluates split calibration (`first 50` calibration, `last 50` held-out test, 10 random permutation splits):
     - Computes **Static Heuristic Router** (`length > 1200`) vs **Conformal CRC Router** across $\alpha \in \{0.02, 0.05, 0.10, 0.15\}$ vs **Conformal + Distilled Patches**.
     - Outputs `benchmarks/conformal-triage/results/risk_coverage.csv` and `benchmarks/conformal-triage/results/summary.md`.

---

## 7. Verification & Test Matrix (Must Pass Before Agent A Reports Done)

### Web (`npx vitest run src/lib/conformal.test.ts src/lib/distiller.test.ts`)
1. `computeNonConformityScore` triggers $f_{\text{cue}} = 1.0$ when `"insulin"` or `"oxygen concentrator"` is classified `normal`, and `0.0` when classified `critical`.
2. Missing verified quote enforces floor $\ge 0.70$ on $f_{\text{quote}}$.
3. Weight renormalization matches exact expected floats whether 3, 4, or 5 signals are active.
4. `calibrateConformalThreshold` monotonicity & **finite-sample risk guarantee**: over 200 synthetic exchangeable calibration/test splits ($n_{\text{cal}} = 50, n_{\text{test}} = 50, \alpha = 0.05$), mean held-out accepted risk $\le \alpha$ within finite-sample tolerance.
5. **ACI drift adaptation test**: sudden shift from benign notes ($L=0$) to adversarial notes ($L=1$) drops $\hat{\lambda}_t$ within 8 steps and recovers coverage when shift ends.
6. `isWarmStart` is `true` for $n < 10$ and transitions cleanly to `false` at $n = 10$.
7. `scrubAndValidatePatches` rejects patches containing board `authorName`, matching 3+ digit house/phone numbers, emails, or invalid enums, and clamps prompt block to $\le 900$ chars.
8. `canonicalCalibrationPayloadJSON` matches golden vector byte-for-byte.

### iOS (`ConformalCalibratorTests.swift`)
1. Port vector tests 1, 2, 3, 6, and 8 into Swift XCTest and verify exact numeric parity (`abs(a - b) < 1e-6`) and byte-identical `"porchlight:cal:v1:"` canonical JSON vs. TypeScript test vector.

### Benchmark Dry Run
Run `npx tsx ../benchmarks/conformal-triage/run-benchmark.ts --mode=replay` (or `node --experimental-strip-types` — check available Node version `>= 22.6` first so zero new devDependencies are needed!) and verify `risk_coverage.csv` + `summary.md` generate cleanly with zero errors.
