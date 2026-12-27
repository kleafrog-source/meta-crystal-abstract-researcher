# MMSS Meta Crystal: обзор режимов приложения

Этот документ описывает текущий workflow проверенной рабочей копии. Подробности интерфейса и действий находятся в карточках режимов; этот обзор не подтверждает состояние production.

## Текущий workflow параметров

| Этап | Режим | Что происходит |
|---|---|---|
| Редактирование и проверка | [Каталог параметров](modes/parameter-catalogue.ru.md) | Добавление, редактирование, импорт, просмотр и удаление через очередь изменений. |
| Создание кандидатов | [Combinatorial Genesis](modes/combinatorial-genesis.ru.md), [Combinatorial Synthesis](modes/combinatorial-synthesis.ru.md), Meta-Crystal V3 Lab | Проверка кандидатного пакета и постановка одобренных добавлений в очередь каталога. Страницы генераторов не записывают live library. |
| Применение изменений | Header Каталога параметров | Подтверждённый commit создаёт backup, записывает live library и помечает производные индексы устаревшими. Векторизацию он не запускает. |
| Подготовка и векторизация | [Service Bay](modes/service-bay.ru.md) | Подготовка входов из текущего каталога, отдельная векторизация банков, финальная проверка артефактов и подключение выбранной версии. |
| Поиск | AM-Stage и поисковые режимы | Чтение артефактов, выбранных активными pointer-файлами и нужной модальностью. |

```mermaid
flowchart LR
  G[Генераторы кандидатов] --> Q[Очередь Каталога параметров]
  E[Правки и импорт в каталоге] --> Q
  Q -->|подтверждённый commit в Header| L[Live library]
  L --> P[Service Bay: подготовка]
  P --> V[Отдельная векторизация Qwen и Gemma]
  V --> F[Проверка candidate]
  F -->|явное подключение| R[Активные pointers]
  R --> S[Поиск и AM-Stage]
```

## Актуальный корпус и pointers индексов

Qwen и EmbeddingGemma используют отдельные pointers и наборы артефактов. Папка candidate не активна только потому, что она существует: проверяйте поля pointer и выбранный manifest.

| Энкодер | Pointer | Выбранный набор / runtime-вход |
|---|---|---|
| Qwen3 | `data/combinatorial-genesis/datasets/latest.json` | `qwen_bundle_path` выбирает Qwen bundle; `runtime_atom_index_path` — его runtime atom index. |
| EmbeddingGemma 2 | `data/combinatorial-genesis/datasets/embeddinggemma2-latest.json` | `gemma_bundle_path` выбирает отдельный Gemma bundle и его артефакты. |

Артефакты управляемого набора лежат в выбранном `maintenance/<candidate>/artifacts/qwen3/` или `maintenance/<candidate>/artifacts/embeddinggemma2/`. Если pointer не требует управляемый bundle, reader может использовать документированные legacy fallback-каталоги `v3/` или `indexes/`. См. [матрицу индексов Service Bay](service-bay-index-matrix.md). Не фиксируйте ID candidate или dataset в долговременной документации.

## Границы энкодеров и банков

Текущие значения по умолчанию в `src/lib/rag-v3/composite-index.ts`: Qwen `qwen3-embedding:0.6b` и EmbeddingGemma 2 `embeddinggemma-2:740m`; Настройки позволяют их изменить. Артефакты Qwen и Gemma разделены. Текстовый, аудио- и spectrogram-поиск также используют разные банки и пути; `text.qwen.resolved`, Gemma AWTD/resolved, `audio.clap.resolved` и `spec.siglip.resolved` не взаимозаменяемы.

CLAP и SigLIP2 используют собственные индексы модальностей и отдельные явные действия Service Bay. Обновление текстового банка не перестраивает эти индексы. Commit каталога помечает зависимые индексы устаревшими, но не запускает модель или векторизацию.

## Устаревший inbox workflow

Старый сборщик Flowmusic inbox и автоматический сценарий `run-combinatorial-pipeline.py` больше не являются рабочим процессом параметров. `POST /api/combinatorial-genesis/pipeline` возвращает HTTP 410; `startPipelineJob` и `restartPipelineJob` в `src/lib/combinatorial-genesis/pipeline-job.ts` отключены. Оставшиеся файлы в `flowmusic-inbox/`, `flowmusic-output/` и архивах являются локальными/историческими данными; наличие файлов не доказывает активность pipeline.

## Остальные режимы приложения

Для поведения страниц и их кнопок используйте соответствующие актуальные карточки:

- [AM-Core Dashboard](modes/am-core-dashboard.ru.md) и [Настройки](modes/settings.ru.md)
- [AM Tri-Modal Stage](modes/am-stage.ru.md) и [AM-Core Engine](modes/am-core-engine.ru.md)
- [Audio-to-Parameter](modes/audio-to-parameter.ru.md), [Audio CLAP RAG](modes/audio-clap-rag.ru.md) и [Morpho-Acoustic RAG](modes/morpho-acoustic-rag.ru.md)
- [AM-Vocal Morphology Matrix](modes/am-vocal-morphology-matrix.ru.md)
- [White Space Discovery, Knowledge Graph и Cross-Modal Consensus](modes/research-modes.ru.md)
- Архивные инструменты перечислены в [Legacy / Research](modes/legacy-research.ru.md)
