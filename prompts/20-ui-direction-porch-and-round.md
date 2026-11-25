# UI Direction: Porch & Round

A unified interface specification for Porchlight—bringing together posting, reading, physical hazards, deadlines, offline handoff, walking rounds, and coordinator verification under one coherent system without breaking the porch aesthetic.

---

## 1. Diagnosis

Porchlight's technical layers arrived faster than its shell. As a result, seven distinct capabilities currently surface as seven separate doors:

- `web/src/components/AppHeader.tsx` places `"Share by QR or sound"` and `"Confidence"` as top-right header links beside `"Boards"`.
- `web/src/App.tsx` mounts standalone `CalibrationPanel`, `ZeroRadioModal`, and `WalkingRoundSheet` modals, and threads `onOpenWalkingRound` across `BoardView`, `NoticeSheet`, and `CardDetail`.
- `ios/Porchlight/Views/BoardScreen.swift` manages separate sheets for `RelayScreen`, `ZeroRadioShareSheet`, `WalkingRoundSheet`, `CalibrationSheet`, and `DemoSheet`.

Neighbors under stress do not think in technical subsystems (*"conformal calibration"*, *"Multipeer relay"*, *"acoustic modem"*, *"LT fountain QR"*, *"DTN orienteering"*). They think in physical actions.

**Porch & Round** preserves every pillar of `design/porch/NOTES.md` (the night map, warm paper sheet, Atkinson Hyperlegible Next, and amber strictly meaning *"ran on this device"*) and reorganizes the entire application around **three human verbs plus one coordinator view**:

| Surface | Human Verb | What It Unifies |
|---|---|---|
| **Tell** | Post a note | Compose flow, photo reading, watch-it-sort, conformal hand-off mid-sort, and quote-grounded deadline/road/supply extraction |
| **Look** | Read the map & board | Night map with cartographic hazards and cut-off islands, the Clock Strip, street-grouped rows, card detail, and Chain of hands |
| **Carry** | Walk the neighborhood | Walking round planner **and** every physical way of passing the board on foot: nearby phones, by sound, and by picture |
| **Ledger** | Check the record *(coordinators)* | Situation brief, suggested matches and supply chains, second-look table + risk–coverage line, cut-off places & single bridges, and optional technical details |

The guiding metaphor is **the lamplighter's or rural postman's round**: one person walking the streets with a clipboard, checking clocks, stepping past downed wires, and handing notices door to door.

---

## 2. Real-World Craft References

Every visual decision in Porch & Round traces to physical cartography, disaster coordination, and information design—never to software marketing trends:

1. **Eduard Imhof, *Cartographic Relief Presentation* & Swiss topographic maps:** Quiet hierarchy, restrained contrast, and street labels that sit naturally inside the geometry of the land.
2. **Ordnance Survey Explorer map legend conventions:** Footpaths, fords, and impassable road closures drawn crisply with dashes, perpendicular cut ticks, and diagonal hatching rather than glow or icons.
3. **E.J. Marey's 1885 Paris–Lyon graphical train timetable:** Time plotted cleanly along one axis with direct, legible callouts—the structural source for the **Clock Strip**.
4. **Massimo Vignelli's 1972 NYC subway diagram:** Clean continuous route lines paired with flat numbered square stops—the source for **Your round**.
5. **Royal Mail and postal "delivery walk" sequence cards:** An ordered street-by-street itinerary built to be read at a glance while walking.
6. **WWII ARP warden's post incident maps & logboards:** High-stakes neighborhood status pinned to exact street blocks and hand-offs.
7. **Edward Tufte:** Sparklines, ruthless data-ink ratio, and zero chartjunk (no grid boxes, labelled endpoints) for the **Ledger** risk–coverage plot.
8. **Braille Institute Atkinson Hyperlegible Next:** Maximum character distinction for older readers and low-vision residents reading under stress.

---

## 3. Anti-Slop Rules (Hard Bans)

