# MMSS Meta Crystal: Application Modes Guide

This guide describes the checked-out application workflow. Detailed page behavior is documented in the linked mode cards; live deployment state is not implied by this repository guide.

## Current parameter workflow

| Stage | Surface | What happens |
|---|---|---|
| Edit and review | [Parameter Catalogue](modes/parameter-catalogue.md) | Add, edit, import, inspect or delete parameters through its change queue. |
| Generate candidates | [Combinatorial Genesis](modes/combinatorial-genesis.md), [Combinatorial Synthesis](modes/combinatorial-synthesis.md), Meta-Crystal V3 Lab | Validate a candidate package and stage approved additions in the Parameter Catalogue queue. Candidate pages do not write the live library. |
| Apply changes | Parameter Catalogue Header | Confirm the queue commit. This creates a backup, updates the live library and marks derived indexes dirty. It does not vectorize. |
| Prepare and vectorize | [Service Bay](modes/service-bay.md) | Prepare current-catalogue inputs, vectorize encoder banks separately, finalize artifacts and connect a selected version. |
| Retrieve | AM-Stage and search modes | Read the active artifacts selected by their pointer and modality. |

```mermaid
flowchart LR
  G[Candidate generators] --> Q[Parameter Catalogue queue]
  E[Parameter Catalogue edits/imports] --> Q
  Q -->|confirmed Header commit| L[Live parameter library]
  L --> P[Service Bay: prepare]
  P --> V[Vectorize Qwen and Gemma separately]
  V --> F[Finalize candidate]
  F -->|explicit connect| R[Active pointers]
  R --> S[Search and AM-Stage]
```

## Active corpus and index pointers

Qwen and EmbeddingGemma use separate pointers and artifact bundles. A candidate folder is not active merely because it exists; resolve the pointer fields and check the selected manifest.

| Encoder | Pointer | Selected bundle / runtime input |
|---|---|---|
| Qwen3 | `data/combinatorial-genesis/datasets/latest.json` | `qwen_bundle_path` selects the Qwen bundle; `runtime_atom_index_path` selects its runtime atom index. |
| EmbeddingGemma 2 | `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` | `gemma_bundle_path` selects the Gemma bundle and its isolated artifact set. |

Managed bundle artifacts live under the selected `maintenance/<candidate>/artifacts/qwen3/` or `maintenance/<candidate>/artifacts/embeddinggemma2/` directory. When the relevant pointer does not require a managed bundle, readers can use documented legacy fallback locations under `v3/` or `indexes/`. See the [Service Bay index matrix](service-bay-index-matrix.md) for per-artifact paths and freshness rules. Do not copy a candidate or dataset ID into standing documentation.

## Encoder and bank boundaries

The current default text encoders in `src/lib/rag-v3/composite-index.ts` are Qwen `qwen3-embedding:0.6b` and EmbeddingGemma 2 `embeddinggemma-2:740m`; Settings may override them. Qwen and Gemma artifacts remain isolated. Text, audio and spectrogram retrieval also use separate banks and modality paths; `text.qwen.resolved`, Gemma AWTD/resolved banks, `audio.clap.resolved` and `spec.siglip.resolved` are not interchangeable.

CLAP and SigLIP2 use their own modality-specific indexes and explicit Service Bay actions. Updating a text bank does not rebuild those indexes. A catalogue commit marks dependent indexes stale but does not start a model or vectorization job.

## Retired inbox workflow

The old Flowmusic inbox collector and automated `run-combinatorial-pipeline.py` workflow are not the current parameter workflow. `POST /api/combinatorial-genesis/pipeline` returns HTTP 410, and `startPipelineJob` / `restartPipelineJob` in `src/lib/combinatorial-genesis/pipeline-job.ts` are disabled. Files remaining in `flowmusic-inbox/`, `flowmusic-output/` or archive folders are historical/local data; their presence does not indicate that the pipeline is active.

## Other application modes

The application includes the following work areas; each mode card is the current starting point for its interface and controls:

