# Основания, статусы и обновление карты

## Реестр существенных утверждений

| ID | Утверждение | Статус | Основание | Предел вывода |
|---|---|---|---|---|
| E-01 | В поддерживаемую область проекта входят AM-Stage, Automation, Atomic Agent, Run Inspector, Combinatorial Genesis и текущие search/indexing tools. | **ИНСТРУКЦИЯ** | Текущий корневой [`AGENTS.md`](../AGENTS.md), раздел Maintained project scope. | Это объявленная политика поддерживаемого scope; не доказывает production-доступность каждой поверхности. |
| E-02 | Sidebar и PageRenderer содержат точки навигации/рендеринга для шести названных поверхностей. | **КОД** | [`Sidebar.tsx`](../src/components/layout/Sidebar.tsx), [`PageRenderer.tsx`](../src/components/layout/PageRenderer.tsx). | UI-регистрация не доказывает работоспособность внешнего runtime. |
| E-03 | Опубликованный параметрный каталог является authority для retrieval; индексы производны и строятся отдельным процессом. | **КОД + ДОКУМЕНТ** | [`rag-v3/search.ts`](../src/lib/rag-v3/search.ts), [`catalogue.ts`](../src/lib/am-parameters-catalogue/catalogue.ts), [catalogue authority](../docs/catalogue-authority.md). | Не распространять на все research sources или все Genesis data. |
| E-04 | Automation сохраняет сценарии и Run artifacts; передача результата в Stage — отдельное действие. | **КОД + ДОКУМЕНТ** | [`AutomationPage.tsx`](../src/components/pages/AutomationPage.tsx), [`executor.ts`](../src/lib/am-stage-automation/executor.ts), [`AutomationRunResultHandoff.tsx`](../src/components/am-stage/AutomationRunResultHandoff.tsx), [Automation lifecycle](../docs/am-stage-automation.md). | Поведение зависит от конкретного action и runtime readiness. |
| E-05 | Needle просит отдельное подтверждение при запуске Automation scenario. | **КОД** | [`NeedlePanel.tsx`](../src/components/needle/NeedlePanel.tsx), [`/api/needle/execute`](../src/app/api/needle/execute/route.ts), [`approvals.ts`](../src/lib/needle/approvals.ts). | Относится к Needle tool flow; не обобщать на каждый Automation/Atomic Agent вызов. |
| E-06 | Run Inspector получает Automation Run/Artifact catalog через серверный API и отображает проекцию для просмотра. | **КОД** | [`RunInspectorPage.tsx`](../src/components/pages/RunInspectorPage.tsx), [`run-inspector/catalog.ts`](../src/lib/run-inspector/catalog.ts), [`catalog route`](../src/app/api/run-inspector/catalog/route.ts). | Текущая проверка не доказывает, что все операции UI read-only; проверять конкретный handler перед мутацией. |
| E-07 | Текущий `POST /api/combinatorial-genesis/pipeline` отключён: отвечает HTTP 410 и указывает на current-catalogue candidate workflow в Service Bay. | **КОД** | [`pipeline route`](../src/app/api/combinatorial-genesis/pipeline/route.ts). | Это конкретный legacy inbox endpoint; не обобщать на все Genesis или Service Bay workflows. |
| E-08 | `startPipelineJob` и `restartPipelineJob` в текущем `pipeline-job.ts` возвращают `false` и причину отключения legacy pipeline. Модуль при этом используется как getter состояния/guard несколькими задачами каталога. | **КОД** | [`pipeline-job.ts`](../src/lib/combinatorial-genesis/pipeline-job.ts), [`index-job.ts`](../src/lib/am-parameters-catalogue/index-job.ts), [`normalization-jobs.ts`](../src/lib/am-parameters-catalogue/normalization-jobs.ts), [`queue commit route`](../src/app/api/am-parameters-catalogue/queue/commit/route.ts). | Наличие общей guard-зависимости не доказывает, что этот launcher сейчас стартует Genesis job. |
| E-09 | Service Bay имеет managed current-catalogue candidate flow с build, finalize и отдельной активацией/rollback через `/api/rag-v3/rebuild`. | **КОД** | [`ManagedRebuildPanel.tsx`](../src/components/rag-v3/ManagedRebuildPanel.tsx), [`rebuild route`](../src/app/api/rag-v3/rebuild/route.ts), [`managed-rebuild.ts`](../src/lib/rag-v3/managed-rebuild.ts). | Это поток индексных artifacts/corpus pointer, а не пакет новых Genesis-параметров. Runtime успех не проверялся. |
| E-10 | Genesis/Synthesis/Meta-Crystal candidate publish API проверяет пакет и ставит одобренные параметры в очередь Каталога; live library записывает подтверждённый Header commit. | **КОД** | [`publish route`](../src/app/api/combinatorial-genesis/publish/route.ts), [`queue commit`](../src/lib/am-parameters-catalogue/commit.ts), [`AMParametersCataloguePage.tsx`](../src/components/pages/AMParametersCataloguePage.tsx), [catalogue authority](../docs/catalogue-authority.md). | UI и API отражают текущую рабочую копию; commit создает backup и package IDs попадают в manifest после полного package commit. |
| E-11 | Незакоммиченные изменения checkout включают Automation, Genesis UI и данные/документы каталога; карта проверяет current on-disk files. | **НАБЛЮДЕНИЕ** | `git status --short` во время исследования. | Карта не атрибутирует изменения автору и не подтверждает, какие из них приняты или развёрнуты. |
| E-12 | GitNexus и CodeGraph синхронизированы после изменений текущей рабочей копии; GitNexus FTS extension недоступен. | **НАБЛЮДЕНИЕ** | GitNexus `analyze . --index-only`/status, CodeGraph `status`/`sync`. | Индексы вспомогательные. FTS/BM25 и часть flow traces недоступны; пустой или неполный результат не доказывает отсутствия пути. |

