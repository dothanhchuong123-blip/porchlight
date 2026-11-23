# Agent brief: photo of the paper board → cards (on-device multimodal)

Read this whole brief first, then `SPEC.md`. Then run the app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) and post one note, so you've seen the compose flow, the "watch it sort" markup and the night map.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This feature has **about 1.5 days**. Work in the order of section 6.

**Do not commit or push.** Report back when done (section 8).

---

## Why this exists
- **The gap:** every Gemini Nano call in the app today is text in, JSON out. Firebase AI Logic 13.4 (installed) also runs **image input on-device** (JPEG and PNG; see `ChromeAdapterImpl.SUPPORTED_MIME_TYPES` in `node_modules/@firebase/ai`) and **streaming** (`generateContentStream`). The app uses neither.
- **Why it's real:** after Helene, a lot of coordination happened on paper: sign-up sheets and corkboards at churches, fire stations and stores, and notes taped to doors. A volunteer with no signal photographs the board, the device reads each handwritten note, and they become cards that sync later.
- **The demo moment:** a photo of a messy corkboard turns into a stack of sorted notices, with the words streaming in as the device reads them, and the label "Read on this device".

## 0. Hard rules (break none of these)
- **No icons or emoji** anywhere. Text, shape, line and color only. **No glow** (no blur, radial blobs or box-shadow halos). A camera button is a text button: `Photo of a paper note`.
- Amber (`--lamp*`) means only "this ran on this device". Never use it for cloud work.
- **Never claim an engine ran that didn't.** Read `result.response.inferenceSource` (or the stream's final response) for **each pass separately**. If reading ran on-device and sorting ran in the cloud, say both.
- **Never invent evidence.** Card quotes must pass `verifyQuote()` against the **transcript** (section 2.3). Nothing about the image is shown that isn't in the transcript.
- **Don't store the photo.** It never goes to Firestore or Storage. It can show faces, house numbers and other people's names, and it would bloat offline sync. Only the transcript text (which the person reviewed) is saved, as `rawText`.
- **The person confirms the transcript** before anything is sorted or posted. Handwriting reading is fallible; a human checks it.
- **Don't break what exists:** compose and its markup, router, pending queue, validator, duplicate check, second opinion, `marks.ts`, placement, night map, Map / List switch, provenance wording, every test. `npx tsc -b`, `npx vitest run` and `npx vite build` must pass.
- No new dependencies. TypeScript strict, no `any`. Pure logic goes in `lib/` with unit tests.
- **Don't touch `ios/`.** Another agent is working there.
- **Out of scope:** audio or voice input, iOS photo input, the coordinator dashboard, hosting, README.

## 1. What exists (don't re-derive)
- `lib/structurer.ts` builds `preferOnDeviceModel`, `onlyOnDeviceModel` and `onlyInCloudModel` (cloud `gemini-3.5-flash-lite`). On-device uses `onDeviceParams.createOptions` (currently text-only `expectedInputs`) and `promptOptions.responseConstraint`; cloud uses `responseSchema`. Copy that pattern for a new model; don't change the existing ones.
- `structureNote(rawText, { decision, allowCloudFallback, knownStreets })` does the whole sort, validation and fallback. **Reuse it unchanged** for pass 2.
- `getOnDeviceStatus()` checks text availability only. `useOnDeviceAi` tracks it.
- `lib/router.ts` decides on-device / cloud / queue for text. `ON_DEVICE_MAX_CHARS = 1200`.
- `lib/validator.ts`: `verifyQuote(raw, rawText)` (collapses whitespace, case-insensitive, 3–120 chars).
- The compose flow is `features/compose/ComposeFlow.tsx`, and the markup is `NoteMarkup.tsx`.
- `lib/boardRepo.ts` → `createPostWithCards` writes the post and cards. The rules (`firebase/firestore.rules` → `validPostFields`) validate post fields.
- **Measured on the user's Chrome 158 (Nov 22):** `LanguageModel.availability` returns `"available"` for text, image, and image + text. A raw Prompt API test transcribed two lines of cursive-style text from a canvas PNG exactly, in **3.2 s warm** (27.6 s on the very first call, while the model loaded). Expect the first photo of a session to be slow, and show the streaming text so it doesn't feel stuck.
- On-device costs about 4.3 s per text call. Nano handles about 4,000 tokens per prompt. Images cost tokens, so downscale them.

## 2. The feature

### 2.1 Entry
- In compose, next to the text field: a text button `Photo of a paper note`. It opens `<input type="file" accept="image/*" capture="environment">`, so phones open the camera and desktops open a file picker. Dropping an image onto the compose area does the same.
- Downscale in a canvas to a long edge of at most **1024 px**, re-encode as JPEG (quality about 0.85), and strip metadata (re-encoding through canvas does that). Pure sizing math goes in `lib/photo.ts` with tests.
- Show the photo as a thumbnail while it's being read. It stays in memory only and is released after posting or cancelling.

### 2.2 Pass 1: reading (multimodal, on-device first)
- New models in `structurer.ts` style: `readPhotoPreferOnDevice` and `readPhotoOnlyOnDevice`, plus a cloud-only one.
  - `createOptions.expectedInputs`: `[{ type: "image" }, { type: "text", languages: ["en"] }]`.
  - **No JSON schema for this pass.** Plain text, so it can stream. Output format: each separate note on the paper is one block, blocks separated by a line containing only `---`. At most 6 notes.
