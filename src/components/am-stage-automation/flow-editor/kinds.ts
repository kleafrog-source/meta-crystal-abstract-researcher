/**
 * Editor visual constants — port kind colors/labels, status presentation.
 *
 * Colors are semantic accents per data kind (typed ports, chaiNNer-style):
 * during a connection drag only compatible handles stay visibly active.
 * Statuses always combine color + icon/text (color is never the only signal).
 */

import type { PortKind, StageStatus } from "./adapter";
type AttemptStatus = "running" | "succeeded" | "failed" | "cancelled" | "interrupted";
type RunStatus = "preparing" | "running" | "stopping" | "stopped" | "failed" | "interrupted" | "finished";

export const KIND_COLORS: Record<PortKind, string> = {
  // Qualitative, high-luminance palette for the dark canvas. Each port kind
  // keeps a stable color so repeated colors always mean the same data type.
  brief: "#F28E2B",
  "segment-plan": "#59A14F",
  "parameter-bank": "#E15759",
  description: "#B07AA1",
  transcription: "#D37295",
  "audio-analysis": "#9C755F",
  "acoustic-analysis": "#4E79A7",
  "language-analysis": "#76B7B2",
  "voice-analysis": "#FF9DA7",
  "helm-analysis": "#79706E",
  "gap-descriptions": "#6B6ECF",
  "text-feature-snapshot": "#8CD17D",
  "ranking-variants": "#B5CF6B",
  "natural-description": "#499894",
  "reverse-query": "#AF7AA1",
  "run-bundle": "#BAB0AC",
  text: "#EDC948",
  "record-set": "#86BCB6",
  decision: "#F1CE63",
  "vocal-allocation": "#FFBE7D",
  "flowmusic-timeline": "#A0CBE8",
  "llm-advice": "#FABFD2",
};

export const KIND_LABELS_RU: Record<PortKind, string> = {
  brief: "Brief (текст задания)",
  "segment-plan": "План сегментов (узлы Рабочей оси)",
  "parameter-bank": "Банк параметров",
  description: "Описание (по узлам)",
  transcription: "Транскрипция (по узлам)",
  "audio-analysis": "Акустический анализ",
  "acoustic-analysis": "Акустические признаки (Librosa)",
  "language-analysis": "Определение языка",
  "voice-analysis": "Оценка тембра",
  "helm-analysis": "HELM-анализ (отключено)",
  "gap-descriptions": "Описания пробелов",
  "text-feature-snapshot": "Снимок текстовых признаков",
  "ranking-variants": "Варианты рейтинга",
  "natural-description": "Описание признаков (LLM)",
  "reverse-query": "Обратный запрос",
  "run-bundle": "Свёртка результатов прогона",
  text: "Текст",
  "record-set": "Набор записей",
  decision: "Решение маршрутизации",
  "vocal-allocation": "Vocal allocation (матрица)",
  "flowmusic-timeline": "FLOWMUSIC-таймлайн",
  "llm-advice": "Рекомендация LLM",
};

/** Palette grouping (families from the action catalog, RU labels). */
export const FAMILY_LABELS_RU: Record<string, string> = {
  brief: "Brief · источники текста",
  audio: "Аудио · анализ и узлы",
  text: "Текст · retrieval",
  spectrogram: "Спектрограмма · retrieval",
  stage2: "Stage-2 · консенсус",
  "text-features": "Признаки · статистика",
  bundle: "Результаты · сборка",
};

/** Stage status presentation: color + icon + RU label (never color-only). */
export const STAGE_STATUS_META: Record<StageStatus, { label: string; icon: string; className: string }> = {
  pending: { label: "ожидает", icon: "◌", className: "bg-muted text-muted-foreground border-border" },
  running: { label: "выполняется", icon: "▶", className: "bg-amber-500/15 text-amber-800 border-amber-500/50" },
  succeeded: { label: "успех", icon: "✓", className: "bg-emerald-500/15 text-emerald-800 border-emerald-500/50" },
  failed: { label: "ошибка", icon: "✕", className: "bg-red-500/15 text-red-800 border-red-500/50" },
  cancelled: { label: "отменено", icon: "⊘", className: "bg-stone-500/15 text-stone-700 border-stone-500/40" },
  interrupted: { label: "прервано", icon: "⏸", className: "bg-orange-500/15 text-orange-800 border-orange-500/50" },
  skipped: { label: "пропущено", icon: "⤼", className: "bg-muted/60 text-muted-foreground/80 border-dashed" },
};

export const RUN_STATUS_META: Record<RunStatus, { label: string; className: string }> = {
  preparing: { label: "подготовка", className: "bg-slate-500/15 text-slate-700 border-slate-500/40" },
  running: { label: "выполняется", className: "bg-amber-500/15 text-amber-800 border-amber-500/50" },
  stopping: { label: "останавливается", className: "bg-orange-500/15 text-orange-800 border-orange-500/50" },
  stopped: { label: "остановлено", className: "bg-stone-500/15 text-stone-700 border-stone-500/40" },
  failed: { label: "ошибка", className: "bg-red-500/15 text-red-800 border-red-500/50" },
  interrupted: { label: "прервано", className: "bg-orange-500/15 text-orange-800 border-orange-500/50" },
  finished: { label: "завершено", className: "bg-emerald-500/15 text-emerald-800 border-emerald-500/50" },
};

export const ATTEMPT_STATUS_RU: Record<AttemptStatus, string> = {
  running: "выполняется",
  succeeded: "успех",
  failed: "ошибка",
  cancelled: "отменено",
  interrupted: "прервано",
};

/** Data-kind edge stroke color. */
export function edgeColor(kind: string | undefined, isDependency: boolean, edgeId?: string): string {
  if (isDependency) return "#E2E8F0"; // neutral dashed arrow: dependency/order, not data
  if (edgeId) {
    // Give each connection its own deterministic hue so parallel edges remain
    // traceable. The edge label still carries the semantic data kind.
    let hash = 0;
    for (let index = 0; index < edgeId.length; index += 1) {
      hash = (hash * 31 + edgeId.charCodeAt(index)) >>> 0;
    }
    const hue = Math.round((hash * 137.508) % 360);
    return `hsl(${hue} 78% 68%)`;
  }
  if (kind && kind in KIND_COLORS) return KIND_COLORS[kind as PortKind];
  return "#78716c";
}

/** Human (RU) bank names for Stage destinations — the chip shows these;
 *  technical bankId/pass stay in tooltips/details. */
export const BANK_LABELS_RU: Record<string, string> = {
  "qwen-text": "Qwen · текст",
  "gemma-text": "Gemma · текст",
  clap: "CLAP · аудио",
  siglip: "SigLIP · спектрограмма",
  "gemma-audio": "Gemma · аудио",
  "client-stage2": "Stage-2 · консенсус",
  "server-stage2": "Stage-2 · второй проход",
};

/** Human (RU) pass names (retrieval pass of a bank). */
export const PASS_LABELS_RU: Record<string, string> = {
  resolved: "значения",
  awtd: "имена",
  "client-smooth": "сглаживание",
  stage2: "второй проход",
};
