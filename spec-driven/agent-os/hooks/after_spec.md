---
description: "Хук Agent OS после создания спецификации: gated lint SA-Kit"
trigger: "after_spec"
optional: true
---

```bash
npx -y sa-kit lint specs
```

Exit `1` блокирует переход к tasks до исправления `error` (`SA-STR-001…059`); exit `2` — ошибка конфигурации.
