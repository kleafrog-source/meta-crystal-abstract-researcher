"use client";

import type { ActiveParameter, ParameterValue } from "@/lib/rag-v3/types";
import { selectOptionForValue } from "@/lib/rag-v3/value-selection";
import { useUiText } from "@/lib/ui-i18n";

function displayValue(value: ParameterValue | string | number | undefined): string {
  if (value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return JSON.stringify(value);
}

export function ParameterBankTable({
  parameters,
  titleOrder,
}: {
  parameters: ActiveParameter[];
  titleOrder: "en-ru" | "ru-en";
}) {
  const t = useUiText();
  if (parameters.length === 0) {
    return <div className="min-h-24 rounded-lg border border-border bg-black/55 p-4 text-center text-xs text-muted-foreground">{t("No active parameters yet")}</div>;
  }

  return (
    <div className="max-h-[min(70vh,48rem)] overflow-auto rounded-lg border border-border bg-black/55">
      <table className="w-full min-w-[640px] table-fixed border-collapse text-left text-xs">
        <colgroup><col className="w-[22%]" /><col className="w-[40%]" /><col className="w-[18%]" /><col className="w-[8%]" /><col className="w-[12%]" /></colgroup>
        <thead className="sticky top-0 z-10 bg-zinc-900 text-[10px] uppercase tracking-wide text-zinc-300">
          <tr>
            <th className="border-b border-white/10 px-1.5 py-1.5">{t("Name")}</th>
            <th className="border-b border-white/10 px-1.5 py-1.5">{t("Description")}</th>
            <th className="border-b border-white/10 px-1.5 py-1.5">{t("Value")}</th>
            <th className="border-b border-white/10 px-1.5 py-1.5">{t("Type")}</th>
            <th className="border-b border-white/10 px-1.5 py-1.5">{t("Default")}</th>
          </tr>
        </thead>
        <tbody>
          {parameters.map((parameter) => {
            const current = parameter.selected_value ?? parameter.current_value;
            const currentOption = selectOptionForValue(parameter, current as ParameterValue | undefined);
            const description = titleOrder === "ru-en" ? parameter.description_ru || parameter.description_en : parameter.description_en || parameter.description_ru;
            return (
              <tr key={parameter.technical_name} className="align-top hover:bg-white/[0.035]">
                <td className="border-b border-white/[0.07] px-1.5 py-1.5">
                  <div className="line-clamp-2 break-words font-medium leading-tight text-zinc-100">{parameter.name_ru || parameter.technical_name}</div>
                  <div className="mt-0.5 line-clamp-1 break-all font-mono text-[9px] leading-tight text-zinc-500">{parameter.technical_name}</div>
                </td>
                <td className="border-b border-white/[0.07] px-1.5 py-1.5"><div className="line-clamp-2 text-[10px] leading-tight text-zinc-400" title={description}>{description || "—"}</div></td>
                <td className="border-b border-white/[0.07] px-1.5 py-1.5"><div className="line-clamp-2 break-words text-cyan-100">{currentOption ?? displayValue(current)}</div>{currentOption ? <div className="mt-0.5 line-clamp-1 break-all font-mono text-[9px] leading-tight text-zinc-500">{displayValue(current)}</div> : null}</td>
                <td className="border-b border-white/[0.07] px-1.5 py-1.5 text-zinc-400">{parameter.ui_element}</td>
                <td className="border-b border-white/[0.07] px-1.5 py-1.5"><div className="line-clamp-2 break-words text-zinc-400">{displayValue(parameter.default)}</div></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
