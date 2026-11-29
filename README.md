# Porchlight

**When your phone can't think, your neighbor's can.**

A calm neighborhood relief board for when a storm knocks out power and cell service — built for Web (Chrome) and iPhone.

**Live Web App:** https://porchlight-hybrid.web.app

Opening the app (web or iPhone) shows Home: start a board for your own street (it downloads that area's OpenStreetMap streets and buildings so the board works offline), join a neighbor's board by link or code, or open the Swannanoa demo.

---

## Who it is for

Porchlight is for neighbors and volunteer coordinators in the hours and days after a flood, hurricane, or power outage knocks out cell towers (such as the multi-week outages across western North Carolina after Hurricane Helene). Cloud spreadsheets and group chats go dark when towers fail, while solo offline apps keep people from seeing what the house two doors down needs or can share.

## What happens

1. **Neighbors write plain notes** about what they need (*"My dad has 2 hours left on his oxygen battery"*), what they can share (*"Spare generator and cords on Park St"*), or which road is washed out.
2. **Each phone sorts the note itself** into urgent needs, shares, time-sensitive medical clocks, and road hazards — no cell signal needed.
3. **Notes still move when networks are down:** neighbors carry sorted notes down the street on foot, borrow a neighbor's phone to sort offline if their own device can't, or pass notes phone-to-phone using a screen picture or walkie-talkie sound.
4. **When any phone reaches signal,** saved notes sync automatically, the cloud takes a careful **Second look** at phone-sorted urgent guesses, and coordinators get a plain **Situation Brief** with safe walking routes and supply matches.

## Why hybrid AI is essential

Neither the cloud nor a phone can do this job alone:

- **Offline first on the device:** When towers are down, an on-device model (Apple Intelligence on iPhone, Gemini Nano in Chrome) sorts notes and photos locally in seconds — nothing leaves the phone.
- **Borrowed help from a neighbor:** If one person's phone cannot sort offline, a nearby neighbor's phone can sort the note for them offline and hand back a signed card.
- **Cloud second look & coordination when online:** Phones are smaller than cloud models and can occasionally under-rate an urgent medical or hazard clue. As soon as signal returns, the cloud double-checks phone-sorted notes without changing the neighbor's original words, suggests corrections where needed, and helps coordinators match nearby offers to urgent needs.

| Web Desktop | Web Mobile | iPhone |
|---|---|---|
| ![Web Desktop](docs/images/porch-round-web-desktop.png) | ![Web Mobile](docs/images/porch-round-web-mobile.png) | ![iOS Board](docs/images/porch-round-ios-board-light.png) |

---

## Judge Walkthrough (~2 Minutes)

Open the pre-seeded **Swannanoa, NC** demo board: **https://porchlight-hybrid.web.app/?board=swannanoa-demo&demo=1** (or tap **Open the Swannanoa demo** on Home)

1. **Open the board:** Scan the dark neighborhood map at the top and the white cards below it.
   - *What to notice:* Only the houses asking for help or sharing supplies are lit up, cut-off blocks behind flooded roads are marked in warm orange-red, and every card shows an explicit **ON THIS PHONE**, **ON A PHONE**, **NEIGHBOR'S PHONE**, or **CLOUD** label alongside its amber or slate left edge. Above the map, the **Running out** strip shows which oxygen or insulin needs are nearly out of time.
2. **Post a sample note:** Click **Post a sample note** (or **Post a note**), then click **Sort it**.
   - *What to notice:* Right above the sorted cards, a prominent banner tells you plainly **where** your note was sorted, **how fast** it ran, and **why** — for example *"Sorted on this phone in 2.1 s. Nothing left the device."* or *"Sorted in the cloud in 1.4 s. This phone can't sort offline yet."* Click **Post note** when ready to add it, or **Edit note** to change it.
3. **Open a card with a Second look:** Click a card marked *"The cloud took a second look…"* (such as 101 Whitson Ave).
   - *What to notice:* Near the top sits the **Second look** block comparing what the phone read against what the cloud caught, with plain **Accept change** and **Keep phone's version** buttons and a readable **Chain of hands** showing who wrote, carried, and signed it.
4. **Turn off signal and post offline:** Open **Swannanoa · Menu → Simulate no signal (On)**, then click **Post a note**.
   - *What to notice:* The app keeps working offline with zero errors. If offline sorting is set up on your device, your phone still sorts the note locally; if not, Porchlight shows a clear confirmation (*"No signal and no on-device model. Saved on this phone; it will be sorted when signal returns."*) and places the note in **Notes waiting to sort**.
5. **Carry notes on foot or pass by picture or sound:** Click **Carry** on the board.
   - *What to notice:* Pick a `15 / 20 / 30 / 45 min` walking loop that routes safely around closed roads and downed wires while flagging cut-off streets, or switch to **By picture** / **By sound** to hand signed notes across phones (Web ↔ iPhone ↔ Android) with no cell service or Wi-Fi.
6. **Open the Ledger:** Click **Ledger** (top right on desktop, or **Swannanoa · Menu → Ledger** on mobile).
   - *What to notice:* The Ledger opens directly with the plain-English **Situation Brief**, **Nearby supply pairings**, and **Cut-off places**, with all accuracy charts and mathematical thresholds neatly tucked under **Technical details**.

---

## Setting Up Offline Sorting in Chrome

Porchlight uses Chrome's built-in Prompt API (Gemini Nano) for web offline sorting, which is **stable for web pages starting in Chrome 148 on desktop** — **no `chrome://flags` toggle is required.**

- **Requirements:** Desktop Google Chrome **148+** (Windows 10/11, macOS 13+, Linux, or Chromebook Plus), **~22 GB of free disk space**, and either a GPU with **>4 GB VRAM** or **16 GB+ RAM with 4+ CPU cores**.
- **How to enable inside Porchlight:** Open the dismissible **Offline sorting** banner on the board, open **Swannanoa · Menu → Offline sorting**, or open **Your name**, then click **Download offline sorting**. The one-time download (~1.5–4 GB) starts only after a click and takes several minutes while you keep using the board.
- **Fallback:** On mobile browsers or machines without those specs, Porchlight explains which requirement is missing and automatically sorts via the cloud whenever there is signal (or saves notes on-device until signal returns or a neighbor's phone helps).

---

## Technical details

### Hybrid AI Architecture

```text
                         ┌─────────────────────────────────────────┐
                         │           Neighbor Note / Photo         │
                         └────────────────────┬────────────────────┘
                                              │
                         Router (web/src/lib/router.ts, ios/Domain/Router.swift)
                                              │
           ┌──────────────────────────────────┼──────────────────────────────────┐
           ▼                                  ▼                                  ▼
 [Tier 1: This Device]             [Tier 2: Neighbor's Device]         [Tier 3: Cloud]
 Apple Foundation Models /         MultipeerConnectivity +             Firebase AI Logic
 Chrome Gemini Nano                Zero-Radio LT-QR / 16-FSK Audio     ONLY_IN_CLOUD
 (PREFER_ON_DEVICE)                (ONLY_ON_DEVICE borrow)             Reviews, Distillation & Brief
           │                                  │                                  │
           │             Zero-Logit Conformal Risk Control (CRC / ACI)           │
           │             Dual Ed25519 Signatures + verifyQuote() Gate            │
           └──────────────────┬───────────────┴──────────────────────────────────┘
                              ▼
             Firestore Offline Cache (IndexedDB / PersistentCacheSettings)
                              │
                ┌─────────────┴─────────────┐
                ▼                           ▼
   iOS SwiftUI Board & Relay     Web PWA Night Map, Clock Strip,
   + MergeAdvisor (on-device)    Carry (Orienteering / QR / Audio) & Ledger
```

### Three Core Engines

1. **Zero-Logit Conformal Risk Control (CRC / ACI) & Cloud-to-Edge Blind-Spot Distillation**
   - *Files:* [`web/src/lib/conformal.ts`](web/src/lib/conformal.ts), [`web/src/lib/distiller.ts`](web/src/lib/distiller.ts), [`web/src/features/calibration/CalibrationPanel.tsx`](web/src/features/calibration/CalibrationPanel.tsx), [`ios/Porchlight/Domain/ConformalCalibrator.swift`](ios/Porchlight/Domain/ConformalCalibrator.swift), [`ios/Porchlight/Views/CalibrationSheet.swift`](ios/Porchlight/Views/CalibrationSheet.swift).
   - Computes distribution-free triage non-conformity scores $s(x, \hat{y})$ without token log-probabilities from quote grounding, life-safety cue deficits, multi-clause complexity, self-consistency probes, and offline peer quorum. Online notes exceeding $\hat{\lambda}_t$ trigger `conformal_deferral` to Cloud Gemini; offline notes land immediately with `needsSecondCheck` prioritized for review. Recurring misses distill into PII-scrubbed, Ed25519-signed `CalibrationProfileDoc` prompt patches (`"porchlight:cal:v1:"`).
2. **Zero-Radio Semantic Sync & Cross-Platform Compute Lending**
   - *Files:* [`web/src/lib/porchCodec.ts`](web/src/lib/porchCodec.ts), [`web/src/lib/reedSolomon.ts`](web/src/lib/reedSolomon.ts), [`web/src/lib/acousticModem.ts`](web/src/lib/acousticModem.ts), [`web/src/lib/fountain.ts`](web/src/lib/fountain.ts), [`web/src/lib/zeroRadioLending.ts`](web/src/lib/zeroRadioLending.ts), [`ios/Porchlight/Domain/PorchCodec.swift`](ios/Porchlight/Domain/PorchCodec.swift), [`ios/Porchlight/Domain/ReedSolomon.swift`](ios/Porchlight/Domain/ReedSolomon.swift), [`ios/Porchlight/Domain/FountainCodec.swift`](ios/Porchlight/Domain/FountainCodec.swift), [`ios/Porchlight/Services/AcousticModemService.swift`](ios/Porchlight/Services/AcousticModemService.swift), [`shared-vectors/zero-radio-vectors.json`](shared-vectors/zero-radio-vectors.json).
   - Combines structured extraction + OSM street dictionary + `PORCH_DICT_V1` into a `59.0 B/card` binary wire format (`PorchWirePacket`), protected by CRC-16, Ed25519 (`"porchlight:wire:v1:"`), Reed-Solomon `GF(2^8)` FEC, a pure-DSP voice-band `16-FSK` walkie-talkie modem (`300–2700 Hz`), and a rateless Luby Transform animated QR fountain (BP peeling + `GF(2)` Gauss-Jordan). Enables **iOS ↔ Chrome ↔ Android** offline board sync and cross-platform borrow-to-sort requests (`SORT_REQUEST` / `SORT_RESPONSE`).
3. **Living Disaster Physics & Joint Supply + DTN Orienteering**
   - *Files:* [`web/src/features/map/hazardGraph.ts`](web/src/features/map/hazardGraph.ts), [`web/src/lib/survivalClock.ts`](web/src/lib/survivalClock.ts), [`web/src/lib/supplyChain.ts`](web/src/lib/supplyChain.ts), [`web/src/lib/orienteering.ts`](web/src/lib/orienteering.ts), [`web/src/features/map/ClockStrip.tsx`](web/src/features/map/ClockStrip.tsx), [`ios/Porchlight/Domain/HazardGraph.swift`](ios/Porchlight/Domain/HazardGraph.swift), [`ios/Porchlight/Domain/SurvivalClock.swift`](ios/Porchlight/Domain/SurvivalClock.swift), [`ios/Porchlight/Domain/SupplyChainSolver.swift`](ios/Porchlight/Domain/SupplyChainSolver.swift), [`ios/Porchlight/Domain/VolunteerRoutePlanner.swift`](ios/Porchlight/Domain/VolunteerRoutePlanner.swift).
   - Extracts strictly verbatim-quoted hazards (`impassable_all`, `live_wire_avoid`, `vehicle_only`), explicit survival deadlines (`EXPLICIT_DURATION_RE`), and supply capacities; severs/heals OSM `StreetGraph` edges dynamically; runs Tarjan's $O(V+E)$ bridge & cut-island detection; synthesizes capacitated supply matches; and solves a hazard-free walking loop balancing urgency decay with DTN street-staleness sweep gain in `< 3 ms`.

### Reproducible Benchmarks

All benchmark suites live in [`benchmarks/`](benchmarks/) and run directly against the production TypeScript modules (`node >= 22.6`):

| Suite | Benchmark / Protocol | Key Measured Result | Notes / Methodology |
|---|---|---|---|
| **Conformal Triage** | [`benchmarks/conformal-triage`](benchmarks/conformal-triage/results/summary.md) (`100` crisis notes × `10` 50/50 splits, `--mode=replay`) | Static length heuristic: **43.79%** held-out risk (**0.0%** critical recall)<br>CRC Pre-Distill (`α=0.05`): **4.44%** risk, **41.6%** on-device coverage, **92.0%** critical recall<br>CRC Post-Distill (`α=0.05`): **4.60%** risk, **99.6%** on-device coverage, **86.9%** critical recall | Deterministic CI replay over pre-recorded outputs; `--mode=live` runs full 100-note Gemini evaluation with `GEMINI_API_KEY`. |
| **Zero-Radio Compression** | [`benchmarks/zero-radio`](benchmarks/zero-radio/results/summary.md) (`100` notes vs. Firestore JSON) | `PorchCompactCard`: **59.0 B** (**14.44×** vs. `852.1 B` raw JSON; `1.82×` gzip)<br>10-card signed `PorchWirePacket`: **67.8 B/card** (**12.64×**) | Exact cross-language byte parity verified against `shared-vectors/zero-radio-vectors.json`. |
| **Acoustic Modem Sweep** | `radio_safe` (`250 B` signed 3-card packet, `20` trials/SNR, `-12` to `+20 dB`) | **100.0%** verified PDR from **-7 dB to +20 dB** (`0.05` mean RS bytes fixed at `-3 dB`); **30.0%** PDR at **-8 dB**; **0.0%** at `≤ -9 dB` (`13.46 s` burst) | Simulated `300–2700 Hz` 4th-order Butterworth bandpass + 2-tap multipath + `±0.5%` clock drift + AWGN. |
| **LT-Fountain Optical QR** | Hybrid BP + `GF(2)` Gauss-Jordan (`K ∈ {5..150}`, `0%–50%` drop, `20` trials/cell) | **100.0%** lossless decode across all `K` up to **50% frame drop** (`1.053×–1.233×` mean Rx droplets / `K`) | Pure TypeScript & Swift codec parity. |
| **Disaster Physics & Orienteering** | [`benchmarks/disaster-physics`](benchmarks/disaster-physics/results/summary.md) (`30` Swannanoa OSM trials, `43` streets, `521` buildings) | vs. Naive Euclidean: **0 vs. 395** hazard collisions, critical windows saved **66.1% → 72.5%**, needs served **69.9% → 74.8%**, mean DTN delay **90.9 → 33.5 min** | Runtime **1.76 ms** mean / **2.93 ms** P95 across `3–8` dynamic hazards and `30-min` walking budgets. |

### Firebase AI Logic & Platform Services

- **Web ([`web/src/lib/firebase.ts`](web/src/lib/firebase.ts), [`web/src/lib/structurer.ts`](web/src/lib/structurer.ts)):** `getAI(app, { backend: new GoogleAIBackend() })` using `InferenceMode.PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, and `ONLY_IN_CLOUD` across note structuring, duplicate checks ([`web/src/lib/duplicates.ts`](web/src/lib/duplicates.ts)), multimodal photo transcription ([`web/src/lib/photo.ts`](web/src/lib/photo.ts)), blind second-opinion audits ([`web/src/lib/review.ts`](web/src/lib/review.ts)), and situation briefs ([`web/src/lib/brief.ts`](web/src/lib/brief.ts)).
- **iOS ([`ios/Porchlight/AI/NoteStructurer.swift`](ios/Porchlight/AI/NoteStructurer.swift), [`ios/Porchlight/AI/MergeAdvisor.swift`](ios/Porchlight/AI/MergeAdvisor.swift)):** `FirebaseAI.firebaseAI(backend: .googleAI())` with `HybridModel(primary: FirebaseAI.SystemLanguageModel.default, secondary: ai.geminiModel(...))`, `@Generable` schemas, and strictly local `structureNoteOnDeviceOnly(...)`.
- **Platform Services:** App Check (`ReCaptchaEnterpriseProvider` + App Attest), Cloud Firestore offline persistence (`persistentLocalCache` / `PersistentCacheSettings`), Anonymous Auth, Remote Config, and Firebase Hosting + offline Service Worker ([`web/vite.config.ts`](web/vite.config.ts)).

### Honesty, Safety & Cryptographic Limits

- Porchlight never gives medical or rescue advice. Every quote, road hazard, survival deadline, supply capacity, and match is deterministically gated by `verifyQuote` (verbatim substring of `rawText`, 3–120 chars) and explicit duration parsing (`EXPLICIT_DURATION_RE`).
- Provenance labels read the actual runtime `inferenceSource` / `modelVersion`.
- Raw notes, neighbor sort attestations, wire packets, and calibration profiles are signed with Ed25519 (CryptoKit + WebCrypto) and verified by receiving clients alongside hardened Firestore Security Rules ([`firebase/firestore.rules`](firebase/firestore.rules)).

### Build, Test & Seed

- **Web (`web/`):**
  ```bash
  cd web
  cp .env.example .env.local
  npm install && npm test && npm run lint && npm run build
  ```
- **iOS (`ios/`):** Requires Xcode 26+, iOS 26 SDK, XcodeGen, and `ios/GoogleService-Info.plist`.
  ```bash
  cd ios
  xcodegen generate
  xcodebuild test -project Porchlight.xcodeproj -scheme Porchlight -destination 'platform=iOS Simulator,name=iPhone 17 Pro' -only-testing:PorchlightTests
  ```
- **Rules & Benchmarks:**
  ```bash
  firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"
  node benchmarks/conformal-triage/run-benchmark.ts --mode=replay
  node benchmarks/zero-radio/run-benchmark.ts
  node benchmarks/disaster-physics/run-simulation.ts
  ```

## License

Apache License 2.0 — see [LICENSE](LICENSE).
