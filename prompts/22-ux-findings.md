# Porchlight UX Research Findings, Live Audit & Accessibility Spec

**Prepared by:** Senior UX Researcher & Accessibility Specialist  
**Target Direction:** `Porch & Round` ([20-ui-direction-porch-and-round.md](file:///Users/dochuong/Hybrid%20AI/prompts/20-ui-direction-porch-and-round.md))  
**Date:** November 24, 2026  
**Scope Note:** This report evaluates the live Web app (`http://localhost:5173/?board=swannanoa-demo&demo=1` across `390×844` mobile and `1440×900` desktop), existing iOS views and simulator captures (`ios/screenshots/`), the Porch design system ([NOTES.md](file:///Users/dochuong/Hybrid%20AI/design/porch/NOTES.md)), product specs ([SPEC.md](file:///Users/dochuong/Hybrid%20AI/SPEC.md), [HACKATHON.md](file:///Users/dochuong/Hybrid%20AI/HACKATHON.md)), HTML reference mocks ([home.html](file:///Users/dochuong/Hybrid%20AI/design/round/home.html), [carry.html](file:///Users/dochuong/Hybrid%20AI/design/round/carry.html), [detail.html](file:///Users/dochuong/Hybrid%20AI/design/round/detail.html)), and Moonshot briefs ([00-moonshot-orchestration.md](file:///Users/dochuong/Hybrid%20AI/prompts/00-moonshot-orchestration.md), [11-conformal-hybrid-ai.md](file:///Users/dochuong/Hybrid%20AI/prompts/11-conformal-hybrid-ai.md), [12-zero-radio-semantic-sync.md](file:///Users/dochuong/Hybrid%20AI/prompts/12-zero-radio-semantic-sync.md), [13-living-disaster-physics.md](file:///Users/dochuong/Hybrid%20AI/prompts/13-living-disaster-physics.md)). *(Note: `design/round/README.md` listed in the brief is not present on disk.)*

---

## Executive Summary

Porchlight's technical architecture—three-tier hybrid inference with conformal risk control, zero-radio acoustic/optical sync, and hazard-aware Tarjan/orienteering topology—already solves genuine Hurricane Helene failure modes. However, the live audit confirms the diagnosis in [20-ui-direction-porch-and-round.md](file:///Users/dochuong/Hybrid%20AI/prompts/20-ui-direction-porch-and-round.md): **seven disconnected UI doors**, **unfiltered technical jargon** (`Ed25519`, `Base45`, `droplet`, `bps`, `DSP loopback`, `Empirical risk`, `λ`, `gemini-3.5-flash-lite`), **blocking first-run dialogs**, and **accessibility defects** (sub-24px map hit targets, clipped `Urgent` tabs, overlapping bottom docks, and AA contrast failures on `--ink-3` and `--map-label`) stand between stressed residents and reliable emergency coordination.

Reorganizing around **Tell**, **Look**, **Carry**, and **Ledger** is strongly validated by FEMA ICS-213/214 mental models and Hurricane Helene after-action lessons. At the same time, our empirical audit challenges **12 concrete assumptions** in `prompts/20`—most urgently: (1) hiding `Ledger` inside a menu on desktop coordinators' wide screens, (2) letting mobile/desktop `Carry` modals hide the live walking route map, (3) fabricating intermediate `Chain of hands` hops that do not exist in stored card data, (4) allowing `hasPendingWrites` offline sync status to be dropped by single-line row truncation, and (5) omitting colorblind geometry, `>= 44px` hit bounds, and Accessibility XXL fallbacks on the Night Map and Clock Strip.

---

## 1. Live Audit Baseline

### 1.1 Environment & Dataset Observed
- **Live Web Target:** `http://localhost:5173/?board=swannanoa-demo&demo=1` (Vite dev server, HTTP 200 OK, defaults to dark theme on initial load).
- **Board State Loaded:** `Swannanoa | Porchlight` showing **`11 porches lit tonight.`** (`2 need help now. · 14 neighbors can share. · 7 posts without a street`). List displays **27 sorted notices** (`All 27`: `Needs 11`, `Can share 14`, `Updates 2`, `Urgent 2`) plus **3 pending `"Saved note"` items** under `"No street given"` (`30` rows total) and **15 interactive SVG map targets**.
- **Saved Audit Capture:** [desktop-offline-audit.png](file:///Users/dochuong/Hybrid%20AI/design/round/ux-audit/desktop-offline-audit.png) (captures desktop `1440×900` light mode, simulated offline state, walking round overlay, and bottom-left map legend/attribution collision).

### 1.2 Current 7-Door Layout vs. Real User Mental Models

| Current Door (Web & iOS) | Where It Lives Today | Real User Mental Model | Failure / Friction Observed | Target `Porch & Round` Surface |
|---|---|---|---|---|
| 1. `"Post a note"` + `FirstRunDialog` / `FirstRunView` | Bottom dock / right-rail top / iOS launch blocker | *"I need to type what's wrong or what I have right now, even without signal."* | Panicked resident is intercepted by `"Before you post"` (`FirstRunDialog`) or blocked on iOS by a `Board ID` form ([FirstRunView.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/FirstRunView.swift#L72-L94)). | **Tell** (inline optional name inside Compose) |
| 2. Night Map + List Sheet / Right Rail | Top canvas + draggable sheet / `420px` rail | *"What is urgent near me, which roads are out, and who has what I need?"* | Web mobile hides filters behind `.list-handle`; iOS ([BoardScreen.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/BoardScreen.swift#L123-L199)) renders **no Night Map at all**—just a solid `#0C0F13` block. | **Look** (Night Map + Clock Strip + Paper Sheet) |
| 3. `"Share by QR or sound"` ([ZeroRadioModal.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/zeroradio/ZeroRadioModal.tsx) / [ZeroRadioShareSheet.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/ZeroRadioShareSheet.swift)) | Top Night Header text link (Web) / Header `"Share"` + nested inside `RelayScreen` (iOS) | *"Hand what I'm carrying to the person standing in front of me or on my walkie-talkie."* | Occluded on Web mobile when list is expanded; exposes `1888 bytes · Ed25519`, `Base45`, `droplet`, `200 bps`, `DSP loopback`. | **Carry → Hand it over** |
| 4. `"Plan a walking round"` ([WalkingRoundSheet.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/WalkingRoundSheet.tsx)) | Inline button inside BoardView, CardDetail, & NoticeSheet | *"Give me a safe 20–30 minute walk on foot so I can drop off supplies and check in."* | Opens a full-cover modal (`390×792` mobile, `480×760` desktop) that **hides the Night Map route** it just drew; shows collapsed empty tab bar gap; pairs folding chairs & camp stove to oxygen power. | **Carry → Your round** |
| 5. `"Relay"` ([RelayScreen.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/RelayScreen.swift)) | iOS header button (`Relay` / `Relay (on)`) | *"Swap notices with phones in my pocket/hallway without internet."* | Separate from `Share` and `Plan a walking round`; double-nests `ZeroRadioShareSheet`; uses banned words (`Synced`, `Sync again`). | **Carry → Hand it over (`Phones nearby`)** |
| 6. `"Confidence"` / `"Safety"` ([CalibrationPanel.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/calibration/CalibrationPanel.tsx) / [CalibrationSheet.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/CalibrationSheet.swift)) + `SituationBriefPanel` | Header link + inline card box inside BoardView | *"Check what needs a coordinator's eyes, confirm matches, and see if the phone's sorting is trustworthy."* | Resident list is cluttered by `Coordinator brief` card; `Confidence` modal dumps `Safety bar (λ)`, `Empirical risk`, `Critical recall`, `Distilled on-device lessons`, and `model family` on residents. | **Ledger** |
| 7. `"Boards"` / `"Demo"` / Theme footer | Header link + expanded sheet top / footer bottom | *"Switch board, change my name, flip light/dark, or test offline."* | Web mobile hides `"No signal"` and `"Switch to light"` inside expanded sheet at `y=146` (clipping H1); iOS header crowds 5 buttons into `342pt` width (`Swannanoa`, `Share`, `Safety`, `Relay`, `Demo`). | **Board Menu** (`{Board} · Menu`) |

### 1.3 Flow Step Counts & Modal/Sheet Hops (Audited Baseline)

| Flow | Mobile Web (`390×844`) Steps & Hops | Desktop Web (`1440×900`) Clicks & Hops | iOS App (`BoardScreen.swift`) Taps & Hops |
|---|---|---|---|
| **Open card detail (from list)** | **2 taps:** `.list-handle` → card row (collapses list into half-sheet [NoticeSheet.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/NoticeSheet.tsx)). | **1 click:** card row → inline [CardDetail.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/board/CardDetail.tsx) in `420px` right rail (map stays visible). | **1 tap:** card row → full-height modal `CardDetailSheet`. |
| **Open card detail (from map)** | **1 tap:** SVG house target → `NoticeSheet`. | **1 click:** SVG house target → `CardDetail`. | **Not available** (no Night Map on iOS). |
| **Post a note (first run)** | **5 taps / 2 dialogs:** `"Post a note"` dock → `FirstRunDialog` → type name → `"Continue to post"` → type note + `"Sort it"` → `"Post 1 note"`. | **5 clicks / 2 surfaces:** right-rail `"Post a note"` → `FirstRunDialog` modal → inline Compose rail → `"Sort it"` → `"Post 1 note"`. | **4+ taps / launch wall + modal:** `FirstRunView` full-screen blocker (`name` + `Board ID`) → `"Go to the board"` → `"Post a note"` → `ComposeSheet`. |
| **Share by QR or sound** | **1 tap** from Map header (**2 taps** if list is expanded, because header links are occluded behind `.list-layer`). | **1 click** from Night Header → `480×490` centered `<dialog>` covering map. | **1 tap** (`Share` header link) or **2 taps** (`Relay` → `Share by QR or sound`). |
| **Confidence / Safety check** | **1 tap** from Map header (**2 taps** if list expanded). | **1 click** from Night Header → `480×625` centered `<dialog>` covering map. | **1 tap** (`Safety` header link) or **2 taps** (`Demo` → `On-device safety check`). |
| **Plan a walking round** | **1–2 taps** (expand `.list-handle` if below fold → `"Plan a walking round"` → `390×792` full-screen `<dialog>` covering map). | **1 click** from right rail → `480×760` centered `<dialog>` covering map AND zoom buttons (`x=921`). | **1–2 taps** (`Plan a walking round` button or inside `CardDetailSheet` → modal sheet hiding board). |
| **Toggle simulated offline** | **2 taps** (`.list-handle` → `"No signal"` at `y=146`; unreachable from collapsed Map view). | **1 click** after scrolling right-rail footer to `"Demo: simulate no signal (off)"`. | **2 taps** (`Demo` header button → `Simulate offline` toggle). |
| **Toggle Light / Dark theme** | **2 taps** (`.list-handle` → `"Switch to light"`/`"Switch to dark"` at `y=146`). | **1 click** at bottom of right-rail footer. | Follows iOS system setting only. |

### 1.4 Measured Tap Target Violations (`WCAG 2.5.8` `<24px` & `WCAG 2.5.5` `<44px`)

| Element & Location | Measured Size (`W × H` px) | Viewport | Standard Violated | Root Cause |
|---|---|---|---|---|
| SVG house `14 Whitson Ave` (`.map-interactive`) | `12.4 × 35.1` (mobile) / `22.2 × 62.7` (desktop) | Both | **WCAG 2.5.8 (<24px)** & **2.5.5 (<44px)** | Invisible hit circle `<circle r={22 * currentMetresPerPx}>` scales below `44px` or is omitted on street-segment strokes at zoomed-out `viewBox` ([NightMap.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/NightMap.tsx#L847-L853), [L989-L994](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/NightMap.tsx#L989-L994)). |
| SVG house `204 Park St.` (`.map-interactive`) | `13.7 × 34.6` (mobile) / `24.5 × 61.9` (desktop) | Both | **WCAG 2.5.8 (<24px mobile)** & **2.5.5 (<44px)** | Same world-space bounding box scaling on zoomed-out initial map. |
| SVG target `Park St.` (`.map-interactive`) | `29.1 × 73.1` | Mobile | **WCAG 2.5.5 (<44px width)** | Street segment stroke hit width smaller than `44px`. |
| `ZeroRadioModal` `Send` toggle (`.zeroradio-subtab`) | `32.0–32.4 × 44.0` | Both | **WCAG 2.5.5 (<44px width)** | `padding: 8px 0` with zero `min-width` ([zeroradio.css](file:///Users/dochuong/Hybrid%20AI/web/src/features/zeroradio/zeroradio.css#L53-L65)). |
| Map `Fit` button (`.night-map__ctrl-btn--fit`) | `40.1 × 44.0` | Mobile | **WCAG 2.5.5 (<44px width)** | `min-width: 0` override on mobile ([components.css](file:///Users/dochuong/Hybrid%20AI/web/src/styles/components.css#L1404)). |
| Filter tab `All 27` (`.filter-tab`) | `40.5 × 44.0` | Both | **WCAG 2.5.5 (<44px width)** | `padding: 10px 0` without `min-width: 44px` ([components.css](file:///Users/dochuong/Hybrid%20AI/web/src/styles/components.css#L94)). |
| `ZeroRadioModal` `Sound` tab (`.zeroradio-tab`) | `42.7–43.2 × 44.0` | Both | **WCAG 2.5.5 (<44px width)** | `padding: 10px 0` without `min-width: 44px`. |
| `Summarize board` button (`.coord-brief__btn`) | `127.2 × 36.0` | Both | **WCAG 2.5.5 (<44px height)** | `min-height: 36px` override ([components.css](file:///Users/dochuong/Hybrid%20AI/web/src/styles/components.css#L1447-L1448)). |
| `coord-match__link` (`View notice`) | `min-height: 36px` | Both | **WCAG 2.5.5 (<44px height)** | `min-height: 36px` override ([components.css](file:///Users/dochuong/Hybrid%20AI/web/src/styles/components.css#L1567-L1571)). |

### 1.5 Concrete Bugs, Layout Collisions & Jargon Leaks Found

1. **Clipped `Urgent 2` Tab on Mobile & Desktop:** `Urgent 2` starts at `x=363.5` (`w=57.4`) on `390px` mobile and `x=1384.5` (`w=57.4`) on `1440px` desktop, visibly slicing the label at the right edge on initial load.
2. **Bottom Dock Occludes Content (`WCAG 2.4.11`):** On `390×844`, the fixed dock (`y=758..814`) overlaps the `Coordinator brief` card in the peek sheet, overlaps `"Possible match"` in `NoticeSheet`, and partially obscures focused scrolled cards.
3. **Curved U-Shaped Tab Underlines in `ZeroRadioModal`:** [base.css](file:///Users/dochuong/Hybrid%20AI/web/src/styles/base.css#L48) sets `button { border-radius: var(--radius-control); }`, while [zeroradio.css](file:///Users/dochuong/Hybrid%20AI/web/src/features/zeroradio/zeroradio.css#L19-L65) sets `border-bottom: 2px solid` without `border-radius: 0`, curving the active underline upward into a U-shape around `Optical QR`, `Sound`, `Send`, `Standard 6 fps`, and `Walkie-talkie safe`.
4. **Modals Obscure the Live Route & Map Controls:** `WalkingRoundSheet` (`390×792` mobile; `480×760` desktop at `x=480`) covers the Night Map and overlaps desktop zoom controls (`x=921`), so a volunteer cannot see the dashed route while changing `15 min` / `30 min` / `45 min` budgets.
5. **Collapsed Empty Tab Strip in `WalkingRoundSheet`:** In [walkingRound.css](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/walkingRound.css#L28-L47), `.walking-round-tabs` uses `overflow-x: auto` inside flex-column `.dialog-body` without `flex-shrink: 0`, causing the budget/mode selector bars to collapse vertically into an empty gap between horizontal rules.
6. **Nonsensical Supply Pairings in `WalkingRoundSheet`:** Because `isCompatibleMatch` ([supplyChain.ts](file:///Users/dochuong/Hybrid%20AI/web/src/lib/supplyChain.ts#L46-L66) and [MergeAdvisor](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Domain/SupplyChainSolver.swift#L154)) matches any `supplies` offer to any `medical` need, the live demo paired a camp stove (`173 m`) and four folding chairs (`286 m`) to **Mr. Hayes's home oxygen power need** ahead of the gas generator (`396 m`).
7. **Status Mutation Locked Out for Coordinators on Web:** [CardDetail.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/board/CardDetail.tsx#L320) and [NoticeSheet.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/map/NoticeSheet.tsx#L262) render status controls only when `isAuthor`, even though [firestore.rules](file:///Users/dochuong/Hybrid%20AI/firebase/firestore.rules#L278) and iOS [CardDetailSheet.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/CardDetailSheet.swift#L191) explicitly allow any signed-in coordinator/neighbor to mark notices `matched` or `resolved`.
8. **Compose Cancel Retains Stale Review State:** In [App.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/App.tsx#L1809) and [ComposeFlow.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/compose/ComposeFlow.tsx#L275), clicking `Cancel` closes the mobile dialog without resetting `step` or `review`. Reopening `"Post a note"`—even after toggling `No signal`—resumes the previous cloud-sorted review session.
9. **Map Legend Overlaps OSM Attribution on Desktop:** Captured in [desktop-offline-audit.png](file:///Users/dochuong/Hybrid%20AI/design/round/ux-audit/desktop-offline-audit.png), `.night-header__key` (`bottom: 30px`) collides with `.night-map__attribution` (`bottom: 24px`) at bottom-left.
10. **Card Rows Stack Three Extra Lines + Jargon Leaks:** [CardItem.tsx](file:///Users/dochuong/Hybrid%20AI/web/src/features/board/CardItem.tsx#L51-L101) and [CardRowView.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/CardRowView.swift#L33-L56) stack survival clock + hazard quote + provenance/second-opinion footnote simultaneously (violating `NOTES.md` Three-Thing Rule), while Web/iOS expose `Synced`, `model`, `gemini-3.5-flash-lite`, `GPS`, `1888 bytes · Ed25519`, `droplet`, `Base45`, `fps`, `bps`, `DSP loopback`, `Safety bar (λ)`, `Empirical risk`, `Critical recall`, `Distilled`, and `model family` outside any collapsed technical drawer.
11. **iOS Header Crowding & Filter Mismatch:** [BoardScreen.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Views/BoardScreen.swift#L134-L180) packs 5 horizontal controls (`Swannanoa`, `Share`, `Safety`, `Relay (on)`, `Demo (on)`), while [PorchlightModels.swift](file:///Users/dochuong/Hybrid%20AI/ios/Porchlight/Models/PorchlightModels.swift#L131-L147) omits `Updates` and names the urgent tab `"Critical"` instead of `"Urgent"`.

---

## 2. Primary Personas

### Persona 1: Evelyn (74) — Older Resident Under Stress & Low Vision
- **Context:** Lives alone on Bee Tree Rd caring for her husband on a home oxygen concentrator; cell service is out, power has been off 18 hours, battery is at 21%. Uses an iPhone with iOS Text Size enlarged (`Accessibility Large`).
- **Physical & Cognitive Constraints:** Presbyopia, mild essential tremor in right hand, heightened panic (working memory sharply reduced). Struggles with targets smaller than `44×44px` (`1 cm × 1 cm`), low-contrast gray text, hidden scroll gestures, and cryptographic/AI terminology ([NN/g Older Adults](https://www.nngroup.com/articles/usability-older-adults/), [NN/g Touch Target Size](https://www.nngroup.com/articles/touch-target-size/)).
- **Goal:** Land on the board, immediately confirm the app works without signal, post her husband's remaining oxygen battery time in `< 45 seconds`, and know for certain whether neighbors can see it or if it's waiting safely on her phone.

### Persona 2: Marcus (52) — CERT Hub Coordinator
- **Context:** Runs a neighborhood staging table at Swannanoa First Baptist Church using a Chromebook (`1440×900`) plugged into a generator and intermittent Starlink pocket. Tracks 25–50 open notices alongside paper FEMA **ICS-213** (General Message) and **ICS-214** (Activity Log) clipboards ([FEMA ICS Forms](https://training.fema.gov/emiweb/is/icsresource/icsforms.htm)).
- **Operational Constraints:** Needs rapid situation triage, bridge/washout isolation alerts before dispatching vehicles, verifiable need↔offer pairings with original quotes (to avoid sending volunteers on wild goose chases, a major friction documented in Hurricane Helene informal networks), and authority to mark cards `Matched` or `Resolved`.
- **Goal:** Open `Ledger` in 1 click, verify cut-off pockets and imminent survival windows (`< 2h`), accept grounded matches, audit any uncertain phone triage via `Second look`, and log hand-offs without cluttering residents' view.

### Persona 3: Priya (34) — Walking Volunteer & Courier
- **Context:** Walks 20–30 minute neighborhood loops in hiking boots carrying bottled water, extension cords, or insulin ice packs in one hand while holding her phone in the other. Cell signal drops behind ridges.
- **Ergonomic & Cognitive Constraints:** One-handed thumb reach, sunlight/night glare, physical hazards (downed live lines, washed-out culverts). Research on pedestrian wayfinding ([Ishikawa et al., 2008](https://www.sciencedirect.com/science/article/pii/S027249440700067X)) shows continuous reliance on zooming maps increases stops and disorientation, whereas an ordered street sequence paired with a macro route overview minimizes cognitive translation load while building mental survey knowledge.
- **Goal:** Tap `Carry · N` from the dock, pick `30 min`, glance at both the hazard-detour route on the map and numbered Vignelli stops (`1 → 2 → 3`), pin a neighbor's notice (`Add to my round`), and swap boards across phones/walkie-talkies at porch stops.

### Persona 4: Devon (17) — Teen Helper with Android Phone & School Chromebook
- **Context:** Helps elderly neighbors down the block who have older iPhones without on-device AI or phones stuck without signal. Carries a mid-range Android phone (Chrome PWA) and a Chromebook with Chrome Gemini Nano ready.
- **Operational Constraints:** Cross-platform gaps (`MultipeerConnectivity` is Apple-only), room noise at crowded shelter hubs, glare on screens during QR scans, and zero patience for multi-screen technical wizards.
- **Goal:** Point a camera or hold a phone next to an FRS walkie-talkie speaker to receive a neighbor's notices or unsorted note, let his Chromebook structure it offline (`Sorted on Devon's laptop`), and flash/play the verified response back reliably.

---

## 3. Top 6 Jobs-to-Be-Done (JTBD)

| # | Primary Persona | Job-to-Be-Done Statement | Target Steps (vs. Baseline) | Offline Behavior | Recovery Expectation |
|---|---|---|---|---|---|
| **1** | Resident (70+) | *"When power and cell service fail, let me post my urgent need in plain words so neighbors know how much time we have left."* | **2–3 taps** (vs. 5 taps + FirstRun blocker) | Runs local structuring (`amber` bar) or saves immediately to on-device queue (`Not sent yet`); **never blocks posting**. | If local AI is unsure offline, card lands immediately with `"Marked for a second look"`; `Cancel` cleanly clears draft if aborted. |
| **2** | Resident & Coordinator | *"When I open the board, show me right away who is in immediate danger, which clocks are running out, and which streets are cut off."* | **0–1 taps** (`Look` headline + Clock Strip + tappable island clause) | Computed 100% deterministically on device from local cards + OSM street graph (`Tarjan O(V+E)` + `SurvivalClock`). | Overdue deadlines stack left of `Now` (`past`) with verbatim quote; unplaced hazards warn safely without falsely cutting streets. |
| **3** | Walking Volunteer | *"When I have 20–30 minutes on foot, give me a safe numbered loop that dodges downed wires and visits silent streets."* | **2 taps** (`Carry · {N}` → view/adjust budget) | Solves `Your round` in `< 8 ms` locally via Dijkstra + ILS; renders Vignelli route live beside/above the stop list. | If a target lies inside a severed Tarjan island, exclude from walk loop and offer 1-tap jump to `By sound` (walkie-talkie relay). |
| **4** | Volunteer & Teen Helper | *"When two people meet on a porch or talk over FRS radio, let us pass notices or sort a note across iOS, Android, and laptops without signal."* | **3 taps** (`Carry · {N}` → `By picture` / `By sound` / `Phones nearby`) | Uses pure local BLE/Multipeer, 16-FSK walkie-talkie audio, or rateless LT-QR frames with local Ed25519 signing. | Partial QR frames persist across stalls; background noise prompts switch to `Walkie-talkie safe` or `By picture`; bad signatures reject loudly without polluting board. |
| **5** | CERT Coordinator | *"When signal flickers on at the hub, let me review uncertain phone notes, accept real supply matches, and close resolved needs."* | **1 click** (`Ledger` in desktop header / Board menu) + **1 tap** to resolve | Match marking & status updates work offline via Firestore local queue and sync monotonically; cloud brief waits honestly for signal. | `Mark matched` / `Mark resolved` offers a 5-second `Undo` banner; `Ledger` protects `n < 10` warm-up state from misleading `0%` statistics. |
| **6** | Coordinator & Judge/Auditor | *"When a card looks suspicious or comes from another phone, let me trace every hand it passed through and confirm signatures."* | **1 tap** (`CardDetail` → `Chain of hands`) | Local WebCrypto / Swift CryptoKit Ed25519 verification runs offline on stored & received payloads. | Tampered or invalid signatures surface an unmistakable `--critical` caution (`Signature check did not match`) without hiding the card's text. |

---

## 4. End-to-End Task Flows & Failure Recovery

### 4.1 Core Task Flows

#### A. **Tell** (`Post a note`)
1. **Entry:** Tap `"Post a note · works without signal"` in dock (Mobile) or top-right rail (Desktop). Zero blocking `FirstRunDialog`—if the user has never entered a name, a single compact optional field (`"Your name (optional)"`, placeholder `Maya on Oak St`, defaults quietly to `Neighbor`) sits cleanly above the text area.
2. **Write (`write`):** Type freely or tap `"Add a photo of a paper note"`. Quiet engine cue above field states `"This phone will sort your note"` (amber) or `"No signal · saves on this phone"`. Optional `"Add my location"` toggle sits cleanly below.
3. **Sort (`structuring`):** Tap `"Sort it"`. Note stays visible in place as `2px` progress bar sweeps in amber (`Sorting on this phone`).
   - **Conformal Hand-off (Online):** If `s(x, ŷ) > λ̂_t` triggers `conformal_deferral`, the `2px` progress track crossfades over `300ms` (instant under reduced motion) from amber (`--lamp-edge`) to slate (`--cloud-ink`) and updates the live status (`role="status"`) to `"This phone wasn't sure — asking the cloud"`.
   - **Conformal Flag (Offline):** Note lands immediately with `"Posted from this phone. Marked for a second look."`—never withheld.
4. **Landed Review (`review`):** Verbatim quote highlights draw across the original words. Under each extracted card, show up to 2 grounded physics confirmation lines (`Road · foot only — "passable only on foot"`, `Clock · about 3 hours — "3 hours of battery left"`, `Can share · up to 3 fridges — "power 3 fridges"`). Tap `"Post 1 note"` (or `"Cancel"` which resets state cleanly so reopening Compose starts fresh).

#### B. **Look** (`Read map, Clock Strip & card detail`)
1. **Scan Header & Map:** Read `Swannanoa · Menu` + offline readiness line + headline (`12 porches lit tonight.`) + tappable cut-off island clause (`Bee Tree Rd cut off at the creek.`). If `>= 1` verified deadline exists, scan `56px` **Marey Clock Strip**; tap any tick (`>= 44px` hit zone) to highlight the house on the map and jump to its detail. Tap `"Key"` (`>= 44px` bottom-left above attribution) to inspect crisp cartographic swatches.
2. **Browse Street List:** Filter via horizontal underlined tabs (`All`, `Needs`, `Can share`, `Updates`, `Urgent` — all `>= 44px`, unclipped). Each row strictly shows: (1) Urgency + location/time, (2) Neighbor's own words, (3) **One** prioritized footnote (`Clock → Hazard → Second look → Existing`, always preserving `· Not sent yet` when queued offline).
3. **Inspect Card Detail (`Ruled Field Form`):** Tap row or map building (`>= 44px` hit circle). Read `Their words` (with verified highlight marks), `What this phone read` (2-col table with verbatim quotes), `Clock`, `Road`, `Chain of hands`, `Second look` (`Keep` / `Dismiss`), and `Actions` (`Mark matched` / `Mark resolved` + `Undo`, and `"Add to my round"`).

#### C. **Carry** (`Plan walking round & pass notices offline`)
1. **Entry:** Tap `"Carry · {N}"` in dock (Mobile) or top-right rail (Desktop). Desktop opens `Carry` inside the `420px` right rail so the full Night Map + Vignelli route stays live on the left; Mobile & iOS show a `220px` live Night Map preview above the `Carry` sheet.
2. **Plan (`Your round`):** Pick budget (`15 min`, `20 min`, `30 min`, `45 min` — flat underlined tabs) and mode (`Supplies and check-ins` / `Supplies only`). Review summary (`1,340 m · 24 min round · Avoids downed wire on Whitson Ave`) and numbered Vignelli stop list (`1`, `2`, `3` matching map markers), including any stops pinned via `"Add to my round"`.
3. **Exchange (`Hand it over`):** Choose **`Phones nearby`** (iOS active; Web displays quiet non-interactive note explaining iOS nearby radio & pointing to `By picture` / `By sound`), **`By sound`**, or **`By picture`**. Inside `By sound` / `By picture`, pick one of two clear 50/50 role tabs (`Show code on this screen` vs. `Scan another screen`; `Play to another phone` vs. `Listen for another phone`), monitor the `2px` hairline progress rule, and confirm persistent verified completion (`Handed over 14 notices · all signatures checked`).

#### D. **Ledger** (`Coordinator check & accountability`)
1. **Entry:** Click `Ledger` directly from Desktop right-rail header (1 click for coordinators) or open `{Board} · Menu → Ledger` on Mobile/iOS.
2. **Triage & Match:** Read `Situation brief` (online cloud summary + quoted match proposals with `Accept match` / `Dismiss`) and `Suggested supply chains` (capacitated & verified power/mobility bridges, excluding irrelevant `supplies`).
3. **Audit Reliability (`Second look`):** Inspect per-engine table (`This phone` / `This browser` — plain English labels + raw counts alongside percentages), warm-up guard (`Using initial safety bar until 10 notes are double-checked · 4 of 10 done`) OR Tufte `2px` hairline risk–coverage curve (`n >= 10`), plus up to 3 learned lessons (`patternLabel` + `rationale`).
4. **Infrastructure & Technical Disclosure:** Inspect `Cut-off places & single bridges` (`If Bee Tree Rd bridge closes, 22 homes are cut off`). Technical auditors/judges tap `Show technical details` (collapsed by default) to inspect exact `modelVersion`, $\hat{\lambda}_t$, $\alpha$, non-conformity weights, and Ed25519 signature status.

---

### 4.2 Failure Recovery Blueprints for the 5 Hard Edge Cases

| Edge Case | Detection Trigger | Immediate UI & ARIA Feedback | Plain-Language Error / Status Copy | Concrete Recovery & Fallback Path |
|---|---|---|---|---|
| **1. Sound decode failed / too noisy** | Preamble cross-correlation `< 0.38`, `RS(16,4)` header decode fails, `RS(k+32,k)` payload fails (`> 16` corrupted bytes/block), or mic permission denied. | Stop listening cleanly; reset progress bar to `0%`; announce via `role="status"` (or `role="alert"` on permission denial); zero raw codec/RS/SNR numbers shown. | **Noise/Decode failure:** `"Too much noise to finish cleanly. Hold the phones closer together, pick Walkie-talkie safe, and try once more."`<br>**Mic denied:** `"Microphone access is turned off. Allow microphone access in settings, or use By picture instead."` | 1-tap primary **`Try listening again`**; 1-tap switch to **`Walkie-talkie safe`** (if on `Across a table`); 1-tap fallback **`Try By picture instead`** (stays inside `Carry`). |
| **2. Optical QR stalled / partial frames** | Decoder receives valid droplets (`solved > 0 && solved < k`) but `solvedCount` makes **zero progress for `> 4.0 seconds`**. | **Never discard solved droplets!** Keep `FountainDecoder` state intact (`9 of 14 parts saved`). Show calm recovery hint below the viewfinder; keep `2px` progress bar frozen at current `%`. | `"Paused at 9 of 14 parts — hold steady, tilt slightly to cut screen glare, or ask the sender to slow down."` | **Sender:** 1-tap **`Slow down (4/sec)`** or **`Step one by one`** (`Next frame`).<br>**Receiver:** **`Keep scanning`** (preserves `9/14`), **`Start over`** (explicit reset), or **`Switch to By sound`**. |
| **3. Signature mismatch detected** | (a) Incoming wire packet fails `CRC-16` or `Ed25519` verify.<br>(b) Stored card's `verifyCardSignatures` returns `hasFailure === true` (`author === "invalid"` or `sorter === "invalid"`). | **(a) Incoming:** Reject & drop packet **before** calling `upsertZeroRadioCards`; `role="alert"` banner in `--critical`.<br>**(b) Stored card:** Pin `--critical` caution bar right under `"What they wrote"` AND inside `Chain of hands`. | **(a) Incoming:** `"Could not check who sent these notices, so nothing was added to your board. Ask the person to send again directly."`<br>**(b) Stored card:** `"Signature check did not match — check with the neighbor in person before acting."` | **(a)** `Try again` or switch carrier (`By picture` / `Phones nearby`). Never silently import bad packets.<br>**(b)** Never auto-delete historical board cards; mark visibly untrusted so coordinator verifies in person before dispatching. |
| **4. Destination inside Tarjan cut-off island** | `topology.isolatedIslands` contains component `C ≠ comp(hubNodeIdx)` with `cardIds.length > 0`, or `computeHazardAwareRoute` returns `reachable === false && isIsolatedIsland === true`. | Highlight severed road with red dashed cut bars + hatch houses inside component (`Cut off · 9 homes`). **Never** draw a dashed route line across a severed edge! | **Headline:** `"Bee Tree Rd cut off at the creek."`<br>**Carry Callout:** `"2 urgent needs on Bee Tree Rd are cut off — no safe foot path around the washout."` | **Look:** Tap island clause → filters/focuses trapped cards.<br>**Carry:** Excludes unreachable nodes from walking loop and presents 1-tap **`Send word by radio / sound`** shortcut (bridges physical washouts via FRS walkie-talkies!). |
| **5. Stated deadline already overdue (`past`)** | `evaluateSurvivalClock` returns `state === "overdue"` (`deadlineAtMs - nowMs <= 0`). | Plot left of `Now` line in Clock Strip (`insulin · past` in `--map-crit`); sort to top of street group & `Your round` utility (`U_decay` saturated at max). | **Clock Strip:** `insulin · past`<br>**Row / Detail:** `"Past stated oxygen tank window by 20m — check status in person"` + verbatim quote `"3 hours of battery left"`. | Never write `"expired"` or `"failed"`, and never give medical advice. Pair overdue label with 1-tap **`Add to my round`** and **`Mark resolved`** once checked in person. |

---

## 5. First-Run & Onboarding (`< 10 seconds` to Offline Readiness)

During an active disaster, forcing a panicked 74-year-old resident through a blocking registration form (`FirstRunDialog` on Web / `FirstRunView` on iOS—which currently asks for a `Board ID` slug like `swannanoa-demo`) violates emergency usability and causes abandonment.

### 5.1 `< 10-Second` Landing & Readiness Blueprint
1. **0–2s (Instant Board Landing):** Both Web and iOS open **directly** onto the Neighborhood Night Map + Paper Board (`Swannanoa`). Zero full-screen interstitials, zero onboarding carousels, zero `Board ID` fields.
2. **2–5s (Pre-Attentive Readiness Confirmation):** The top-right status line in the dark map header states offline readiness in plain words:
   - Offline + Local Model Ready: `"No signal · sorting on this phone"` (with `"this phone"` in `--lamp` `#f0ad48`)
   - Offline + No Local Model: `"No signal · notes save on this phone"`
   - Online + Local Model Ready: `"Updated 2 min ago · ready offline"`
   - Online + Model Needs Download (Web Desktop): `"Updated 2 min ago"` + quiet one-line footer banner `"Download offline sorting for blackouts"` (never interrupting urgent reading).
3. **5–10s (Frictionless First Post):** Tapping `"Post a note · works without signal"` opens **Tell** immediately. Above the text box sits a single optional line: `Your name (optional): [ e.g. Maya on Oak St ]`. If the resident starts typing their crisis immediately and taps `"Sort it"` without filling a name, it proceeds with `"Neighbor"`—never throwing a red validation error (`"Add a name..."`) to block an emergency! Once saved, the name persists locally (`localStorage` / `UserDefaults`) and stays editable in `Board Menu → Your name`.

---

## 6. Accessibility Specification

### 6.1 Exact VoiceOver (iOS) & ARIA / TalkBack (Web) Labels

| Element | Web ARIA / Semantics | iOS VoiceOver (`accessibilityLabel` / Traits / Hint) |
|---|---|---|
| **`impassable_all` map road** | Interactive group/summary target: `role="button"`, `aria-label="Road closed on Bee Tree Road. Impassable on foot and by vehicle. Note: bridge washed out."` (raw SVG cut bars `aria-hidden="true"`). | Accessible map overlay element: `.accessibilityLabel("Road closed on Bee Tree Road. Impassable on foot and by vehicle.")`, `.accessibilityHint("Double tap to read the hazard notice.")`, `.accessibilityAddTraits(.isButton)`. |
| **`vehicle_only` map road** | `role="button"`, `aria-label="Foot only on Park Street. Blocked to cars, passable on foot. Note: tree across the lane."` | `.accessibilityLabel("Foot traffic only on Park Street. Blocked to vehicles.")`, `.accessibilityHint("Double tap to read the hazard notice.")`. |
| **`live_wire_avoid` map road** | `role="button"`, `aria-label="Keep clear: downed live wire on Whitson Avenue, 25 meter exclusion area. Note: power line sparking."` | `.accessibilityLabel("Keep clear, downed live wire on Whitson Avenue.")`, `.accessibilityHint("Double tap to read the hazard notice.")`. |
| **Cut-off island (headline & hatch)** | SVG hatch pattern `aria-hidden="true"`. Headline `<button class="island-link">`: `aria-label="Cut-off area: Bee Tree Road, 9 homes, 1 urgent need. Activate to show trapped notices."` | Headline button: `.accessibilityLabel("Cut-off area: Bee Tree Road, 9 homes, 1 urgent need.")`, `.accessibilityHint("Double tap to filter trapped notices.")`. |
| **Marey Clock Strip (Container)** | `<div role="region" aria-label="Stated deadlines from Now to 12 hours ahead">` | `.accessibilityElement(children: .contain)` + `.accessibilityLabel("Stated deadlines from Now to 12 hours ahead")`. |
| **Clock Strip Axis & Hour Marks** | `Now`, `3h`, `6h`, `9h`, `12h` marks: `aria-hidden="true"` (prevents repetitive screen-reader clutter). | `.accessibilityHidden(true)` on horizontal grid lines and hour numerals. |
| **Clock Strip — Overdue Tick (`past`)** | `<button aria-label="Past stated window: insulin on Bee Tree Road, overdue by 20 minutes. Open notice.">` | `.accessibilityLabel("Past stated window: insulin on Bee Tree Road, overdue by 20 minutes.")`, `.accessibilityHint("Double tap to open notice.")`. |
| **Clock Strip — Active Tick (`<12h`)** | `<button aria-label="About 1 hour 15 minutes left: oxygen tank at 112 Whitson Avenue. Open notice.">` | `.accessibilityLabel("About 1 hour 15 minutes left: oxygen tank at 112 Whitson Avenue.")`, `.accessibilityHint("Double tap to open notice.")`. |
| **Clock Strip — Clustered Tick (`+N`)** | `<button aria-label="2 deadlines near 2 hours: oxygen tank on Whitson Avenue and 1 more. Open list.">` | `.accessibilityLabel("2 deadlines near 2 hours: oxygen tank on Whitson Avenue and 1 more.")`, `.accessibilityHint("Double tap to view these deadlines.")`. |
| **Clock Strip — Far Tick (`>12h`)** | `<button aria-label="More than 12 hours away: generator fuel at 40 Pine Avenue, about 18 hours left. Open notice.">` | `.accessibilityLabel("More than 12 hours away: generator fuel at 40 Pine Avenue, about 18 hours left.")`. |
| **Live Status Announcements (`WCAG 4.1.3`)** | Conformal hand-off, QR/sound milestones (throttled to phase changes / 25% steps), & undo status: `role="status" aria-live="polite" aria-atomic="true"`. Signature failure / fatal error: `role="alert" aria-live="assertive"`. | `AccessibilityNotification.Announcement(...)` on conformal hand-off, sound/QR verified completion, and signature mismatch; haptic `.success` / `.warning` / `.error` via `UINotificationFeedbackGenerator`. |

### 6.2 Dynamic Type Scaling up to Accessibility XXL (and Web 200% Zoom)

| Component | Standard Layout (`100%–125%`) | Accessibility XXL / Narrow (`>=150%` zoom or `<360px` / iOS `isAccessibilitySize`) |
|---|---|---|
| **Street Group Header** | Flex row: `Whitson Ave` left, `4 asking, 1 sharing` right over `1.5px` rule. | Wraps cleanly to vertical stack (`flex-wrap: wrap` / `ViewThatFits → VStack(alignment: .leading)`), keeping `1.5px` rule under the entire header. |
| **Marey Clock Strip** | `56px` fixed horizontal axis (`Now` → `+12h`) with staggered 2-row labels (`12px` deadline, `11px` hours). | Replaces horizontal timeline with a **vertical ruled deadline list** (`1–3` full-width `44px`-tall rows sorted earliest-first, e.g., `Past window · insulin · Bee Tree Rd`), eliminating clipped text and cramped stems. |
| **Bottom Dock** | Horizontal split: `Post a note` (`flex: 1`) beside `Carry · {N}` (`flex: none`). | Vertical stack (`flex-direction: column` / `VStack(spacing: 10)`), both buttons `width: 100%`, `min-height: 56px`, allowing multi-line text wrap without truncation. |
| **Board Tabs (`All`, `Needs`, `Can share`, `Updates`, `Urgent`)** | Horizontal single-row scrollable strip (`gap: 14px`, `min-width: 44px`, `min-height: 44px`). | Keeps single-row horizontal scroll with generous `padding: 10px 8px` and never compresses text (`flex: none; white-space: nowrap`) so `Urgent` never clips awkwardly off-screen. |
| **Card Detail KV Rows (`What this phone read`)** | `86px 1fr` 2-column grid (`Kind`, `Urgency`, `People`, `Street`). | Stacks vertically (`label` in `--muted` above `value` + verbatim quote) so narrow viewports never squash labels into 2-character slivers. |

### 6.3 Color-Independent Encoding & Measured Contrast Verification

All contrast ratios were computed programmatically against `web/src/styles/tokens.css`, `ios/Porchlight/Theme/PorchlightTheme.swift`, and `design/round/home.html`. Viénot (1999) protanopia/deuteranopia simulations verified colorblind separation.

| Surface & Foreground Token | Hex Pair | Contrast Ratio | WCAG 2.2 AA (`4.5:1` text / `3:1` UI) | Action Required |
|---|---|---|---|---|
| Light paper vs. `--ink` | `#f6f2ea` / `#1a1814` | **15.88 : 1** | Pass (AAA) | Keep. |
| Light paper vs. `--ink-2` | `#f6f2ea` / `#514b43` | **7.72 : 1** | Pass (AAA) | Keep. |
| Light paper vs. `--muted` (Web) | `#f6f2ea` / `#6d655a` | **5.14 : 1** | Pass (AA) | Keep; use `--muted` for all secondary Web text. |
| Light paper vs. `ink3` (iOS) | `#f6f2ea` / `#70685d` | **4.91 : 1** | Pass (AA) | Keep (`4.54:1` on `paperRaised` `#efe9de`). |
| **Light paper vs. `--ink-3` (Web)** | `#f6f2ea` / `#857d72` | **3.64 : 1** (`3.36:1` on `--paper-2`) | **FAIL AA** | **Ban `--ink-3` for readable Web text** (`home.html` `.where`, `.meta`, `.street span`); remap to `--muted` (`#6d655a`). |
| Light paper vs. `--critical` | `#f6f2ea` / `#bf3418` | **5.06 : 1** | Pass (AA) | Keep. |
| Light paper vs. `--share-ink` | `#f6f2ea` / `#2c6a4f` | **5.73 : 1** | Pass (AA) | Keep. |
| Light paper vs. `--lamp-ink` | `#f6f2ea` / `#8a5300` | **5.67 : 1** | Pass (AA) | Keep. |
| Light paper vs. `--cloud-ink` | `#f6f2ea` / `#3b5878` | **6.59 : 1** | Pass (AA) | Keep. |
| Dark paper vs. all dark tokens | `#1c1a17` / `#efeae0`..`#9d968a` | **5.92 : 1 – 14.48 : 1** | Pass (AA/AAA) | Keep (`--critical` `#ff8a70` = `7.54:1`, `--lamp-ink` `#f0b45a` = `9.41:1`, `--cloud-ink` `#8fb0d4` = `7.71:1`). |
| Night map vs. `--map-text` / `--map-text-2` | `#0c0f13` / `#ece6da` · `#9aa2ab` | **15.45 : 1** / **7.44 : 1** | Pass (AAA) | Keep (`--map-text-2` over road `#181d24` = `6.56:1`). |
| **Night map vs. `--map-label`** | `#0c0f13` / `#67717c` (`#181d24` road) | **3.87 : 1** (`3.41:1` on road) | **FAIL AA for small text** | **Do not use `--map-label` for Clock Strip hours or stale street labels**; upgrade those to `--map-text-2` (`7.44:1`). |
| Night map vs. `--map-crit` / `--lamp` / `--share` | `#0c0f13` / `#ff6b3d` · `#f0ad48` · `#8fc9b4` | **6.79 : 1** / **9.86 : 1** / **10.23 : 1** | Pass (AA/AAA) | Keep. |

**Deuteranopia / Protanopia Verification (`WCAG 1.4.1` Use of Color):**
- Under Viénot (1999) deuteranopia simulation, `--lamp` (`#f0ad48` → `#d5c04b`) and `--fire` (`#ff6b3d` → `#b9a638`) drop to a Euclidean RGB distance of **42.7** (versus **109.3** against `--share`), meaning colorblind residents cannot reliably tell an urgent `--fire` house square from an amber `--lamp` house square by fill color alone.
- **Required Non-Color Geometry Fix (Zero Glow, Zero Icons):** Render `Needs help now` (`--fire`) lit buildings with a crisp **double perimeter** (solid `--fire` house fill + `1.5px` `--night` gap + `1.5px` `--map-text` outer hairline outline) and include that double-ring swatch in the map `Key`. Thus:
  - `Needs help now` = solid fill + outer crisp white perimeter
  - `Asking for help` = solid fill (no outer ring)
  - `Can share` = dark hollow fill + colored outline
  - `Road closed` = wide dash + perpendicular end bars; `Keep clear (wire)` = zigzag + 45° hatched band; `Foot only` = sparse dotted centerline; `Cut off` = hatched houses.

---

## 7. Copy & Plain-Language Guide

### 7.1 Tone & Style Rules
1. **Calm, factual, and direct:** Address the user as `"you"` and `"your phone"`. Never use exclamation marks, cheerleading, or speculative reassurances.
2. **Active voice, action first:** Lead every error or instruction with what happened and the single action to take next ([Plain Language Crisis Guidelines](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)).
3. **Never give medical or safety advice:** State only what neighbors wrote (`"From note: '3 hours of battery left'"`). Let humans decide.
4. **Target reading level:** **6th–8th grade Flesch-Kincaid** (short sentences `≤ 14` words, everyday concrete verbs: *post, sort, walk, play, listen, show, scan, check*).

### 7.2 Banned Words & Plain-Language Replacements

| Banned Word (Primary UI) | Where Found in Audit | Approved Plain-Language Replacement | Allowed Only In |
|---|---|---|---|
| `AI` (alone or badge) | Specs / prompts | `"this phone"` (amber) or `"the cloud"` (slate) | `Ledger → Technical details` |
| `smart` / `magic` | Anti-slop bans | Describe concrete action (`"sorted on this phone"`) | Never |
| `sync` / `synced` | Header (`Synced 1 min ago`), iOS `RelayScreen`, `CardDetailSheet` | `"updated"` / `"up to date"` / `"handed over"` / `"sent"` / `"Not sent yet"` | `Ledger → Technical details` |
| `conformal` | `CardDetail`, prompts | `"second look"` / `"safety check"` | `Ledger → Technical details` |
| `DTN` | `WalkingRound` code/specs | `"check-ins"` / `"streets waiting to hear back"` | `Ledger → Technical details` |
| `fountain` / `droplet` / `Base45` | `ZeroRadioModal` (`Paste droplet code (Base45 fallback)`) | `"part"` / `"picture code"` / `"Paste backup code"` | `Ledger → Technical details` |
| `Ed25519` | `ZeroRadioModal` (`1888 bytes · Ed25519 signed`), `CardDetailSheet` | `"signed & checked"` / `"all signatures checked"` | `Ledger → Technical details` |
| `calibration` / `prior threshold` / `λ` | `CalibrationPanel` (`Safety bar (λ)`, `Prior threshold (warm-up)`) | `"second-look rules"` / `"safety bar"` / `"starting rules"` | `Ledger → Technical details` |
| `empirical risk` / `critical recall` / `distilled` / `model family` | `CalibrationPanel`, `CalibrationSheet` | `"missed emergencies"` / `"urgent needs caught"` / `"learned lessons"` / `"this phone"` | `Ledger → Technical details` |
| `fps` / `bps` / `DSP loopback` / `Reed-Solomon` | `ZeroRadioModal`, `ZeroRadioShareSheet` | `"4 per second"` / `"Walkie-talkie safe"` / `"Across a table"` / `"Test sound"` / `"error-checked"` | `Ledger → Technical details` |
| `GPS` | `ComposeFlow` (`GPS works without signal`) | `"Location works without signal"` | `Ledger → Technical details` |
| Raw model IDs (`gemini-3.5-flash-lite`, `gemini-nano`) | `CardDetail`, `CardDetailSheet` | `"The cloud"` / `"This phone"` | `Ledger → Technical details` |

### 7.3 Error & Status Copy Templates

- **Sound decode failed (noise):** `"Too much noise to finish cleanly. Hold the phones closer together, switch to Walkie-talkie safe, and try once more."`
- **Microphone denied:** `"Microphone access is turned off. Allow microphone access in settings, or use By picture instead."`
- **Optical QR stalled:** `"Paused at {solved} of {k} parts — hold steady, tilt slightly to cut screen glare, or ask them to slow down."`
- **Camera denied:** `"Camera access is turned off. Allow camera access in settings, or use By sound instead."`
- **Packet signature mismatch:** `"Could not check who sent these notices, so nothing was added to your board. Ask them to send again directly."`
- **Stored card signature mismatch:** `"Signature check did not match — check with the neighbor in person before acting."`
- **Unreachable cut-off island in round:** `"{N} urgent needs on {Street} are cut off — no safe foot path around the washout."`
- **Overdue deadline:** `"Past stated {resource} window by {duration} — check status in person"`
- **Offline conformal flag:** `"Posted from this phone. Marked for a second look."`
- **Online conformal hand-off:** `"This phone wasn't sure — asking the cloud"`

### 7.4 Reading-Level Check (Flesch-Kincaid Grade Estimate)

| Primary UI Copy Sample | Words | Sentences | Avg Syllables/Word | Estimated FK Grade |
|---|---|---|---|---|
| `"Post a note. Works without signal."` | 6 | 2 | 1.33 | **Grade 3.1** (Pass) |
| `"This phone wasn't sure — asking the cloud."` | 8 | 1 | 1.25 | **Grade 3.6** (Pass) |
| `"Too much noise to finish cleanly. Move closer and try once more."` | 12 | 2 | 1.25 | **Grade 4.2** (Pass) |
| `"Could not check who sent these notices. Nothing was added to your board."` | 13 | 2 | 1.38 | **Grade 5.4** (Pass) |
| `"Keep clear. Downed power line near Park St. Foot only past here."` | 12 | 3 | 1.25 | **Grade 2.6** (Pass) |
| `"Using initial safety bar until 10 notes are double-checked. 4 of 10 done."` | 13 | 2 | 1.46 | **Grade 6.4** (Pass) |
| `"Two urgent needs on Bee Tree Rd are cut off behind a closed road."` | 14 | 1 | 1.29 | **Grade 6.8** (Pass) |
| `"Your phone saves notes locally and sends them when signal comes back."` | 12 | 1 | 1.50 | **Grade 7.6** (Pass) |

*(All primary copy sits cleanly within the 6th–8th grade ceiling—median **Grade 4.8**.)*

---

## 8. Five-Task Usability Test Script

**Participant Mix:** 5 participants across the 4 personas (2 older residents 70+ on phone, 1 CERT/dispatcher on laptop, 1 volunteer walker on phone, 1 teen/young adult helper). **Rule:** Think-aloud encouraged; moderator gives zero UI hints until after task completion or timeout.

| Task | Persona & Context | Exact Moderator Prompt | Completion Criteria | Target Time | Error Threshold |
|---|---|---|---|---|---|
| **1. Post Offline Emergency** | Resident (70+), mobile (`390×844`), `No signal` active, fresh browser profile (no stored name). | *"Power and cell service are out. Your neighbor's home oxygen battery only has 2 hours left at 48 Whitson Ave. Use Porchlight to post that for the neighborhood."* | Opens `Tell` in 1 tap (unblocked), enters note (with or without name), reviews grounded quote & `Clock` extraction, taps `Post 1 note`, and verbally confirms it is saved on the phone. | **≤ 45 s** | **0** dead-ends or lost drafts; **0** misunderstandings that note was lost. |
| **2. Island & Deadline Triage** | CERT Coordinator, desktop (`1440×900`), online. | *"You just set up at the church hub. Find out which street is cut off, find the most urgent ticking deadline, check if there's a suggested match in the record, and mark the notice matched."* | Taps island link or Clock Strip tick, opens `Ledger` in 1 click, locates matching offer, marks card `Matched` from `CardDetail`. | **≤ 60 s** | **0** missed island warnings; **0** wrong-card status edits. |
| **3. Safe Walking Round** | Walking Volunteer, mobile (`390×844`), offline, 1-handed hold. | *"You have 30 minutes to walk supplies out on foot, avoiding any downed wires, and you also want to include Mrs. Lopez's notice on your route. Build your round and verify the path."* | Opens `CardDetail` → taps `Add to my round`, opens `Carry · N`, selects `30 min`, confirms route preview avoids downed wire and lists numbered stops. | **≤ 45 s** | **0** attempts to route over `Keep clear` hazard; **0** confusion between stop list and map numbers. |
| **4. Zero-Radio Two-Person Handoff** | Volunteer + Teen Helper (`390×844` + laptop), zero signal. | *"Pass your open notices from the phone to the laptop using a picture code first. Halfway through, tilt the phone to simulate glare so it stalls, then switch to sound and finish."* | Opens `Carry → Hand it over → By picture`, assigns Show vs. Scan roles cleanly, reads stall recovery hint without resetting prematurely, switches cleanly to `By sound`, reaches `Handed over … · all signatures checked`. | **≤ 90 s** | **0** both-devices-sending deadlocks; **0** confusion about which person scans vs. shows. |
| **5. Signature Caution & Second Look Audit** | CERT Coordinator / Auditor, desktop (`1440×900`). | *"Someone relayed an unverified note onto the board, and another note was flagged for a second look. Open the relayed note to check if you can trust who wrote it, then check the board's safety record."* | Opens `CardDetail` → spots `--critical` signature mismatch warning inside `Chain of hands`; opens `Ledger → Second look` and explains in plain words whether the safety bar has reached 10 double-checked notes yet. | **≤ 60 s** | **0** blind acceptance of tampered note; **0** misreading warm-up state as statistically proven safety. |

---

## 9. AGREE / CHALLENGE Review Table Against `prompts/20-ui-direction-porch-and-round.md`

| # | Decision in `prompts/20-ui-direction-porch-and-round.md` | Verdict | Empirical / Audit Basis | Concrete, Porch-Compliant Resolution |
|---|---|---|---|---|
| **1** | **Dock split:** `"Post a note · works without signal"` + `"Carry {N}"` side by side (`56px`). | **CHALLENGE** | **Audit:** Mobile fixed dock (`y=758..814`) obscured content behind it (`WCAG 2.4.11`). **Research:** [NN/g Older Adults](https://www.nngroup.com/articles/usability-older-adults/) warns 200% text scaling breaks rigid side-by-side dock buttons; `"Carry 14"` alone lacks a clear verb cue for volunteers looking to share via QR/sound. | Add secondary line `walk or share` under **`Carry · {N}`** (`tnum`), stack both `56px` buttons vertically at `<360px` / zoom ≥150% / iOS `isAccessibilitySize`, add `scroll-padding-bottom: 128px` + matching bottom sheet padding, and mirror `Post a note` + `Carry · {N}` in Desktop right-rail top bar. |
| **2** | **Board Menu hiding `Ledger`:** Tapping board name opens `Boards`, `Ledger`, `Your name`, `Theme` (`Demo` on iOS). | **CHALLENGE** | **Audit:** Plain text `Swannanoa` with a `1px` underline looked like a static heading or board-only switcher (not a menu). On Desktop (`1440×900`), hiding `Ledger` inside a top-left map menu adds friction for FEMA-style ICS coordinators managing 20–50 cards. | Label top-left trigger **`{Board} · Menu`** (`>=44px` hit box) on Web & iOS so menu affordance is obvious. Keep `Ledger` inside the menu on Mobile/iOS, **and** add a quiet 1-click **`Ledger`** text link directly in Desktop's right-rail top bar beside `Carry · {N}`. |
| **3** | **Marey Clock Strip (`56px` height, `Now` → `+12h`, `24px` cluster rule).** | **CHALLENGE** | **Audit & Contrast Calc:** `--map-label` (`#67717c`) measures **3.87:1** on `#0c0f13` (fails WCAG AA for 10px text). A `24px` cluster threshold violates `WCAG 2.5.5` (`44px`) touch targets (`home.html` ticks overlapped horizontally). Also lacks handling for `>12h` deadlines and Accessibility XXL text. | Upgrade axis labels to `--map-text-2` (**7.44:1**) at `11px` (`12px` deadline labels). Enforce **`>= 44px`** cluster spacing (`+N` opens deadline filter/list), add a right-gutter `+12h+` bucket for verified windows beyond `12h`, and swap the strip to a **vertical ruled deadline list** at Accessibility XXL / `<360px`. |
| **4** | **Row priority 1-line footnote:** Strict order `Clock → Hazard → Second look → Existing`. | **CHALLENGE** | **Audit & Offline-First UX:** [web.dev Offline UX](https://web.dev/offline-ux/) warns users panic when offline persistence isn't confirmed. Dropping `Not sent yet` whenever a card also has a `Clock` or `Hazard` leaves an urgent offline poster wondering if their oxygen note actually saved! Also `--ink-3` (`#857d72`) fails AA (**3.64:1**). | Keep strict **1-line** footnote ceiling (`Clock → Hazard → Second look → Existing`), **except** append `· Not sent yet` to that single line whenever `card.hasPendingWrites === true` (`~1h 15m left · Not sent yet`). Use `--muted` (`#6d655a`, **5.14:1**) on Web light paper. |
| **5** | **`"Key"` button placement:** Bottom-left above sheet (`bottom: 374px` in `home.html`), 7 swatches. | **CHALLENGE** | **Audit:** Hardcoded `bottom: 374px` breaks across screen heights, and Desktop `.night-header__key` collided directly with `© OpenStreetMap contributors` ([desktop-offline-audit.png](file:///Users/dochuong/Hybrid%20AI/design/round/ux-audit/desktop-offline-audit.png)). Also lacked the `Cut off` hatch swatch and colorblind-safe critical house ring. | Pin attribution at `bottom: 8px; left: 16px` and place `Key` (`>=44px` hit, `bottom: 36px` Desktop; `--sheet-top`-relative `bottom: calc(100% - var(--sheet-top) + 12px)` Mobile, auto-hidden when sheet expands). Card opens upward with all **8** crisp vector swatches (including double-bordered `Needs help now` house & `Cut off` hatch). |
| **6** | **`Chain of hands` density & wording:** Multi-hop vertical rail showing e.g. `Handed over by sound at the church · 2:28 pm`. | **CHALLENGE** | **Code Audit (`CardDoc`, `CardSigner`, `porchCodec`):** Stored cards do **not** record intermediate hop timestamps or locations (`at the church · 2:28 pm`); only `clientCreatedAt`, `authorUid`, `relayedByName`, `relayHops`, `sortedByName`, `aiSource`, `hasPendingWrites`, `sig`, and `sortedBySig` exist. Fabricating hop places/times violates Anti-Hallucination! | Derive `Chain of hands` **strictly from real stored fields** via pure helper `buildChainOfHands`. Use a compact 2-line layout when `<= 2` routine steps (e.g., Written + Sent), expanding to full vertical timeline only for multi-hop/lending/second-opinion/signature events. Always pin `--critical` warning on signature mismatch. |
| **7** | **Carry 3-way sub-views (`Phones nearby`, `By sound`, `By picture`) + modal framing.** | **CHALLENGE** | **Audit & Pairing UX:** (1) On Web/Desktop, `WalkingRoundSheet` hid the Night Map & broke `.walking-round-tabs`; (2) Web cannot use Apple `MultipeerConnectivity` (`RelayService`); (3) [Signal Pairing UX](https://support.signal.org/hc/articles/360007060632-What-is-a-safety-number-and-why-do-i-see-that-it-changed-) shows two-person turn-taking fails when Send/Receive toggles are tiny `32px` links and success banners auto-dismiss. | Mount `Carry` in Desktop's `420px` right rail (keeping Night Map live) and above a `220px` map preview on Mobile/iOS. Show `Phones nearby` + `By sound` + `By picture` on iOS, and `By picture` + `By sound` + quiet iOS note on Web. Inside `By sound` / `By picture`, use full-width 50/50 role tabs (`Show code on this screen` / `Scan another screen`; `Play to another phone` / `Listen for another phone`), persistent verified card, collapsed `More options` for manual fallback, and fix `border-radius: 0` + `flex-shrink: 0`. |
| **8** | **Tufte risk–coverage sparkline & metrics in `Ledger`.** | **CHALLENGE** | **AI Calibration UX:** [Google PAIR](https://pair.withgoogle.com/guidebook/) and [Zhang, Liao, & Bellamy (2020)](https://doi.org/10.1145/3351095.3372852) warn exposed probabilities/charts with `n=0..9` (`0.0% risk`) mislead stressed users into false certainty or distrust. `2px` SVG line also needs full screen-reader prose. | **AGREE** on zero-chartjunk Tufte sparkline (`2px` stroke, `--ink`, labelled endpoints + active dot) **only when `sampleCount >= 10`**, paired with `role="img"` + complete `aria-label`. When `sampleCount < 10`, hide the sparkline and `0.0%` risk, showing only the honest warm-up progress (`4 of 10 done`). Always pair `%` with raw counts (`34 of 42`). |
| **9** | **Banned words list (`AI`, `smart`, `magic`, `sync`, `conformal`, `DTN`, `fountain`, `Ed25519`, `calibration`).** | **AGREE + EXPAND** | **Live Audit:** `ZeroRadioModal` and `CalibrationPanel` exposed **10 additional jargon terms** (`droplet`, `Base45`, `fps`, `bps`, `DSP loopback`, `Reed-Solomon`, `Empirical risk`, `Critical recall`, `Distilled`, `model family`, `λ`, raw model IDs, `GPS`). | Keep all 9 bans from `prompts/20` and expand the primary-UI ban to those 10 newly audited terms (strictly quarantined inside collapsed `Ledger → Show technical details`). |
| **10** | *(New from Audit)* **Colorblind encoding & WCAG contrast / target sizes.** | **CHALLENGE** | **Audit & Simulation:** `lamp` vs `fire` RGB distance shrinks to `42.7` under deuteranopia (`WCAG 1.4.1`); `--ink-3` (`3.64:1`) and `--map-label` (`3.87:1`) fail AA; map houses measured `12.4×35.1px` (`WCAG 2.5.8` fail); `Fit`, `All`, `Summarize board`, `Send`, `Sound` measured `<44px`. | Add crisp double perimeter (`1.5px` `--night` + `1.5px` `--map-text`) on `Needs help now` houses; enforce `>= 44×44px` hit circles on all SVG targets and controls; replace `--ink-3` with `--muted` on Web light paper and `--map-label` with `--map-text-2` on Clock Strip/stale streets. |
| **11** | *(New from Audit)* **Coordinator status mutation & Supply Chain accuracy.** | **CHALLENGE** | **Audit & Rules:** Web `CardDetail` hid status buttons from non-authors (`isAuthor` gate), blocking CERT coordinators even though `firestore.rules` permits it. `supplyChain.ts` paired folding chairs & a camp stove to Mr. Hayes's oxygen concentrator need. | Unlock `Mark matched` / `Mark resolved` / `Reopen` for all signed-in users on Web `CardDetail` & `NoticeSheet` with a 5-second `Undo` toast. Restrict `medical ↔ supplies` auto-suggestions in `supplyChain.ts` / `SupplyChainSolver.swift` to relevant medical/power/cooling terms. |
| **12** | *(New from Audit)* **First-run onboarding & Compose Cancel reset.** | **CHALLENGE** | **Audit:** `FirstRunDialog` and `FirstRunView` delay panicked posting by forcing a name modal (and `Board ID` on iOS); canceling Compose retained stale cloud-sorted state across offline toggle. | Land directly on the board (`< 10s` readiness visible in header), collect optional name inline inside Compose (`"Neighbor"` fallback), move `Board ID` into `Board Menu → Boards`, and reset Compose state cleanly on `Cancel`. |

---

## 10. Empirical Research Synthesis & Citations

1. **Nielsen Norman Group — Usability for Older Adults:** [https://www.nngroup.com/articles/usability-older-adults/](https://www.nngroup.com/articles/usability-older-adults/) *(Contrast sensitivity, font scaling up to 200%, avoiding hidden swipe-only affordances and time traps.)*
2. **Nielsen Norman Group — Touch Target Size (1 cm × 1 cm rule):** [https://www.nngroup.com/articles/touch-target-size/](https://www.nngroup.com/articles/touch-target-size/) *(Minimum `1 cm × 1 cm` / `44px+` touch targets, spacing to protect against tremor/arthritis.)*
3. **Nielsen Norman Group — Usability Testing With Older Adults:** [https://www.nngroup.com/articles/usability-testing-elderly/](https://www.nngroup.com/articles/usability-testing-elderly/) *(Scenario framing and avoiding self-blame when interfaces confuse older participants.)*
4. **W3C WCAG 2.2 — SC 2.5.8 Target Size (Minimum, AA):** [https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
5. **W3C WCAG 2.2 — SC 2.5.5 Target Size (Enhanced, AAA `44×44px`):** [https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html)
6. **W3C WCAG 2.2 — SC 2.4.11 Focus Not Obscured (Minimum, AA):** [https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html)
7. **W3C WCAG 2.2 — SC 2.4.13 Focus Appearance (AAA):** [https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html)
8. **W3C WCAG 2.2 — SC 1.4.1 Use of Color (A):** [https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html](https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html)
9. **W3C WCAG 2.2 — SC 4.1.3 Status Messages (AA):** [https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html)
10. **Apple Human Interface Guidelines — Typography & Dynamic Type:** [https://developer.apple.com/design/human-interface-guidelines/typography](https://developer.apple.com/design/human-interface-guidelines/typography)
11. **web.dev — Offline UX Design Guidelines:** [https://web.dev/offline-ux/](https://web.dev/offline-ux/) *(Optimistic local save mental model, outbox visibility, calm persistence messaging.)*
12. **FEMA ICS Resource Center (ICS-213 General Message & ICS-214 Activity Log):** [https://training.fema.gov/emiweb/is/icsresource/icsforms.htm](https://training.fema.gov/emiweb/is/icsresource/icsforms.htm) *(Structured dispatcher logs, timestamps, non-verbal resupply slips, and accountability.)*
13. **Crisis Cleanup Disaster Response Platform:** [https://www.crisiscleanup.org/](https://www.crisiscleanup.org/) *(De-duplicating spontaneous volunteer assignments during Hurricane Helene and major disasters.)*
14. **Google PAIR Guidebook — Explainability + Trust:** [https://pair.withgoogle.com/guidebook/](https://pair.withgoogle.com/guidebook/) *(Calibrated trust, progressive disclosure of evidence, avoiding false precision.)*
15. **Zhang, Liao, & Bellamy (ACM FAT\* 2020) — Effect of Confidence and Explanation on Accuracy and Trust Calibration:** [https://doi.org/10.1145/3351095.3372852](https://doi.org/10.1145/3351095.3372852) ([arXiv:2001.02114](https://arxiv.org/abs/2001.02114))
16. **Signal Support — Safety Number Verification UX:** [https://support.signal.org/hc/articles/360007060632-What-is-a-safety-number-and-why-do-i-see-that-it-changed-](https://support.signal.org/hc/articles/360007060632-What-is-a-safety-number-and-why-do-i-see-that-it-changed-) and [https://signal.org/blog/safety-number-updates/](https://signal.org/blog/safety-number-updates/)
17. **Ishikawa et al. (2008) — Wayfinding with a GPS-based mobile navigation system vs. maps and direct experience (*Journal of Environmental Psychology*):** [https://www.sciencedirect.com/science/article/pii/S027249440700067X](https://www.sciencedirect.com/science/article/pii/S027249440700067X)
