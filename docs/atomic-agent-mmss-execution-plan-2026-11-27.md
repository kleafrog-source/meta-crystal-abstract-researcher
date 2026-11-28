# Atomic Agent → MMSS execution integration plan

Source: user task pasted on 2026-11-27. This plan is grounded in the current Automation APIs and the locally installed Atomic Agent 0.9.0.

## Goal

Atomic Agent is the task runner and coordinator. It receives a natural-language request through the app, discovers allowed audio and prior runs, selects only a validated scenario/action, operates MMSS through narrow app tools, tracks the authoritative Run, checks artifacts, and returns a fact-based report. Atomic Chat remains its configured model backend; Laya is a typed selector; Atomic Embedding is a separate knowledge retrieval role.

## Current evidence

- The project currently has direct Atomic Chat `/chat/completions`, `/embeddings` and Laya `/systemone` clients. These do not constitute the Atomic Agent tool loop.
- The machine has Atomic Agent 0.9.0 configured with `activeTextProvider=atomic-chat`, endpoint `http://127.0.0.1:1337/v1`, and approval level 1. Its MCP server list is empty and no `atomic-agent serve` listener was found on port 8787.
- The app already has bounded Automation APIs for audio imports/assets, scenario listing, planning, starting, querying, and exporting Runs. Run start is idempotent by `commandId` and guarded by the application executor lock.
- The import source is restricted to `AM_STAGE_AUDIO_IMPORT_DIR`; no configured Download directory has yet been established.
- Existing parameter-index vectors must not be assumed compatible with Atomic Embedding from dimension alone. No reindex is in scope.

## Execution slices

1. **Contracts and security boundary**
   - Define a fixed MMSS tool catalogue and intent schema, bounded inputs, explicit side effects, provenance fields, and fail-closed validation.
   - Use Atomic Agent `serve` HTTP API and Streamable HTTP MCP as documented; keep all app-to-Agent and Agent-to-app calls server-side.
   - Use approval level 1 semantics; never enable `--no-approval`. Writes/run starts must be explicit and visible.
2. **Agent runtime client and observable task lifecycle**
   - Add a loopback-only, authenticated client to `/health`, `/api/capabilities`, and streamed `/v1/chat/completions` with extensions.
   - Capture session ID, tool progress, pending approvals/questions, run ID, cancel/continue, and terminal outcome without treating a normal completion as proof of pipeline success.
   - Enforce one agent task and one Automation Run at a time, using existing Run locking plus an app-level Agent-task guard.
3. **MMSS MCP tool bridge**
   - Expose only app operations: allowed audio candidate listing/import, prior-run lookup, scenarios/knowledge lookup, preview/readiness, Decision choice validation, Automation start/status/events/results, and exact artifact export.
   - Read-only tools return source references; tool side effects are idempotent and do not accept arbitrary paths, commands, URLs, scenario definitions, or filesystem output destinations.
4. **Knowledge, intents, and Decision**
   - Add a versioned phrase/intent catalogue with required inputs, permitted operations, outputs, preconditions, and clarification cases.
   - Use a dedicated bounded corpus for Atomic Embedding only after validating model identity and vector processing; keep the existing parameter-vector path untouched.
   - Have Laya choose among concrete scenario/action IDs supplied by the app, validate the typed response and confidence, then let Atomic Agent invoke the approved tool.
5. **App experience and acceptance**
   - Provide a user-facing Atomic Agent task surface with planning/progress, approvals, run status, artifacts, and session continuity; do not route this through the ordinary chat provider.
   - Exercise: finished success, ambiguity, invalid Decision, no eligible audio, stage failure/partial artifacts, active-run repeat, and missing expected artifact.
   - Only claim the vertical scenario complete when the real Atomic Agent runtime, MCP tools, Automation Run, artifact checks, and final chat report all pass together.

## Implementation order / task checklist

