# 24 — Demo readiness fixes (Web + iOS)

You are working in the Porchlight repo (`web/` = React + Vite + Firebase, `ios/` = SwiftUI + Firebase + Apple Foundation Models). The hackathon deadline is **Nov 30, 2026, 2 PM PT**. A readiness audit found the problems below. Fix all of them, then audit the app yourself and fix anything else you find that would make the demo look broken, slow, or confusing.

Read `README.md`, `SPEC.md` and `HACKATHON.md` first. Follow the existing design rules: **no icons or emoji in the UI** (text labels and typography only) and **no glow or halo effects** (porch lights are flat solid shapes).

## Current state (verified on Nov 26)

- `npm test` passes in `web/` (224 tests) and `npm run build` succeeds.
- The iOS `PorchlightTests` suite passes (78 tests) on the iPhone 17 Pro simulator.
- The live site https://porchlight-hybrid.web.app shows the Swannanoa demo board correctly.
- **24 files are modified and uncommitted** on branch `ios-app-and-hybrid-depth`. Don't throw them away; build on top of them.

## Problems to fix

### P0: these break the demo

1. **The iOS simulator shows an empty board.**
   - On launch it shows "Zero porches lit tonight" and stays on "Loading Swannanoa Demo…".
   - The log says `Posts subscription error: Missing or insufficient permissions` and `Failed to exchange debug token`, because the simulator's App Check debug token isn't registered.
   - **Update (Nov 26):** the user has registered the token for the iPhone 17 Pro simulator, and the board now loads there with 50 notes. A different or erased simulator gets a new token and will need registering again.
   - **Don't register tokens yourself.** It is a Firebase security setting, so for any other simulator, tell the user the exact command and wait for them to run it: `firebase appcheck:debugtokens:create <token> --project porchlight-hybrid --app 1:143517054469:ios:6b9b19de162c04ad110e6c`.
   - In code, make the failure visible: when App Check or a permission error blocks loading, show a plain-text message (for example "Can't reach the board: this device isn't verified yet") instead of an endless "Loading…".
   - In the README's iOS section, document a stable debug token: set `FIRAAppCheckDebugToken` in the scheme's environment variables so one registered token covers every simulator.

2. **On a fresh load the web app falsely says it's offline.**
   - When the live site is opened cold, it shows "No signal · saving notes" with 0 cards for about 5 seconds, even though `navigator.onLine` is true. The board appears once Firestore connects.
   - Fix the offline detection, around `StatusBanners.tsx`, `App.tsx` and wherever `isOffline` is derived. Treat "connecting" as its own state (for example "Connecting…"), separate from "No signal". Only claim offline when the browser reports offline, the demo toggle is on, or the connection has truly failed after a timeout.
   - While cards are loading, show the cached board or a loading state, never a misleading "0 need help now".

3. **Local dev web gets 429 errors from App Check.**
   - On `localhost:5173` there are about 19 `429` responses from `content-firebaseappcheck.googleapis.com`, because `web/src/lib/firebase.ts` sets `FIREBASE_APPCHECK_DEBUG_TOKEN = VITE_APPCHECK_DEBUG_TOKEN || true`.
   - Stop the retry storm: back off, and log a single clear console message saying a debug token must be registered.
   - Document the setup in the README. Don't put any token in the repo.

### P1: works only in some places, or breaks intermittently

4. **The map server (Overpass) is flaky, and a 502 error isn't retried.**
   - `fetchOverpassMap` in `web/src/lib/mapdata.ts` retries only on 429 and 504. During the audit, 502 errors happened repeatedly, including for Swannanoa itself.
   - Retry on 429, 502, 503, 504 and on network errors, with backoff (for example 2 s, then 5 s).
   - Fall back to a mirror endpoint, such as `https://overpass.kumi.systems/api/interpreter` or `https://overpass.private.coffee/api/interpreter`.
   - Respect the AbortSignal.
   - In `CreateBoard.tsx`, show plain-text progress, and a clear error with a "Try again" button.

5. **Maps for dense cities are too big.**
   - Paris (Le Marais) produced a **965 KB** map even after the most aggressive simplification, over `MAX_MAP_BYTES` (700 KB) and close to Firestore's 1 MiB document limit. Tokyo (Shibuya) never finished.
   - `processOverpassData` currently gives up after 4 simplification attempts and returns whatever it has. Make it guarantee the size limit by stepping down in this order:
     1. Drop buildings smaller than a set area.
     2. Drop unnamed service roads.
     3. Limit the number of buildings, keeping those nearest the centre.
     4. As a last resort, shrink the radius from 600 m toward 300 m.
   - Make sure the saved board records the radius it actually used, and that the map renders correctly at that radius.
   - Add tests, using a synthetic dense fixture, that check the output is always under the limit.

6. **Board IDs lose non-English letters.**
   - `buildBoardId("Hội An, Đường Quảng Nam area")` gives `h-i-an-ng-qu-ng-nam-area-xxxx`.
   - Transliterate before slugging: normalize to NFD, strip combining marks, and map special letters such as `đ→d`, `ß→ss`, `ø→o` and `æ→ae`.
   - Keep the display name in its original script. For scripts with no Latin form (Japanese, Arabic and so on), fall back to `board-xxxx` and keep the readable name.
   - Add tests.

