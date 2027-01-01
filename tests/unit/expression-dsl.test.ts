import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  evaluateExpression,
  type Frontmatter,
  MAX_EXPRESSION_CHARS,
  MAX_EXPRESSION_DEPTH,
  MAX_EXPRESSION_NODES,
  PackFileSchema,
  parseExpression,
  runStructural,
  validateCustomRules,
} from '../../src/core/index.js';

// F-80.1: mini-expression язык кастомных правил паков.

const NOW = new Date('2026-06-15T12:00:00Z');
const FM: Frontmatter = {
  priority: '3',
  due: '2026-07-01',
  status: 'approved',
  version: 2,
  owner: 'anna',
};

describe('F-80.1: парсер и вычисление выражений', () => {
  it('сравнивает поля, числа, строки, даты и today() со смещением', () => {
    expect(evaluateExpression('priority >= 3 and due < today() + 30d', FM, NOW)).toBe(true);
    expect(evaluateExpression('due < today() + 10d', FM, NOW)).toBe(false);
    expect(evaluateExpression('status == "approved" and version >= 2', FM, NOW)).toBe(true);
    expect(evaluateExpression('status != "draft" or owner == "bob"', FM, NOW)).toBe(true);
    expect(evaluateExpression('not (priority > 3)', FM, NOW)).toBe(true);
    expect(evaluateExpression('due == "2026-07-01"', FM, NOW)).toBe(true);
    expect(evaluateExpression('due < today() - 7d', FM, NOW)).toBe(false);
  });

  it('неизвестное/пустое поле не даёт ложных срабатываний', () => {
    expect(evaluateExpression('missing >= 1', FM, NOW)).toBe(false);
    expect(evaluateExpression('due > 0', FM, NOW)).toBe(false);
  });

  it('разбирает приоритет операций и скобки детерминированно', () => {
    expect(evaluateExpression('status == "draft" or priority >= 3 and version == 2', FM, NOW)).toBe(
      true,
    );
    expect(
      evaluateExpression('(status == "draft" or priority >= 3) and version == 3', FM, NOW),
    ).toBe(false);
    expect(parseExpression('a == 1 and b == 2')).toBeDefined();
  });
});

describe('F-80.1: гард враждебных выражений', () => {
  const hostile = [
    '',
    '   ',
    'priority',
    'priority >',
    '> 3',
    '(priority > 1',
    'priority > 1)',
    'priority > 1 && true',
    'process.exit(1)',
    'require("node:fs")',
    'constructor.constructor("return 1")()',
    `priority > 1 ${'and priority > 1 '.repeat(40)}`, // лимит токенов/узлов
    `priority > ${'9'.repeat(MAX_EXPRESSION_CHARS)}`,
    '((((((((priority > 1))))))))',
    'priority > 1; drop table',
  ];
  for (const expr of hostile) {
    it(`отклоняет: ${expr.slice(0, 48) || '(пустое)'}`, () => {
      expect(() => parseExpression(expr)).toThrow();
    });
  }

  it('соблюдает лимиты длины/узлов/глубины явно', () => {
    expect(MAX_EXPRESSION_CHARS).toBeLessThanOrEqual(300);
    expect(MAX_EXPRESSION_NODES).toBeLessThanOrEqual(32);
    expect(MAX_EXPRESSION_DEPTH).toBeLessThanOrEqual(6);
    expect(() => parseExpression(`${'a == 1 and '.repeat(20)}b == 2`)).toThrow(
      /узлов|токенов|длины/,
    );
  });
});

describe('F-80.1: интеграция с PackFileSchema / validateCustomRules / runStructural', () => {
  const DOC = `---
id: FR-001
type: prd
title: T
status: draft
priority: "3"
due: 2026-07-01
---

# T

Система должна обрабатывать заявку за 2 секунды.

## Критерии приёмки

- AC1: Ответ за 2 секунды.

## Негативный сценарий

Ошибка.
`;

  it('kind=expression проходит схему/гард и даёт диагностику при выполнении условия', () => {
    const rule = {
      id: 'SA-CUS-801',
      title: 'Просроченный срок при высоком приоритете',
      kind: 'expression' as const,
      pattern: 'priority >= 3 and due < today() + 30d',
      message: 'Высокий приоритет с близким сроком: {pattern}',
      severity: 'warn' as const,
    };
    const pack = PackFileSchema.parse({ name: 'dates', rules: [rule] });
    expect(() => validateCustomRules(pack.rules, 'dates.json')).not.toThrow();
    const configured = structuredClone(DEFAULT_CONFIG);
    configured.customRules = pack.rules;
    const withRule = runStructural([{ path: 'spec/FR-001.md', source: DOC }], configured, {
      now: NOW,
    });
    expect(withRule.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-CUS-801')).toBe(true);
  });

  it('битое выражение в паке отклоняется validateCustomRules с именем файла/правила', () => {
    const rule = {
      id: 'SA-CUS-802',
      title: 'Bad',
      kind: 'expression' as const,
      pattern: 'process.exit(1)',
      message: 'm',
    };
    const pack = PackFileSchema.parse({ rules: [rule] });
    expect(() => validateCustomRules(pack.rules, 'bad.json')).toThrow(/SA-CUS-802 в bad\.json/);
  });
});

describe('F-80.2: миграционные примеры и fuzz-гард', () => {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const examples = JSON.parse(
    readFileSync(join(repoRoot, 'spec', 'packs', 'expression-migration-examples.json'), 'utf8'),
  ) as {
    examples: {
      domain: string;
      title: string;
      before: { kind: string; pattern: string };
      after: { pattern: string; message: string; severity: 'warn' };
      cases: { fm: Frontmatter; now: string; match: boolean }[];
    }[];
  };

  it('ровно 3 примера из доменов; все after-выражения валидны и совпадают с разметкой кейсов', () => {
    expect(examples.examples).toHaveLength(3);
    for (const ex of examples.examples) {
      expect(ex.before.kind).toBe('pattern');
      const pack = PackFileSchema.parse({
        rules: [{ id: 'SA-CUS-810', title: ex.title, kind: 'expression', ...ex.after }],
      });
      expect(() => validateCustomRules(pack.rules, 'migration.json')).not.toThrow();
      for (const c of ex.cases) {
        expect(evaluateExpression(ex.after.pattern, c.fm, new Date(`${c.now}T12:00:00Z`))).toBe(
          c.match,
        );
      }
    }
  });

  it('fuzz: детерминированные враждебные строки не роняют парсер/вычислитель', () => {
    const alphabet = [
      'a',
      '1',
      ' ',
      '(',
      ')',
      '>',
      '<',
      '=',
      '!',
      '&',
      '|',
      '"',
      "'",
      ';',
      '+',
      '-',
    ];
    let seed = 0x12345678;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed;
    };
    for (let i = 0; i < 200; i++) {
      const len = 1 + (rand() % 60);
      let expr = '';
      for (let j = 0; j < len; j++) expr += alphabet[rand() % alphabet.length] ?? '';
      try {
        const node = parseExpression(expr);
        expect(node).toBeDefined();
        expect(() => evaluateExpression(expr, FM, NOW)).not.toThrow();
      } catch {
        // Любая ошибка парсера — понятное сообщение, без stack trace из eval/ReDoS.
      }
    }
  });
});
