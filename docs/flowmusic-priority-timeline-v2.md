# FlowMusic Priority Timeline V2

`FLOWMUSIC_PRIORITY_TIMELINE_V2` is the compact audio-and-brief export used by the three reduced Stage-2 scenarios. The canonical builder validates the existing V1 source structure first, then builds and validates V2. V1 construction and its human-readable UI export remain separate.

## Document shape

```json
{
  "schema": "FLOWMUSIC_PRIORITY_TIMELINE_V2",
  "audio": { "name": "…", "duration_seconds": 0 },
  "sampling": { "interval_seconds": 0, "node_interval_seconds": 0, "smoothing": "weighted_median" },
  "models": { "clap": "…", "siglip": "…", "qwen": "…", "gemma": "…" },
  "clap_registry": ["parameter_id"],
  "siglip_registry": ["parameter_id"],
  "gemma_audio_registry": ["parameter_id"],
  "qwen_registry": ["parameter_id"],
  "gemma_text_registry": ["parameter_id"],
  "timeline": [{ "t": 0, "clap": [[0, 0.5]], "siglip": [[0, 0.5]], "gemma_audio": [[0, false]] }],
  "global": { "qwen": [[0, 0.5]], "gemma_text": [[0, 0.5]] },
  "dsp_graph": {},
}
```

Empty registry families and their model keys are omitted. `global` appears only when Qwen or Gemma text has selected values. Empty `events` is omitted; non-empty events are retained. The timeline and `global` pairs use zero-based registry indexes. `false` and `0` are explicit values and are preserved. V2 has no `modality_trust`, `validation`, `sourcePlan`, or `sourceBanks` fields.

Model values are identifiers from the configured model slot, never local filesystem paths. If a slot only contains a local path and no configured model identifier, that model key is omitted rather than inferred from the path.

Window times and the two sampling intervals are rounded to two decimal places. A time collision after rounding is an error with the affected window IDs; windows are never silently merged. Parameter values, audio duration, and all other numeric values remain unchanged. The final artifact file is minified JSON, and its 32,000-character limit counts Unicode code points in the complete serialized string.

## Sources and duplicate resolution

The V2 window families are `audio.clap.resolved`, `spec.siglip.resolved`, `audio.gemma.awtd`, and `audio.gemma.resolved`. The non-windowed families are `text.qwen.resolved`, `text.gemma.awtd`, and `text.gemma.resolved`. Stage-2 output banks are not Timeline inputs.

For duplicate `parameter_id` values in one family, keep the selected row with the highest finite similarity after clamping to the ranking route's 0–1 score interval. For equal-similarity duplicates between Gemma `awtd` and `resolved`, `resolved` wins. Other ties use ascending action ID and then artifact ID. For windowed values, pruning uses the maximum selected similarity across all windows for that ID. The same rule applies to the global text families. If trimming is required and a parameter has no finite similarity, the limiter fails with a diagnostic instead of inventing an order.

When the same ID occurs in more than one family, pruning treats it as one global ID and removes every reference in every family. Its deletion family is the highest-retention family containing it; similarities from different models are never compared. Preservation priority is Gemma audio, Gemma text, Qwen, CLAP, SigLIP. Thus deletion order is SigLIP, CLAP, Qwen, Gemma text, and Gemma audio.

## Limit and artifacts

The untrimmed full V2 structure is retained as a separate immutable original artifact. Source artifact IDs, schema-validation results, per-parameter similarities, and measured code-point length live in artifact metadata. If the full minified document exceeds 32,000 code points, `flowmusic.limit` estimates a removal count from average serialized size, stores that first estimate as an intermediate artifact, then retries from the original one globally unique parameter ID at a time. It validates each candidate, never slices JSON text, and verifies that the chosen `k` fits while `k-1` does not. Failure to fit or to determine a safe removal order fails the Run.

The export artifact metadata records original and final lengths, the configured limit, removed IDs with source family and similarity, reason, iteration count, and minimality check. Metadata does not enter the Timeline JSON.

The 32,000-code-point threshold is checked against the minified serialized Timeline V2 JSON. Attempt telemetry records per-stage requested/effective Top-K and its source; the run-wide candidate-budget Top-K is not a substitute for a stage's effective value.

## Text and run exports

Each configured flat bank is exported as a separate Short Text file using the existing `buildMacroExport(..., "short", [])` formatter. V2 scenarios retain that exact formatter content without adding a wrapper or trailing line. Rows lacking an explicit `current_value` are omitted with a warning; `false` and `0` are included. Audio-derived Brief is a separate plain `.txt` file. Source step, origin, and artifact provenance are recorded in export metadata and filenames. User Brief text is not exported as a Brief file in the joint scenario.

`result.export_files` is a required stage with `fail_run` policy and is attached to the final `result.bundle`. Existing Runs are unchanged.
