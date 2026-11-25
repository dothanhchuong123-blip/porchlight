# Porchlight design system ("porch")

There are two reference screens: `board.html` (the phone board) and `compose.html` (posting a note, including "watch it sort"). Open both in Chrome. The values below are copied from their CSS. When this file and the HTML disagree, the HTML wins.

## The idea in one line
A dark night map where homes asking for help are lit, with a warm paper list of neighbors' own words over it. The phone's work is shown by one amber mark, never by chips.

## Hard rules
- **No icons, no emoji, no glow.** That means no halos, radial-gradient light, blur used as light, or glowing shadows. A lit porch is a **solid** amber house shape. Selection is shown with a crisp outline and by dimming everything else.
- **No chips or pills for meaning.** Urgency, kind and engine are words in colored text, not badges.
- **Amber means only "this ran on this device".** The cloud uses slate (`--cloud-ink`). Never color alone: every color has a word with it.
- **Each note shows three things:** the urgency word, the neighbor's own words (the largest text in the row), and the place and time. At most one extra line (meta *or* the second opinion). Everything else goes in the detail view.

## Color
| Token | Value | Use |
|---|---|---|
| `--night` | `#0c0f13` | map background, top of screen |
| `--road` | `#181d24` | streets (stroke 15, minor 10, round caps) |
| `--house` / `--house-edge` | `#1c2229` / `#262d36` | ordinary homes |
| `--map-label` | `#67717c` | street names, 9.5px, 500, letter-spacing .06em |
| `--map-text` / `--map-text-2` | `#ece6da` / `#9aa2ab` | text on the map |
| `--lamp` | `#f0ad48` | a lit home (asking for help), the amber word on dark |
| `--fire` | `#ff6b3d` | a lit home that needs help now |
| `--share` | `#8fc9b4` | outline of a home that can share |
| `--lamp-edge` | `#dd8f1f` | the 3px amber edge on paper |
| `--lamp-ink` | `#8a5300` | amber text on paper ("This phone", timer) |
| `--lamp-mark` | `rgba(240,173,72,.38)` | quote highlight for on-device sorting |
| `--paper` / `--paper-2` | `#f6f2ea` / `#efe9de` | sheets, a selected row |
| `--ink` / `--ink-2` / `--muted` | `#1a1814` / `#514b43` / `#6d655a` | text (`--muted` is AA-safe on light paper; `--ink-3` `#857d72` is reserved for decorative use only) |
| `--rule` | `#e3dccf` | dividers between notes |
| `--critical` | `#bf3418` | "Needs help now" and hazards |
| `--share-ink` | `#2c6a4f` | "Can share" |
| `--cloud-ink` / `--cloud-mark` | `#3b5878` / `rgba(59,88,120,.16)` | anything the cloud did |
| `--map-hazard` / `--map-hatch` / `--map-wire-band` | `--critical` (`#ff6b3d`) / 35% / 50% | Ordnance Survey hazard strokes, wire exclusion band, cut-off island house hatch |
| `--map-foot` / `--map-stale` / `--map-round` | `--map-text-2` / `--map-text-2` / `--map-text` | foot-only centerline, stale street labels, Vignelli walking round |

Dark mode: the map is always dark. For the paper sheet in dark mode, use `#1c1a17` paper, `#efeae0` ink, `#c9c2b5` ink-2, `#9d968a` ink-3 / muted, and `#34312c` rules. Keep amber and critical at the same lightness so they read on dark (critical `#ff8a70`, lamp-ink `#f0b45a`, cloud-ink `#8fb0d4`).

## Porch & Round Additions (R1–R12)
- **Header & Menu:** Top-left `{Board} · Menu` (`>= 44px`, `1px` bottom hairline) opens a compact Menu (`Boards`, `Ledger`, `Your name`, `Theme`, and optional Demo offline toggle).
- **2-Button Bottom Dock:** Primary `Post a note · works without signal` beside secondary `Carry · {N} · walk or share` (stacking vertically below `360px` or `>=150%` text zoom). Desktop top bar holds `Post a note`, `Carry · {N}`, and `Ledger`.
- **56px Marey Clock Strip:** Renders below Night Header status only when at least 1 unresolved notice has a verified deadline; plots `past`, `Now` to `+12h`, and `+12h+`, switching to a vertical ruled list below `360px` / XXL Dynamic Type.
- **Cartography & Colorblind Safety:** Ordnance Survey hazard strokes (`impassable_all` dashed cut bars, `live_wire_avoid` zigzag + 45° hatch band, `vehicle_only` dotted centerline), diagonal hatched cut-off islands, double-bordered critical lit houses (solid `--fire` + inner `--night` + outer `--map-text` ring), and Vignelli `18×18px` flat paper numbered stop squares. All map interactive targets measure `>= 44×44px`.
- **Chain of hands & Copy Discipline:** Detail views render a ruled field form with honest `Chain of hands` steps derived strictly from stored fields. Primary UI (Tell, Look, Carry, Board Menu, top-level Ledger) bans technical terms (`AI`, `smart`, `magic`, `sync`/`synced`, `conformal`, `DTN`, `fountain`, `Ed25519`, `calibration`, `droplet`, `Base45`, `fps`, `bps`, `DSP`, `Reed-Solomon`, `distilled`, `empirical`, `threshold`, `model family`, `λ`, `GPS`, raw model IDs); those belong strictly inside collapsed `Ledger → Show technical details`.