### Visual Bans
- **No gradients, glassmorphism, purple, or neon.**
- **No sparkle/magic icons, "AI" badges, glow, radial blurs, or halos.**
- **No confetti, emoji, or decorative icons** anywhere in primary or secondary views.
- **No pill chips, card-in-card drop shadows, KPI tile dashboards, chatbot bubbles, skeleton shimmer, or decorative illustrations.**
- **No skeuomorphic paper textures.** Paper (`--paper`, `--paper-2`) is a crisp flat color.
- **No new hues** beyond the existing palette in `web/src/styles/tokens.css` and `ios/Porchlight/Theme/PorchlightTheme.swift`.
- **One typeface only:** `Atkinson Hyperlegible Next`. Use `font-feature-settings: "tnum"` (tabular numerals) for all counts, times, distances, and timers. Never introduce monospace fonts.

### Copy Bans
The following words are **banned** from primary UI (Tell, Look, Carry, and top-level Ledger):
- `"AI"` (alone or as a badge)
- `"smart"`
- `"magic"`
- `"sync"` / `"synced"` (prefer `"handed over"`, `"updated"`, `"up to date"`)
- `"conformal"`
- `"DTN"`
- `"fountain"`
- `"Ed25519"`
- `"calibration"`

These technical terms may appear **only** inside **Ledger → Technical details** (collapsed behind a plain disclosure button for judges, auditors, and engineers).

---

## 4. Information Architecture

### Mobile (`390×844` Web & iOS `BoardScreen`)
1. **Top — Night Map:** Full-bleed dark map canvas with the board place line, headline sentence (including tappable Tarjan island clauses), optional **Clock Strip** beneath the headline when at least one verified deadline exists, and the collapsed **"Key"** toggle at bottom-left.
2. **Middle — Paper Sheet:** Rounded `26px` top sheet holding the street-grouped board rows (`All`, `Needs`, `Can share`, `Updates`, `Urgent` horizontal tabs with `2px` ink underline).
3. **Bottom Dock:**
   - Primary button (`56px` height, `16px` radius, `--ink` fill): **"Post a note · works without signal"**
   - Secondary button beside it (`56px` height, `16px` radius, `1.5px` `--rule` border): **"Carry {N}"** (where `{N}` is the number of active open notices you would carry on foot).
4. **Board Menu (tapping the board name in the map header):** Opens a compact paper action sheet with four plain rows:
   - **Boards** (switch or create neighborhood board)
   - **Ledger** (coordinator record & second-look data)
   - **Your name** (display identity)
   - **Theme** (Light / Dark / System)
   - *Removed from `AppHeader.tsx` & `BoardScreen.swift`:* Separate `"Share by QR or sound"`, `"Confidence"`, `Relay`, `ZeroRadio`, and `WalkingRound` buttons. All transport + routing live inside **Carry**; all review/calibration metrics live inside **Ledger**.

### Desktop Web (`≥ 960px`)
- **Two-column layout** preserving `design/porch/NOTES.md`:
  - **Left (flexible width):** Night map, headline, Clock Strip, Key legend, and drawn walking round route.
  - **Right (`420px` paper rail):** Holds the board list by default, **or** switches cleanly to **Carry** as a right-column paper sheet (so the volunteer still sees the walking route and stops updating live on the map beside it!).
- **Ledger:** Opens as a full-height ruled paper panel over the right column (or wide centered sheet when inspecting the situation brief & Tufte curve).

### iOS (`BoardScreen.swift`)
- Mirrors the mobile Web IA identically: Night map + headline + Clock Strip at top, paper sheet below, bottom dock containing `"Post a note · works without signal"` + `"Carry {N}"`, and board-name tap opening the Board menu (`Boards`, `Ledger`, `Your name`, `Demo / Diagnostics`).

---

## 5. Map Headline Sentence

Rendered directly on the dark header gradient over the night map (`32px / 1.12`, weight `600` for headline, `14.5px` tally below):

> **12 porches lit tonight.**
> **3 need help now.** 4 neighbors can share. **Elm Rd cut off at the creek.**

