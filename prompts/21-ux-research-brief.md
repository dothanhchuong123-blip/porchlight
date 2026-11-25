# Agent Brief: Senior UX Research, Live Audit & Final UI+UX Merge Spec

Read this whole brief first, then read every required input in Section 1 before starting your audit or web research.

**Hard scope guard:** Do **NOT** edit application source files (`web/`, `ios/`, `firebase/`), and do **NOT** commit anything to git. Your only file deliverables are:
1. `prompts/22-ux-findings.md`
2. `prompts/23-ui-ux-merge-brief.md`
*(Optional: audit screenshots saved under `design/round/ux-audit/`.)*

---

## 1. Role & Required Inputs

You are a **Senior UX Researcher & Accessibility Specialist** evaluating and strengthening Porchlight's **Porch & Round** UI direction before a separate engineering agent implements it across Web and iOS.

Read these inputs in full:
- UI Direction Spec: `prompts/20-ui-direction-porch-and-round.md`
- UI Reference Mocks: `design/round/README.md`, `design/round/home.html`, `design/round/carry.html`, `design/round/detail.html`
- Porch Design System & Product Spec: `design/porch/NOTES.md`, `SPEC.md`, `HACKATHON.md`
- Underlying Technical Architecture:
  - `prompts/00-moonshot-orchestration.md`
  - `prompts/11-conformal-hybrid-ai.md`
  - `prompts/12-zero-radio-semantic-sync.md`
  - `prompts/13-living-disaster-physics.md`

---

## 2. Live App & Screenshot Audit

Before designing flows or challenging UI decisions, observe the current app directly so your findings are grounded in real friction:

1. Start the Web dev server (matching `.claude/launch.json`):
   ```bash
   npm --prefix web run dev -- --port 5173
   ```
2. Use a browser agent to inspect `http://localhost:5173/?board=swannanoa-demo&demo=1` across:
   - **Mobile (`390×844`)** — online and simulated offline (`No signal` demo toggle).
   - **Desktop (`1440×900`)** — online and simulated offline.
   - Walk through every existing flow: posting a note, opening a card detail, opening `"Share by QR or sound"`, opening `"Confidence"`, opening the walking round planner, toggling Night Map / List, and switching themes.
3. Inspect the existing iOS screenshots in `ios/screenshots/` (and check `ios/Porchlight/Views/BoardScreen.swift`, `RelayScreen.swift`, `ZeroRadioShareSheet.swift`, `WalkingRoundSheet.swift`, `CalibrationSheet.swift` for current sheet entry points).
4. Record **exact step counts, tap targets, modal/sheet hops, jargon exposures, and confusion points** for each flow. Save optional annotated screenshots to `design/round/ux-audit/` and stop the background dev server when done.

---

## 3. Empirical UX Research Tasks

Use web search to ground your recommendations in peer-reviewed guidelines, usability benchmarks, and real field post-mortems (cite every source with URLs):

1. **Older Adults & High-Stress Emergency Usability:**
   - NN/g senior-usability guidelines (contrast, typography, tap spacing, scroll vs. hidden controls, avoiding time pressure traps).
   - WCAG 2.2 Level AA criteria relevant to map overlays, bottom sheets, and live updates (especially `2.5.8 Target Size (Minimum)`, `2.5.5 Target Size (Enhanced)`, `2.4.11/2.4.13 Focus Not Obscured / Appearance`, `1.4.1 Use of Color`, `4.1.3 Status Messages`).
2. **Offline-First & Intermittent Connectivity Communication:**
   - Clear mental models for local save vs. neighbor-carried vs. cloud-delivered without frightening users or implying data loss.
3. **CERT / ICS Volunteer Coordinator Workflows:**
   - FEMA **ICS-213** (General Message) and **ICS-214** (Activity Log) mental models—how real volunteer dispatchers triage needs, log handoffs, verify time-critical shortages, and confirm resolution.
4. **Field Lessons from Real Disaster Tools:**
   - Operational UX lessons from Crisis Cleanup, Ushahidi, and neighborhood **Zello / FRS walkie-talkie** coordination during Hurricane Helene (2024).
5. **Communicating Uncertain Model Output & Provenance:**
   - Honest confidence framing for older and stressed readers (when *not* to show percentages, how verbatim evidence builds trust without creating automation bias).
6. **Zero-Radio Acoustic & Optical Handoff Pairing UX:**
   - Lessons from **AirDrop**, **Google Nearby Share / Quick Share**, and **Signal safety-number QR** verification (two-person "who shows, who points" turn-taking, room noise failure recovery, camera framing without instructions overload).
7. **Walking Wayfinding & Sequence Cards:**
   - Cognitive ergonomics of ordered turn/stop lists vs. map pins while walking on foot with one hand carrying supplies.

---

