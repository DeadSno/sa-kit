import {
  DEFAULT_CONFIG,
  formatJira,
  formatReqif,
  generateTests,
  importOpenApi,
  parseDocument,
  parseReqif,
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

describe('AsciiDoc и ReqIF round-trip (F-13)', () => {
  it('adoc-документ литуется как markdown после конвертации заголовков', () => {
    const adoc = `= Выбор слота\n\nКак пользователь, я хочу выбирать слот, чтобы планировать день.\n\n== Критерии приёмки\n\n- AC1: Проверяемо.\n\n== Негативный сценарий\n\nОшибка ввода.\n`;
    const doc = parseDocument('us.adoc', adoc);
    expect(doc.headings.map((h) => h.depth)).toContain(1);
    expect(doc.headings.map((h) => h.depth)).toContain(2);
    const report = runStructural(
      [{ path: 'us.adoc', source: adoc }],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-007');
    expect(ids).not.toContain('SA-STR-008');
  });

  it('ReqIF: экспорт и обратный разбор сохраняют id/title/type', () => {
    const doc = parseDocument('us.md', DOC);
    const xml = formatReqif([doc]);
    expect(xml).toContain('<SPEC-OBJECT IDENTIFIER="US-001">');
    const back = parseReqif(xml);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: 'US-001', title: 'Выбор слота', type: 'user-story' });
    const jira = JSON.parse(formatJira([doc])) as { issues: { key: string }[] };
    expect(jira.issues[0]?.key).toBe('US-001');
  });
});
