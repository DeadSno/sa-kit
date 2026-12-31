# Документация SA-Kit

[← README проекта](../README.md) · [English README](../README.en.md) · [Сайт и playground](https://deadsno.github.io/sa-kit/)

Карта знаний о проекте: от быстрого старта до контракта стабильности и процесса релиза.
Документы на русском языке; краткий вход на английском — в [README.en.md](../README.en.md).

> Версия в разработке — ветка `dev` (готовится релиз `0.0.6`): **56 структурных и 7
> семантических правил**, **18 MCP-инструментов**, 28 CLI-команд. Стабильный релиз в npm —
> [`0.0.5`](https://github.com/DeadSno/sa-kit/releases/tag/v0.0.5) (54 правила, 17 инструментов).
> Если команда или флаг описаны здесь, но отсутствуют в установленном пакете — вы используете
> `0.0.5`; соберите CLI из `dev` или дождитесь `0.0.6`.

## С чего начать

| Ситуация | Документ |
|---|---|
| Поставить и запустить за 5 минут | [README → Быстрый старт](../README.md#быстрый-старт) |
| Подключить к Cursor / OpenCode / Claude / другому MCP-клиенту | [INTEGRATION.md](INTEGRATION.md) |
| Настроить CI (GitHub Actions, GitLab, Azure, SARIF) | [INTEGRATION.md → GitHub Action](INTEGRATION.md#github-action) и [action/README.md](../action/README.md) |
| Пользоваться из редактора (VS Code, Neovim, Zed, JetBrains, Obsidian) | [README → Редакторы и IDE](../README.md#редакторы-и-ide) |
| Понять конкретное правило и увидеть Bad/Good-пример | [RULES.md](RULES.md) или `sa-kit explain <SA-STR-NNN>` |

## Справочники и руководства

| Документ | Аудитория | Содержание |
|---|---|---|
| [RULES.md](RULES.md) | BA/SA, разработчик | Полный каталог 65 правил (`SA-STR-001…058`, `SA-SEM-001…007`): описание, severity, конфиг-ключ, примеры Bad/Good. **Файл генерируется** из реестра и размеченного корпуса — не редактируйте вручную. |
| [INTEGRATION.md](INTEGRATION.md) | Все | MCP (stdio/HTTP), LSP и редакторы, CI, импорт/экспорт, трекеры, семантические провайдеры, полный разбор конфига. |
| [PACKS.md](PACKS.md) | SA, платформенный инженер | Декларативные rule-паки `SA-CUS-NNN`: виды правил, доменные профили, безопасность regex, каталог в `spec/packs/`. |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Контрибьютор, мейнтейнер | Устройство `core / cli / mcp / lsp`, ADR, контракты отчёта и scoring, границы модулей. |
| [STABILITY.md](STABILITY.md) | Все | Контракт обратной совместимости: ID правил, `Report.schemaVersion`, конфиг, паки, exit-коды, MCP/LSP, политика deprecation. |
| [BENCHMARK.md](BENCHMARK.md) | Мейнтейнер, любопытствующий | Методика и цифры прогонов на живых корпусах, precision/recall, перформанс-гейт. |
| [AGENT-STEWARD-GATE.md](AGENT-STEWARD-GATE.md) | Разработчик coding-агентов | Контракт объективного quality-gate для agent-steward и скрипт `scripts/agent-steward-gate.mjs`. |
| [LISTINGS.md](LISTINGS.md) | Мейнтейнер | Чеклист публикации в npm, GitHub Marketplace, Open VSX, каталоги MCP/Spec Kit, GitHub Pages. |

## Репозиторий вокруг документации

- [CONTRIBUTING.md](../CONTRIBUTING.md) — как завести ветку, какие проверки прогнать, как добавить правило.
- [MAINTAINERS.md](../MAINTAINERS.md) — направления помощи и путь контрибьютора до мейнтейнера.
- [CHANGELOG.md](../CHANGELOG.md) — что менялось в релизах и проходах разработки (история не переписывается).
- [ROADMAP.md](../ROADMAP.md) — только открытые задачи и известные ограничения.
- [sa-kit.config.example.json](../sa-kit.config.example.json) — пример конфига; JSON-схема — [`schemas/sa-kit.schema.json`](../schemas/sa-kit.schema.json).
- [Сайт проекта](https://deadsno.github.io/sa-kit/) — лендинг, [playground](https://deadsno.github.io/sa-kit/playground.html) (линт в браузере) и [kata-тренажёр](https://deadsno.github.io/sa-kit/kata.html).

## Соглашения

- **Источник правды — код и исполнение.** Числа правил/инструментов/команд и примеры команд перепроверяются по реестрам, `--help` и физическим прогоном; документация не является источником контракта.
- **Примеры должны работать.** Команды в документации рассчитаны на Node.js ≥ 22.12; `npx sa-kit …` не требует установки. Вымышленные примеры требований помечены как иллюстративные.
- **Язык.** Основная документация — русская; пользовательские тексты CLI/MCP переключаются через `locale: "en"`.
- **Ссылки и якоря.** Относительные ссылки проверяются скриптом по всем markdown-файлам; якоря заголовков сохраняют внутренние номера задач (`F-…`, `P2-…`) — не переименовывайте заголовки, на которые есть ссылки, без обновления ссылок.
- **Генерируемые артефакты.** `docs/RULES.md`, `schemas/sa-kit.schema.json`, браузерный бандл и некоторые ассеты генерируются скриптами из `scripts/`; правьте источник, а не результат.
