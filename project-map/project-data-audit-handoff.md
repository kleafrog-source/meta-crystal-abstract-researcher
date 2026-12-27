# Аудит папок и данных MMSS Meta Crystal

**Срез аудита:** 2026-12-25. Формат: передаваемый handoff для следующей сессии. Основание: существующий проект; операция audit; никаких изменений архитектуры.

> Этот Markdown-файл создан по отдельной просьбе пользователя после аудита. Исходники и данные проекта не редактировались. Ниже объединены первичный аудит и последующая проверка активного корпуса. Данные и указатели могли измениться после зафиксированного среза.
>
> Указанные далее candidate/version IDs — доказательство состояния на дату среза, а не утверждение о текущем выборе. Текущий Qwen corpus нужно разрешать из `data/combinatorial-genesis/datasets/latest.json`, а EmbeddingGemma corpus — из `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json`.

## Краткий handoff

- Пользователь сообщил, что Qwen-векторизация завершилась и началась работа с активным набором параметров. После этого выполнена read-only проверка pointer/manifests.
- Qwen и EmbeddingGemma указывают на один dataset version `cg-v1-feed6a933ff2` и candidate `corpus-candidate-2026-12-24T21-48-52-133Z-5430de5a-fd10-470b-902a-05586568160f` в `data/combinatorial-genesis/maintenance/`.
- Live catalogue и dataset manifests совпали по revision `1642f7559a701b9da55ab46a82d42d211118ab8e6a3441ea3d10493ddb96578b` и effective parameter count `6903`.
- Оба bundle manifests имеют `status: complete`. Runtime atom manifests указывают 2 696 atoms; модель Qwen использует 1024 измерения, Gemma — 768.
- Размеры всех файлов из bundle inventories совпали. SHA‑256 проверены для трёх выбранных JSON-manifest на каждый encoder; **содержимое vector matrices не читалось и их SHA‑256 не пересчитывались**.
- Проверка была статической. Приложение, API, модели, start/stop/rebuild, Service Bay и векторизация не запускались.
- Очистка не предлагалась: подтверждённых кандидатов с доказанным отсутствием активного потребителя нет.

## Метод и границы

Прочитаны корневой `AGENTS.md` и `$mmss-principle-synthesis`. CodeGraph MCP недоступен; CodeGraph CLI используется для навигации. При последней проверке CodeGraph сообщил, что его индекс актуален: 782 файла, 13 583 узла, 32 628 связей.

GitNexus commit совпадает с текущим `6b741cf`, но индекс помечен как stale по рабочему дереву. Воздействие для `loadRuntimeIndex` ранее показало `CRITICAL` в stale-индексе; оно не принималось за доказательство актуального call graph. Для выводов проверялись исходники текущего дерева и точечные ссылки. Impact `project-map` при подготовке этого файла дал `UNKNOWN`; поиск по `src/`, `python_engine/` и `scripts/` не нашёл ссылок. Это новый Markdown-документ, не кодовый symbol.

Первичная рекурсивная инвентаризация метаданных прошла 15 176 каталогов и 122 960 файлов в доступной части дерева. `.vendor/`, `audio_parts/` и `db/` исключены по инструкции. Junctions/symlinks за пределы проекта не обходились. Папки `.git`, `.next`, `node_modules`, `.venv` и другие многотысячные служебные поддеревья агрегированы; полный построчный перечень всех подкаталогов в этот handoff не включён.

Большие JSON не печатались целиком; для проверки каталога извлекались лишь безопасные counts, version и revision. Вектора, модели и бинарные матрицы не открывались. Даты файлов — только справочная метаинформация.

## Инвентаризация корня

Размеры — рекурсивная сумма файлов в папке на момент первичного обхода. У `data/` смешаны tracked и ignored файлы. Статус Git указан для содержимого папки в целом.

