import {
  type CustomRuleConfig,
  DEFAULT_CONFIG,
  runStructural,
  validateCustomRules,
} from '../../src/core/index.js';

// F-38: детерминированный fuzz-контур ReDoS-гарда и исполнения кастомных правил.
// Инвариант: любой паттерн либо отклоняется валидацией конфига, либо исполняется
// на фикстурных сегментах/заголовках быстрее бюджета — никогда не зависает (P0-20/P0-21).

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATOMS = [
  'a',
  'b',
  'x',
  '.',
  '\\d',
  '[ab]',
  '[a-z]',
  '(?:a|b)',
  '(a|b)',
  '(ab)',
  '^',
  '$',
  '\\s',
];
const QUANTIFIERS = ['', '', '*', '+', '?', '{2,3}', '*?', '{0,2}', '{1,3}'];

function generatePatterns(count: number, seed: number): string[] {
  const rand = mulberry32(seed);
  const out: string[] = [];
  for (let n = 0; n < count; n++) {
    const pieces = 3 + Math.floor(rand() * 5);
    let pattern = '';
    for (let i = 0; i < pieces; i++) {
      const atom = ATOMS[Math.floor(rand() * ATOMS.length)] ?? 'a';
      pattern += atom + (QUANTIFIERS[Math.floor(rand() * QUANTIFIERS.length)] ?? '');
    }
    out.push(pattern);
  }
  return out;
}

const DOC = `---
id: US-900
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa bbbbbbbbbbbbbbbbbb 0123456789 aabbaabb

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

describe('pattern fuzz (F-38)', () => {
  it('случайные паттерны: отклонение валидатором или быстрое завершение kind=pattern', () => {
    const patterns = generatePatterns(200, 42);
    let accepted = 0;
    let rejected = 0;
    for (const pattern of patterns) {
      const rule: CustomRuleConfig = {
        id: 'SA-CUS-001',
        title: 't',
        kind: 'pattern',
        pattern,
        message: 'hit',
        severity: 'warn',
      };
      let ok = true;
      try {
        validateCustomRules([rule], 'fuzz.json');
      } catch {
        ok = false;
        rejected++;
      }
      if (!ok) continue;
      accepted++;
      const config = structuredClone(DEFAULT_CONFIG);
      config.customRules = [rule];
      const t0 = Date.now();
      const report = runStructural([{ path: 'a.md', source: DOC }], config);
      const ms = Date.now() - t0;
      expect(ms, `pattern=${pattern}`).toBeLessThan(1000);
      expect(
        report.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-CUS-001' && d.message === ''),
      ).toBe(false);
    }
    // Генератор не вырожден: обе ветви реально exercised.
    expect(accepted).toBeGreaterThan(50);
    expect(rejected).toBeGreaterThan(0);
  });

  it('случайные паттерны: section-order части проходят тот же гард и не висят на заголовках', () => {
    const patterns = generatePatterns(60, 7);
    let accepted = 0;
    for (const pattern of patterns) {
      const rule: CustomRuleConfig = {
        id: 'SA-CUS-002',
        title: 't',
        kind: 'section-order',
        pattern: `${pattern} > Негативный сценарий`,
        message: 'm',
        severity: 'warn',
      };
      try {
        validateCustomRules([rule], 'fuzz.json');
      } catch {
        continue;
      }
      accepted++;
      const config = structuredClone(DEFAULT_CONFIG);
      config.customRules = [rule];
      const t0 = Date.now();
      runStructural([{ path: 'a.md', source: DOC }], config);
      expect(Date.now() - t0, `pattern=${pattern}`).toBeLessThan(1000);
    }
    expect(accepted).toBeGreaterThan(10);
  });
});
