"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Eye, FileOutput, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useUiText } from "@/lib/ui-i18n";

type Artifact = {
  id: string;
  attemptId: string;
  kind: string;
  bankId: string | null;
  pass?: string | null;
  payload: { data?: unknown };
};
type Stage = {
  stageId: string;
  actionId: string;
  status: string;
  successfulAttemptId: string | null;
  artifacts: Artifact[];
};
type Run = {
  id: string;
  title: string;
  status: string;
  scenarioId: string | null;
  plan?: { scenarioRef: { id: string; version: number } };
  stages: Stage[];
};

function destination(stage: Stage, artifact: Artifact): string {
  if (artifact.kind === "brief" && ["brief.combine_segment_texts", "text.assemble"].includes(stage.actionId)) return "Brief field · Work Axis";
  if (artifact.kind === "parameter-bank" && stage.actionId === "text.qwen.resolved") return "Qwen3 ParameterBank";
  if (artifact.kind === "parameter-bank" && ["data.merge", "data.intersection", "data.difference", "data.select", "data.split", "flow.join", "stage2.server", "vocal_allocation.search"].includes(stage.actionId)) return "v3.active_parameters · explicit Stage Apply preview";
  if (stage.actionId === "audio.segment") return "Work Axis · saved audio windows";
  return "Stage result viewer · read-only";
}

function parameterCount(artifact: Artifact): number | null {
  if (artifact.kind !== "parameter-bank") return null;
  if (Array.isArray(artifact.payload.data)) return artifact.payload.data.length;
  if (artifact.payload.data && typeof artifact.payload.data === "object") {
    const data = artifact.payload.data as { parameters?: unknown; rows?: unknown; segments?: unknown };
    if (Array.isArray(data.parameters)) return data.parameters.length;
    if (Array.isArray(data.rows)) return data.rows.length;
    if (Array.isArray(data.segments)) {
      const segmentParameters = data.segments.map((segment) => segment && typeof segment === "object" ? (segment as { parameters?: unknown }).parameters : null);
      if (segmentParameters.every(Array.isArray)) return segmentParameters.reduce<number>((total, parameters) => total + (parameters as unknown[]).length, 0);
    }
  }
  return null;
}

export function AutomationRunResultHandoff({ run, onView }: { run: Run; onView: (stage: Stage, artifact: Artifact) => void }) {
  const t = useUiText();
  const [selection, setSelection] = useState("");
  const options = useMemo(() => run.stages.flatMap((stage) => stage.artifacts.map((artifact) => ({ stage, artifact, key: `${stage.stageId}:${artifact.id}:${artifact.attemptId}` }))), [run.stages]);
  useEffect(() => { setSelection(""); }, [run.id]);
  const selected = options.find((item) => item.key === selection);

  return <section className="space-y-3 rounded-md border border-cyan-400/40 bg-cyan-950/15 p-3" aria-label={t("Automation result handoff")} data-automation-result-handoff>
    <div className="flex items-center gap-2">
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-950/50 text-xs font-semibold text-emerald-100">3</span>
      <div className="min-w-0 flex-1">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Eye className="size-4 text-cyan-200" />{t("3. View result")}</h3>
        <p className="text-[11px] text-muted-foreground">{t("Choose a saved artifact from this Run. Viewing does not change Stage content.")}</p>
      </div>
    </div>
    {options.length ? <label className="grid gap-1 text-xs">{t("Result to view")}
      <select aria-label={t("Result to view")} className="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-foreground" value={selection} onChange={(event) => setSelection(event.target.value)}>
        <option value="">{t("Select a step and artifact")}</option>
        {options.map(({ stage, artifact, key }) => <option key={key} value={key}>{stage.actionId} · {artifact.kind}{artifact.bankId ? ` · ${artifact.bankId}` : ""}{artifact.pass ? ` · ${artifact.pass}` : ""} · ${artifact.id.slice(0, 8)}</option>)}
      </select>
    </label> : <p className="rounded border border-dashed border-border/70 p-2 text-xs text-muted-foreground">{t("The selected Run has no saved artifacts to view yet.")}</p>}
    {selected ? <div className="grid gap-2 rounded border border-border/70 bg-background/40 p-2 text-[11px] sm:grid-cols-2">
      <div><span className="text-muted-foreground">{t("Scenario / Run")}</span><div className="break-words">{run.title} · {run.status} · {run.id.slice(0, 8)}</div><div className="text-muted-foreground">{run.plan?.scenarioRef.id ?? run.scenarioId ?? "—"} · v{run.plan?.scenarioRef.version ?? "—"}</div></div>
      <div><span className="text-muted-foreground">{t("Source step / type")}</span><div className="break-words">{selected.stage.actionId} · {selected.artifact.kind}{selected.artifact.bankId ? ` · ${selected.artifact.bankId}` : ""}</div><div className="text-muted-foreground">{parameterCount(selected.artifact) === null ? t("Parameter count: not applicable") : `${t("Parameters")}: ${parameterCount(selected.artifact)}`}</div></div>
      <div className="sm:col-span-2"><span className="text-muted-foreground">{t("Stage destination")}</span><div className="flex items-center gap-1.5"><FileOutput className="size-3.5 text-cyan-200" />{t(destination(selected.stage, selected.artifact))}</div><p className="mt-1 text-muted-foreground">{t("Stage destination behavior is described in the viewer. Opening it only selects this artifact; it does not load, replace, or apply it.")}</p></div>
    </div> : null}
    <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
      <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-emerald-300/40 bg-emerald-950/50 text-xs font-semibold text-emerald-100">4</span>
      <div className="min-w-0 flex-1"><h4 className="flex items-center gap-1.5 text-xs font-semibold"><ListChecks className="size-3.5 text-emerald-200" />{t("4. Continue in Tri-Modal Stage")}</h4><p className="text-[10px] text-muted-foreground">Просмотр открывает артефакт только для чтения. Если для типа результата доступно Apply/Import, это отдельное явное действие; перенос в рабочее состояние Stage отмечается как изменение и сохраняется только кнопкой Save. Для банков параметров используется preview → подтверждение Stage Apply.</p></div>
      <Button size="sm" disabled={!selected} onClick={() => { if (selected) onView(selected.stage, selected.artifact); }}>
        <ArrowRight className="size-4" />{t("View selected artifact in Tri-Modal Stage")}
      </Button>
    </div>
  </section>;
}
