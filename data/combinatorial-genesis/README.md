# Combinatorial Genesis data

## Current workflow

Parameter edits and candidate-package changes use **Parameter Catalogue**. Candidate generators validate a package and stage approved records in `library/catalogue-queue.json`; the commit action in the catalogue Header is the step that writes `library/parameters.json`. It creates a history backup and marks derived indexes dirty. It does not vectorize data.

Prepare current-catalogue inputs, vectorize the Qwen and EmbeddingGemma banks separately, finalize artifacts and connect a selected version through **Service Bay**. The selected candidate is dynamic; resolve it from the pointer files below instead of documenting a fixed candidate ID.

The legacy inbox pipeline is not part of this workflow. `POST /api/combinatorial-genesis/pipeline` returns HTTP 410, and `startPipelineJob` / `restartPipelineJob` are disabled. Do not copy new parameter work into `flowmusic-inbox/` or follow the old “Process inbox” instructions as the current path.

## Data groups

| Path | Role and current use |
|---|---|
| `library/parameters.json` | Live published parameter library. Parameter Catalogue reads it; the confirmed queue commit writes it. |
| `library/manifest.json` | Library revision/count metadata and package IDs recorded when a complete package is committed from the queue. |
| `library/catalogue-queue.json` | Staged add/update/delete operations. Candidate packages are additions with their package ID and source recorded on each queue item. |
| `library/history/` | Backups created by a confirmed catalogue commit, including the queue snapshot. |
| `datasets/latest.json` | Qwen pointer: selects a dataset `version_id`, Qwen artifact bundle and runtime atom location. |
| `datasets/embeddinggemma2-latest.json` | EmbeddingGemma pointer: selects its dataset version and Gemma artifact bundle. |
| `datasets/<version_id>/` | Immutable dataset snapshot, manifest, parameters and atoms. Determine current use from the relevant pointer and validate its manifest. |
| `maintenance/<candidate_id>/` | Service Bay candidate inputs, per-encoder artifacts and manifests. A candidate is not active just because it exists; `Connect` changes its pointer. |
| `indexes/<version_id>/` | Legacy Qwen runtime-atom fallback when the active pointer has no managed candidate artifact path. |
| `v3/` | Legacy fallback locations for text indexes, anchors, value anchors and relations when a pointer does not require a managed bundle. |
| `drafts/<package_id>.json` | Saved candidate package and source/corpus identity for generator review and validation. |
| `exports/<package_id>/` | Generated package parameters, provenance and validation/queue report from dry-run or successful staging. This is not the live library. |
| `normalization-jobs/` | Input snapshots and incremental LLM normalization results for Combinatorial Synthesis. |
| `reviews/` | Review decisions retained by the older collection workflow; not a current live-library pointer. |
| `flowmusic-inbox/`, `flowmusic-inbox-backup-archive/`, `flowmusic-output/` | Legacy inbox inputs, copies and collection outputs. Keep historical material separate; the current UI no longer runs this pipeline. |
| `audio-clap-index/`, `morpho-siglip/` | Modality-specific CLAP and SigLIP2 indexes; their status/build actions are separate from text-bank pointers. |

## Candidate package workflow

Combinatorial Genesis, Combinatorial Synthesis and Meta-Crystal V3 Lab use the candidate-package API for validation. A dry-run checks the current catalogue/corpus identity, candidate names, donor references and published schema. A successful non-dry-run request stages additions in the Parameter Catalogue queue; it does not modify the live library. The package ID is retained on queue entries so a complete commit can be recorded in the library manifest.

Review or edit the staged records in Parameter Catalogue, then use its Header commit action to write them. After commit, prepare and vectorize the desired banks in Service Bay. Do not assume a generated package or a vector artifact is active before its respective catalogue commit or pointer connection.

## Combinatorial Synthesis artifacts

The synthesis page can save a content-addressed package in `drafts/`. The same package ID is reused for identical content. Its validation export contains `parameters.json`, `provenance.json` and `publish_report.json` under `exports/<package_id>/`; successful staging still leaves the live library unchanged until catalogue commit.

Optional description normalization uses the chat model configured in Settings. It snapshots candidate and donor metadata in `normalization-jobs/`, then appends responses as each result finishes. Generation of technical names and embedding ranking are separate from this LLM post-process. The UI can stop the normalization task, and responses are checked for JSON, schema and placeholder validity before they can be staged.

Runtime preview obtains control type, unit, range, default and step from compatible parent donors. If sources disagree, the candidate remains in review; the preview does not invent a range.

## Library initialization

`library/parameters.json` is required. `ensureGenesisLibrary` in `src/lib/combinatorial-genesis/library.ts` verifies that file and does not copy an archived reference snapshot into place. `reference/base_parameters.json` is absent from the current worktree; `src/lib/am-parameters-catalogue/catalogue.ts` treats that reference as an optional taxonomy source when present, not as the runtime library fallback.
