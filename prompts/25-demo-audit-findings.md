# Demo Readiness & Audit Findings

Recorded during the pre-submission Web + iOS + Global Map audit on `ios-app-and-hybrid-depth`.

## Findings

1. **Duplicate cut-off street links in board header (`Asheville Road is cut off` twice)**
   - **Where:** `web/src/App.tsx` (`headerIslands`) and `ios/Porchlight/Views/BoardScreen.swift` (`header`)
   - **Severity:** P1 — visibly redundant on the Swannanoa demo board when two separate cut-off islands share the same primary street name (`Asheville Road`).
   - **Status:** fixed

2. **Overlapping `Cut off · N homes` labels on NightMap**
   - **Where:** `ios/Porchlight/Views/NightMapView.swift` (`islandTags`) and `web/src/features/map/NightMap.tsx` (`islandTags`)
   - **Severity:** P1 — observed on iPhone 17 Pro launch screenshot and Web Swannanoa NightMap: multiple orange `Cut off · N homes` labels overlap one another and nearby road labels.
   - **Status:** fixed

3. **Nominatim HTTP 403 when `geocoder.ts` is called from Node scripts**
   - **Where:** `web/src/lib/geocoder.ts` (`geocodeAddress`, `reverseGeocodePlace`)
   - **Severity:** P2 — Node `fetch` sends no custom `User-Agent`, which Nominatim rejects with 403 (`mapdata.ts` already sets `Porchlight/1.0` when `typeof window === "undefined"`).
   - **Status:** fixed

4. **React Hook `exhaustive-deps` lint warning on cold-cache check in `App.tsx`**
   - **Where:** `web/src/App.tsx` (subscription `useEffect` reading `hasConnectedOnce`, `navigatorOnline`, `simulatedOffline`)
   - **Severity:** P2 — adds an `oxlint` `react-hooks/exhaustive-deps` warning because those booleans are read inside the `subscribeCards` callback instead of via refs.
   - **Status:** fixed

5. **No-map `AppHeader` wraps mid-word at `375px` mobile width**
   - **Where:** `web/src/styles/layout.css` (`.app-header__top`, `.app-header__actions`, `.app-header__link`) and `web/src/components/AppHeader.tsx`
   - **Severity:** P1 — observed on `?board=judge-yourname&demo=1` at `375px`: `"Porchlight"`, `"Carry · 0"`, `"Ledger"`, and `"Judge Yourname · Menu"` squeeze onto one row and wrap mid-word (`"Porchlig / ht"`, `"Ledge / r"`).
   - **Status:** fixed

6. **Duplicate cut-off and single-link bridge rows in Calibration / Ledger**
   - **Where:** `web/src/features/calibration/CalibrationPanel.tsx` and `ios/Porchlight/Views/CalibrationSheet.swift`
   - **Severity:** P1 — `Cut-off places & single bridges` lists each edge/component separately (repeating `Single link: Richmond Avenue` ×8 and `Old US Highway 70` ×7).
   - **Status:** fixed

7. **False `"Sending saved notes…"` reconnect banner when 0 notes are pending**
   - **Where:** `web/src/components/StatusBanners.tsx` and `web/src/App.tsx`
   - **Severity:** P2 — toggling simulated offline back off with 0 queued/pending local writes still displayed `"Back online. Sending saved notes…"`.
   - **Status:** fixed

8. **Confusing header copy `"9 posts without a street"` vs list `"No street given (3 notes)"`**
   - **Where:** `web/src/App.tsx` (`unplacedCount` header link)
   - **Severity:** P1 — `unplacedCount` counts all cards with `placement.kind === "unplaced"` (cards not placed onto map geometry), not just cards missing a street name. Renamed to `"N posts off the map"`.
   - **Status:** fixed

9. **`ClockStrip` `"oxygen · past +1"` label collides with first in-window deadline label**
   - **Where:** `web/src/features/map/ClockStrip.tsx` (`MIN_TICK_SEPARATION_PX`, `minWindowX`, alternating row when `overdue.length > 0`)
   - **Severity:** P1 — at `1280px` on Swannanoa Demo, `"oxygen · past +1"` overlaps `"oxygen · Whitson"` because `AXIS_LEFT_PX + 44` is narrower than the multi-word overdue badge.
   - **Status:** fixed

## Notes
- Upstream public Overpass API endpoints (`overpass-api.de`, `lz4.overpass-api.de`, `z.overpass-api.de`) returned `502` capacity errors during live audit probes on Nov 26, while mirrors (`kumi.systems`, `private.coffee`, `maps.mail.ru`) timed out >10s. Live Nominatim (`geocodeAddress`) succeeded 4/4 (Paradise, Paris Le Marais, Shibuya Tokyo, Hội An), and global Overpass -> `processOverpassData` -> `verifyStreet` -> `placeCard` pipelines are verified by deterministic tests (`web/src/lib/mapdata.test.ts`).
- Walking round route pins remain visible on the main NightMap after closing Carry so volunteers can follow their active route on the map.