- Any Tarjan isolated island (`isolatedIslands`) appends a clause in `--map-crit` (`#ff6b3d` on dark).
- Each island clause is a **tappable button** (`>= 44px` hit height) that pans/focuses the map onto that island and filters or scrolls to its trapped notices.
- Cap at **two** named island clauses; if more exist, append **", and {k} more places cut off"**.

---

## 6. Cartographic Map Conventions (Zero Glow)

All geometry uses crisp crisp-edged SVG/SwiftUI vector paths—no blurred halos, radial glows, or drop shadows.

| Situation | Drawing Specification |
|---|---|
| **Impassable road** (`impassable_all`) | Replace/overlay affected road segment with a `4px` `--map-hazard` dashed line (`stroke-dasharray: 6 5`) and **perpendicular `10px` cut bars** at both severed ends |
| **Foot only** (`vehicle_only`) | Road keeps its `--road` (`#181d24`) fill, overlaid with a `1.5px` dotted centerline (`1 4`) in `--map-foot` and the small street-aligned label **`foot only`** |
| **Live wire** (`live_wire_avoid`) | A sharp sawtooth/zigzag stroke (`1.8px`) in `--map-hazard` crossing the road, surrounded by a `25 m` **"keep clear"** band filled with 45° diagonal hatching (`1px` lines at `50%` opacity `--map-hazard`) |
| **Cut-off island** (Tarjan component) | Houses inside the disconnected component receive a diagonal hatch pattern overlay (`--map-hatch`, `35%` opacity `--map-crit`) and a plain label **`Cut off · 9 homes`** |
| **Walking round** (`Your round`) | `2px` dashed `--map-round` (`--map-text`, `5 4`) route along passable edges with crisp small chevron/direction ticks every `60 m`. Stops render as flat paper squares (`18×18px`, `--paper` fill, `1.5px` `--night` stroke, `<= 3px` corner radius, zero shadow) containing `--ink` tabular numerals (`1`, `2`, `3`…) |
| **Stale street** (no peer update) | Existing street label rendered in italic `--map-stale` (`--map-label`) with the suffix **`· no word 9h`** |
| **Lit porch / critical / offer** | Unchanged from `design/porch/NOTES.md` (solid `--lamp`, solid `--fire`, `--night` with `--share` outline) |

### Map Key (Printed Legend)
- Positioned at bottom-left of the visible map above the sheet edge.
- Default state: collapsed to a crisp `44px`-tall hit target reading **`Key`** (`--map-btn-bg` `#0c0f13` with `1px` `--house-edge` border, `13px` weight `600`).
- Expanded state: compact dark card (`--map-night`, `1px` `--house-edge` border, radius `12px`, zero shadow) showing actual mini-samples (not emoji) for:
  - Lit amber square → `Asking for help`
  - Lit fire square → `Needs help now`
  - Share outline → `Can share`
  - Red dash with end bars → `Road closed`
  - Zigzag + hatch → `Keep clear (wire)`
  - Dotted center → `Foot only`
  - Numbered square → `Walking stop`

### Map CSS Tokens (Mapped Strictly onto Existing Palette)
Add to `web/src/styles/tokens.css` and `PorchlightColor` in Swift without introducing any new hue:
```css
--map-hazard: var(--map-crit);
--map-hatch: rgb(255 107 61 / .35);
--map-wire-band: rgb(255 107 61 / .50);
--map-foot: var(--map-text-2);
--map-round: var(--map-text);
--map-stale: var(--map-label);
```

---

## 7. The Clock Strip (Marey Graphical Timetable)

Sits directly inside the night map header beneath the headline tally whenever **at least one** card on the board has a verified `deadline` (`card.deadline != null`). Hidden completely when none exist.