## Type
**One family: Atkinson Hyperlegible Next** (Google Fonts, OFL), designed by the Braille Institute for low-vision readers. The user chose it on Nov 23 over the earlier Newsreader + Instrument Sans pairing, because this app is used by older people under stress. Every easily confused letter is drawn differently. Zero is always slashed, and the font has no plain-zero alternate, so accept "1Ø0".
- Weights used: 400, 500, 600 and 700, plus 400 italic (for the cloud's quoted evidence).
- Board headline: 32px / 1.12, weight 600, no negative letter-spacing
- Compose title: 23px / 1.15, weight 600
- Neighbor's words on a board row: 19px / 1.3, weight 400
- Note being written: 22px / 1.42, weight 400
- Sorting timer: 52px / 1, weight 400, tabular figures
- Urgency label: 13–13.5px, weight 700
- Meta: 13.5px, ink-3, with names in ink-2 weight 500
- Street heading: 15px, weight 600, with a 1.5px ink rule under it
- Tabs: 14.5px, selected weight 600 with a 2px ink underline; one row that scrolls sideways, never wrapping
- Primary button: 16.5px, weight 600
- Never use monospace or tight negative tracking; this font is spaced for legibility.
- Web: `--font-sans` and `--font-display` in `web/src/styles/tokens.css`. iOS: `PorchlightFont` in `ios/Porchlight/Theme/PorchlightTheme.swift`, with static TTFs in `Resources/Fonts`.

## Layout and shape
- Side gutter 24px. Tap targets ≥ 44px.
- Sheet radius 26px at the top. Buttons 56px tall with radius 16px.
  - Primary: an ink fill with paper text.
  - Secondary: a 1.5px `--rule` border.
- Board: the map fills the top, and the paper sheet sits at 486px on a 390×844 phone. The handle opens it to 118px. The bottom dock fades from transparent to paper and holds "Post a note · works without signal".
- Rows have no box: padding 16px with a 16px left inset for the 3px edge and a 1px rule between rows. Rows are grouped under street headings.

## Words
- Urgency: `Needs help now` (critical), `Needs help today` (ink), `Needs` (ink-2), `Can share` (share-ink), `Update` (ink-3).
- Engine: "This phone will sort your note", "Sorting on this phone", "sorted **on this phone** in 4.1 s", "sorted in the cloud". Never "AI" alone, never "verified".
- Offline: "No signal · sorting **on this phone**". An unsent note says "Not sent yet, will send when there's signal".
- Second opinion: "The cloud took a second look and thinks this is more urgent: *quote*", in `--cloud-ink`, with the quote in italic.
- From a photo: "Copied from a paper note at the church by Sam".

## Motion
- Easing `cubic-bezier(.2,.8,.2,1)`.
- The sheet opens over .45s.
- Sorting: an indeterminate 2px bar sweeps every 1.4s, and the timer counts in 0.1s steps.
- Landed: each quote's highlight draws left to right over .7s, staggered 520ms. Each card rises 14px and fades in over .45s, starting 260ms after its highlight. Number superscripts fade in at the end.
- Map selection: the other homes drop to 45% opacity, and the selected home gets a 2px `--map-text` outline. A dotted walk path appears to a matched offer.
- `prefers-reduced-motion`: no transitions or animations, and every state appears at once.

## Screens these mocks don't cover
Card detail, the map's notice sheet, desktop, first run, the board switcher, create board, the photo flow, and empty and error states. Build these **from this system**: paper sheets, neighbors' words as the largest text, words not chips, one amber edge. Don't introduce a new component style. For desktop, put the map on the left (flexible width) and the paper list on the right (420px), using the same rows.
