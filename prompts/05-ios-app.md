# Agent brief: the iPhone app (second platform)

Read this whole brief first, then `SPEC.md` and `HACKATHON.md`. Then run the web app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) and post one note, so you've seen the flow you are porting.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This app has **Nov 23–26**. Work in the order of section 8 and stop at a working app, not a perfect one.

**Do not commit or push.** Report back when done (section 10).

---

## Why this exists
- **Judging:** the brief says multi-platform apps get "strong consideration" for the Grand Prize. Today `ios/` holds only `GoogleService-Info.plist`.
- **The story:** in an outage like Helene, people carry phones, not desktops with Chrome and a big GPU. The iPhone is where "no signal, still works" is true.
- **The hybrid:** on the iPhone, Firebase AI Logic runs **Apple Foundation Models on-device** and falls back to the cloud Gemini model. A resident sorts a note in airplane mode, and the card syncs later to the same Firestore board that the web shows.
- **Cross-platform payoff, for free:** the web's second opinion (`web/src/lib/review.ts`) reviews every card with `aiSource: "on_device"`. Cards sorted on an iPhone get a cloud second opinion as soon as any web client is online. Say this in the report: it's a demo beat.

## 0. Hard rules (break none of these)
- **No icons or emoji** anywhere. That includes SF Symbols, tab bar icons, and SF Symbol-based buttons. Use text labels, typography, line and color. **No glow** (no blur halos or shadows used as light).
- **Amber means one thing:** "this ran on this device". Never use it for cloud work.
- **Never claim an engine ran that didn't.** Decide "On this phone" vs "In the cloud" from the response (the iOS SDK exposes which model ran; the hackathon notes say `modelVersion`, so confirm in the docs). Never decide it from a guess or a setting.
- **Never invent evidence.** Port `verifyQuote()` exactly. A quote that isn't in the note is dropped.
- **Same data, same rules.** iOS writes exactly the shapes the web writes (section 3). Don't change `firebase/firestore.rules`. If iOS truly needs a rules change, stop and say why in the report.
- **The AI only structures what people wrote.** No medical or safety advice, ever.
- **Don't touch `web/`** except to read it. Another agent is working there.
- **Out of scope:** the night map, duplicate check, running the second opinion on iOS, the coordinator dashboard, the photo feature, push notifications, and App Store distribution.

## 1. What exists (don't re-derive)
- Firebase project `porchlight-hybrid`, bundle ID `com.porchlight.app`. Config is in `ios/GoogleService-Info.plist`.
- Toolchain on this Mac: Xcode 26.6 and iPhone 17 / 17 Pro simulators (macOS 26).
- Web reference implementation, which is the source of truth for behavior:
  - `web/src/lib/structurer.ts`: the **system prompt**, the schema (`multiCardSchema`, 1–4 items), and the route/fallback logic. On-device output that fails validation is retried once in the cloud when online.
  - `web/src/lib/validator.ts`: `validateStructuredOutput`, `verifyQuote` (collapse whitespace, case-insensitive, 3–120 chars), `verifyStreet`, the clamps, and `MAX_CARDS = 4`.
  - `web/src/lib/router.ts`: `ON_DEVICE_MAX_CHARS = 1200`, the language check, and the on-device / cloud / queue decision.
  - `web/src/lib/pendingQueue.ts`: queued posts (`aiSource: "pending"`) get claimed and structured in the cloud by **any** online client. A post queued by iOS gets sorted by the web too, and vice versa.
  - `web/src/lib/boardRepo.ts` → `createPostWithCards` and `createPendingPost`: the exact Firestore fields.
  - `web/src/lib/types.ts`: enums and doc shapes.
  - `web/src/lib/display.ts` → `getCardProvenance`: the provenance wording. Match it.
- Design tokens: `web/src/styles/tokens.css` (paper and ink palette, `--lamp` amber, `--critical`, dark mode values). Fonts: Public Sans and JetBrains Mono, both under the OFL. Bundle them, and add their license files.

## 2. The app (what a resident can do)
1. **First run:** enter a display name (1–60 chars) and pick a board. Use a board ID field with `swannanoa-demo` prefilled. Also accept a `porchlight://board/<id>` link if that's cheap. Sign in anonymously.
2. **Board:** a list of open cards, newest first, with critical first. Each card shows:
   - kind and category as text, the summary, street or location hint, people count, author and time ago
   - one provenance line in mono, e.g. `sorted on this phone · 3.1 s` in amber, or `sorted in the cloud` in ink-3
   - `waiting to sync` when Firestore reports pending writes
   - filters as text tabs: All / Needs / Offers / Critical
   - tap opens the detail: raw note, all fields, and status buttons `Mark matched` / `Mark resolved` (anyone may change status)
3. **Post a note:** a large text field, then `Sort it`.
   - While sorting, show a calm "Sorting on this phone…" or "Sorting in the cloud…" line. No spinner glyphs; a thin progress rule is fine.
   - Then a review step showing the 1–4 drafted cards. The person can remove a draft before `Post`.
   - Then `Post` writes the post and its cards in one batch.
4. **Status line at the top**, in plain words, always true:
   - `On-device model ready` / `On-device model not available on this iPhone` / `Offline` / `Offline · notes will be sorted on this phone`
   - Read model availability from Foundation Models (`SystemLanguageModel.default.availability`) or whatever the Firebase SDK exposes. Say which you used.
