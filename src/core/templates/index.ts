export const TARGET_TEMPLATE_TYPES = ['speckit', 'openspec', 'gost', 'ears'] as const;
export type TargetTemplateType = (typeof TARGET_TEMPLATE_TYPES)[number];

export function isTargetTemplateType(v: string): v is TargetTemplateType {
  return (TARGET_TEMPLATE_TYPES as readonly string[]).includes(v);
}

export const TARGET_TEMPLATES: Record<TargetTemplateType, string> = {
  speckit: `# Feature Specification: [НАЗВАНИЕ ФИЧИ]

**Feature Branch**: \`[###-feature-name]\`

## User Scenarios & Testing *(mandatory)*

### User Story 1 - [Название истории] (Priority: P1)

As a [роль], I want [действие], so that [ценность].

**Why this priority**: [обоснование]

**Independent Test**: [как проверить историю независимо]

**Acceptance Scenarios**:

1. **Given** [состояние], **When** [действие], **Then** [результат]

---

## Requirements *(mandatory)*

### Functional Requirements

- **FR-[001]**: Система ДОЛЖНА [обязательное поведение]
- **FR-[002]**: Система ДОЛЖНА [обязательное поведение]

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: [измеримый результат]
`,
  openspec: `# [Название capability]

## Purpose

[Назначение capability одним-двумя предложениями.]

## Requirements

### Requirement: [Имя требования]

Система ДОЛЖНА [нормативное поведение с SHALL/MUST-аналогом на русском или английском].

#### Scenario: [Имя сценария]

- **WHEN** [условие]
- **THEN** [ожидаемый результат]
`,
  ears: `---
id: FR-01
type: prd
title: Название требования
status: draft
---

# FR-01 — Название требования (EARS)

## Формулировка

- Когда [событие или условие], система должна [наблюдаемое поведение].
- Если [нежелательная ситуация], тогда система должна [реакция на ошибку].
- Пока [длящееся состояние], система должна [поведение].
- Там, где [область применимости], система должна [поведение].
- Система должна [безусловное поведение].

## Критерии приёмки

- AC1: Когда пользователь выполняет действие, система отвечает за 2 секунды.

## Негативный сценарий

Если введены недопустимые данные, тогда система показывает сообщение об ошибке.
`,
  gost: `---
id: FR-01
type: prd
title: Название требования
status: draft
priority: must
---

# FR-01 — Название требования

## Формулировка

Система должна [действие] при [условие] в пределах [ограничение].

## Условия использования

[Предусловия и внешние условия выполнения требования.]

## Критерии приёмки

- AC1: [проверяемое условие]

## Негативный сценарий

[Поведение при недопустимых входных данных или сбое.]
`,
};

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
