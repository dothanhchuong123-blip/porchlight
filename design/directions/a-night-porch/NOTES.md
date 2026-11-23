# Direction A — Night Porch (`a-night-porch`)

## Why it fits Porchlight and its audience
A blacked-out neighborhood feels disorienting and lonely; turning Porchlight into the literal street map at night makes every neighbor asking for help visible like a warm porch lamp from down the block. Older residents see one large serif door-note at a time in their own words without wading through spreadsheets, while coordinators on laptops scan the whole valley at once alongside cloud summaries. A bright Morning variant is built in for harsh midday glare.

---

## Glow Flag
**`uses glow — your call`**
- **Where used (Dark mode only, `--glow-strength: 1`):**
  1. SVG `<feGaussianBlur stdDeviation="5">` halos behind **on-device** lit houses (`#F5B041` for asking houses, `#E04F3E` for critical houses).
  2. Warm amber box-shadow (`0 0 22px rgba(245, 176, 65, 0.36)`) on the `Sorting on this phone…` card and its animated filament beam in Screen 2.
- **Disabled in Light ("Morning") mode:** `--glow-strength: 0`, `--glow-amber: none`, `--glow-crit: none`.
- **iOS SwiftUI parity:** Apply `.shadow(color: Color(hex: 0xF5B041).opacity(0.36), radius: 14)` on the dark-mode sorting container only when glow is allowed; set radius `0` if glow is turned off.

---

## Google Fonts (All SIL OFL 1.1)
1. **Fraunces** (`400`, `500`, `600`, `700`, normal + italic) — Board title (`Swannanoa`) and hero neighbor quotes.
2. **Plus Jakarta Sans** (`400`, `500`, `600`, `700`) — Interface copy, structured fields, buttons, filters.
3. **JetBrains Mono** (`400`, `500`) — Tabular latencies (`4.3s`), house numbers, `How this was processed` footnote.

- **iOS bundling:** Bundle `Fraunces-VariableFont_SOFT,WONK,opsz,wght.ttf` (or static `SemiBold`, `Medium`), `PlusJakartaSans-VariableFont_wght.ttf`, and `JetBrainsMono-Regular.ttf` / `Medium.ttf` in `Porchlight/Resources/Fonts/` with `OFL.txt` and register in `UIAppFonts`.

---

## Color Tokens

### Dark ("Night" — default)
| Token | Hex | Usage |
|---|---|---|
| `--bg-night` | `#0B0F14` | Primary canvas & night sky |
| `--bg-surface` | `#131922` | Cards on dark screens, composer |
| `--bg-elevated` | `#1A222E` | Inputs, nested controls |
| `--bg-sheet` | `#F6F1E6` | Rising warm ivory door-note sheet |
| `--bg-sheet-alt` | `#EFE8DA` | Secondary buttons on ivory sheet |
| `--ink` | `#F2ECE1` | Primary text on dark (`16.35:1` on `--bg-night`) |
| `--ink-2` | `#A6B0BD` | Secondary text on dark (`8.04:1` on `--bg-surface`) |
| `--sheet-ink` | `#1A1713` | Primary text on ivory sheet (`15.85:1`) |
| `--sheet-ink-2` | `#524B41` | Secondary text on ivory sheet (`7.64:1`) |
| `--border` | `#27313F` | Dark dividers & borders |
| `--sheet-border` | `#DDD4C3` | Sheet card borders |
| `--amber` | `#F5B041` | **On-device ONLY** filament, accent border, map asking fill |
| `--amber-deep` | `#C47A0A` | Map asking stroke |
| `--amber-porch` | `#FFE2A3` | Lit porch square on street edge |
| `--amber-ink` | `#F7BE5E` | On-device text on dark (`10.49:1` on `--bg-surface`) |
| `--amber-tint` | `#261E11` | On-device surface tint on dark (`9.78:1` with `--amber-ink`) |
| `--amber-sheet-ink` | `#8A4500` | On-device text on `#F6F1E6` (`6.36:1`) |
| `--amber-pill-bg` | `#FDECC8` | On-device pill background on ivory |
| `--amber-pill-ink` | `#7A3D00` | On-device pill text (`7.22:1`) |
| `--critical` | `#FF7A6B` | Critical text on dark (`7.55:1`) |
| `--critical-fill` | `#E04F3E` | Critical house fill on map |
| `--critical-deep` | `#A6281A` | Critical house stroke |
| `--critical-sheet-ink` | `#B42318` | Critical text on ivory (`5.84:1`) |
| `--critical-pill-bg` | `#FCE4E1` | Critical pill background on ivory |
| `--offer` | `#70D6B4` | Offer text/outline on dark (`10.06:1`) |
| `--offer-sheet-ink` | `#155E43` | Offer text on ivory (`6.87:1`) |
| `--offer-pill-bg` | `#DEF2EA` | Offer pill background on ivory |
| `--cloud` | `#8AB8FF` | Cloud work text on dark (`8.72:1`) |
| `--cloud-sheet-ink` | `#1D4D9F` | Cloud text on ivory (`7.13:1`) |
| `--cloud-pill-bg` | `#E3EEFC` | Cloud pill background on ivory |