| Путь | Количество и размер | Характерные файлы | Git | Диапазон дат файлов |
|---|---:|---|---|---|
| `.claude/` | 6 файлов, 7 вложенных папок, 41 268 B | локальные инструкции | ignored | 2026-12-01 → 2026-12-01 |
| `.codegraph/` | 4 файла, 54 337 765 B | локальная БД индекса; `.gitignore` | mixed: `.gitignore` tracked, DB-файлы локальные | 2026-12-01 → 2026-12-25 |
| `.git/` | 517 файлов, 249 папок, 197 710 178 B | Git metadata | служебная папка | даты не использовались |
| `.gitnexus/` | 392 файла, 190 папок, 206 741 180 B | локальный graph index/cache | ignored | 2026-12-01 → 2026-12-24 |
| `.next/` | 1 169 файлов, 748 папок, 1 364 103 841 B | compiled build output | ignored | 2026-12-01 → 2026-12-25 |
| `.venv/` | 39 416 файлов, 4 237 папок, 1 447 689 609 B | Python environment | ignored | 2026-10-21 → 2026-11-23 |
| `.vscode/` | 1 файл, 2 B | editor setting | ignored | 2026-07-16 → 2026-07-16 |
| `.vendor/`, `audio_parts/`, `db/` | содержимое пропущено | не анализировалось | неизвестно | не проверялись |
| `data/` | 14 088 файлов, 633 вложенные папки, 5 252 345 529 B | 13 641 JSON, 398 `.f32`, 13 `.bin`, 11 `.tmp` | mixed | 2026-07-14 → 2026-12-25 |
| `docs/` | 126 файлов, 7 папок, 1 408 483 B | 90 Markdown, 26 SVG, 9 JSON | tracked | 2026-10-08 → 2026-12-24 |
| `flowmusic-demo/` | 4 файла, 1 папка, 170 894 B | TS/TSX | tracked | 2026-11-03 |
| `meta_lexicon/` | пусто | — | неизвестно | пустая |
| `node_modules/` | 65 842 файла, 8 687 папок, 1 080 023 843 B | зависимости Node | ignored | 2026-10-04 → 2026-12-24 |
| `prisma/` | 3 файла, 2 папки, 347 173 815 B | `schema.prisma`, migrations, `dev.db` | 2 tracked пути; статус `dev.db` отдельно не установлен | 2026-11-07 → 2026-12-25 |
| `project-map/` | на исходном срезе 6 файлов, 55 374 B | Markdown project map; теперь сюда добавлен этот handoff | untracked | исходные файлы: 2026-12-17 |
| `public/` | 4 файла, 4 папки, 450 055 B | JPG/SVG/TXT/MP3 | tracked | 2025-10-18 → 2026-11-19 |
| `python_engine/` | 257 файлов, 93 папки, 7 478 142 B | Python source и локальные артефакты | mixed; source tracked | 2026-07-16 → 2026-12-25 |
| `reports/` | 365 файлов, 5 папок, 83 208 044 B | преимущественно JSON | ignored | 2026-12-03 → 2026-12-17 |
| `scripts/` | 7 PS1-файлов, 1 папка, 46 450 B | PowerShell scripts | tracked | 2026-11-02 → 2026-12-04 |
| `src/` | 700 файлов, 283 папки, 5 387 257 B | 517 `.ts`, 179 `.tsx` | tracked | 2026-05-12 → 2026-12-24 |
| `tasks/` | 13 файлов, 3 папки, 1 055 779 B | Markdown/TXT/JSON | ignored | 2026-12-01 → 2026-12-24 |

Крупные объекты, размер которых проверялся только по метаданным: `data/` около 5,25 GB; `.venv/` около 1,45 GB; `.next/` около 1,36 GB; `node_modules/` около 1,08 GB; `prisma/dev.db` около 347 MB. Среди моделей в `data/models/am-stage/` есть файлы примерно 378 MB и 97 MB. В `data/combinatorial-genesis/` есть большой CLAP index около 89 MB и крупные candidate artifacts. Их содержимое не открывалось.

## Назначение и потоки данных

Статус «подтверждено активно» основан на конкретном source path и producer/consumer. Отсутствие найденного буквального пути не считается доказательством отсутствия динамического, внешнего или ручного потребителя.