- [x] Confirm Atomic Agent 0.9.0 HTTP and MCP wire contracts locally; use the official SDK with fresh stateless transports per request.
- [x] Add typed scenario decision contract and tests for validation / clarification.
- [x] Add app MCP endpoint with explicit tool allowlists and bearer authentication.
- [x] Add Atomic Agent HTTP client, streamed progress parsing, app-level one-turn guard, and disconnect handling.
- [x] Add stable session IDs persisted in app local storage and by Atomic Agent runtime, with approval/question SSE and resolution API. Run continuation remains an Automation API operation, checked against persisted Run state.
- [x] Add first-party UI surface with session continuity, tool progress, approvals/questions, runtime status and MCP setup.
- [x] Add a dedicated semantic reference corpus through Atomic Embedding; it is independent of parameter vectors and never triggers reindexing.
- [ ] Run one serialized live vertical scenario after the read-only runtime path has stable, correct scenario selection and candidate counts.
- [x] Document actual machine setup and test evidence; report remaining blockers honestly.

## Implementation notes (2026-11-27)

- Added `@modelcontextprotocol/sdk` 1.32.2. The MMSS endpoint creates a fresh stateless server/transport for each request and uses separate `mmss-knowledge` and `mmss-automation` servers.
- Agent config is updated through its authenticated `PATCH /api/config`, preserving unrelated MCP server entries. The read namespace is configured `pure_read`; the action namespace remains `approval_gated` with `approval: ask` and only import/prepare/start tools exposed.
- The first MMSS Agent turn exposed a Vulkan out-of-device-memory failure at the backend default completion budget. A separate minimal Atomic Agent turn finished with `max_tokens=64`; MMSS requests now cap each completion at 512 tokens without changing global model configuration.
- The rebuilt production app successfully completed one read-only Atomic Agent turn through the real runtime and MCP: it called `list_scenarios`, `list_audio_candidates`, and `reply`. It made no imports, preparations, or Runs. One backend OOM retry occurred before successful tool calls.
- That turn revealed an inaccurate scenario answer and a candidate count error: the tool had returned all 72 scenarios without prioritizing the three main IDs, and the agent listed 25 imported files while stating 24. Direct app APIs confirmed 72 scenario definitions; the three main definitions currently have 20, 7, and 24 stages; the import folder contains 25 supported audio files and there are 6 available saved assets.
- Fixed the MCP contract so an unfiltered scenario query returns only `audio_to_brief_stage2`, `brief_to_stage2`, `audio_and_brief_stage2` in that order, with live stage counts; a query still searches other scenarios. Candidate responses now include explicit counts and omit full filename lists unless requested. The turn system prompt encodes those selection/count rules.
- Added tests for primary scenario ordering, current stage count summaries, and searching non-primary scenarios. Focused tests: 10 passed; targeted ESLint and typecheck passed. Production build passed in 12.4 minutes and the server is running on port 3000.
- Called the rebuilt MCP endpoint directly using the SDK (no model call): it returned all three primary scenarios in order with stage counts 20/7/24, totalScenarioCount 72, and audio counts 25 imported files / 6 available saved assets.
- Reloaded the rebuilt Atomic Agent UI. A second concise live turn failed before any MCP tool call: Atomic Chat returned repeated HTTP 503 provider errors. Stopped the turn through the UI; no Run/import/preparation occurred. The rebuilt MCP endpoint itself remains verified independently.
- No existing scenario definition, parameter index, vector, model setting, or algorithm has been modified. No Stage Apply, Git staging, commit or push was performed.

## Boundaries

- Do not load or test `Qwen3.6-35B-A3B-UD-Q3_K_XL.gguf`.
- Do not rebuild/reindex the existing parameter catalogue or change model/index algorithms.
- Do not start a user-requested pipeline until app preview/readiness passes and the user request unambiguously authorizes it; ask one focused question if file/scenario is materially ambiguous. The current read-only audit request did not authorize a Run.
- Do not silently change the Atomic Agent approval level, enable broad shell/filesystem tools for app automation, or place bearer tokens in browser state.
- Keep the three main Automation scenario definitions and their saved settings intact.

## Follow-up evidence (2026-11-27)

