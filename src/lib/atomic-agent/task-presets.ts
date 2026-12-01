export type AtomicAgentTaskPreset = {
  id: string;
  label: string;
  task: string;
};

export const ATOMIC_AGENT_TASK_PRESETS: AtomicAgentTaskPreset[] = [
  {
    id: "scenarios",
    label: "Сценарии",
    task: "Через MMSS MCP перечисли три основных сценария из текущих определений: ID, название, число этапов, обязательные результаты и входы. Ничего не запускай. Если поле отсутствует в данных инструмента, так и укажи.",
  },
  {
    id: "flowmusic-v2",
    label: "Timeline V2",
    task: "Вызови только инструмент mcp.mmss-knowledge.find_latest_flowmusic_timeline. Если он вернул status=found, скопируй в ответ runId, finishedAt, kind, actionId, outputPort, artifactId и downloadUrl. Если он вернул not_found, сообщи это и inspectedRunCount. Не вызывай другие инструменты, не читай артефакт, не запускай Run и не создавай экспорт.",
  },
  {
    id: "recent-runs",
    label: "Последние запуски",
    task: "Покажи до пяти последних Automation Runs из MMSS: ID, сценарий, статус, время и краткую ошибку для failed. Данные бери только из инструментов приложения. Ничего не запускай.",
  },
  {
    id: "inspector-list",
    label: "Inspector · список",
    task: "Найди один самый новый Run со статусом finished. Вызови run_inspector_list_artifacts для его runId с limit 5. Кратко укажи ID Run, status, matched/returned/truncated и для каждого из максимум пяти артефактов только artifactId, kind и action. Не читай содержимое и ничего не запускай.",
  },
  {
    id: "inspector-search",
    label: "Inspector · поиск",
    task: "Найди один последний Run со статусом finished. Вызови run_inspector_list_artifacts с limit 5. Из этих пяти выбери один артефакт с sections и вызови run_inspector_search_artifact с теми же runId и artifactId, query «brief», limit 5. Верни число совпадений и максимум 5 путей с короткими превью. Не запускай Run.",
  },
  {
    id: "inspector-read",
    label: "Inspector · чтение",
    task: "Найди один последний Run со статусом finished. Вызови run_inspector_list_artifacts с limit 5. Из этих метаданных выбери артефакт с небольшим разделом data или description и запроси только один путь, указанный в sections/keys, через run_inspector_read_paths с depth 3 и maxChars 1200. Кратко сообщи data, used, truncated и missing. Не запускай Run.",
  },
  {
    id: "decision-scenario",
    label: "Decision · сценарий",
    task: "Проверь связку Atomic Agent → MMSS MCP → Laya Decision безопасной подготовкой без запуска Run. Сначала через list_audio_candidates найди сохранённый доступный аудио asset, который ещё не обрабатывался сценарием audio_to_brief_stage2; если такого нет — остановись и сообщи почему. Затем вызови prepare_audio_run с этим assetId, scenarioId audio_to_brief_stage2 и целью «подготовить аудио-анализ и собрать Brief». Дождись ответа инструмента: он вызывает Laya Decision и проверку готовности. Сообщи выбранный Decision сценарий и результат preview. Не вызывай start_prepared_audio_run и не импортируй новые файлы.",
  },
  {
    id: "decision-export",
    label: "Decision · экспорт",
    task: "Проверь связку Atomic Agent → MMSS MCP → Laya Decision на уже завершённом запуске. Найди до пяти недавних Run и выбери самый новый со статусом finished; если таких нет — сообщи и остановись. Вызови select_result_intent для этого одного реального Run с запросом пользователя «Подготовь экспорт результатов этого запуска». Верни типизированное решение Decision, включая выбранное действие, ID Run и обоснование, если оно есть. Ничего не экспортируй и не запускай.",
  },
  {
    id: "decision-clarify",
    label: "Decision · уточнение",
    task: "Проверь, что Laya Decision умеет запросить уточнение. Найди один недавний Run со статусом finished; если его нет — сообщи и остановись. Вызови select_result_intent для него с неоднозначным запросом «Сделай что-нибудь с этими результатами — возможно, экспортируй или сравни». Верни типизированное решение, прежде всего его action/status. Не выполняй экспорт, сравнение или запуск.",
  },
];