| Путь | Что внутри | Кто пишет | Кто читает | Когда используется | Статус | Уверенность / неизвестное |
|---|---|---|---|---|---|---|
| `src/` | Next.js API/UI | исходники меняются разработчиком | приложение импортирует модули для конкретного маршрута | при соответствующем API/UI действии | подтверждено активно | исходники tracked |
| `python_engine/` | sidecar и инструменты задач | отдельные Python scripts | TS API/задачи запускают их в конкретных сценариях | по API или задаче | подтверждено для конкретных scripts | наличие скрипта не доказывает его вызов |
| `prisma/dev.db` | SQLite; содержимое не открывалось | Prisma operations | Prisma Client из `src/lib/db.ts`, используемый несколькими модулями | операции конкретного Prisma API | подтверждено для Prisma consumers | URL текущего process отдельно не проверялся |
| `data/am-stage-snapshots/` | 17 `snapshot.json`, `.locks` | `writeStageSnapshot` в `src/lib/am-stage-session-storage.ts:6-17`; sessions API `src/app/api/am-stage/sessions/route.ts:26-35` | `readStageSnapshot`; UI `AMStagePage.tsx:1540` | создание/открытие/сохранение пользовательской сессии | подтверждено активно | отдельная система от `data/snapshots/` |
| `data/am-stage-automation/assets/` | аудио-ассеты; 13 файлов, 26 папок | `saveAudioAsset`, `storage.ts:28-68`; audio-import/assets API и MCP | `getAudioAsset`, `readAudioAsset`, `storage.ts:80-107`; executor и artifact API | явный аудио импорт и запуск automation | подтверждено активно | metadata также хранится в Prisma |
| `data/am-stage-automation/runs/` | 1 319 файлов, JSON run artifacts | `writeRunArtifact`, `storage.ts:113-119` | `readRunArtifact`, `storage.ts:122-125`, executor и GET artifact route | во время run и просмотра результата | подтверждено активно | старые runs отдельно не признаны лишними |
| `data/am-stage-automation/scenarios/`, `trash/` | пустые каталоги | `storage.ts:6-12` создаёт каталоги | file consumer не установлен; scenarios в коде связаны с Prisma | подготовка storage; дальнейший сценарий не установлен | генерируемое, потребитель не установлен | пустота не доказывает безопасность удаления |
| `data/atomic-agent/` | 4 файла, около 1,19 MB | producer не установлен | runtime consumer не установлен | неизвестно | назначение не установлено | предположение только по именам/расширениям не принимается |
| `data/combinatorial-genesis/library/` | live parameter catalogue и история | package publish API в явной публикации; source-файл live catalogue | `readGenesisLibrary`, `src/lib/combinatorial-genesis/library.ts:43-52`; catalogue API `catalogue.ts:22-31` | Genesis API/preview, явная публикация | подтверждено активно | `library/history/` выглядит как timestamped snapshots; active reader не установлен |
| `data/combinatorial-genesis/datasets/` | version manifests и `latest.json` pointers | managed rebuild; explicit candidate activation, `managed-rebuild.ts:1880-1918` | `runtime-index.ts:160-219` читает pointer/manifests и сравнивает revision | retrieval при вызове Genesis/RAG; pointer меняется при activation | подтверждено активно | актуальный срез pointer проверен позже; см. дополнение ниже |
| `data/combinatorial-genesis/maintenance/` | 333 файла, 262 папки, около 2,49 GB; candidate trees | managed rebuild, `managed-rebuild.ts:545-653,1122+` | selected immutable bundle из runtime pointer | prepare/vectorize — явный workflow; retrieval — если bundle выбран | подтверждено активно | точный active candidate теперь проверен ниже; vectors не читались |
| `data/combinatorial-genesis/indexes/`, `v3/` | versioned indices и fallback tree; `v3/` — 4 691 файл | index builder/managed rebuild | `runtime-index-path.ts:3-25`, `rag-v3/composite-index.ts:5-30,75-94` | retrieval | подтверждено как возможные runtime paths | Qwen/Gemma разделены; текущий физический путь проверен через pointers |
| `data/combinatorial-genesis/drafts/` | 34 JSON drafts | `/api/combinatorial-genesis/packages` POST и UI `CombinatorialGenesisPage.tsx:191-216` | publish route, `src/app/api/combinatorial-genesis/publish/route.ts:126-150` | явное создание/публикация package | подтверждено активно | не считать архивом по названию |
| `data/combinatorial-genesis/exports/` | 49 файлов и папок | publish API после успешной явной публикации/dry-run | runtime reader не установлен | после явной публикации или dry-run | генерируемое, потребитель не установлен | автоматическая загрузка exports в runtime не подтверждена |
| `flowmusic-inbox/`, `flowmusic-inbox-backup-archive/`, `flowmusic-inbox-repair-backups/` | inbox содержит только `.gitkeep`; две backup-папки пусты | manual/external producer не установлен; repair API действует по запросу | inbox-repair route запускает `python_engine/repair-flowmusic-inbox.py` | явное repair action | назначение inbox известно, legacy runtime pipeline отключён | `run-combinatorial-pipeline.py:75-81` сразу fail-closed; POST pipeline API — HTTP 410 (`route.ts:37-41`) |
| `flowmusic-output/` | 18 файлов, около 101,9 MB, JSON и `.f32` | task/script producer | semantic-review API (`route.ts:8-27`), stats API, `build-genesis-v3-composite-index.py:154` | explicit review/stats/rebuild | подтверждено активно для отдельных задач | каждый файл отдельно не трассировался |
| `audio-clap-index/` | 666 файлов, 4 папки, около 114,6 MB | `python_engine/audio_clap_rag.py:22-32` | `sidecar.py:181-192` calls audio search | явный audio search/task | подтверждено для CLAP | отдельный bank; содержимое index не открывалось |
| `morpho-siglip/` | manifest, rows, `.f32` | `src/lib/morpho/jobs.ts:12-23` | Morpho index/search API | явное действие пользователя | подтверждено для SigLIP | не Qwen bank |
| `knowledge-graph/`, `white-space/` | graph/report artifacts | `src/lib/knowledge-graph/job.ts:8-23`, `src/lib/white-space/job.ts:9-12` | соответствующие API/status/task readers | явная кнопка/API задача | подтверждено как task outputs | не считать inputs только по наличию |
| `meta-crystal-v3-lab/`, `reviews/` | ratings, semantic decisions | rating endpoint; semantic-review API | semantic-review route, например `route.ts:22-27` | явное rating/review | подтверждено активно | пользовательские/проверочные записи, отдельные от runtime bank |
| `vocal-phonetic/`, `normalization-jobs/`, `reference/`, `repair-validation-output/` | немного JSON или пустые папки | точный producer не установлен | точный consumer не найден | неизвестно | назначение не установлено | literal search не исключает external/manual consumer |
| `data/cross-modal-consensus/journal/` | journal, index, manifest | `src/lib/cross-modal/journal.ts:256-369` | `journal.ts:113-235`; UI `CrossModalConsensusPage.tsx:87-106` | явное открытие/действие Cross-Modal Consensus | подтверждено активно | отдельный журнал |
| `data/cross-modal-consensus/text-index/` | 3 файла: embeddings, manifest, rows | producer не установлен | точный consumer не найден | неизвестно | назначение не установлено | journal module использует `journal/`, не подтверждённый этот индекс |
| `data/imports/` | один JSON около 175 KB | `/api/import/upload` POST, `route.ts:9-48` | preview/apply routes | явная загрузка, preview и apply | подтверждено активно | не startup data |
| `data/meta_crystals/crystals/` | 6 590 файлов, около 29,65 MB | Python bridge `mmss_meta_crystal_bridge.py:111-118,298` | `src/lib/engine/sync.ts:14-16,163-190` синхронизирует с Prisma | API или sidecar task; UI запрашивает crystals при открытии | подтверждено активно | не означает, что каждый JSON обязателен при app startup |
| `data/meta_crystals/task_runs/` | 64 JSON task journal records | `src/lib/task-journal.ts:66-75,110-139,179-248`, вызовы `runner.ts:131-190` | `listTaskJournalEntries` есть; UI/API consumer не установлен | при sidecar/local task | генерируемое, потребитель не установлен | запись доказана, использование списка — нет |
| `data/.temp/` | один JSON 83 B | `src/lib/engine/runner.ts:39-48,131-153` | Python sidecar читает input | во время sidecar/local task | подтверждено для временного сценария | не путать с `data/snapshots/` |
| `data/snapshots/` | пусто при initial inventory | `python_engine/sidecar.py:648-654` копирует DATA_DIR по `cmd_snapshot` | читатель не установлен | явная sidecar-команда | генерируемое, потребитель не установлен | отдельная от AM-Stage snapshots |
| `data/profiles/` | пусто | runner и sidecar создают directory (`runner.ts:40,46-48`; `sidecar.py:69,90`) | чтение не установлено | при создании directories | генерируемое, потребитель не установлен | пустота не является cleanup-доказательством |
| `data/meta_lexicon/validated/`, `cache/` | validated JSON и embedding cache; Qwen-named cache около 22 MB | `semantic-config.ts:241-282`; `python_engine/lexicon/scripts/build_lexicon.py` | `semantic-config.ts:103-115,194-238` | explicit propose/search через `/api/lexicon/propose` | подтверждено для этого действия | cache зависит от configured `settings.embedModel` |
| `data/meta_lexicon/snapshots/`, `indexes/`, `validation-reports/` | пусты | lexicon script создаёт часть каталогов | consumer не установлен для этих пустых dirs | при запуске lexicon tooling, если вызывается | генерируемое, потребитель не установлен | отдельно от корневого пустого `meta_lexicon/` |
| `data/models/am-stage/` | 18 local model files | model setup вне проверенного runtime | `side-metadata` route проверяет локальные модели (`src/app/api/am-stage/side-metadata/route.ts:164-168`) | явный metadata request | подтверждено как optional feature data | не доказана необходимость для глобального startup |
| `data/vram-scheduler/` | fencing/lease JSON и `.stale-*` | `src/lib/vram/lease.ts:56-73,82-138` | тот же модуль; `src/lib/vram/index.ts:126` запрашивает lease | при запуске model/search/automation jobs | подтверждено активно | stale-файлы сохраняются кодом для audit; имя не доказывает лишнее |
| корневые `reports/`, `tasks/` | большие ignored JSON/Markdown/text trees | разные задачи, общий producer не установлен | consumer для каталога в целом не установлен | конкретные задачи/ручной сценарий | назначение не установлено для дерева целиком | не смешивать с тематическими `data/combinatorial-genesis/*` reports |
| `.next/`, `node_modules/`, `.venv/`, `.codegraph/`, `.gitnexus/` | build/dependency/index data | соответствующие tools | dev/build/index tools | при разработке, сборке или кодовой навигации | генерируемые машинные данные | не продуктовые CG data |

