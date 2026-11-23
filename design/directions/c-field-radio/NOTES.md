# Direction C — Field Radio (`c-field-radio`)

## Why it fits Porchlight and its audience
When sunlight glares off a cracked phone screen during an outage, low-contrast cream paper or dark night maps wash out fast. Emergency signage typography with bold condensed headers, 2px borders, and oversized red critical bands cuts straight through glare so older residents and responders never misread an urgent need. Treating on-device sorting like a handheld radio telemetry bezel turns offline AI into an unmistakable instrument readout.

---

## Glow Flag
**Zero glow.** Contrast and hierarchy rely strictly on stark value differences, 2px solid borders, and high-visibility emergency color blocks.

---

## Google Fonts (All SIL OFL 1.1)
1. **Barlow Condensed** (`600`, `700`, `800`) — Uppercase signage headers (`SWANNANOA`), massive `CRITICAL` bands, tall numeric tally tiles, street sectors.
2. **Barlow** (`400`, `500`, `600`, `700`) — Upright neighbor quotes (`18px–20px` Semibold), structured grid values, buttons.
3. **JetBrains Mono** (`400`, `500`, `700`) — Obsidian-and-amber local telemetry bars, latencies (`4.3s`), `How this was processed` log table.

- **iOS bundling:** Bundle `BarlowCondensed-SemiBold.ttf` / `Bold.ttf` / `ExtraBold.ttf`, `Barlow-Medium.ttf` / `SemiBold.ttf` / `Bold.ttf`, and `JetBrainsMono-Medium.ttf` / `Bold.ttf` in `Porchlight/Resources/Fonts/` with `OFL.txt` and register in `UIAppFonts`.

---

## Color Tokens

### Light ("Daylight Signage" — default)
| Token | Hex | Usage |
|---|---|---|
| `--bg-canvas` | `#F6F6F2` | Daylight paper ground (`17.61:1` with `--ink`) |
| `--bg-card` | `#FFFFFF` | Dispatch card surfaces |
| `--bg-panel` | `#EAECE8` | Recessed header/panel strips |
| `--ink` | `#0D1013` | Primary ink & `2px` card frame borders |
| `--ink-2` | `#3E454D` | Secondary labels (`9.71:1` on `#FFFFFF`) |
| `--border-mid` | `#9CA4AD` | Internal table rules |
| `--crit-bg` | `#C01D12` | Full-bleed `CRITICAL` header band (`6.13:1` with `#FFFFFF`) |
| `--crit-fg` | `#FFFFFF` | Text on critical band |
| `--crit-tint` | `#FFF0EE` | Critical disagreement row & chip background (`7.36:1` with `--crit-ink`) |
| `--crit-ink` | `#9E160D` | Critical text on light tint |
| `--amber-bezel` | `#141210` | **On-device ONLY** radio instrument bezel |
| `--amber-fg` | `#FFB429` | **On-device ONLY** amber readout on bezel (`10.51:1`) |
| `--amber-ink` | `#854500` | On-device text on `#FFFFFF` (`7.37:1`) |
| `--amber-tint` | `#FFF2D6` | Bracketed quote highlight & `This phone` column (`8.25:1` with `--amber-tint-ink`) |
| `--amber-tint-ink` | `#703A00` | Text inside amber tint |
| `--amber-border` | `#C27400` | Bezel & highlight border |
| `--today-bg` | `#2B333C` | `TODAY` / `NEED` dispatch band (`#FFFFFF` text) |
| `--offer-bg` | `#0E6245` | `OFFER` emergency pine band (`7.36:1` with `#FFFFFF`) |
| `--offer-tint` | `#EBF7F2` | Offer tally box fill (`8.27:1` with `--offer-ink`) |
| `--offer-ink` | `#0B533A` | Offer text on tint |
| `--cloud-bg` | `#0F4C9C` | `CLOUD` dispatch badge & column header (`8.29:1` with `#FFFFFF`) |
| `--cloud-tint` | `#EAF2FC` | Cloud table column & brief box (`8.61:1` with `--cloud-ink`) |
| `--cloud-ink` | `#0C428A` | Cloud text on tint |