## Конфликты и открытые вопросы

### Разрешено: inbox и два текущих candidate workflow

- Пользователь уточнил текущий workflow: вся параметрная работа проходит через Parameter Catalogue, подготовка и векторизация — через Service Bay, обработка inbox выведена из рабочего процесса.
- Код соответствует этому разделению: legacy inbox POST отвечает HTTP 410; candidate package API только проверяет и ставит записи в очередь; Header commit записывает live library; Service Bay отдельно готовит и подключает индексные artifacts.
- `getPipelineJob` остаётся status/guard dependency. Его наличие не означает, что старый inbox pipeline запускается.
- Сохранить различие между пакетной очередью параметров и candidate/pointer для индексов.

### O-02 — существующие mode cards и README

- Корневой README перечисляет широкий набор UI и старые/legacy mode cards; текущий `AGENTS.md` определяет приоритетный maintained scope и перечисляет подсистемы, которые нельзя возвращать.
- Карта рассматривает README и карточки как навигационные материалы, а не автоматическое доказательство текущей поддержки или runtime readiness.
- Перед изменением недокументированных страниц нужно проверить их собственный owner/API и текущую инструкцию scope; не выводить статус только из README/sidebar.

### O-03 — Production и runtime состояние

В рамках этого исследования не проверялись удалённый production, сетевые providers, локальные модели, реальные API keys, системные ресурсы или поведение запущенного приложения. Их текущее состояние — **НЕИЗВЕСТНО**.

## Процедура обновления

Обновляй эту карту, когда изменяется хотя бы одно из условий:

1. активный scope или политика архивирования;
2. page owner, route/API или главный runtime-вызов поверхности;
3. authority данных, схема/контракт, этап publish/apply;
4. банк, encoder, индексный артефакт или builder;
5. обязательный рабочий инвариант.

Порядок обновления:

1. Прочитать актуальный `AGENTS.md` и проверить состояние рабочей копии.
2. Обновить CodeGraph (`status`, затем `sync` при pending) и GitNexus (`status`, затем `analyze --index-only`, если index content stale).
3. Найти понятие/поток через CodeGraph/GitNexus; получить контекст ключевого символа и его callers/callees. Пустой или `UNKNOWN` результат проверить по текстовым литералам и динамическим связям.
4. Просмотреть текущие исходники конкретного пути и соответствующую схему/API; старую документацию использовать как кандидата на проверку.
5. Обновить один источник карты и все ссылки/таблицы, которые зависят от этого факта.
6. Проверить относительные Markdown-ссылки, табличные поля, маркировку статусов и отсутствие claims о deployment/runtime без отдельного свидетельства.
7. Перед коммитом выполнить `node .gitnexus/run.cjs detect-changes --scope all --repo .` согласно инструкции проекта.

После изменения обновить дату среза в этом файле и в [индексе карты](README.md). Не менять эту дату только из-за косметической правки.

## Проверки текущего артефакта

| Проверка | Область и метод | Статус |
|---|---|---|
| Разделение факта/инструкции/вывода/конфликта | Ручная проверка таблицы E-01…E-12 и O-01…O-03 | Пройдена в пределах перечисленных утверждений |
| Проверка UI owner и страниц | CodeGraph explore/node для Sidebar, AppShell, PageRenderer и целевых страниц | Пройдена в указанном scope |
| Проверка README и существующих документов как authority | Сопоставление текущего `AGENTS.md`, исходников и выбранных документов | Пройдена частично; открытые вопросы записаны выше |
| Ссылки проекта | Ручная проверка относительных путей по checkout после уточнения | Требует итогового прохода |
| Production/runtime | Не запускались и не проверялись | Не проверялась |
