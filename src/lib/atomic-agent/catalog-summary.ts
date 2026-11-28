export const PRIMARY_SCENARIO_IDS = ["audio_to_brief_stage2", "brief_to_stage2", "audio_and_brief_stage2"] as const;

type ScenarioLike = {
  id: string;
  title: string;
  description: string | null;
  version: number;
  definition?: {
    acceptedInputs?: string[];
    requiredResults?: string[];
    optionalResults?: string[];
    stages?: Array<{ actionId: string }>;
  } | null;
};

export function summarizeScenarioCatalog<T extends ScenarioLike>(items: T[], query?: string) {
  const needle = (query ?? "").trim().slice(0, 200).toLocaleLowerCase();
  const primary = new Map<string, number>(PRIMARY_SCENARIO_IDS.map((id, index) => [id, index]));
  const matches = items.filter((item) => !needle || `${item.id} ${item.title} ${item.description}`.toLocaleLowerCase().includes(needle));
  const scenarios = (needle ? matches : items.filter((item) => primary.has(item.id)))
    .sort((a, b) => needle ? a.title.localeCompare(b.title) : (primary.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (primary.get(b.id) ?? Number.MAX_SAFE_INTEGER))
    .slice(0, needle ? 25 : PRIMARY_SCENARIO_IDS.length)
    .map(({ id, title, description, version, definition }) => ({
      id,
      title,
      description,
      version,
      acceptedInputs: definition?.acceptedInputs ?? [],
      requiredResults: definition?.requiredResults ?? [],
      optionalResults: definition?.optionalResults ?? [],
      stageCount: definition?.stages?.length ?? 0,
      stageIds: definition?.stages?.map((stage) => stage.actionId) ?? [],
    }));

  return {
    totalScenarioCount: items.length,
    matchedScenarioCount: matches.length,
    primaryScenarioIds: PRIMARY_SCENARIO_IDS,
    scenarios,
  };
}
