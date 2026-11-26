# Conformal Triage Benchmark Summary (`--mode=replay`)

- **Protocol:** Offline deterministic CI snapshot over pre-recorded outputs (`100` notes)
- **Dataset:** 100 annotated crisis notes across 5 slices (implicit_medical_power=20, compound_multi_household=20, road_hazard_infra=20, colloquial_messy=20, routine_offers_status=20)
- **Evaluation Protocol:** 10 splits (first-half/second-half canonical split + 9 deterministic random 50/50 splits)
- **Distilled Prompt Block Length:** 567 / 900 chars

| Strategy | Target α | Mean λ | Held-out Risk | On-Device Coverage | Cloud Deferral | Critical Recall |
|---|---:|---:|---:|---:|---:|---:|
| static_heuristic_1200 | — | 1.000 | 43.79% | 100.0% | 0.0% | 0.0% |
| conformal_crc_pre_distill | 0.02 | 0.150 | 0.84% | 12.0% | 88.0% | 100.0% |
| conformal_crc_pre_distill | 0.05 | 0.253 | 4.44% | 41.6% | 58.4% | 92.0% |
| conformal_crc_pre_distill | 0.10 | 0.319 | 7.66% | 53.0% | 47.0% | 88.0% |
| conformal_crc_pre_distill | 0.15 | 0.485 | 13.62% | 64.6% | 35.4% | 85.2% |
| conformal_crc_post_distill | 0.02 | 0.379 | 2.00% | 93.4% | 6.6% | 93.9% |
| conformal_crc_post_distill | 0.05 | 0.810 | 4.60% | 99.6% | 0.4% | 86.9% |
| conformal_crc_post_distill | 0.10 | 0.920 | 4.90% | 100.0% | 0.0% | 86.1% |
| conformal_crc_post_distill | 0.15 | 0.920 | 4.90% | 100.0% | 0.0% | 86.1% |
| ablation_no_cue | 0.05 | 0.383 | 2.84% | 31.8% | 68.2% | 98.0% |
| ablation_no_quote | 0.05 | 0.080 | 10.84% | 59.0% | 41.0% | 85.2% |
