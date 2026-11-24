# Agent C Brief (Moonshot 13): Living Disaster Physics (Dynamic Hazard Topology, Tarjan Isolation Detection, Survival Clocks & Joint Supply + DTN Orienteering)

Read this whole brief, `prompts/00-moonshot-orchestration.md`, `design/porch/NOTES.md`, `web/src/features/map/routing.ts`, `web/src/lib/mapdata.ts`, `web/src/lib/placement.ts`, `web/src/features/map/NightMap.tsx`, and `ios/Porchlight/AI/MergeAdvisor.swift` before writing code.
Do **NOT** edit shared files outside your Wave 1 ownership matrix (`App.tsx`, `NightMap.tsx`, `structurer.ts`, `validator.ts`, `CardItem.tsx`, `CardDetail.tsx`, `NoteStructurer.swift`, `Validator.swift`, `BoardScreen.swift`) during Wave 1; export standalone pure modules + isolated UI views so Wave 2 wires them cleanly.

---

## 1. Scientific Gap & Why Nobody Did This Before

1. **Passive Maps in Active Disasters:** Every crisis mapping app—including Porchlight's current `NightMap.tsx` and `routing.ts`—places static colored pins on an **immutable street graph**. Look at `web/src/features/map/routing.ts`: `computeMatchRoute` happily draws dotted walking routes **directly across a washed-out bridge or a downed live power line** posted on the very same board!
2. **Static Text vs. Physical Decay:** A neighbor note saying *"husband's oxygen battery has 3 hours left"* posted 2.5 hours ago looks identical in urgency sorting to one posted 5 minutes ago unless physical time decay is grounded and ticked deterministically.
3. **Disconnected Logistics vs. DTN Routing:** Academic disaster papers study *either* vehicle routing *or* DTN message ferrying—ignoring that in an offline disaster, **a volunteer walking on foot with a phone IS simultaneously a supply courier AND a Porch Relay network router**.
4. **This Brief Builds an Offline Neuro-Symbolic Physical World Model:**
   - Extracts strictly quote-verified **road hazards**, **verbatim survival clocks**, and **multi-unit supply capabilities** on-device.
   - Mutates the offline OSM street graph dynamically (`AttributedStreetGraph`), healing edges automatically the moment a hazard notice is marked `resolved`.
   - Runs **Tarjan's $O(V+E)$ bridge & connected-component island detection** locally to alert coordinators the instant a washout cuts off a cluster of homes.
   - Synthesizes **multi-hop capacitated supply chains** (e.g., generator + extension cord → medical power need) and solves **Joint Physical-Supply + DTN Data-Mule Orienteering** offline in `< 8 ms`.

---

## 2. Hard Rules & File Ownership

