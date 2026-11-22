# Agent brief: redesign the Porchlight web UI as a "street noticeboard"

You're redesigning the **look, layout and wording** of an existing, working web app. **Don't change behavior, data, Firestore code, the router, the pending queue or tests** unless this brief says so. The previous pass shipped solid features, but the UI reads as generic and "AI-generated". Your job is to make it look like a deliberate, shipped civic product.

Read first: `SPEC.md`, `HACKATHON.md`, `prompts/01-board-build.md` (what was built), then the files listed in §2.
Deadline: Nov 30, 2026. This screen is the centerpiece of a judged demo video, and **Design** is 25% of the score.

---

## 0. Hard rules
1. **No icons, no emoji, no icon fonts, no SVG icon sets, no decorative dots.** Remove the status dots in `OfflineAiStatus` and the header too. Meaning is carried by words, weight and color.
2. **No pills.** No `border-radius: 999px` anywhere. No rounded "tag" chips. Corner radius is **0** for cards, rows, banners and tags. Inputs and buttons get **2px** at most.
3. **No spaced-out all-caps eyebrow labels** above headings (e.g. delete "PORCHLIGHT · NEIGHBORHOOD BOARD"). The only uppercase allowed is the urgency word in the margin (§4.3).
4. **No serif.** Remove Newsreader and IBM Plex. Use exactly the two fonts in §3.2.
5. **No box shadows, gradients or glows.** Hierarchy comes from rules (lines), weight and space.
6. **Never show engineering wording to residents** (see the copy table, §6). Technical detail lives only in the card detail's "How this was processed" section.
7. Don't change `lib/router.ts` decision logic, `lib/pendingQueue.ts`, `lib/validator.ts`, `lib/boardRepo.ts`, `lib/structurer.ts` or the tests. You may add **new display helpers** (e.g. in `lib/format.ts` or a new `lib/display.ts`) that map existing fields to new wording.
8. Don't commit or push.

## 1. The concept (read this, it drives every decision)
After Hurricane Helene, people pinned paper notices at churches and fire stations: *"Need insulin kept cold — Elm Rd"*, *"Generator, can share — 14 Oak St"*. Porchlight is the digital version of that wall.
- **Neighbors think by street, not by feed**, so posts are **grouped under street headings**.
- **The neighbor's words are the hero.** Category, engine and sync status are small supporting text.
- **It must read in sunlight on a cracked phone at 10% battery**: light paper background by default, high contrast, big type, big tap targets. Dark mode exists for night.
- The tone is calm and plain-spoken, like a good volunteer with a clipboard. Not a startup, not a dashboard.

**Reference look:** a well-typeset community bulletin or a public notice, meaning heavy black street names, thin ruled lines between notices, generous white space, one dark bar for the most important message.

## 2. Files you'll touch
- `web/index.html`: fonts link, `<title>`, theme-color meta
- `web/src/styles/tokens.css`, `base.css`, `layout.css`, `components.css`: **rewrite** these. Delete unused selectors. Target ≤ 900 lines total across the four files (currently about 1,560).
- `web/src/components/AppHeader.tsx`, `StatusBanners.tsx`, `OfflineAiStatus.tsx`, `FirstRunDialog.tsx`
- `web/src/features/board/BoardView.tsx`, `CardItem.tsx`, `CardDetail.tsx`
- `web/src/features/compose/ComposeFlow.tsx` (markup and copy only, keep its state machine)
- `web/src/lib/format.ts` (labels), plus a new `web/src/lib/display.ts` if helpful

## 3. Design tokens (use these exact values)