- **Height:** `56px` fixed band spanning the `24px` side gutters.
- **Horizontal axis:** Linear timeline from **`Now`** (`x = 44px`, leaving left gutter for overdue items) to **`+12h`** (`right edge`), with quiet `4px` tick marks every `2h` (`2h`, `4h`, `6h`, `8h`, `10h`, `12h`) in `--map-label` (`10px`, tabular figures).
- **Verified deadline ticks:** Each card with a verified deadline draws a `1.5px` vertical rule (`14px` tall) in `--map-text` (or `--map-crit` if under `2h` remaining) and a short label (`resource · street`, e.g., **`oxygen · Elm Rd`**).
- **Collision handling:** Labels stagger cleanly across **two horizontal rows** (`y = 14px` and `y = 32px`). If more than 2 ticks cluster within `24px`, show the most urgent label and append `+1` in `--map-text-2`.
- **Overdue items:** Stack to the left of the `Now` axis rule in `--map-crit` labelled **`past`** (e.g. `insulin · past`).
- **Interaction & Honesty:**
  - Tapping any tick selects that card on the map and opens its row/detail (`>= 44px` tap target around each tick).
  - **No continuous animation:** Re-renders deterministically once per minute (and immediately on card updates).
  - **Strict honesty:** Never plot a card without a verified verbatim `card.deadline`.

---

## 8. Board Rows & Card Detail (`Look`)

### Board Rows (Respecting `NOTES.md` Three-Thing Rule)
Every row keeps:
1. Urgency word (`Needs help now`, `Needs help today`, `Needs`, `Can share`, `Update`) + place & relative time
2. Neighbor's own words (`19px / 1.3`, largest text in the row)
3. **At most one extra footnote line**, chosen strictly by this priority order:
   1. **Clock:** `~1h 15m left · oxygen tank` (`--critical` when `< 2h` or overdue, `--ink-2` otherwise)
   2. **Road hazard:** `Foot only past here` (or `Road closed here` / `Keep clear · live wire` in `--critical`)
   3. **Second look:** `Phone unsure · asked the cloud` (`--cloud-ink`) if `deferredFromOnDevice`, or `Marked for a second look` (`--lamp-ink`) if `needsSecondCheck` without a completed review, or existing cloud second-opinion quote line
   4. **Existing footnotes:** `Not sent yet…`, `Reported by N neighbors`, `Copied from a paper note…`, or author + provenance

*(Every row still carries its `3px` left `--lamp-edge` bar strictly and only when sorted on a phone.)*

### Card Detail — Ruled Field Form + Chain of Hands
Replaces scattered detail metadata with a calm, scannable vertical ledger separated by `1px` `--rule` hairlines (`--ink` `1.5px` section headers, `15px` semibold):

1. **Their words:** Full `rawText` at `22px / 1.42` with verified quotes subtly marked (`--lamp-mark` or `--cloud-mark`).
2. **What this phone read:** Clean 2-column key-value list (`Kind`, `Category`, `Urgency`, `People`, `Street`), each displaying the verbatim quote that justified it.
3. **Clock** *(if present)*: Stated countdown (`~1h 15m left · oxygen tank`) beside the exact quote (`"3 hours of battery left"`).
4. **Road** *(if hazard present)*: Passability (`Foot only` / `Road closed` / `Keep clear`) beside its verbatim quote (`"passable only on foot"`).
5. **Chain of hands:** Vertical chronological timeline using plain lines (`|` / rule connector) and `Atkinson` text—unifying Porch Relay, Acoustic Sound, Optical QR, Compute Lending, and Ed25519 verification into **one human story**:
   - Example:
     - `Written on Ana’s phone · 2:10 pm · signed & checked`
     - `Handed over by sound at the church · 2:28 pm`
     - `Sorted on Sam’s laptop · 2:29 pm · signed & checked`
     - `Reached the cloud · 3:42 pm`
   - If any signature check fails, display explicitly in `--critical`: `Signature check did not match — treat with caution`.
