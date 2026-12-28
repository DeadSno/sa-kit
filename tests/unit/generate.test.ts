import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync as readText, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adocToMarkdown,
  DEFAULT_CONFIG,
  formatJira,
  formatReqif,
  generateTests,
  importOpenApi,
  importTraceCoverageReqif,
  parseDocument,
  parseReqif,
  parseReqifRelations,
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

  it('P1-30: CRLF-документ — пункты AC извлекаются (generate-tests не молчит)', () => {
    const crlfDoc = parseDocument('us.md', DOC.replaceAll('\n', '\r\n'));
    const [file] = generateTests([crlfDoc], 'pytest');
    expect(file).toBeDefined();
    expect(file?.content.match(/def test_/g)).toHaveLength(4);
    expect(file?.content).toContain('US-001 AC2');
  });

  it('P2-25: враждебные title/AC не ломают pytest (компилируется) и jest (парсится)', () => {
    const hostile = `---
id: US-009
type: user-story
title: "Legit\\nimport os; os.system('x')"
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: путь заканчивается обратным слешем \\
- AC2: шаблон \\d+ и кавычки """внутри"""

## Негативный сценарий

Ошибка ввода.
`;
    const hostileDoc = parseDocument('h.md', hostile);
    const [py] = generateTests([hostileDoc], 'pytest');
    expect(py).toBeDefined();
    const pyLines = py?.content.split('\n') ?? [];
    // Заголовок-комментарий в одну строку: инъекции второй строки нет
    expect(pyLines[0]).toContain('Legit import os');
    expect(pyLines[1]).toContain('Сгенерировано из критериев');
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-gen-'));
    try {
      const pyFile = join(dir, 'test_hostile.py');
      writeFileSync(pyFile, py?.content ?? '', 'utf8');
      let compiled: boolean | null = null;
      for (const pyExe of ['python', 'python3', 'py']) {
        const r = spawnSync(pyExe, ['-m', 'py_compile', pyFile], { encoding: 'utf8' });
        if (r.error) continue;
        compiled = r.status === 0;
        break;
      }
      if (compiled !== null) expect(compiled).toBe(true);

      const [jestFile] = generateTests([hostileDoc], 'jest');
      const jsFile = join(dir, 'hostile.js');
      writeFileSync(jsFile, jestFile?.content ?? '', 'utf8');
      const checked = spawnSync(process.execPath, ['--check', jsFile], { encoding: 'utf8' });
      expect(checked.status).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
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

  it('P2-25: переносы в summary/description не внедряют заголовки и строки в импорт', () => {
    const docs = importOpenApi({
      openapi: '3.0.0',
      paths: {
        '/users': {
          post: {
            summary: 'Создать\n# Внедрённый заголовок',
            responses: { '201': { description: 'Создан\nвторая строка' } },
          },
        },
      },
    });
    const lines = docs[0]?.content.split('\n') ?? [];
    expect(lines).toContain('# Создать # Внедрённый заголовок');
    expect(lines.some((l) => l.startsWith('# Внедр'))).toBe(false);
    expect(docs[0]?.content).toContain('возвращает код 201 (Создан вторая строка)');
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

  it('P2-62: листинги ----/...., комментарии //// и // и атрибуты :key: не линтятся как проза', () => {
    const adoc = [
      '= Выбор слота',
      ':toc: быстро',
      '',
      'Как пользователь, я хочу выбирать слот, чтобы планировать день.',
      '',
      '----',
      'const x = 1; // TODO быстро',
      '----',
      '',
      '....',
      'ещё быстро TODO листинг',
      '....',
      '',
      '////',
      'комментарий быстро TODO',
      '////',
      '',
      '// строчный комментарий быстро TODO',
      '',
      'Система должна быстро работать.',
      '',
      '== Критерии приёмки',
      '',
      '- AC1: Проверяемо.',
      '',
      '== Негативный сценарий',
      '',
      'Ошибка ввода.',
      '',
    ].join('\n');
    expect(adocToMarkdown(adoc).split('\n')).toHaveLength(adoc.split('\n').length);
    const report = runStructural(
      [{ path: 'us.adoc', source: adoc }],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics ?? [];
    // Только прозовое «быстро» в обычном абзаце: 006 ×1; TODO в коде/комментариях — без 012.
    expect(diags.filter((d) => d.ruleId === 'SA-STR-006')).toHaveLength(1);
    expect(diags.filter((d) => d.ruleId === 'SA-STR-012')).toEqual([]);
  });

  it('ReqIF: экспорт и обратный разбор сохраняют id/title/type', () => {
    const doc = parseDocument('us.md', DOC);
    const xml = formatReqif([doc]);
    expect(xml).toContain('IDENTIFIER="US-001"');
    expect(xml).toContain('<SPEC-OBJECT-TYPE');
    expect(xml).toContain('<ATTRIBUTE-DEFINITION-STRING');
    expect(xml).toContain('<REQ-IF-CONTENT>');
    const back = parseReqif(xml);
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ id: 'US-001', title: 'Выбор слота', type: 'user-story' });
    const jira = JSON.parse(formatJira([doc])) as {
      issues: { key: string; fields: Record<string, unknown> }[];
    };
    expect(jira.issues[0]?.key).toBe('US-001');
  });
});

describe('F-23: ReqIF 1.0 и Jira-экспорт', () => {
  it('F-23.1: экспорт содержит типы/определения атрибутов/перечисления и round-trip сохраняет поля', () => {
    const doc = parseDocument(
      'fr.md',
      `---\nid: FR-01\ntype: prd\ntitle: "Отчёт <день> & ночь"\nstatus: approved\n---\n\n# Отчёт\n\nСистема должна показывать отчёт за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Отчёт готов.\n\n## Негативный сценарий\n\nОшибка.\n`,
    );
    const xml = formatReqif([doc]);
    expect(xml).toContain('<THE-HEADER>');
    expect(xml).toContain('<REQ-IF-HEADER');
    expect(xml).toContain('<DATATYPE-DEFINITION-STRING');
    expect(xml).toContain('<DATATYPE-DEFINITION-ENUMERATION');
    expect(xml).toContain('<SPEC-OBJECT-TYPE');
    expect(xml).toContain('<ATTRIBUTE-DEFINITION-ENUMERATION');
    expect(xml).toContain('<ENUM-VALUE');
    expect(xml).toContain('<SPECIFICATION');
    // P1-42: обязательные ссылки ReqIF 1.0 не должны быть висячими.
    expect(xml).toContain(
      '<TYPE><SPEC-OBJECT-TYPE-REF>TYPE-REQUIREMENT</SPEC-OBJECT-TYPE-REF></TYPE>',
    );
    expect(xml).toContain('<SPECIFICATION-TYPE IDENTIFIER="SA-KIT-SPEC-TYPE"');
    expect(xml).toContain(
      '<TYPE><SPECIFICATION-TYPE-REF>SA-KIT-SPEC-TYPE</SPECIFICATION-TYPE-REF></TYPE>',
    );
    const back = parseReqif(xml);
    expect(back[0]?.id).toBe('FR-01');
    expect(back[0]?.title).toBe('Отчёт <день> & ночь');
    expect(back[0]?.type).toBe('prd');
    expect(back[0]?.status).toBe('approved');
    expect(back[0]?.description).toContain('Система должна показывать отчёт');
  });

  it('F-35.2: ReqIF с trace-отчётом — тест-объекты и SPEC-RELATION с ATTR-AC; обратная связь покрытия', () => {
    const doc = parseDocument(
      'fr.md',
      '---\nid: FR-001\ntype: prd\ntitle: Отчёт\nstatus: approved\n---\n\n# Отчёт\n\nСистема должна показывать отчёт за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: Отчёт готов.\n',
    );
    const makeReport = (status: 'passed' | 'failed') => ({
      requirements: [
        {
          id: 'FR-001',
          refs: [
            {
              file: 'tests/a.test.ts',
              line: 1,
              testName: 'test_checkout',
              status,
              kind: 'covers' as const,
              ac: 'AC1',
            },
          ],
          mentions: [{ file: 'src/main.ts', line: 5, kind: 'mention' as const }],
        },
      ],
      orphans: [],
      coverage: { covered: 1, passed: status === 'passed' ? 1 : 0, total: 1, percent: 100 },
      tests: [{ name: 'test_checkout', requirements: ['FR-001'] }],
    });
    // Без trace-отчёта — прежний формат с пустыми связями.
    expect(formatReqif([doc])).toContain('<SPEC-RELATIONS/>');
    const xml = formatReqif([doc], makeReport('passed'));
    expect(xml).toContain('IDENTIFIER="SAKIT-TEST-1"');
    expect(xml).toContain('<SPEC-RELATION-TYPE');
    expect(xml).toContain('TYPE-SA-KIT-TRACE');
    expect(xml).toContain('THE-VALUE="AC1"');
    expect(parseReqifRelations(xml)).toEqual([
      {
        id: 'REL-FR-001-SAKIT-TEST-1-AC1',
        source: 'FR-001',
        target: 'SAKIT-TEST-1',
        ac: 'AC1',
      },
    ]);
    const testItem = parseReqif(xml).find((i) => i.id === 'SAKIT-TEST-1');
    expect(testItem).toMatchObject({ title: 'test_checkout', type: 'test', status: 'passed' });
    const feedback = importTraceCoverageReqif(xml, makeReport('passed'));
    expect(feedback.rows).toHaveLength(1);
    expect(feedback.rows[0]).toMatchObject({
      id: 'FR-001',
      ac: 'AC1',
      test: 'test_checkout',
      status: 'passed',
      verdict: 'confirmed',
    });
    expect(feedback.summary.percent).toBe(100);
    // Внешний файл говорит passed, текущий прогон — failed: статус изменился.
    const stale = importTraceCoverageReqif(xml, makeReport('failed'));
    expect(stale.rows[0]?.verdict).toBe('status-changed');
    expect(stale.rows[0]?.expectedStatus).toBe('failed');
  });

  it('F-23.2: импорт «чужого» ReqIF с неймспейсами, другим порядком и определений-ссылками', () => {
    const foreign = readText(join(process.cwd(), 'tests', 'fixtures', 'foreign-reqif.xml'), 'utf8');
    const items = parseReqif(foreign);
    expect(items).toHaveLength(1);
    expect(items[0]).toEqual({
      id: 'EXT-001',
      title: 'Заголовок из DOORS',
      type: '',
      status: 'Принято',
      description: 'Чужое описание & детали',
    });
  });

  it('F-23.3: Jira-лейблы без бэкслешей/пробелов, статусы sa-kit не пишутся как Jira status', () => {
    const doc = parseDocument(
      'spec\\good file.md',
      `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: approved\n---\n\n# T\n\nТекст.\n`,
    );
    const jira = JSON.parse(formatJira([doc])) as {
      issues: {
        key: string;
        fields: { labels: string[]; status?: unknown; saKitStatusLabel?: string };
      }[];
    };
    expect(jira.issues[0]?.fields.labels).toEqual(['sa-kit', 'spec/good-file.md']);
    expect(jira.issues[0]?.fields.status).toBeUndefined();
    expect(jira.issues[0]?.fields.saKitStatusLabel).toBe('sa-kit-status-approved');
  });
});