### Разбор pipeline

`AGENTS.md` описывает Combinatorial Genesis pipeline/API как активную часть приложения, отличную от retired legacy Pipelines. Но конкретный inbox runner в текущем source выключен:

- `src/lib/combinatorial-genesis/pipeline-job.ts:49-50,86-87`: start/restart возвращают `legacy_pipeline_disabled_use_service_bay_candidate_workflow`.
- `src/app/api/combinatorial-genesis/pipeline/route.ts:37-46`: POST возвращает HTTP 410; GET читает status/report; DELETE вызывает stop path, который не запускался.
- `python_engine/run-combinatorial-pipeline.py:75-81`: публичный `main()` немедленно сообщает, что legacy pipeline disabled; нижняя реализация помечена historical reference.

Поэтому inbox runner не описывается как текущий runtime writer. Managed candidate workflow в `src/lib/rag-v3/managed-rebuild.ts` — отдельный путь.

## Проверка активного корпуса после завершения векторизации

### Указатели и dataset

- `data/combinatorial-genesis/datasets/latest.json` → `cg-v1-feed6a933ff2`, Qwen bundle и runtime index в указанном candidate в `maintenance/`.
- `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` → тот же `cg-v1-feed6a933ff2` и тот же candidate, encoder `embeddinggemma2`.
- Dataset `manifest.json`: `source_revision = 1642f7559a701b9da55ab46a82d42d211118ab8e6a3441ea3d10493ddb96578b`, `parameter_count = 6903`.
- Live-каталог пересчитан по алгоритму `runtime-index.ts:147-157`: revision тот же; live parameter count после exclusions/tombstones — 6903. `excluded.json` содержит 0 excluded entries; tombstone set имеет 175 имён.
- Pointer и live revision были прочитаны дважды; в этих проверках значения не менялись. `.catalogue.lock` на момент первого read не существовал.

