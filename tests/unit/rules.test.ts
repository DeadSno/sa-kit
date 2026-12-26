import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_CONFIG, runStructural, scoreFor } from '../../src/core/index.js';

const fixture = (rel: string): string =>
  readFileSync(join(process.cwd(), 'spec', 'examples', rel), 'utf8');

function ruleIds(rel: string): string[] {
  const report = runStructural(
    [{ path: rel, source: fixture(rel) }],
    structuredClone(DEFAULT_CONFIG),
  );
  return report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
}

describe('structural rules на фикстурах', () => {
  it('good: нет ошибок и exit 0', () => {
    const report = runStructural(
      [{ path: 'good/auth-login.md', source: fixture('good/auth-login.md') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.errors).toBe(0);
    expect(report.exitCode).toBe(0);
  });

  it('bad: ловит недостающие поля, триаду, туманные слова, критерии, TODO', () => {
    const ids = ruleIds('bad/auth-login.md');
    expect(ids).toContain('SA-STR-004');
    expect(ids).toContain('SA-STR-005');
    expect(ids).toContain('SA-STR-006');
    expect(ids).toContain('SA-STR-007');
    expect(ids).toContain('SA-STR-012');
  });

  it('missing-id: SA-STR-001', () => {
    expect(ruleIds('edge-cases/missing-id.md')).toContain('SA-STR-001');
  });

  it('ambiguous-words: несколько SA-STR-006', () => {
    const ids = ruleIds('edge-cases/ambiguous-words.md');
    expect(ids.filter((i) => i === 'SA-STR-006').length).toBeGreaterThanOrEqual(3);
  });

  it('no-negative-path: SA-STR-009', () => {
    expect(ruleIds('edge-cases/no-negative-path.md')).toContain('SA-STR-009');
  });
});

describe('workspace-проверки', () => {
  const doc = (id: string, extra = ''): string => `---
id: ${id}
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза. ${extra}

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;

  it('дубликат ID и битая ссылка', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural(
      [
        { path: 'a.md', source: doc('US-100') },
        { path: 'b.md', source: doc('US-100', 'См. US-999 и US-100.') },
      ],
      config,
    );
    const second = report.files[1]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(second).toContain('SA-STR-003');
    expect(second).toContain('SA-STR-010');
    expect(report.exitCode).toBe(1);
  });

  it('отключение правила через конфиг', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.rules['SA-STR-006'] = 'off';
    const report = runStructural(
      [{ path: 'edge-cases/ambiguous-words.md', source: fixture('edge-cases/ambiguous-words.md') }],
      config,
    );
    expect(report.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-STR-006')).toBe(false);
  });
});

describe('scoring', () => {
  it('штрафы error=10 warn=3 info=1, пол 0', () => {
    const mk = (severity: 'error' | 'warn' | 'info') => ({
      ruleId: 'X',
      severity,
      message: 'm',
      range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
      source: 'structural' as const,
    });
    expect(scoreFor([mk('error'), mk('warn'), mk('info')])).toBe(86);
    expect(scoreFor(Array.from({ length: 20 }, () => mk('error')))).toBe(0);
  });
});
