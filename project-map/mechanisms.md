# Механизмы и потоки

Схемы ниже — упрощённые карты связей, а не полный runtime trace. Ссылки на код показывают проверенные точки входа и владельцев; детали конкретной задачи следует трассировать отдельно.

## Авторитет каталога и поиск

```text
изменение параметра → очередь каталога → подтверждённый commit
                                      ↓
                             опубликованная библиотека
                                      ↓
                      явная перестройка через Service Bay
                                      ↓
                индексы/anchors для выбранных поисковых путей
                                      ↓
       Engine / AM-Stage / специализированные retrieval surfaces
```

**Основание:** [описание authority](../docs/catalogue-authority.md), [каталог и очередь](../src/lib/am-parameters-catalogue/catalogue.ts), [поиск V3](../src/lib/rag-v3/search.ts), [матрица индексов](../docs/service-bay-index-matrix.md).

- Каталог — источник членства параметров при retrieval.
- Индексы и anchors — производные артефакты; их свежесть требует отдельной проверки.
- Отдельные поисковые пути могут использовать Genesis runtime atoms как исследовательский/структурный источник, но это не добавляет параметры в опубликованный каталог.
- Открытие страницы не следует трактовать как разрешение на rebuild или загрузку модели; операции обслуживания запускаются явно через предназначенный интерфейс.

## Два разных candidate workflow

Слово *candidate* обозначает здесь как минимум два разных процесса.

### Кандидат корпуса и индексов в Service Bay

```text
эффективный каталог → закреплённый snapshot → неактивный corpus candidate
   → подготовка/векторизация отдельных artifacts → finalize/валидация
   → явное activate или rollback
```

**Основание:** [`ManagedRebuildPanel.tsx`](../src/components/rag-v3/ManagedRebuildPanel.tsx), [`/api/rag-v3/rebuild`](../src/app/api/rag-v3/rebuild/route.ts), [`managed-rebuild.ts`](../src/lib/rag-v3/managed-rebuild.ts).

Этот путь создаёт и проверяет производные search/index artifacts на закреплённом снимке. Подготовка, построение векторов, финализация и переключение активного указателя — отдельные действия. Активация требует, чтобы исходная revision всё ещё соответствовала текущему source и чтобы bundle/manifest/checksum-проверки прошли.

### Пакет новых параметров в Combinatorial Genesis

```text
macro/query → preview кандидатов → сохранение draft package
           → dry-run проверки → отдельный явный publish
```

**Основание:** [`CombinatorialGenesisPage.tsx`](../src/components/pages/CombinatorialGenesisPage.tsx), [`CombinatorialSynthesisPage.tsx`](../src/components/pages/CombinatorialSynthesisPage.tsx), [`preview API`](../src/app/api/combinatorial-genesis/preview/route.ts), [`packages API`](../src/app/api/combinatorial-genesis/packages/route.ts), [`publish API`](../src/app/api/combinatorial-genesis/publish/route.ts).

`packages` проверяет пакет и записывает draft; `publish` в режиме dry-run формирует отчёт и export artifacts, но не пишет каноническую библиотеку. Успешный явный publish с `dry_run: false` записывает `GENESIS_LIBRARY_PATH`. Этот путь не является перестройкой search indexes. Отдельная актуальность индексов после изменения каталога проверяется через Service Bay.

## AM-Stage и Automation

```text
сценарий + внешние входы + настройки
              ↓ preview/readiness
           durable Run
              ↓
       executor → registered adapters → attempts / events / artifacts
                                                  ↓
                      просмотр или экспорт ──────┤
                      явная передача в Stage ─────┘
```

**Основание:** [Automation UI](../src/components/pages/AutomationPage.tsx), [executor](../src/lib/am-stage-automation/executor.ts), [adapters](../src/lib/am-stage-automation/adapters.ts), [описание lifecycle](../docs/am-stage-automation.md), [handoff](../src/components/am-stage/AutomationRunResultHandoff.tsx).