### 3.1 Color (`tokens.css`)
```css
:root {
  --paper: #F3EFE6;        /* page background */
  --paper-raised: #FBF9F4; /* sheets, inputs, dialog */
  --ink: #1B1A17;          /* primary text, street rules, brief bar bg */
  --ink-2: #4A463F;        /* secondary text */
  --ink-3: #6B655A;        /* meta text, footnotes (AA on --paper at 14px+; use ≥ 13px) */
  --rule: #D9D2C3;         /* thin dividers between notices */
  --rule-strong: #1B1A17;  /* street heading underline */
  --critical: #B3261E;     /* urgency word CRITICAL */
  --today: #8A5A00;        /* urgency word TODAY */
  --calm: #6B655A;         /* urgency words for normal posts */
  --go: #1F5E3B;           /* connected state, "Possible match", success */
  --flag-bg: #FFE9A8;      /* highlighter behind "not sent yet" */
  --flag-ink: #5C4300;
  --focus: #1B4FBF;
  --on-ink: #F3EFE6;       /* text on the dark brief bar / primary button */
}
@media (prefers-color-scheme: dark) { :root {
  --paper: #161513; --paper-raised: #1F1D1A;
  --ink: #EFEAE0; --ink-2: #C9C2B5; --ink-3: #A39C8F;
  --rule: #34312C; --rule-strong: #EFEAE0;
  --critical: #FF8A80; --today: #F0B44C; --calm: #A39C8F; --go: #7FCB9B;
  --flag-bg: #4A3B0F; --flag-ink: #FFE29A; --focus: #8AB4FF; --on-ink: #161513;
}}
```
- Use the tokens everywhere. No raw hex in component CSS.
- Kind and urgency are **never shown by color alone**. The word is always present.

### 3.2 Type
- Load from Google Fonts: **Public Sans** (400, 500, 700, 800) and **JetBrains Mono** (400). Public Sans is the US government's open typeface, which fits the civic tone. Mono is used **only** for the footnote line (§4.3) and the processing details.
- Base `font-size: 17px` on mobile, 16px at ≥ 900px. `line-height: 1.45`.
- Scale:
  - board name: 32/1.0, weight 800, `letter-spacing: -0.03em`
  - street heading: 17, weight 800, `-0.01em`
  - notice text (summary): 18/1.35 at weight 500 on mobile, 17 on desktop
  - kind line: 13, weight 400, with the verb in 700
  - urgency word: 11, weight 700, `letter-spacing: 0.06em`, uppercase
  - footnote: JetBrains Mono, 12
  - buttons: 16, weight 700
- Tabular numbers (`font-variant-numeric: tabular-nums`) for counts and times.

### 3.3 Space and shape
- 4px base scale: 4, 8, 12, 16, 20, 24, 32, 48.
- Page gutter: 16px on mobile, 32px on desktop. Max content width: 1120px.
- Tap targets ≥ 48px tall.
- Radius 0, except inputs and buttons at 2px.
- Rules: 1px `--rule` between notices, 2px `--rule-strong` under street headings.

### 3.4 Motion
- A new notice slides down 8px and fades in over 180ms (`cubic-bezier(.2,.7,.2,1)`).
- The "Sorting your note…" placeholder is replaced in place (cross-fade 150ms).
- The "not sent yet" highlight fades out over 400ms once synced.
- All of it is disabled under `prefers-reduced-motion: reduce`.
- No skeleton shimmer. Use a static "Loading Elm Valley…" line instead.

## 4. Screens, exactly

### 4.1 Header (`AppHeader.tsx`)
```
Porchlight                                   Connected · 7 posts
Elm Valley
```
- Line 1, left: "Porchlight" at 13px in `--ink-3` (the product name, small, not an eyebrow, not uppercase).
- Line 2, left: board name at 32/800.
- Right, aligned to the baseline of the board name: the connection line in 13px/700:
  - online and synced: `Connected · {n} posts` in `--go`
  - offline: `No signal · saving on this phone` in `--today`
  - simulated: `No signal (simulated)` in `--today`
- "Neighbor: Dana" moves out of the header. Show it as a small "Posting as Dana · change" text link at the top of the compose area.
- "Simulate no signal" (only with `?demo=1`) becomes a plain text-button at the very bottom of the page footer: `Demo: simulate no signal (off)` / `(on)`. It must not be in the header.
- Offline-AI status: **not** in the header. See §4.6.
- On mobile the header isn't sticky. A sticky bottom bar holds the compose button (§4.4).

### 4.2 Brief bar (top of the board, `BoardView.tsx`)
A full-width block with background `--ink`, text `--on-ink`, padding 14/16, radius 0. It holds 1–2 plain sentences, **computed locally from the cards** (deterministic; the cloud situation brief replaces this later in another task, so put it in its own component `BriefBar.tsx` with a `text` prop).
- If there are critical open needs: **"{n} critical need(s)."** in 700, followed by the first one's summary, e.g. **"1 critical need."** Insulin on Elm Rd needs cold storage.
- If an open offer has the same category as a critical/high need (use the existing `matched` status or a simple same-category check), add "A {category} offer is on {street}."
- Otherwise: "{open needs} open needs and {offers} offers across {streets} streets."
- On an empty board, hide the bar.

