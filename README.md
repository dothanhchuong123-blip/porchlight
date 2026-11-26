# Porchlight

**Provably Risk-Bounded, Zero-Infrastructure Hybrid AI for Neighborhood Disaster Coordination**

Built for **#BuildHybridAI** across **Web (Chrome PWA)** and **iOS/iPadOS (SwiftUI)** using **Firebase AI Logic Hybrid Inference**, **Apple Foundation Models**, **Chrome Gemini Nano**, **Cloud Gemini**, **Firestore Offline Persistence**, **App Check**, **Remote Config**, **Anonymous Auth**, **MultipeerConnectivity**, and **Zero-Radio Acoustic / Optical LT-Fountain Sync**.

**Live Web App (Offline-Reloadable PWA):** https://porchlight-hybrid.web.app

---

## Why Porchlight

When hurricanes, earthquakes, or grid failures knock out cell towers (such as the ~2-week outages across western North Carolina after Hurricane Helene in September 2024), cloud-only spreadsheets and group chats go dark, while solo offline chatbots do not coordinate neighbors with one another.

Porchlight turns raw, stressed neighbor notes—or photos of handwritten bulletin boards—into **verified, structured cards**, coordinates walking volunteers around live road washouts and downed wires, and bridges isolated pockets even when **both internet and Bluetooth/Wi-Fi are unavailable**:

1. **Tier 1 — This Device (`PREFER_ON_DEVICE`):** Notes, duplicate checks, and photo transcripts run locally on Apple Foundation Models (iOS) or Gemini Nano (Chrome) with zero network required.
2. **Tier 2 — Neighbor's Device (Offline Compute Lending & Zero-Radio Sync):** An older phone without local AI signs its raw note with Ed25519 and borrows a nearby neighbor's strictly on-device model (`ONLY_ON_DEVICE`) over Apple **MultipeerConnectivity** (*Phones nearby*) or cross-platform **Zero-Radio Sync** (*By picture* LT-Fountain QR or *By sound* 16-FSK walkie-talkie audio), verifying dual Ed25519 signatures and verbatim quotes before accepting any card.
3. **Tier 3 — Cloud (`ONLY_IN_CLOUD`):** Whenever any device briefly reconnects, queued notes flush via Firestore offline persistence; cloud Gemini runs blind second-opinion audits (`reviews`), distills blind-spot prompt patches (`calibration`), and generates coordinator **Situation Briefs** with walking-distance match proposals.

---

## Try It (Judges, ~2 Minutes)

**Live URL:** https://porchlight-hybrid.web.app (pre-seeded **Swannanoa, NC** board with 21 reviewed calibration samples, live survival clocks, road hazards, a Tarjan cut-off island, and a dual-signed relayed card).

1. **Look — Living Disaster Map & Survival Clocks:**
   - Open https://porchlight-hybrid.web.app. Above the board sits the **56px Marey Clock Strip** (`past`, `~1.5h`, `~5h`, `>12h+` verbatim-quoted deadlines) and **Ordnance Survey road hazards** (bridge washout severing a real **Tarjan cut-off island** on Asheville Road, sparking live wire on Park Street, foot-only lane on Bee Tree Road).
   - Tap any card to inspect the **Ruled Field Form** (`Their words` with verbatim quote highlights, `Clock`, `Road`, and Ed25519-verified **Chain of hands**).
2. **Tell — Hybrid Sorting (`PREFER_ON_DEVICE`) + Verbatim Grounding:**
   - Open https://porchlight-hybrid.web.app/?board=judge-yourname&demo=1, tap **Post a note**, and either tap one of the built-in **Try a sample** chips (`Oxygen + chainsaw (split)`, `Bridge washout (hazard)`, or `Sample paper board (photo)`) or paste:
     `Need 2 cases of water at 22 Pine St, family of 4. My dad has 2 hours of oxygen battery left. I can lend a chainsaw too.`
   - Tap **Sort it**. The note splits into separate cards, each preserving verbatim quotes (`verifyQuote`). With Gemini Nano enabled in desktop Chrome, it sorts locally (amber accent); otherwise Firebase AI Logic seamlessly falls back to Cloud Gemini (slate accent).
