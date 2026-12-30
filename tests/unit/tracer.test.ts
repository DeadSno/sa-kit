import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildXlsxWorkbook,
  extractXlsxRows,
  parseDocument,
  type TraceReport,
} from '../../src/core/index.js';
import {
  buildAcMatrix,
  findCodeReferences,
  findCodeReferencesDetailed,
  formatTraceCsv,
  formatTraceHtml,
  formatTraceXlsx,
  importTraceCoverageXlsx,
  parseJUnitXml,
  traceExportRows,
  traceRequirements,
} from '../../src/core/tracer/index.js';

describe('traceRequirements', () => {
  it('находит ID в коде, непокрытые требования и orphan-ID', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'auth.ts'), '// covers US-001\n// see also US-999\n', 'utf8');
    writeFileSync(join(root, 'notes.txt'), 'US-002 в текстовом файле не считается\n', 'utf8');

    const report = await traceRequirements({ rootDir: root, requirementIds: ['US-001', 'US-002'] });

    // F-30.5: комментарий в продакшн-файле — mention, не покрытие.
    const us001 = report.requirements.find((r) => r.id === 'US-001');
    expect(us001?.refs).toHaveLength(0);
    expect(us001?.mentions).toHaveLength(1);
    expect(report.requirements.find((r) => r.id === 'US-002')?.refs).toHaveLength(0);
    expect(report.orphans.map((o) => o.id)).toEqual(['US-999']);
    expect(report.coverage).toEqual({ covered: 0, passed: 0, total: 2, percent: 0 });
  });

  it('v2: pytest и JS-имена тестов попадают в refs и матрицу tests[]', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace2-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(
      join(root, 'tests', 'test_checkout.py'),
      'def test_checkout_happy_path():\n    # covers US-001\n    assert True\n',
      'utf8',
    );
    writeFileSync(
      join(root, 'tests', 'cart.test.ts'),
      "it('US-002: removes empty item', () => { expect(true).toBe(true); });\n",
      'utf8',
    );

    const report = await traceRequirements({ rootDir: root, requirementIds: ['US-001', 'US-002'] });

    expect(report.requirements.find((r) => r.id === 'US-001')?.refs[0]?.testName).toBe(
      'test_checkout_happy_path',
    );
    expect(report.requirements.find((r) => r.id === 'US-002')?.refs[0]?.testName).toBe(
      'US-002: removes empty item',
    );
    expect(report.tests).toContainEqual({
      name: 'test_checkout_happy_path',
      requirements: ['US-001'],
    });
    expect(report.coverage.percent).toBe(100);
  });

  it('v2: TC-документ учитывается только с includeDocs; шапка — mentions, не покрытие (F-30.5)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace3-'));
    mkdirSync(join(root, 'docs'), { recursive: true });
    writeFileSync(
      join(root, 'docs', 'test-cases.md'),
      [
        '# Тест-кейсы: UC-OP-01 Покупка билета',
        '',
        '| Связанные требования | FR-01, FR-02 |',
        '',
        '### TC-001 — Успешная покупка',
        '',
        '- **ID**: TC-001',
        '',
        '### TC-002 — Возврат',
        '',
        '- **ID**: TC-002',
        '',
      ].join('\n'),
      'utf8',
    );

    writeFileSync(join(root, 'docs', 'notes.md'), '# Заметки\n\nFR-01 упомянут в прозе.\n', 'utf8');

    const withoutDocs = await traceRequirements({
      rootDir: root,
      requirementIds: ['FR-01', 'UC-OP-01'],
    });
    expect(withoutDocs.coverage.percent).toBe(0);

    const withDocs = await traceRequirements({
      rootDir: root,
      requirementIds: ['FR-01', 'UC-OP-01'],
      includeDocs: true,
    });
    // F-30.5: FR-01/UC-OP-01 упомянуты только в шапке тест-документа — mentions, не покрытие.
    expect(withDocs.coverage.percent).toBe(0);
    const fr01 = withDocs.requirements.find((r) => r.id === 'FR-01');
    expect(fr01?.refs).toEqual([]);
    expect(fr01?.mentions.length).toBeGreaterThan(0);
    expect(withDocs.orphans.map((o) => o.id)).toEqual(['FR-02']);
  });

  it('P2-55: TC-секция с доменным суффиксом (TC-API-01) учитывается в include-docs', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-tcapi-'));
    mkdirSync(join(root, 'docs'), { recursive: true });
    try {
      writeFileSync(
        join(root, 'docs', 'api-tests.md'),
        '# API тесты\n\n## TC-API-01 — Логин\n\nПроверяет US-001.\n\n## TC-02 — Профиль\n\nПроверяет US-002.\n',
        'utf8',
      );
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
        includeDocs: true,
      });
      expect(report.requirements.find((r) => r.id === 'US-001')?.refs[0]?.testName).toBe(
        'TC-API-01',
      );
      expect(report.requirements.find((r) => r.id === 'US-002')?.refs[0]?.testName).toBe('TC-02');
      expect(report.coverage.percent).toBe(100);
      expect(report.orphans).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('JUnit XML: parseJUnitXml + trace из отчёта прогона', async () => {
    const xml = readFileSync(join(process.cwd(), 'tests', 'fixtures', 'junit-results.xml'), 'utf8');
    const cases = parseJUnitXml(xml);
    expect(cases).toHaveLength(2);
    expect(cases[0]?.testName).toBe('test_checkout.test_checkout_happy_path');
    expect(cases[0]?.text).toContain('US-001');

    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-junit-'));
    writeFileSync(join(root, 'results.xml'), xml, 'utf8');
    const report = await traceRequirements({
      rootDir: root,
      requirementIds: ['US-001', 'US-002', 'US-003'],
      junitFiles: [join(root, 'results.xml')],
    });
    expect(report.requirements.find((r) => r.id === 'US-001')?.refs[0]?.testName).toBe(
      'test_checkout.test_checkout_happy_path',
    );
    expect(report.requirements.find((r) => r.id === 'US-002')?.refs[0]?.file).toBe('results.xml');
    // P2-54: второй кейс фикстуры — failure: покрыт, но не пройден.
    expect(report.requirements.find((r) => r.id === 'US-002')?.refs[0]?.status).toBe('failed');
    expect(report.coverage).toEqual({ covered: 2, passed: 1, total: 3, percent: 67 });
    expect(report.tests.map((t) => t.name)).toContain(
      'test_checkout.test_checkout_rejects_empty_cart',
    );
  });

  it('P2-110: parseJUnitXml — номера строк после многострочных тел/CDATA (инкрементный подсчёт)', () => {
    const xml = [
      '<testsuites>',
      '<testcase classname="T" name="a">line<br/>more</testcase>',
      '<testcase classname="T" name="b"><![CDATA[x',
      'y]]></testcase>',
      '<testcase classname="T" name="c"/>',
      '</testsuites>',
    ].join('\n');
    const cases = parseJUnitXml(xml);
    expect(cases.map((c) => c.line)).toEqual([2, 3, 5]);
    expect(cases.map((c) => c.testName)).toEqual(['T.a', 'T.b', 'T.c']);
  });

  it('P2-54: skipped не покрывает, failed/error покрывают без passed, статусы в refs', async () => {
    const xml = `<testsuites><testsuite name="s" tests="4">
      <testcase classname="T" name="t_skip"><skipped message="off"/></testcase>
      <testcase classname="T" name="t_fail"><failure>US-002 broken</failure></testcase>
      <testcase classname="T" name="t_err"><error>US-003 boom</error></testcase>
      <testcase classname="T" name="t_ok"><system-out>US-004 fine</system-out></testcase>
      <testcase classname="T" name="t_skip_name"><skipped/>covers US-005 manually</testcase>
    </testsuite></testsuites>`;
    const cases = parseJUnitXml(xml);
    expect(cases.map((c) => c.status)).toEqual(['skipped', 'failed', 'error', 'passed', 'skipped']);

    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-junit-status-'));
    writeFileSync(join(root, 'results.xml'), xml, 'utf8');
    try {
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-002', 'US-003', 'US-004', 'US-005'],
        junitFiles: [join(root, 'results.xml')],
      });
      const byId = (id: string) => report.requirements.find((r) => r.id === id);
      // US-005 упомянут только в skipped-кейсе → ссылки есть, покрытия нет.
      expect(byId('US-005')?.refs[0]?.status).toBe('skipped');
      expect(byId('US-002')?.refs[0]?.status).toBe('failed');
      expect(report.coverage).toEqual({ covered: 3, passed: 1, total: 4, percent: 75 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-14.1/14.2: currentTest сбрасывается по деденту/скобке, поддерживаются test.skip и it.each', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-reset-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(
      join(root, 'tests', 'suite.test.ts'),
      [
        "it('test A', () => {",
        '    // US-001',
        '});',
        "test.skip('test B', () => {",
        '    // US-002',
        '});',
        "it.each([1, 2])('test C %i', (n) => {",
        '    // US-003',
        '});',
        "describe('outer', () => {",
        "  it('test D', () => {",
        '    // US-004',
        '  });',
        '  // US-005 вне теста (после дедента)',
        '});',
        '',
      ].join('\n'),
      'utf8',
    );
    const report = await traceRequirements({
      rootDir: root,
      requirementIds: ['US-001', 'US-002', 'US-003', 'US-004', 'US-005'],
    });
    const names = (id: string) =>
      report.requirements.find((r) => r.id === id)?.refs.map((r) => r.testName) ?? [];
    expect(names('US-001')).toEqual(['test A']);
    expect(names('US-002')).toEqual(['test B']);
    expect(names('US-003')).toEqual(['test C %i']);
    expect(names('US-004')).toEqual(['test D']);
    expect(names('US-005')).toEqual([undefined]);
  });

  it('P1-14.3: TC-токены в коде не попадают в orphans', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-tc-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(join(root, 'tests', 'a.test.ts'), '// TC-042 covers US-001\n', 'utf8');
    const report = await traceRequirements({ rootDir: root, requirementIds: ['US-001'] });
    expect(report.orphans).toEqual([]);
    expect(report.coverage.percent).toBe(100);
  });

  it('P1-14.4: JUnit с одинарными кавычками, > внутри значений и XML-entities', () => {
    const xml = `<testsuite>
      <testcase name='US-001 &amp; &quot;quoted&quot;' classname='suite&gt;login'>
        <failure message='expected &lt;ok&gt;' />
      </testcase>
    </testsuite>`;
    const cases = parseJUnitXml(xml);
    expect(cases).toHaveLength(1);
    expect(cases[0]?.testName).toBe('suite>login.US-001 & "quoted"');
    expect(cases[0]?.text).toContain('expected <ok>');
  });

  it('P1-29: CDATA сохраняется, message на самом testcase, битые сущности — U+FFFD', () => {
    const xml = `<testsuite>
      <testcase name="t1" classname="c"><failure><![CDATA[US-002 regression <not-a-tag>]]></failure></testcase>
      <testcase name="t2" message="US-003 failed"/>
      <testcase name="t3 &#x110000; &#999999999;" message="ok"/>
    </testsuite>`;
    let cases: ReturnType<typeof parseJUnitXml> = [];
    expect(() => {
      cases = parseJUnitXml(xml);
    }).not.toThrow();
    expect(cases).toHaveLength(3);
    expect(cases[0]?.text).toContain('US-002');
    expect(cases[1]?.text).toContain('US-003');
    expect(cases[2]?.testName).toContain('�');
  });

  it('P1-29.4: JUnit-файл больше лимита — понятная ошибка, а не молчаливое чтение', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-big-'));
    try {
      const big = join(root, 'results.xml');
      writeFileSync(big, `<!--${'x'.repeat(10_000_001)}-->`, 'utf8');
      await expect(
        traceRequirements({
          rootDir: root,
          requirementIds: ['US-001'],
          junitFiles: [big],
        }),
      ).rejects.toThrow(/превышает лимит/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-09: адаптеры Rust/Kotlin/PHP/Cucumber и pytest-маркер', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-adapters-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(
      join(root, 'src', 'lib.rs'),
      '#[test]\nfn checkout_us_001() {\n    // US-001\n}\n#[test]\nfn other() {}\n',
      'utf8',
    );
    writeFileSync(
      join(root, 'src', 'Checkout.kt'),
      '@Test\nfun checkout_us_002() {\n    // US-002\n}\n',
      'utf8',
    );
    writeFileSync(
      join(root, 'src', 'CheckoutTest.php'),
      '<?php\n/** @test */\npublic function testCheckoutUs003() {\n    // US-003\n}\n',
      'utf8',
    );
    writeFileSync(
      join(root, 'src', 'checkout.feature'),
      'Feature: Оплата\n\n  Scenario: Оплата заказа US-004\n    Given покупатель\n',
      'utf8',
    );
    writeFileSync(
      join(root, 'tests', 'test_marked.py'),
      'import pytest\n\n@pytest.mark.requirement("US-005")\ndef test_checkout_marked():\n    # тело без ID\n    assert True\n',
      'utf8',
    );
    const report = await traceRequirements({
      rootDir: root,
      requirementIds: ['US-001', 'US-002', 'US-003', 'US-004', 'US-005'],
    });
    const names = (id: string) =>
      report.requirements.find((r) => r.id === id)?.refs.map((r) => r.testName) ?? [];
    expect(names('US-001')).toContain('checkout_us_001');
    expect(names('US-002')).toContain('checkout_us_002');
    expect(names('US-003')).toContain('testCheckoutUs003');
    expect(names('US-004')[0]).toContain('Оплата заказа');
    expect(report.requirements.find((r) => r.id === 'US-005')?.refs.length).toBeGreaterThan(0);
    expect(report.coverage.percent).toBe(100);
  });

  it('F-30.3: buildAcMatrix сопоставляет AC-пункты с покрывающими тестами; formatTraceCsv', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-acmatrix-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    try {
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// covers US-001.AC1\n');
      const source =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n- AC2: за 3 с.\n';
      writeFileSync(join(root, 'tests', 'doc.md'), source, 'utf8');
      const report = await traceRequirements({ rootDir: root, requirementIds: ['US-001'] });
      const doc = parseDocument('tests/doc.md', source);
      const matrix = buildAcMatrix(report, [doc]);
      expect(matrix).toEqual([
        { id: 'US-001', ac: 'AC1', coveredBy: ['tests/a.test.ts:1'], covered: true },
        { id: 'US-001', ac: 'AC2', coveredBy: [], covered: false },
      ]);
      const csv = formatTraceCsv(report);
      expect(csv.split('\n')[0]).toBe('id,covered,passed,refs,mentions');
      expect(csv).toContain('US-001,1,1,tests/a.test.ts:1,');
      const html = formatTraceHtml(report, matrix);
      expect(html).toContain('Покрытие: 100%');
      expect(html).toContain('US-001.AC1');
      expect(html).toContain('US-001.AC2');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-101: formatTraceCsv нейтрализует формульные ячейки (=,+,-,@ в начале)', () => {
    const report: TraceReport = {
      requirements: [
        {
          id: 'FR-001',
          refs: [{ file: '=2+5.md', line: 1, status: 'passed' }],
          mentions: [{ file: '@cmd.md', line: 2 }],
        },
        {
          id: '=evil',
          refs: [{ file: 'tests/a.test.ts', line: 3 }],
          mentions: [],
        },
      ],
      orphans: [],
      coverage: { covered: 2, passed: 2, total: 2, percent: 100 },
      tests: [],
    };
    const csv = formatTraceCsv(report);
    expect(csv).toContain("FR-001,1,1,'=2+5.md:1[passed],'@cmd.md:2");
    expect(csv).toContain("'=evil,1,1,tests/a.test.ts:3,");
    expect(csv).not.toContain(',=2+5');
    expect(csv).not.toContain(',@cmd');
  });

  it('F-35.2: formatTraceXlsx — round-trip через extractXlsxRows (Trace/ACxTC/Summary)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-xlsx-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    try {
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// covers US-001.AC1\n', 'utf8');
      const source =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n- AC2: за 3 с.\n';
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
      });
      const matrix = buildAcMatrix(report, [parseDocument('tests/doc.md', source)]);
      const buf = formatTraceXlsx(report, matrix);
      expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
      const rows = extractXlsxRows(buf);
      const traceRows = rows.filter((r) => r.sheet === 'Trace');
      expect(traceRows[0]?.cells.join(',')).toBe('id,ac,test,file,line,status,kind,covered,passed');
      const us1 = traceRows.find((r) => r.cells[0] === 'US-001');
      expect(us1?.cells).toContain('tests/a.test.ts');
      expect(us1?.cells[7]).toBe('1');
      const us2 = traceRows.find((r) => r.cells[0] === 'US-002');
      expect(us2?.cells[7]).toBe('0');
      expect(traceExportRows(report).some((r) => r.id === 'US-002' && r.covered === 0)).toBe(true);
      const acRows = rows.filter((r) => r.sheet === 'ACxTC');
      expect(
        acRows.some((r) => r.cells[0] === 'US-001' && r.cells[1] === 'AC1' && r.cells[2] === '1'),
      ).toBe(true);
      const summary = rows.filter((r) => r.sheet === 'Summary');
      expect(summary.some((r) => r.cells[0] === 'percent' && r.cells[1] === '50')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.2: обратная связь покрытия XLSX — confirmed/status-changed/missing/unknown-requirement', () => {
    const report: TraceReport = {
      requirements: [
        {
          id: 'FR-001',
          refs: [
            {
              file: 'tests/a.test.ts',
              line: 1,
              testName: 'test_a',
              status: 'failed',
              kind: 'covers',
              ac: 'AC1',
            },
          ],
          mentions: [],
        },
        {
          id: 'FR-002',
          refs: [],
          mentions: [{ file: 'src/main.ts', line: 3, kind: 'mention' }],
        },
      ],
      orphans: [],
      coverage: { covered: 1, passed: 0, total: 2, percent: 50 },
      tests: [{ name: 'test_a', requirements: ['FR-001'] }],
    };
    const external = buildXlsxWorkbook([
      {
        name: 'Trace',
        rows: [
          ['id', 'ac', 'test', 'file', 'line', 'status', 'kind', 'covered', 'passed'],
          ['FR-001', 'AC1', 'test_a', 'tests/a.test.ts', 1, 'passed', 'covers', 1, 1],
          ['FR-001', 'AC2', 'test_a', 'tests/a.test.ts', 1, 'passed', 'covers', 1, 1],
          ['FR-002', '', 'tests/ghost.ts', 'tests/ghost.ts', 1, 'passed', 'covers', 1, 1],
          ['FR-099', '', 'test_a', 'tests/a.test.ts', 1, 'passed', 'covers', 1, 1],
          ['fr-001', '', '', '', 0, '', 'covers', 1, 1],
        ],
      },
    ]);
    const feedback = importTraceCoverageXlsx(external, report);
    expect(feedback.rows.map((r) => r.verdict)).toEqual([
      'status-changed',
      'missing',
      'missing',
      'unknown-requirement',
      'confirmed',
    ]);
    expect(feedback.rows[0]?.expectedStatus).toBe('failed');
    expect(feedback.rows[4]?.id).toBe('FR-001');
    expect(feedback.summary).toMatchObject({
      confirmed: 1,
      statusChanged: 1,
      missing: 2,
      unknownRequirement: 1,
      confirmedRequirements: 1,
      notConfirmed: 1,
      percent: 50,
    });
    expect(() => importTraceCoverageXlsx(Buffer.from('not a zip'), report)).toThrow(
      /Не читается XLSX обратной связи покрытия/,
    );
  });

  it('F-30.5: токен с .ACn сохраняет ac-тег; продакшн-строка — mention, тест-файл — covers', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-ac-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    try {
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// covers US-001.AC2\n');
      writeFileSync(join(root, 'src', 'main.ts'), 'const s = "US-002";\n');
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
      });
      const r1 = report.requirements.find((r) => r.id === 'US-001');
      expect(r1?.refs[0]?.ac).toBe('AC2');
      expect(r1?.refs[0]?.kind).toBe('covers');
      const r2 = report.requirements.find((r) => r.id === 'US-002');
      expect(r2?.refs).toEqual([]);
      expect(r2?.mentions).toHaveLength(1);
      expect(report.coverage).toEqual({ covered: 1, passed: 1, total: 2, percent: 50 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-68: strict-режим отделяет комментарий в тесте от явной аннотации @covers', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-strict-'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    try {
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// comment mentioning US-001\n');
      writeFileSync(
        join(root, 'tests', 'b.test.ts'),
        '/** @covers US-002.AC1 */\nit("ok", () => {});\n',
      );
      writeFileSync(join(root, 'tests', 'c.test.ts'), '@pytest.mark.covers("US-003")\n');
      const legacy = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002', 'US-003'],
      });
      expect(legacy.coverage.percent).toBe(100);
      const strict = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002', 'US-003'],
        strict: true,
      });
      expect(strict.requirements.find((r) => r.id === 'US-001')?.refs).toEqual([]);
      expect(strict.requirements.find((r) => r.id === 'US-001')?.mentions).toHaveLength(1);
      const r2 = strict.requirements.find((r) => r.id === 'US-002');
      expect(r2?.refs[0]?.ac).toBe('AC1');
      expect(strict.requirements.find((r) => r.id === 'US-003')?.refs).toHaveLength(1);
      expect(strict.coverage).toEqual({ covered: 2, passed: 2, total: 3, percent: 67 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-68: strict-режим TC-документа требует verifies: во frontmatter', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-strict-md-'));
    try {
      writeFileSync(
        join(root, 'tc.md'),
        '---\nid: TC-001\ntype: prd\ntitle: TC\nstatus: draft\nrelations:\n  - verifies: US-001\n---\n\n# TC-001\n\n## TC-001\n\nПроверяет US-002.\n',
        'utf8',
      );
      const strict = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
        includeDocs: true,
        strict: true,
      });
      expect(strict.requirements.find((r) => r.id === 'US-001')?.refs).toHaveLength(1);
      expect(strict.requirements.find((r) => r.id === 'US-002')?.refs).toEqual([]);
      expect(strict.requirements.find((r) => r.id === 'US-002')?.mentions.length).toBeGreaterThan(
        0,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-67.1: vendor/build игнорируются по умолчанию; config.exclude пробрасывается в trace', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-ignore-'));
    mkdirSync(join(root, 'vendor'), { recursive: true });
    mkdirSync(join(root, 'build'), { recursive: true });
    mkdirSync(join(root, 'src'), { recursive: true });
    try {
      writeFileSync(join(root, 'vendor', 'v.ts'), '// US-001\n');
      writeFileSync(join(root, 'build', 'b.ts'), '// US-001\n');
      mkdirSync(join(root, 'tests'), { recursive: true });
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// US-002\n');
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
      });
      expect(report.requirements.find((r) => r.id === 'US-001')?.refs).toEqual([]);
      expect(report.requirements.find((r) => r.id === 'US-002')?.refs.length).toBeGreaterThan(0);

      const excluded = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-002'],
        exclude: ['tests/**'],
      });
      expect(excluded.requirements.find((r) => r.id === 'US-002')?.refs).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-58: файл кода >1 МБ не читается и присутствует в skippedLarge; ровно на границе — читается', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-skip-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    try {
      const bigContent = `// US-001\n${'x'.repeat(1_000_001)}`;
      writeFileSync(join(root, 'src', 'big.test.ts'), bigContent, 'utf8');
      // Файл ровно 1_000_000 байт: "// US-002\n" + padding.
      const head = '// US-002\n';
      writeFileSync(
        join(root, 'src', 'edge.test.ts'),
        head + 'y'.repeat(1_000_000 - head.length),
        'utf8',
      );
      const report = await traceRequirements({
        rootDir: root,
        requirementIds: ['US-001', 'US-002'],
      });
      expect(report.skippedLarge).toEqual([
        { path: 'src/big.test.ts', size: Buffer.byteLength(bigContent, 'utf8') },
      ]);
      // Большой файл не дал покрытия US-001; граничный — дал US-002.
      expect(report.requirements.find((r) => r.id === 'US-001')?.refs).toEqual([]);
      expect(report.requirements.find((r) => r.id === 'US-002')?.refs.length).toBeGreaterThan(0);

      const detailed = await findCodeReferencesDetailed(root, 'US-001');
      expect(detailed.refs).toEqual([]);
      expect(detailed.skippedLarge.map((f) => f.path)).toEqual(['src/big.test.ts']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-10: findCodeReferences возвращает точные позиции токенов в коде', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-code-refs-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.test.ts'), 'const x = US-001.AC1;\n', 'utf8');
    const refs = await findCodeReferences(root, 'US-001');
    expect(refs).toEqual([
      { file: 'src/a.test.ts', line: 0, character: 10, endCharacter: 20, token: 'US-001.AC1' },
    ]);
  });
});
