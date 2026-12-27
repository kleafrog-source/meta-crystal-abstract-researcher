## Code Navigation & Token Economy
- For symbol, caller, dependency, and execution-flow navigation, use CodeGraph MCP first when its tools are available. If MCP is unavailable, use the installed CodeGraph CLI (`codegraph query`, `callers`, `callees`, `context`, or `impact`) before text search or reading whole files in `src/` or `python_engine/`.
- Keep tool availability separate from index freshness: check `codegraph status` and run `codegraph sync` when pending changes are reported. A fresh index does not mean MCP is connected, and an available MCP does not mean its index is current. Do not configure user-wide Codex MCP settings from this repository; use a project-scoped configuration only when the host supports it.
- If CodeGraph MCP and CLI are both unavailable, inspect the current Git diff and relevant files as a documented fallback. Text search can locate literal references but does not replace required graph `impact` analysis. If a required impact analysis cannot be completed, stop before a risky edit and report the blocker.
- Use GitNexus for the repository-mandated impact checks before edits and graph change analysis before commits. Prefer its MCP tools when connected; otherwise use `node .gitnexus/run.cjs impact ... --direction upstream --repo .` and `node .gitnexus/run.cjs detect-changes ... --repo .`. Use `node .gitnexus/run.cjs status` to check working-tree freshness and `node .gitnexus/run.cjs analyze --index-only` to refresh the index. Treat an index as current only after checking both its indexed commit and working-tree content status. If the CLI cannot run, use GitNexus MCP if available; otherwise report the blocker rather than treating CodeGraph or text search as a substitute for the required GitNexus check.
- Never scan or read files inside `.vendor/`, `audio_parts/`, `db/`.
- Keep AM-Stage banks (`text.qwen.resolved`, `text.gemma.awtd`, `audio.clap.resolved`, `spec.siglip.resolved`) strictly separated; never merge results across different encoders.

## Build and Server Lifecycle
- Avoid production rebuilds unless they are necessary to verify or deliver a requested code change; a rebuild is slow and should not be used as a routine check.
- When a rebuild is necessary, stop the project services first with `python stop.py`, then run `python rebuild.py` and wait for it to finish successfully. A typical build takes about 13–14 minutes; do not treat that wait as a hang or start another build while it is running.
- Start the project with `python start.py` only after `python rebuild.py` reports success. Do not start or restart services during an active rebuild.

<!-- gitnexus:start -->
# GitNexus — Code Intelligence

This project is indexed by GitNexus as **meta-crystal-abstract-researcher** (24992 symbols, 50148 relationships, 657 execution flows).

> Index stale? Run `node .gitnexus/run.cjs analyze --index-only` from the project root — it auto-selects an available runner. No `.gitnexus/run.cjs` yet? Bootstrap with `npx`, `bunx`, or `pnpm dlx` — e.g. `bunx gitnexus@latest analyze` (npm 11 npx crash; #1939).

## Always Do

- **MUST run impact before editing.** Use `impact({target: "symbolName", direction: "upstream"})` or `node .gitnexus/run.cjs impact "symbolName" --direction upstream --repo .`; report callers, processes, and risk. Never substitute grep for graph analysis.
- **MUST analyze graph changes before committing.** Use `detect_changes({scope: "all"})` (MCP) or `node .gitnexus/run.cjs detect-changes --scope all --repo .` (CLI fallback). `partial: true` or `truncated: true` is not a clean check — a zero means unseen, not unaffected; re-run it. For regression review: `detect_changes({scope: "compare", base_ref: "main"})` or `node .gitnexus/run.cjs detect-changes --scope compare --base-ref "main" --repo .`.
- MUST warn on HIGH/CRITICAL `risk` pre-edit; never use `riskSharedAxes` to waive a HIGH/CRITICAL `risk` warning. Compare File/symbol: MCP File omits axes; Graph-RAG expands File.
- **MUST treat `risk: UNKNOWN` as unresolved, not as low.** An empty caller set is not evidence the symbol is unused — it can also mean the callers are not resolvable by the index (plain-object property access, dynamic dispatch, cross-language calls). `impact` pairs `UNKNOWN` with a `riskNote` saying so. Confirm with a text search before treating the symbol as safe to change or delete; do not proceed on the strength of a zero.
- **MUST use `query({search_query: "concept"})` for concepts/flows, `context({name: "symbolName"})` for a named symbol, or `impact` for blast radius, on read-only callers, dependencies, imports, or execution flow.** Graph first; text search only for empty/`UNKNOWN`/literals.
- For security review, `explain({target: "fileOrSymbol"})` lists taint findings (source→sink flows; needs `analyze --pdg`).

## Never Do

- NEVER edit a function, class, or method before MCP/CLI impact analysis.
- NEVER ignore HIGH or CRITICAL risk warnings from impact analysis, and never read `UNKNOWN` as an all-clear — it means the walk could not answer, which is the one verdict that requires confirming by other means.
- NEVER rename symbols with find-and-replace — use `rename` which understands the call graph.
- NEVER commit before MCP/CLI graph change analysis.

## Resources

| Resource | Use for |
| --- | --- |
| `gitnexus://repo/meta-crystal-abstract-researcher/context` | Codebase overview, check index freshness |
| `gitnexus://repo/meta-crystal-abstract-researcher/clusters` | All functional areas |
| `gitnexus://repo/meta-crystal-abstract-researcher/processes` | All execution flows |
| `gitnexus://repo/meta-crystal-abstract-researcher/process/{name}` | Step-by-step execution trace |

## CLI

| Task | Read this skill file |
| --- | --- |
| Understand architecture / "How does X work?" | `.claude/skills/gitnexus-exploring/SKILL.md` |
| Blast radius / "What breaks if I change X?" | `.claude/skills/gitnexus-impact-analysis/SKILL.md` |
| Trace bugs / "Why is X failing?" | `.claude/skills/gitnexus-debugging/SKILL.md` |
| Rename / extract / split / refactor | `.claude/skills/gitnexus-refactoring/SKILL.md` |
| Tools, resources, schema reference | `.claude/skills/gitnexus-guide/SKILL.md` |
| Index, status, clean, wiki CLI commands | `.claude/skills/gitnexus-cli/SKILL.md` |

<!-- gitnexus:end -->

## Maintained project scope

- Active product surfaces include AM-Stage, Automation, Atomic Agent, Run Inspector, Combinatorial Genesis, and the current search/indexing tools.
- The retired HotS constructor, legacy Pipelines UI/API, Enrichment page/API, Torus/Metis/GW-Collapser UI and APIs are archived outside the repository and must not be reintroduced by cleanup scripts.
- Legacy Combinatorial Genesis inbox processing is retired for routine work: `src/app/api/combinatorial-genesis/pipeline/route.ts` returns HTTP 410 for POST, and `startPipelineJob` / `restartPipelineJob` in `src/lib/combinatorial-genesis/pipeline-job.ts` are disabled. Parameter changes and final live-library writes go through Parameter Catalogue; candidate packages from generator pages are staged there and committed from its Header. Prepare, vectorize, finalize, and connect current-catalogue artifacts through Service Bay.
- Resolve the active data version from `data/combinatorial-genesis/datasets/latest.json` for Qwen and `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` for EmbeddingGemma 2. Preserve artifacts selected by these pointers; do not hard-code a candidate or version ID.
