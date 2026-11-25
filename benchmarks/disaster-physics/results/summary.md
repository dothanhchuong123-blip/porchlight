# Living Disaster Physics Simulation Results (30 Swannanoa OSM Trials)

Real OpenStreetMap extract: `web/src/lib/__fixtures__/swannanoa-overpass.json` (43 streets, 521 buildings, 338 street nodes, 346 edges).
Setup per trial: `3–8` dynamic hazards (`impassable_all`, `live_wire_avoid`, `vehicle_only`), `15–40` needs (`30%` carrying `1.5h–8h` survival clocks), `10–20` offers, `3` walking volunteers making `30-min` rounds over `4` simulated storm hours (`beta = 0.35`).

| Strategy | Critical Windows Saved (%) | Needs Served (%) | Hazard Collisions | Collisions Avoided | Mean DTN Delay (min) | Mean Runtime (ms) | P95 Runtime (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Baseline A (Naive Euclidean) | 66.1% | 69.9% | 395 | 0 | 90.9 min | 0.07 ms | 0.17 ms |
| Baseline B (Hazard-Aware Greedy) | 64.9% | 65.5% | 0 | 395 | 95.7 min | 0.77 ms | 2.22 ms |
| Ours (Porchlight Physics) | 72.5% | 74.8% | 0 | 395 | 33.5 min | 1.76 ms | 2.93 ms |
