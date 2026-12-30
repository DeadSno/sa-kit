# Contributing

Спасибо за вклад в SA-Kit! Проект развивается мейнтейнером и сообществом; ниже —
короткий путь к зелёному PR. Если хотите помогать на постоянной основе, см.
[`MAINTAINERS.md`](MAINTAINERS.md) и открытые задачи в [`ROADMAP.md`](ROADMAP.md).

## 1. Окружение

- [Node.js](https://nodejs.org/) ≥ 22.12 (проверьте `node -v`; CI также гоняет Node 24).
- [pnpm](https://pnpm.io/) 10 — версия зафиксирована в `packageManager` в `package.json`.

```bash
pnpm install
```

## 2. Ветка и проверки

```bash
git checkout -b feat/my-change
pnpm typecheck && pnpm lint && pnpm test && pnpm build
```

Перед PR прогоните также физические тесты для затронутого канала — это реальные
процессы CLI/MCP/LSP/Action на временных фикстурах:

```bash
node scripts/cli-physical-test.mjs     # CLI: exit-коды, --fix, baseline, SARIF, агенты
node scripts/lsp-physical-test.mjs     # LSP по stdio
node scripts/mcp-http-physical-test.mjs
# остальные scripts/*-physical-test.mjs — по области изменений
```

CI дополнительно запускает coverage-гейты, `corpus-eval` (precision/recall),
перформанс-гейт и pack-smoke. Полный список шагов — в `.github/workflows/ci.yml`.

## 3. Откуда что устроено

- `src/core` — ядро: правила, парсер, семантика, трассировка, репортеры, конфиг.
  Оно **не зависит** от CLI/MCP/LSP.
- `src/cli`, `src/mcp`, `src/lsp` — тонкие адаптеры над core.
- `vscode-extension/`, `editors/`, `ci/`, `spec-driven/`, `spec-kit-extension/` —
  интеграции и дескрипторы; у них есть свои README и проверки в `tests/unit/`.
- `docs/` — документация; [`docs/RULES.md`](docs/RULES.md) генерируется из реестра правил.

## 4. Как добавить правило линтера

1. Регистрация — в `src/core/rules/index.ts`, реализация — в подходящем
   `src/core/rules/families/*.ts`. Каждая находка обязана нести `ruleId` и позицию
   (`range`/line/column).
2. Туманные слова добавляйте в словари `src/core/rules/dictionaries.ts`
   (RU/EN/DE/FR/ES/PT/UK/PL); активные языки по умолчанию — `ru`/`en`, остальные
   включаются через `dictionaries.languages`.
3. Покройте правило фикстурой в `spec/examples/` или юнит-тестом в `tests/unit/`.
4. Опишите правило в каталоге: обновите название/описание в коде и перегенерируйте
   [`docs/RULES.md`](docs/RULES.md) и структурированный каталог:

   ```bash
   node scripts/generate-rules-doc.mjs
   ```

5. При добавлении/изменении правила, числа инструментов MCP, CLI-команд, форматов
   или конфиг-ключей обновите упоминания в `README.md`, `README.en.md` и
   [`docs/`](docs/README.md). За актуальность диапазона правил и ссылок следит
   `tests/unit/docs.test.ts`.

**ID правил не переиспользуются.** Семантические правила `SA-SEM-*` по умолчанию
не выше `warn`; детерминированные `SA-STR-*` могут быть `error`/`warn`/`info`.
Контракт стабильности — в [`docs/STABILITY.md`](docs/STABILITY.md).

## 5. Документация

- Примеры команд должны работать буквально: сверяйте флаги с `sa-kit <cmd> --help`
  и по возможности прогоняйте пример на временной фикстуре.
- Не редактируйте вручную генерируемые файлы: `docs/RULES.md`,
  `schemas/sa-kit.schema.json`, браузерный бандл — правьте источник и генератор.
- Относительные ссылки и якоря должны существовать; внутренние номера задач
  (`F-…`, `P2-…`) в заголовках `docs/` часто являются частью якорей — не меняйте
  такие заголовки без обновления ссылок.
- Историю `CHANGELOG.md` и `ROADMAP.md` ведут мейнтейнеры по проходам разработки;
  в PR с кодом достаточно понятного сообщения коммита в стиле Conventional Commits
  (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).

## 6. Перед отправкой PR

- [ ] `pnpm typecheck && pnpm lint && pnpm test && pnpm build` зелёные.
- [ ] Затронутые физические тесты проходят.
- [ ] Новое поведение покрыто тестом или фикстурой.
- [ ] Документация и примеры обновлены, ссылки не битые.
- [ ] В коммите нет секретов, приватных текстов требований и персональных данных.

Ревью обычно занимает несколько дней; по вопросам архитектуры и направления можно
открыть issue или обсудить в PR.
