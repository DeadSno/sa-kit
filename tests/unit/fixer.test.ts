import {
  applySemanticReplacements,
  planFixes,
  planQuickFixForDiagnostic,
} from '../../src/core/fixer/index.js';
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

describe('planQuickFixForDiagnostic (editor quick-fix)', () => {
  const config = structuredClone(DEFAULT_CONFIG);
  const file = { path: 'a.md', source: NO_FM };

  function diagnosticOf(ruleId: string) {
    const report = runStructural([file], structuredClone(DEFAULT_CONFIG));
    const d = report.files[0]?.diagnostics.find((x) => x.ruleId === ruleId);
    if (!d) throw new Error(`нет диагностики ${ruleId}`);
    return d;
  }

  it('SA-STR-007: добавляет только раздел критериев', () => {
    const plan = planQuickFixForDiagnostic(file, config, diagnosticOf('SA-STR-007'));
    expect(plan?.newSource).toContain('## Критерии приёмки');
    expect(plan?.newSource).not.toContain('## Негативный сценарий');
  });

  it('SA-STR-001: добавляет frontmatter с ID', () => {
    const plan = planQuickFixForDiagnostic(file, config, diagnosticOf('SA-STR-001'));
    expect(plan?.newSource).toContain('id: US-001');
    expect(plan?.title).toContain('frontmatter');
  });

  it('SA-STR-006 без suggestion: quick-fix нет (null)', () => {
    const source = NO_FM.replace(
      'Пользователь входит в систему.',
      'Пользователь должен быстро входить.',
    );
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const d = report.files[0]?.diagnostics.find((x) => x.ruleId === 'SA-STR-006');
    if (!d) throw new Error('нет SA-STR-006');
    expect(planQuickFixForDiagnostic({ path: 'a.md', source }, config, d)).toBeNull();
  });

  it('semantic suggestion: точечная замена только цитаты', () => {
    const source = '# T\n\nСистема должна работать быстро.\n';
    const idx = source.indexOf('работать быстро');
    const plan = planQuickFixForDiagnostic({ path: 'a.md', source }, config, {
      ruleId: 'SA-SEM-003',
      severity: 'warn',
      message: 'Неизмеримо',
      range: {
        start: { line: 3, column: idx - source.lastIndexOf('\n', idx) },
        end: { line: 3, column: idx - source.lastIndexOf('\n', idx) + 'работать быстро'.length },
      },
      source: 'semantic',
      suggestion: 'отвечать за p95 < 300 мс',
    });
    expect(plan?.newSource).toBe('# T\n\nСистема должна отвечать за p95 < 300 мс.\n');
  });

  it('applySemanticReplacements: несколько замен без сдвига, отсутствующая цитата игнорируется', () => {
    const source = 'Система должна работать быстро и надёжно.';
    const out = applySemanticReplacements(source, [
      {
        ruleId: 'SA-SEM-003',
        severity: 'warn',
        message: 'm',
        evidenceQuote: 'работать быстро',
        replacement: 'отвечать за p95 < 300 мс',
      },
      {
        ruleId: 'SA-SEM-003',
        severity: 'warn',
        message: 'm',
        evidenceQuote: 'надёжно',
        replacement: 'без потери данных (RPO = 0)',
      },
      {
        ruleId: 'SA-SEM-001',
        severity: 'warn',
        message: 'nope',
        evidenceQuote: 'такой цитаты нет',
        replacement: 'x',
      },
    ]);
    expect(out).toBe('Система должна отвечать за p95 < 300 мс и без потери данных (RPO = 0).');
  });
});