3. **True Offline PWA Reload:**
   - Open **Swannanoa · Menu → Simulate no signal** (or Chrome DevTools → **Network → Offline** and **reload the page**). Porchlight boots offline from its precaching Service Worker (`sw.js`) + self-hosted `Atkinson Hyperlegible Next` fonts + Firestore IndexedDB cache, queues new notes locally (`Not sent yet`), and syncs on reconnect.
4. **Carry — Offline Walking Round & Zero-Radio Transfer:**
   - Tap **Carry** to compute an offline `< 3 ms` hazard-detour **Walking Round** (`15 / 20 / 30 / 45 min` budgets with numbered Vignelli stops that avoid downed wires and alert on cut-off islands), or open **Hand it over → By picture / By sound** to exchange signed compressed cards across Chrome, iOS, and Android via animated **LT-QR** or **16-FSK walkie-talkie audio**.
5. **Ledger — Cloud Coordinator Brief, Supply Chains & Conformal Second Look:**
   - Click **Ledger** (top right on desktop, or `{Board} · Menu → Ledger` on mobile) to generate the `ONLY_IN_CLOUD` **Situation Brief**, review keyword-grounded **Nearby supply pairings**, inspect the **Tufte risk–coverage sparkline** and distilled blind-spot rules across `21` reviewed samples, and expand **Show technical details** for `modelVersion`, conformal threshold $\hat{\lambda}_t$, $\alpha$, and Ed25519 key status.

| Web Desktop (`Porch & Round`) | Web Mobile (`Porch & Round`) | iOS Board (`NightMapView` + `ClockStripView`) |
|---|---|---|
| ![Web Desktop](design/porch/porch-round-web-desktop.png) | ![Web Mobile](design/porch/porch-round-web-mobile.png) | ![iOS Board](ios/screenshots/porch-round-ios-board-light.png) |

---

## 3-Tier Hybrid AI & Three Frontier Engines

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

1. **Zero-Logit Conformal Risk Control (CRC / ACI) + Cloud-to-Edge Blind-Spot Distillation**
   - *Files:* [`web/src/lib/conformal.ts`](web/src/lib/conformal.ts), [`web/src/lib/distiller.ts`](web/src/lib/distiller.ts), [`web/src/features/calibration/CalibrationPanel.tsx`](web/src/features/calibration/CalibrationPanel.tsx), [`ios/Porchlight/Domain/ConformalCalibrator.swift`](ios/Porchlight/Domain/ConformalCalibrator.swift), [`ios/Porchlight/Views/CalibrationSheet.swift`](ios/Porchlight/Views/CalibrationSheet.swift).
   - Computes distribution-free triage non-conformity scores $s(x, \hat{y})$ without token `logprobs` from quote grounding, life-safety cue deficits, multi-clause complexity, self-consistency probes, and offline peer quorum. Online notes exceeding $\hat{\lambda}_t$ trigger `conformal_deferral` to Cloud Gemini; offline notes land immediately with `needsSecondCheck` prioritized for review. Recurring misses distill into PII-scrubbed, Ed25519-signed `CalibrationProfileDoc` prompt patches (`"porchlight:cal:v1:"`).
2. **Zero-Radio Semantic Sync & Cross-Platform Compute Lending**
   - *Files:* [`web/src/lib/porchCodec.ts`](web/src/lib/porchCodec.ts), [`web/src/lib/reedSolomon.ts`](web/src/lib/reedSolomon.ts), [`web/src/lib/acousticModem.ts`](web/src/lib/acousticModem.ts), [`web/src/lib/fountain.ts`](web/src/lib/fountain.ts), [`web/src/lib/zeroRadioLending.ts`](web/src/lib/zeroRadioLending.ts), [`ios/Porchlight/Domain/PorchCodec.swift`](ios/Porchlight/Domain/PorchCodec.swift), [`ios/Porchlight/Domain/ReedSolomon.swift`](ios/Porchlight/Domain/ReedSolomon.swift), [`ios/Porchlight/Domain/FountainCodec.swift`](ios/Porchlight/Domain/FountainCodec.swift), [`ios/Porchlight/Services/AcousticModemService.swift`](ios/Porchlight/Services/AcousticModemService.swift), [`shared-vectors/zero-radio-vectors.json`](shared-vectors/zero-radio-vectors.json).
   - Combines structured extraction + OSM street dictionary + `PORCH_DICT_V1` into a `59.0 B/card` binary wire format (`PorchWirePacket`), protected by CRC-16, Ed25519 (`"porchlight:wire:v1:"`), Reed-Solomon `GF(2^8)` FEC, a pure-DSP voice-band `16-FSK` walkie-talkie modem (`300–2700 Hz`), and a rateless Luby Transform animated QR fountain (`BP peeling + GF(2) Gauss-Jordan`). Enables **iOS ↔ Chrome ↔ Android** offline board sync and cross-platform borrow-to-sort requests (`SORT_REQUEST` / `SORT_RESPONSE`).
