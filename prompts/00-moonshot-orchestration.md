# Master Agent Orchestration: Porchlight Frontier Moonshots (11 + 12 + 13)

Read this file first before dispatching any wave or agent.
Do **NOT** edit source files (`web/`, `ios/`, `firebase/`) until you have completed **Step 0 (Baseline Checkpoint)**.

---

## 1. Unified Research Thesis & Architecture

Porchlight already ships a real 3-tier hybrid AI architecture (**Tier 1** on-device `Apple Foundation Models` / `Chrome Gemini Nano`, **Tier 2** `MultipeerConnectivity` neighbor compute lending with dual Ed25519 signatures + `verifyQuote`, **Tier 3** Cloud Gemini blind second opinions + coordinator briefs + OSM street graph routing).

Together, the three moonshot briefs transform Porchlight from an offline-first needs board into a unified, publishable research system:

> **"Porchlight: Provably Risk-Bounded, Zero-Infrastructure Hybrid AI over Physical Disaster Graphs"**

| Brief | Agent | Core Scientific / Systems Contribution | Primary Platform Scope |
|---|---|---|---|
| [11-conformal-hybrid-ai.md](file:///Users/dochuong/Hybrid%20AI/prompts/11-conformal-hybrid-ai.md) | **Agent A** | **Zero-Logit Conformal Risk Control (CRC / ACI) + Cloud-to-Edge Blind-Spot Distillation:** Distribution-free triage risk control *without* token `logprobs` using quote grounding, life-safety cue deficits, perturbation probes, and offline peer quorum; plus PII-scrubbed signed prompt patches pushed back to offline phones. | `web/src/lib/conformal*`, `web/src/lib/distiller*`, `web/src/features/calibration/*`, `ios/Porchlight/Domain/Conformal*`, `ios/Porchlight/Views/CalibrationSheet.swift`, `benchmarks/conformal-triage/*` |
| [12-zero-radio-semantic-sync.md](file:///Users/dochuong/Hybrid%20AI/prompts/12-zero-radio-semantic-sync.md) | **Agent B** | **Zero-Radio Semantic Sync:** Treats on-device AI + OSM map street dictionaries as a ~20× semantic source coder (~35–58 B/card), layered under Reed-Solomon `GF(2^8)` FEC, a pure-DSP voice-band `16-FSK` walkie-talkie modem, and a rateless Luby Transform (LT) animated QR fountain—unlocking **iOS ↔ Chrome ↔ Android offline sync** and **cross-platform offline compute lending**. | `web/src/lib/porchCodec*`, `reedSolomon*`, `acousticModem*`, `fountain*`, `qrBridge*`, `web/src/features/zeroradio/*`, `ios/Porchlight/Domain/{PorchCodec,ReedSolomon,FountainCodec}.swift`, `ios/Porchlight/Services/AcousticModemService.swift`, `ios/Porchlight/Views/ZeroRadioShareSheet.swift`, `shared-vectors/*`, `benchmarks/zero-radio/*` |
| [13-living-disaster-physics.md](file:///Users/dochuong/Hybrid%20AI/prompts/13-living-disaster-physics.md) | **Agent C** | **Living Disaster Physics:** Extracts verbatim-quoted road hazards, survival clocks, and supply capacities; dynamically severs/heals OSM `StreetGraph` edges; runs Tarjan's $O(V+E)$ bridge & cut-island detection; synthesizes multi-hop compound supply chains; and solves **Joint Physical-Supply + DTN Data-Mule Orienteering** offline in `< 8 ms`. | `web/src/lib/survivalClock*`, `supplyChain*`, `orienteering*`, `web/src/features/map/hazardGraph*`, `WalkingRoundSheet.tsx`, `ios/Porchlight/Domain/{HazardGraph,SurvivalClock,VolunteerRoutePlanner}.swift`, `ios/Porchlight/Views/WalkingRoundSheet.swift`, `benchmarks/disaster-physics/*` |

### How the Three Moonshots Lock Together (Cross-Moonshot Synergies)

1. **Synergy 11 + 12 — Cloud-to-Blackout Calibration Propagation:**
   A signed `CalibrationProfileDoc` (< 2 KB JSON / < 700 B wire packet) serializes through `PorchWirePacket` (`packetType = 0x02`) and `RelayMessage.calibrationProfile(...)`. Phones trapped in a multi-week cell outage receive **cloud-calibrated risk thresholds $\hat{\lambda}_t$ and distilled blind-spot prompt patches** via `MultipeerConnectivity`, animated LT-QR, or walkie-talkie audio bursts—updating their offline safety bounds with zero internet.
2. **Synergy 11 + 13 — Risk-Aware Triage + Physical Survival Clocks:**
   Both `needsSecondCheck == true` (conformal uncertainty flag) and verified `deadlineAtMs` (ticking oxygen/insulin batteries) feed directly into the Orienteering objective $U_{\text{decay}}$ and prioritize which offline cards get reviewed first in `processSecondOpinions` (`web/src/lib/review.ts`).
3. **Synergy 12 + 13 — Radio Encounter Telemetry → DTN Orienteering Gain:**
   Every successful sync via `RelayService` (Multipeer), `AcousticModem`, or `LT-QR` updates per-street `lastPeerHeardMs` timestamps. The Volunteer Walking Loop Optimizer uses street staleness directly inside $I_{\text{DTN}}(s)$ so walking volunteers automatically sweep radio-isolated street pockets cut off by Tarjan cut-edges.

---

## 2. Universal Hard Rules (All Waves & Agents)

Every agent MUST obey these non-negotiable project invariants (derived from `design/porch/NOTES.md`, `README.md`, and `prompts/04-second-look.md`):

1. **Porch Design System (`design/porch/NOTES.md`, `web/src/styles/tokens.css`, `ios/Porchlight/Theme/PorchlightTheme.swift`):**
   - **Font:** `Atkinson Hyperlegible Next` only (`--font-sans` / `PorchlightFont`). Never introduce monospace fonts or tight negative tracking.
   - **No icons, no emoji, no glow.** No radial blurs, halos, or glowing box-shadows.
   - **Words, not chips/pills:** Colored text labels only; never pill badges for status/urgency/engine.
   - **Color discipline:** Amber (`--lamp`, `--lamp-edge`, `--lamp-ink`, `--lamp-mark` / `PorchlightColor.lamp*`) means **strictly** *"ran on this device"*. Cloud uses slate (`--cloud-ink` / `PorchlightColor.cloudInk`). Critical urgency & severed map hazards use `--critical` (`#bf3418` light / `#ff8a70` dark) and `--map-crit` (`#ff6b3d` on night map). Offers use `--share-ink` / `--map-offer` (`#8fc9b4`).
   - **Touch & Motion:** Side gutter `24px`, tap targets `>= 44px`, buttons `56px` height / `16px` radius, sheet radius `26px`, honor `prefers-reduced-motion` (Web) and Accessibility Reduce Motion (iOS).
2. **Honesty & Anti-Hallucination:**
   - Never fabricate quotes, hazards, deadlines, or matches. Every quote, hazard, deadline, and supply capability MUST pass `verifyQuote` (`web/src/lib/validator.ts` / `ios/Porchlight/Domain/Validator.swift`: verbatim substring of `rawText`, 3–120 chars).
   - Never guess inference provenance. Always inspect `result.response.inferenceSource` (Web) or `response.rawResponse.modelVersion` (iOS).
   - Never give medical, rescue, or safety advice. The AI structures, extracts grounded claims, and suggests; **a person always confirms**.
3. **Cryptographic Backward Compatibility:**
   - **NEVER** modify the field list, key ordering, or byte encoding of existing canonical JSON payloads in `ios/Porchlight/Domain/CardSigner.swift` (`SignedCardPayload`, `SignedRawNotePayload`, `SignedCardSortAttestation`, `SignedSortReceiptPayload`) or `web/src/lib/cardCrypto.ts` (`canonicalCardPayloadJSON`, `canonicalCardSortAttestationJSON`).
   - All new signed artifacts use explicit domain separation prefixes (`"porchlight:cal:v1:"` for calibration profiles, `"porchlight:wire:v1:"` for zero-radio packets).
4. **Zero Heavy Dependencies & Strict Types:**
   - No new npm packages or Swift Package dependencies unless explicitly gated; implement math/DSP/FEC/QR/graph solvers in pure TypeScript (strict, zero `any`, passes `oxlint`) and pure Swift (`Sendable`, strict concurrency-safe).
5. **Baseline Preservation:**
   - Never break existing features: compose + markup, photo-to-cards, pre-post duplicate check, blind second opinion, coordinator brief, Night Map, Porch Relay, neighbor compute lending, Firestore security rules, or existing Web/iOS unit tests.

---

## 3. Step 0 — Pre-Flight Baseline Gate (Mandatory Before Wave 0)

Currently, branch `ios-app-and-hybrid-depth` has uncommitted work from Porch Relay & redesign. Before launching any agent:

```bash
# 1. Verify Web baseline
cd "/Users/dochuong/Hybrid AI/web"
npx tsc -b && npx vitest run && npx oxlint && npx vite build

# 2. Verify iOS baseline
cd "/Users/dochuong/Hybrid AI/ios"
xcodegen generate
xcodebuild test \
  -project Porchlight.xcodeproj \
  -scheme Porchlight \
  -destination 'platform=iOS Simulator,name=iPhone 17' \
  -only-testing:PorchlightTests

# 3. Verify Firestore rules baseline (requires JDK 21+ & Firebase CLI)
cd "/Users/dochuong/Hybrid AI"
firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"

# 4. Commit clean baseline checkpoint
git -C "/Users/dochuong/Hybrid AI" status -s
git -C "/Users/dochuong/Hybrid AI" add -A
git -C "/Users/dochuong/Hybrid AI" commit -m "Checkpoint Porch Relay, compute lending, and porch design system baseline"
git -C "/Users/dochuong/Hybrid AI" tag baseline-porch-relay
```

Do **not** launch Wave 0 until all three suites pass on the clean commit.

---

## 4. Multi-Agent Execution Topology

To eliminate merge conflicts across shared schemas, security rules, and UI shells, execute in **four strict waves**:

```text
[Step 0: Clean Checkpoint + Tag]
               │
               ▼
[Wave 0: Single Integrator — Shared Contracts & Rules]
               │
       ┌───────┼────────┐
       ▼       ▼        ▼
   [Agent A] [Agent B] [Agent C]    (Parallel in isolated git worktrees / workspace: "share")
   Brief 11  Brief 12  Brief 13
       └───────┼────────┘
               ▼
[Wave 2: Single Integrator — Merge, Wire UI/Store, Cross-Moonshot Synergies, Verify All Suites]
               │
               ▼
[Wave 3: Benchmark Harness & Empirical Ablations (Node/Web + iOS Hardware)]
```

### Wave 0 Specification — Shared Contracts (Single Integrator Agent)

Wave 0 modifies ONLY the shared contract layer so Wave 1 agents build pure modules and isolated feature UI against frozen types without touching each other's files.

#### 4.1 Type Extensions (`web/src/lib/types.ts` & `ios/Porchlight/Models/PorchlightModels.swift`)

1. **`RouteCode` addition:**
   - Web: add `"conformal_deferral"` to `RouteCode` union.
   - iOS: add `case conformalDeferral = "conformal_deferral"` to `RouteCode` enum.
2. **Physical predicate types (used by Brief 13 & persisted on cards):**
   - `CardHazardBlockage`: `"vehicle_only" | "impassable_all" | "live_wire_avoid"` (Swift `CardHazardBlockage: String, CaseIterable, Codable, Sendable`)
   - `CardHazard`: `{ blockage: CardHazardBlockage; quote: string }`
   - `CardDeadline`: `{ hoursRemaining: number; deadlineAtMs: number; resourceLabel: string; quote: string }`
   - `CardSupplyCapability`: `{ item: string; capacityCount: number; quote: string }`
3. **Optional fields on `StructuredCardDraft` & `CardDoc`:**
   - Conformal (Brief 11):
     - `conformalScore?: number | null` (`Double?`)
     - `conformalThreshold?: number | null` (`Double?`)
     - `needsSecondCheck?: boolean` (`Bool?` / `Bool` defaulting to `false`)
     - `deferredFromOnDevice?: boolean` (`Bool?` / `Bool` defaulting to `false`)
     - `calibrationProfileVersion?: number | null` (`Int?`)
   - Physics (Brief 13):
     - `hazard?: CardHazard | null`
     - `deadline?: CardDeadline | null`
     - `supplyCapability?: CardSupplyCapability | null`
   - *Backward compatibility check:* `parseCardDoc` (Web & Swift) defaults missing optional fields to `null` / `false` (`nil` / `false`). Legacy cards remain 100% valid.
4. **Conformal Calibration types (Brief 11 & Synergy 12):**
   - `ModelFamily`: `"apple-foundation-models" | "gemini-nano"`
   - `DistilledPatch`: `{ patternLabel: string; syntheticExampleInput: string; expectedKind: Kind; expectedCategory: Category; expectedUrgency: Urgency; rationale: string }`
   - `CalibrationProfileDoc`: `{ modelFamily: ModelFamily; version: number; targetAlpha: number; threshold: number; sampleCount: number; isWarmStart: boolean; empiricalRisk: number; onDeviceCoverage: number; criticalRecall: number | null; patches: DistilledPatch[]; updatedAtMs: number; signerUid: string; signerKey: string; sig: string }`

#### 4.2 Firestore Security Rules (`firebase/firestore.rules` & `firebase/test-rules.mjs`)

1. Extend `validCardFields(data)` in `firebase/firestore.rules` with optional validators for:
   - `conformalScore`: optional number in `[0, 1]`
   - `conformalThreshold`: optional number in `[0, 1]`
   - `needsSecondCheck`: optional bool
   - `deferredFromOnDevice`: optional bool
   - `calibrationProfileVersion`: optional int `>= 0 && <= 1000000`
   - `hazard`: optional map with `blockage in ['vehicle_only', 'impassable_all', 'live_wire_avoid']` and `quote is string && quote.size() >= 3 && quote.size() <= 120`
   - `deadline`: optional map with `hoursRemaining is number && hoursRemaining >= 0.1 && hoursRemaining <= 720`, `deadlineAtMs is number && deadlineAtMs >= 0`, `resourceLabel is string && resourceLabel.size() >= 1 && resourceLabel.size() <= 40`, `quote is string && quote.size() >= 3 && quote.size() <= 120`
   - `supplyCapability`: optional map with `item is string && item.size() >= 1 && item.size() <= 40`, `capacityCount is int && capacityCount >= 1 && capacityCount <= 500`, `quote is string && quote.size() >= 3 && quote.size() <= 120`
   - Note: Keep `validRelayCreate` calling `validCardFields(data)` so relayed cards carrying these fields pass cleanly, while keeping existing `SignedCardPayload` fields unchanged!
2. Add `boards/{boardId}/calibration/{modelFamily}`:
   - `allow read: if signedIn();`
   - `allow create: if signedIn() && modelFamily in ['apple-foundation-models', 'gemini-nano'] && validCalibrationProfile(request.resource.data, modelFamily);`
   - `allow update: if signedIn() && modelFamily in ['apple-foundation-models', 'gemini-nano'] && validCalibrationProfile(request.resource.data, modelFamily) && request.resource.data.version >= resource.data.version;`
   - `validCalibrationProfile` checks: `version is int && >= 1`, `targetAlpha is number && >= 0.01 && <= 0.5`, `threshold is number && >= 0 && <= 1`, `sampleCount is int && >= 0 && <= 100000`, `isWarmStart is bool`, `empiricalRisk is number && >= 0 && <= 1`, `onDeviceCoverage is number && >= 0 && <= 1`, `patches is list && patches.size() <= 3` (validate elements 0..2 with helper `validDistilledPatch`, matching `validReviewChangesList`), `updatedAtMs is number`, `signerUid == request.auth.uid`, `signerKey` string 32..128, `sig` string 64..256.
3. Add `boards/{boardId}/calibrationClaims/{modelFamily}` (lease-based distillation claim doc: `{ claimedBy, claimedAt, state in ['claimed', 'done', 'failed'] }`, mirroring `reviews/{cardId}`).
4. Update `firebase/test-rules.mjs` with emulator tests covering valid/invalid card optional fields, valid calibration create/monotonic update, downgrade version rejection, and invalid patch rejection.

#### 4.3 Remote Config Keys (`firebase/remoteconfig.template.json`, `web/src/lib/remoteConfig.ts`, `ios/Porchlight/Services/RemoteConfigService.swift`)

Add five backward-compatible runtime parameters:
- `conformal_enabled`: `true` (boolean)
- `conformal_target_alpha`: `"0.05"` (number/string parsed and clamped to `[0.01, 0.30]`)
- `conformal_distillation_enabled`: `true` (boolean)
- `zero_radio_sync_enabled`: `true` (boolean)
- `hazard_routing_enabled`: `true` (boolean)

Update `web/src/lib/remoteConfig.test.ts` to cover defaults and clamping.

#### 4.4 `RelayProtocol.swift` Extensions (`ios/Porchlight/Domain/RelayProtocol.swift`)

Add to `RelayMessage` (maintaining Codable compatibility with v1 peers):
- `case calibrationProfile(RelayCalibrationProfile)` — pushes/receives `CalibrationProfileDoc` over `MultipeerConnectivity` whenever `profile.version` is newer than the peer's known version.
- `case quorumCheckRequest(RelayQuorumCheckRequest)` and `case quorumCheckResponse(RelayQuorumCheckResponse)` — enables offline heterogeneous peer cross-checking of `needsSecondCheck` cards.

---

### Wave 1 Conflict-Free Ownership Matrix (3 Parallel Agents)

Once Wave 0 is committed, launch **Agent A**, **Agent B**, and **Agent C** concurrently using `workspace: "share"` (separate git worktrees). **Agents in Wave 1 MUST NOT edit files outside their exclusive columns** (nor edit `App.tsx`, `BoardView.tsx`, `CardItem.tsx`, `CardDetail.tsx`, `NightMap.tsx`, `BoardScreen.swift`, `AppStore.swift`, `BoardRepository.swift`, `NoteStructurer.swift`, `structurer.ts`, `review.ts`, `validator.ts`, `Validator.swift`, `cardCrypto.ts`, `CardSigner.swift` — those integration hooks happen in Wave 2).

*Exception for cleanly isolated schema/validator extensions during Wave 1:* Agent A owns `conformal*` and `distiller*`, Agent B owns `porchCodec*`, `reedSolomon*`, `acoustic*`, `fountain*`, `qrBridge*`, and Agent C owns `hazardGraph*`, `survivalClock*`, `supplyChain*`, `orienteering*`. When Agent C needs new validator/structurer prompt rules, Agent C writes clean helper parsers (`web/src/lib/physicsExtractor.ts` & `ios/Porchlight/Domain/PhysicsValidator.swift`) tested standalone in Wave 1, and Wave 2 plugs them into `structurer.ts` / `validator.ts` / `NoteStructurer.swift` / `Validator.swift` in one clean pass! That guarantees **zero merge conflicts** across Wave 1 branches.

| Directory / File Pattern | Wave 0 | Agent A (11) | Agent B (12) | Agent C (13) | Wave 2 |
|---|---|---|---|---|---|
| `web/src/lib/types.ts`, `ios/.../PorchlightModels.swift` | **OWNS** | read | read | read | read |
| `firebase/firestore.rules`, `firebase/test-rules.mjs` | **OWNS** | read | read | read | verify |
| `firebase/remoteconfig.template.json`, `remoteConfig.*` | **OWNS** | read | read | read | wire |
| `ios/Porchlight/Domain/RelayProtocol.swift` | **OWNS** | read | read | read | wire |
| `web/src/lib/conformal.ts` (+ `.test.ts`) | — | **OWNS** | — | — | wire |
| `web/src/lib/distiller.ts` (+ `.test.ts`) | — | **OWNS** | — | — | wire |
| `web/src/features/calibration/*` | — | **OWNS** | — | — | mount |
| `ios/Porchlight/Domain/ConformalCalibrator.swift` (+ Tests) | — | **OWNS** | — | — | wire |
| `ios/Porchlight/Views/CalibrationSheet.swift` | — | **OWNS** | — | — | mount |
| `benchmarks/conformal-triage/*` | — | **OWNS** | — | — | run |
| `shared-vectors/zero-radio-vectors.json` | — | — | **OWNS** | — | test |
| `web/src/lib/porchCodec.ts` (+ `.test.ts`) | — | — | **OWNS** | — | wire |
| `web/src/lib/reedSolomon.ts` (+ `.test.ts`) | — | — | **OWNS** | — | wire |
| `web/src/lib/acousticModem.ts`, `acousticWorklet.ts`, `acousticChannelSim.ts` (+ tests) | — | — | **OWNS** | — | wire |
| `web/src/lib/fountain.ts`, `qrBridge.ts` (+ tests) | — | — | **OWNS** | — | wire |
| `web/src/features/zeroradio/*` | — | — | **OWNS** | — | mount |
| `ios/Porchlight/Domain/{PorchCodec,ReedSolomon,FountainCodec}.swift` (+ Tests) | — | — | **OWNS** | — | wire |
| `ios/Porchlight/Services/AcousticModemService.swift` | — | — | **OWNS** | — | wire |
| `ios/Porchlight/Views/ZeroRadioShareSheet.swift` | — | — | **OWNS** | — | mount |
| `benchmarks/zero-radio/*` | — | — | **OWNS** | — | run |
| `web/src/lib/physicsExtractor.ts` (+ `.test.ts`) | — | — | — | **OWNS** | wire |
| `web/src/lib/survivalClock.ts`, `supplyChain.ts`, `orienteering.ts` (+ tests) | — | — | — | **OWNS** | wire |
| `web/src/features/map/hazardGraph.ts` (+ `.test.ts`), `WalkingRoundSheet.tsx` | — | — | — | **OWNS** | mount |
| `ios/Porchlight/Domain/{PhysicsValidator,HazardGraph,SurvivalClock,SupplyChainSolver,VolunteerRoutePlanner}.swift` (+ Tests) | — | — | — | **OWNS** | wire |
| `ios/Porchlight/Views/WalkingRoundSheet.swift` | — | — | — | **OWNS** | mount |
| `benchmarks/disaster-physics/*` | — | — | — | **OWNS** | run |
| `App.tsx`, `BoardView.tsx`, `CardItem.tsx`, `CardDetail.tsx`, `NightMap.tsx`, `structurer.ts`, `validator.ts`, `review.ts`, `cardCrypto.ts`, `boardRepo.ts`, `AppStore.swift`, `BoardRepository.swift`, `NoteStructurer.swift`, `Validator.swift`, `CardSigner.swift`, `RelayService.swift`, `BoardScreen.swift`, `RelayScreen.swift`, `project.yml` | — | — | — | — | **OWNS** |

---

## 5. Wave 2 Integration Checklist (Single Integrator Agent)

After merging Agent A, Agent B, and Agent C branches into `ios-app-and-hybrid-depth`:

1. **Regenerate Xcode project (`cd ios && xcodegen generate`)** so all new Swift files and test files are cleanly registered in `Porchlight.xcodeproj`, and add `NSMicrophoneUsageDescription` + `NSCameraUsageDescription` to `ios/project.yml` `Info.plist` properties for Acoustic Modem & Optical QR.
2. **Wire Moonshot 11 (Conformal + Distillation):**
   - `web/src/lib/structurer.ts` & `ios/Porchlight/AI/NoteStructurer.swift`: inject verified `CalibrationProfileDoc.patches` (capped at 900 chars) into system prompt; compute `computeNonConformityScore(...)` after on-device validation; trigger `conformal_deferral` when online + `score > threshold` + `conformal_enabled`; mark `needsSecondCheck = true` when offline + `score > threshold`.
   - `web/src/lib/review.ts`: prioritize `needsSecondCheck === true` cards first in `processSecondOpinions`; compute asymmetric triage loss `computeTriageLoss` across completed reviews; trigger `runCloudDistillation` when `>= 3` un-distilled high-loss errors accumulate; publish signed `CalibrationProfileDoc` to `boards/{boardId}/calibration/{modelFamily}`.
   - `web/src/lib/boardRepo.ts` & `ios/Porchlight/Services/BoardRepository.swift`: subscribe to `boards/{boardId}/calibration`, save/parse conformal & physics optional fields on cards, exchange `CalibrationProfileDoc` & `QuorumCheck` over `RelayService`.
   - UI: subtle text-only `"Needs second check"` note on `CardItem.tsx` / `CardRowView.swift`; mount `CalibrationPanel` / `CalibrationSheet` from header / DemoSheet.
3. **Wire Moonshot 12 (Zero-Radio Semantic Sync + Cross-Platform Compute Lending):**
   - `web/src/lib/cardCrypto.ts`: add persistent IndexedDB Ed25519 signing identity (matching `CardSigner.swift` Keychain storage) + `signRawNote`, `signCardSortAttestation`, `signSortReceipt`, `signWirePacket`, `signCalibrationProfile` matching Swift canonical JSON byte-for-byte.
   - `web/src/lib/porchCodec.ts` & `ios/Porchlight/Domain/PorchCodec.swift`: support `packetType = 0x01` (cards), `0x02` (signed `CalibrationProfileDoc` — **Synergy 11+12**), `0x03`/`0x04` (cross-platform `SORT_REQUEST`/`SORT_RESPONSE` so an offline phone borrows Chrome Gemini Nano!).
   - Mount `ZeroRadioModal` (Web header / Relay panel) and `ZeroRadioShareSheet` (iOS `RelayScreen.swift`: `"Share by QR or sound"`). Update per-street `lastPeerHeardMs` on every incoming sync (**Synergy 12+13**).
4. **Wire Moonshot 13 (Living Disaster Physics):**
   - Extend `multiCardSchema` / `CardItemGenerationOutput` & `SYSTEM_PROMPT` with optional grounded `hazard`, `deadline`, `supplyCapability`; run `PhysicsValidator` inside `Validator` (`web/src/lib/validator.ts` & `ios/Porchlight/Domain/Validator.swift`) so unquoted or non-duration deadlines are deterministically dropped.
   - `web/src/features/map/NightMap.tsx`: render `AttributedStreetGraph` severed edges as crisp dashed `--map-crit` (`#ff6b3d`) strokes (no glow!), render multi-stop dotted volunteer walking loop, and expose Tarjan cut-island warning banner above `BoardView` / `BoardScreen` when islands exist.
   - `CardItem.tsx` / `CardDetail.tsx` / `CardDetailSheet.swift`: render verbatim survival countdown (`evaluateSurvivalClock`) and `"Plan a walking round"` drawer (`WalkingRoundSheet`).
5. **Run Full Verification Gate:**
   - Web: `npx tsc -b && npx vitest run && npx oxlint && npx vite build`
   - iOS: `xcodegen generate && xcodebuild test -project Porchlight.xcodeproj -scheme Porchlight -destination 'platform=iOS Simulator,name=iPhone 17' -only-testing:PorchlightTests`
   - Firebase Rules: `firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"`
   - Cross-Language Vector Parity Test: verify `shared-vectors/zero-radio-vectors.json` passes identically in Vitest and XCTest.

---

## 6. Two Execution Tracks

### Track H — `#BuildHybridAI` Hackathon Sprint (Nov 24 – Nov 30, 2:00 PM PT)

| Date | Wave | Concrete Deliverables | Stop/Go Gate |
|---|---|---|---|
| **Nov 24 (Today PM)** | Step 0 + Wave 0 | Clean baseline commit + tag; shared types, Firestore rules + emulator tests, Remote Config keys, `RelayProtocol` additions. Launch Wave 1 Agents A, B, C in parallel. | All existing tests + rules tests green on Wave 0 commit. |
| **Nov 25** | Wave 1 Completion | Agent A finishes `conformal` + `distiller` + unit tests + benchmark scaffold. Agent B finishes `PorchCodec` + `ReedSolomon` + `AcousticModem` (`radio_safe`) + `FountainCodec` + `shared-vectors`. Agent C finishes `PhysicsValidator` + `HazardGraph` (Tarjan) + `SurvivalClock` + `VolunteerRoutePlanner` + unit tests. | All 3 agent branches pass standalone unit tests + zero-radio cross-language hex vectors match byte-for-byte. |
| **Nov 26** | Wave 2 Integration | Merge A + B + C into integration branch; wire `structurer`/`NoteStructurer`, `CardSigner`/`cardCrypto`, `NightMap` hazards + walking loop, `CalibrationSheet`, `ZeroRadioShareSheet` (Acoustic + LT-QR), and cross-platform compute lending. | Live end-to-end tests on **physical iPhone + iPad Pro M4 + Mac Chrome**: (1) Acoustic Chirp iPhone → Chrome Nano; (2) Conformal deferral + signed calibration propagation; (3) Washed-out road reroutes walking round around Tarjan island. |
| **Nov 27** | Wave 3 Polish & Benchmarks | Run `benchmarks/conformal-triage`, `benchmarks/zero-radio`, `benchmarks/disaster-physics` to record real empirical metrics; polish porch typography & reduce-motion; deploy Firebase Hosting (`web/dist`) + Remote Config template. | Full rehearsal of 3-minute demo twice in a row with zero mock fakes. |
| **Nov 28–30** | Submission Freeze | Finalize `README.md` with honest empirical table, record ≤ 3 min YouTube demo (English), verify App Check tokens & public Apache-2.0 repo, submit on Devpost before **Nov 30, 2:00 PM PT**. | All checklist items in `HACKATHON.md` checked off. |

### Track R — Research Paper Track (Post-Nov 30 Expansion)

After hackathon submission, freeze the demo branch and expand `benchmarks/` for formal publication (targeting **NeurIPS/MLSys** workshop or **ACM MobiSys / CHI**):
1. **Conformal Triage Ablation:** Run 500+ annotated crisis notes across real Apple Foundation Models (on-device M4/A18) and Chrome Gemini Nano vs. Cloud Gemini Flash/Pro; plot Risk–Coverage curves across $\alpha \in [0.02, 0.20]$; ablate each of the 5 non-conformity signals ($f_{\text{quote}}, f_{\text{cue}}, f_{\text{complex}}, f_{\text{self}}, f_{\text{quorum}}$); measure before/after distillation recall with held-out storm splits.
2. **Physical-Layer Zero-Radio Hardware Study:** Measure real-world Acoustic Packet Delivery Ratio (PDR) and RS-corrected BER across two physical FRS walkie-talkies at 50 m, 300 m, and 1 km, and LT-QR screen-to-camera decode time under glare, 30° tilt, and 50% motion blur across iOS + Chrome.
3. **Agent-Based Disaster Logistics Simulation:** Run multi-volunteer discrete-event simulations on 5 real FEMA/OSM disaster neighborhoods (Swannanoa NC, Asheville River Arts, Chimney Rock, Lahaina, Tampa coastal zone), quantifying lives/critical-windows met and DTN median board convergence latency.

---

## 7. Standardized Agent Completion Report

Every agent (`Wave 0`, `Agent A`, `Agent B`, `Agent C`, `Wave 2`) MUST end its run by reporting:
1. **Files created/modified** (exact repo-relative paths).
2. **Commands actually executed** after the final edit and their exact pass/fail counts (e.g., `npx vitest run`, `xcodebuild test`, `firebase emulators:exec`).
3. **Invariants verified** (no glow/emoji, amber only for on-device, `verifyQuote` gating, canonical JSON backward compatibility, `shared-vectors` parity).
4. **Honest gaps / hardware dependencies** (e.g., audio hardware tested via channel simulator vs. real speaker/mic).
