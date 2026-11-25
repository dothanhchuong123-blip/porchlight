# Porchlight

Offline-first neighborhood disaster needs board built for the **#BuildHybridAI** hackathon using **Firebase AI Logic Hybrid Inference**, **Apple Foundation Models** (iOS/iPadOS), **Gemini Nano / Prompt API** (Chrome), **Cloud Gemini**, **Firestore offline persistence**, **MultipeerConnectivity peer relay & compute lending**, **App Check**, and **Remote Config**.

## Try it (judges, about 2 minutes)

**Live web app:** https://porchlight-hybrid.web.app

1. **See a lived-in board:** open https://porchlight-hybrid.web.app. It is a demo neighborhood (Swannanoa, NC) with a night map and posted needs and offers. Each card says how it was sorted (on a phone without signal, or in the cloud).
2. **Post on your own fresh board:** open https://porchlight-hybrid.web.app/?board=judge-yourname&demo=1, type a messy note such as `Need 2 cases of water at 22 Pine St, family of 4. I can lend a chainsaw too`, and press **Sort it**. The note comes back as separate need and offer cards, each keeping the exact words it came from, plus a label naming the model that ran it.
   - With Gemini Nano enabled in desktop Chrome, it sorts on the device (`PREFER_ON_DEVICE`).
   - On most laptops, Firebase AI Logic falls back to cloud Gemini and says "Sorted in the cloud".
3. **Go offline:** with `demo=1`, press **Demo: simulate no signal** at the bottom of the page (or turn on airplane mode / DevTools → Network → Offline). Post another note. It is saved on this device and marked as waiting for a signal.
4. **Come back online:** turn the simulation off. Queued notes sync through Firestore and get sorted, and the cloud blind second opinion runs on cards that were sorted on a phone.
5. **Coordinator view:** on the demo board, open **Ledger** (top right) and press **Summarize board**. It produces the `ONLY_IN_CLOUD` coordinator brief with walking-distance need/offer matches, each backed by a verified quote.

The iOS app (Apple Foundation Models + Porch Relay compute lending between nearby phones) is built from source; see [Setup](#setup-build--test) below.

## Why Porchlight

When disasters take out cell towers (such as the roughly two-week outages in parts of western North Carolina after Hurricane Helene in September 2024), neighborhoods cannot rely on cloud-only spreadsheets or chat apps, while solo offline chatbots do not coordinate neighbors with one another.

Porchlight lets residents post needs, offers, and updates in plain language—or snap a photo of a handwritten paper bulletin board—and turns each note into verified, structured cards:

1. **This Device (Tier 1 — On-Device First):** Notes are structured and checked for duplicates locally using Apple Foundation Models (iOS) or Gemini Nano (Chrome), with zero network signal required.
2. **Neighbor's Device (Tier 2 — 3-Tier Neighbor Compute Lending):** An older offline phone without on-device AI queues its raw note and, when brought near a capable device (such as a neighbor's iPad or newer iPhone) over **Porch Relay** (`MultipeerConnectivity` over Wi-Fi Direct / Bluetooth), borrows the neighbor's strictly on-device model. The borrower deterministically verifies **dual Ed25519 signatures** (author raw note + neighbor per-card attestation & receipt) and verbatim source quotes (`Validator.verifyQuote`) before accepting the cards.
3. **Cloud (Tier 3 — Coordinator Intelligence & Blind Second Opinion):** Whenever any phone briefly reconnects, queued notes flush through Firestore offline persistence, the cloud runs blind second-opinion checks on phone-sorted cards, and volunteer coordinators can generate an `ONLY_IN_CLOUD` situation brief with walking-distance need/offer match suggestions backed by verbatim quotes.

> **Honesty & Safety Principle:** Porchlight never invents facts, never gives medical or safety advice, never fakes provenance (always reads `inferenceSource` on Web or `rawResponse.modelVersion` on iOS), and drops any AI-suggested quote or match that fails deterministic substring verification (`verifyQuote`).

---

## 3-Tier Hybrid AI Architecture

```
                         ┌─────────────────────────────────────────┐
                         │           Neighbor Note / Photo         │
                         └────────────────────┬────────────────────┘
                                              │
                         Router (web/src/lib/router.ts, ios/Domain/Router.swift)
                                              │
           ┌──────────────────────────────────┼──────────────────────────────────┐
           ▼                                  ▼                                  ▼
 [Tier 1: This Device]             [Tier 2: Neighbor's Device]         [Tier 3: Cloud]
 Apple Foundation Models /         Porch Relay (MultipeerConnectivity)  Firebase AI Logic
 Gemini Nano (PREFER_ON_DEVICE)    Offline borrow from capable peer     ONLY_IN_CLOUD
           │                                  │                                  │
           │                        Dual Ed25519 (CryptoKit)                     │
           │                        + verifyQuote() gate                         │
           └──────────────────┬───────────────┴──────────────────────────────────┘
                              ▼
             Firestore Offline Cache (IndexedDB / PersistentCacheSettings)
                              │
                ┌─────────────┴─────────────┐
                ▼                           ▼
   iOS SwiftUI Board & Relay     Web Night Map, Cross-Platform WebCrypto Ed25519
   + MergeAdvisor (on-device)    Verifier, Blind Second Opinion & Coordinator Brief
```

---

## Where Firebase AI Logic & Firebase Products Are Called

