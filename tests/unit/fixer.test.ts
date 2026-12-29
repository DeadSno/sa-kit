import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applySemanticReplacements,
  applySuggestionRangeFixes,
  atomicWriteTextFileSync,
  minimalTextEdit,
  planFixes,
  planQuickFixForDiagnostic,
} from '../../src/core/fixer/index.js';
import { applySaKitPreset, DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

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

describe('atomicWriteTextFileSync (P2-33)', () => {
  it('перезаписывает атомарно и не оставляет tmp при успехе и ошибке', () => {
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-atomic-'));
    const target = join(dir, 'a.md');
    writeFileSync(target, 'старое содержимое', 'utf8');
    atomicWriteTextFileSync(target, 'новое содержимое');
    expect(readFileSync(target, 'utf8')).toBe('новое содержимое');
    expect(readdirSync(dir)).toEqual(['a.md']);
    expect(() => atomicWriteTextFileSync(join(dir, 'нет-такого', 'b.md'), 'x')).toThrow();
    expect(readdirSync(dir)).toEqual(['a.md']);
    expect(readFileSync(target, 'utf8')).toBe('новое содержимое');
  });
});

describe('minimalTextEdit (F-07.5)', () => {
  const apply = (oldText: string, e: ReturnType<typeof minimalTextEdit>): string => {
    const lines = oldText.split('\n');
    const before = lines.slice(0, e.startLine);
    const midLine = lines[e.startLine] ?? '';
    const endLine = lines[e.endLine] ?? '';
    const head = e.startLine === e.endLine ? midLine.slice(0, e.startCharacter) : '';
    const tail =
      e.startLine === e.endLine ? midLine.slice(e.endCharacter) : endLine.slice(e.endCharacter);
    const parts = [head + e.newText + tail];
    return [...before, ...parts, ...lines.slice(e.endLine + 1)].join('\n');
  };

  it('точечная замена одной строки, вставка в конец и тождественный текст', () => {
    const old1 = 'a\nb\nc\n';
    const e1 = minimalTextEdit(old1, 'a\nB\nc\n');
    expect(apply(old1, e1)).toBe('a\nB\nc\n');
    expect(e1.startLine).toBe(1);

    const old2 = 'a\nb';
    const e2 = minimalTextEdit(old2, 'a\nb\nc');
    expect(apply(old2, e2)).toBe('a\nb\nc');

    const e3 = minimalTextEdit('a\nb\n', 'a\nb\n');
    expect(apply('a\nb\n', e3)).toBe('a\nb\n');
    expect(e3.newText).toBe('');
  });
});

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

  it('P1-58: SA-STR-009 — «Сборка» не считается негативом, предложение с условием — считается', () => {
    const base = (extra: string) => `---
id: US-001
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

${extra}
## Критерии приёмки

- AC1: Обработка занимает не более 2 секунд.
`;
    const [assembled] = planFixes(
      [{ path: 'a.md', source: base('Сборка проекта выполняется каждое утро.\n\n') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(assembled?.appliedRules).toContain('SA-STR-009');
    expect(assembled?.source).toContain('## Негативный сценарий');

    const [contextual] = planFixes(
      [
        {
          path: 'a.md',
          source: base('При ошибке ввода система возвращает код 400.\n\n'),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(contextual?.appliedRules).not.toContain('SA-STR-009');
    expect(contextual?.source).not.toContain('## Негативный сценарий');
  });

  it('P1-58: SA-STR-005 — триада только в приложении не блокирует скелет, повтор идемпотентен', () => {
    const source = `---
id: US-001
type: user-story
title: T
status: draft
---

# T

Описание услуги.

## Приложение

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Обработка занимает не более 2 секунд.

## Негативный сценарий

Ошибка.
`;
    const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.appliedRules).toContain('SA-STR-005');
    expect(fixed?.source).toContain('Как пользователь, я хочу <действие>, чтобы <ценность>.');
    const [twice] = planFixes(
      [{ path: 'a.md', source: fixed?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(twice?.changed).toBe(false);
  });

  it('после fix структурных ошибок не остаётся', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const [fixed] = planFixes([{ path: 'a.md', source: NO_FM }], config);
    const report = runStructural([{ path: 'a.md', source: fixed?.source ?? '' }], config);
    expect(report.summary.errors).toBe(0);
  });

  it('P0-4: пустое title заменяется на месте, без дубля ключа', () => {
    const source = `---
id: US-005
type: user-story
title: ""
status: draft
---

# 123

Как пользователь, я хочу входить, чтобы видеть заказы.

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;
    const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.source.match(/^title:/gm)).toHaveLength(1);
    expect(fixed?.source).toContain('title: "123"');
    const report = runStructural(
      [{ path: 'a.md', source: fixed?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-013');
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-004');
  });

  it('P0-4: YAML-опасные заголовки экранируются (# true, # - dash, # 123)', () => {
    for (const [heading, expected] of [
      ['true', 'title: "true"'],
      ['- dash', 'title: "- dash"'],
      ['123', 'title: "123"'],
    ] as const) {
      const source = `# ${heading}\n\nПользователь входит в систему.\n`;
      const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
      expect(fixed?.source).toContain(expected);
      const report = runStructural(
        [{ path: 'a.md', source: fixed?.source ?? '' }],
        structuredClone(DEFAULT_CONFIG),
      );
      expect(report.summary.errors).toBe(0);
    }
  });

  it('P0-5: с пресетом zooticket генерируемые ID валидны для prd/nfr/user-story/use-case', () => {
    const config = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'zooticket');
    const cases: [string, string][] = [
      ['prd', 'id: FR-01'],
      ['nfr', 'id: NFR-01'],
      ['user-story', 'id: US-001'],
      ['use-case', 'id: UC-01'],
    ];
    for (const [type, expected] of cases) {
      const source = `---\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст требования.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
      const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(config));
      expect(fixed?.source).toContain(expected);
      const report = runStructural(
        [{ path: 'a.md', source: fixed?.source ?? '' }],
        structuredClone(config),
      );
      expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-002');
    }
  });

  it('P1-22: синтезированный frontmatter материализуется целиком, id/title не теряются', () => {
    const source = `# FR-01 — Отчёт

| Поле | Значение |
|---|---|
| Приоритет | high |

Текст требования.

## Критерии приёмки

- AC1: Отчёт готов.

## Негативный сценарий

Ошибка ввода.
`;
    const [fixed] = planFixes([{ path: 'fr.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.source).toContain('id: FR-01');
    expect(fixed?.source).toContain('title: Отчёт');
    expect(fixed?.source).toContain('type: prd');
    expect(fixed?.source).toContain('status: draft');
    const report = runStructural(
      [{ path: 'fr.md', source: fixed?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-001');
    expect(ids).not.toContain('SA-STR-004');
  });

  it('P0-17: planFixes не трогает документ-коллекцию и объясняет отказ', () => {
    const source = `# Спецификация\n\n### FR-01\n\nСистема должна показывать отчёт.\n\n### FR-02\n\nСистема должна сохранять отчёт.\n`;
    const [fixed] = planFixes([{ path: 'collection.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.changed).toBe(false);
    expect(fixed?.source).toBe(source);
    expect(fixed?.skippedReason).toContain('коллекция');
    expect(fixed?.source).not.toContain('---\nid:');
  });

  it('P0-5: следующий номер считается по существующим ID формата пресета', () => {
    const config = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'zooticket');
    const existing = `---\nid: FR-07\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст.\n`;
    const fresh = `---\ntype: prd\ntitle: N\nstatus: draft\n---\n\n# N\n\nТекст.\n`;
    const fixes = planFixes(
      [
        { path: 'fr07.md', source: existing },
        { path: 'new.md', source: fresh },
      ],
      config,
    );
    expect(fixes[1]?.source).toContain('id: FR-08');
  });

  it('P1-33.1: пустой id (YAML null) заполняется на месте, а не отказ целиком', () => {
    const source = `---
id:
type: user-story
title: Вход
status: draft
---

# Вход

Как пользователь, я хочу входить, чтобы видеть заказы.

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;
    const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fixed?.changed).toBe(true);
    expect(fixed?.source).toContain('id: US-001');
    expect(fixed?.source.match(/^id:/gm)).toHaveLength(1);
    expect(fixed?.source).toContain('title: Вход');
    const report = runStructural(
      [{ path: 'a.md', source: fixed?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-013');
    expect(ids).not.toContain('SA-STR-001');
  });

  it('P1-33.1: дублирующиеся ключи YAML — явный отказ только для этого файла', () => {
    const source = `---
id: US-001
id: US-002
type: user-story
title: Вход
status: draft
---

# Вход

Текст.
`;
    const [fixed, other] = planFixes(
      [
        { path: 'dup.md', source },
        { path: 'ok.md', source: NO_FM },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(fixed?.changed).toBe(false);
    expect(fixed?.source).toBe(source);
    expect(fixed?.skippedReason).toContain('дублирующиеся ключи');
    expect(other?.changed).toBe(true);
  });

  it('P1-30.2: --fix на CRLF-документе не смешивает окончания строк', () => {
    for (const original of [NO_FM, PARTIAL_FM]) {
      const crlf = original.replaceAll('\n', '\r\n');
      const [fixed] = planFixes([{ path: 'a.md', source: crlf }], structuredClone(DEFAULT_CONFIG));
      expect(fixed?.changed).toBe(true);
      expect(fixed?.source).not.toMatch(/(?<!\r)\n/);
      expect(fixed?.source).toContain('## Негативный сценарий');
    }
    const [fixed] = planFixes(
      [{ path: 'a.md', source: NO_FM.replaceAll('\n', '\r\n') }],
      structuredClone(DEFAULT_CONFIG),
    );
    const report = runStructural(
      [{ path: 'a.md', source: fixed?.source ?? '' }],
      structuredClone(DEFAULT_CONFIG),
    );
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

  it('P0-9: quick-fix учитывает занятые ID воркспейса и не дублирует US-001', () => {
    const existing = {
      path: 'existing.md',
      source: '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n',
    };
    const report = runStructural([file], structuredClone(DEFAULT_CONFIG));
    const diag = report.files[0]?.diagnostics.find((x) => x.ruleId === 'SA-STR-001');
    if (!diag) throw new Error('нет SA-STR-001');
    const plan = planQuickFixForDiagnostic(file, config, diag, {
      workspaceInputs: [existing],
    });
    expect(plan?.newSource).toContain('id: US-002');
    expect(plan?.newSource).not.toContain('id: US-001');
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

  it('P2-13: quick-fix с эмодзи перед заменяемым фрагментом не сдвигает замену', () => {
    const source = '# T\n\n**😀** работать быстро.\n';
    const plan = planQuickFixForDiagnostic(
      { path: 'a.md', source },
      structuredClone(DEFAULT_CONFIG),
      {
        ruleId: 'SA-SEM-003',
        severity: 'warn',
        message: 'Неизмеримо',
        // UTF-16 колонки из diagnosticsFromFindings: «работать» после «**😀** » (7 единиц).
        range: { start: { line: 3, column: 8 }, end: { line: 3, column: 16 } },
        source: 'semantic',
        suggestion: 'отвечать за 2 с',
      },
    );
    expect(plan?.newSource).toBe('# T\n\n**😀** отвечать за 2 с быстро.\n');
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

  it('P1-11: applySemanticReplacements — все вхождения, перекрытия и нормализация пробелов', () => {
    const source = 'быстро и быстро';
    const mk = (evidenceQuote: string, replacement: string) => ({
      ruleId: 'SA-SEM-003',
      severity: 'warn' as const,
      message: 'm',
      evidenceQuote,
      replacement,
    });
    expect(
      applySemanticReplacements(source, [mk('быстро', 'за 2 с'), mk('быстро', 'за 3 с')]),
    ).toBe('за 2 с и за 3 с');
    // Перекрывающиеся замены: вторая не перезаписывает первую.
    expect(
      applySemanticReplacements('Systems must work fast', [
        mk('Systems must work', 'Платформа должна'),
        mk('must work fast', 'работать за 2 с'),
      ]),
    ).toBe('Платформа должна fast');
    // Перенос строки в цитате заменяется на весь оригинальный фрагмент.
    expect(
      applySemanticReplacements('система\nдолжно быстро\nработать', [
        mk('система должно быстро работать', 'система работает'),
      ]),
    ).toBe('система работает');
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

describe('applySuggestionRangeFixes (P1-39)', () => {
  const range = (line: number, startCol: number, endCol: number) => ({
    start: { line, column: startCol },
    end: { line, column: endCol },
  });

  it('две замены в одной строке и в разных строках не сдвигают друг друга', () => {
    const source = 'Работает быстро и удобно.\nВторая строка остаётся.\n';
    // «быстро» в строке 1: символы 10–16 (1-based, end exclusive), «удобно» — 19–25.
    const out = applySuggestionRangeFixes(source, [
      { range: range(1, 10, 16), fragment: 'быстро', replacement: 'медленно' },
      { range: range(1, 19, 25), fragment: 'удобно', replacement: 'неудобно' },
      { range: range(2, 8, 14), fragment: 'строка', replacement: 'текст' },
    ]);
    expect(out).toBe('Работает медленно и неудобно.\nВторая текст остаётся.\n');
  });

  it('расхождение фрагмента, перекрытие и многострочный диапазон дают null', () => {
    const source = 'Работает быстро.\n';
    expect(
      applySuggestionRangeFixes(source, [
        { range: range(1, 10, 16), fragment: 'медленно', replacement: 'x' },
      ]),
    ).toBeNull();
    expect(
      applySuggestionRangeFixes(source, [
        { range: range(1, 10, 16), fragment: 'быстро', replacement: 'x' },
        { range: range(1, 13, 16), fragment: 'тро', replacement: 'y' },
      ]),
    ).toBeNull();
    expect(
      applySuggestionRangeFixes(source, [
        {
          range: { start: { line: 1, column: 1 }, end: { line: 2, column: 1 } },
          fragment: 'Работает быстро.\n',
          replacement: 'x',
        },
      ]),
    ).toBeNull();
  });
});
