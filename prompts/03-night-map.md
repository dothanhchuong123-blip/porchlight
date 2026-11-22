# Agent brief: the night map (real neighborhoods from OpenStreetMap)

Read this whole brief first, then `SPEC.md`, then open `design/night-map-mock.html` in the browser. That mock is the visual target and was approved by the user.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This feature has **Nov 23–24**. Work in the order of section 9 so that something demo-able exists early.

**Do not commit or push.** Report back when done (section 11).

---

## 0. Hard rules (break none of these)
- **No icons or emoji** anywhere: no icon fonts, no SVG icon sets, no emoji. Use text, shape, line and color.
- **No glow.** No blurred halos, radial-gradient blobs, `box-shadow` glows or `filter: blur`. The user rejected a glowing version as "cheap, like a kid designed it". Light is shown as a house that is **filled** (lit) or **not**.
- **Never invent geometry or positions.** Every street and building comes from OpenStreetMap. Every light sits where the data or the poster's GPS puts it, and when the location is uncertain the UI says so (section 5).
- **Don't break what exists.** The compose flow (including the "watch it sort" note markup), the hybrid router, the pending queue, the validator, `marks.ts`, provenance wording and every existing test must keep working. `npx tsc -b`, `npx vitest run` and `npx vite build` must pass.
- No UI kits and no map libraries (no Leaflet, Mapbox, MapLibre or OpenLayers): we draw our own SVG. Small pure helpers are fine. Do not add `d3`.
- TypeScript strict, no `any`. Short comments only where the *why* isn't obvious.
- **Don't do these** (they are other tasks): the duplicate check, the cloud second opinion, the coordinator dashboard, iOS, hosting, README.