- Prompt rules:
  - Copy the handwriting **word for word**. Don't fix spelling, don't summarize, don't add anything.
  - Write `[unclear]` for words you can't read. Never guess names, numbers or addresses.
  - Skip printed headers and logos. Keep names, phone-like numbers and addresses only if written in the note. (They're already public on the paper board; the person reviews before posting.)
  - If there is no handwriting or note, return exactly `NO NOTES`.
- **Stream it** with `generateContentStream` and show the text appearing under the thumbnail, in mono, with the line `Reading on this device…` or `Reading in the cloud…`. Take the label from the final response's `inferenceSource`. Until it's known, say `Reading…`.
- Parse with `splitTranscript(text)` in `lib/photo.ts` (pure, tested): split on `---`, trim, drop empties, cap at 6, treat `NO NOTES` as empty, and flag notes that contain `[unclear]`.
- Timeout: 45 s. On timeout or error: online → retry once in the cloud; offline → the message in 2.5.

### 2.3 Review the transcript (the human step)
- Show each note as an **editable** text area, one per note, with `Remove` per note. Notes with `[unclear]` get a quiet flag: `Some words couldn't be read. Fix them or remove the note.` In the flag tone, with words, not color alone.
- Button: `Sort these notes`. Each confirmed note's text becomes that note's `rawText`.
- From here, it's the existing flow: each note goes through `routeNote` → `structureNote` exactly as if typed. That's why quotes still verify: they're checked against the transcript the person confirmed.
- All resulting drafts appear together in the existing review step, grouped by note, with the existing markup.

### 2.4 Provenance and storage
- Post doc gains two optional fields:
  - `inputKind: "typed" | "photo"` (missing means typed)
  - `readBy: "on_device" | "cloud" | null`, from pass 1's `inferenceSource`
- Update `validPostFields` in the rules (optional, enum-checked), `PostDoc` in types, `parsePostDoc`, and `createPostWithCards`. Cards don't change.
- Deploy rules with `firebase deploy --only firestore --project porchlight-hybrid`.
- Provenance line (`getCardProvenance` in `lib/display.ts`, tested), e.g.:
  - `read from a photo and sorted on Ray's phone`, in amber
  - `read from a photo on this device, sorted in the cloud`, amber on the first half only
  - keep the existing wording for typed notes
- The card detail and map sheet show the transcript as the raw note, with a small `From a photo of a paper note` label above it. No image.

### 2.5 Offline and failure (must all hold)
- **Offline, Nano with image support:** reading and sorting both run on-device; the post syncs later.
- **Offline, no image-capable Nano:** no queue for photos (we don't store images). Show: `Reading a photo needs this device's model or a signal. You can type the note instead.` and keep the photo visible so they can copy it by hand.
- **Online, no Nano:** both passes run in the cloud. Labels say so.
- **Simulated offline (demo toggle):** blocks cloud calls exactly like real offline, for both passes.
- **Availability:** add `getOnDevicePhotoStatus()` next to `getOnDeviceStatus()`, calling `LanguageModel.availability` with image `expectedInputs`. Text and image availability can differ; never assume one from the other.

## 3. Copy rules
- Plain words, sentence case, no exclamation marks. "This device" or "their phone" and "the cloud", never "AI" on its own.
- Never "scanned", "verified" or "confirmed". Say "read" and "sorted".

## 4. Demo setup
- You can't produce a real handwritten photo. Build a test image for local checks only: a canvas-drawn corkboard with 3 notes in a handwriting-style system font (cursive fallback is fine), in `web/scripts/` or a test fixture. Don't ship it in the app.
- Notes on the test image: one critical need on a real swannanoa-demo street (e.g. oxygen with few hours of battery), one offer, and one with a deliberately smudged word that should come back `[unclear]`.
- In the report, tell the user to photograph a **real** handwritten sheet for the video (3–4 notes on index cards pinned to a board), and list suggested note texts that use real swannanoa-demo street names.

## 5. Tests (minimum)
- `photo.test.ts`: downscale math (landscape, portrait, already small), `splitTranscript` (separators, empties, cap of 6, `NO NOTES`, unclear flag).
- `display.test.ts`: provenance wording for every combination of `inputKind` × `readBy` × card `aiSource`.
- `boardRepo` parse: old posts with no `inputKind` still parse as typed.

## 6. Order of work (stop and check after each)
1. `lib/photo.ts` with tests (downscale math, transcript split).
2. Types, parse, rules, deploy. Provenance wording with tests.
3. Reading models and `getOnDevicePhotoStatus`. Cloud path first: confirm a JPEG reaches the cloud model and the stream renders.
4. Compose UI: entry, thumbnail, streaming text, editable transcript review, then hand off to the existing sort and review.
5. Offline behavior and the simulated-offline toggle for both passes.
6. Screenshots at 375 px (photo reading, transcript review, cards from a photo, detail view) and at 1280 px.

## 7. Verify before reporting
- [ ] `npx tsc -b`, `npx vitest run` and `npx vite build` pass. List the new test files and the new test count.
- [ ] No image bytes in any Firestore write (check the network panel and the written docs).
- [ ] Every card from a photo has a quote found in its confirmed transcript.
- [ ] Each pass's label comes from its own `inferenceSource`.
- [ ] Simulated offline blocks cloud calls for both passes, and the no-model message appears.
- [ ] Typing a note works exactly as before. The duplicate check and second opinion still run on cards from photos.
- [ ] No icons, emoji or glow. Amber appears only for on-device work.
- [ ] `ios/` is unchanged.

## 8. Report back (keep it short)
- What you built, file by file, one line each.
- Real numbers: reading latency and sorting latency on the cloud path, plus on-device if you could test it.
- Anything you couldn't verify, said plainly. The Claude browser pane has no Nano, so on-device image reading must be checked by the user in their Chrome with:
  `await LanguageModel.availability({expectedInputs:[{type:"image"}]})` → it must return `"available"`.
- The demo click path for the video: airplane mode → photo of the board → words stream in, "Reading on this device" → fix one unclear word → sort → cards appear → reconnect → they sync.
- Screenshot file names. Don't commit.
