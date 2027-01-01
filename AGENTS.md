## Code Navigation & Token Economy
- CodeGraph is available as a CLI in this environment; no CodeGraph MCP connection is configured. For symbol, caller, dependency, and execution-flow navigation, use `codegraph query`, `context`, `callers`, `callees`, or `impact` before text search or reading whole files in `src/` or `python_engine/`.
- Check CodeGraph freshness with `codegraph status`; run `codegraph sync` when it reports pending changes. Do not configure user-wide MCP settings from this repository.
- GitNexus is available as a repository-local CLI; no GitNexus MCP connection is configured. Run `node .gitnexus/run.cjs status` and refresh stale indexes with `node .gitnexus/run.cjs analyze --index-only`. Use `node .gitnexus/run.cjs impact "<symbol-or-file>" --direction upstream --repo .` before edits and `node .gitnexus/run.cjs detect-changes --scope all --repo .` before commits. Treat `UNKNOWN`, partial, or truncated results as unresolved; confirm with source inspection and report material coverage limits.
- Never scan or read files inside `.vendor/`, `audio_parts/`, `db/`.
- Keep AM-Stage banks (`text.qwen.resolved`, `text.gemma.awtd`, `audio.clap.resolved`, `spec.siglip.resolved`) strictly separated; never merge results across different encoders.

## Git Workflow
- Make and commit project changes directly on `main`. Do not create repository copies or worktrees. Before committing, ensure `main` is current with `origin/main`, preserve unrelated user changes, and review the complete staged diff.
- Push completed commits to `origin main` when the user requests a commit and push.

## Build and Server Lifecycle
- Production builds use Next.js Turbopack by default (`next build`). Webpack is a fallback only (`pnpm run build:webpack` or the supported `--webpack` launcher flag).
- Development starts with `python start.py --dev` and uses Turbopack by default. Stop the owned app and services with `python stop.py`; rebuild with `python rebuild.py`; start the production app with `python start.py` when requested.
- The agent is authorized to run these lifecycle scripts as needed. Check the launcher/port state first and preserve unrelated processes; do not ask Andrey to perform routine stop, rebuild, or start steps.

## Maintained project scope

- Active product surfaces include AM-Stage, Automation, Atomic Agent, Run Inspector, Combinatorial Genesis, and the current search/indexing tools.
- The retired HotS constructor, legacy Pipelines UI/API, Enrichment page/API, Torus/Metis/GW-Collapser UI and APIs are archived outside the repository and must not be reintroduced by cleanup scripts.
- Legacy Combinatorial Genesis inbox processing is retired for routine work: `src/app/api/combinatorial-genesis/pipeline/route.ts` returns HTTP 410 for POST, and `startPipelineJob` / `restartPipelineJob` in `src/lib/combinatorial-genesis/pipeline-job.ts` are disabled. Parameter changes and final live-library writes go through Parameter Catalogue; candidate packages from generator pages are staged there and committed from its Header. Prepare, vectorize, finalize, and connect current-catalogue artifacts through Service Bay.
- Resolve the active data version from `data/combinatorial-genesis/datasets/latest.json` for Qwen and `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` for EmbeddingGemma 2. Preserve artifacts selected by these pointers; do not hard-code a candidate or version ID.