## 1. What already exists
- `web/`: Vite 8, React 19, TypeScript 7, `firebase@13.4.0`. Run it with the `web` config in `.claude/launch.json` (http://localhost:5173).
- The board is chosen with `?board=<id>` (`App.tsx`). The demo board today is `elm-valley`, with fictional streets.
- Notices live at `boards/{boardId}/cards/{cardId}`, with free-text `locationHint` (verbatim from the note) and an optional client-only `quote`. Raw notes live at `boards/{boardId}/posts/{postId}`.
- `lib/display.ts` has `streetOf()`, grouping, matches, the brief and provenance. `features/board/*` is the street-grouped list. `features/compose/*` is the compose flow.
- The styles live in `styles/tokens.css`, `base.css`, `layout.css` and `components.css`. Fonts are Public Sans and JetBrains Mono. There is a `--lamp` token family meaning "this ran on the device".
- `web/scripts/seed-demo.ts` is an idempotent seed. Run it with `node --experimental-strip-types scripts/seed-demo.ts` from `web/`.
- `firebase/firestore.rules` already lets signed-in users create `boards/{boardId}` with a `name`.
  - Deploy with `firebase deploy --only firestore --project porchlight-hybrid`.
  - **Firebase Storage is not available** on this project's plan, so store map data in Firestore (section 3).

## 2. Verified facts about the data (don't re-derive)
- OpenStreetMap (OSM) data is downloaded through the public Overpass API at `https://overpass-api.de/api/interpreter`. It is a POST with the form field `data=<query>` and it works from the browser and from the Claude browser pane.
- **Measured coverage, Nov 22.** The test area was Swannanoa, NC (bbox `35.5960,-82.4050,35.6060,-82.3920`, about 1.1 km by 1.2 km, one of the towns hit hardest by Helene). It contains **47 named road ways, 486 buildings, and only 28 elements with `addr:housenumber`**.
  - **Consequence:** the map geometry is complete, but most buildings have **no address**. Placement must fall back gracefully (section 5).
- Overpass is a shared free service. Download **once per board, at board creation**, never per viewer or per page load. A second request on failure is fine. Show a retry state if it is down.
- **GPS works without cell signal**, because it comes from satellites. `navigator.geolocation` works offline on phones, so a post can carry a precise location even with no signal.
- On-device Gemini Nano handles about 4,000 tokens per prompt, so a list of up to ~80 street names fits comfortably.

## 3. Data pipeline: create a board from a real place

### 3.1 Create-board flow (`?create=1`, new `features/create/CreateBoard.tsx`)
A short, calm, two-step screen in the app's existing style.
1. **Where is your neighborhood?**
   - A **Use my location** button calls `navigator.geolocation.getCurrentPosition`, with high accuracy and a 15 s timeout.
   - **Or type an address**, geocoded with Nominatim: `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=…`. Make one request per submit and never on keystroke, to respect their policy.
   - Errors in plain English, e.g. "Couldn't find that address. Try a street and town."
2. **Name the board.**
   - The name is prefilled from the place, e.g. "Swannanoa, Bee Tree Rd area", and is editable.
   - The board ID is a slug of the name plus a short random suffix.
   - Below it, show what will be downloaded: "Streets and buildings within 600 m. About 1 MB, once."

On **Create**:
- Download the map (3.2), process it (3.3), write the board doc and the map doc (3.4), then navigate to `?board=<id>`.
- Show real progress text: "Downloading streets and buildings…", "Drawing 486 buildings…", "Saving the map to the board…".
- Creating a board needs signal. Say so if the phone is offline: "Creating a board needs signal once. After that the map works offline."

### 3.2 Overpass query
The bbox is the center point ± 600 m. Convert metres to degrees with `lat ± 600/110540` and `lng ± 600/(111320·cos(lat))`.

```
[out:json][timeout:25];
(
  way["highway"~"^(primary|secondary|tertiary|residential|unclassified|living_street|service)$"]["name"]({{bbox}});
  way["highway"~"^(residential|unclassified|living_street)$"][!"name"]({{bbox}});
  way["building"]({{bbox}});
  nwr["addr:housenumber"]({{bbox}});
);
out geom tags;
```
- For `service` ways, keep only named ones (driveways and parking aisles clutter the map).
- Handle HTTP 429/504 with **one** retry after 3 s, then show an error with a Retry button.

### 3.3 Processing (`lib/mapdata.ts`, pure functions, unit-tested)
- **Projection.** Use a local equirectangular projection centred on the board point, in metres:
  - `x = (lng − lng0) · cos(lat0) · 111320`
  - `y = −(lat − lat0) · 110540`
  - At this scale it is accurate enough, and simple.
- **Streets.** Group ways by `name` into one street per normalized name. Each street has an ID, display name (OSM `name`), normalized key (3.5), polylines (array of point arrays), and road class.
- **Buildings.**
  - Store the polygon outer ring, simplified with Douglas–Peucker at 0.75 m, plus the centroid.
  - Include `addr:housenumber` and `addr:street` when the building carries them, or when an address node falls inside the polygon.
  - Address nodes that sit outside every building become standalone address points.
- **House side and street assignment (needed for placement).** For every building, compute:
  - the nearest street and the distance to it
  - the side of that street (sign of the cross product along the nearest segment)
  - the parameter along that street's polyline in metres (its "position along the street")
- **Compact encoding.**
  - Quantize coordinates to integers at 0.5 m.
  - Store each ring as a flat delta-encoded integer array joined into a string, e.g. `"12,-4,3,0,…"`.
  - The whole map must serialize to **< 700 KB**. Log the actual size, and if it is over, increase simplification and drop buildings smaller than 15 m².

### 3.4 Firestore
- **`boards/{boardId}`**:
  ```
  { name, center: { lat, lng }, radiusM: 600, createdBy, createdAt,
    mapVersion: 1, streetNames: string[], source: "openstreetmap", osmFetchedAt }
  ```
- **`boards/{boardId}/map/v1`**:
  ```
  { streets: [...], buildings: [...], addresses: [...], bounds, encoding: "q0.5-delta-v1", attribution: "© OpenStreetMap contributors" }
  ```
- **Offline.** The map loads with `getDoc` through the existing persistent cache, so it works offline after the first load. Also read it into memory once per session, not on every render.
- **Rules.**
  - Allow create of the board doc and `map/v1` by any signed-in user, with field type checks.
  - Allow updates only by `createdBy`.
  - Keep all existing rules intact, then deploy.
- **Optional GPS on posts and cards.** Add `geo: { lat: number, lng: number, accuracyM: number } | null` to posts and cards, plus rules validation:
  - `lat` must be in [-90, 90] and `lng` in [-180, 180]
  - `accuracyM` must be ≥ 0 and ≤ 5000

### 3.5 Street-name normalization (`lib/address.ts`, unit-tested)
- **Normalizing a name:**
  - lower-case it and strip punctuation
  - expand suffixes: rd→road, st→street, ln→lane, ct→court, dr→drive, ave/av→avenue, blvd→boulevard, hwy→highway, pl→place, cir→circle, ter→terrace, pkwy→parkway
  - expand directions: n/s/e/w→north/south/east/west
- **`parseAddress(locationHint)`** returns `{ number: number | null, unit: string | null, streetText: string | null }`. It must handle:
  - "22 Elm Rd"
  - "no. 30 Elm Road"
  - "#14 Oak"
  - "Elm Rd near the creek"
  - "corner of Oak and Elm" (returns a street, no number)
  - "14B Oak St" (number 14, unit "B")
- **`matchStreet(streetText, streets)`** compares normalized tokens, accepts the street with the best token overlap at ≥ 0.6, and breaks ties by exact suffix. It returns the street, or null.

## 4. Hybrid AI: snap messy places to real street names (small, real depth)
The model already returns `locationHint` (verbatim, which keeps the compose markup working). Add **one** field to the card item schema in `lib/structurer.ts`:
- `street`: a nullable string, "the official street name from the Known streets list that this item is on, else null".
- **Prompt.** When the board has `streetNames`, append to the prompt (both on-device and cloud):
  ```
  Known streets: Bee Tree Rd, Old US 70, …
  ```
  Add one example to the system prompt where "the road by the creek" or "elm road" maps to the official name.
- **Validator** (`validateStructuredOutput(raw, rawText, knownStreets?)`):
  - Keep `street` only if it exactly matches a name in `knownStreets`, case-insensitive. Otherwise set it to null.
  - Add tests: valid snap, invented street dropped, no list given → null.
- **Placement** uses `street` first and falls back to `matchStreet(parseAddress(locationHint).streetText)`.
- **Persistence.** Save `street` on cards. Add it to the rules as an optional string ≤ 120 chars.
- **Where to show it.** Detail view, "How this was processed": "Street matched: Bee Tree Rd (from 'the road by the creek')". This is visible evidence that the phone's model used local map knowledge with no signal.

## 5. Placement (`lib/placement.ts`, pure, unit-tested; this is the heart of the honesty)
`placeCard(card, map)` returns one of:
```ts
| { kind: "house"; buildingId: string; precision: "gps" | "address" | "estimated" }
| { kind: "street"; streetId: string; from: number; to: number }   // metres along the street
| { kind: "unplaced" }
```
Apply these in order, first match wins:
1. **GPS.**
   - If `card.geo` exists and `accuracyM ≤ 40`, snap to the building whose polygon contains the point, or else the nearest centroid within 30 m. That is a house with precision `gps`.
   - If no building is in range, return `street` on the nearest street, ±20 m around the projected point.
2. **Exact address.** Take the number and street from parsing plus the snap, and find a building or address point with that exact number on that street. That is a house with precision `address`.
3. **Estimated.**
   - On the matched street, collect the known addresses. Keep only those with the same parity, and also require the same side when at least two such addresses exist.
   - With ≥ 2 known addresses that bracket the number, interpolate the position along the street linearly. Then pick the nearest building on that side within 25 m of the street at that position.
   - That is a house with precision `estimated`.
   - With fewer than 2 known addresses, don't guess a house; go to step 4.
4. **Street only.** The street is known but not the house. Return `street` with `from`/`to` covering the middle 40% of the street's length (or the interpolated position ± 40 m when there's one known address nearby).
5. **Unplaced.** No street could be matched.

