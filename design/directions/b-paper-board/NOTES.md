# Direction B — Paper Board (`b-paper-board`)

## Why it fits Porchlight and its audience
During a disaster outage, churches and neighbors literally tape handwritten 3x5 index cards onto plywood boards — Porchlight extends that exact community ritual onto a phone without forcing older residents to learn software jargon. Putting handwritten neighbor quotes on top of ruled paper cards while typeset AI fields organize beneath them makes the photo-of-a-paper-note feature feel completely native. On laptops, coordinators get a crisp two-column bulletin desk they can scan in seconds.

---

## Glow Flag
**Zero glow.** Do not add text glow, card aura, or neon shadows anywhere in this direction. Elevation comes purely from crisp `1px` cardstock borders and natural drop/stack shadows.

---

## Google Fonts (All SIL OFL 1.1)
1. **Bitter** (`500`, `600`, `700`) — Board headings, folder tabs, sheet labels.
2. **Kalam** (`400`, `700`) — Handwritten neighbor quotes. **Minimum size: `18px` (`18pt` on iOS) with `line-height: 1.48+`** so handwriting stays crisp in daylight and on cracked phones.
3. **IBM Plex Sans** (`400`, `500`, `600`, `700`) — Structured AI fields, buttons, summaries.
4. **IBM Plex Mono** (`400`, `500`, `600`) — Rubber provenance stamps (`4.3s`), coordinates, processing log.

- **iOS bundling:** Bundle `Bitter-VariableFont_wght.ttf`, `Kalam-Regular.ttf`, `Kalam-Bold.ttf`, `IBMPlexSans-Regular.ttf` / `SemiBold.ttf` / `Bold.ttf`, and `IBMPlexMono-Regular.ttf` / `SemiBold.ttf` in `Porchlight/Resources/Fonts/` with `OFL.txt` and register in `UIAppFonts`.

---

## Color Tokens

### Light ("Cork & Cream" — default)
| Token | Hex | Usage |
|---|---|---|
| `--bg-board` | `#E8DFCE` | Cork/linen board ground (`rgba(110, 88, 56, 0.08)` CSS dot grain) |
| `--bg-card` | `#FFFDF7` | Index card stock (`16.83:1` contrast with `--ink`) |
| `--bg-card-photo` | `#FAF2E1` | Manila paper card tint for `From a photo of a paper note` |
| `--bg-card-sub` | `#F6F0E2` | Folder tabs & Second Opinion slip |
| `--ink` | `#1F1B16` | Primary printed ink |
| `--ink-pen` | `#1B2840` | Fountain-pen navy for neighbor handwriting (`14.50:1`) |
| `--ink-2` | `#574F45` | Secondary card metadata (`7.91:1`) |
| `--ink-board-2` | `#4A4237` | Secondary text directly on cork (`7.47:1`) |
| `--border-card` | `#D3C8B5` | Card edge & ledger rules |
| `--rule-red` | `#D98E87` | Index card top red margin line |
| `--rule-blue` | `#DDE5EE` | Index card ruled horizontal lines |
| `--amber-bg` | `#FCECC9` | **On-device ONLY** stamp fill (`7.72:1` with `--amber-ink`) |
| `--amber-border` | `#C47A0A` | On-device stamp border & highlighter rule |
| `--amber-ink` | `#6E3D00` | On-device stamp text |
| `--amber-hl` | `#FCE5AA` | Inline quote highlighter background |
| `--critical-bg` | `#FDE9E7` | Critical pill background (`7.36:1` with `--critical-ink`) |
| `--critical-ink` | `#961911` | Critical text |
| `--critical-bar` | `#A61D14` | `4px` top edge bar on critical index cards |
| `--today-bg` | `#ECE7DD` | Today / normal badge background |
| `--today-ink` | `#3E3932` | Today / normal badge text |
| `--offer-bg` | `#E4F3EC` | Offer pill background (`7.46:1` with `--offer-ink`) |
| `--offer-ink` | `#14573B` | Offer text |
| `--offer-bar` | `#1A6E4B` | `4px` top edge bar on offer cards |
| `--cloud-bg` | `#E7F0FA` | Cloud pill background (`7.85:1` with `--cloud-ink`) |
| `--cloud-ink` | `#1C478B` | Cloud text |
| `--offline-bg` | `#241F19` | Offline tape bar & `Waiting to sync` stamp (`14.28:1`) |
| `--offline-ink` | `#F5EFE4` | Text on offline tape |
| `--offline-amber` | `#F7BE5E` | On-device ticket on offline tape (`9.71:1`) |