### Universal Invariants (Break None)
- **No fabricated deadlines or hazards:** Every extracted `hazard`, `deadline`, and `supplyCapability` MUST pass `verifyQuote` AND an explicit deterministic structural regex gate (so an LLM can *never* invent a `"3h left"` countdown when the note didn't state a duration).
- **Porch Design System (`design/porch/NOTES.md`, `web/src/styles/tokens.css`):**
  - Severed/blocked street segments on `NightMap` use crisp dashed `--map-crit` (`#ff6b3d`) strokes + hairline cut ticks—**zero glow, zero radial blur, zero pulsing neon halos**.
  - Tarjan cut-island banners and survival clocks use plain `Atkinson Hyperlegible Next` prose on warm paper (`#f6f2ea` / `#1c1a17`) with `--critical` (`#bf3418` / `#ff8a70`), zero icons or emoji.
  - Volunteer walking loops use crisp numbered stops and `--map-offer` (`#8fc9b4`) / `--map-text` (`#ece6da`) dashed routes matching existing `computeMatchRoute` styling.
- **Backward Compatibility:** Never break `buildStreetGraph` or `computeMatchRoute` signatures in `web/src/features/map/routing.ts`—build `AttributedStreetGraph` as a superset/companion in `hazardGraph.ts`.

### Wave 1 Exclusive Ownership (Agent C)
- Web:
  - `web/src/lib/physicsExtractor.ts` & `web/src/lib/physicsExtractor.test.ts`
  - `web/src/lib/survivalClock.ts` & `web/src/lib/survivalClock.test.ts`
  - `web/src/lib/supplyChain.ts` & `web/src/lib/supplyChain.test.ts`
  - `web/src/lib/orienteering.ts` & `web/src/lib/orienteering.test.ts`
  - `web/src/features/map/hazardGraph.ts` & `web/src/features/map/hazardGraph.test.ts`
  - `web/src/features/map/WalkingRoundSheet.tsx` & `web/src/features/map/walkingRound.css`
- iOS:
  - `ios/Porchlight/Domain/PhysicsValidator.swift`
  - `ios/Porchlight/Domain/HazardGraph.swift`
  - `ios/Porchlight/Domain/SurvivalClock.swift`
  - `ios/Porchlight/Domain/SupplyChainSolver.swift`
  - `ios/Porchlight/Domain/VolunteerRoutePlanner.swift`
  - `ios/Porchlight/Views/WalkingRoundSheet.swift`
  - `ios/PorchlightTests/PhysicsValidatorTests.swift`
  - `ios/PorchlightTests/HazardGraphTests.swift`
  - `ios/PorchlightTests/VolunteerRoutePlannerTests.swift`
- Benchmarks:
  - `benchmarks/disaster-physics/run-simulation.ts`
  - `benchmarks/disaster-physics/README.md`

---

## 3. Layer 1 — Grounded Neuro-Symbolic Physical Predicates (`physicsExtractor` / `PhysicsValidator`)

Define standalone prompt fragments + deterministic validators in `web/src/lib/physicsExtractor.ts` and `ios/Porchlight/Domain/PhysicsValidator.swift` (Wave 2 will attach them to `structurer.ts`/`validator.ts` and `NoteStructurer.swift`/`Validator.swift`):

### 3.1 Optional Schema Extensions (All Nullable — `null` Unless Explicitly Stated)
1. **`hazard`:** `{ blockage: "vehicle_only" | "impassable_all" | "live_wire_avoid", quote: string } | null`
   - Examples: `"Bridge washed out, passable only on foot"` → `vehicle_only`; `"Landslide buried Old Toll Rd, nobody can cross"` → `impassable_all`; `"Live power line sparking across Oak St"` → `live_wire_avoid`.
2. **`deadline`:** `{ hoursRemaining: number, resourceLabel: string, quote: string } | null`
   - Examples: `"oxygen tank has 3 hours left"` → `{ hoursRemaining: 3.0, resourceLabel: "oxygen tank", quote: "oxygen tank has 3 hours left" }`; `"generator fuel runs out in 90 mins"` → `hoursRemaining: 1.5`.
3. **`supplyCapability`:** `{ item: string, capacityCount: number, quote: string } | null`
   - Examples: `"can power 3 fridges"` → `{ item: "generator power", capacityCount: 3, quote: "can power 3 fridges" }`; `"100 ft heavy extension cord"` → `{ item: "extension cord", capacityCount: 1, quote: "100 ft heavy extension cord" }`.

### 3.2 Deterministic Anti-Hallucination Gates (Mandatory)
- **Hazard Gate:** Drop `hazard` unless `verifyQuote(hazard.quote, rawText)` returns non-null AND `blockage` is one of the 3 valid enum values.
- **Deadline Gate (Zero Hallucinated Clocks):** Drop `deadline` unless ALL hold:
  1. `verifyQuote(deadline.quote, rawText)` is non-null.
  2. `Number.isFinite(hoursRemaining)` and `0.1 <= hoursRemaining <= 720`.
  3. **`deadline.quote` (or collapsed `rawText` substring around it) matches `EXPLICIT_DURATION_RE`:**
     - `/\b(\d+(?:\.\d+)?|half(?:\s+an?)?|one|two|three|four|five|six|seven|eight|ten|twelve|couple(?:\s+of)?|few)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours|day|days)\b/i` OR `/\b(tonight|before dark|by dark|by sundown|until morning)\b/i`
  4. `resourceLabel` clamped to `<= 40` chars, non-empty.
  5. Compute exact `deadlineAtMs = cardClientCreatedAt + Math.round(hoursRemaining * 3_600_000)`.
- **Supply Gate:** Drop `supplyCapability` unless `verifyQuote(supply.quote, rawText)` is non-null, `item` clamped to `1..40` chars, and `capacityCount` clamped integer in `1..500`.

---

## 4. Layer 2 — Hazard-Aware Street Graph & Tarjan's $O(V+E)$ Cut-Edge / Island Analyzer

Files: `web/src/features/map/hazardGraph.ts` and `ios/Porchlight/Domain/HazardGraph.swift`.

### 4.1 `AttributedStreetGraph` Representation
Using the exact `SNAP_INTERSECTION_M = 3.0` vertex clustering logic from `web/src/features/map/routing.ts` (so distances and intersections match `NightMap` identically), store first-class edge records:
- `StreetEdge`: `{ edgeId: number, u: number, v: number, lengthM: number, streetId: string, streetName: string, midpoint: XY, polyline: XY[], passableFoot: boolean, passableVehicle: boolean, hazardCardIds: string[] }`
- Build adjacency list `adj: Array<Array<{ to: number; edgeId: number; weight: number }>>` pointing into `edges[]`.
- Support lightweight **Swift serialization adapter** so iOS can ingest `BoardMeta` + encoded OSM `StreetGraph` JSON (`map/v1` stored in Firestore offline cache!) identically to Web.

### 4.2 Deterministic Hazard Snapping & Automatic Healing (`applyHazardsToGraph`)
Filter input cards to **active hazards only**: `card.status !== "resolved" && card.hazard != null` (plus fallback check on `duplicateOf` folded cards—if primary is unresolved). Notice: **the instant a coordinator marks a hazard card `"resolved"`, `applyHazardsToGraph` omits it and the street edge heals automatically!**

For each active hazard card with `placement`:
1. **`placement.kind === "house"`:** Look up `building.centroid`; mark edges belonging to `building.streetId` (or any edge whose midpoint is within `40 m` for `impassable_all` / `live_wire_avoid`, or `25 m` across *all* intersecting streets for `live_wire_avoid`!) according to `blockage`:
   - `vehicle_only` → `edge.passableVehicle = false` (`passableFoot` stays `true`)
   - `impassable_all` or `live_wire_avoid` → `edge.passableFoot = false; edge.passableVehicle = false`
2. **`placement.kind === "street"`:** Pick edges on `placement.streetId` whose arc position overlaps `[placement.from, placement.to]` (or if spanning the whole street, pick the midpoint segment / central 1–2 edges of `placement.streetId`) and apply `blockage`.
3. **`placement.kind === "unplaced"`:** No edge mutation (avoid falsely severing streets when location is unknown; record warning `"Unplaced hazard — cannot locate on street map"`).

### 4.3 Tarjan's $O(V+E)$ Bridge & Cut-Island Detector (`analyzeTopology`)
Run on the **foot-passable subgraph** (`edge.passableFoot === true`):
1. **Connected Components & Hub Identification:**
   - Identify `hubNodeIdx`: nearest passable graph node to `map.center` `[0, 0]` (or node adjacent to the component containing the most placed buildings/cards).
   - Compute connected component ID `comp[u]` for every vertex $u \in [0, V)$.
   - An **Isolated Island** is any component $C \neq \text{comp}(\text{hubNodeIdx})$ that contains **$\ge 1$ placed card OR $\ge 1$ building** (snap buildings to their nearest street graph node within `60 m`).
   - Return `IsolatedIsland[]`: `{ componentId, streetNames, buildingCount, cardIds, criticalCardIds, nearestSeveredEdgeMidpoint }`.
2. **Tarjan's Single-Pass DFS for Critical Bridges (Cut-Edges):**
   - Standard `disc[u]`, `low[u]` DFS on the foot-passable subgraph: an edge $(u, v)$ is a bridge iff $\text{low}[v] > \text{disc}[u]$.
   - For each bridge, compute subtree `cutBuildingCount` and `cutCriticalCount` (accumulated during the same DFS post-order traversal in $O(V + E)$ total time!).
   - Flag any bridge protecting `cutCriticalCount >= 1 || cutBuildingCount >= 5` as a `CriticalBridge` (`{ edgeId, streetName, midpoint, cutBuildingCount, cutCriticalCount }`) so coordinators know *before* a single bridge washes out which neighborhoods are single-point-of-failure islands!

### 4.4 Hazard-Aware Routing (`computeHazardAwareRoute`)
- Accepts `mode: "foot" | "vehicle"`.
- Runs Dijkstra using only edges where `mode === "foot" ? edge.passableFoot : edge.passableVehicle`.
- Also compares against unblocked baseline route length to report `detourDeltaM` and `avoidedHazardCardIds` (hazards whose severed edges sit along the baseline shortest path!).
- If target lies inside a Tarjan cut-island (`comp[goal] !== comp[start]`), return `{ reachable: false, isIsolatedIsland: true, straightLineFallbackPoints, avoidedHazardCardIds }` instead of silently drawing a line across a live wire!

---

## 5. Layer 3 — Physical Survival Clocks & Continuous Urgency Decay (`survivalClock`)

Files: `web/src/lib/survivalClock.ts` and `ios/Porchlight/Domain/SurvivalClock.swift`.

1. **Pure Clock Evaluation (`evaluateSurvivalClock(card, nowMs)`):**
   - If `!card.deadline`, return `{ state: "none", remainingMs: null, label: null, urgencyScore: U_base(card.urgency) }`.
   - `remainingMs = card.deadline.deadlineAtMs - nowMs`.
   - States:
     - `remainingMs <= 0` → `state: "overdue"`, `label: "Past stated ${resourceLabel} window by ${formatDuration(-remainingMs)}"` (e.g., `"Past stated oxygen tank window by 20m"`).
     - `0 < remainingMs <= 2 * 3_600_000` → `state: "imminent"`, `label: "~${formatDuration(remainingMs)} left (${resourceLabel})"`.
     - `remainingMs > 2 * 3_600_000` → `state: "ticking"`, `label: "~${formatDuration(remainingMs)} window (${resourceLabel})"`.
2. **Continuous Decay Priority Score $U_{\text{decay}}(c, t)$:**
   $$U_{\text{base}}(c) = \begin{cases} 10 & \text{urgency}=\text{"critical"} \\ 5 & \text{urgency}=\text{"high"} \\ 2 & \text{urgency}=\text{"normal"} \end{cases}$$
   - If `card.deadline != null`:
     $$\Delta t_{\text{hours}} = \max\!\left(-2.0,\; \frac{\text{deadlineAtMs} - t}{3{,}600{,}000}\right)$$
     $$U_{\text{decay}}(c, t) = U_{\text{base}}(c) \cdot \left(1 + \frac{3.0}{1 + \max(0,\; \Delta t_{\text{hours}} / 2.0)}\right)$$
   - Plus **Synergy 11+13 boost:** if `card.needsSecondCheck === true`, multiply priority by `1.15` (`"unverified risk boost"`).

---

## 6. Layer 4 — Multi-Hop Capacitated Supply-Chain Synthesis (`supplyChain`)

Files: `web/src/lib/supplyChain.ts` and `ios/Porchlight/Domain/SupplyChainSolver.swift`.

Pure deterministic solver over open, unresolved, non-duplicate cards + `AttributedStreetGraph`:

1. **Capacitated 1-to-Many Allocation:**
   - Extract each offer's capacity: `card.supplyCapability?.capacityCount ?? 1`.
   - Rank nearby compatible needs (reusing compatibility matrix from `ios/Porchlight/AI/MergeAdvisor.swift` `isCompatibleMatch`!) by hazard-aware walking distance `<= 600 m` and $U_{\text{decay}}$, assigning up to `capacityCount` distinct needs to a multi-capacity offer (e.g., `"1 generator powering 3 medical fridges"`).
2. **2-Offer Compound Chain Discovery (`SupplyChainProposal`):**
   - Explicit auditable bridge rules when direct offer↔need pairing has a physical gap:
     - **Power-Bridge Chain:** `offerA(category: "power")` + `offerB(category: "supplies", text matches cord/cable/inverter/gas/fuel)` → `needC(category: "medical" | "power" | "shelter")` when `dist(offerA, needC) > 25 m` and `dist(offerB, needC) <= 500 m`.
     - **Mobility-Bridge Chain:** `offerA(category: "water" | "food" | "supplies")` + `offerB(category: "transport", text matches truck/van/4wd/atv/boat/cart/wagon)` → `needC(category: "water" | "food" | "medical")` when `dist(offerA, needC) > 250 m` (or requires crossing a `vehicle_only` vs walkable detour).
   - Output `SupplyChainProposal[]` with `{ kind: "capacitated" | "compound_chain", offerIds, needIds, totalWalkMeters, verifiedQuotesSummary, reason }`—all strictly backed by existing card IDs and quotes, presented for **human tap-to-accept**.

---

## 7. Layer 5 — Joint Physical-Supply + DTN Data-Mule Orienteering Solver (`orienteering`)

Files: `web/src/lib/orienteering.ts` and `ios/Porchlight/Domain/VolunteerRoutePlanner.swift`.

### 7.1 Problem Formulation
Given:
- Hazard-mutated `AttributedStreetGraph` (`mode: "foot"`)
- `startNodeIdx` (volunteer's starting hub/street)
- Time budget `budgetMinutes` (`15`, `20`, `30`, or `45` min), `walkSpeedMps = 1.25` (4.5 km/h cautious disaster pace), `dwellMinutesPerStop = 3.0`
- Candidate stops `Stop[]`:
  - Matched/compatible **Supply Pickup (`offer`) → Delivery (`need`) pairs** (with precedence edge `pickup(offer) ≺ dropoff(need)`)
  - Standalone urgent **Needs / Check-ins** (including `needsSecondCheck` or ticking `deadline` cards)
  - **DTN Sweep Waypoints** (representative nodes of street clusters with `lastPeerHeardMs`, optional even if no physical delivery is on that street)
- Per-street DTN Information Gain:
  $$I_{\text{DTN}}(s) = \log_2\!\big(1 + \text{buildingCount}(s)\big) \cdot \min\!\big(12,\; \max(0,\; \text{nowMs} - \text{lastHeardMs}(s)) / 3{,}600{,}000\big)$$
- Trade-off parameter $\beta \in [0, 1]$ (`0.0` = Supplies only, `0.35` = Balanced default, `0.70` = Radio-sweep focus).

Maximize closed-tour objective ($P$ starts and ends at `startNodeIdx`, total walk + dwell time $\le T_{\max}$):
$$J(P) = \sum_{c \in \text{served}(P)} U_{\text{decay}}\!\big(c,\; t_{\text{arrive}}(c)\big) \;+\; \beta \sum_{s \in \text{swept}(P)} I_{\text{DTN}}(s) \;-\; 0.02 \cdot \text{walkMinutes}(P)$$
Notice: passing through a street $s$ along *any* graph edge of the stitched Dijkstra route counts as radio-sweeping $s$ (`MultipeerConnectivity` / BLE ~30 m reach!), giving the solver true **free-ride opportunistic ferrying** awareness!

### 7.2 Fast Deterministic Two-Phase Solver (`< 8 ms` for `<= 40` stops)
1. **Phase 1 — Pairwise Foot-Distance Matrix:**
   Run single-source Dijkstra on the foot-passable `AttributedStreetGraph` from `startNodeIdx` and from each candidate stop's snapped node (`<= 41` nodes, `< 2 ms` in JS/Swift!). Exclude unreachable nodes inside completely severed Tarjan islands (explicitly surface those in `unreachableCriticalCardIds`!).
2. **Phase 2 — Precedence-Safe Greedy Construction + Iterated Local Search (ILS):**
   - *Greedy seed:* Repeatedly insert either (a) the valid `(pickup, dropoff)` pair or (b) the single urgent/DTN waypoint maximizing $\Delta J / \Delta \text{time}$ subject to `totalMinutes(P') <= budgetMinutes`.
   - *ILS refinement (`150` iterations, deterministic `Mulberry32` seed `0x504F5243` so output is 100% reproducible!):*
     - Try precedence-preserving `insert`, `swap`, `relocate`, and bounded `2-opt` reversals (checking pickup precedes dropoff and `totalMinutes <= budgetMinutes`).
     - Keep best solution $P^*$.
   - Stitch exact `MatchRoute` polylines between consecutive stops along the hazard-aware graph (`polylinePoints: XY[]`), plus list `avoidedHazards`, `servedNeeds`, `pickups`, `sweptStreets`, `unreachableCards`, `totalDistanceM`, and `totalMinutes`.

---

## 8. Porch-Style Night Map & Walking Round UI

Files: `web/src/features/map/WalkingRoundSheet.tsx`, `ios/Porchlight/Views/WalkingRoundSheet.swift` (and NightMap styling hooks wired in Wave 2):
- **Map Hazard Visuals (zero glow):**
  - Severed/impassable edge: crisp `5px` `--map-crit` (`#ff6b3d`) dashed line (`strokeDasharray: "6 5"`) with perpendicular endpoint ticks.
  - Vehicle-blocked (walkable): amber/muted dashed line (`#f0ad48`, `"Foot only"`).
- **Tarjan Cut-Island Banner (`BoardView` / `BoardScreen`):**
  - When `isolatedIslands.length > 0`, show one crisp hairline banner: `"2 streets cut off from main roads (14 homes · 2 critical needs) — passable detour unavailable"` in `--critical`, tapping focuses the isolated cards.
- **Survival Clock Row Line:**
  - Plain Atkinson 13.5px line under card words: `"~1h 15m left (oxygen tank)"` in `--critical` (when imminent/overdue) or `--ink-2` (when ticking > 2h), strictly paired with its source quote on expand.
- **Walking Round Planner Sheet (`WalkingRoundSheet`):**
  - Time pills? **NO PILLS!** Use Porchlight underlined horizontal tab links: `15 min` · `20 min` · `30 min` · `45 min`, plus mode switch (`Supplies + radio check` / `Supplies only`).
  - Numbered itinerary rows (`1. Pick up generator cord at 14 Oak St → 2. Deliver to Mrs. Lopez (Elm Rd · ~1h 15m left) → 3. Sweep Bee Tree Rd (no signal 9h) → Return`), showing total distance (`1,340 m · 24 min round`), `"Avoided 1 downed wire on Park St"`, and `"Recompute offline"`.

---

## 9. Reproducible Research Simulation Benchmark (`benchmarks/disaster-physics/`)

`benchmarks/disaster-physics/run-simulation.ts` uses the **real** OpenStreetMap street extract in `web/src/lib/__fixtures__/swannanoa-overpass.json` (`decodeMapV1`):
1. Generates 30 deterministic storm trials with:
   - `3–8` dynamic hazards (bridge washouts, live wires, tree blocks),
   - `15–40` needs (`30%` carrying realistic survival clocks `1.5h – 8h`), `10–20` offers (including multi-capacity generators & extension cords),
   - `3` walking volunteers making `30-min` rounds over `4` simulated storm hours.
2. Evaluates 3 strategies on identical storm realizations:
   - **Baseline A:** Naive Euclidean Nearest-Need (ignores hazards, ignores survival decay, ignores DTN).
   - **Baseline B:** Hazard-Aware Greedy Urgency (avoids severed edges, ignores multi-hop pairing & DTN sweep).
   - **Ours (Porchlight Physics):** Hazard-Aware + Survival Decay + Compound Supply + Joint DTN Orienteering ($\beta = 0.35$).
3. Outputs `benchmarks/disaster-physics/results/summary.md` & `.csv` measuring:
   - **Critical Survival Windows Saved (%)**
   - **Blocked-Hazard Collisions Avoided**
   - **Mean Offline DTN Board Convergence Delay (min)** across isolated pockets
   - **Mean Solver Runtime (ms)** verifying `< 8 ms` mobile budget.

---

## 10. Verification & Test Matrix

### Web (`npx vitest run`)
1. `physicsExtractor.test.ts`:
   - Accepts `"oxygen tank has 3 hours left"` with verified quote; **rejects** AI output claiming `hoursRemaining: 2` when `rawText` has no duration phrase (`"needs insulin"` alone → `deadline: null`).
   - Drops `hazard` or `supplyCapability` whenever quote fails `verifyQuote`.
2. `hazardGraph.test.ts`:
   - Builds `AttributedStreetGraph` from `swannanoa-overpass.json` matching `buildStreetGraph` edge connectivity.
   - Placing an `impassable_all` hazard on a known bridge edge automatically reroutes `computeHazardAwareRoute` around the washout (`detourDeltaM > 0`, `avoidedHazardCardIds` populated).
   - Resolving the hazard card (`status = "resolved"`) immediately restores the original shortest path!
   - **Tarjan verification:** On a lollipop/two-island graph AND on `swannanoa-overpass.json` with a bridge severed, `analyzeTopology` identifies the exact bridge cut-edge and exact `buildingCount` / `criticalCardIds` inside the isolated component.
3. `survivalClock.test.ts`:
   - Monotonically increases $U_{\text{decay}}$ as remaining time shrinks toward `0`; transitions cleanly `ticking -> imminent -> overdue`.
4. `supplyChain.test.ts`:
   - Discovers capacitated 1-to-3 allocation and 2-offer compound chain (`power` + `extension cord` -> `medical` need) while rejecting incompatible pairs.
5. `orienteering.test.ts`:
   - **Precedence invariant:** For every stop pair in output tour, `index(offerPickup) < index(pairedNeedDropoff)`.
   - **Budget invariant:** `totalMinutes <= budgetMinutes` across all tested budgets (`15, 20, 30, 45`).
   - **No-hazard invariant:** Zero edges in stitched output path intersect any foot-impassable edge.
   - **DTN responsiveness:** With $\beta = 0.7$, tour prioritizes stale unvisited street cluster over redundant already-fresh clusters; deterministic seed produces identical tours on repeat calls; runtime `< 15 ms` on 30-stop graph over `swannanoa-overpass.json`.

### iOS (`PhysicsValidatorTests.swift`, `HazardGraphTests.swift`, `VolunteerRoutePlannerTests.swift`)
- Mirror deterministic regex duration guard, Tarjan cut-edge detection, hazard sever/heal toggle, survival decay score parity (`abs(a - b) < 1e-6`), and Orienteering budget/precedence/no-hazard invariants in XCTest.