- [AM-Core Dashboard](modes/am-core-dashboard.md) and [Settings](modes/settings.md)
- [AM Tri-Modal Stage](modes/am-stage.md) and [AM-Core Engine](modes/am-core-engine.md)
- [Audio-to-Parameter](modes/audio-to-parameter.md), [Audio CLAP RAG](modes/audio-clap-rag.md), and [Morpho-Acoustic RAG](modes/morpho-acoustic-rag.md)
- [AM-Vocal Morphology Matrix](modes/am-vocal-morphology-matrix.md)
- [White Space Discovery, Knowledge Graph and Cross-Modal Consensus](modes/research-modes.md)
- Legacy and research pages are listed in [Legacy / Research](modes/legacy-research.md)

## White Space Discovery

Route: `/white-space-discovery`.

This read-only V3 analysis uses the active canonical snapshot and the existing composite index. It reports taxonomy coverage gaps, rare or source-less atoms, low local semantic density, and isolated knowledge-graph parameters. Every result includes deterministic evidence and a suggested query that can be opened in Meta-Crystal V3 Lab or Combinatorial Synthesis. Building and stopping the report does not call Ollama, publish parameters, or modify the V3 dataset.

Runtime artifacts are stored under `data/combinatorial-genesis/white-space/` and are excluded from Git. A dataset, exclusion registry, composite-index, or graph change marks the report stale.

## Parameter Knowledge Graph

Route: `/knowledge-graph`.

The graph is a read-only derivative of the active V3 snapshot. It contains parameter, atom, category, sub-category, quantity-kind, and UI-element nodes. Taxonomy/atom edges come directly from dataset fields; semantic edges are mutual bounded k-nearest-neighbor relationships reproduced from the active composite vectors. The interface only requests a bounded ego graph, never the full graph.

The page supports build, stop, refresh, exact `technical_name` lookup, depth 1–2, edge filtering, a tabular subgraph, and edge provenance. Runtime artifacts live under `data/combinatorial-genesis/knowledge-graph/` and are excluded from Git. Building is CPU-only and does not call Ollama.

## Morpho-Acoustic RAG

Route: `/morpho-acoustic-rag`.

This mode maps an uploaded image to relevant sound/structure parameters from the active V3 snapshot through the shared text/image space of `google/siglip2-base-patch16-224`. The model is loaded locally from `MMSS_SIGLIP_MODEL`, runs in float32 on CPU, and does not use Ollama or the GPU. Image similarity controls retrieval; the selected value mode independently controls automatic Range, Select, and Toggle values. Every returned control remains editable in the reused V3 control bank and can be exported through Clean Macro Output.

The text index is vectorized in batches, reuses content-addressed row vectors, activates through a staging directory, and is marked stale when the V3 source changes. Index and search operations both have explicit stop controls. Text-row, Range/Select anchor, and image-query cache entries share `data/combinatorial-genesis/morpho-siglip-cache.sqlite3`; the former per-vector cache directories are legacy data and are no longer read.

Parameter values are inferred in the same SigLIP2 image/text space from the current V3 Range anchors, Select option texts, semantic axes, polarity matrix, and relation anchors. `Expressive` is the default: it selects the strongest Range anchor, interpolates only inside its local neighboring interval, and accepts the highest-scoring Select/Toggle option without a conservative margin. `Conservative` uses a soft weighted position, moves 35% from the stored default toward it, and requires a larger Select/Toggle margin. `Default only` disables value inference while preserving image-based retrieval. The explicit SigLIP2 Vectorize action prepares current-snapshot value vectors in the same SQLite cache before searches use them.

## Cross-Modal Consensus

Route: `/cross-modal-consensus`.

Iterations 1–3 provide the Cross-Modal Journal, Cycle Verification and Lingua Franca Bridge. Audio CLAP, Morpho-Acoustic and Semantic V3 results can be saved explicitly as immutable content-addressed snapshots. Image assets and selected audio fragments are retained locally by SHA-256; text sessions remain asset-free. Repeating the same save is idempotent. Records preserve the active V3 dataset identity, model metadata, retrieval ranks, normalized within-source scores, chosen values and provenance.