### Bank-specific manifests

| Сводка | Qwen | EmbeddingGemma |
|---|---|---|
| Bundle status | `complete` | `complete` |
| Model | `qwen3-embedding:0.6b` | `embeddinggemma-2:740m` |
| Dimensions | 1024 | 768 |
| Dataset version | `cg-v1-feed6a933ff2` | `cg-v1-feed6a933ff2` |
| Source revision | совпадает с live | совпадает с live |
| Runtime atom count | 2 696 | 2 696 |
| Runtime vector file | 11 042 824 B; expected size совпал | 8 282 120 B; expected size совпал |
| Composite/text index parameter count | 6 903 | 6 903 |
| Selection contract | version 2; candidate identity согласован | version 2; candidate identity согласован |

В Qwen composite и Gemma text index указаны source revision и snapshot fingerprint, совпадающие с bundle identity. Range/typed manifests используют то же candidate identity. Bundle inventory: все заявленные файловые sizes совпали; для retrieval/text-index manifest, range manifest и typed/select manifest каждого bank совпали declared size и SHA‑256.

Runtime vector matrices не читались. Их manifest checksums присутствуют, но фактические vector checksums не пересчитывались. Равенство размеров доказывает только соответствие ожидаемому формату и count/dimensions; не доказывает математическую корректность каждого вектора. Проверка не заменяет runtime API test.

