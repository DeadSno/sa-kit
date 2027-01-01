# Контракт стабильности SA-Kit

> [← README](../README.md) · [Индекс документации](README.md)

Документ фиксирует обязательства по обратной совместимости между версиями ядра
(`CORE_VERSION`, сейчас `0.0.5` — `src/core/types/index.ts:3`, совпадает с `package.json`)
и публичными контрактами: правила, отчёты, конфиг, паки, exit-коды CLI, MCP и LSP.
Источник фактов — код в этой ревизии; если контракт меняется, правка должна
сопровождаться записью в `CHANGELOG.md` и обновлением этого документа.

## 0. Версионирование

- Формат `X.Y.Z` (semver). Пока мажорная версия `0`, минорная версия может вводить
  несовместимые изменения; о них прямо сообщается в `CHANGELOG.md` и миграционных
  примечаниях. Патч-релиз (`0.0.Z`) совместим по всем контрактам ниже.
- После `1.0.0` нарушение любого контракта из разделов 1–6 требует мажорного бампа.
- Внутренние модули `src/core/**`, не экспортированные через корень `dist/index.js`,
  стабильностью не гарантируются.

## 1. Идентификаторы правил

- Форматы: встроенные структурные `SA-STR-NNN`, семантические `SA-SEM-NNN`,
  пользовательские `SA-CUS-NNN` (или иной ID в `customRules`/rule-паке).
- ID правила — постоянный идентификатор диагностики, ключа переопределения
  `rules["<ID>"]`, якоря в `docs/RULES.md` и `helpUri` в SARIF
  (`https://github.com/DeadSno/sa-kit/blob/main/docs/RULES.md#<id в нижнем регистре>`).
- **ID не переиспользуется** под другую семантику: удалённый или выведенный из
  эксплуатации ID не может быть выдан новому правилу. Новые правила получают только
  свободный номер (на текущий момент `SA-STR-001…058`, `SA-SEM-001…007`; диапазон
  `SA-STR-059…061` свободен; реестр — `src/core/rules/index.ts:78`, `src/core/semantic/prompts.ts`).
- Удаление правила проходит через deprecation (раздел 7); в период deprecation
  `rules["<ID>"]: "off"|"warn"|"error"` сохраняет предсказуемое поведение (не вызывает
  ошибок валидации конфига).

## 2. Отчёт и SARIF

- `Report.schemaVersion = 1` (`src/core/types/index.ts:132`); в HTTP/MCP-выводах
  и файлах отчётов поле обязательно. Новые поля добавляются аддитивно; изменение
  существующих полей или удаление обязательных полей требует бампа `schemaVersion`
  и явной миграции.
- Форматы CLI `--format text|json|sarif|html|badge|csv|gitlab-codequality|codeclimate|sonar`
  (последние три — аддитивные issue-форматы для CI); в `json`/`sarif` сообщения
  диагностик локализуются по `locale`, структура полей от локали не зависит.
- Семантический `confidence` (F-68.1, self-consistency `semantic.samples: 2|3`) — аддитивное
  необязательное поле `Diagnostic`/`SemanticFinding` и SARIF-property `sa-kit/confidence`;
  без сэмплов поле отсутствует, `schemaVersion` не изменяется.
- В SARIF (`src/core/reporter/index.ts`, `formatSarif`) `tool.driver.rules` содержит
  встроенные правила с `helpUri` на якорь `docs/RULES.md`; кастомные `SA-CUS-*`
  ссылаются на корень README. `partialFingerprints['sa-kit/v2']` детерминированы
  для одного и того же `(ruleId, path, message)` при неизменном порядке.
- Граф требований имеет собственный `schemaVersion: 1` (`src/core/graph/index.ts:52`,
  `:673` отклоняет иные версии при чтении).

## 3. Конфиг и схемы

- Конфиг валидируется Zod `SaKitConfigSchema` (`src/core/config/index.ts:190`),
  объекты — `z.strictObject`: неизвестные ключи отклоняются, а не игнорируются
  молча. JSON-схема генерируется из кода (`scripts/generate-schema.mjs` →
  `schemas/sa-kit.schema.json`), пример — `sa-kit.config.example.json`.
- Поля конфига удаляются только по политике deprecation (раздел 7). Пример:
  `thresholds.dedupMaxDocs` помечен `deprecated: true` в JSON-схеме и не влияет на
  проверки (`SA-STR-025` работает на корпусе любого размера, P2-112), но принимается
  старыми конфигами без ошибки.
- Локаль определяется из `--config` / конфига проекта до парсинга (`src/cli/index.ts:31`);
  дефолт `ru`, `locale: "en"` не меняет семантику проверок — только текст вывода.