The Journal index and manifest are updated atomically. Deleting a record removes its media asset only when no other record references the same asset. Runtime records and user media live under `data/cross-modal-consensus/` and are excluded from Git.

The **Verify cycle** action asks the active chat model for a strict structured EN/RU reverse query, then calls `searchV3` directly with an empty current-value state and the original Top-K. The chat model receives a compact set of up to 12 human-readable acoustic descriptions and selected values; technical names and administrative metadata are deliberately omitted so a small local model does not mistake reverse synthesis for a request to explain controls. For Semantic V3 the original query is primary evidence. Replay uses one reverse-query language matching the original query (English by default for media), preventing translated duplicates from becoming competing multi-vector concepts. It compares the original and replayed parameter sets using weighted rank overlap, Jaccard, value agreement and retrieval-scope agreement. The calibrated `cycle-v2` score is `0.50 overlap + 0.25 Jaccard + 0.20 values + 0.05 scopes`; scores at or above `0.55` are `verified`, `0.20–0.55` are `review`, and lower scores are `rejected`. Raw model output is retained when structured parsing fails. Every retry is a separate immutable verification artifact, while the source Journal record remains unchanged. A human `approved/rejected` verdict is stored as a separate immutable artifact and never overwrites machine metrics. Manual approval makes a record eligible for Bridge; manual rejection remains visible as an explicit reviewer decision. The UI can stop the active chat request and repeat verification after model or dataset changes.

The **Lingua Franca Bridge** embeds `query_en + query_ru + key_concepts` from eligible cycle artifacts with the currently configured Ollama embedding model. It never compares or combines raw CLAP, SigLIP2 and Ollama vectors. The local `text-index` stores metadata in `rows.json`, normalized vectors in `embeddings.f32`, and model/dimension/journal identity in `manifest.json`. Rebuilding is incremental while the model is unchanged; matching verification/text hashes reuse their existing vectors. A model change marks the index stale and requires a rebuild. Search is strictly cross-modal (`audio → image` or `image → audio`), excludes the source record and duplicate asset hashes, uses only `verified` records by default, and includes `review` only through the explicit UI switch. `rejected` records are never indexed. Similarity shown in the UI is cosine similarity of reverse-query texts, not probability or CLAP/SigLIP2 similarity.

The **Consensus Engine** accepts explicitly selected Journal snapshots with independent user weights in `[0,1]`. Parameter votes use deterministic noisy-OR over within-source normalized scores plus a bounded agreement bonus. Range values are converted to normalized positions and resolved by weighted median before clamping and step snapping. Select and Toggle values use weighted categorical voting with the stored default as the deterministic tie-break. Text, String and Array values are retained only when sources agree exactly; otherwise the stored default is used and the row is marked as a conflict. Optional Knowledge Graph expansion is depth=1, limited to the two strongest semantic neighbours per directly selected parameter, multiplied by a visible fixed graph penalty, and never adds a second vote to a parameter already supported directly. The UI exposes source weights, graph toggle, provenance and conflicts, then reuses the V3 `VirtualizedParamList` and controlled `MacroGenerator` for manual adjustment and export.

The **Transitional Query** selects two different Journal records as A and B. The server performs one lightweight preparation step that joins their parameter snapshots to current V3 metadata; moving the slider afterwards is entirely local and does not call CLAP, SigLIP2, Ollama or an API. Parameter score is `(1-t) * scoreA + t * scoreB`, with an absent endpoint contributing score `0`. Range values interpolate through normalized `[0,1]` positions and are clamped/snapped to the current V3 range. Select and Toggle values use score-weighted voting with an `0.08` hysteresis band around the switch, preventing jitter. Text/String/Array use an endpoint value at `t=0/1`, exact agreement inside the interval, or default when the endpoints conflict. Top-K is re-ranked deterministically by interpolated score and `technical_name`. A transition point reuses the V3 control bank and macro export and can be stored as `modality: transition`; running Cycle Verification on that Journal record provides the optional LLM description and V3 replay.
