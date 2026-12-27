import {
  DEFAULT_CONFIG,
  generateTests,
  importOpenApi,
  parseDocument,
  runStructural,
} from '../../src/core/index.js';

const DOC = `---
id: US-001
type: user-story
title: Выбор слота
status: draft
---

# Выбор слота

Как пользователь, я хочу выбирать слот, чтобы планировать день.

## Критерии приёмки

- AC1: Показываются только свободные слоты.
- AC2: Слот бронируется за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

describe('generateTests (F-10)', () => {
  const doc = parseDocument('us.md', DOC);

  it('pytest: позитивные и негативные кейсы с трассируемым ID', () => {
    const [file] = generateTests([doc], 'pytest');
    expect(file?.file).toBe('test_us_001.py');
    expect(file?.content).toContain('def test_us_001_ac1():');
    expect(file?.content).toContain('US-001 AC1');
    expect(file?.content).toContain('def test_us_001_ac2_negative():');
  });

  it('jest: describe/it с ID требований', () => {
    const [file] = generateTests([doc], 'jest');
    expect(file?.file).toBe('us_001.test.ts');
    expect(file?.content).toContain("describe('US-001");
    expect(file?.content).toContain("it('US-001 AC1:");
  });
});

describe('importOpenApi (F-12)', () => {
  const spec = {
    openapi: '3.0.0',
    paths: {
      '/users': {
        post: {
          summary: 'Создать пользователя',
          responses: {
            '201': { description: 'Создан' },
            '400': { description: 'Невалидный ввод' },
          },
        },
        get: {
          responses: { '200': { description: 'Список' } },
        },
      },
    },
  };

  it('операции становятся use-case с AC по 2xx и негативом по ошибкам', () => {
    const docs = importOpenApi(spec);
    expect(docs.map((d) => d.file)).toEqual(['UC-USE-01.md', 'UC-USE-02.md']);
    // METHOD_ORDER: get раньше post — docs[1] это POST с 201/400.
    expect(docs[1]?.content).toContain('код 201');
    expect(docs[1]?.content).toContain('код 400');
    expect(docs[1]?.content).toContain('type: use-case');
  });

  it('сгенерированные документы проходят структурный линтер без ошибок', () => {
    const docs = importOpenApi(spec);
    const report = runStructural(
      docs.map((d) => ({ path: d.file, source: d.content })),
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.errors).toBe(0);
  });

  it('не-OpenAPI отклоняется', () => {
    expect(() => importOpenApi({ hello: 'world' })).toThrow(/paths/);
  });
});
