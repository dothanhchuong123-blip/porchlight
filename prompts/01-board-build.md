# Agent brief: build the Porchlight resident board (web)

You're joining a hackathon project in progress. Read this whole brief, then `SPEC.md` and `HACKATHON.md` at the repo root, before writing code.
The deadline is **Nov 30, 2026, 2:00 PM PT**, and this is the most important screen in the demo video. Aim for something that looks and feels like a shipped product, not a hackathon prototype.

---

## 1. Context in 60 seconds
- **Hackathon:** Firebase #BuildHybridAI.
  - Apps must use the **Firebase AI Logic hybrid SDK**: an on-device model when available, a cloud fallback otherwise.
  - Judges score four things equally: **technical implementation** (how well it uses hybrid inference), **design** (a complete, coherent product), **impact**, and **idea quality**.
- **Product: Porchlight**, an offline-first neighborhood disaster needs board.
  - After a disaster knocks out cell service (e.g. Hurricane Helene in 2024, about 2 weeks of outages in western NC), residents post messy notes like *"Mrs. Lopez on Elm Rd needs insulin kept cold, I have a generator at 14 Oak St"*.
  - The **on-device model** turns each note into structured cards with no signal.
  - **Firestore offline persistence** queues the cards and syncs them whenever a phone reconnects.
  - Later, a coordinator dashboard (not your task) uses the **cloud model** for a situation brief and need↔offer matching.
