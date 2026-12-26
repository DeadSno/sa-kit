# Contributing

1. `pnpm install`
2. Ветка: `git checkout -b feat/my-change`
3. Перед PR: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`

Правила (правила линтера): новые проверки — в `src/core/rules/`, находка всегда с `ruleId`
и позицией; словарь туманных слов — в `src/core/rules/dictionaries.ts`; каждое правило покрыто
фикстурой в `spec/examples/` или юнит-тестом. ID правил не переиспользовать.

`src/core` не зависит от CLI/MCP. Каналы (CLI, MCP) — тонкие адаптеры над core.
