# <img src="docs/assets/readme-icons/am-core.svg" width="128" height="128" alt="AM-Core" /> Abstract-Mindfreak · AM-Core

AM-Core — локальная рабочая среда для поиска опубликованных аудиопараметров, проверки их значений и переноса результатов поиска в сценарии работы с сессией и макросами. Режимы используют отдельные пути поиска и индексы для текста, аудио и спектрограмм; результаты можно просматривать и корректировать в интерфейсе.

Авторитетный источник параметров продукта — опубликованная библиотека в **Каталоге параметров**. Изменения параметров и кандидаты из генераторов сначала попадают в его очередь; live library записывает подтверждённая кнопка commit в Header каталога. Подготовка данных, векторизация, проверка и подключение индексов выполняются через **Service Bay**. Обработка inbox выведена из рабочего процесса. **AM-Stage** использует подключённые индексы; корпус или индекс не заменяет каталог.

## Режимы

| Режим | Назначение |
|---|---|
| <img src="docs/assets/readme-icons/dashboard.svg" alt="" width="64" height="64" /> [AM-Core Dashboard](docs/modes/am-core-dashboard.ru.md) | Стартовая страница и переходы к основным режимам. |
| <img src="docs/assets/readme-icons/am-stage.svg" alt="" width="64" height="64" /> [AM Tri-Modal Stage](docs/modes/am-stage.ru.md) | Работа с аудиосессией, текстовым поиском, сегментным анализом, банками параметров, временной шкалой и экспортом. |
| <img src="docs/assets/readme-icons/am-core-engine.svg" alt="" width="64" height="64" /> [AM-Core Engine](docs/modes/am-core-engine.ru.md) | Поиск параметров по тексту или переходу, настройка результатов и подготовка макроса. |
| <img src="docs/assets/readme-icons/service-bay.svg" alt="" width="64" height="64" /> [Service Bay](docs/modes/service-bay.ru.md) | Проверка покрытия индексов и ручное обслуживание. |
| <img src="docs/assets/readme-icons/audio-to-parameter.svg" alt="" width="64" height="64" /> [Audio-to-Parameter](docs/modes/audio-to-parameter.ru.md) | Создание временных узлов и просмотр результатов анализа аудио. |
| <img src="docs/assets/readme-icons/audio-clap-rag.svg" alt="" width="64" height="64" /> [Audio CLAP RAG](docs/modes/audio-clap-rag.ru.md) | Поиск кандидатов параметров по аудиозапросу с CLAP. |
| <img src="docs/assets/readme-icons/morpho-acoustic-rag.svg" alt="" width="64" height="64" /> [Morpho-Acoustic RAG](docs/modes/morpho-acoustic-rag.ru.md) | Поиск кандидатов по изображению или спектрограмме через SigLIP2. |
| <img src="docs/assets/readme-icons/am-vocal-morphology-matrix.svg" alt="" width="64" height="64" /> [AM-Vocal Morphology Matrix](docs/modes/am-vocal-morphology-matrix.ru.md) | Поиск и проверка вокальных параметров по структурированному описанию. |
| <img src="docs/assets/readme-icons/combinatorial-genesis.svg" alt="" width="64" height="64" /> [Combinatorial Genesis](docs/modes/combinatorial-genesis.ru.md) | Просмотр кандидатных материалов и runtime atoms; legacy inbox pipeline отключён. |
| <img src="docs/assets/readme-icons/combinatorial-synthesis.svg" alt="" width="64" height="64" /> [Combinatorial Synthesis](docs/modes/combinatorial-synthesis.ru.md) | Создание и проверка комбинаций с постановкой одобренных кандидатов в очередь Каталога параметров. |
| <img src="docs/assets/readme-icons/parameter-catalogue.svg" alt="" width="64" height="64" /> [Каталог параметров](docs/modes/parameter-catalogue.ru.md) | Просмотр, обслуживание, импорт и экспорт опубликованной библиотеки параметров. |
| <img src="docs/assets/readme-icons/settings.svg" alt="" width="64" height="64" /> [Настройки](docs/modes/settings.ru.md) | Настройка языка, оформления, слотов моделей и доступности функций/банков. |
| <img src="docs/assets/readme-icons/white-space-discovery.svg" alt="" width="64" height="64" /> [White Space Discovery](docs/modes/research-modes.ru.md#white-space-discovery) | Анализ разреженных областей опубликованного каталога. |
| <img src="docs/assets/readme-icons/knowledge-graph.svg" alt="" width="64" height="64" /> [Knowledge Graph](docs/modes/research-modes.ru.md#knowledge-graph) | Построение и просмотр связей параметров. |
| <img src="docs/assets/readme-icons/cross-modal-consensus.svg" alt="" width="64" height="64" /> [Cross-Modal Consensus](docs/modes/research-modes.ru.md#cross-modal-consensus) | Просмотр мультимодальных journal-записей и операции consensus/transition. |

В сайдбаре инструменты прежнего контура собраны в группе **Архив / Legacy & Research**; отдельные SVG-иконки каждого пункта показаны в [карточке legacy-режимов](docs/modes/legacy-research.ru.md).

| Legacy-режим | |
|---|---|
| <img src="docs/assets/readme-icons/am-crystal-library.svg" alt="" width="64" height="64" /> Библиотека AM-Crystal · <img src="docs/assets/readme-icons/semantic-plane.svg" alt="" width="64" height="64" /> Semantic Plane · <img src="docs/assets/readme-icons/ire.svg" alt="" width="64" height="64" /> IRE | <img src="docs/assets/readme-icons/metis-lab.svg" alt="" width="64" height="64" /> Metis Lab · <img src="docs/assets/readme-icons/metis-research.svg" alt="" width="64" height="64" /> Metis Research |
| <img src="docs/assets/readme-icons/gw-collapser.svg" alt="" width="64" height="64" /> GW-Collapser · <img src="docs/assets/readme-icons/gw-crystal-pool.svg" alt="" width="64" height="64" /> GW Crystal Pool · <img src="docs/assets/readme-icons/torus-atlas.svg" alt="" width="64" height="64" /> Torus Atlas | <img src="docs/assets/readme-icons/crystal-umap.svg" alt="" width="64" height="64" /> Map · Crystal UMAP · <img src="docs/assets/readme-icons/meta-crystal-lab.svg" alt="" width="64" height="64" /> Meta-Crystal V3 Lab |

## Банки AM-Stage

Текстовые результаты Qwen и EmbeddingGemma 2 хранятся в отдельных банках: `text.qwen.resolved` и `text.gemma.awtd`. Результаты прохода Gemma по значениям используют `text.gemma.resolved`. Аудиобанки: `audio.clap.resolved`, `audio.gemma.awtd` и `audio.gemma.resolved`. Результаты спектрограмм SigLIP2 используют `spec.siglip.resolved`. Возможность `spec.gemma.*` по умолчанию выключена.

В терминологии Stage **AWTD** означает *Axis / Weight / Threshold / Depth* и обозначает проход идентификации параметров/их ролей с сохранением каталожных defaults. **Resolved** — отдельный проход по значениям; конкретные значения могут поступать из поиска/anchors или использовать fallback каталога. Эти названия относятся к разным банкам и не взаимозаменяемы.

## Быстрый запуск

Требуются Node.js, совместимый с версией Next.js проекта, pnpm, Python и запущенный Ollama для включённых функций на Ollama. Веса моделей, локальные ресурсы CLAP/SigLIP2 и построенные индексы в репозиторий не входят.

```powershell
pnpm install
python -m pip install -r requirements.txt
pnpm run db:generate
pnpm run db:push
pnpm run dev
```

Откройте [http://localhost:3000](http://localhost:3000). Выберите идентификаторы моделей и включите нужные функции в **Настройках**. Модели embedding по умолчанию: Qwen `qwen3-embedding:0.6b` и EmbeddingGemma 2 `embeddinggemma-2:740m`; настройки позволяют выбрать другие. Установите выбранные Ollama-модели отдельно и проверьте доступность локальных CLAP/SigLIP2 ресурсов. Python-задачи запускает приложение по запросу; отдельный Python-сервис запускать не нужно.

## Архитектура

```text
Интерфейс Next.js / React → API-маршруты Next.js и TypeScript-задачи → Python sidecar / локальные runtime моделей → индексы и артефакты анализа на основе каталога
```

Для настроенных слотов embedding и языковых моделей приложение использует Ollama; CLAP, SigLIP2 и обработка акустических признаков запускаются локальными средствами. Индексы строятся на основе данных каталога через **Service Bay**; рабочие режимы используют индексы своей модели и модальности.

## Модели и лицензии

В конфигурации предусмотрены следующие семейства моделей:

| Роль | Семейство / пример текущего значения по умолчанию | Источник |
|---|---|---|
| Текстовый embedding | Qwen3 · `qwen3-embedding:0.6b` | Qwen через Ollama |
| Текстовый embedding | EmbeddingGemma 2 · `embeddinggemma-2:740m` | Google через Ollama |
| Поиск аудио по тексту и наоборот | LAION-CLAP · `laion/clap-htsat-fused` | [LAION CLAP](https://github.com/LAION-AI/CLAP) |
| Поиск по изображению/спектрограмме | Настраиваемые checkpoint SigLIP2 | [Google Big Vision](https://github.com/google-research/big_vision) |
| Опциональная аудиомодель | LFM3-Audio | LiquidAI через Ollama |
| Языковая модель | Выбранная оператором chat-модель Ollama | Каталог моделей Ollama |

Настройки позволяют менять ID, провайдера и доступность моделей. Соблюдайте лицензии и требования к цитированию каждой исходной модели и набора данных.

## Документация

- [Актуальная карта проекта](project-map/README.md) — навигация, источники утверждений, инварианты и открытые вопросы для работы человека и агента. Отражает проверенную рабочую копию, но не подтверждает состояние production.
- [Карточки режимов](docs/modes/)
- [Каталог режимов MMSS](docs/mmss-modes/abstract-mindfreak-modes-catalog.mmss.json)
- [Контракт AM-Stage MMSS](docs/mmss-modes/am-tri-modal-stage.mmss.json)
- [Матрица индексов Service Bay](docs/service-bay-index-matrix.md)