- Preview/readiness и исполнение — разные этапы.
- Run фиксирует план и входы; результатные артефакты связаны с действиями и попытками.
- Просмотр или экспорт артефакта сам по себе не означает применение в Stage.
- `Apply to workbench`/похожие действия должны рассматриваться как отдельный явный переход и проверяться по конкретному handler.

## Atomic Agent, Needle и Run Inspector

```text
Atomic Agent UI → atomic-agent API/runtime → turn events / history

Needle panel → tool catalog → подготовка или чтение
                      └──── запуск сценария → pending approval → явное подтверждение

Automation persistence → Run Inspector catalog → read-oriented views / artifact paths
```

**Основание:** [Atomic Agent UI](../src/components/pages/AtomicAgentPage.tsx), [Needle UI](../src/components/needle/NeedlePanel.tsx), [Needle execute route](../src/app/api/needle/execute/route.ts), [tool catalog](../src/lib/needle/tools.ts), [Run Inspector page](../src/components/pages/RunInspectorPage.tsx), [Inspector catalog](../src/lib/run-inspector/catalog.ts).

- Atomic Agent и Needle — разные UI/API-поверхности. Их нельзя сводить к одному runtime только по соседству в AppShell.
- Для Needle код прямо показывает явный пользовательский вызов; `start_automation_scenario` возвращает pending approval, а запуск происходит через отдельное подтверждение.
- Run Inspector строит каталог по Automation Run/Artifact и предназначен для просмотра данных. Это не первичное хранилище и не источник определения сценариев.
- Фактическая доступность Atomic runtime определяется отдельной проверкой статуса; наличие страницы не доказывает, что runtime подключён.

## Job-state модуль и legacy inbox endpoint

Инструкции проекта маркируют Genesis job pipeline и его API как поддерживаемые и отличают их от retired legacy Pipelines. Текущая реализация [`POST /api/combinatorial-genesis/pipeline`](../src/app/api/combinatorial-genesis/pipeline/route.ts), однако, отвечает `410`; UI-сообщение называет отключённый маршрут **legacy inbox pipeline**. В [`pipeline-job.ts`](../src/lib/combinatorial-genesis/pipeline-job.ts) `startPipelineJob` и `restartPipelineJob` также возвращают `started/restarted: false` с причиной `legacy_pipeline_disabled_use_service_bay_candidate_workflow`.

Этот модуль всё ещё импортируется задачами каталога и нормализации для чтения job state и блокировки конфликтующих операций (`index-job.ts`, `normalization-jobs.ts`, commit route). Поэтому точная формулировка такова: **модуль присутствует и используется как status/guard dependency; прямой start/restart и legacy POST в текущей реализации отключены**. Это не отменяет поддерживаемость Combinatorial Genesis или Service Bay candidate workflow.

Следовательно:

1. не направлять задачу в `/api/combinatorial-genesis/pipeline` как в рабочий запуск;
2. не называть Service Bay current-catalogue candidate процесс «Genesis inbox pipeline»;
3. для построения/активации индексов начинать с `/api/rag-v3/rebuild` и `ManagedRebuildPanel`;
4. для генерации/публикации новых параметров прослеживать `/api/combinatorial-genesis/preview`, `/packages` и `/publish`;
5. сохранить указанную в `AGENTS.md` выбранную папку корпуса.

## Карта данных и статусов

| Сущность | Роль | Не путать с |
|---|---|---|
| Опубликованная библиотека параметров | Источник членства параметров в каталоге и retrieval | индексом, Genesis историческими dataset snapshots |
| Индекс/anchor | Производный артефакт для конкретного поиска/encoder | authority-каталога или другой модели |
| Automation Run | Сохранённое исполнение плана со стадиями, попытками и артефактами | сценарием как шаблоном или текущей сессией Stage |
| Run Inspector catalog | Проекция доступных Run/Artifact для обзора | исходными данными исполнения |
| Atomic Agent turn | Ход отдельного Agent runtime | Automation Run, если явная связь не подтверждена |
| Genesis candidate/job data | Данные отдельного Genesis workflow | опубликованными строками каталога до подтверждённой публикации |
