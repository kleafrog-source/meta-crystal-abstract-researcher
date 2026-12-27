# Service Bay index matrix

This document records the current artifact-routing rules and the read-only status audit exposed in Service Bay. Refreshing the audit reads manifests, catalogue snapshots and row metadata only; it does not load an embedding model or start a rebuild.

## Service Bay operations versus application rebuild

The root `rebuild.py` rebuilds the application. It does not prepare parameter artifacts or vectorize them. Service Bay `Prepare source files` is an explicit UI action; it prepares and verifies model-free inputs. The `Vectorize` actions create model-backed candidate artifacts, `Finalize` validates saved candidate files, and `Connect` changes an active pointer. None of these data operations is triggered by an application rebuild.

## Active pointers

Qwen and EmbeddingGemma use separate pointer files. `data/combinatorial-genesis/datasets/latest.json` selects the Qwen dataset version and Qwen bundle; `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` selects the Gemma version and Gemma bundle. Candidate IDs are dynamic. Resolve them from the pointer fields (`qwen_bundle_path` / `runtime_atom_index_path` and `gemma_bundle_path`) and inspect the selected bundle manifest before describing its artifacts as active.

When a pointer has no managed bundle and does not require one, readers can fall back to the legacy `v3/` locations. A file existing in a fallback directory does not establish that runtime selected it.

## Artifact paths and builders

| Bank / artifact | Encoder | Active store selected by pointer | Builder / job |
|---|---|---|---|
| Composite text retrieval | Qwen3 `qwen3-embedding:0.6b` | `datasets/latest.json` → `maintenance/<candidate>/artifacts/qwen3/composite-index/{manifest.json,rows.json,embeddings.f32}`; fallback `v3/composite-index/` | Service Bay `composite`; `src/lib/rag-v3/managed-rebuild.ts` |
| Text retrieval | EmbeddingGemma 2 `embeddinggemma-2:740m` | `datasets/embeddinggemma2-latest.json` → `maintenance/<candidate>/artifacts/embeddinggemma2/text-index/{manifest.json,rows.json,embeddings.f32}`; fallback `v3/embeddinggemma2-text-index/` | Service Bay `embeddinggemma2_text`; `src/lib/rag-v3/managed-rebuild.ts` |
| Live axes / a_home | Qwen3 | Qwen bundle `.../artifacts/qwen3/anchors/anchors_build.json`; fallback `v3/anchoring/anchors_build.json` | Service Bay `anchors`; `python_engine/anchoring_v3/build_anchors.py` |
| Live axes / a_home | EmbeddingGemma 2 | Gemma bundle `.../artifacts/embeddinggemma2/anchors/anchors_build.json`; fallback `v3/embeddinggemma2/anchors/anchors_build.json` | Service Bay `gemma2_anchors`; same builder with Gemma rows/vectors |
| Range values | Qwen3 | Qwen bundle `.../artifacts/qwen3/value-anchors/{manifest.json,embeddings.f32}`; fallback `v3/value-anchors/` | Service Bay `range`; `python_engine/anchoring_v3/build_value_anchors.py` |
| Select options | Qwen3 | Qwen bundle `.../artifacts/qwen3/value-anchors/{select-options.json,select-options.f32}`; fallback `v3/value-anchors/` | Service Bay `select`; same builder |
| Range values | EmbeddingGemma 2 | Gemma bundle `.../artifacts/embeddinggemma2/range-anchors/{manifest.json,embeddings.f32}` | Service Bay `gemma2_range`; same builder with Gemma input/output arguments |
| Select options | EmbeddingGemma 2 | Gemma bundle `.../artifacts/embeddinggemma2/range-anchors/{select-options.json,select-options.f32}` | Service Bay `gemma2_select`; same builder |
| Relations | Qwen3 | Qwen bundle `.../artifacts/qwen3/relations/{manifest.json,embeddings.f32}`; fallback `v3/relations/` | Service Bay `relations`; `python_engine/anchoring_v3/build_relation_anchors.py` |
| Relations | EmbeddingGemma 2 | Gemma bundle `.../artifacts/embeddinggemma2/relations/{manifest.json,embeddings.f32}` | Service Bay `gemma2_relations`; same builder with isolated Gemma output |
| Runtime atoms | Qwen3 | `datasets/latest.json` → its `runtime_atom_index_path`, normally within `maintenance/<candidate>/artifacts/qwen3/runtime-atoms/`; legacy fallback `indexes/<version_id>/` | Service Bay `atoms`; `python_engine/build-combinatorial-runtime-index.py` |
| Runtime atoms | EmbeddingGemma 2 | Gemma bundle `.../artifacts/embeddinggemma2/runtime-atoms/` | Service Bay `gemma2_atoms`; same builder with Gemma output |
| Audio candidates | CLAP | `data/combinatorial-genesis/audio-clap-index/index.json` and its vector/cache files | `python_engine/sidecar.py audio_index`; shared modality index |
| Spectrogram/image candidates | SigLIP2 | `data/combinatorial-genesis/morpho-siglip/{manifest.json,rows.json,embeddings.f32}` | `python_engine/morpho_siglip.py build-index`; shared modality index |