6. **Second look** *(if reviewed)*: Existing blind cloud comparison with verbatim quote and `Accept` / `Dismiss` buttons.
7. **Actions:** `Mark matched` / `Mark resolved` + secondary button **`Add to my round`** (pins the card into the volunteer's Carry round).

---

## 9. Tell (`ComposeFlow` & `ComposeSheet`)

Preserves the exact watch-it-sort experience of `design/porch/compose.html` while integrating conformal risk and physics grounding:

1. **Conformal Hand-Off Online:**
   - The `2px` progress track starts sweeping in `--lamp-edge` (`Sorting on this phone`).
   - If the phone computes $s(x, \hat{y}) > \hat{\lambda}_t$ and defers online (`conformal_deferral`), the track smoothly crossfades (`300ms` `--view-ease`, instant under `prefers-reduced-motion`) from amber to slate (`--cloud-ink`), updating the line above it to: **`This phone wasn’t sure — asking the cloud`**.
2. **Conformal Flag Offline:**
   - When offline and $s(x, \hat{y}) > \hat{\lambda}_t$, the note still lands immediately on the phone with the calm disclosure: **`Posted from this phone. Marked for a second look.`**
3. **Landed Extraction Lines:**
   - Below each drafted card, show at most two extra grounded confirmation lines when extracted, each paired with its highlight-drawn verbatim quote:
     - `Road · foot only — "passable only on foot"`
     - `Clock · about 3 hours — "has 3 hours left"`
     - `Can share · up to 3 fridges — "power 3 fridges"`

---

## 10. The Carry Sheet (`Your round` + `Hand it over`)

One paper sheet accessed from the bottom dock (`Carry {N}`). Ordered strictly by what a walking volunteer does:

### Section 1 — Your round
- **Time budget:** Underlined horizontal text tabs (`15 min` · `20 min` · `30 min` · `45 min`) — matching the board's tab underline style (zero pills).
- **Mode toggle:** Two plain underlined options: **`Supplies and check-ins`** · **`Supplies only`**.
- **Summary line:** Tabular readout e.g. **`1,340 m · 24 min round · Avoids downed wire on Park St`**.
- **Vignelli Stop List:** Numbered flat squares (`1`, `2`, `3` matching the map markers) with `1px` `--rule` dividers:
  - `1  Pick up extension cord · 14 Oak St`
  - `2  Deliver to Mrs. Lopez · 100 Whitson Ave · ~1h 15m left`
  - `3  Walk Bee Tree Rd · no word 9h`
  - `4  Return to Church Hub`
- On desktop (and iOS map preview), changing the budget updates the dashed route live on the Night Map.

### Section 2 — Hand it over
Three clean rows, each carrying a single-sentence *"when to use"* cue (no technical jargon):
1. **Phones nearby** — *"Same street, iPhone or iPad. Starts on its own."* (wraps existing `RelayService` peer status & `Swapped N notices`)
2. **By sound** — *"Works across a room or through a walkie-talkie."* (opens Acoustic send/receive sub-view inside the same sheet)
3. **By picture** — *"Any phone or laptop with a camera."* (opens LT Optical QR show/scan sub-view inside the same sheet)

Inside any sub-view:
- **Progress:** `2px` hairline progress rule + tabular plain-language status (e.g., `Listening… heard start tone · reading 48 of 72 parts` or `Scanned 11 of 14 parts`).
- **Quiet audio toggle (Sound):** `Walkie-talkie safe` (default) / `Across a table` (fast).
- **Success:** `Handed over 14 notices · all signatures checked` (`--share-ink`).
- **Recoverable Failure:** Explicit human instruction (e.g., `Too much noise to finish cleanly. Move closer to the speaker and try once more.` — never raw stack traces or hex).

### Section 3 — What you’re carrying
A compact ruled summary at the bottom of the Carry sheet:
- `{N} open notices ready to carry`
- `Second-look rules from Nov 24` *(when `CalibrationProfileDoc` is loaded)*
- `Streets waiting to hear back: Bee Tree Rd (9h), Old Toll Rd (6h)`

---

## 11. Ledger (Coordinator View)

Opened from the Board menu (`Ledger`), replacing the standalone `Confidence` modal and folding in `SituationBriefPanel`:

1. **Situation brief:** Existing `ONLY_IN_CLOUD` headline, summary, and quoted match proposals with `Accept match` actions.
2. **Suggested supply chains:** Multi-stop matches discovered on the graph (e.g., Dana's generator + Bob's cord → Mrs. Lopez's insulin) with verbatim quotes and tap-to-accept.
3. **Second look:**
   - Per-engine table (`This phone — Apple Foundation Models` / `This browser — Gemini Nano`): Safety bar, Checked notes, Kept on phone %, Empirical missed-urgent rate, Urgent recall %.
   - **Tufte Risk–Coverage Line:** A single hairline SVG (`2px` stroke, `--ink`), **zero enclosing box, zero gridlines, zero legend box**, showing only direct labelled endpoints (`Strict 2%` → `Loose 15%`) and the active threshold dot (`--lamp-edge`).
   - Under 10 checked notes, shows an honest warm-up note: `Using initial safety bar until 10 notes are double-checked (4 of 10 done).`
   - Lists up to 3 learned blind-spot lessons in plain English.
4. **Cut-off places & single bridges:** Lists active Tarjan isolated islands and critical bridges (`If Bee Tree Rd bridge closes, 22 homes are cut off`).
5. **Technical details (collapsed disclosure):** Plain button `Show technical details` revealing exact `modelVersion`, $\hat{\lambda}_t$ float, $\alpha$, non-conformity breakdown weights, and Ed25519 signature status for auditors and judges.

---

## 12. Motion Budget

Keep every motion defined in `design/porch/NOTES.md` (`cubic-bezier(.2, .8, .2, 1)`, sheet `0.45s`, quote highlight draw `0.7s`, card rise `0.45s`). Add **only three** new motions:
1. **Conformal hand-off color crossfade:** `300ms` transition of the `2px` sorting bar from `--lamp-edge` to `--cloud-ink`.
2. **Walking round draw:** `stroke-dashoffset` draw-in over `600ms` once when a new round is generated.
3. **Carry progress rule:** Deterministic width fill (`180ms` ease) for QR droplet / acoustic byte progress.

Under `prefers-reduced-motion: reduce` (Web) and Accessibility Reduce Motion (iOS), all three collapse to instant state changes.

---

## 13. Terminology Glossary

| Underlying System Concept | User-Facing Word in Porch & Round |
|---|---|
| Relay + Acoustic + LT-QR + Orienteering hub | **Carry** |
| Orienteering walking route | **Your round** |
| Data exchange options | **Hand it over** (`Phones nearby` · `By sound` · `By picture`) |
| Conformal Risk Control / uncertainty flag | **Second look** |
| Calibration panel + Coordinator brief | **Ledger** |
| Tarjan disconnected component | **Cut off** |
| `vehicle_only` hazard | **Foot only** |
| `live_wire_avoid` hazard | **Keep clear** |
| Verified `deadline` | **Clock** |
| Multi-hop Ed25519 provenance | **Chain of hands** |

---

## 14. Screen Inventory for Implementers

Implementers must verify every state across **Web Mobile (`390×844`)**, **Web Desktop (`1440×900`)**, **Light + Dark modes**, and **iOS SwiftUI**:
1. **Home (Map + Sheet):** Headline + island clause, Clock Strip (hidden when 0 deadlines, staggered when 1+, overdue left of `Now`), map hazards (`impassable_all`, `vehicle_only`, `live_wire_avoid`), cut-off island hatch, stale street label, expanded & collapsed `Key`, 4 row footnote variants, bottom dock (`Post a note` + `Carry {N}`).
2. **Card Detail:** Ruled form with `Their words`, `What this phone read`, `Clock`, `Road`, `Chain of hands`, `Second look`, `Actions`.
3. **Tell (Compose):** Typed, `Sorting on this phone`, online conformal hand-off (`amber -> slate`), offline flagged post, landed with grounded Road/Clock/Share extraction quotes.
4. **Carry:** `Your round` (15/20/30/45 min, mode switch, Vignelli stop list, drawn map route), `Hand it over` (`Phones nearby`, `By sound` idle/listening/sending/error/verified, `By picture` show/scan/verified), `What you're carrying`.
5. **Ledger:** Brief, supply chains, Second look table + Tufte sparkline + warm-up message, cut-off places & single bridges, collapsed `Technical details`.
6. **Board Menu, First Run, Empty, and Error States:** Board switcher, theme selector, empty board (`No notices yet — post one without signal`), and clear plain-English error recovery states.