### Dark ("Night Watch")
| Token | Hex | Usage |
|---|---|---|
| `--bg-canvas` | `#0B0D10` | Night watch canvas |
| `--bg-card` | `#14181D` | Card surface (`16.45:1` with `#F4F6F8`) |
| `--ink` | `#F4F6F8` | Primary ink |
| `--ink-2` | `#AEB7C2` | Secondary ink (`8.79:1`) |
| `--border-strong` | `#DCE2E8` | High-contrast 2px card borders |
| `--amber-fg` | `#FFB838` | On-device amber readout (`10.33:1`) |
| `--crit-ink` | `#FF7B6B` | Critical text (`7.04:1`) |
| `--offer-ink` | `#5CE2AC` | Offer text (`10.97:1`) |
| `--cloud-ink` | `#7AB8FF` | Cloud text (`8.60:1`) |

---

## Type Scale (Web px / iOS pt)
- **Masthead H1:** `Barlow Condensed` ExtraBold `40px / 38px` (`40pt` `.largeTitle`)
- **Numeric Tally Tiles:** `Barlow Condensed` ExtraBold `26px / 26px` (`26pt`)
- **Card Band Header:** `Barlow Condensed` ExtraBold `15px / 18px` uppercase (`15pt` `.headline`)
- **Neighbor Quote (Hero):** `Barlow` SemiBold `18px–20px / 25px` (`18pt–20pt` `.title3`)
- **Parsed Grid Fields:** `Barlow` Bold `12.5px / 17px` (`13pt` `.subheadline`)
- **Radio Readouts & Stamps:** `JetBrains Mono` Bold `11px–11.5px / 15px` uppercase (`11.5pt` `.caption`)

---

## Spacing, Borders & Radii
- **Outer phone gutters:** `14px`, card stack gap `10px`
- **Card frame:** `2px solid var(--border-strong)`, `4px` corner radius (`3px` on buttons)
- **Band padding:** `7px 11px` with `2px` bottom separator above the quote body (`11px 12px 10px`)
- **Minimum tap target:** `44px × 44px` (`48px` primary buttons)

---

## Semantic Signifiers (Never Color Alone)
- **On-device (`#141210` bezel + `#FFB429` amber):** Strictly reserved for `THIS PHONE SORTS`, `LOCAL UNIT · SORTING ON THIS PHONE…`, `ELENA'S PHONE · 4.4S`, and the `This phone` column.
- **Critical (`#C01D12` full-width band + `#FFFFFF`):** Unmistakable red signage header reading `CRITICAL · NEED · MEDICAL` or `CRITICAL · NEED · POWER`.
- **Cloud (`#0F4C9C` cobalt badge):** `CLOUD AGREES`, `SORTED IN CLOUD · 2.1S`, and `Cloud` Second Opinion column.
- **Offline (`#0D1013` + `#141210` split readout):** `NO SIGNAL · SAVING LOCALLY` paired with `#FFB429` `THIS PHONE SORTS`.

---

## Motion Spec
- **Signature transition — Live Signal Telemetry Lock (Screen 2):**
  1. `Sorting on this phone…`: 8 `.meter-seg` bars inside `.signal-instrument` step opacity (`0.25 -> 1`, `960ms steps(2, end) infinite`, staggered `80ms`).
  2. `Cards landed`: All 8 meter bars lock solid (`opacity: 1`), extracted phrases highlight inside `[bracketed]` amber frames, and the two `.dispatch-card` blocks snap upward (`opacity: 0 -> 1`, `translateY(8px) -> 0`, `180ms cubic-bezier(0.16, 1, 0.3, 1)`, `100ms` stagger).
- **Reduced motion:** Inside `@media (prefers-reduced-motion: no-preference)`. Under reduced motion, meter segments and landed cards render immediately at static full opacity.
