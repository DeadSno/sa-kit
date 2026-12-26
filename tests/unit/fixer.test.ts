import { planFixes } from '../../src/core/fixer/index.js';
import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

const NO_FM = `# Вход по паролю

Пользователь входит в систему.
`;

const PARTIAL_FM = `---
id: US-005
type: user-story
---

# Вход

Как пользователь, я хочу входить, чтобы видеть заказы.
`;

describe('planFixes (--fix скелеты)', () => {
  it('без frontmatter: создаёт блок с следующим ID и добавляет разделы', () => {
    const [fixed] = planFixes([{ path: 'a.md', source: NO_FM }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.changed).toBe(true);
    expect(fixed?.source).toContain('id: US-001');
    expect(fixed?.source).toContain('title: Вход по паролю');
    expect(fixed?.source).toContain('## Критерии приёмки');
    expect(fixed?.source).toContain('## Негативный сценарий');
    expect(fixed?.appliedRules).toContain('SA-STR-001');
    expect(fixed?.appliedRules).toContain('SA-STR-007');
  });

  it('генерирует следующий свободный ID по существующим', () => {
    const fixes = planFixes(
      [
        { path: 'existing.md', source: PARTIAL_FM },
        { path: 'new.md', source: NO_FM },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const created = fixes[1];
    expect(created?.source).toContain('id: US-006');
  });

  it('частичный frontmatter дополняется, существующие поля не трогаются', () => {
    const [fixed] = planFixes(
      [{ path: 'a.md', source: PARTIAL_FM }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(fixed?.source).toContain('id: US-005');
    expect(fixed?.source).toContain('status: draft');
    expect(fixed?.source).toContain('## Негативный сценарий');
  });

  it('идемпотентно: повторный fix ничего не меняет', () => {
    const once = planFixes([{ path: 'a.md', source: NO_FM }], structuredClone(DEFAULT_CONFIG))[0];
    const twice = planFixes(
      [{ path: 'a.md', source: once?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    )[0];
    expect(twice?.changed).toBe(false);
  });

  it('после fix структурных ошибок не остаётся', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const [fixed] = planFixes([{ path: 'a.md', source: NO_FM }], config);
    const report = runStructural([{ path: 'a.md', source: fixed?.source ?? '' }], config);
    expect(report.summary.errors).toBe(0);
  });
});
