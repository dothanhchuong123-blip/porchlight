# Agent brief: three design directions (mockups only)

Read this whole brief first, then `SPEC.md`. Then run the app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) at 375 px and 1440 px. Post one note, open a card, switch Map / List, and look at the iPhone screenshots in `ios/screenshots/`. You need to feel what exists before you replace it.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This job has **today only** (Nov 23). The user picks a direction tonight, and other agents apply it on Nov 24–25.

**You write mockups only.** Don't touch `web/src`, `ios/`, `firebase/` or any test. **Do not commit or push.** Report back when done (section 7).

---

## Why this exists
The user's words: the UI is "absolute ugly and mundane". The diagnosis:
1. **It reads like a wireframe.** Bordered boxes, a default checkbox, black rectangle buttons, grey helper text. The composer looks like a government form.
2. **The AI is invisible.** The product's whole point (a phone that sorts notes with no signal) shows as one tiny grey mono line: `sorted on their phone in 4.3s`. A judge won't notice it.
3. **The type is generic.** Public Sans plus monospace for every bit of metadata looks like a developer tool, and nothing leads the eye.
4. **The best idea is under-used.** "Porch lights on at night" is a strong metaphor, but the map is a grey street map with tiny orange rectangles, and it uses only part of the phone screen.
5. **There's no emotional temperature.** It's neighbors helping neighbors after a disaster, and it feels like a spreadsheet.

**Design is 25% of the score, and the demo video is ≤ 3 minutes.** Every screen must read in a 2-second glance on video.

## 0. Rules

**Still hard rules (from the user):**
- **No icons or emoji.** That means no icon fonts, SVG icon sets, SF Symbols-style glyphs, arrows-as-icons or decorative dots. Meaning comes from words, type, shape, color and layout.
- **Never color alone.** Every color meaning is paired with a word, e.g. `Critical`.
- **Amber (the porch light) means only "this ran on this device".** Never use it for cloud work. Each direction can pick its own amber shade, but the meaning is fixed.
- **The neighbor's own words stay the hero** of a notice. AI-written summaries support them.
- **Calm, plain copy.** No exclamation marks. "This phone" or "the cloud", never "AI" on its own. No medical or safety advice.

**Lifted (these came from an earlier agent brief, not the user, and caused the flat look):**
- Serif and display fonts are allowed.
- Shadows, gradients, texture and rounded corners are allowed when they serve the concept.
- **Glow:** allowed **only for the porch lights on the map** and the on-device sorting moment, and only in the direction where it fits. Mark it in that direction's notes as "uses glow — your call", because the user previously said no glow and must decide.
- Motion is encouraged: one signature transition per direction, at most. Respect `prefers-reduced-motion`.

**Practical:**
- Phone first: 375 px is the main canvas, and 1440 px desktop second. Tap targets ≥ 44 px. Text contrast meets WCAG AA. It must also read in sunlight, so if a direction is dark by default, show its light variant too.
- Fonts from Google Fonts only, and all must be OFL-licensed, because the iOS app has to bundle them. Name the exact families.

## 1. What to mock (the same 4 screens in every direction)
Use **real demo content** from `web/scripts/seed-demo.ts` (swannanoa-demo: Mrs. Lopez's insulin, Mr. Hayes's oxygen, Ray's water, the generator offer, real street names). No lorem ipsum.

1. **Board, phone (375 px):** the map and list together, or however the direction handles them. Show at least one critical need, one offer, one card from a photo, one card waiting to sync, and one that says "Reported by 2 neighbors". Show the second opinion ("cloud agrees" or a suggestion) on one card.
2. **"Watch it sort", phone. This is the signature moment and must look spectacular.** A messy note goes in, and 2 cards come out, with the quote from each card highlighted in the original note. Show three states: the typed note, sorting in progress (`Sorting on this phone…` in the porch-light treatment), and the cards landing. Animate it in the HTML.
3. **Card detail, phone:** the raw note, the fields, "Second opinion" with the phone and cloud answers side by side, and a "How this was processed" footnote.
4. **Board, desktop (1440 px):** what the coordinator sees.
- Also show **the offline state** on screen 1: how the whole UI says "No signal, notes still get sorted on this phone" in one glance.

## 2. The three directions
Make each one a **different idea**, not three colorways of one layout. Starting points, which you can refine or replace if you find something stronger:
- **A. Night porch:** the map is the whole screen. The neighborhood is dark and every house asking for help has its porch light on. Notices slide up from the bottom like notes on a door. This is the most cinematic and the best for video.
- **B. Paper board:** a warm corkboard or church noticeboard. Notices are real index cards with a little paper texture, a handwriting-style face for the neighbor's quote, and typeset AI fields under it. It ties directly to the photo-of-a-paper-note feature.
- **C. Field radio:** emergency signage, with bold condensed type, high contrast, and huge critical needs. On-device sorting is shown like a live signal readout. This is the most legible in sunlight.

For each direction, write 3 lines on **why it fits this product and audience** (residents in an outage, often older, on cracked phones; volunteer coordinators on laptops).

## 3. Output
```
design/directions/
  index.html               ← one page to compare all three, side by side at phone size, with links to each
  a-night-porch/index.html ← all 4 screens, plus the offline state
  a-night-porch/NOTES.md   ← tokens (colors, light and dark), font families and weights, type scale, spacing,
                             radius, motion spec, and how amber, critical, the cloud and offline are shown
  b-paper-board/...
  c-field-radio/...
```
- Each HTML file is self-contained: inline CSS and JS, Google Fonts links only, no build step, and it opens from disk.
- For the map, reuse the street geometry approach in `design/night-map-mock.html`, or simplified SVG streets with the real swannanoa street names. It doesn't need to be the real map.
- `NOTES.md` must be specific enough that another agent can implement it without guessing: exact hex values, font sizes, line heights and durations.

## 4. Quality bar
- Each direction should look like a shipped product from a strong design studio, not a template. If you'd hesitate to put it in a portfolio, push it further.
- Typography does the heavy lifting: a real type scale, intentional pairing and confident sizes.
- The on-device versus cloud difference must be **understood without reading the small print** in every direction.
- Check every screen at 375 px in the browser pane. No horizontal scroll, no clipped text.

## 5. Don't
- Don't implement anything in the real app.
- Don't invent features that don't exist (chat, accounts, push, donations). Mock what the app does.
- Don't use stock photos or AI-generated images of people or disasters.

## 6. Verify before reporting
- [ ] All three open from disk with no console errors.
- [ ] Screenshots of every screen at 375 px, plus the desktop board, saved as `design/directions/<dir>/shot-*.png`.
- [ ] No icons or emoji anywhere (search the HTML for `<svg` and check each one is a map or shape, not an icon).
- [ ] Amber appears only for on-device work in all three.
- [ ] Glow use, if any, is flagged in `NOTES.md`.

## 7. Report back (keep it short)
- One paragraph per direction: the idea, its strongest screen, and its biggest risk (build cost, legibility, how it maps to iOS).
- Your recommendation and why, judged against the 4 criteria: technology, design, impact and idea quality.
- Implementation cost estimate per direction for web plus iOS, in days.
- Screenshot file names. Don't commit.
