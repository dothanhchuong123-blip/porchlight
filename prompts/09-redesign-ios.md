# Agent brief: apply the chosen design to the iPhone app

> **The design:** `design/porch/`, two hand-designed reference screens, `board.html` (the phone board) and `compose.html` (posting and "watch it sort"), plus `NOTES.md` with every token. Screenshots: `design/porch/shot-*.jpg`. The web agent is applying the same design right now (`prompts/08-redesign-web.md`).
> **Ignore `design/directions/`.** Those three mockups were rejected.

Read this whole brief first. Then open `design/porch/board.html` and `design/porch/compose.html` in a browser, click through them, read their source, and read `design/porch/NOTES.md` completely. Then `prompts/05-ios-app.md` (what the iOS app is and its rules), then build and run the app in the iPhone 17 simulator and go through every screen: first run, board, filters, compose with review, card detail, and the Demo sheet with simulated offline.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This job has **Nov 24–25**, running alongside the web agent. If time runs out, an evenly finished redesign of the board and compose beats a half-finished one of everything.

**Do not commit or push.** Report back when done (section 7).

---

## Why this exists
The user approved two screens designed by hand in `design/porch/`. The web app is being restyled to match them right now. The iPhone app must look like **the same product**: same fonts, colors, tone, and signature "watch it sort" moment, made to feel native on iOS. A judge will see both in one 3-minute video, cut back to back.

## 0. Hard rules (break none of these)
- **`design/porch/` is the spec.** Use its exact tokens, type scale and wording, with CSS px as points. Where the mocks don't cover an iOS screen, follow the last section of `NOTES.md`.
- **No icons or emoji.** That includes **SF Symbols**, tab bar icons, chevrons in lists and `Label` with an image. Text, type, shape, color and layout only.
- **No glow, ever.** No halos, radial gradients used as light, or glowing shadows. The user rejected glow twice.
- **No chips or pills for meaning.** Urgency, kind and engine are colored words.
- **Amber means only "this ran on this device".** Never use it for cloud work.
- **Never color alone.** Every color meaning has a word with it.
- **Behavior is frozen.** Don't change: `AI/` (prompts, schema, `NoteStructurer`), `Domain/Validator.swift`, `Domain/Router.swift`, `Services/` (Firestore shapes, the pending queue, auth, network), or the tests' expectations. You may change views, `Theme/`, `Domain/DisplayHelpers.swift` (wording only), and resources.
- **Provenance stays truthful.** "On this phone" or "in the cloud" still comes from the response or the stored `aiSource`, never from the chosen mode.
- **Fonts:** bundle Newsreader (regular, medium and italic; static instances are fine) and Instrument Sans (regular, medium, semibold and bold), and delete Public Sans and JetBrains Mono. There's no monospace in this design.
- `xcodebuild test` must pass. Fonts must be OFL-licensed. Bundle the `.ttf` files under `Porchlight/Resources/Fonts/`, add them to `UIAppFonts` in `project.yml`, add their license files, and remove fonts you no longer use. Run `xcodegen generate` after editing `project.yml`.
- **Don't touch `web/` or `firebase/`.** Another agent is working there.
- Out of scope: new features (no map unless it's already there, no photo input, no duplicate check), App Store work.

## 1. What exists (don't re-derive)
- `Porchlight/Theme/PorchlightTheme.swift` (about 100 lines): colors and fonts. Replace it with the new tokens, and keep light and dark variants via the asset catalog or dynamic `UIColor`s.
- Views: `Views/FirstRunView.swift`, `BoardScreen.swift`, `CardRowView.swift`, `CardDetailSheet.swift`, `ComposeSheet.swift`, `DemoSheet.swift`.
- `ios/screenshots/` shows the current look. Keep the file names when you replace the shots, so the README links don't break.

## 2. Priorities
1. **"Watch it sort"** in `ComposeSheet`, matching `compose.html`: the note stays on screen, a big Newsreader timer counts the real elapsed seconds while sorting, then each card's quote is highlighted in the note with a number, and the cards rise in. Use SwiftUI animations, and respect Reduce Motion. On-device versus cloud must be obvious at a glance; this shot goes in the video.
2. **The board**, as in `board.html`: rows with no box, grouped under street headings, the 3px amber edge for on-device cards, and the serif headline count ("Seven porches lit tonight."). The iOS app has no map, so the header sits on the night color and the paper list starts below it. Cover every card state (critical, offer, waiting to sync, waiting for a signal to sort, sorted on this phone or in the cloud), the filters, and the status line, including the offline state.
3. **Card detail.**
4. First run, the Demo sheet, and empty and error states.

## 3. iOS-specific translation
- **Use native structure where it helps:** `NavigationStack`, sheets with detents, Dynamic Type. Keep custom type styles scaling with Dynamic Type through `relativeTo:`.
- **Avoid stock-looking UI:** no grouped `List` with default insets, separators or chevrons. Build the rows to match `board.html`.
- Tap targets ≥ 44 pt. Text contrast meets AA in both appearances. Support VoiceOver labels in words.
- Haptics are allowed, sparingly: one light tap when cards land is fine.

## 4. Copy
Same rules as web: plain, sentence case, no exclamation marks, "this phone" or "the cloud", never "AI" alone, never "verified" or "confirmed". Use the wording in `NOTES.md`.

## 5. Order of work (stop and check after each)
1. Fonts, tokens, theme, light and dark. Build, and check that every screen still renders.
2. Compose and "watch it sort".
3. Board rows, filters and the status line, including simulated offline.
4. Card detail.
5. First run, the Demo sheet, and empty and error states.
6. Dark appearance pass. Replace the screenshots.

## 6. Verify before reporting
- [ ] `xcodebuild test` passes on the iPhone 17 simulator, with the test count unchanged.
- [ ] Screenshots of the board, compose (while sorting and after cards land) and card detail, in light and dark, next to `design/porch/shot-*.jpg`.
- [ ] Posting still works end to end: a note posted on iOS appears on the web board at :5173 with correct provenance.
- [ ] Simulated offline still works: the note is sorted on this phone or queued, and syncs on reconnect.
- [ ] No SF Symbols, icons or emoji (`grep -rn "systemName\|Image(" Porchlight` returns nothing icon-like).
- [ ] `git diff --stat` shows no changes in `web/`, `firebase/`, or the frozen iOS folders from rule 0.

## 7. Report back (keep it short)
- What changed, file by file, one line each.
- Where you departed from `design/porch/` for iOS reasons, and why.
- Anything not finished, said plainly.
- Screenshot file names. Don't commit.
