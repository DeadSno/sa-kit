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

Система ДОЛЖНА [нормативное поведение на русском или английском].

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

/** F-32.1: шаблоны артефактов этапов жизненного цикла (BA/SA/архитектор/QA). */
export const ARTIFACT_TEMPLATES = [
  'adr',
  'test-plan',
  'acceptance-checklist',
  'elicitation-brief',
  'brd',
  'frd',
  'nfr',
] as const;
export type ArtifactTemplate = (typeof ARTIFACT_TEMPLATES)[number];

export function isArtifactTemplate(v: string): v is ArtifactTemplate {
  return (ARTIFACT_TEMPLATES as readonly string[]).includes(v);
}

export const ARTIFACT_TEMPLATE_FILES: Record<ArtifactTemplate, string> = {
  adr: 'adr-001.md',
  'test-plan': 'test-plan.md',
  'acceptance-checklist': 'acceptance-checklist.md',
  'elicitation-brief': 'elicitation-brief.md',
  brd: 'brd.md',
  frd: 'frd.md',
  nfr: 'nfr.md',
};

export const ARTIFACT_TEMPLATE_DOCS: Record<ArtifactTemplate, string> = {
  adr: `---
id: FR-001
type: prd
title: ADR-001 — Решение
status: draft
registry: adr
owner: владелец решения
---

# ADR-001 — Решение

## Контекст

Какая проблема и ограничения привели к решению.

## Решение

Что выбрано и почему. Связанные требования: US-001.

## Последствия

Плюсы, минусы, риски и что требуется пересмотреть.
`,
  'test-plan': `---
id: FR-001
type: prd
title: План тестирования
status: draft
---

# План тестирования

## Область

Что входит и не входит в тестирование. Связанные требования: US-001.

## Подход

Уровни и виды тестирования, окружения, данные.

## Критерии входа и выхода

- Вход: критерии приёмки проверяемы (SA-STR-021), тесты покрывают AC (SA-STR-036).
- Выход: все AC покрыты TC со ссылками ID.ACn, критичные дефекты закрыты.

## Риски

Непокрытые AC и граничные сценарии.
`,
  'acceptance-checklist': `---
id: US-001
type: user-story
title: Чек-лист приёмки
status: draft
---

# Чек-лист приёмки

Как пользователь, я хочу принять результат, чтобы убедиться в соответствии.

## Критерии приёмки

- AC1: Каждый пункт проверен за 2 минуты и отмечен «да/нет».

## Негативный сценарий

Ошибка приёмочного прогона фиксируется как блокирующий дефект.
`,
  'elicitation-brief': `---
id: US-001
type: user-story
title: Бриф выявления требований
status: draft
---

# Бриф выявления требований

Как аналитик, я хочу зафиксировать пробелы выявления, чтобы закрыть их до разработки.

## Вопросы к стейкхолдерам

- Кто пользователь и какая цель? (роль → цель → ценность)
- Какие ограничения, допущения и риски? (поле registry: assumption/risk/question)

## Критерии приёмки

- AC1: Каждый вопрос имеет владельца и срок ответа за 2 дня.

## Негативный сценарий

Вопрос без владельца фиксируется как пробел выявления.
`,
  brd: `---
id: FR-001
type: prd
title: Бизнес-требования (BRD)
status: draft
---

# Бизнес-требования (BRD)

## Бизнес-цель и ценность

Какую измеримую ценность приносит продукт (число/срок/метрика за 2 секунды).

## Стейкхолдеры и роли

Кто пользователь, владелец, заказчик и кто принимает результат.

## Ограничения и допущения

Бюджет, сроки, регуляторные и технические рамки (реестр: assumption/constraint/risk).

## Критерии приёмки

- AC1: Бизнес-цель измерима и проверяется за 2 недели.

## Негативный сценарий

Если цель недостижима в срок, эскалация владельцу и пересмотр объёма.
`,
  frd: `---
id: FR-001
type: prd
title: Функциональные требования (FRD)
status: draft
---

# Функциональные требования (FRD)

## Область и контекст

Что входит в систему и какие границы функциональности.

## Функциональные требования

- FR-001 — Система должна [поведение] за 2 секунды.
- FR-002 — Система должна [поведение] не более чем за 5 секунд.

## Бизнес-правила и интерфейсы

Ограничения данных, внешние интерфейсы и API (коды ответов с числами).

## Критерии приёмки

- AC1: Система отвечает за 2 секунды.

## Негативный сценарий

При ошибке входа система возвращает HTTP 400 и сообщение за 2 секунды.
`,
  nfr: `---
id: NFR-001
type: nfr
title: Время отклика API
status: draft
nfr:
  attribute: performance
  metric: p95 времени ответа API
  target: "не более 200 ms"
  measurement: нагрузочный тест JMeter, 100 RPS, профиль production
  conditions: датасет 10 000 заказов, один узел БД
  window: 5 минут непрерывной нагрузки
---

# Время отклика API

Система должна отвечать на 95% запросов не более чем за 200 ms при нагрузке 100 RPS.

## Критерии приёмки

- AC1: p95 времени ответа не более 200 ms на окне 5 минут.

## Негативный сценарий

При превышении 200 ms тест фиксирует деградацию за 2 минуты.
`,
};