7. **Matching street names in notes is built around English.**
   - `normalizeStreetName`, `parseAddress` and `matchStreet` in `web/src/lib/address.ts`, and `verifyStreet` in `validator.ts`, assume English street types ("Ave", "St", "Rd").
   - Make matching accent-insensitive and tolerant of a street type that comes before the name, such as "Đường", "Rue", "Calle", "Via" or "Avenida".
   - A note saying "need water on Anh Duc" should match `Đường Anh Đức`, and "rue de Rivoli" should match `Rue de Rivoli`.
   - Make the same change in iOS `Validator.swift`, and keep the shared test vectors in `shared-vectors/` in sync.

8. **Areas with no building data look broken.**
   - Hội An returned 0 buildings. Make sure the night map, the porch lights and the placement of notes still look intentional with streets only.
   - Make sure a board with **no map at all** shows a usable list instead of an empty canvas. This includes the `?board=judge-yourname` flow in the README.

9. **The demo story only works on `swannanoa-demo`.**
   - The seeded notes and the re-timing of the countdown clocks are hard-coded through `DEMO_BOARD_ID` (web `survivalClock.ts`, iOS `SurvivalClock.swift`) and `web/scripts/seed-demo.ts`.
   - Make the seed script take `--board <id>` (and use the board's real street names from its saved map), so a demo can be seeded onto any board that has been created.
   - Make the clock re-timing apply to any board that is flagged as a demo, not only one hard-coded ID.

### P2: gaps a judge may notice

10. **iOS can't create a board.** It can only join a board ID that was made on the web.
    - Add a "Start a board here" flow on iOS that does what web does: look up an address or use GPS, download the Overpass map, encode it with the same `q0.5-delta-v1` format, and write `boards/{id}` and `boards/{id}/map/v1`.
    - Match the web encoding exactly, and add a test that checks iOS and web produce the same output for a fixture.
    - If this can't be done safely before the deadline, at least add a clear text line on iOS: "New boards are started on the web at porchlight-hybrid.web.app".

11. **Build warnings.**
    - `vite build` warns about `INEFFECTIVE_DYNAMIC_IMPORT` for `conformal.ts` and `structurer.ts`, and about a large chunk.
    - Either make the lazy loading actually take effect or remove the pointless dynamic imports.

## Then: audit for anything else that's still not right

After fixing everything above, walk through the full judge demo yourself on **both** platforms and fix whatever looks broken, slow or confusing.

**Web:** `?board=swannanoa-demo&demo=1`, run through these steps:
1. Load the page cold.
2. Post each "Try a sample" chip.
3. Open a note's details.
4. Walking round / Carry.
5. Calibration panel.
6. "Simulate no signal", then reload while offline.
7. Post a note while offline.
8. Reconnect and check the note syncs.

**iOS:**
1. First run.
2. Board.
3. Compose.
4. Demo sheet toggles ("Simulate offline", "Simulate no model on this phone").
5. Night map.
6. Walking round.
7. Carry.
8. Relay, and zero-radio share.

**New board outside Swannanoa:**
1. Create a board in Paradise, CA.
2. Create one in a dense city centre.
3. Create one in a non-English place.
4. Post a note naming a real local street on each, and check it gets placed on the map.

For each problem you find:
- Check the console and logs for errors.
- Check that every text label is readable at mobile width (375 px) and desktop width.
- Check that no step takes more than about 2 s without visible feedback.
- Check that nothing reads "0" or "No signal" when that isn't true.

Write each problem down in `prompts/25-demo-audit-findings.md` (what, where, severity) before you fix it, then mark it fixed.

## Rules

- **Never** write test boards or seed data to the production Firestore without asking first. Use the Firebase emulators (`firebase emulators:exec --only auth,firestore`) or pure-function tests for pipeline checks.
- Don't register App Check tokens, change Firebase security rules, or deploy without the user's explicit OK. When it's time to deploy (`firebase deploy --only hosting`), ask first.
- Keep both platforms consistent: if you change shared logic (address matching, map encoding, survival clock, validator), change both web and iOS and update `shared-vectors/`.
- Add or update tests for every behaviour change.

## Done when

- `cd web && npm test && npm run lint && npm run build` passes with no new warnings.
- `xcodebuild test -project ios/Porchlight.xcodeproj -scheme Porchlight -destination 'platform=iOS Simulator,name=iPhone 17 Pro'` passes.
- The Swannanoa board loads with notes on the iOS simulator, once the user has registered the token.
- A cold load of the web app never shows a false "No signal".
- `processOverpassData` always returns a map ≤ 700 KB, and board creation survives a single Overpass 502.
- Paradise, a dense city and a non-English place each produce a valid board, with readable IDs where possible, and a local street in a note gets matched.
- `prompts/25-demo-audit-findings.md` lists every problem you found and its status.
- Report back:
  - what changed, file by file;
  - what you couldn't fix and why;
  - the exact commands the user must run (token registration, deploy).

Commit in logical chunks on `ios-app-and-hybrid-depth`, but don't push or deploy without asking.