## 4. Rule-паки и `coreVersion`

- Пак — JSON по `PackFileSchema` (`src/core/config/schemas.ts:78`): `name?`, `version?`,
  `coreVersion?`, `rules`; `z.strictObject` (лишние ключи отклоняются).
- `coreVersion` поддерживает точную версию `"0.0.5"`, диапазон `">=0.0.5"` и caret
  `"^0.0.5"`; проверка `packCompatibilityError(pack, CORE_VERSION)`
  (`src/core/config/schemas.ts:92`) выполняется при `packs install` до записи,
  несовместимый пак отклоняется. Ядро не молча игнорирует несовместимость.

## 5. Exit-коды CLI

| Код | Значение | Источник |
|---:|---|---|
| `0` | прогон/проверка пройдены | `summarize` (`src/core/validator/index.ts:238`), команды с флагами `--fail-on-*` |
| `1` | нарушение гейта: `errors > 0`, `score < thresholds.failUnder`, `minScore < thresholds.minFileScore` либо сработавший `--fail-on-*`/`--checks` | `src/core/validator/index.ts:238-243`, `src/cli/commands/*.ts` |
| `2` | некорректные аргументы/опции/конфиг, ошибка ввода-вывода, `io.fail()` и `InvalidArgumentError` | `src/cli/io.ts:16,42` |

`lint` пишет `exitCode` в отчёт и выставляет `process.exitCode` (`src/cli/commands/lint.ts:824,857`);
новые коды возврата вводятся только с мажорным изменением контракта.

## 6. MCP и LSP

- MCP-сервер (`src/mcp/server.ts`, `name: 'sa-kit'`, `version: CORE_VERSION`):
  18 стабильных инструментов `sa_*` (например `sa_lint_structural`,
  `sa_trace_requirements`) с Zod-схемами аргументов, ответ в
  `content: [{ type: 'text', text: JSON }]` + `structuredContent` (одинаковый payload);
  ошибки инструмента возвращаются текстом в `content`, не меняя транспорт.
  Промпты: `review-requirement`, `analyst-interview`, по 3 доменных промпта
  (`elicitation`/`review`/`interview`) на каждый из 7 профилей; ресурсы
  `sa-kit://rules`, `sa-kit://templates/{type}`, `sa-kit://config/schema`,
  `sa-kit://domains`, `sa-kit://domains/{name}`. Новые инструменты/ресурсы аддитивны;
  существующие имена и обязательные поля payload не переименовываются без мажорного бампа.
- LSP-сервер (`src/lsp/server.ts:615`, `serverInfo: { name: 'sa-kit-lsp', version: CORE_VERSION }`):
  `textDocumentSync: Incremental`, `codeActionProvider` (`QuickFix` + семантическое
  ревью), `executeCommandProvider`, `referencesProvider`, `definitionProvider`,
  `hoverProvider`, `documentSymbolProvider`, `foldingRangeProvider`,
  `documentLinkProvider`, `renameProvider` (`prepareProvider: true`),
  `workspaceSymbolProvider`, `completionProvider` (`triggerCharacters: ['-']`),
  `codeLensProvider`. Добавление диагностик/кодов действий аддитивно; удаление
  объявленных capabilities — мажорное изменение.
- Лимит размера документа (`MAX_DOC_BYTES`, 512 КБ) и правило один для CLI/MCP/LSP
  (`splitDocForLimit`, P1-69); изменение лимита считается изменением контракта.

## 7. Политика deprecation

1. **Объявление:** в `CHANGELOG.md`, в описании поля JSON-схемы (`deprecated: true`)
   или в `notice` уровня прогона; для правил — заметка в `docs/RULES.md`.
2. **Период поддержки:** не менее одной минорной версии (`≥1 minor`; в серии `0.x`
   — не менее одного минорного релиза `0.Y.Z`) с предупреждением/notice и без
   смены поведения для существующих конфигов; минимум один релиз между объявлением
   и удалением.
3. **Удаление:** только после истечения периода поддержки, с явной записью в
   `CHANGELOG.md`; удалённый ID правила не переиспользуется (раздел 1).
4. **Исключения:** исправление секретов/безопасности и регрессий, сделанных в той же
   версии, может откатываться без deprecation с пометкой в `CHANGELOG.md`.

## 8. Ближайший релиз

Ближайший релиз — `0.0.6` в текущей серии `0.0.x` (патч-релиз по разделу 0,
совместимый с контрактом выше). Планирование более поздних версий этим документом
не объявляется.