3. **Living Disaster Physics & Joint Supply + DTN Orienteering**
   - *Files:* [`web/src/features/map/hazardGraph.ts`](web/src/features/map/hazardGraph.ts), [`web/src/lib/survivalClock.ts`](web/src/lib/survivalClock.ts), [`web/src/lib/supplyChain.ts`](web/src/lib/supplyChain.ts), [`web/src/lib/orienteering.ts`](web/src/lib/orienteering.ts), [`web/src/features/map/ClockStrip.tsx`](web/src/features/map/ClockStrip.tsx), [`ios/Porchlight/Domain/HazardGraph.swift`](ios/Porchlight/Domain/HazardGraph.swift), [`ios/Porchlight/Domain/SurvivalClock.swift`](ios/Porchlight/Domain/SurvivalClock.swift), [`ios/Porchlight/Domain/SupplyChainSolver.swift`](ios/Porchlight/Domain/SupplyChainSolver.swift), [`ios/Porchlight/Domain/VolunteerRoutePlanner.swift`](ios/Porchlight/Domain/VolunteerRoutePlanner.swift).
   - Extracts strictly verbatim-quoted hazards (`impassable_all`, `live_wire_avoid`, `vehicle_only`), explicit survival deadlines (`EXPLICIT_DURATION_RE`), and supply capacities; severs/heals OSM `StreetGraph` edges dynamically; runs Tarjan's $O(V+E)$ bridge & cut-island detection; synthesizes capacitated supply matches; and solves a hazard-free walking loop balancing urgency decay with DTN street-staleness sweep gain in `< 3 ms`.

---

## Reproducible Empirical Benchmarks

All benchmark suites live in [`benchmarks/`](benchmarks/) and run directly against the production TypeScript modules with zero external packages (`node >= 22.6`):

| Suite | Benchmark / Protocol | Key Measured Result | Notes / Methodology |
|---|---|---|---|
| **Conformal Triage** | [`benchmarks/conformal-triage`](benchmarks/conformal-triage/results/summary.md) (`100` crisis notes × `10` 50/50 splits, `--mode=replay`) | Static length heuristic: **43.79%** held-out risk (**0.0%** critical recall)<br>CRC Pre-Distill (`α=0.05`): **4.44%** risk, **41.6%** on-device coverage, **92.0%** critical recall<br>CRC Post-Distill (`α=0.05`): **4.60%** risk, **99.6%** on-device coverage, **86.9%** critical recall | Deterministic CI replay over pre-recorded outputs; `--mode=live --model=gemini-3.5-flash-lite` runs full 100-note pre/post-distillation Gemini evaluation with `GEMINI_API_KEY`. |
| **Zero-Radio Compression** | [`benchmarks/zero-radio`](benchmarks/zero-radio/results/summary.md) (`100` notes vs. Firestore JSON) | `PorchCompactCard`: **59.0 B** (**14.44×** vs. `852.1 B` raw JSON; `1.82×` gzip)<br>10-card signed `PorchWirePacket`: **67.8 B/card** (**12.64×**) | Exact cross-language byte parity verified against `shared-vectors/zero-radio-vectors.json`. |
| **Acoustic Modem Sweep** | `radio_safe` (`250 B` signed 3-card packet, `20` trials/SNR, `-12` to `+20 dB`) | **100.0%** verified PDR from **-7 dB to +20 dB** (`0.05` mean RS bytes fixed at `-3 dB`); **30.0%** PDR at **-8 dB** (`0.33` RS bytes fixed); **0.0%** at `≤ -9 dB` (`13.46 s` burst) | Simulated `300–2700 Hz` 4th-order Butterworth bandpass + 2-tap multipath + `±0.5%` clock drift + AWGN. |
| **LT-Fountain Optical QR** | Hybrid BP + `GF(2)` Gauss-Jordan (`K ∈ {5..150}`, `0%–50%` drop, `20` trials/cell) | **100.0%** lossless decode across all `K` up to **50% frame drop** (`1.053×–1.233×` mean Rx droplets / `K`) | Pure TypeScript & Swift codec parity. |
| **Disaster Physics & Orienteering** | [`benchmarks/disaster-physics`](benchmarks/disaster-physics/results/summary.md) (`30` Swannanoa OSM trials, `43` streets, `521` buildings) | vs. Naive Euclidean: **0 vs. 395** hazard collisions, critical windows saved **66.1% → 72.5%**, needs served **69.9% → 74.8%**, mean DTN delay **90.9 → 33.5 min** | Runtime **1.76 ms** mean / **2.93 ms** P95 across `3–8` dynamic hazards and `30-min` walking budgets. |