### 4.3 The board: notices grouped by street (`BoardView.tsx`, `CardItem.tsx`)

**Filters:** a single row of plain text tabs (not chips), `All 7   Needs 2   Offers 4   Info 1   Critical 1`.
- 15px. The active tab is `--ink` weight 700 with a 2px underline. Inactive tabs are `--ink-3`.
- They scroll horizontally on mobile if needed, with no visible scrollbar.
- Delete the "Sorted urgent first" label.

**Grouping:** derive a street key from `locationHint` in a new `lib/display.ts` `streetOf(locationHint)` helper:
- Take the first street-like phrase: the text up to the first comma, with a leading house number removed. `"14 Oak St"` → `"Oak St"`, `"Elm Rd near the church"` → `"Elm Rd"`, so strip trailing "near …"/"by …"/"at …" clauses.
- Normalize case to Title Case for the heading, and group case-insensitively.
- `null` or empty goes to the group **"No street given"**, which always sorts last.
- Order groups by their most urgent open notice (critical > high > normal), then by the newest notice. Inside a group, use the existing `sortCards`.
- Add unit tests for `streetOf` (at least 6 cases, including the ones above) in `lib/display.test.ts`.

**Street heading:**
```
Elm Rd                                                    1 need · 1 offer
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
```
Street at 17/800 on the left. Counts at 13px `--ink-3` on the right. A 2px `--rule-strong` underline. 28px top margin between groups.

**Notice row** (replaces the current card; a 2-column grid of `64px 1fr` with a 12px gap, padding 14px 0, and a 1px `--rule` bottom border, with no box or background):
```
CRITICAL   Needs medical
           Insulin needs to stay cold, no power since Tuesday
           Possible match: generator on Oak St
           Mrs. Lopez · 15 min ago · sorted on this phone in 4.3s
```
- **Margin word** (column 1, 11/700 uppercase, letter-spaced):
  - need + critical → `CRITICAL` in `--critical`
  - need + high → `TODAY` in `--today`
  - need + normal → `NEED` in `--calm`
  - offer → `OFFER` in `--go`
  - info → `UPDATE` in `--calm`
  - resolved (any kind) → `DONE` in `--calm`, and the whole row at 60% opacity on the summary only (not the footnote)
- **Kind line** (13px `--ink-3`): the verb in `--ink` 700, then the category in lowercase: "**Needs** medical", "**Can give** power", "**Update** transport". Add `· {n} people` when `peopleCount` > 1.
- **Notice text:** `summary` at 18/500 `--ink`. This is the biggest text on the row.
- **Possible match** (only if status is `matched`, or the local same-category heuristic from §4.2 finds a counterpart): 13/700 `--go`, "Possible match: {counterpart summary shortened to ~40 chars} on {street}". It's a text button that opens the counterpart's detail.
- **Footnote** (JetBrains Mono 12, `--ink-3`), in the format `{author} · {relative time} · {provenance}`, where provenance is:
  - on device: `sorted on this phone in {latency}` (e.g. "4.3s")
  - cloud, normal: `sorted in the cloud`
  - cloud, after an offline queue (`routeCode` was a queued code and is now structured): `saved offline, sorted in the cloud later`
  - cloud, after an invalid on-device output: `sorted in the cloud (retry)`
  - pending post (raw note, not yet structured): render the row with margin word `NOTE`, the raw text as the notice text (2 lines max, ellipsis), and provenance `waiting to be sorted`
- **Sync flag:** if `hasPendingWrites`, append ` · ` plus a span with `--flag-bg`/`--flag-ink` background (no radius, 0 4px padding) reading `not sent yet, no signal`. It fades out when synced.
- **Whole row is a button** (opens the detail). Hover: background `--paper-raised`, no movement. Focus: a 2px `--focus` outline offset by 2px.
- The "Structuring…" optimistic item becomes a row with margin word `…` replaced by `SORTING`, the notice text "Sorting your note on this phone…" or "…in the cloud…", and the raw note in `--ink-3` below it. No spinners.

**Empty board:** no box.
- Line 1 at 24/800: "Nothing posted on Elm Valley yet"
- Line 2: "Post what you need or what you can share. It works without signal."
- Then the primary compose button.

**Filter with no results:** "No {filter} posts right now." plus a text button "Show all".

**Error loading:** "Couldn't load this board. Check your connection, then try again." plus a "Try again" button.

