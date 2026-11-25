# Living Disaster Physics Benchmark (`benchmarks/disaster-physics`)

Reproducible multi-volunteer disaster logistics & DTN convergence simulation importing directly from [`web/src/features/map/hazardGraph.ts`](../../web/src/features/map/hazardGraph.ts), [`web/src/lib/survivalClock.ts`](../../web/src/lib/survivalClock.ts), [`web/src/lib/supplyChain.ts`](../../web/src/lib/supplyChain.ts), and [`web/src/lib/orienteering.ts`](../../web/src/lib/orienteering.ts) on the real Swannanoa OpenStreetMap extract ([`swannanoa-overpass.json`](../../web/src/lib/__fixtures__/swannanoa-overpass.json)), with zero external npm dependencies (Node `>= 22.6`).

## Simulation Design

Across `30` deterministic storm trials over `4` simulated storm hours (`3` walking volunteers making `30-min` rounds):
- `3–8` dynamic road/wire/bridge hazards (`impassable_all`, `live_wire_avoid`, `vehicle_only`)
- `15–40` neighbor needs (`30%` carrying explicit survival clocks between `1.5h` and `8.0h`)
- `10–20` supply offers (including multi-capacity generators & extension cords)

Compares:
1. **Baseline A (Naive Euclidean):** Ignores road hazards, survival decay, and DTN staleness.
2. **Baseline B (Hazard-Aware Greedy):** Avoids severed edges, ignores survival decay and DTN sweep gain.
3. **Ours (Porchlight Physics):** Full `AttributedStreetGraph` + survival decay $U_{\text{decay}}$ + capacitated pairing + Joint DTN Orienteering ($\beta = 0.35$).

## Running

```bash
node benchmarks/disaster-physics/run-simulation.ts
```

## Outputs

- `results/summary.md`
- `results/summary.csv`
