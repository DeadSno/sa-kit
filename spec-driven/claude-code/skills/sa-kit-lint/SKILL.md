---
name: sa-kit-lint
description: "Проверить требования Skill/spec в проекте линтером SA-Kit перед реализацией; вызывать после написания или правки spec.md, requirements, PRD/FR/US/UC/NFR"
---

# SA-Kit Lint Skill (Claude Code)

Запустите объективный гейт качества требований:

```bash
npx -y sa-kit lint ${ARGUMENTS:-specs}
```

Интерпретация exit code:
- exit `0` — требования проходят гейт;
- exit `1` — есть `error` или `score < thresholds.failUnder`: покажите список диагностик,
  предложите правки (для скелетов `npx -y sa-kit lint --fix specs`) и не переходите
  к коду, пока нарушения не закрыты или не зафиксированы через `--baseline-update`;
- exit `2` — ошибка конфига/IO: не трактуйте как «чисто».

Правила `SA-STR-001…058`; семантический слой доступен через MCP
`sa_semantic_start`/`sa_semantic_submit`. Двусторонний контракт с агентом —
`docs/AGENT-STEWARD-GATE.md`.