### 4.4 Compose (`ComposeFlow.tsx`, keep the state machine)
**Placement:**
- Mobile: a sticky bottom bar with one full-width primary button "Post a need or offer" that opens a full-height sheet sliding up (no rounded top corners, a 1px `--rule` top border).
- Desktop (≥ 900px): the right column, 380px, a sticky panel with a `--paper-raised` background, a 1px `--rule` border and no radius.

**Step 1, write:**
- Heading at 22/800: "What do you need, or what can you share?"
- Helper (15px `--ink-2`): "Write it however you like. Include the street. If you mention a need and an offer, we'll post them separately."
- Textarea: min height 160px, `--paper-raised` background, 1px `--ink` border, 2px radius, 18px text.
  - Placeholder: "Mrs. Lopez on Elm Rd needs her insulin kept cold. I have a generator at 14 Oak St."
- Under the textarea, one line of 13px `--ink-3` with the route preview in plain words:
  - on-device ready: "Will be sorted on this phone. Works without signal."
  - cloud: "Will be sorted in the cloud."
  - offline and no on-device: "No signal. We'll save it now and sort it when you're back online."
  - plus a character count at the right (`143 / 1200`), shown only past 1,000.
- "Posting as Dana · change" text link above the heading.
- Primary button (full width, `--ink` bg, `--on-ink` text, 2px radius, 52px tall): "Sort and review", or "Save note" when queuing.

**Step 2, sorting:** the button area is replaced by the line "Sorting on this phone…" or "Sorting in the cloud…" in 15/700, with a thin 2px indeterminate bar under it in `--ink` (the only progress animation in the app). Use `aria-live="polite"`.

**Step 3, review:**
- Heading: "We found {n} post(s) in your note". One notice preview per card, using the same row style as the board.
- Each preview has an inline "Edit" text button (expands fields: kind as a 3-option segmented control with square segments, category select, urgency select, summary input, street input) and a "Remove" text button.
- Under the previews, the original note in a quiet 14px `--ink-3` block with a left 2px `--rule` border, labeled "Your note".
- Primary: "Post to Elm Valley". Secondary text button: "Back to edit".

**Step 4, posted:**
- The sheet closes. The new rows appear on the board with the slide-in animation.
- A small toast-like line slides up from the bottom bar for 3s: "Posted. It'll reach neighbors when you have signal." (offline) or "Posted to Elm Valley." (online). No box shadow: a solid `--ink` bar with `--on-ink` text.

**Errors** (plain, with a next step):
- "Couldn't save your note on this phone. Try again."
- "Write a few words first."
- Never raw exception text.

### 4.5 Notice detail (`CardDetail.tsx`)
**Container:** mobile gets a full-height sheet. Desktop gets the right column, replacing compose, with a "Close" text button at the top right.

**Top section:**
- The margin word and kind line from the row
- The summary at 24/700
- Street at 15/700 and people count
- "Posted by Mrs. Lopez · 15 min ago"

**"What they wrote":** the raw note at 17px in a block with a left 2px `--ink` border.

**Status control:** three square segments, `Open | Matched | Done`. Only the author can change it, and others see the status as text. Keep the existing behavior.

**"How this was processed"** (collapsed by default with a `<details>` element; this is where judges look for the hybrid story). JetBrains Mono 13, a 2-column definition list:
```
Sorted by     This phone (Gemini Nano)        | Cloud (gemini-3.5-flash-lite)
Why           On-device model was ready       | (human version of routeCode, see §6)
Time          4.3 s
Fallback      none | "Phone's answer didn't check out, so we asked the cloud"
Sync          Sent to the board | Not sent yet, no signal
Model         {modelVersion}
```

### 4.6 Offline AI readiness (`OfflineAiStatus.tsx`, restyle and reword only, keep behavior)
It no longer sits in the header. It appears in two places:
1. **The first-run dialog** (§4.7).
2. **The page footer**, as one line of 13px `--ink-3` (no box):
   - `available`: "Offline sorting is ready on this device."
   - `downloadable`: "Offline sorting isn't set up on this device." plus a text button "Set it up (one-time download)"
   - `downloading`: "Setting up offline sorting… {pct}%" with a 2px bar in `--ink` under the line (indeterminate until a number arrives). Keep the "Show progress" re-attach, worded as "Show progress".
   - `unavailable` / `unsupported`: "This device sorts notes in the cloud. Without signal, notes are saved and sorted later."
   - error: "Setup didn't finish. Try again." plus a "Try again" button

