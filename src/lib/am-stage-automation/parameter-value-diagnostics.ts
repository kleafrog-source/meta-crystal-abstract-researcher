type ParameterRecord = Record<string, unknown> & { technical_name?: unknown };
type MissingReason = "domain_unavailable" | "uncertain" | "error" | "not_attempted" | "artifacts_required" | "legacy_unknown" | "unsupported_type" | "missing_status";

const object = (value: unknown): Record<string, unknown> | null => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function isJsonSafeValue(value: unknown): boolean {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonSafeValue);
  if (value && typeof value === "object") return Object.values(value).every(isJsonSafeValue);
  return false;
}

export function hasExplicitCurrentValue(parameter: object): boolean {
  const row = parameter as Record<string, unknown>;
  return Object.prototype.hasOwnProperty.call(row, "current_value")
    && row.current_value !== undefined
    && row.current_value !== null
    && isJsonSafeValue(row.current_value);
}

export function parameterRequiresSelectedValue(parameter: object): boolean {
  return ["Range", "Select", "Toggle"].includes(String((parameter as Record<string, unknown>).ui_element));
}

export function extractParameterValueRows(data: unknown): ParameterRecord[] {
  if (Array.isArray(data)) return data.filter((item): item is ParameterRecord => Boolean(object(item)?.technical_name));
  const record = object(data);
  if (!record) return [];
  for (const key of ["parameters", "results", "stage2_hits"]) {
    if (Array.isArray(record[key])) return extractParameterValueRows(record[key]);
  }
  if (Array.isArray(record.segments)) return record.segments.flatMap((segment) => extractParameterValueRows(object(segment)?.parameters));
  return [];
}

export function stripUnavailableParameterDefaults(data: unknown): unknown {
  if (Array.isArray(data)) return data.map((item) => stripUnavailableParameterDefaults(item));
  const record = object(data);
  if (!record) return data;
  const copy: Record<string, unknown> = { ...record };
  if (copy.value_status === "domain_unavailable") {
    delete copy.default;
    delete copy.catalogue_default;
    delete copy.current_value;
    delete copy.suggested_value;
    delete copy.selected_value;
  }
  for (const key of ["parameters", "results", "stage2_hits", "segments"]) {
    if (Array.isArray(copy[key])) copy[key] = (copy[key] as unknown[]).map((item) => stripUnavailableParameterDefaults(item));
  }
  return copy;
}

function missingReason(parameter: ParameterRecord): MissingReason {
  switch (parameter.value_status) {
    case "domain_unavailable": return "domain_unavailable";
    case "selection_uncertain": return "uncertain";
    case "error": return "error";
    case "not_attempted": return "not_attempted";
    case "artifacts_required": return "artifacts_required";
    case "legacy_unknown": return "legacy_unknown";
    case "unsupported_type": return "unsupported_type";
    default: return "missing_status";
  }
}

export interface ParameterValueDiagnostics {
  family: string;
  totalParameters: number;
  withExplicitCurrentValue: number;
  withoutValueByReason: Record<MissingReason, { count: number; parameterIds: string[] }>;
  missingRequiredValueCount: number;
  missingRequiredValueIds: string[];
}

export function summarizeParameterValues(rows: readonly object[], family: string): ParameterValueDiagnostics {
  const reasons: MissingReason[] = ["domain_unavailable", "uncertain", "error", "not_attempted", "artifacts_required", "legacy_unknown", "unsupported_type", "missing_status"];
  const withoutValueByReason = Object.fromEntries(reasons.map((reason) => [reason, { count: 0, parameterIds: [] as string[] }])) as ParameterValueDiagnostics["withoutValueByReason"];
  const missingRequired = new Set<string>();
  let withExplicitCurrentValue = 0;
  for (const row of rows) {
    const record = row as Record<string, unknown>;
    const technicalName = typeof record.technical_name === "string" ? record.technical_name : "(unknown)";
    if (hasExplicitCurrentValue(row)) {
      withExplicitCurrentValue += 1;
      continue;
    }
    const reason = missingReason(record as ParameterRecord);
    const bucket = withoutValueByReason[reason];
    bucket.count += 1;
    bucket.parameterIds.push(technicalName);
    if (parameterRequiresSelectedValue(record) && reason !== "domain_unavailable") missingRequired.add(technicalName);
  }
  for (const bucket of Object.values(withoutValueByReason)) bucket.parameterIds.sort();
  return {
    family,
    totalParameters: rows.length,
    withExplicitCurrentValue,
    withoutValueByReason,
    missingRequiredValueCount: missingRequired.size,
    missingRequiredValueIds: [...missingRequired].sort(),
  };
}

export function parameterValueArtifactValidity(rows: readonly object[], currentValidity?: string): "valid" | "partial" | "invalid" | "negative" {
  if (currentValidity === "invalid" || currentValidity === "negative") return currentValidity;
  if (currentValidity === "partial") return "partial";
  return summarizeParameterValues(rows, "parameter-bank").missingRequiredValueCount > 0 ? "partial" : "valid";
}

export function parameterValueWarning(diagnostics: ParameterValueDiagnostics): string | null {
  if (!diagnostics.missingRequiredValueCount) return null;
  return `PARAMETERS_WITHOUT_REQUIRED_VALUES: ${diagnostics.missingRequiredValueCount} ${diagnostics.family} parameter(s) need explicit current_value: ${diagnostics.missingRequiredValueIds.join(", ")}.`;
}
