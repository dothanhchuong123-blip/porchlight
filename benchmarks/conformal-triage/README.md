# Conformal Hybrid AI Triage Benchmark (`benchmarks/conformal-triage`)

Reproducible evaluation harness for **Moonshot 11: Zero-Logit Conformal Risk Control (CRC / ACI) + Cloud-to-Edge Blind-Spot Distillation** importing directly from [`web/src/lib/conformal.ts`](../../web/src/lib/conformal.ts) and [`web/src/lib/distiller.ts`](../../web/src/lib/distiller.ts) with zero external npm dependencies (requires Node `>= 22.6`; tested on Node `24.18.1`).

## Dataset (`dataset.json`)

`100` annotated disaster neighborhood notes split evenly (`20` per slice):
1. `implicit_medical_power`: life-critical medical & powered-equipment notes without explicit words like `"critical"` or `"emergency"`.
2. `compound_multi_household`: multi-sentence notes combining 2–3 distinct people, needs, or offers across streets.
3. `road_hazard_infra`: downed live wires, washed-out bridges, blocked ambulance routes, and gas leaks.
4. `colloquial_messy`: informal phrasing, abbreviations, and typos (`"no h2o at 18 elm pls"`, `"granny cant get down steps"`).
5. `routine_offers_status`: routine supply offers and open-road status updates that should remain on-device.

## Running

### Offline Deterministic Replay (`--mode=replay`)

Evaluates the exact CRC threshold calibration, Risk–Coverage curve across `α ∈ {0.02, 0.05, 0.10, 0.15}`, static length-heuristic baseline (`length > 1200`), pre- vs. post-distillation coverage uplift, and signal ablation (`no_cue`, `no_quote`) across 10 50/50 calibration/held-out splits:

```bash
node benchmarks/conformal-triage/run-benchmark.ts --mode=replay
```

### Live Gemini Evaluation (`--mode=live`)

Requires `GEMINI_API_KEY` in the environment to query live Gemini responses:

```bash
GEMINI_API_KEY="..." node benchmarks/conformal-triage/run-benchmark.ts --mode=live
```

## Outputs

- `results/risk_coverage.csv`: machine-readable metrics per strategy and target `α`.
- `results/summary.md`: human-readable summary table of held-out marginal risk, on-device coverage, cloud deferral rate, and critical recall.