---

## Where Firebase AI Logic & Firebase Products Are Called

### Firebase AI Logic Hybrid SDK
- **Web ([`web/src/lib/firebase.ts`](web/src/lib/firebase.ts), [`web/src/lib/structurer.ts`](web/src/lib/structurer.ts)):**
  - `getAI(app, { backend: new GoogleAIBackend() })`
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD` for note structuring (`structureNote`, `structureNoteOnDeviceOnly`, `structureNoteInCloud`)
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` for pre-post duplicate checks ([`web/src/lib/duplicates.ts`](web/src/lib/duplicates.ts))
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD` streaming multimodal photo reading (`readPhotoNotes` via [`web/src/lib/photo.ts`](web/src/lib/photo.ts) and [`web/src/lib/structurer.ts`](web/src/lib/structurer.ts))
  - `InferenceMode.ONLY_IN_CLOUD` blind second-opinion audits (`processSecondOpinions` in [`web/src/lib/review.ts`](web/src/lib/review.ts)) and blind-spot distillation (`runCloudDistillation` / `runCloudDistillationBatch`)
  - `InferenceMode.ONLY_IN_CLOUD` coordinator situation brief & verified matching (`runCloudSituationBrief` in [`web/src/lib/brief.ts`](web/src/lib/brief.ts))
- **iOS ([`ios/Porchlight/AI/NoteStructurer.swift`](ios/Porchlight/AI/NoteStructurer.swift), [`ios/Porchlight/AI/MergeAdvisor.swift`](ios/Porchlight/AI/MergeAdvisor.swift)):**
  - `FirebaseAI.firebaseAI(backend: .googleAI())` with `HybridModel(primary: FirebaseAI.SystemLanguageModel.default, secondary: ai.geminiModel(...))` and `@Generable` schemas (`StructurerPromptAndSchema.swift`)
  - Strictly on-device compute lending via `NoteStructurer.structureNoteOnDeviceOnly(...)` (`FirebaseAI.SystemLanguageModel.default`, zero cloud fallback)
  - Offline duplicate & match verification (`MergeAdvisor.swift`, `MergePromptAndSchema.swift`)

### Firebase Platform Services
- **App Check:** `initializeAppCheck` with `ReCaptchaEnterpriseProvider` + debug token support ([`web/src/lib/firebase.ts`](web/src/lib/firebase.ts)); `PorchlightAppAttestProviderFactory` / `AppCheckDebugProviderFactory` ([`ios/Porchlight/App/PorchlightApp.swift`](ios/Porchlight/App/PorchlightApp.swift)).
- **Cloud Firestore:** Offline-first persistence (`persistentLocalCache` + `persistentMultipleTabManager` on Web, `PersistentCacheSettings` on iOS), transactional pending-queue & review/distillation leases, and hardened rules ([`firebase/firestore.rules`](firebase/firestore.rules)).
- **Anonymous Authentication:** Automatic per-device identity ([`web/src/lib/identity.ts`](web/src/lib/identity.ts), [`ios/Porchlight/Services/AuthService.swift`](ios/Porchlight/Services/AuthService.swift)).
- **Remote Config:** [`firebase/remoteconfig.template.json`](firebase/remoteconfig.template.json), [`web/src/lib/remoteConfig.ts`](web/src/lib/remoteConfig.ts), and [`ios/Porchlight/Services/RemoteConfigService.swift`](ios/Porchlight/Services/RemoteConfigService.swift) controlling `cloud_model_name`, `force_cloud`, `relay_enabled`, `relay_compute_lending_enabled`, `conformal_enabled`, `conformal_target_alpha`, `conformal_distillation_enabled`, `zero_radio_sync_enabled`, `hazard_routing_enabled`, and `brief_prompt_override`.
- **Firebase Hosting + Precaching PWA:** [`firebase.json`](firebase.json) serving `web/dist` with immutable font/asset caching and an offline-reloadable Service Worker ([`web/src/lib/pwaSw.ts`](web/src/lib/pwaSw.ts), [`web/vite.config.ts`](web/vite.config.ts)).

---

## Honesty, Safety & Cryptographic Limits

- **No invented facts or advice:** Porchlight never gives medical or rescue advice. Every quote, road hazard, survival deadline, supply capacity, and coordinator match is deterministically gated by `verifyQuote` (verbatim substring of `rawText`, 3–120 chars) and explicit duration parsing (`EXPLICIT_DURATION_RE`).
- **True model provenance:** Badges always read `response.inferenceSource` (Web) or `rawResponse.modelVersion` (iOS). Amber strictly denotes *"ran on this device"*.
- **Dual-Signature Verification & Honest Limit:** Author raw notes, neighbor per-card sort attestations, wire packets, and calibration profiles are Ed25519-signed (iOS CryptoKit + WebCrypto `cardCrypto.ts`). Firestore Security Rules enforce schema bounds, relay hop caps (`relayHops <= 8`), and monotonic calibration versions; Ed25519 signature verification runs on receiving iOS devices and in the Web browser (`verifyCardSignatures`).

---

## Setup, Build, Test & Seed

### 1. Web App (`web/`)

```bash
cd web
cp .env.example .env.local
# Fill in your Firebase project config + ReCaptcha Enterprise key
npm install
npx tsc -b
npx vitest run
npx oxlint
npx vite build
```

- **App Check in local dev:** On first load of `http://localhost:5173`, if `VITE_APPCHECK_DEBUG_TOKEN` isn't set yet, Porchlight generates a stable browser debug token, stores it in `localStorage`, and logs a single `firebase appcheck:debugtokens:create <token> --project <project> --app <app>` command to the console (backing off on any 429/403 so there is no retry storm). Register that token once and optionally save it as `VITE_APPCHECK_DEBUG_TOKEN=<token>` in `web/.env.local`. Never commit any token to the repo.
- **Seed demo board (`swannanoa-demo`):** `npm run seed:demo` (requires `VITE_APPCHECK_DEBUG_TOKEN` in `web/.env` when App Check is enforced on Firestore).
- **On-device Chrome Prompt API:** Enable `chrome://flags/#prompt-api-for-gemini-nano` on desktop Chrome; otherwise Hybrid Inference falls back to Cloud Gemini online or queues offline.

