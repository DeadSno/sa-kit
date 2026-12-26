export const TEMPLATE_TYPES = ['user-story', 'use-case', 'prd'] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export function isTemplateType(v: string): v is TemplateType {
  return (TEMPLATE_TYPES as readonly string[]).includes(v);
}

export const TEMPLATES: Record<TemplateType, string> = {
  'user-story': `---
id: US-001
type: user-story
title: Название истории
status: draft
priority: must
---

# Название истории

Как пользователь приложения, я хочу выполнять действие, чтобы получать измеримую пользу.

## Критерии приёмки

- AC1: При условии …, когда …, тогда …
- AC2: …

## Негативный сценарий

Что происходит при ошибке ввода, отсутствии сети или запрете доступа.
`,
  'use-case': `---
id: UC-001
type: use-case
title: Название прецедента
status: draft
priority: must
---

# Название прецедента

Основной поток:

1. …
2. …

## Критерии приёмки

- AC1: …

## Негативный сценарий

Альтернативный поток при ошибке … .
`,
  prd: `---
id: FR-001
type: prd
title: Название требования
status: draft
priority: must
---

# Название требования

Описание требования одним предложением: система обязана … .

## Критерии приёмки

- AC1: …

## Негативный сценарий

Поведение при недопустимых входных данных … .
`,
};