### Map Cartography Tokens
| Token | Dark Hex | Light ("Morning") Hex |
|---|---|---|
| `--map-road` | `#161C24` | `#E4DDD0` |
| `--map-curb` | `#2B3442` | `#B8AE9C` |
| `--map-house` | `#181F29` | `#DBD2C3` |
| `--map-house-edge` | `#273140` | `#BEB3A0` |
| `--map-upd` | `#394454` | `#9E9484` |
| `--map-label` | `#8D98A8` | `#524B42` |
| `--map-num` | `#8C97A7` | `#4A433A` |
| `--map-route` | `#70D6B4` | `#155E43` |

### Light ("Morning" — sunlight variant)
| Token | Hex | Usage |
|---|---|---|
| `--bg-night` | `#EFEAE0` | Warm daylight canvas |
| `--bg-surface` | `#FFFFFF` | Cards & panels (`16.17:1` ink contrast) |
| `--bg-elevated` | `#F5F1E8` | Recessed surfaces |
| `--ink` / `--sheet-ink` | `#171512` | Primary ink |
| `--ink-2` / `--sheet-ink-2` | `#524B42` | Secondary ink (`7.62:1`) |
| `--border` | `#D2C8B7` | Card & panel dividers |
| `--amber-ink` | `#8A4500` | On-device text on `#FFFFFF` (`7.16:1`) |
| `--critical-sheet-ink` | `#B42318` | Critical text (`6.57:1`) |
| `--offer-sheet-ink` | `#155E43` | Offer text (`7.74:1`) |
| `--cloud-sheet-ink` | `#1E4B9E` | Cloud text (`8.22:1`) |

---

## Type Scale (Web px / iOS pt)
- **Board H1:** `Fraunces` SemiBold `32px / 34px` (`32pt` `.largeTitle`) — Desktop `38px`
- **Card Detail Hero Quote:** `Fraunces` Medium `22px / 29px` (`22pt` `.title2`)
- **Door-Note Hero Quote:** `Fraunces` Medium `19px / 25px` (`19pt` `.title3`)
- **Deck Card Quote:** `Fraunces` Medium `16.5px / 22px` (`17pt` `.headline`)
- **UI Body & Summaries:** `Plus Jakarta Sans` Medium `14px–15px / 21px` (`15pt` `.body`)
- **Semantic Pills & Meta:** `Plus Jakarta Sans` Bold `12px / 14px` (`12pt` `.caption`)
- **Technical Footnote & Times:** `JetBrains Mono` Regular/Medium `11.5px / 17px` (`12pt` `.caption2`)

---

## Spacing & Radius
- **Gutters:** `16px` phone (`375px`), `24px–28px` desktop (`1440px`)
- **Card padding:** `14px` (`door-hero`), `13px` (`deck-card`), `16px` (`sort-stage-card` & `detail-sheet`)
- **Gap between cards:** `10px`
- **Minimum interactive target:** `44px × 44px` (`48px` height on primary CTAs)
- **Radii:** `6px` buttons/tiles, `12px` cards, `20px` top corners on rising door-sheet & stage cards, `999px` pills

---

## Semantic Signifiers (Never Color Alone)
- **On-device AI (`#F5B041` / `#F7BE5E` / `#8A4500`):** Always paired with explicit `"Sorted on … phone"`, `"This phone"`, or `"Sorting on this phone…"`. Never applied to cloud work, `Today`, or `Waiting to sync`.
- **Critical (`#FF7A6B` / `#B42318`):** Always paired with the word `Critical` plus a `4px` left accent bar on deck cards and a house porch beacon on the map.
- **Cloud (`#8AB8FF` / `#1D4D9F`):** Cool cobalt blue paired with `Cloud agrees`, `Cloud suggests …`, or `Sorted in the cloud`.
- **Offline (`#1A1F26` + `#261E11` split bar):** Charcoal left half (`No signal since 6:12 pm · notes stay saved`) + amber right ticket (`This phone still sorts`), plus `#26231F` `Waiting to sync — no signal` card pill.

---

## Motion Spec
- **Signature transition — Porch Light Ignite (Screen 2):**
  1. `Sorting on this phone…`: `.filament-beam` translates across `.filament-track` (`transform: translateX(-10%) -> translateX(118%)`, `1300ms ease-in-out infinite alternate`) while `Sorting` is active.
  2. `Cards landed`: Extracted clauses illuminate inline in `--amber-tint` + `--amber-ink`, and `.landed-card` items rise into place (`opacity: 0 -> 1`, `translateY(16px) -> 0`, `320ms cubic-bezier(0.22, 1, 0.36, 1)`, `110ms` stagger on Card 2).
- **Map beacon:** Critical house `.house-ping` runs `3` finite cycles (`2400ms`, `scale(1 -> 3.4)`, `opacity: 0.85 -> 0`) — never an infinite >5s loop.
- **Reduced motion (`@media (prefers-reduced-motion: reduce)` / SwiftUI `accessibilityReduceMotion`):** Animations sit strictly inside `@media (prefers-reduced-motion: no-preference)`. Under reduced motion, `.landed-card` renders immediately at final opacity/position and the sorting state displays a static amber bar.