Tests must cover each branch, parity handling, ties, a GPS point inside a building, a GPS point in the road, low-accuracy GPS being ignored, and a street name the map doesn't have.

## 6. Compose: optional GPS ("This is at my location")
- Under the textarea, add a plain checkbox: **"This is at my location (uses GPS, works without signal)"**.
- Off by default. Remember the last choice in localStorage.
- When it's on, read the position when the user presses Sort, in parallel with sorting so it adds no wait. Save `geo` on the post and on all its cards.
- **Permission denied:** quietly continue without location and show a one-line note: "Location wasn't shared. We'll place it by the street name."
- **No GPS fix after 8 s:** continue without location.
- **Never** read location without the checkbox. The checkbox must say what it does.

## 7. The map screen (match `design/night-map-mock.html`)
### 7.1 Layout
- **Mobile.**
  - The header follows the mock: an eyebrow line with connection state ("No signal since 6:12 pm" / "Connected"), the board name in 34px/700, and a one-sentence status in plain English.
  - Below the header, a text toggle **Map · List**. Map is the default when the board has map data; List is the default for boards without a map (e.g. `elm-valley`).
  - The map fills the space below the header. The existing "Post a need or offer" button stays at the bottom.
  - Tapping a light opens the **notice sheet** over the bottom of the map. The sheet is paper-colored, 4px radius, 10px inset, with the content shown in the mock.