- Confirmed the local Atomic Chat endpoint accepts `ATOMIC_CHAT_API_KEY` (`GET /v1/models` → HTTP 200); `LAYA_DECISION_API_KEY` returns HTTP 401 against that same endpoint. The Settings page had both Atomic Chat and Decision configured to `http://127.0.0.1:1337/v1`, so unconditional preference for the separate Laya key selected a credential for another service.
- Added endpoint-aware Decision credential selection: when Decision and Atomic Chat share a base URL, prefer the Atomic Chat key; for a distinct Decision URL, prefer the Laya-specific key. The model-discovery API and both Decision call paths use this helper. Keys remain server-side.
- Updated the Atomic Agent route’s per-turn response cap from 512 to 128 tokens after repeat decode OOMs. This is a request-level cap and did not change Atomic Chat or Atomic Agent global model settings.
- Focused tests: 10 passed. Typecheck and targeted ESLint passed. Production build `POoAaOjwnAaFhC05s2Twu` succeeded in 834.5 seconds; production server restarted on `127.0.0.1:3000`.
- Post-build UI verification: Atomic Chat still returned HTTP 500 `vk::Device::allocateMemory: ErrorOutOfDeviceMemory` in a fresh Atomic Agent session, before any MMSS tool invocation. A minimal local `/v1/chat/completions` request with a 64-token cap also returned HTTP 500. Lowering the app’s per-turn cap therefore did not resolve the backend GPU failure.
- Post-build role discovery with the shared local endpoint now reports LLM `available_unverified` and Decision `manual` (the server does not publish `output_modalities=decisions`; the configured Decision model ID remains manually selected). Embedding remains manual.
- Verified the corrected credential against a minimal typed `POST /v1/systemone` call: HTTP 200 with a typed `clarify` choice. This confirms the previous 401 was a credential-selection problem; the independent Atomic Agent chat-completion OOM remains.
- The already approved import remains `Ossa Svartr (Alt Take).mp3` (`3cb59a5d-ceec-47c2-989b-842dc9f3b655`). No new import, readiness preview, or Run succeeded after the fix because Atomic Agent could not obtain a model response. Persisted Run history shows no new run; latest existing `audio_to_brief_stage2` run is `d73c9825-7ca0-4cda-b2c4-2d113d911b92` (`failed`, 2026-11-26). No artifacts from a new Run exist.
- Remaining blocker: the Atomic Chat local model server itself fails during decode with Vulkan device-memory exhaustion, even for a minimal request. Resolving that requires examining server memory/context/backend state or changing Atomic Chat runtime settings; neither was changed here. The authorized single Run remains unstarted.

## Runtime capacity investigation (2026-11-27)

- Confirmed Atomic Agent `0.9.0` is reached at `127.0.0.1:8787`; the app calls its OpenAI-compatible `POST /v1/chat/completions` endpoint. Per Atomic Agent docs this endpoint runs the agent runtime; it is not a direct Atomic Chat call, so the architecture is using the intended coordinator path.
- Read the active Windows process command lines and local machine display adapter metadata. Atomic Chat's `llama-server` process is launched with `--ctx-size 32768`, `--n-predict 16384`, and `--fit off`; its process has ~4.3 GB working set and ~7.2 GB private bytes. The machine reports Radeon RX 570 with 4 GB dedicated memory. Separate Vulkan llama-server processes are also running for Laya and Qwen3 embedding. This is consistent with, but does not alone prove, the reported `vk::Device::allocateMemory: ErrorOutOfDeviceMemory`.
- The app route's `max_tokens: 128` caps generated response length; it does not change Atomic Chat's launched context size. Atomic Agent config has `agent.conversationMaxTokens: 0` (automatic) and its own completion cap is 16384, while the active external provider is Atomic Chat. Lowering the app response cap previously did not resolve the OOM.
- Inspected Atomic Chat's server configuration page and llama.cpp engine settings without changing controls. The server endpoint settings concern host/port/API key and proxy behavior; they do not expose a context override there. No runtime/model setting was changed, and no model call or Run was started during this investigation.
- Official docs checked: Atomic Agent's HTTP server runs its agent runtime through the OpenAI-compatible chat endpoint; its MCP tool schemas contribute to the prompt prefix. Atomic Chat's v2.4.7 release notes describe context sliders for several runtimes but do not list the llama.cpp family. References: https://atomicagent.io/docs/reference/cli/ ; https://atomicagent.io/docs/features/mcp/ ; https://github.com/AtomicBot-ai/Atomic-Chat/releases
- Next safe step before another vertical run: reduce the active llama.cpp model context in Atomic Chat or temporarily free GPU memory from the other loaded model servers, then make one bounded Atomic Agent read-only turn. The exact setting/temporary service change requires explicit scope because it changes shared inference capacity. Keep the authorized audio Run unstarted until that read-only turn and readiness check pass.