### 2. iOS / iPadOS App (`ios/`)

Requires Xcode 26+, iOS 26 SDK, and [XcodeGen](https://github.com/yonaskolb/XcodeGen). Place `GoogleService-Info.plist` at `ios/GoogleService-Info.plist` (and register Debug/Simulator App Check tokens in Firebase Console):

- **Stable simulator App Check token:** To avoid registering a new debug token for every simulator or after erasing a simulator, generate a UUID once, set `FIRAAppCheckDebugToken` to that UUID in Xcode (`Edit Scheme → Porchlight → Run / Test → Arguments → Environment Variables`), and register it once with:
  ```bash
  firebase appcheck:debugtokens:create <your-uuid> --project porchlight-hybrid --app 1:143517054469:ios:6b9b19de162c04ad110e6c
  ```

```bash
cd ios
xcodegen generate
xcodebuild test \
  -project Porchlight.xcodeproj \
  -scheme Porchlight \
  -destination 'platform=iOS Simulator,name=iPhone 17' \
  -only-testing:PorchlightTests
```

### 3. Firebase Rules & Reproducible Benchmarks

```bash
# Firestore rules emulator suite (requires JDK 21+ & Firebase CLI)
firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"

# Run benchmark suites (Node 22.6+)
node benchmarks/conformal-triage/run-benchmark.ts --mode=replay
node benchmarks/zero-radio/run-benchmark.ts
node benchmarks/disaster-physics/run-simulation.ts
```

---

## License

Apache License 2.0 — see [LICENSE](LICENSE).
