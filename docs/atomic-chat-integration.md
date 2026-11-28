# Atomic Chat and Laya Decision integration

Settings are stored in `llm_settings_v1`; API secrets are not stored there.

## Roles and capability IDs

| Role | Model slot | Capability | API |
| --- | --- | --- | --- |
| Atomic embeddings | `atomicEmbedding` | `atomic.embedding` | `POST /v1/embeddings` |
| Laya typed decision | `atomicDecision` | `atomic.decision` | `POST /v1/systemone` |
| Atomic Agent/text LLM | `atomicAgent` | `atomic.agent` | `POST /v1/chat/completions` |

All three slots and capabilities start disabled. Existing slots and capability mappings remain unchanged. Atomic embeddings have an explicit endpoint, but are not wired into the existing parameter retrieval or index pipeline; selecting a model does not reindex or migrate vectors. The standard active provider's embedding method still uses its existing configured embedding model.

## Model discovery

The LLM role uses the configured Atomic base URL (default `http://127.0.0.1:1337/v1`) and `GET /models`. It offers only models whose metadata explicitly identifies a local source (`owned_by` equal to `llamacpp`, `local`, or `atomic-local`, or a `local` tag); remote providers are hidden. The Decision role uses its separately configured local base URL (default `http://127.0.0.1:3859/v1`) and `GET /models`; its list is filtered by advertised `architecture.output_modalities: ["decisions"]`. If a dedicated Decision endpoint omits architecture metadata, its listed models remain selectable with a clear unverified warning. Typed decisions use `POST /systemone`. The current Atomic OpenAPI did not advertise `/v1/embeddings` or a separate embedding-model catalogue during the read-only inspection. The client provides an explicit llama.cpp-style `/v1/embeddings` call, but its availability against Atomic Chat remains unverified until an authenticated smoke request can confirm it. The UI does not mislabel chat models as embedding models; the embedding ID is entered explicitly after verifying the server configuration.

Only loopback HTTP(S) addresses are accepted by the server routes. Authentication errors and unavailable services are surfaced per role without returning credentials. Atomic Chat reads `ATOMIC_CHAT_API_KEY`; the separate Decision server can use `LAYA_DECISION_API_KEY` or fall back to the Atomic key. Add the relevant value(s) to the local environment file or process environment using the existing local secret workflow, then restart the server so they are loaded. Never place keys in Settings, the database, browser storage, or client requests.

## Decision allowlist

The initial contract is `automation.export_run_results` (`automation.run_results.export`), with required `run_id` and expected artifacts `result_bundle` and `export_files`. Decision is asked only to choose among this operation, `clarify`, and `unsupported`, plus run IDs explicitly supplied by the caller. A result is accepted only when it selects a supplied ID and meets the confidence threshold. The model does not invoke the export itself and cannot access shell, files, or arbitrary UI actions. The intent catalogue and actual action execution remain a follow-up integration step.

The request follows llama.cpp's typed System One shape: `state` plus a `questions` object whose questions use `type: "choice"`, `instructions`, and `criteria`; response choices are validated against the server-provided allowlist. Streaming is available only for the Atomic chat role; tool calls are not forwarded.