- **Desktop (≥ 900px).** The map takes the left ~60% at full height. The right column holds the list (or the selected notice's detail, as today).
- **Map surface.** The map is **always dark** (it is "the neighborhood at night"), in both light and dark app themes. The sheet and the rest of the UI follow the app theme.

### 7.2 Drawing (SVG, coordinates in metres via `viewBox`)
Use the mock's exact values as tokens (`--map-night #0F1317`, `--map-road #151A1F`, `--map-curb #2A3037`, `--map-house #191E24`, `--map-house-edge #252B33`, `--map-label #6F7882`, `--map-num #454D57`, `--map-lit #E3B26B`, `--map-lit-deep #C98C3E`, `--map-crit #E2774A`, `--map-offer #9CC7BA`, `--map-update #7D8792`). Add them to `tokens.css` with a short comment.
- **Roads.** For each class, draw the curb stroke first, then the road stroke 2px narrower, so 1px curb lines remain. Road widths by class (in screen px at default zoom): primary/secondary 15, tertiary 13, residential 11, service 7. Use round joins.
- **Street names.** Italic Public Sans 9.5px, letter-spacing .08em, `--map-label`, set **inside** the road along the longest straight-ish segment. Rotate the text so it never reads upside down, and skip labels that don't fit.
- **Unlit buildings.** All of them go in **one** `<path>` (combined `d`) with the house fill and a 0.75px edge, for performance.
- **Lit buildings** are separate elements:
  - **Asking (need), normal or high urgency:** fill `--map-lit`, stroke `--map-lit-deep`, plus a 3×3px porch square on the street-facing edge in `#F1CE93`.
  - **Critical need:** fill `--map-crit`, plus two thin 1px square rings that scale out and fade in turn (2.8s cycle, offset 1.4s). This is the only looping animation.
  - **Offer:** no fill, 1.25px stroke in `--map-offer`. Shape carries the meaning, not just color.
  - **Update:** fill `#3A424C`.
  - **Resolved:** drawn as unlit, with a 1px `--map-label` outline.
  - **Several notices on one building:** draw the most urgent and show a mono count "×3" next to it.
- **Precision is visible:**
  - `estimated` houses get a 1px dashed outline instead of a solid one, and the sheet says "approximate location".
  - `street` placements light the road segment from `from` to `to` with a 2px line in the notice's color over the road, plus a label in the sheet: "Somewhere on Bee Tree Rd".
  - `unplaced` notices are listed in the List view and counted in the header ("2 posts without a street"). They never appear on the map.
- **House numbers.** Mono 7.5px `--map-num`, shown only beside lit buildings.
- **Match route.** When the selected notice has a possible match (use `findPossibleMatch`), draw a 1px `--map-lit` path between the two placements.
  - **Prefer a path along streets:** do a shortest path on a graph built from street polylines, splitting at intersections where endpoints are within 3 m. Fall back to a straight line.
  - Animate it with `stroke-dashoffset` over 1.6s, once.
  - Label it with the real walking distance along the path, rounded to 10 m, in a small boxed mono label ("150 m walk").
- **Attribution.** Show "© OpenStreetMap contributors" in mono 9px, bottom-left of the map. This is required by the ODbL licence.

### 7.3 Interaction
- **Pan:** pointer drag. **Zoom:** wheel, pinch (two pointers) and double-tap. Write it by hand with pointer events on the SVG and update the `viewBox`.
- Clamp zoom between fitting the whole board and 6×. Use `touch-action: none` on the map only.
- **Initial view:** fit to the bounds of all lit placements plus 80 m padding, or the whole board if none. Animate to a selected notice, 300ms ease.
- **Keyboard and screen readers.**
  - Each lit placement is a `<g role="button" tabindex="0" aria-label="Critical need: insulin needs to stay cold, 22 Elm Rd, 15 minutes ago">`. Enter or Space opens the sheet, and arrow keys move to the next lit placement in reading order.
  - The List view remains the complete accessible alternative. Put a visually hidden link at the top of the map: "Skip to list of notices".
- `prefers-reduced-motion`: no ping rings and no route draw (show the route immediately).
- **Performance budget:** the first map render under 100 ms for 1,500 buildings on an M1 in Chrome. Measure with `performance.now()` and report the number. Memoize the parsed map and placements.

### 7.4 Header status sentence (plain English, computed locally)
- Template: "**2 houses asking for help, 1 critical.** 3 offering. Last synced 2 min ago."
- When offline, add "through <name>'s phone" only if you have that data; otherwise leave it out. Never claim what you don't know.
- **No open needs:** "No one is asking for help right now. 3 offering."
- **Empty board:** "No posts yet. Post a need or an offer to light up your house."

## 8. Demo board: a real place
- Create a **new** board `swannanoa-demo` from the real center `35.6010, -82.3985` (inside the measured bbox), using the same code path as the create flow. Do it from a small script `web/scripts/create-map-board.ts` that reuses `lib/mapdata.ts`, or through the UI.
- First check in the pane that the area is residential with named streets. If it isn't, move the center up to 500 m to a residential cluster and say so in the report.
- **Rewrite `seed-demo.ts`** so it seeds `swannanoa-demo` with the same eight demo notes, moved onto **real street names from that map**:
  - Keep the people fictional.
  - Use real street names only; **use house numbers only where the map has those addresses**. Otherwise write notes the way people do ("on Bee Tree Rd near the bridge"), so every placement type appears at least once:
    - one `gps` (seed a `geo` inside a real building)
    - one `address`
    - one `estimated` if the data allows it
    - one `street`
    - one `unplaced`
  - Keep the critical insulin need and the generator offer close enough that the match route is visible on one phone screen.
  - Keep `seed-` doc IDs so the seed stays idempotent.
- Leave the `elm-valley` board alone. It has no map and must fall back to the list view cleanly.

## 9. Order of work (stop and check after each)
1. `address.ts` and `mapdata.ts` with tests. Run them against a saved Overpass response for the demo bbox (save it as a test fixture under `web/src/lib/__fixtures__/`, trimmed to under 300 KB).
2. Board creation: the script for `swannanoa-demo`, then the `map/v1` doc, rules, and deploy.
3. Map rendering: static roads, buildings and labels. Screenshot.
4. `placement.ts` with tests, then lit buildings, the sheet, and the Map · List toggle. Reseed. Screenshot.
5. Match route, zoom and pan, keyboard, reduced motion.
6. Compose GPS checkbox, plus the street snap in the structurer and validator, with tests.
7. The create-board UI flow (`?create=1`).
8. Polish pass against the mock at 375px and 1280px.

## 10. Verify before reporting
- [ ] `npx tsc -b`, `npx vitest run` and `npx vite build` pass. List the new test files and the test count.
- [ ] `?board=swannanoa-demo` shows real Swannanoa streets and buildings, styled like the mock: hairline curbs, labels inside roads, no glow anywhere.
- [ ] Every placement type is visible and honest. Dashed outline for estimated, lit road segment for street-only, unplaced counted but not drawn.
- [ ] Tapping the critical house opens the sheet. The route to the generator draws along the streets with a real distance.
- [ ] Offline test: with "Simulate no signal" (`?demo=1`) **and** after a reload, the map still renders from cache.
- [ ] `?board=elm-valley` still works and defaults to the list.
- [ ] `?create=1` creates a working board from a typed address (try "Black Mountain, NC") and from GPS. In the pane, GPS may be denied; report what happened.
- [ ] A Lopez-style note sorted in the cloud fills `street` with an official name when the note says "the road by the creek" and the board knows a matching street. Ask the user to confirm the same on-device in their real Chrome.
- [ ] Measured: map doc size in KB, building count, first render time in ms.
- [ ] Screenshots at 375px and 1280px (map, sheet open, list) in the pane. Fix anything cramped, unbalanced or generic before reporting.
- [ ] "© OpenStreetMap contributors" is visible on the map.

## 11. Report back (keep it short)
- What you built, file by file, in one line each.
- The measurements from section 10.
- Anything you couldn't verify, and why (e.g. on-device Nano isn't available in the pane).
- Any place where the data forced a compromise, e.g. "Bee Tree Rd has no addresses, so the insulin need is placed street-only".
- Don't commit. Don't delete `design/night-map-mock.html`.