Qwen and Gemma write to separate bundles. The Gemma range builder embeds full value texts directly; Qwen keeps its factorized path. A pointer selects the active bundle; Service Bay preparation/vectorization alone does not connect it.

## Counts and freshness

- Text/composite and live-axis counts are checked against the pinned current-catalogue snapshot used by the candidate bundle. Do not copy a parameter count from an old generated catalog snapshot into this matrix.
- Range anchors are five vectors for every active `Range` parameter with numeric minimum and maximum. Select anchors are one vector for every active Select option.
- Relations contain 12 relation vectors; expected parameter count is validated separately through the source snapshot fingerprint and relation bindings.
- Runtime atom counts come from the version manifest selected by the corresponding encoder pointer after removing atoms whose non-empty source list becomes empty. They are a separate structural source and are not expected to equal the live parameter count.
- CLAP indexes one lexical text per eligible parameter from its active parameter snapshot.
- SigLIP2 uses the canonical acoustic eligibility rules in `python_engine/morpho_siglip.py` (acoustic layers/scopes and non-acoustic namespace exclusions).

The status audit reports row count, expected count, built time, data fingerprint and vector fingerprint. Data freshness uses the source snapshot hash when the manifest provides one, plus source count and version identity. Vector freshness checks encoder model and dimensions. Missing artifacts are `missing`; undersized artifacts are `partial`; changed source data is `stale_data`; changed model/dimension policy is `stale_vectors`; complete matching artifacts are `ready`. Legacy manifests without a source snapshot hash still receive count/version checks and show an unavailable data fingerprint.

## Banks

`text.qwen.resolved` uses the selected Qwen composite plus Qwen live/range/select anchors. `text.gemma.awtd` and `audio.gemma.awtd` use the selected Gemma text parameter index and retain catalogue defaults. `text.gemma.resolved` and `audio.gemma.resolved` use Gemma-space anchors only when the corresponding Gemma artifact is ready; otherwise values fall back to defaults. `audio.clap.resolved` and `spec.siglip.resolved` use their single-modality pipelines. `spec.gemma.*` is reported as partial/stub; it does not route SigLIP vectors through Gemma.

## Runtime atom source

Qwen runtime atoms resolve their dataset through `data/combinatorial-genesis/datasets/latest.json`; Gemma runtime atoms resolve through `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json`. Each selected pointer supplies its own `version_id`, runtime artifact location and bundle metadata. Inspect both pointers and the manifests they select before concluding that the encoder banks share a version. Runtime readers check source revision against the current catalogue and verify row/vector integrity.

## Exclusion migration and deletion

The exclusion registry is retired as a user-facing indexing control. A committed deletion changes the source for future Service Bay preparation; already prepared or connected artifacts remain old until their replacement is explicitly prepared, vectorized, finalized and connected. Refresh is read-only and does not update artifacts. The root application rebuild also does not update them.