### 4.7 First-run (`FirstRunDialog.tsx`)
- Full screen on mobile. A centered 480px sheet on desktop with a 1px `--ink` border, no radius and no shadow. The backdrop is `--paper` at 92% opacity, not black.
- Heading at 28/800: "Before you post"
- Field label: "Your name on the board". Helper: "First name, household, or street. For example, Maya on Oak St." The input placeholder is "Maya on Oak St".
  - **Bug to fix:** the field currently looks prefilled because of the placeholder, but submitting errors. Keep it as a placeholder, autofocus the field, and on an empty submit show "Add a name so neighbors know who posted."
- Section "Works without signal": the `OfflineAiStatus` content (the same wording as the footer, slightly larger at 15px).
- Primary: "Go to the board".

### 4.8 Offline banner (`StatusBanners.tsx`)
When offline (real or simulated), a full-width bar directly under the header with a `--flag-bg` background, `--flag-ink` text, 14/500 and no radius: "No signal. You can still post. Notes are saved on this phone and sent when signal returns."
When the connection comes back, it flips for 3s to a `--go` text line, "Back online. Sending saved notes…", then disappears.

### 4.9 Desktop layout (≥ 900px)
```
| Header (full width)                                                        |
| Brief bar (full width)                                                     |
| Filters                                         |                           |
| Street groups (fluid, max 700px)                | Compose / Detail (380px)  |
| ...                                             |   sticky top: 24px        |
| Footer: offline sorting status · demo toggle                               |
```

## 5. Accessibility (must pass)
- WCAG AA contrast for every text/background pair in both themes. Check `--ink-3` on `--paper` and `--paper-raised`. If anything fails, darken it (light theme) or lighten it (dark theme), and note the change.
- Semantic structure:
  - `<header>` and `<main>`
  - each street group is a `<section>` with an `<h2>`
  - notices are `<article>`s containing a `<button>`, or the whole article is a button with an accessible name like "Critical need, medical: Insulin needs to stay cold. Elm Rd. Mrs. Lopez, 15 minutes ago."
- Sheets and dialogs trap focus, close on Esc and return focus to the opener (`useModalDialog` exists, reuse it).
- `aria-live="polite"` for sorting status, posting confirmation and the connection line.
- No horizontal page scroll at 360px.

## 6. Copy table: replace every string like this
| Current | New |
|---|---|
| Porchlight · Neighborhood Board | (delete, see header §4.1) |
| Live | Connected · {n} posts |
| Offline / Simulated offline | No signal · saving on this phone / No signal (simulated) |
| Simulate no signal: Off | Demo: simulate no signal (off) |
| Neighbor: Dana on Birch | Posting as Dana on Birch · change |
| Sorted urgent first | (delete) |
| Critical only | Critical |
| Need / Offer / Info tags | Needs / Can give / Update (kind line) |
| Critical / High / Normal tags | CRITICAL / TODAY / (NEED, OFFER, UPDATE) margin words |
| Matched tag | "Possible match: …" line |
| On device / Cloud / Waiting for AI tags | footnote provenance (§4.3) |
| Offline AI not downloaded (on cards) | (delete from cards) |
| Queued offline — structured in cloud on reconnect | saved offline, sorted in the cloud later |
| Not synced yet — saved on this device | not sent yet, no signal |
| Synced to board | (nothing; the flag just disappears) |
| Synced raw note — awaiting cloud structuring | waiting to be sorted |
| Unstructured note | Note |
| Location: Elm Rd / People: 1 | (street becomes the group heading; people go on the kind line) |
| Structure and review | Sort and review |
| Save offline · Waiting for AI / Save offline note | Save note |
| Structuring on your device… / in the cloud… | Sorting on this phone… / Sorting in the cloud… |
| Confirm and post | Post to Elm Valley |
| Posting… | Posting… |
| AI path: Cloud (On-device AI unavailable) | Will be sorted in the cloud. |
| Turning your note into structured cards so neighbors can scan it fast. | (delete) |
| Share a need, a spare resource, or a road or power update with neighbors nearby. | Write it however you like. Include the street. … |
| No posts yet. Be the first to check in. | Nothing posted on Elm Valley yet |
| No matching cards / No cards match this filter right now. | No {filter} posts right now. |
| Could not load this board | Couldn't load this board. Check your connection, then try again. |
| Could not post cards. Please check your connection. | Couldn't post. Your note is saved on this phone. Try again. |
| Could not save note locally. Please try again. | Couldn't save your note on this phone. Try again. |
| Write a short note before posting. | Write a few words first. |
| Welcome to Porchlight | Before you post |
| What should neighbors call you? | Your name on the board |
| Download offline AI so Porchlight works with no signal | Works without signal |
| Continue to board | Go to the board |
| Please enter a name neighbors can recognize. | Add a name so neighbors know who posted. |
| AI & Sync details | How this was processed |
| Original neighbor note | What they wrote |
| Structured details | (delete heading, fields shown in the top section) |
| Engine / Routing reason / Latency / Fallback reason / Sync state / Model | Sorted by / Why / Time / Fallback / Sync / Model |
| Offline AI ready… / unavailable… / downloading… (status panel) | see §4.6 |
| You're offline. Posts are saved… | see §4.8 |
| Signal simulation active (offline)… | see §4.8 (same banner, add "(simulated)") |