- **Platforms:** Web (this task) and iOS (a separate task, don't touch `ios/`).

## 2. What already exists (verified working Nov 22)
- `web/`: Vite 8 + React 19 + TypeScript 7, `firebase@13.4.0`. Run it with the `web` config in `.claude/launch.json` (port 5173).
- `web/src/lib/firebase.ts` initializes the app, **App Check** (reCAPTCHA Enterprise, plus a dev debug token from `web/.env`), `getAI` (GoogleAIBackend), Firestore with `persistentLocalCache` + `persistentMultipleTabManager`, and Auth.
- `web/src/lib/structurer.ts` has the hybrid model (`InferenceMode.PREFER_ON_DEVICE`) and `structureNote()`, which returns one card plus `aiSource`. It also has `getOnDeviceStatus()` and `prepareOnDeviceModel()`.
- `web/src/components/OfflineAiStatus.tsx` is a status panel with a download progress bar for Gemini Nano. Restyle it, but keep its behavior.
- `web/src/App.tsx` is a throwaway test page. **Replace it.**
- `firebase/firestore.rules` is deployed. Update it if your data model changes, and deploy with `firebase deploy --only firestore --project porchlight-hybrid`.
- The Firebase project `porchlight-hybrid` has AI Logic (Gemini Developer API), App Check, anonymous sign-in and Firestore (nam5) enabled.

**Measured:** on-device structuring takes about 4.3 s on an M1 Pro in Chrome. The cloud (`gemini-3.5-flash-lite`) takes about 1.9 s. Both return valid JSON matching the schema.

## 3. Verified SDK facts and gotchas (don't re-derive these)
- Web hybrid: `getGenerativeModel(ai, { mode, inCloudParams, onDeviceParams })`. The modes are `PREFER_ON_DEVICE | ONLY_ON_DEVICE | PREFER_IN_CLOUD | ONLY_IN_CLOUD`.
- Structured output:
  - On-device: `onDeviceParams.promptOptions.responseConstraint = schema`.
  - Cloud: `inCloudParams.generationConfig = { responseMimeType: "application/json", responseSchema: schema }`.
- `onDeviceParams.createOptions.initialPrompts` content must be an **array**: `[{ type: "text", value: "..." }]`. A plain string fails the typecheck.
- `result.response.inferenceSource` is `"on_device"` or `"in_cloud"` (lowercase, from `InferenceSource`).
- On-device is **single-turn only**, has **no function calling**, supports English plus `ja, es, de, fr`, and needs desktop Chrome with a strong GPU or 16 GB RAM. Most judges' laptops will use the cloud path, so the cloud path must look just as good.
- `PREFER_ON_DEVICE` does **not** wait for the model download. It uses the cloud until Nano is ready.
- **The Claude browser pane has no Gemini Nano.** `LanguageModel.availability()` returns "unavailable" there, so you can only verify the cloud and offline paths in the pane. Ask the user to check the on-device path in their real Chrome at http://localhost:5173, the same way the first test was checked.

## 4. Your task: the resident experience (mobile-first web)

### 4.1 Multi-card structuring (fixes a real bug we observed)
One note often mixes a need and an offer. Today both get merged into a single card and the two locations get blended ("Elm Rd, 14 Oak St"). Change the schema to `{ items: Card[] }` (at most 4 items), so each card has its own `kind`, `category`, `urgency`, `summary` (≤ 80 chars), `peopleCount` and `locationHint`. Update the system prompt with a couple of short examples, including the Lopez/generator note.

Make it robust:
- Validate the model output in code (hand-written type guards or a tiny validator; no heavy deps). Clamp lengths and drop unknown enum values.
- If on-device output fails validation, retry once **in the cloud** when online.
- Record why the fallback happened.

### 4.2 Hybrid routing with visible reasoning (this is the core technical showcase)
Build a small `router.ts` that decides per note and returns `{ route, reason }`. The reason is shown in the UI.
- On-device model available and note ≤ ~1200 chars: **on-device**.
- Note long, or likely not in a supported language (a cheap heuristic: a share of non-Latin characters, or `Intl` hints), and online: **cloud**, with the reason "long note" or "language".
- On-device unavailable and online: **cloud**.
- On-device unavailable and offline: **queue**. Save the raw note now with `aiSource: "pending"` and structure it later.
- Record `aiSource`, `latencyMs`, `routeReason` and `modelVersion` (where available) on every post. This is our telemetry, and later the dashboard will show "X% of notes structured on-device".

**Pending queue:** when the app comes back online, it structures its own pending posts with the cloud. Use a Firestore transaction that sets a `claimedBy` / `claimedAt` field so two clients never process the same post. Write the cards back and set the real `aiSource`.

### 4.3 Data and sync
Keep or extend the model from `SPEC.md`.

**Recommended structure:** `boards/{boardId}/posts/{postId}` is the raw note plus metadata, and each structured card is a document in `boards/{boardId}/cards/{cardId}` with `postId`. The coordinator dashboard and matching then work per card.

- **Anonymous auth** on first load, plus a one-time "What should neighbors call you?" step (display name stored on the user doc or in localStorage).
- **Board selection:** use `?board=<id>`. Default to a demo board such as `elm-valley`. Show the board name in the header.
- **Live board:** `onSnapshot` with `includeMetadataChanges: true`.
  - Show **"Not synced yet"** on cards whose `metadata.hasPendingWrites` is true.
  - Show a global banner from `snapshot.metadata.fromCache` combined with `navigator.onLine`, e.g. "You're offline. Posts are saved on this device and will sync automatically."
- **Optimistic UI:** the post appears instantly as a "Structuring…" placeholder card that resolves in place when the cards arrive.
- **Demo/debug control** (crucial for the video): a small "Simulate no signal" toggle, shown only with `?demo=1`.
  - It calls Firestore `disableNetwork` / `enableNetwork`.
  - It makes the router treat the cloud as unreachable, so it uses `ONLY_ON_DEVICE` or the queue.
  - This lets us film the offline flow without fighting real airplane mode.
- Update `firestore.rules` for the new structure. Validate field types and enums, enforce author ownership, and allow status updates (open → matched → resolved). Deploy the rules.

### 4.4 Screens
1. **Board (home):**
   - Header: board name, live connection state, and the offline-AI status (compact).
   - Filter chips: All, Needs, Offers, Info, Critical only.
   - Card list sorted urgency-first, then newest.
2. **Compose:**
   - A large, inviting text area with a plain-language prompt ("What do you need, or what can you offer? Write it however you like.").
   - A post button, then a live **"Structuring on your device…"** or **"Structuring in the cloud…"** state.
   - A short **review step**: show the extracted cards, let the user edit or remove any card before confirming. This builds trust and helps the impact story. Keep it fast: one tap to confirm.
3. **Card detail** (sheet or panel): the full original note, the structured fields, which engine processed it and why, sync state, and a status control for the author.
4. **First-run:** name prompt plus the offline-AI panel ("Download offline AI so Porchlight works with no signal").

### 4.5 Out of scope (other tasks)
Coordinator dashboard, cloud situation brief, matching, map, Remote Config, iOS, hosting deploy, README. Keep the code structured so these slot in easily, e.g. separate `features/board`, `features/compose` and `lib/` folders.

## 5. Design direction (this is half the score)
**Hard rule: no icons and no emoji anywhere.** No icon fonts, no SVG icon sets, no emoji badges. Use typography, color, spacing and plain text labels. Replace every 📱/☁️/⏳ in the existing code with text tags like **"On device"**, **"Cloud"**, **"Waiting for AI"** and **"Not synced yet"**.

- **Tone:** calm, trustworthy, civic. Think of a well-made public-service tool, not a startup landing page. People using it may be stressed, in sunlight, on low battery.
- **Typography-led:** a characterful but highly legible font pair from Google Fonts (e.g. a grotesk for UI plus a slightly warmer face for headings), and a clear type scale. Summaries are the hero text on each card.
- **Color:**
  - Define tokens on `:root` with a deliberate palette (warm off-white surface, deep ink text, one accent).
  - Urgency colors (critical / high / normal) must **always** come with a text label, so meaning never relies on color alone.
  - Kind (need / offer / info) is shown with a typographic tag, and optionally a left border tint.
  - Full **dark mode** via `prefers-color-scheme` (low battery at night is a real scenario).
- **Layout:** mobile-first.
  - 16px gutters, tap targets ≥ 44px, a sticky compose action on mobile.
  - At ≥ 900px, a two-column layout (board plus a persistent compose or detail panel).
  - No horizontal scroll at 360px.
- **Motion:** subtle and purposeful.
  - Cards enter with a short fade/slide.
  - The placeholder card morphs into the final cards.
  - The sync label fades out when synced.
  - Respect `prefers-reduced-motion`.
- **States are part of the design:** loading skeletons, an empty board ("No posts yet. Be the first to check in."), offline, AI downloading, AI failed and queued, and errors with a plain-English next step. Never a blank screen or a raw error string.
- **Accessibility:** semantic HTML, visible focus rings, labels on inputs, `aria-live` for "Structuring…" and sync changes, WCAG AA contrast in both themes.
- **No UI framework** (no MUI/Chakra/Tailwind component kits). Plain CSS (CSS modules or one well-organized stylesheet with tokens) keeps it light and distinctive. A small animation helper is fine if it really earns its place.
- Before finishing, take screenshots at 375px and 1280px, in light and dark, and fix anything that looks unbalanced, cramped or generic.

## 6. Technical quality bar
- TypeScript strict, no `any`. `npx tsc -b` and `npx vite build` must pass.
- Add **Vitest** unit tests for the router decisions, the output validator/clamper and the pending-queue claim logic (with Firestore calls mocked or abstracted).
- No secrets in code. Config stays in `web/.env` (git-ignored) and `web/.env.example` documents it.
- Keep `OfflineAiStatus` behavior (progress bar, polling while downloading, "Show progress" re-attach).
- Short comments only where the *why* isn't obvious (especially the hybrid and offline decisions). Judges will read this code.

## 7. Done means
- [ ] On the cloud path (verifiable in the browser pane), the Lopez/generator note produces **two cards** (a need on Elm Rd, an offer at 14 Oak St), each tagged "Cloud" with a reason.
- [ ] With "Simulate no signal" on and on-device unavailable, a new note shows "Waiting for AI" and "Not synced yet". After turning it off, it syncs and gets structured by the cloud automatically, and the labels update live.
- [ ] Two browser tabs on the same board see each other's posts in real time.
- [ ] Rules are deployed and posting still works under App Check and anonymous auth.
- [ ] Typecheck, build and tests pass. Screenshots at 375 and 1280 px, light and dark, look polished. No icons or emoji anywhere.
- [ ] You've asked the user to confirm the **on-device path in their real Chrome** (the "On device" tag with "Structuring on your device…").
- [ ] A short summary for the user: what you built, what you verified and how, what you couldn't verify, and any follow-ups. **Do not commit or push** unless the user asks.