## Atomic Agent prompt-capacity follow-up (2026-11-27)

- User approved enabling Atomic Chat “Fit context to device memory” and restarting Atomic Chat. `/v1/models` returned HTTP 200; active llama-server command line showed `--fit on` with no explicit `--ctx-size`.
- A single short read-only Atomic Agent test failed before any MMSS tool call: current context window was 14,848 tokens, while the request with runtime catalog required ~21,037 tokens. Atomic Agent compacted the conversation, but the system prompt/catalog still exceeded context. No readiness check, import, or Run occurred.
- Trace `C:\Users\abstract\.atomic-agent\traces\mmss-00c0ce59-d655-40ce-85c7-77eae8e5ba3e.ndjson` reports stable prefix 4,124 tokens and tail 15,710–15,810 tokens. The tail corresponds mostly to the runtime tool catalog, not MMSS MCP schema text; the earlier suspicion that MMSS descriptions were the bulk was not supported by measurement.
- Current project bridge limits MMSS MCP to 8 read tools and 3 approval-gated action tools. Atomic Agent’s active catalog has 92 tools (51 OS, 10 memory, 15 MCP plus other native families). No request-scoped native-tool allowlist was found in Atomic Agent 0.9.0’s documented HTTP surface. Documentation describes global controls for optional families (browser, tasks, vision, memory notes, screen) and per-MCP-server tool filtering.
- Current config values (non-secret projection): `vision.enabled=true`, `memory.notes.enabled=true`, `tools.screen.enabled=false`; MCP servers are `mmss-knowledge` and `mmss-automation`; completion cap 16,384, conversation max automatic. Do not alter these global settings without approval. No further model calls or Runs were attempted.
- Next safe action: decide whether to temporarily disable optional native tool families for the MMSS acceptance test, restart Atomic Agent, test one read-only turn, then restore settings; otherwise find an isolated Atomic Agent instance/config with a smaller registry. Keep the already approved audio Run unstarted until read-only and readiness pass.

- Follow-up after user asked about skill prompt volume and approved temporarily disabling optional groups: Atomic Agent runtime capability endpoint confirms 92 tool definitions (os=51, mcp=15, memory=10; remaining categories: finish/reply, skill, tool, verify, audio, canvas, files, plan, subagent, video, vision). It exposes 6 skill stubs and reports 56 omitted; `skills.catalogTokenBudget=512`. This supports the diagnosis that installed skills are not the source of the ~15.7k-token catalog tail; tool schemas dominate.
- User confirmed temporary disabling of browser, tasks, vision and memory-notes groups. `vision.enabled` and `memory.notes.enabled` are set false in config; the temporary `.atomic-agent/.env` contains only `ATOMIC_AGENT_BROWSER_ENABLED=false` and `ATOMIC_AGENT_TASKS_AGENT_TOOLS_ENABLED=false`. These are not active in the currently running process until restart.
- Started the project dev server via `python start.py --dev` (port 3000). `/api/atomic-agent/status` now reports connected=true and 92 tools. Atomic Agent port 8787 continues to respond. No model call was made after the previous context overflow.
- A command attempt to stop/relaunch Atomic Agent on port 8787 was rejected by the execution policy. No process was stopped. Do not bypass this control with another process-management path. Next step requires user restarting the existing Atomic Agent serve process using its normal UI/service control; then verify capabilities tool count and status, create a fresh MMSS session, perform one read-only test, then readiness and at most the one previously authorized Run. Restore config booleans and remove only the temporary `.env` created above after test completion.
- User also asked about direct llama.cpp/Qwen and Hermes alternatives. Direct llama.cpp can return tool calls when the model/template supports it, but the caller must own tool execution, approvals, MCP, Run tracking, and artifact verification. Keeping Atomic Agent as runtime while switching the model backend preserves its agent loop; using Qwen3.5-9B instead of 4B is a model choice, not an agent/tool-runtime replacement, with local context/memory fit still to validate. Atomic Chat exposes Hermes as another possible coordinator; no live Hermes→MMSS acceptance was performed.