## 4. Deliverable A — `prompts/22-ux-findings.md`

Write a rigorous, evidence-backed UX report containing all of the following sections:

1. **Live Audit Baseline:** Exact step counts and friction table from Section 2 comparing the current 7-door layout vs. real user mental models.
2. **Primary Personas (4):**
   - **Resident (70+, low vision, high stress):** Needs to ask for insulin/oxygen help offline with zero jargon or tiny hit targets.
   - **CERT Coordinator:** Managing 20–50 open cards on a laptop/tablet at a church hub; needs fast triage, island alerts, and match/brief accountability.
   - **Walking Volunteer:** Carrying supplies on foot through blocked streets for 20–30 minutes while also ferrying notices between phones.
   - **Teen Helper with an Android Phone / Chromebook:** Lends compute or scans/flashes QR / audio packets for older neighbors who lack newer hardware.
3. **Top 6 Jobs-to-Be-Done (JTBD):** Each with target step count, offline behavior, and recovery expectation.
4. **End-to-End Task Flows & Failure Recovery:**
   - Step-by-step flows for **Tell**, **Look**, **Carry**, and **Ledger**.
   - Explicit recovery paths for all 5 hard edge cases:
     1. Sound decode failed / too noisy
     2. Optical QR stalled / partial frames
     3. Signature mismatch detected on received packet
     4. Destination inside an unreachable Tarjan cut-off island
     5. Stated deadline already overdue (`past`)
5. **First-Run & Onboarding:** How a panicked resident lands on the board, chooses/confirms a name without friction, and understands offline readiness in `< 10 seconds`.
6. **Accessibility Specification:**
   - Exact VoiceOver (iOS) and TalkBack / ARIA (Web) labels for map hazards (`impassable_all`, `vehicle_only`, `live_wire_avoid`), cut-off islands, and every element inside the Marey Clock Strip.
   - Dynamic Type scaling up to **Accessibility XXL** (line wrapping rules for street headers, Clock Strip fallback/expansion when large text collides, dock button wrapping).
   - Color-independent encoding verification across light, dark, and deuteranopia/protanopia perception.
7. **Copy & Plain-Language Guide:** Tone rules, banned-word alternatives, error copy templates, and 6th–8th-grade reading-level check.
8. **5-Task Usability Test Script:** Scenarios, exact moderator prompts, completion criteria, target time-on-task, and zero-error thresholds.
9. **AGREE / CHALLENGE Review Table Against `prompts/20-ui-direction-porch-and-round.md`:**
   - Review *every major decision* in `prompts/20-ui-direction-porch-and-round.md` (dock split `Post + Carry`, Board menu hiding `Ledger`, Clock Strip height & `12h` axis, row priority truncation, `"Key"` button placement, `Chain of hands` density, Carry 3-way sub-views, Tufte sparkline in Ledger, banned words).
   - Mark each `AGREE` or `CHALLENGE`.
   - **Every `CHALLENGE` MUST cite either your live audit or cited UX research and propose a concrete, porch-compliant alternative.**

---

## 5. Deliverable B — `prompts/23-ui-ux-merge-brief.md`

Write the authoritative, self-contained implementation brief for the final coding agent that fuses `prompts/20-ui-direction-porch-and-round.md` with your resolved UX adjustments from `prompts/22-ux-findings.md`. It MUST follow the clarity and rigor of `prompts/04-second-look.md` and `prompts/10-porch-relay.md`, containing:

1. **Resolution Log:** Every `CHALLENGE` from `prompts/22-ux-findings.md` resolved into one unambiguous final rule (no open "either/or" forks left to the implementer).
2. **Exact File-by-File Implementation Plan:**
   - **Design System & Tokens:** `design/porch/NOTES.md` additions, `web/src/styles/tokens.css`, `web/src/styles/components.css`, `ios/Porchlight/Theme/PorchlightTheme.swift`.
   - **Web (`web/src/`):**
     - `App.tsx` (unified Carry & Ledger state/mounting, Clock Strip selection sync, island focus, removal of old standalone entry wiring)
     - `components/AppHeader.tsx` (remove `"Share by QR or sound"` and `"Confidence"` links; wire Board menu holding `Boards`, `Ledger`, `Your name`, `Theme`)
     - `features/board/BoardView.tsx` (Tarjan cut-island banner/focus, row priority integration, dock with `Post a note` + `Carry {N}`)
     - `features/board/CardItem.tsx` (strict 1-line footnote priority: Clock → Hazard → Second look → existing)
     - `features/board/CardDetail.tsx` (ruled form: `Their words`, `What this phone read`, `Clock`, `Road`, `Chain of hands`, `Second look`, `Actions` including `"Add to my round"`)
     - `features/map/NightMap.tsx` (Ordnance Survey hazard SVGs, cut-off island hatching, stale street italic labels, Vignelli walking round path + numbered paper-square stops, `Key` legend, `56px` Marey Clock Strip)
     - `features/map/NoticeSheet.tsx` (match new row/detail terminology and `"Add to my round"`)
     - `features/compose/ComposeFlow.tsx` (`Tell` conformal amber→slate hand-off, offline second-look notice, grounded Road/Clock/Share extraction quote highlights)
     - `features/map/WalkingRoundSheet.tsx` & `features/zeroradio/ZeroRadioModal.tsx` (merged or cleanly composed inside a unified **Carry** sheet/view covering `Your round`, `Hand it over`, and `What you're carrying`, with explicit failure-recovery UX)
     - `features/calibration/CalibrationPanel.tsx` (refactored into **Ledger**: Situation brief + supply chains + Second look table + Tufte risk–coverage sparkline + cut-off bridges + collapsed `Technical details`)
   - **iOS (`ios/Porchlight/`):**
     - `Views/BoardScreen.swift` (dock `Post a note` + `Carry {N}`, Board menu with `Boards` / `Ledger` / `Your name` / `Demo`, Night map / header / Clock Strip / island tap)
     - `Views/CardRowView.swift` (same 1-line priority footnote + Dynamic Type XXL support)
     - `Views/CardDetailSheet.swift` (ruled form + `Chain of hands` + `Add to my round`)
     - `Views/ComposeSheet.swift` (conformal hand-off transition + grounded extraction lines)
     - `Views/RelayScreen.swift`, `Views/ZeroRadioShareSheet.swift`, `Views/WalkingRoundSheet.swift` (unified inside the **Carry** flow with sub-views for `Phones nearby`, `By sound`, `By picture`)
     - `Views/CalibrationSheet.swift` (refactored into **Ledger** sheet matching Web)
3. **Phased Build Order:**
   1. `Phase 1`: IA shell (Dock + Board menu + unified Carry & Ledger containers)
   2. `Phase 2`: Map cartographic conventions, `Key`, island focus, & `56px` Clock Strip
   3. `Phase 3`: Unified `Carry` flow (`Your round` + `Hand it over` sub-views + error recovery)
   4. `Phase 4`: `Tell` conformal hand-off + `CardDetail` ruled form & `Chain of hands`
   5. `Phase 5`: `Ledger` (Brief + Supply chains + Second look Tufte plot + Cut-off bridges + Technical details)
   6. `Phase 6`: Accessibility (VoiceOver/ARIA, Dynamic Type XXL, keyboard focus, `prefers-reduced-motion`) & final polish
4. **Hard Rules Restated (Non-Negotiable):**
   - No glow, halos, blur, emoji, or decorative icons; `Atkinson Hyperlegible Next` only; amber (`--lamp*`) means strictly *"ran on this device"*.
   - Never fabricate quotes or deadlines (`verifyQuote` + regex duration gating intact).
   - Never alter canonical Ed25519 signing payloads (`SignedCardPayload`, `SignedRawNotePayload`, `SignedCardSortAttestation`, `SignedSortReceiptPayload`, `"porchlight:cal:v1:"`, `"porchlight:wire:v1:"`).
   - Do not break any existing feature or unit/rules test; run `xcodegen generate` if any Swift files are added/renamed.
5. **Verification Gate:**
   - Web: `cd web && npx tsc -b && npx vitest run && npx oxlint && npx vite build`
   - iOS: `cd ios && xcodegen generate && xcodebuild test -project Porchlight.xcodeproj -scheme Porchlight -destination 'platform=iOS Simulator,name=iPhone 17' -only-testing:PorchlightTests`
   - Firebase Rules: `firebase emulators:exec --only auth,firestore --project demo-porchlight "node firebase/test-rules.mjs"`
   - Browser Visual Verification: capture and inspect screenshots at `390×844` and `1440×900` across **Light**, **Dark**, and **Simulated Offline** states (Home, Tell hand-off, Carry round + sound, Detail + Chain of hands, Ledger).
6. **`Re-plan if` Conditions:** Explicit stop-and-escalate triggers (e.g., if removing a legacy prop breaks an existing E2E test contract, if Clock Strip collides with Dynamic Type XXL on `390×844` without a layout call, or if any underlying Wave 2 data model field required by `Chain of hands` is missing).

---

## 6. Report Format

When finished, output:
1. Paths to `prompts/22-ux-findings.md`, `prompts/23-ui-ux-merge-brief.md`, and any audit screenshots saved.
2. Top 3 UX challenges you raised against `prompts/20-ui-direction-porch-and-round.md` and how `prompts/23-ui-ux-merge-brief.md` resolved them.
3. Exact prompt for the user to paste into the final implementing agent (`"Read prompts/23-ui-ux-merge-brief.md in full and implement Phases 1–6..."`).