**Route reasons in "Why"** (map `routeCode` in a display helper, don't edit the router):
- `on_device_ready` → On-device model was ready
- `long_note` → Long note, sent to the cloud
- `language` → Language the on-device model doesn't support yet
- `on_device_unavailable` → Offline sorting isn't set up on this device
- `on_device_downloading` → Offline sorting was still downloading
- `on_device_unsupported` → This browser can't sort on-device
- `offline_queued` / `simulated_offline_queued` → No signal and no offline sorting, so it was saved and sorted later
- `simulated_offline_device` → No signal (simulated), so it was sorted on this phone
- `cloud_retry_invalid_output` → Phone's answer didn't check out, so we asked the cloud
- `cloud_error_queued` → Cloud didn't respond, so it was saved and retried later

Voice rules for any new copy: sentence case, contractions, no "please", no "successfully", no exclamation marks, no em dashes (use commas or periods), and no "AI" in resident-facing text except in the processing details.

## 7. Seed data for screenshots
Make sure the demo board has realistic variety so screenshots show the grouping. If a seed helper exists, extend it. If not, add `web/scripts/seed-demo.ts`, run with `npx tsx` and using the client SDK with the same anonymous auth, writing to `boards/elm-valley`. It should contain:
- Elm Rd: critical medical need (insulin, Mrs. Lopez), normal info (power line down near no. 30)
- Oak St: power offer (generator at no. 14, Dana), food offer (casseroles for 10, Ruth)
- Cedar Ln: high water need (2 families, 7 people, Ray), high transport info (tree blocking road)
- Birch Ct: shelter offer (spare room, 2 people)
- No street given: one pending raw note "anyone have a phone charger that works without power" (`aiSource: pending`)

Mix `aiSource` values (about 60% on-device with realistic latencies of 3.1 to 5.2 s, and the rest cloud, one of them `cloud_retry_invalid_output`). Mark the Lopez need as `matched` with the Oak St generator. Don't delete existing data. Write the script so it's idempotent, using fixed doc IDs prefixed `seed-`.

## 8. Verify before you report
1. `npx tsc -b`, `npx vite build` and `npx vitest run` pass (old tests plus the new `display.test.ts`).
2. Run the app (`.claude/launch.json` → `web`) and take screenshots with the browser pane at:
   - 375×812 light, 375×812 dark, 1280×800 light, 1280×800 dark
   - the board, the compose sheet (step 1 and review), the notice detail with "How this was processed" open, first-run, and the offline state (`?demo=1`, toggle on)
3. Go through this list and fix anything that fails:
   - Any icon, emoji, pill, rounded card, shadow, serif or uppercase eyebrow? → remove it
   - Is the summary text the most prominent thing on every row? → it must be
   - Does any resident-facing text mention "AI", "structured", "cloud active", "synced", "queued"? → reword it (except in "How this was processed")
   - Do street groups make sense for the seed data (Lopez under Elm Rd, generator under Oak St)?
   - No horizontal scroll at 360px. Every tap target is ≥ 48px.
   - Does it look like a product a city or the Red Cross would ship, not a template? If any part looks generic, simplify it further.
4. Ask the user to look at it in their real Chrome at http://localhost:5173 (on-device sorting only works there) and to post the Lopez/generator note once.

## 9. Report back
A short summary for the user covering:
- what changed (with the screenshot list)
- any token or contrast adjustments you made
- anything you couldn't verify
- any behavior you had to touch, and why

Don't commit.
