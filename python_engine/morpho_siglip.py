#!/usr/bin/env python3
"""CPU-only SigLIP2 runtime diagnostics for Morpho-Acoustic RAG."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import sqlite3
import shutil
import struct
import sys
import tempfile
import time
from collections import defaultdict
from typing import Callable
from pathlib import Path

import numpy as np

from v3_snapshot import DEFAULT_DATA_ROOT, ensure_snapshot_revision_current, load_v3_snapshot
from vector_cache import sha256_file

MODEL_ID = "google/siglip2-base-patch16-224"
MODEL_REVISION = "75de2d55ec2d0b4efc50b3e9ad70dba96a7b2fa2"
DEFAULT_MODEL_PATH = Path(os.environ.get("MMSS_SIGLIP_MODEL", "D:/hfmodels/siglip2-base-patch16-224"))
DEFAULT_INDEX_DIR = DEFAULT_DATA_ROOT / "morpho-siglip"
IMAGE_QUERY_CACHE_VERSION = "siglip-image-query-v1"
SIGLIP_CACHE_FILENAME = "morpho-siglip-cache.sqlite3"
MIN_CLEAR_ANCHOR_MARGIN = 0.001
ACOUSTIC_DOMAIN_LAYERS = {
    "VOCAL_MORPHOLOGY_LAYER", "SYNTHESIS_PHYSICS_LAYER", "SPECTRAL_DSP_LAYER",
    "SPATIAL_BINAURAL_LAYER", "DYNAMICS_ENVELOPE_LAYER", "TEMPORAL_RHYTHM_LAYER",
    "GENERATIVE_CHAOS_LAYER", "COMPOSITIONAL_VECTOR_LAYER", "MODULATION_PERFORMANCE_LAYER",
}
NON_ACOUSTIC_NAMESPACE = re.compile(r"(^|[_\W])(ui|metric_monitoring|metrics|tier_management|ui_interaction|visual_effects|system_ui|dashboard|telemetry)([_\W]|$)", re.IGNORECASE)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temporary.replace(path)


def retrieval_text(parameter: dict[str, object]) -> str:
    name = str(parameter.get("technical_name") or "")
    values = [name.replace("_", " "), parameter.get("name_ru"), parameter.get("description_en"), parameter.get("description_ru"), parameter.get("category"), parameter.get("sub_category"), parameter.get("quantity_kind"), parameter.get("domain"), parameter.get("domain_layer")]
    values.extend(parameter.get("axes") or [])
    values.extend(parameter.get("semantic_keywords") or [])
    values.extend(parameter.get("lyria_prompt_tags") or [])
    return " | ".join(str(value).strip() for value in values if value is not None and str(value).strip())


def text_hash(text: str) -> str:
    return hashlib.sha256((MODEL_REVISION + "\0" + text).encode("utf-8")).hexdigest()


class SiglipVectorStore:
    """Single-file content-addressed vector cache for SigLIP2 text and image vectors."""

    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.connection = sqlite3.connect(path, timeout=30)
        self.connection.execute("PRAGMA journal_mode=DELETE")
        self.connection.execute("PRAGMA synchronous=NORMAL")
        self.connection.execute("CREATE TABLE IF NOT EXISTS vectors (cache_key TEXT PRIMARY KEY, cache_kind TEXT NOT NULL, cache_scope TEXT NOT NULL, dimensions INTEGER NOT NULL, vector BLOB NOT NULL)")
        self.connection.commit()

    @staticmethod
    def key(kind: str, scope: str, value: str) -> str:
        raw = f"{MODEL_ID}\0{MODEL_REVISION}\0{kind}\0{scope}\0{value}"
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def get(self, key: str, dimensions: int = 768) -> np.ndarray | None:
        row = self.connection.execute("SELECT dimensions, vector FROM vectors WHERE cache_key = ?", (key,)).fetchone()
        if row is None or int(row[0]) != dimensions:
            return None
        vector = np.frombuffer(row[1], dtype="<f4")
        if vector.size != dimensions or not np.isfinite(vector).all():
            return None
        return vector.copy()

    def put_many(self, entries: list[tuple[str, np.ndarray]], *, kind: str, scope: str) -> None:
        rows = []
        for key, vector in entries:
            values = np.asarray(vector, dtype="<f4").reshape(-1)
            if values.size == 0 or not np.isfinite(values).all():
                raise ValueError("Cannot cache an empty or non-finite SigLIP vector")
            rows.append((key, kind, scope, int(values.size), sqlite3.Binary(values.tobytes())))
        with self.connection:
            self.connection.executemany("INSERT OR REPLACE INTO vectors(cache_key, cache_kind, cache_scope, dimensions, vector) VALUES (?, ?, ?, ?, ?)", rows)

    def prune_snapshot_scopes(self, keep_scope: str) -> None:
        with self.connection:
            self.connection.execute("DELETE FROM vectors WHERE cache_kind IN ('parameter-row', 'value-anchor') AND cache_scope != ?", (keep_scope,))

    def compact(self) -> None:
        self.connection.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        self.connection.execute("VACUUM")

    def close(self) -> None:
        self.connection.close()

    def __enter__(self):
        return self

    def __exit__(self, _type, _value, _traceback) -> None:
        self.close()


def eligible(parameter: dict[str, object]) -> bool:
    name = str(parameter.get("technical_name") or "").lower()
    namespace = " ".join(str(parameter.get(key) or "") for key in ("category", "sub_category", "domain", "technical_name")).lower()
    if NON_ACOUSTIC_NAMESPACE.search(namespace):
        return False
    layer = str(parameter.get("domain_layer") or "").strip().upper()
    if layer == "GLOBAL_CONSENSUS_LAYER":
        return False  # retrieval-time pass only; never a SigLIP shard
    if layer:
        if layer not in ACOUSTIC_DOMAIN_LAYERS:
            return False
    elif str(parameter.get("retrieval_scope") or "sound") not in {"sound", "structure"}:
        return False  # legacy rows fall back to the established acoustic scope
    blocked_prefixes = ("validation_json_", "provenance_", "descriptive_metadata_", "classification_", "semantic_concept_", "smart_contract_", "licensing_", "contract_address_")
    return not name.startswith(blocked_prefixes) and "ownership_proof" not in name


def build_parameter_rows(snapshot: dict[str, object]) -> list[dict[str, str]]:
    parameters = [item for item in snapshot["parameters"] if eligible(item)]  # type: ignore[index,union-attr]
    return [{"technical_name": str(item["technical_name"]), "text": retrieval_text(item)} for item in parameters]


def write_vectors(path: Path, vectors: np.ndarray) -> None:
    temporary = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    with temporary.open("wb") as handle:
        handle.write(struct.pack("<II", len(vectors), vectors.shape[1]))
        vectors.astype("<f4", copy=False).tofile(handle)
    temporary.replace(path)


def read_vectors(path: Path) -> np.ndarray:
    with path.open("rb") as handle:
        count, dimensions = struct.unpack("<II", handle.read(8))
        values = np.fromfile(handle, dtype="<f4", count=count * dimensions)
    if values.size != count * dimensions:
        raise ValueError("Morpho vector file is truncated")
    return values.reshape(count, dimensions)


def load_runtime(model_path: Path):
    os.environ["CUDA_VISIBLE_DEVICES"] = ""
    import torch
    from transformers import AutoModel, AutoProcessor
    processor = AutoProcessor.from_pretrained(model_path, local_files_only=True)
    model = AutoModel.from_pretrained(model_path, local_files_only=True, dtype=torch.float32).to("cpu").eval()
    return torch, processor, model


def pooled(output, torch):
    return output if isinstance(output, torch.Tensor) else output.pooler_output


def embed_texts_cached(texts: list[str], torch, processor, model, cache: SiglipVectorStore, batch_size: int = 64, model_path: Path | None = None, *, kind: str = "value-anchor", scope: str = "", on_progress: Callable[[int, int], None] | None = None) -> np.ndarray:
    hashes = [cache.key(kind, scope, text) for text in texts]
    vectors: list[np.ndarray | None] = []
    pending: list[int] = []
    for index, value in enumerate(hashes):
        vector = cache.get(value)
        if vector is not None: vectors.append(vector)
        else: vectors.append(None); pending.append(index)
    if pending and (torch is None or processor is None or model is None):
        if model_path is None:
            raise RuntimeError("SigLIP model path is required for uncached value embeddings")
        torch, processor, model = load_runtime(model_path)
    for start in range(0, len(pending), batch_size):
        indexes = pending[start:start + batch_size]
        inputs = processor(text=[texts[index] for index in indexes], padding="max_length", truncation=True, return_tensors="pt")
        with torch.inference_mode():
            output = pooled(model.get_text_features(**inputs), torch)
            output = torch.nn.functional.normalize(output.float(), dim=-1).cpu().numpy().astype(np.float32)
        for index, vector in zip(indexes, output):
            vectors[index] = vector
        cache.put_many([(hashes[index], vector) for index, vector in zip(indexes, output)], kind=kind, scope=scope)
        if on_progress:
            on_progress(start + len(indexes), len(pending))
    return np.stack(vectors).astype(np.float32)  # type: ignore[arg-type]


def weighted_position(scores: np.ndarray, levels: np.ndarray) -> tuple[float, float]:
    order = np.argsort(-scores); margin = float(scores[order[0]] - scores[order[1]]) if len(scores) > 1 else 1.0
    weights = np.exp((scores - float(scores.max())) * 40.0); weights /= max(float(weights.sum()), 1e-12)
    return float(weights @ levels), margin


def expressive_position(scores: np.ndarray, levels: np.ndarray) -> tuple[float, float]:
    """Choose the strongest semantic level without averaging unrelated anchors toward 0.5."""
    order = np.argsort(levels); ordered_scores, ordered_levels = scores[order], levels[order]
    winner = int(np.argmax(ordered_scores)); ranked = np.argsort(-ordered_scores)
    margin = float(ordered_scores[ranked[0]] - ordered_scores[ranked[1]]) if len(ranked) > 1 else 1.0
    # A near-tie has no defensible winning level. np.argmax breaks ties at index 0,
    # which used to force the minimum for Range and the first option for Select.
    if margin < MIN_CLEAR_ANCHOR_MARGIN:
        return weighted_position(scores, levels)
    if winner == 0 or winner == len(ordered_levels) - 1:
        return float(ordered_levels[winner]), margin
    left, center, right = (float(ordered_scores[index]) for index in (winner - 1, winner, winner + 1))
    denominator = left - 2.0 * center + right
    offset = 0.0 if abs(denominator) < 1e-12 else max(-0.5, min(0.5, 0.5 * (left - right) / denominator))
    step = float(ordered_levels[winner + 1] - ordered_levels[winner])
    return float(max(0.0, min(1.0, ordered_levels[winner] + offset * step))), margin


def default_position(parameter: dict[str, object]) -> float:
    try:
        minimum, maximum, value = float(parameter.get("min_value", 0)), float(parameter.get("max_value", 1)), float(parameter.get("default", 0))
        return 0.5 if maximum <= minimum else max(0.0, min(1.0, (value - minimum) / (maximum - minimum)))
    except (TypeError, ValueError):
        return 0.5


def numeric_value(parameter: dict[str, object], position: float) -> float | int:
    minimum, maximum = float(parameter.get("min_value", 0)), float(parameter.get("max_value", 1))
    value = minimum + max(0.0, min(1.0, position)) * (maximum - minimum)
    step = float(parameter.get("step") or 0)
    if step > 0: value = minimum + round((value - minimum) / step) * step
    value = max(minimum, min(maximum, value))
    integral = all(isinstance(parameter.get(key), int) and not isinstance(parameter.get(key), bool) for key in ("min_value", "max_value", "step"))
    return int(round(value)) if integral else round(value, 8)


def load_value_sources(data_root: Path, snapshot: dict[str, object] | None = None):
    base = data_root / "v3"
    snapshot = snapshot or load_v3_snapshot(data_root)
    parameters = {str(item["technical_name"]): item for item in snapshot["parameters"]}
    range_manifest = read_json(base / "value-anchors" / "manifest.json")
    axes = read_json(base / "anchoring" / "axes.json").get("axes", [])
    polarity = read_json(base / "anchoring" / "polarity_matrix.json")
    relations = read_json(base / "relations" / "manifest.json").get("relations", [])
    ranges: dict[str, list[dict[str, object]]] = defaultdict(list); selects: dict[str, list[dict[str, object]]] = defaultdict(list)
    level_phrases = {0.0: "minimum, absent or extremely low", 0.25: "low and restrained", 0.5: "moderate and balanced", 0.75: "high and pronounced", 1.0: "maximum, extreme and dominant"}
    for name, rows in range_manifest.get("parameters", {}).items():
        parameter = parameters.get(str(name))
        if not parameter: continue
        context = retrieval_text(parameter)
        for row in rows:
            level = float(row.get("level", 0.5)); label = str(row.get("label") or level_phrases.get(level, "scaled intensity"))
            # Put the varying anchor before the long catalogue description: the local
            # SigLIP2 tokenizer truncates long text, which previously erased this suffix.
            anchor = f"Acoustic parameter level {level:.3f}: {label}; {level_phrases.get(level, label)}"
            ranges[str(name)].append({**row, "technical_name": name, "text": f"{anchor}. Parameter: {str(name).replace('_', ' ')}. Context: {context}"})
    for name, parameter in parameters.items():
        if parameter.get("ui_element") != "Range" or ranges.get(name): continue
        context = retrieval_text(parameter)
        for level, label in level_phrases.items():
            anchor = f"Acoustic parameter level {level:.3f}: {label}; {label}"
            ranges[name].append({"technical_name": name, "level": level, "label": label, "text": f"{anchor}. Parameter: {name.replace('_', ' ')}. Context: {context}"})
    for name, parameter in parameters.items():
        if parameter.get("ui_element") != "Select": continue
        context = retrieval_text(parameter); aliases = parameter.get("option_aliases") or {}
        options = parameter.get("options") or []
        if not isinstance(options, list): continue
        for raw_option in options:
            if not isinstance(raw_option, str): continue
            option = raw_option
            option_aliases = ", ".join(str(item) for item in aliases.get(option, [])) if isinstance(aliases, dict) else ""
            selects[name].append({"technical_name": name, "option": option, "text": f"Selected mode or option: {option.replace('_', ' ')}; aliases: {option_aliases}. Parameter: {name.replace('_', ' ')}. Context: {context}"})
    axis_rows = []
    for axis in axes:
        for anchor in axis.get("anchors", []):
            text = " | ".join(str(item.get("text")) for item in anchor.get("paraphrases", []) if item.get("text"))
            level = float(anchor.get("target_value", 0.5))
            axis_rows.append({"axis": axis.get("id"), "level": level, "text": f"Axis target level {level:.3f}: {text}"})
    return ranges, selects, axis_rows, polarity, relations


def value_anchor_texts(parameters: list[dict[str, object]], data_root: Path, snapshot: dict[str, object]) -> list[str]:
    ranges, selects, axis_rows, _polarity, relations = load_value_sources(data_root, snapshot)
    texts: list[str] = []
    relevant_axes = {str(axis) for parameter in parameters for axis in (parameter.get("axes") or [])}
    for parameter in parameters:
        name, ui = str(parameter.get("technical_name") or ""), str(parameter.get("ui_element") or "")
        if ui == "Range": texts.extend(str(row.get("text") or "") for row in ranges.get(name, []))
        elif ui == "Select": texts.extend(str(row.get("text") or "") for row in selects.get(name, []))
        elif ui == "Toggle":
            context = retrieval_text(parameter)
            texts.extend((f"Toggle state disabled, absent, inactive, switched off. Parameter: {name.replace('_', ' ')}. Context: {context}",
                          f"Toggle state enabled, present, active, switched on. Parameter: {name.replace('_', ' ')}. Context: {context}"))
    texts.extend(str(row.get("text") or "") for row in axis_rows if str(row.get("axis")) in relevant_axes)
    texts.extend(str(relation.get("text") or "") for relation in relations)
    return [text for text in texts if text]


def anchor_values(parameters: list[dict[str, object]], image_vector: np.ndarray, mode: str, data_root: Path, cache: SiglipVectorStore, torch, processor, model, model_path: Path | None = None, cache_scope: str = "") -> dict[str, dict[str, object]]:
    if mode == "default": return {}
    ranges, selects, axis_rows, polarity, relations = load_value_sources(data_root)
    requested: list[tuple[str, str, float | str, str]] = []
    selected_names = {str(item["technical_name"]) for item in parameters}
    for parameter in parameters:
        name, ui = str(parameter["technical_name"]), str(parameter.get("ui_element") or "")
        if ui == "Range":
            for row in sorted(ranges.get(name, []), key=lambda item: float(item.get("level", 0))): requested.append((name, "range", float(row.get("level", 0)), str(row.get("text") or "")))
        elif ui == "Select":
            for row in selects.get(name, []): requested.append((name, "select", str(row.get("option") or ""), str(row.get("text") or "")))
        elif ui == "Toggle":
            context = retrieval_text(parameter); requested.extend([(name, "toggle", "0", f"Toggle state disabled, absent, inactive, switched off. Parameter: {name.replace('_', ' ')}. Context: {context}"), (name, "toggle", "1", f"Toggle state enabled, present, active, switched on. Parameter: {name.replace('_', ' ')}. Context: {context}")])
    relevant_axes = {str(axis) for item in parameters for axis in (item.get("axes") or [])}
    for row in axis_rows:
        if str(row["axis"]) in relevant_axes: requested.append((str(row["axis"]), "axis", float(row["level"]), str(row["text"])))
    for relation in relations: requested.append((str(relation.get("id")), "relation", 0.0, str(relation.get("text") or "")))
    if not requested: return {}
    matrix = embed_texts_cached([item[3] for item in requested], torch, processor, model, cache, model_path=model_path, kind="value-anchor", scope=cache_scope)
    scores = matrix @ image_vector
    grouped: dict[tuple[str, str], list[tuple[float | str, float]]] = defaultdict(list)
    for item, score in zip(requested, scores): grouped[(item[0], item[1])].append((item[2], float(score)))
    axis_positions: dict[str, tuple[float, float]] = {}
    for axis in relevant_axes:
        entries = grouped.get((axis, "axis"), [])
        if entries:
            scorer = expressive_position if mode == "expressive" else weighted_position
            axis_positions[axis] = scorer(np.asarray([score for _, score in entries]), np.asarray([float(level) for level, _ in entries]))
    relation_adjustments: dict[str, float] = defaultdict(float); relation_hits: dict[str, list[str]] = defaultdict(list)
    relation_scores = [(relation, grouped.get((str(relation.get("id")), "relation"), [(0, -1.0)])[0][1]) for relation in relations]
    relation_scores.sort(key=lambda item: -item[1])
    if len(relation_scores) > 1 and relation_scores[0][1] - relation_scores[1][1] >= 0.001:
        for relation, _score in relation_scores[:2]:
            relation_id = str(relation.get("id")); amount = 0.08 if mode == "expressive" else 0.03
            for side in ("a", "b"):
                direction = float(relation.get(f"direction_{side}") or 0)
                for name in relation.get(f"params_{side}", []):
                    if name in selected_names: relation_adjustments[name] += direction * amount; relation_hits[name].append(relation_id)
    result: dict[str, dict[str, object]] = {}
    parameter_by_name = {str(item["technical_name"]): item for item in parameters}
    for name, parameter in parameter_by_name.items():
        ui = str(parameter.get("ui_element") or "")
        if ui == "Range":
            entries = grouped.get((name, "range"), [])
            if len(entries) < 2:
                result[name] = {"value": parameter.get("default", parameter.get("min_value", 0)), "source": "default", "detail": f"SigLIP Range anchors unavailable ({len(entries)}/5); retained V3 default", "value_confidence": 0.0}
                continue
            scorer = expressive_position if mode == "expressive" else weighted_position
            direct, margin = scorer(np.asarray([score for _, score in entries]), np.asarray([float(level) for level, _ in entries]))
            ambiguous = mode == "expressive" and margin < MIN_CLEAR_ANCHOR_MARGIN
            axis_values = []
            kind = str(parameter.get("quantity_kind") or "amount"); override = parameter.get("polarity_override")
            for axis in parameter.get("axes") or []:
                if axis not in axis_positions: continue
                sign = float(polarity.get(str(axis), {}).get(kind, 0))
                if isinstance(override, (int, float)) and override != 0: sign *= float(override)
                if sign: axis_values.append(axis_positions[str(axis)][0] if sign > 0 else 1.0 - axis_positions[str(axis)][0])
            target = direct if not axis_values else direct * 0.8 + float(np.mean(axis_values)) * 0.2
            target = max(0.0, min(1.0, target + relation_adjustments[name]))
            strength = 1.0 if mode == "expressive" else 0.35
            position = default_position(parameter) + (target - default_position(parameter)) * strength
            detail = f"Morpho Range anchors · mode {mode} · target {target:.3f} · margin {margin:.4f} · axes {len(axis_values)} · relations {','.join(relation_hits[name]) or 'none'}"
            if ambiguous:
                detail += " · ambiguous scores; weighted neutral estimate used"
            result[name] = {"value": numeric_value(parameter, position), "source": "morpho_value_anchor", "detail": detail, "value_confidence": min(1.0, max(0.0, margin / 0.01)), "anchor_target": target}
        elif ui in {"Select", "Toggle"}:
            entries = grouped.get((name, ui.lower()), [])
            if len(entries) < 2:
                result[name] = {"value": parameter.get("default", 0), "source": "default", "detail": f"SigLIP {ui} anchors unavailable ({len(entries)} options); retained V3 default", "value_confidence": 0.0}
                continue
            ordered = sorted(entries, key=lambda item: -item[1]); margin = ordered[0][1] - ordered[1][1]
            threshold = MIN_CLEAR_ANCHOR_MARGIN if mode == "expressive" else 0.006
            if margin < threshold:
                result[name] = {"value": parameter.get("default", 0), "source": "default", "detail": f"SigLIP {ui} anchors ambiguous · margin {margin:.4f} < {threshold:.4f}; retained V3 default", "value_confidence": 0.0}
                continue
            value: object = ordered[0][0]
            if ui == "Toggle": value = numeric_value(parameter, float(value))
            result[name] = {"value": value, "source": "morpho_value_anchor", "detail": f"Morpho {ui} anchors · mode {mode} · margin {margin:.4f}", "value_confidence": min(1.0, margin / 0.01), "anchor_target": value}
    return result


def build_index(
    data_root: Path, index_dir: Path, model_path: Path, batch_size: int,
    snapshot_path: Path | None = None, prepared_input_path: Path | None = None,
    source_revision: str | None = None, source_snapshot_sha256: str | None = None,
    excluded_sha256: str | None = None, excluded_count: int = 0,
) -> dict[str, object]:
    def report(event: str, **payload: object) -> None:
        print(json.dumps({"event": event, **payload}, ensure_ascii=False), flush=True)

    report("log", level="info", msg="Checking the prepared SigLIP2 source snapshot")
    snapshot = load_v3_snapshot(
        data_root, snapshot_path=snapshot_path, source_revision=source_revision,
        source_snapshot_sha256=source_snapshot_sha256, excluded_sha256=excluded_sha256,
        excluded_count=excluded_count,
    ) if snapshot_path else load_v3_snapshot(data_root)
    if prepared_input_path:
        prepared = read_json(prepared_input_path)
        if (prepared.get("source_revision") != snapshot["source_revision"]
                or prepared.get("source_snapshot_sha256") != snapshot["content_sha256"]
                or not isinstance(prepared.get("rows"), list)):
            raise ValueError("Prepared SigLIP input does not match the selected source snapshot.")
        rows = prepared["rows"]
    else:
        rows = build_parameter_rows(snapshot)
    report("progress", stage="source_rows", current=len(rows), total=len(rows))
    report("log", level="info", msg=f"Loaded {len(rows)} parameter rows; opening the local SigLIP2 model")
    hashes = [text_hash(row["text"]) for row in rows]
    cache_path = index_dir.parent / SIGLIP_CACHE_FILENAME
    torch, processor, model = load_runtime(model_path)
    report("progress", stage="model_ready", current=1, total=1)
    with SiglipVectorStore(cache_path) as cache:
        row_keys = [cache.key("parameter-row", str(snapshot["content_sha256"]), row["text"]) for row in rows]
        row_reused = sum(cache.get(key) is not None for key in row_keys)
        report("log", level="info", msg=f"Embedding parameter rows ({len(rows) - row_reused} new, {row_reused} reused)")
        matrix = embed_texts_cached([row["text"] for row in rows], torch, processor, model, cache,
                                    batch_size=batch_size, kind="parameter-row", scope=str(snapshot["content_sha256"]),
                                    on_progress=lambda current, total: report("progress", stage="parameter_rows", current=current, total=total))
        parameter_by_name = {str(item["technical_name"]): item for item in snapshot["parameters"]}  # type: ignore[index,union-attr]
        eligible_parameters = [parameter_by_name[row["technical_name"]] for row in rows if row["technical_name"] in parameter_by_name]
        anchors = value_anchor_texts(eligible_parameters, data_root, snapshot)
        anchor_keys = [cache.key("value-anchor", str(snapshot["content_sha256"]), text) for text in anchors]
        anchor_reused = sum(cache.get(key) is not None for key in anchor_keys)
        report("log", level="info", msg=f"Embedding value anchors ({len(anchors) - anchor_reused} new, {anchor_reused} reused)")
        if anchors:
            embed_texts_cached(anchors, torch, processor, model, cache, batch_size=batch_size,
                               kind="value-anchor", scope=str(snapshot["content_sha256"]),
                               on_progress=lambda current, total: report("progress", stage="value_anchors", current=current, total=total))
    encoded = len(rows) - row_reused
    staging = index_dir.with_name(f"{index_dir.name}.building")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True, exist_ok=True)
    write_vectors(staging / "embeddings.f32", matrix)
    stored_rows = [{"technical_name": row["technical_name"], "text_sha256": value} for row, value in zip(rows, hashes)]
    atomic_json(staging / "rows.json", stored_rows)
    vector_fingerprint = hashlib.sha256((MODEL_REVISION + "\0" + str(snapshot["content_sha256"]) + "\0" + "\n".join(hashes)).encode("utf-8")).hexdigest()
    manifest = {"schema_version": 1, "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "model_id": MODEL_ID, "model_revision": MODEL_REVISION, "model_path": str(model_path), "device": "cpu", "dtype": "float32", "normalization": "l2", "parameter_count": len(rows), "dimensions": int(matrix.shape[1]), "source_snapshot_sha256": snapshot["content_sha256"], "source_revision": snapshot["source_revision"], "vector_fingerprint": vector_fingerprint, "dataset_version": snapshot["dataset_version"], "excluded_sha256": snapshot["excluded_sha256"], "encoded": encoded, "reused": row_reused, "anchor_vector_count": len(anchors), "anchor_encoded": len(anchors) - anchor_reused, "cache_file": SIGLIP_CACHE_FILENAME, "scopes": ["sound", "structure"]}
    atomic_json(staging / "manifest.json", manifest)
    report("log", level="info", msg="Validating source freshness and publishing the completed SigLIP2 index")
    ensure_snapshot_revision_current(snapshot, load_v3_snapshot(data_root))
    backup = index_dir.with_name(f"{index_dir.name}.previous")
    shutil.rmtree(backup, ignore_errors=True)
    if index_dir.exists(): index_dir.replace(backup)
    try:
        staging.replace(index_dir)
    except Exception:
        if backup.exists() and not index_dir.exists(): backup.replace(index_dir)
        raise
    with SiglipVectorStore(cache_path) as cache:
        cache.prune_snapshot_scopes(str(snapshot["content_sha256"]))
        cache.compact()
    shutil.rmtree(backup, ignore_errors=True)
    report("progress", stage="complete", current=1, total=1)
    return manifest


def index_status(data_root: Path, index_dir: Path) -> dict[str, object]:
    manifest_path = index_dir / "manifest.json"
    if not manifest_path.exists():
        return {"ready": False, "status": "not_built", "model_id": MODEL_ID}
    manifest = read_json(manifest_path)
    snapshot = load_v3_snapshot(data_root)
    stale = []
    if manifest.get("source_snapshot_sha256") != snapshot["content_sha256"]: stale.append("V3 dataset changed")
    if manifest.get("excluded_sha256") != snapshot["excluded_sha256"]: stale.append("excluded registry changed")
    if manifest.get("model_revision") != MODEL_REVISION: stale.append("model revision changed")
    return {"ready": not stale, "status": "stale" if stale else "ready", "stale_reasons": stale, **manifest}


def active_parameter(parameter: dict[str, object], similarity: float, anchored: dict[str, object] | None = None) -> dict[str, object]:
    default = parameter.get("default", "")
    if isinstance(default, list): default = ", ".join(str(item) for item in default)
    allowed = ("technical_name", "name_ru", "description_en", "description_ru", "category", "sub_category", "ui_element", "min_value", "max_value", "step", "unit", "options", "select_value_mapping", "min_length", "max_length", "domain", "quantity_kind")
    result = {key: parameter[key] for key in allowed if key in parameter}
    value = anchored.get("value", default) if anchored else default
    return {**result, "default": default, "suggested_value": value, "current_value": value, "before": default, "source": anchored.get("source", "default") if anchored else "default", "detail": anchored.get("detail") if anchored else "SigLIP2 image similarity; value remains at V3 default", "value_confidence": anchored.get("value_confidence", 0.0) if anchored else 0.0, "anchor_target": anchored.get("anchor_target") if anchored else None, "similarity": round(similarity, 7), "axes": parameter.get("axes") or [], "lyria_prompt_tags": parameter.get("lyria_prompt_tags") or [], "semantic_keywords": parameter.get("semantic_keywords") or [], "retrieval_scope": parameter.get("retrieval_scope") or "sound"}


def search_image(image_path: Path, data_root: Path, index_dir: Path, model_path: Path, top_k: int, value_mode: str = "expressive") -> dict[str, object]:
    status = index_status(data_root, index_dir)
    if not status.get("ready"):
        raise RuntimeError("Morpho index is not ready: " + "; ".join(status.get("stale_reasons", [])))
    rows, vectors = read_json(index_dir / "rows.json"), read_vectors(index_dir / "embeddings.f32")
    if len(rows) != len(vectors) or vectors.shape[1] != int(status["dimensions"]):
        raise RuntimeError("Morpho index row/vector mismatch")
    snapshot = load_v3_snapshot(data_root)
    parameters = {item["technical_name"]: item for item in snapshot["parameters"]}
    with SiglipVectorStore(index_dir.parent / SIGLIP_CACHE_FILENAME) as cache:
        image_key = cache.key("image-query", "", IMAGE_QUERY_CACHE_VERSION + ":" + sha256_file(image_path))
        query = cache.get(image_key, int(status["dimensions"]))
        torch = processor = model = None
        if query is None:
            torch, processor, model = load_runtime(model_path)
            from PIL import Image
            with Image.open(image_path) as source:
                image = source.convert("RGB")
                inputs = processor(images=[image], return_tensors="pt")
            with torch.inference_mode():
                encoded = pooled(model.get_image_features(**inputs), torch)
                query = torch.nn.functional.normalize(encoded.float(), dim=-1).cpu().numpy()[0]
            cache.put_many([(image_key, query)], kind="image-query", scope="")
        scores = vectors @ query
        count = min(max(1, top_k), len(rows))
        order = np.argsort(-scores)[:count]
        ranked_parameters = [parameters[rows[int(index)]["technical_name"]] for index in order]
        anchors = anchor_values(ranked_parameters, query, value_mode, data_root, cache, torch, processor, model,
                                model_path=model_path, cache_scope=str(snapshot["content_sha256"]))
        results = [active_parameter(parameter, float(scores[int(index)]), anchors.get(str(parameter["technical_name"]))) for parameter, index in zip(ranked_parameters, order)]
    return {"results": results, "top_k": count, "value_mode": value_mode, "anchored_count": len(anchors), "index": status, "image": {"name": image_path.name}}


def _matrix_image(matrix: np.ndarray, size: tuple[int, int]):
    from PIL import Image

    values = np.nan_to_num(np.asarray(matrix, dtype=np.float32))
    low, high = np.percentile(values, [2.0, 98.0])
    normalized = np.clip((values - low) / max(float(high - low), 1e-6), 0.0, 1.0)
    red = np.clip(1.8 * normalized, 0.0, 1.0)
    green = np.clip(1.8 * normalized - 0.45, 0.0, 1.0)
    blue = np.clip(1.4 - 1.5 * normalized, 0.0, 1.0)
    rgb = (np.stack((red, green, blue), axis=-1) * 255.0).astype(np.uint8)
    return Image.fromarray(np.flipud(rgb), mode="RGB").resize(size, Image.Resampling.BILINEAR)


def _zscore_channel(matrix: np.ndarray, clip: float = 3.0) -> np.ndarray:
    values = np.nan_to_num(np.asarray(matrix, dtype=np.float32))
    normalized = (values - float(values.mean())) / max(float(values.std()), 1e-6)
    return np.clip((normalized + clip) / (2.0 * clip), 0.0, 1.0)


def _rgb_delta_image(decibels: np.ndarray):
    import librosa
    from PIL import Image

    red = _zscore_channel(decibels)
    green = _zscore_channel(librosa.feature.delta(decibels, order=1))
    blue = _zscore_channel(librosa.feature.delta(decibels, order=2))
    rgb = (np.stack((red, green, blue), axis=-1) * 255.0).astype(np.uint8)
    return Image.fromarray(np.flipud(rgb), mode="RGB")


def audio_spectrogram(audio_path: Path, output_path: Path, offset: float, duration: float, detail: str, layout: str) -> dict[str, object]:
    import librosa
    from PIL import Image

    fft_sizes = {"low": 512, "medium": 1024, "high": 2048}
    n_fft = 2048 if layout == "rgb_delta" else fft_sizes.get(detail, 1024)
    audio, sample_rate = librosa.load(
        audio_path,
        sr=44100 if layout == "rgb_delta" else 32000,
        mono=True,
        offset=max(0.0, offset),
        duration=max(0.1, duration),
    )
    if audio.size == 0:
        raise RuntimeError("The selected audio segment is empty")
    n_mels = 256 if layout == "rgb_delta" else 224
    hop_length = max(64, round((audio.size - n_fft) / max(1, n_mels - 1))) if layout == "rgb_delta" else max(64, n_fft // 4)
    mel = librosa.feature.melspectrogram(
        y=audio,
        sr=sample_rate,
        n_fft=n_fft,
        hop_length=hop_length,
        n_mels=n_mels,
        power=2.0,
        center=False if layout == "rgb_delta" else True,
    )
    decibels = librosa.power_to_db(mel, ref=np.max, top_db=80.0)
    if layout == "rgb_delta":
        source_image = _rgb_delta_image(decibels)
        pre_resize = [source_image.width, source_image.height]
        image = source_image.resize((224, 224), Image.Resampling.BILINEAR)
    elif layout == "composite":
        magnitude = np.abs(librosa.stft(audio, n_fft=n_fft, hop_length=hop_length))
        stft_db = librosa.amplitude_to_db(magnitude, ref=np.max, top_db=80.0)
        chroma = librosa.feature.chroma_stft(S=magnitude**2, sr=sample_rate)
        contrast = librosa.feature.spectral_contrast(
            S=magnitude,
            sr=sample_rate,
            n_fft=n_fft,
            hop_length=hop_length,
        )
        image = Image.new("RGB", (224, 224))
        for position, matrix in (
            ((0, 0), decibels),
            ((112, 0), stft_db),
            ((0, 112), chroma),
            ((112, 112), contrast),
        ):
            image.paste(_matrix_image(matrix, (112, 112)), position)
    else:
        image = _matrix_image(decibels, (224, 224))
    if layout != "rgb_delta":
        pre_resize = [int(decibels.shape[1]), int(decibels.shape[0])]
    image.save(output_path, format="PNG")
    return {
        "sample_rate": sample_rate,
        "n_fft": n_fft,
        "hop_length": hop_length,
        "mel_bands": n_mels,
        "pre_resize_shape": pre_resize,
        "offset": max(0.0, offset),
        "duration": max(0.1, duration),
        "detail": detail,
        "layout": layout,
        "panels": ["mel", "delta_1", "delta_2"] if layout == "rgb_delta" else (["mel", "stft", "chroma", "spectral_contrast"] if layout == "composite" else ["mel"]),
    }


def search_audio(audio_path: Path, data_root: Path, index_dir: Path, model_path: Path, top_k: int, value_mode: str, offset: float, duration: float, detail: str, layout: str) -> dict[str, object]:
    with tempfile.TemporaryDirectory(prefix="meta-crystal-siglip-audio-") as directory:
        image_path = Path(directory) / "spectrogram.png"
        spectrogram = audio_spectrogram(audio_path, image_path, offset, duration, detail, layout)
        result = search_image(image_path, data_root, index_dir, model_path, top_k, value_mode)
        result["audio"] = {
            "name": audio_path.name,
            **spectrogram,
            "image_base64": base64.b64encode(image_path.read_bytes()).decode("ascii"),
        }
        return result


def smoke(model_path: Path) -> dict[str, object]:
    from PIL import Image
    started = time.perf_counter()
    torch, processor, model = load_runtime(model_path)
    loaded = time.perf_counter()
    image = Image.new("RGB", (224, 224), color=(25, 75, 140))
    text_inputs = processor(text=["a dark resonant blue acoustic texture"], padding="max_length", return_tensors="pt")
    image_inputs = processor(images=[image], return_tensors="pt")
    with torch.inference_mode():
        text = pooled(model.get_text_features(**text_inputs), torch)
        visual = pooled(model.get_image_features(**image_inputs), torch)
        text = torch.nn.functional.normalize(text.float(), dim=-1)
        visual = torch.nn.functional.normalize(visual.float(), dim=-1)
        similarity = float((text @ visual.T)[0, 0])
    finished = time.perf_counter()
    try:
        import psutil
        rss_mb = round(psutil.Process().memory_info().rss / 1024 / 1024, 1)
    except ImportError:
        rss_mb = None
    return {
        "status": "ok", "model_id": MODEL_ID, "revision": MODEL_REVISION,
        "model_path": str(model_path), "device": "cpu", "torch": torch.__version__,
        "dimensions": int(text.shape[-1]), "load_seconds": round(loaded - started, 3),
        "inference_seconds": round(finished - loaded, 3), "rss_mb": rss_mb,
        "sample_cosine_similarity": round(similarity, 7),
    }


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["smoke", "status", "build-index", "search", "search-audio"])
    parser.add_argument("--model-path", type=Path, default=DEFAULT_MODEL_PATH)
    parser.add_argument("--data-root", type=Path, default=DEFAULT_DATA_ROOT)
    parser.add_argument("--index-dir", type=Path, default=DEFAULT_INDEX_DIR)
    parser.add_argument("--batch-size", type=int, default=24)
    parser.add_argument("--parameter-snapshot", type=Path)
    parser.add_argument("--prepared-input", type=Path)
    parser.add_argument("--source-revision")
    parser.add_argument("--source-snapshot-sha256")
    parser.add_argument("--excluded-sha256")
    parser.add_argument("--excluded-count", type=int, default=0)
    parser.add_argument("--image", type=Path)
    parser.add_argument("--audio", type=Path)
    parser.add_argument("--offset", type=float, default=0.0)
    parser.add_argument("--duration", type=float, default=10.0)
    parser.add_argument("--spectrogram-detail", choices=["low", "medium", "high"], default="medium")
    parser.add_argument("--spectrogram-layout", choices=["mel", "composite", "rgb_delta"], default="rgb_delta")
    parser.add_argument("--top-k", type=int, default=20)
    parser.add_argument("--value-mode", choices=["expressive", "conservative", "default"], default="expressive")
    args = parser.parse_args()
    if args.command == "smoke":
        print(json.dumps(smoke(args.model_path.resolve()), ensure_ascii=False), flush=True)
    elif args.command == "status":
        print(json.dumps(index_status(args.data_root.resolve(), args.index_dir.resolve()), ensure_ascii=False), flush=True)
    elif args.command == "build-index":
        print(json.dumps({"event": "completed", **build_index(
            args.data_root.resolve(), args.index_dir.resolve(), args.model_path.resolve(), max(1, min(128, args.batch_size)),
            args.parameter_snapshot.resolve() if args.parameter_snapshot else None,
            args.prepared_input.resolve() if args.prepared_input else None,
            args.source_revision, args.source_snapshot_sha256, args.excluded_sha256, args.excluded_count,
        )}, ensure_ascii=False), flush=True)
    elif args.command == "search":
        if not args.image: parser.error("--image is required for search")
        print(json.dumps(search_image(args.image.resolve(), args.data_root.resolve(), args.index_dir.resolve(), args.model_path.resolve(), max(1, min(100, args.top_k)), args.value_mode), ensure_ascii=False), flush=True)
    elif args.command == "search-audio":
        if not args.audio: parser.error("--audio is required for search-audio")
        print(json.dumps(search_audio(args.audio.resolve(), args.data_root.resolve(), args.index_dir.resolve(), args.model_path.resolve(), max(1, min(100, args.top_k)), args.value_mode, max(0.0, args.offset), max(0.1, args.duration), args.spectrogram_detail, args.spectrogram_layout), ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
