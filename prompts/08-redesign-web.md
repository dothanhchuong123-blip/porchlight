# Agent brief: apply the chosen design to the web app

> **Chosen direction:** `design/directions/________/` ← the user fills this in before pasting.
> **Glow on porch lights:** `allowed / not allowed` ← the user picks one.
> **Mix notes (optional):** ______________________

Read this whole brief first. Then open the chosen direction's `index.html` and `NOTES.md` and read both completely, then `SPEC.md`. Then run the app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) at 375 px and 1440 px, and go through every screen: board, map and list, compose, the photo flow, card detail, map sheet, first run, board switcher, create board, and the demo offline toggle.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This job has **Nov 24–25**. Work in the order of section 5. If time runs out, an evenly finished redesign of the main screens beats a half-finished one of everything.

**Do not commit or push.** Report back when done (section 7).

---

## Why this exists
The current UI reads as a wireframe and hides the AI. The user picked a direction from the mockups in `design/directions/`. Your job is to make the real app look like that mockup, **without changing what the app does**.

## 0. Hard rules (break none of these)
- **The mockup and its `NOTES.md` are the spec.** Use their exact tokens, fonts and sizes. Where the mockup doesn't cover a screen, extend its system; don't invent a second style.
- **No icons or emoji** anywhere. Text, type, shape, color and layout only.
- **Glow:** only as the header above says, and only where the mockup uses it.
- **Amber means only "this ran on this device".** Never use it for cloud work.
- **Never color alone.** Every color meaning has a word with it.
- **Behavior is frozen.** Don't change: `lib/router.ts`, `lib/pendingQueue.ts`, `lib/validator.ts`, `lib/structurer.ts` (prompts, schemas, models), `lib/boardRepo.ts` data shapes, `lib/review.ts`, `lib/duplicates.ts`, `lib/photo.ts` logic, `firebase/firestore.rules`, or the seed data. You may change JSX structure, CSS, copy, and display helpers in `lib/display.ts` and `lib/format.ts` (update their tests).
- **Provenance stays truthful.** Every "on this phone" or "in the cloud" label still comes from the stored `aiSource`, `readBy` and `inferenceSource`, never from a guess.
- `npx tsc -b`, `npx vitest run` and `npx vite build` must pass. No new npm dependencies. Fonts via Google Fonts, as in `index.html` now.
- **Don't touch `ios/`.** Another agent is applying the same direction there.
- Out of scope: new features, the coordinator dashboard, hosting, README.

## 1. What exists (don't re-derive)
- Styles: `web/src/styles/tokens.css`, `base.css`, `layout.css` and `components.css` (with map tokens `--map-*` in `tokens.css`). Rewrite these freely and delete dead selectors. Search the TSX for every class you remove.
- Screens: `components/AppHeader.tsx`, `StatusBanners.tsx`, `OfflineAiStatus.tsx`, `FirstRunDialog.tsx`, `BoardSwitcherDialog.tsx`; `features/board/BoardView.tsx`, `BriefBar.tsx`, `CardItem.tsx`, `CardDetail.tsx`, `SecondOpinionBlock.tsx`; `features/compose/ComposeFlow.tsx` (keep its state machine; restyle only) and `NoteMarkup.tsx` (the quote highlighting); `features/map/NightMap.tsx`, `NoticeSheet.tsx`, `mapGeometry.ts`; `features/create/CreateBoard.tsx`.
- The night map draws real OpenStreetMap geometry. Restyle it through tokens and its render code; keep the geometry, placement and routing logic.
- `prefers-color-scheme` plus a `data-theme` override already exist (`lib/theme.ts`). Keep both themes working.

## 2. Priorities (the order a judge sees things)
1. **"Watch it sort"** in compose: the signature moment. Match the mockup's motion exactly, including reduced-motion fallback. The on-device versus cloud treatment must be obvious on video.
2. **The board on a phone**, with map and list, the offline state, and every card state (critical, offer, from a photo, waiting to sync, waiting for a signal to sort, reported by N neighbors, the cloud agrees or suggests).
3. **Card detail and map sheet**, including the second opinion block.
4. **The board on desktop**, for the coordinator.
5. First run, board switcher, create board, empty and error states, and the photo flow (reading, streaming text, transcript review).

## 3. Copy
- Keep the existing wording rules: plain, sentence case, no exclamation marks, "this phone" or "the cloud", never "AI" alone, never "verified" or "confirmed".
- Take headline copy from the mockup where it's better than what's there now.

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
- [ ] Side by side with the mockup at 375 px: board, compose sorting, card detail. Screenshot each next to the mockup's shot.
- [ ] The full flow still works in the browser pane: post a note (cloud path), the photo flow with `web/scripts/corkboard-test.jpg`, simulated offline, reconnect, the duplicate block, accepting a second opinion, Map / List switch, map sheet taps.
- [ ] No icons or emoji. Amber only for on-device work. Glow only as allowed above.
- [ ] Both themes, 375 px and 1440 px.
- [ ] `git diff --stat` shows no changes in the frozen files from rule 0 or in `ios/`.

## 7. Report back (keep it short)
- What changed, file by file, one line each.
- Where you departed from the mockup, and why.
- Anything not finished, said plainly.
- Screenshot file names (save under `design/directions/<chosen>/applied-*.png`). Don't commit.