### Dark ("Evening Board")
| Token | Hex | Usage |
|---|---|---|
| `--bg-board` | `#191612` | Warm charcoal board |
| `--bg-card` | `#25211B` | Card surface (`13.74:1` with `--ink`) |
| `--bg-card-photo` | `#2C261D` | Photo-sourced card stock |
| `--ink` | `#F3EDE2` | Primary ink |
| `--ink-pen` | `#EAE4D8` | Handwriting ink |
| `--ink-2` | `#B8AEA0` | Secondary ink (`7.32:1`) |
| `--amber-bg` | `#362811` | On-device stamp fill |
| `--amber-ink` | `#F5BC5B` | On-device text (`9.32:1`) |
| `--critical-ink` | `#FF8A7A` | Critical text (`6.99:1`) |
| `--offer-ink` | `#7ED4AE` | Offer text (`9.08:1`) |
| `--cloud-ink` | `#8BB8FF` | Cloud text (`7.93:1`) |

---

## Type Scale (Web px / iOS pt)
- **Board H1:** `Bitter` Bold `31px / 33px` (`31pt` `.largeTitle`) — Desktop `36px`
- **Card Detail Quote:** `Kalam` Regular `21px / 31px` (`21pt` `.title2`)
- **Board Card Quote:** `Kalam` Regular `19px / 28px` (`19pt` `.title3`)
- **Card Summary Line:** `IBM Plex Sans` SemiBold `13.5px / 19px` (`14pt` `.subheadline`)
- **Stamps & Footnote:** `IBM Plex Mono` Medium `11px / 15px` (`11.5pt` `.caption`)

---

## Spacing, Radius & Tactile Surface Rules
- **Phone gutters:** `14px`, card gap `12px`, card internal padding `10px 14px 13px`
- **Radius:** `4px` on index cards, `8px` top radius on folder tabs
- **Stacked multi-report cards:** Apply `box-shadow: 4px 4px 0 #F4EFE3, 5px 5px 0 #C8BCA8, 0 5px 12px rgba(45,34,18,0.09)` + `Reported by 2 neighbors` stamp
- **Dog-ear sync corner:** Top-right CSS gradient corner fold + `Waiting to sync — no signal` charcoal stamp
- **Minimum tap target:** `44px × 44px` (`48px` primary buttons)

---

## Semantic Signifiers (Never Color Alone)
- **On-device (`#FCECC9` / `#6E3D00`):** Always printed as a bordered monospace stamp (`Sorted on … phone`, `This phone`, `Read from photo & sorted on this phone`).
- **Critical (`#FDE9E7` / `#961911`):** `4px` crimson top bar + `Critical` stamp.
- **Cloud (`#E7F0FA` / `#1C478B`):** Cobalt bordered postmark (`Cloud agrees`, `Cloud suggests Critical`, `Sorted in the cloud`).
- **Offline (`#241F19`):** Full-width dark tape strip (`No signal · cards saved on this phone`) paired with `--offline-amber` (`#F7BE5E`) ticket (`This phone still sorts`).

---

## Motion Spec
- **Signature transition — Highlighter Stroke & Pinned Cards (Screen 2):**
  1. `Sorting on this phone…`: `.ink-sweep-fill` scales horizontally (`scaleX(0.08 -> 1)`, `1350ms ease-in-out infinite`) inside `.ink-sweep-track`.
  2. `Cards landed`: Clauses highlight in `--amber-hl` (`#FCE5AA`), and the two 3x5 `.index-card` outputs settle smoothly into place (`opacity: 0 -> 1`, `translateY(18px) -> 0`, `340ms cubic-bezier(0.2, 0.9, 0.3, 1)`, `120ms` stagger).
- **Reduced motion:** Inside `@media (prefers-reduced-motion: no-preference)`. Under reduced motion, cards and highlights appear immediately at full opacity with no movement.