## Итоговые категории

1. **Runtime-пути, у которых подтверждены data dependencies:** Genesis/RAG retrieval требует live catalogue, selected dataset pointer, manifests и выбранный runtime index/bundle. Prisma-backed endpoints используют Prisma Client; не подтверждено, что текущий процесс подключён именно к `prisma/dev.db`. Crystal API/sync используют `data/meta_crystals/crystals/` и Prisma. Никакая одна data folder не доказана как обязательная для старта всего приложения.
2. **Только явное действие/задача:** AM-Stage sessions и automation runs; imports; Cross-Modal journal; lexicon propose; CLAP/Morpho; knowledge graph и white-space jobs; package draft/publish; sidecar snapshot; managed rebuild и candidate activation.
3. **История/backup:** `library/history/` выглядит исторической, но active consumer не установлен. Inbox backup folders пусты. Старый inbox pipeline отключён. Старые dataset/candidate versions не объявлять архивными без проверки pointers.
4. **Cleanup candidates с доказанным отсутствием consumer:** не установлены.
5. **Неизвестные/неподтверждённые:** `data/atomic-agent/`; `cross-modal-consensus/text-index/`; `vocal-phonetic/`; `normalization-jobs/`; `reference/`; `repair-validation-output/`; часть `library/history/`; runtime consumers для exports/task_runs; каталоги, для которых доказано создание, но не чтение.
6. **Чтобы закрыть остаточные неизвестные:** после изменений текущего parameter set повторно сверить pointers и manifests; для неизвестных paths найти владельца/процесс, включая внешние и ручные consumers; не читать vector bytes без отдельной необходимости и разрешённого безопасного способа.

## Основные source references

- `src/lib/combinatorial-genesis/runtime-index.ts:77-89,100-115,147-219,221-240` — header/shape checks, revision comparison, loading selected bank.
- `src/lib/combinatorial-genesis/runtime-index-path.ts:3-25` — безопасное разрешение Qwen/Gemma runtime paths.
- `src/lib/combinatorial-genesis/registry.ts:29-50` — exclusion registry и его hash.
- `src/lib/rag-v3/snapshot.ts:29-60` — active snapshot identity/count.
- `src/lib/rag-v3/composite-index.ts:75-95,224-299` — active bundle pointer и matching bundle/retrieval/range/typed manifests.
- `src/lib/rag-v3/managed-rebuild.ts:1880-1918` — candidate activation and pointer write.
- `src/lib/combinatorial-genesis/pipeline-job.ts:49-50,86-87`; `src/app/api/combinatorial-genesis/pipeline/route.ts:37-46`; `python_engine/run-combinatorial-pipeline.py:75-81` — legacy inbox pipeline disabled.
