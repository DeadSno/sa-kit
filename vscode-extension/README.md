# SA-Kit для VS Code

[← Назад к README](../README.md) · [Возможности LSP](../README.md#редакторы-и-ide) · [Документация по интеграции](../docs/INTEGRATION.md)

Расширение для проверки требований прямо в редакторе: диагностики `SA-STR-*` в Markdown/AsciiDoc,
CodeLens со score и покрытием AC/TC, статус-бар, быстрые исправления и семантическое ревью через
модель хоста (например, Copilot). Находки семантики валидируются по `evidenceQuote`.

## Команды палитры

| Команда | Что делает |
|---|---|
| `SA-Kit: Lint Current File` | Проверить открытый файл |
| `SA-Kit: Lint Workspace` | Проверить все входы из `config.include` |
| `SA-Kit: Review with Host Model` | Семантическое ревью через LM-модель хоста |
| `SA-Kit: Extract to New Requirement` | Превратить выделенный текст в новое требование |

QuickFix (лампочка у диагностики) добавляет недостающий frontmatter и скелеты разделов. В
проводнике доступна панель **SA-Kit Diagnostics**, а для ID работают definition, hover,
references и rename.

## Настройки

| Настройка | По умолчанию | Назначение |
|---|---|---|
| `saKit.enabled` | авто | `true` — работать даже без `sa-kit.config.json`; `false` — полностью выключить; без значения — авто по наличию конфига |
| `saKit.preset` | `''` | Пресет поверх конфига: `zooticket`, `speckit`, `openspec`, `gost` |
| `saKit.collections` | `false` | Режим документов-коллекций (несколько требований в файле) |
| `saKit.failUnder` | `70` | Порог score для статус-бара и сводки (0–100) |

Конфиг проекта читается из `sa-kit.config.json` рабочей папки; настройки редактора
(`saKit.preset`, `saKit.collections`, `saKit.failUnder`) переопределяют его.

## Два режима VS Code

Это один из двух независимых способов получить SA-Kit в VS Code:

1. **Встроенное расширение (этот каталог).** Работает in-process: ядро бандлится в
   `dist/extension.js`, активация — при открытии Markdown/AsciiDoc или наличии
   `sa-kit.config.json`. Не требует отдельного `sa-kit-lsp` в PATH.
2. **Внешний language server.** Подключите `sa-kit-lsp` через любой LSP-клиент VS Code — он даёт
   полный набор возможностей, включая `documentSymbol`, `foldingRange`, `completion` и
   `workspaceSymbol` (в расширении доступно только подмножество).

Оба канала собирают входы по `config.include` через единый `WorkspaceContext`; подробности о
лимите 512 КБ и нарезке `#chunk-N` — в [корневом README](../README.md#редакторы-и-ide).

## Установка из исходников

Расширение пока распространяется как собранный VSIX (публикация в VS Code Marketplace и Open VSX
настроена в релизном workflow и выполняется при заданных секретах `VSCE_PAT` / `OVSX_TOKEN`).

```bash
cd vscode-extension
pnpm install
pnpm build          # tsup → dist/extension.js (ядро бандлится из ../src/core)
pnpm typecheck
pnpm package:vsix   # .vsix для ручной установки: Extensions → Install from VSIX…
```

Отладка: откройте папку `vscode-extension/` в VS Code и нажмите F5 (Extension Development Host).

Публикация: релизный workflow публикует VSIX в Marketplace при заданном `VSCE_PAT` и в Open VSX
при заданном `OVSX_TOKEN` (шаги в [`.github/workflows/release.yml`](../.github/workflows/release.yml));
локально — `pnpm exec vsce publish` с PAT издателя `deadsno`.
