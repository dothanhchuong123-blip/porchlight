# Agent brief: apply the chosen design to the web app

> **The design:** `design/porch/`, two hand-designed reference screens, `board.html` (the phone board) and `compose.html` (posting and "watch it sort"), plus `NOTES.md` with every token. Screenshots: `design/porch/shot-*.jpg`.
> **Ignore `design/directions/`.** Those three mockups were rejected.

Read this whole brief first. Then open `design/porch/board.html` and `design/porch/compose.html` in a browser, click through them (tap a note, tap a porch, open the list, use "No signal"; in compose, use Play and switch between this phone and the cloud), read their source, and read `design/porch/NOTES.md` completely. Then read `SPEC.md`. Then run the app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) at 375 px and 1440 px, and go through every screen: board, map and list, compose, the photo flow, card detail, map sheet, first run, board switcher, create board, and the demo offline toggle.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This job has **Nov 24–25**. Work in the order of section 5. If time runs out, an evenly finished redesign of the main screens beats a half-finished one of everything.

**Do not commit or push.** Report back when done (section 7).

---

## Why this exists
The current UI reads as a wireframe and hides the AI. The user rejected three agent-made mockups and approved two screens designed by hand in `design/porch/`. Your job is to make the real app look like them, **without changing what the app does**.

## 0. Hard rules (break none of these)
- **`design/porch/` is the spec.** Use its exact tokens, fonts, sizes and wording. Copy its CSS where you can. Where the mocks don't cover a screen, follow the last section of `NOTES.md`; don't invent a second style.
- **No icons or emoji** anywhere. Text, type, shape, color and layout only.
- **No glow, ever.** No halos, radial-gradient light, blur used as light, or glowing shadows. The user rejected glow twice. Lit porches are solid shapes.
- **No chips or pills for meaning.** Urgency, kind and engine are colored words.
- **Amber means only "this ran on this device".** Never use it for cloud work.
- **Never color alone.** Every color meaning has a word with it.
- **Behavior is frozen.** Don't change: `lib/router.ts`, `lib/pendingQueue.ts`, `lib/validator.ts`, `lib/structurer.ts` (prompts, schemas, models), `lib/boardRepo.ts` data shapes, `lib/review.ts`, `lib/duplicates.ts`, `lib/photo.ts` logic, `firebase/firestore.rules`, or the seed data. You may change JSX structure, CSS, copy, and display helpers in `lib/display.ts` and `lib/format.ts` (update their tests).
- **Provenance stays truthful.** Every "on this phone" or "in the cloud" label still comes from the stored `aiSource`, `readBy` and `inferenceSource`, never from a guess.
- `npx tsc -b`, `npx vitest run` and `npx vite build` must pass. No new npm dependencies. Fonts via Google Fonts: switch `index.html` to Newsreader and Instrument Sans exactly as `design/porch/board.html` loads them, and drop Public Sans and JetBrains Mono.
- **Don't touch `ios/`.** Another agent is applying the same direction there.
- Out of scope: new features, the coordinator dashboard, hosting, README.

## 1. What exists (don't re-derive)
- Styles: `web/src/styles/tokens.css`, `base.css`, `layout.css` and `components.css` (with map tokens `--map-*` in `tokens.css`). Rewrite these freely and delete dead selectors. Search the TSX for every class you remove.
- Screens: `components/AppHeader.tsx`, `StatusBanners.tsx`, `OfflineAiStatus.tsx`, `FirstRunDialog.tsx`, `BoardSwitcherDialog.tsx`; `features/board/BoardView.tsx`, `BriefBar.tsx`, `CardItem.tsx`, `CardDetail.tsx`, `SecondOpinionBlock.tsx`; `features/compose/ComposeFlow.tsx` (keep its state machine; restyle only) and `NoteMarkup.tsx` (the quote highlighting); `features/map/NightMap.tsx`, `NoticeSheet.tsx`, `mapGeometry.ts`; `features/create/CreateBoard.tsx`.
- The night map draws real OpenStreetMap geometry. Restyle it through tokens and its render code; keep the geometry, placement and routing logic.
- `prefers-color-scheme` plus a `data-theme` override already exist (`lib/theme.ts`). Keep both themes working.

## 2. Priorities (the order a judge sees things)
1. **"Watch it sort"** in compose: the signature moment. Match `compose.html` exactly: the note stays on screen, the big counting timer while sorting, the quote highlights drawing in with numbers, and the cards rising in. Include the reduced-motion fallback. Drive the timer from the real elapsed time and the engine label from the real `inferenceSource`. The on-device versus cloud treatment must be obvious on video.
2. **The board on a phone**, as in `board.html`: the night map on top with solid lit homes, and the paper sheet with its handle over it. Map and list are no longer a toggle; the sheet replaces the Map / List switch. Keep list-to-map and map-to-list taps working, with map and list the offline state, and every card state (critical, offer, from a photo, waiting to sync, waiting for a signal to sort, reported by N neighbors, the cloud agrees or suggests).
3. **Card detail and map sheet**, including the second opinion block.
4. **The board on desktop**, for the coordinator.
5. First run, board switcher, create board, empty and error states, and the photo flow (reading, streaming text, transcript review).

## 3. Copy
- Keep the existing wording rules: plain, sentence case, no exclamation marks, "this phone" or "the cloud", never "AI" alone, never "verified" or "confirmed".
- Use the wording in `NOTES.md` (urgency words, engine lines, offline lines, second opinion, from a photo). The board headline is a count of lit porches, e.g. "Seven porches lit tonight.", with the tally under it.

## 4. Accessibility
- Text contrast meets WCAG AA in both themes. Tap targets ≥ 44 px. Visible focus states. Every animation respects `prefers-reduced-motion`.
- No horizontal scroll at 375 px. Text doesn't clip at 200% zoom.

## 5. Order of work (stop and check after each)
1. Tokens, fonts and base styles. Check that nothing is visually broken across all screens before going further.
2. Compose and "watch it sort", including the photo flow.
3. Board: cards, list, the offline and status lines.
4. Night map restyle and the map sheet.
5. Card detail and the second opinion.
6. Desktop layout.
7. The rest: first run, switcher, create board, empty and error states.
8. Dark theme pass on everything. Delete dead CSS.

## 6. Verify before reporting
- [ ] `npx tsc -b`, `npx vitest run` and `npx vite build` pass, with the test count unchanged or higher.
- [ ] Side by side with `design/porch/shot-*.jpg` at 390 px: the board, the board with a note selected, compose in each of its three steps, and the cloud version. Screenshot each.
- [ ] The full flow still works in the browser pane: post a note (cloud path), the photo flow with `web/scripts/corkboard-test.jpg`, simulated offline, reconnect, the duplicate block, accepting a second opinion, Map / List switch, map sheet taps.
- [ ] No icons, emoji, glow or chips. Amber only for on-device work.
- [ ] Both themes, 375 px and 1440 px.
- [ ] `git diff --stat` shows no changes in the frozen files from rule 0 or in `ios/`.

## 7. Report back (keep it short)
- What changed, file by file, one line each.
- Where you departed from `design/porch/`, and why.
- Anything not finished, said plainly.
- Screenshot file names (save under `design/porch/applied-web-*.png`). Don't commit.