### Firebase AI Logic Hybrid SDK
- **Web (`web/src/lib/structurer.ts`):**
  - `getAI(app, { backend: new GoogleAIBackend() })` in `web/src/lib/firebase.ts`
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD` for note structuring (`structureNote`, `structureNoteInCloud`)
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` for pre-post duplicate checks (`runDuplicateInference`, `web/src/lib/duplicates.ts`)
  - `InferenceMode.PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` / `ONLY_IN_CLOUD` streaming multimodal photo reading (`readPhotoNotes`)
  - `InferenceMode.ONLY_IN_CLOUD` blind second-opinion batch reviews (`runCloudReviewBatch`, `web/src/lib/review.ts`)
  - `InferenceMode.ONLY_IN_CLOUD` coordinator situation brief & verified matching (`runCloudSituationBrief`, `web/src/lib/brief.ts`)
- **iOS (`ios/Porchlight/AI/`):**
  - `FirebaseAI.firebaseAI(backend: .googleAI())` with `HybridModel(primary: FirebaseAI.SystemLanguageModel.default, secondary: ai.geminiModel(...))` and `@Generable` schemas in `NoteStructurer.swift` and `StructurerPromptAndSchema.swift`
  - Strictly on-device compute lending via `NoteStructurer.structureNoteOnDeviceOnly(...)` (`FirebaseAI.SystemLanguageModel.default`, zero cloud fallback)
  - Offline duplicate & need/offer candidate verification in `MergeAdvisor.swift` and `MergePromptAndSchema.swift`

### Firebase Platform Services
- **App Check:** `initializeAppCheck` with `ReCaptchaEnterpriseProvider` + debug token support in `web/src/lib/firebase.ts`; `PorchlightAppAttestProviderFactory` / `AppCheckDebugProviderFactory` in `ios/Porchlight/App/PorchlightApp.swift`.
- **Cloud Firestore:** Offline-first persistence (`persistentLocalCache` on Web, `PersistentCacheSettings` on iOS), transactional pending-queue & review claims (`boards/{boardId}/posts`, `cards`, `reviews`, `briefs`, `matches`, `map/v1`), and hardened security rules in `firebase/firestore.rules`.
- **Anonymous Authentication:** Automatic per-device identity (`web/src/lib/identity.ts`, `ios/Porchlight/Services/AuthService.swift`).
- **Remote Config:** `firebase/remoteconfig.template.json`, `web/src/lib/remoteConfig.ts`, and `ios/Porchlight/Services/RemoteConfigService.swift` controlling `cloud_model_name`, `force_cloud`, `relay_enabled`, `relay_compute_lending_enabled`, and `brief_prompt_override`.
- **Firebase Hosting:** Configured in `firebase.json` serving `web/dist`.

---

## Dual-Signature Cryptography & Honest Verification Limits

When Device A (no local model) borrows Device B's on-device model offline (`ios/Porchlight/Domain/ComputeLending.swift`):
1. Device A signs a canonical `SignedRawNotePayload` with its Keychain-stored Ed25519 key (`CardSigner.swift`).
2. Device B validates Device A's signature, runs strictly on-device (`modelVersion` verified to start with `apple-foundation-models`), verifies every draft's verbatim `quote` via `Validator.verifyQuote`, signs per-card `SignedCardSortAttestation` payloads (`sortedBySig`), and signs a `SignedSortReceiptPayload` (`receiptSig`).
3. Device A deterministically checks `rawTextHash`, `modelVersion`, `receiptSig`, `cardSortSig`, `knownStreets`, and `Validator.verifyQuote` before writing cards to Firestore offline cache via `commitOfflineSafe`.
4. The Web client (`web/src/lib/cardCrypto.ts`) uses browser **WebCrypto Ed25519** (`crypto.subtle.verify`) with byte-identical canonical JSON to independently verify both author (`sig`) and neighbor-sorter (`sortedBySig`) signatures.

**Honest limit:** Firestore Security Rules validate structural bounds, ownership, and relay hop counts (`relayHops <= 8`), but Firestore rules do not natively verify Ed25519 signatures; signature verification happens on receiving iOS devices and in the Web browser (`verifyCardSignatures`). Adding a Cloud Function to verify Ed25519 signatures server-side is a straightforward production hardening step.

---

## Setup, Build & Test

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

For local dev with **App Check debug tokens**:
- Run `npm run dev` and open the browser console; copy the printed App Check debug token (or set `VITE_APPCHECK_DEBUG_TOKEN` in `web/.env.local`) and register it in **Firebase Console -> App Check -> Apps -> Manage debug tokens**.
- For on-device Chrome Prompt API testing, use desktop Chrome with Gemini Nano enabled (`chrome://flags/#prompt-api-for-gemini-nano`). Otherwise, Hybrid Inference seamlessly falls back to the cloud when online, or queues offline.

### 2. iOS / iPadOS App (`ios/`)

Requires Xcode 26+, iOS 26 SDK, and [XcodeGen](https://github.com/yonaskolb/XcodeGen).
- Place your `GoogleService-Info.plist` at `ios/GoogleService-Info.plist`.
- In Debug/Simulator builds, `PorchlightApp.swift` configures `AppCheckDebugProviderFactory`; register the printed Xcode console debug token in Firebase Console -> App Check.

```bash
cd ios
xcodegen generate
xcodebuild test \
  -project Porchlight.xcodeproj \
  -scheme Porchlight \
  -destination 'platform=iOS Simulator,name=iPhone 17' \
  -only-testing:PorchlightTests
```

### 3. Firebase Rules & Remote Config (`firebase/`)

```bash
# Requires JDK 21+ for Firebase Local Emulator Suite
firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"
```

---

## License

Apache License 2.0 — see [LICENSE](LICENSE).