5. **Demo toggle** (behind a small `Demo` text button, like the web's `demo=1`): a "Simulate offline" switch that disables the Firestore network **and** forces on-device-only inference, exactly like real airplane mode.

## 3. Firestore (identical to web)
- Paths: `boards/{boardId}`, `boards/{boardId}/posts/{postId}`, `boards/{boardId}/cards/{postId}_{index}`, `users/{uid}` (`displayName`).
- Post fields and card fields: copy `createPostWithCards` and `createPendingPost` field for field, including `clientCreatedAt`, `createdAt: serverTimestamp`, `routeCode`, `routeReason`, `fallbackReason`, `latencyMs`, `modelVersion`, `claimedBy: null`, `claimedAt: null`, and `cardCount`.
  - `routeCode` must be one of the web's `RouteCode` values, so the web renders iOS cards correctly.
  - `modelVersion`: use the real value from the response (≤ 80 chars per the rules).
- Offline persistence is on by default on iOS. Keep it on. Writes made offline must sync on reconnect with no extra code.
- **No model and no signal:** write a pending post (`aiSource: "pending"`, `cardCount: 0`). The board shows it as `waiting for a signal to sort`. The web's pending queue, or a future iOS one, sorts it later.

## 4. AI on iOS
- **Read the docs first; don't invent the Swift API:**
  - https://firebase.google.com/docs/ai-logic/hybrid/ios/get-started
  - https://firebase.google.com/docs/ai-logic/apple-foundation-models-framework/get-started?api=dev
- Known facts from `HACKATHON.md`: on-device is text only, foreground only, supports structured output, is labeled Experimental, and the response shows which model ran.
- Use the **same system prompt and schema** as `web/src/lib/structurer.ts`. Copy them verbatim into one Swift file with a comment naming the web source, so they stay in sync. Cloud model: `gemini-3.5-flash-lite`, the same as web.
- Modes, mirroring the web:
  - prefer on-device when online, so the SDK can fall back
  - **on-device only** when offline or simulated offline, so the cloud is never attempted
  - cloud only for notes over 1200 characters
- Port the validator to Swift with unit tests (section 7). Validate every response. On invalid on-device output: retry once in the cloud if online, else queue.
- Record real `latencyMs` around the call.

## 5. App Check and Auth
- App Check is **required** by the hackathon. Use the App Check **debug provider** on the simulator and in debug builds, and App Attest in release.
- Print the debug token on first launch. The user has to register it in the Firebase console, because you can't. Say so clearly in the report, with the exact console path.
- Anonymous Auth, then write `users/{uid}`.

## 6. Design
- It should feel like the same product as the web: warm paper background, near-black ink, hairline rules, Public Sans for text, JetBrains Mono for provenance and metadata. Support dark mode with the web's dark tokens.
- Critical cards use `--critical` with the word `Critical`, never color alone.
- Native where it helps (navigation stack, sheets, Dynamic Type), but no stock-looking lists with chevrons or SF Symbols.
- Tap targets are at least 44 pt.

## 7. Tests (minimum)
- `ValidatorTests`: quote verification (whitespace, case, length bounds), clamping summary (80) and location (120), people count bounds, street snapping, item cap of 4, and invalid JSON.
- `RouterTests`: long note → cloud, offline + model → on-device only, offline + no model → queue.
- Use the same test inputs as `web/src/lib/validator.test.ts` and `router.test.ts` where they apply, so both platforms agree.

## 8. Order of work (stop and check after each)
1. **Project setup:** SwiftUI app, iOS 26 target, bundle ID `com.porchlight.app`, Firebase via Swift Package Manager (use the minimum version the hybrid docs require).
   - Prefer a generated project you can diff (XcodeGen `project.yml`). Run `which xcodegen`. If it's missing, ask the user before installing anything.
   - Build it for the simulator from the command line.
2. Firebase init, App Check debug provider, anonymous Auth, and a read of `swannanoa-demo` cards into a plain list. **Seeing the web's seeded cards on iOS is the first milestone.**
3. Validator and router in Swift, with tests passing.
4. Structuring: cloud path first, then on-device. Show the result in the review step, then post. Confirm the card appears on the web board at :5173.
5. Offline: simulated offline toggle, on-device-only mode, pending posts, sync on reconnect. Run the full airplane-mode demo path.
6. Design pass: tokens, fonts, dark mode, empty states (`No notices yet on this board.`), and error states.
7. Screenshots at iPhone 17 size, light and dark.

## 9. Verify before reporting
- [ ] `xcodebuild test` passes on the iPhone 17 simulator. List the test count.
- [ ] A note posted on iOS appears on the web board with correct provenance, and the reverse works too.
- [ ] Simulated offline: the note is sorted on-device (if Apple Intelligence is available in the simulator), shows `waiting to sync`, and syncs on reconnect.
- [ ] Simulated offline with no model: a pending post is written, and the web sorts it once online.
- [ ] Provenance comes from the response, never from the chosen mode.
- [ ] No SF Symbols, icons, emoji or glow. Amber appears only for on-device work.
- [ ] `web/` and `firebase/firestore.rules` are unchanged (`git diff --stat`).

## 10. Report back (keep it short)
- What you built, file by file, one line each.
- Real numbers: on-device and cloud latency per note on the simulator.
- Whether Apple Foundation Models actually ran in the simulator on this Mac. If not, say so plainly, and say what a physical iPhone test needs.
- What the user must do by hand: register the App Check debug token, and anything in Xcode signing.
- The demo click path for the video: airplane mode → sort on phone → reconnect → card appears on web → web's second opinion appears on it.
- Screenshot file names. Don't commit.
