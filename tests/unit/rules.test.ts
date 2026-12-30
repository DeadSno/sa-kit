import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  applyBaseline,
  createBaseline,
  DEFAULT_CONFIG,
  listRuleDefinitions,
  RULES,
  runStructural,
  scoreFor,
  validateFindings,
} from '../../src/core/index.js';

describe('P2-71: целостность реестра RULES', () => {
  it('все 56 правил уникальны, определены и имеют корректный defaultSeverity', () => {
    expect(RULES).toHaveLength(56);
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(56);
    expect(ids[0]).toBe('SA-STR-001');
    expect(ids[ids.length - 1]).toBe('SA-STR-056');
    for (const r of RULES) {
      expect(typeof r.check, r.id).toBe('function');
      expect(['error', 'warn', 'info'], r.id).toContain(r.defaultSeverity);
    }
  });
});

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

  it('P1-33.2: непарсящийся frontmatter даёт только SA-STR-013, без дубля SA-STR-001', () => {
    const report = runStructural(
      [
        {
          path: 'a.md',
          source: `---\nid:\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nТекст.\n`,
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).toContain('SA-STR-013');
    expect(ids).not.toContain('SA-STR-001');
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

  it('P1-66: части одного файла #chunk-N не дают SA-STR-003, но дубль в другом файле даёт', () => {
    const chunks = runStructural(
      [
        { path: 'spec/FR-001.md#chunk-1', source: doc('FR-001', 'Первая часть.') },
        { path: 'spec/FR-001.md#chunk-2', source: doc('FR-001', 'Вторая часть.') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(chunks.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId))).not.toContain(
      'SA-STR-003',
    );
    const dup = runStructural(
      [
        { path: 'spec/FR-001.md#chunk-1', source: doc('FR-001', 'Первая часть.') },
        { path: 'spec/other.md', source: doc('FR-001', 'Другой файл.') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(dup.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId))).toContain('SA-STR-003');
  });

  it('ID из заголовка «# FR-07 — …» разрешает ссылку без frontmatter', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const frDoc = `---
type: prd
title: Выбор слота
status: draft
---

# FR-07 — Выбор слота

Система должна показывать свободные слоты.

## Критерии приёмки

- AC1: Только свободные слоты.

## Негативный сценарий

Нет мест.
`;
    const report = runStructural(
      [
        { path: 'fr07.md', source: frDoc },
        { path: 'us.md', source: doc('US-700', 'Реализует FR-07.') },
      ],
      config,
    );
    const allIds = report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
    expect(allIds).not.toContain('SA-STR-010');
  });

  it('триада через перевод строки в абзаце (живой US-001 ZooTicket)', () => {
    const source = `---
id: US-701
type: user-story
title: T
status: draft
---

# T

Как посетитель платформы,
я хочу выбирать слот онлайн,
чтобы планировать день.

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;
    const report = runStructural([{ path: 'us701.md', source }], structuredClone(DEFAULT_CONFIG));
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-005');
  });

  it('P0-3: ссылка с битым percent-encoding не роняет линтер (SA-STR-011)', () => {
    const source = doc('US-710').replace(
      'Ошибка ввода.',
      'Подробности: [x](50%off.md). Ошибка ввода.',
    );
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const link = report.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-STR-011');
    expect(link?.message).toContain('50%off.md');
  });

  it('P2-64.3: дубль heading-ID виден на обоих документах (не только frontmatter)', () => {
    const a = doc('FR-01').replace('# T', '# US-02 — Заголовок');
    const b = doc('US-02');
    const report = runStructural(
      [
        { path: 'a.md', source: a },
        { path: 'b.md', source: b },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const hits = report.files.map(
      (f) => f.diagnostics.filter((d) => d.ruleId === 'SA-STR-003').length,
    );
    expect(hits).toEqual([1, 1]);
  });

  it('P2-64.5: ссылки file:/ftp: не считаются локальными битыми (SA-STR-011)', () => {
    const source = doc('US-711').replace(
      'Ошибка ввода.',
      'Файлы: [x](file:///C:/docs/x.pdf) и [y](ftp://example.invalid/y). Ошибка ввода.',
    );
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-011');
  });

  it('P2-13: колонки диагностик в UTF-16 (эмодзи перед словом-туманом)', () => {
    const source = doc('US-720').replace(
      'Как пользователь, я хочу действие, чтобы была польза.',
      '**😀** быстро работает.',
    );
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const vague = report.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-STR-006');
    // UTF-16: **(2) + emoji(2) + **(2) + пробел(1) → «быстро» с колонки 8 (1-based).
    expect(vague?.range.start.column).toBe(8);
    expect(vague?.range.end.column).toBe(14);
  });

  it('P1-5: кастомный ids.patterns анкорится целиком', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.ids.patterns = { 'user-story': 'US-\\d{3}' };
    const bad = runStructural([{ path: 'a.md', source: doc('XUS-001Y') }], config);
    expect(bad.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-002');
    const msg002 = bad.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-STR-002')?.message ?? '';
    expect(msg002).not.toContain('(?:^');
    const good = runStructural([{ path: 'a.md', source: doc('US-001') }], config);
    expect(good.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-002');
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

describe('portfolio-derived fixtures (DeadSno/sa-portfolio, ZooTicket)', () => {
  const portfolio = (rel: string): string =>
    readFileSync(join(process.cwd(), 'spec', 'examples', 'portfolio', rel), 'utf8');

  it('US-001, FR-01, UC-OP-01 вместе: нет ошибок (постусловия UC засчитываются как критерии)', () => {
    const report = runStructural(
      [
        { path: 'portfolio/US-001-timeslot.md', source: portfolio('US-001-timeslot.md') },
        { path: 'portfolio/FR-01-timeslot.md', source: portfolio('FR-01-timeslot.md') },
        { path: 'portfolio/UC-OP-01-purchase.md', source: portfolio('UC-OP-01-purchase.md') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files.map((f) => f.id)).toEqual(['US-001', 'FR-01', 'UC-OP-01']);
    expect(report.summary.errors).toBe(0);
  });

  it('US-001 оригинала честно ловится словарём туманных слов (удобный/удобно)', () => {
    const report = runStructural(
      [{ path: 'portfolio/US-001-timeslot.md', source: portfolio('US-001-timeslot.md') }],
      structuredClone(DEFAULT_CONFIG),
    );
    const vague = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-006') ?? [];
    expect(vague.length).toBeGreaterThanOrEqual(2);
  });
});

describe('theory-derived fixtures (DeadSno/system-analysis-theory)', () => {
  const theory = (rel: string): string =>
    readFileSync(join(process.cwd(), 'spec', 'examples', 'theory', rel), 'utf8');

  it('good: оплата, перевод и NFR проходят структурно вместе', () => {
    const report = runStructural(
      [
        { path: 'theory/good-payment.md', source: theory('good-payment.md') },
        { path: 'theory/good-transfer.md', source: theory('good-transfer.md') },
        { path: 'theory/good-nfr.md', source: theory('good-nfr.md') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files.map((f) => f.id)).toEqual(['US-011', 'US-012', 'NFR-02']);
    expect(report.summary.errors).toBe(0);
    expect(report.exitCode).toBe(0);
  });

  it('bad-theory: структурно чист, но семантически неизмерим — SA-SEM-003 от хоста принимается', () => {
    const source = theory('bad-theory.md');
    const report = runStructural(
      [{ path: 'theory/bad-theory.md', source }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.errors).toBe(0);
    const validated = validateFindings(
      [
        {
          ruleId: 'SA-SEM-003',
          severity: 'error',
          message: '«хорошо работала» нельзя проверить',
          evidenceQuote: 'система хорошо работала',
        },
      ],
      source,
    );
    expect(validated.findings).toHaveLength(1);
    expect(validated.findings[0]?.severity).toBe('warn');
  });

  it('форматы теории: FR-03 и UC-OP-01 проходят SA-STR-002', () => {
    const mk = (id: string, type: string): string => `---
id: ${id}
type: ${type}
title: T
status: draft
---

# T

Текст требования.

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;
    const report = runStructural(
      [
        { path: 'fr.md', source: mk('FR-03', 'prd') },
        { path: 'uc.md', source: mk('UC-OP-01', 'use-case') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
    expect(ids).not.toContain('SA-STR-002');
  });
});

describe('F-04: тип связи SA-STR-010', () => {
  const mk = (id: string, type: string): string => `---
id: ${id}
type: ${type}
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;

  it('implements к NFR диагностируется, к FR и depends-on — нет', () => {
    const us = mk('US-100', 'user-story').replace(
      'Как пользователь',
      'Реализует NFR-01 и FR-01. Зависит от NFR-02. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'us.md', source: us },
        { path: 'nfr1.md', source: mk('NFR-01', 'nfr') },
        { path: 'nfr2.md', source: mk('NFR-02', 'nfr') },
        { path: 'fr1.md', source: mk('FR-01', 'prd') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('implements');
    expect(diags[0]?.message).toContain('NFR-01');
  });

  it('supersedes другого типа диагностируется', () => {
    const us = mk('US-200', 'user-story').replace(
      'Как пользователь',
      'Заменяет FR-01. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'us.md', source: us },
        { path: 'fr1.md', source: mk('FR-01', 'prd') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('supersedes');
  });

  it('P1-24: легитимная проза FR→US — warn, а не error; отсутствующая цель — error', () => {
    const fr = mk('FR-100', 'prd').replace(
      'Как пользователь',
      'Это требование реализует US-001. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'fr.md', source: fr },
        { path: 'us.md', source: mk('US-001', 'user-story') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe('warn');

    const missing = runStructural(
      [
        {
          path: 'us.md',
          source: mk('US-200', 'user-story').replace(
            'Как пользователь',
            'См. US-999. Как пользователь',
          ),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const missDiags = missing.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(missDiags).toHaveLength(1);
    expect(missDiags[0]?.severity).toBe('error');
    expect(missing.exitCode).toBe(1);
  });

  it('P1-24.2: глагол из предыдущего предложения не определяет связь; «требование US-001» без отношения — нет диагностики', () => {
    const us = mk('US-300', 'user-story').replace(
      'Как пользователь',
      'Система реализует оплату. Подробнее в NFR-01. Как пользователь',
    );
    const fr = mk('FR-300', 'prd').replace(
      'Как пользователь',
      'Это требование US-300 описывает вход. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'us.md', source: us },
        { path: 'nfr.md', source: mk('NFR-01', 'nfr') },
        { path: 'fr.md', source: fr },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const all = report.files.flatMap((f) => f.diagnostics);
    expect(all.filter((d) => d.ruleId === 'SA-STR-010')).toEqual([]);
  });

  it('P2-61: постпозитивный глагол связи после ID в том же предложении учитывается', () => {
    const nfr = mk('NFR-01', 'nfr').replace(
      'Как пользователь',
      'US-001 реализует NFR-01. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'nfr.md', source: nfr },
        { path: 'us.md', source: mk('US-001', 'user-story') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('implements');
    expect(diags[0]?.message).toContain('US-001');
    expect(diags[0]?.severity).toBe('warn');
  });

  it('P2-63: inline-code ссылка на отсутствующее требование диагностируется SA-STR-010', () => {
    const us = mk('US-500', 'user-story').replace(
      'Как пользователь',
      'См. `FR-99` и `US-500`. Как пользователь',
    );
    const report = runStructural([{ path: 'us.md', source: us }], structuredClone(DEFAULT_CONFIG));
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('FR-99');
    expect(diags[0]?.severity).toBe('error');
  });

  it('P1-24.2: явный маркер implements: — строгий error при неверном типе', () => {
    const fr = mk('FR-400', 'prd').replace(
      'Как пользователь',
      'implements: US-400. Как пользователь',
    );
    const report = runStructural(
      [
        { path: 'fr.md', source: fr },
        { path: 'us.md', source: mk('US-400', 'user-story') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-010') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.severity).toBe('error');
    expect(diags[0]?.message).toContain('implements');
  });
});

describe('P2-1: единый источник severity', () => {
  it('диагностики встроенных правил совпадают с defaultSeverity из listRuleDefinitions()', () => {
    const defs = new Map(listRuleDefinitions().map((r) => [r.id, r.defaultSeverity]));
    const config = structuredClone(DEFAULT_CONFIG);
    const sources = [
      fixture('bad/auth-login.md'),
      fixture('edge-cases/ambiguous-words.md'),
      fixture('edge-cases/no-negative-path.md'),
      '---\nid: US-100\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу быстро и/или удобно, чтобы была польза. TODO\n\nЭтот текст. it department. software stored.\n\n## Критерии приёмки\n\nСм. ниже и [x](50%off.md).\n',
    ];
    const report = runStructural(
      sources.map((source, i) => ({ path: `f${i}.md`, source })),
      config,
    );
    const seen = new Set<string>();
    for (const file of report.files) {
      for (const d of file.diagnostics) {
        const def = defs.get(d.ruleId);
        if (def === undefined) continue;
        seen.add(d.ruleId);
        expect(d.severity, `${d.ruleId} расходится с defaultSeverity`).toBe(def);
      }
    }
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });
});

describe('F-06: новые правила 021–023', () => {
  const story = (body: string, fmExtra = ''): string => `---
id: US-900
type: user-story
title: T
status: draft
${fmExtra}---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Система отвечает за 2 секунды.
- AC2: Интерфейс удобный и современный.

## Негативный сценарий

Ошибка ввода.
`;

  it('021: AC без числа/единицы диагностируется, с единицей — нет', () => {
    const report = runStructural(
      [{ path: 'a.md', source: story('Система должна работать.') }],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-021') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('AC2');
  });

  it('P1-30.3: на CRLF-документе SA-STR-021 находится и сообщение без \\r', () => {
    const crlfSource = story('Система должна работать.').replaceAll('\n', '\r\n');
    const report = runStructural(
      [{ path: 'a.md', source: crlfSource }],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-021') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).not.toContain('\r');
  });

  it('P1-25: голые цифры не измеримы (2 роли, OAuth 2.0, даты, серии); ≤2 с, 99,9 %, пороги — измеримы; диагностика на строке пункта', () => {
    const source = `---
id: US-900
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Поддерживает 2 роли.
- AC2: Совместимо с OAuth 2.0.
- AC3: Действует с 2026-01-01 для серии US-001 документов.
- AC4: Отвечает за ≤2 с.
- AC5: Доступность 99,9 %.
- AC6: Не более 3 попыток входа.
- AC7: Интерфейс удобный и современный.
- AC8: Запрос возвращает код 201.

## Негативный сценарий

Ошибка ввода.
`;
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-021') ?? [];
    expect(diags.map((d) => d.message)).toEqual([
      expect.stringContaining('AC1'),
      expect.stringContaining('AC2'),
      expect.stringContaining('AC3'),
      expect.stringContaining('AC7'),
    ]);
    // AC1 — строка 14 исходника (диагностика не на заголовке раздела)
    expect(diags[0]?.range.start.line).toBe(14);
  });

  it('022: слабая модальность в нормативном разделе', () => {
    const report = runStructural(
      [{ path: 'a.md', source: story('Система может сохранять черновик.') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-022');
  });

  it('P1-26: негативный сценарий исключён, can — info, опциональный MAY — без warn', () => {
    const source = `---
id: US-902
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

The system can handle many roles. Система может сохранять черновик. The system MAY cache results (optional).

## Негативный сценарий

Система может вернуть ошибку. Это поведение описано отдельно.

## Критерии приёмки

- AC1: Система отвечает за 2 секунды.

## Негативный сценарий обработки

Пользователь может ввести пустое значение.
`;
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-022') ?? [];
    const warns = diags.filter((d) => d.severity === 'warn');
    const infos = diags.filter((d) => d.severity === 'info');
    // warn — только «может сохранять» в Формулировке; can — info; MAY/негатив — ничего
    expect(warns).toHaveLength(1);
    expect(warns[0]?.message).toContain('может');
    expect(infos).toHaveLength(1);
    expect(infos[0]?.message).toContain('can');
    // 018: местоимение в негативном сценарии тоже не флагается общим классификатором
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-018');
  });

  it('P1-26: опциональное требование с may и маркером optional не даёт warn', () => {
    const report = runStructural(
      [
        {
          path: 'a.md',
          source: story('The system may export data (optional).'),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-022') ?? [];
    expect(diags.filter((d) => d.severity === 'warn')).toEqual([]);
  });

  it('023: неизвестный статус и superseded без ссылки', () => {
    const badStatus = runStructural(
      [{ path: 'a.md', source: story('Текст.').replace('status: draft', 'status: weird') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(badStatus.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-023');
    const superseded = runStructural(
      [
        {
          path: 'a.md',
          source: story('Текст.').replace('status: draft', 'status: superseded'),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(
      superseded.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-023').length,
    ).toBeGreaterThan(0);
  });

  it('P1-28.1: кастомные статусы из конфига не получают warn о неизвестном статусе', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.statuses = ['draft', 'done', 'active'];
    const report = runStructural(
      [
        {
          path: 'a.md',
          source: story('Текст.').replace('status: draft', 'status: done'),
        },
      ],
      config,
    );
    const diags = report.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-023') ?? [];
    expect(diags).toEqual([]);
  });

  it('P1-28.2: цикл supersedes A→B→A и самоссылка диагностируются', () => {
    const supDoc = (id: string, target: string): string => `---
id: ${id}
type: user-story
title: T
status: superseded
supersedes: ${target}
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: done

## Негативный сценарий

Ошибка ввода.
`;
    const cyclic = runStructural(
      [
        { path: 'a.md', source: supDoc('US-001', 'US-002') },
        { path: 'b.md', source: supDoc('US-002', 'US-001') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const cycleMsgs = cyclic.files.flatMap((f) =>
      f.diagnostics
        .filter((d) => d.ruleId === 'SA-STR-023' && d.message.includes('Цикл'))
        .map((d) => d.message),
    );
    expect(cycleMsgs).toEqual([
      expect.stringContaining('US-001 → US-002 → US-001'),
      expect.stringContaining('US-002 → US-001 → US-002'),
    ]);

    const self = runStructural(
      [{ path: 'a.md', source: supDoc('US-001', 'US-001') }],
      structuredClone(DEFAULT_CONFIG),
    );
    const selfDiags = self.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-023') ?? [];
    expect(selfDiags.map((d) => d.message)).toEqual([
      expect.stringContaining('Цикл в цепочке supersedes: US-001 → US-001'),
    ]);
  });
});

describe('F-06.4: SA-STR-024 AC без TC', () => {
  const docFor = (id: string): string => `---
id: ${id}
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

  it('без traceRequirementIds правило выключено; с ними — только непокрытое требование', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const files = [
      { path: 'a.md', source: docFor('US-001') },
      { path: 'b.md', source: docFor('US-002') },
    ];
    const off = runStructural(files, config);
    expect(off.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId))).not.toContain(
      'SA-STR-024',
    );
    const on = runStructural(files, config, { traceRequirementIds: ['US-001'] });
    const hits = on.files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-024').map(() => f.path),
    );
    expect(hits).toEqual(['b.md']);
  });
});

describe('F-06.5: SA-STR-025 семантические дубликаты', () => {
  const dupDoc = (id: string): string => `---
id: ${id}
type: user-story
title: Выбор слота
status: draft
---

# Выбор слота

Как пользователь, я хочу выбирать свободный временной слот онлайн, чтобы планировать день без очереди.

## Критерии приёмки

- AC1: Показываются только свободные слоты.

## Негативный сценарий

Ошибка ввода.
`;

  it('P2-57: почти идентичные требования дают диагностику на обоих участниках пары', () => {
    const report = runStructural(
      [
        { path: 'a.md', source: dupDoc('US-001') },
        { path: 'b.md', source: dupDoc('US-002') },
        {
          path: 'c.md',
          source: dupDoc('US-003').replace(
            'выбирать свободный временной слот онлайн',
            'сортировать отчёты по дате',
          ),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const hits = report.files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-025').map(() => f.path),
    );
    expect(hits).toEqual(['a.md', 'b.md']);
  });

  it('P1-27.1: шаблонные AC/негатив и скелет не дают ложного дубликата разных ресурсов', () => {
    const tpl = (id: string, formulation: string): string => `---
id: ${id}
type: use-case
title: Шаблонный сценарий
status: draft
---

# Шаблонный сценарий

Как пользователь, я хочу <действие>, чтобы <ценность>.

## Описание

${formulation}

## Критерии приёмки

- AC1: Операция выполняется успешно (HTTP 2xx).
- AC2: Результат соответствует запросу вызывающей системы.

## Негативный сценарий

Опишите поведение при недопустимом вводе или ошибке.
`;
    const report = runStructural(
      [
        {
          path: 'users.md',
          source: tpl(
            'UC-USE-01',
            'Система создаёт учётную запись покупателя, проверяет адрес электронной почты и отправляет письмо подтверждения администратору магазина.',
          ),
        },
        {
          path: 'orders.md',
          source: tpl(
            'UC-USE-02',
            'Система формирует счёт на оплату заказа, резервирует складские остатки и уведомляет кладовщика о готовности товаров к отгрузке.',
          ),
        },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const hits = report.files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-025').map(() => f.path),
    );
    expect(hits).toEqual([]);
  });

  it('P1-27.3: сообщаются все дубли пары, а не только первый', () => {
    const report = runStructural(
      [
        { path: 'a.md', source: dupDoc('US-001') },
        { path: 'b.md', source: dupDoc('US-002') },
        { path: 'c.md', source: dupDoc('US-003') },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const hitsByPath = report.files.map((f) => ({
      path: f.path,
      n: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-025').length,
    }));
    // P2-57: каждая пара видна на обоих участниках: a→{002,003}, b→{001,003}, c→{001,002}.
    expect(hitsByPath).toEqual([
      { path: 'a.md', n: 2 },
      { path: 'b.md', n: 2 },
      { path: 'c.md', n: 2 },
    ]);
  });

  it('P2-112.3: превышение dedupMaxDocs не отключает проверку — дубликаты находятся без notice', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.thresholds.dedupMaxDocs = 1;
    const report = runStructural(
      [
        { path: 'a.md', source: dupDoc('US-001') },
        { path: 'b.md', source: dupDoc('US-002') },
      ],
      config,
    );
    expect(report.files.flatMap((f) => f.diagnostics)).toEqual(
      expect.arrayContaining([expect.objectContaining({ ruleId: 'SA-STR-025' })]),
    );
    expect(report.notice ?? '').not.toContain('SA-STR-025 отключена');
  });

  it('P2-112: документы сверх dedupMaxDocs по-прежнему проверяются; без ID не участвуют', () => {
    const files = [
      { path: 'a.md', source: dupDoc('US-001') },
      { path: 'b.md', source: dupDoc('US-001') },
      { path: 'c.md', source: dupDoc('US-002') },
      { path: 'plain.md', source: '# Без ID\n\nПросто текст.\n' },
    ];
    // Документов с ID — 3 при dedupMaxDocs=2: раньше проверка отключалась целиком,
    // теперь инвертированный индекс находит дубликаты и без notice об отключении.
    const limited = structuredClone(DEFAULT_CONFIG);
    limited.thresholds.dedupMaxDocs = 2;
    const checked = runStructural(files, limited);
    expect(checked.notice ?? '').not.toContain('отключена');
    const hits = checked.files.flatMap((f) =>
      f.diagnostics.filter((d) => d.ruleId === 'SA-STR-025').map(() => f.path),
    );
    expect(hits).toContain('a.md');
    expect(hits).toContain('c.md');
    expect(hits).not.toContain('plain.md');
  });

  it('P2-112.2: prefix-filter точен на границе порога (1 замена из 20 — дубль, 4 — нет)', () => {
    const words = Array.from({ length: 20 }, (_, i) => `слов${i}слов`);
    const mk = (id: string, list: string[]) =>
      `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема обрабатывает ${list.join(' ')}.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n`;
    const near = [...words];
    near[0] = 'другоеслово';
    const far = [...words];
    far[0] = 'другоеслово';
    far[1] = 'ещёсловоxx';
    far[2] = 'третьеслово';
    far[3] = 'четвёртоесл';
    const report = runStructural(
      [
        { path: 'a.md', source: mk('US-001', words) },
        { path: 'b.md', source: mk('US-002', near) },
        { path: 'c.md', source: mk('US-003', far) },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    const hitsOf = (p: string) =>
      report.files
        .find((f) => f.path === p)
        ?.diagnostics.filter((d) => d.ruleId === 'SA-STR-025')
        .map((d) => d.message) ?? [];
    // Пара a↔b (19/21 общих по списку) — дубликат виден на обоих; a↔c и b↔c — нет.
    expect(hitsOf('a.md').some((m) => m.includes('US-002'))).toBe(true);
    expect(hitsOf('b.md').some((m) => m.includes('US-001'))).toBe(true);
    expect(hitsOf('a.md').some((m) => m.includes('US-003'))).toBe(false);
    expect(hitsOf('c.md')).toHaveLength(0);
  });
});

describe('P2-20.1: метрики не теряются на baseline-пути', () => {
  it('applyBaseline сохраняет summary.metrics исходного отчёта', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    const report = runStructural(
      [{ path: 'good/auth-login.md', source: fixture('good/auth-login.md') }],
      config,
    );
    expect(report.summary.metrics).toBeDefined();
    const applied = applyBaseline(report, createBaseline(report), config);
    expect(applied.report.summary.metrics).toEqual(report.summary.metrics);
  });
});

describe('F-21: SA-STR-026 EARS (по явной настройке)', () => {
  const doc = (body: string): string => `---
id: US-950
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

  it('по умолчанию выключено; при ears.enabled EARS-шаблоны чистые, вне шаблона — warn', () => {
    const source = doc(
      'Когда пользователь вводит пароль, система должна проверить его. The system shall log the event. Пользователь должен выполнить вход.',
    );
    const off = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(off.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-026');

    const config = structuredClone(DEFAULT_CONFIG);
    config.ears = { enabled: true };
    const on = runStructural([{ path: 'a.md', source }], config);
    const diags = on.files[0]?.diagnostics.filter((d) => d.ruleId === 'SA-STR-026') ?? [];
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('Пользователь должен выполнить вход');
  });

  const earsDiags = (body: string) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.ears = { enabled: true };
    const report = runStructural([{ path: 'a.md', source: doc(body) }], config);
    return (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-026');
  };

  it('P1-35.1/N-13: «обязан/обязана» принимается ubiquitous- и WHEN-шаблонами', () => {
    expect(earsDiags('Система обязана хранить журнал.')).toHaveLength(0);
    expect(earsDiags('Когда пользователь входит, система обязана проверить пароль.')).toHaveLength(
      0,
    );
    // контроль: не-системный субъект по-прежнему вне шаблона
    expect(earsDiags('Администратор обязан проверить заявку.')).toHaveLength(1);
  });

  it('P1-35.2/N-14: десятичные дроби и сокращения не режут предложения', () => {
    expect(earsDiags('Когда загрузка > 0.5, система должна показать индикатор.')).toHaveLength(0);
    expect(earsDiags('When load exceeds 0.5, the system shall show an indicator.')).toHaveLength(0);
    expect(
      earsDiags('Если журнал, т.е. лог, заполнен, система должна показать ошибку.'),
    ).toHaveLength(0);
    expect(
      earsDiags('When load is high, e.g. over 90 percent, the system shall show an indicator.'),
    ).toHaveLength(0);
    // плейсхолдер точки не должен протекать в текст диагностики
    const flagged = earsDiags('Пользователь должен выполнить вход при загрузке 0.5.');
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.message).toContain('0.5');
    expect(flagged[0]?.message).not.toContain('\uE000');
  });

  it('P1-35.3/N-15: WHEN+IF в одном предложении — конфликт шаблонов', () => {
    const diags = earsDiags(
      'Когда пользователь вводит пароль и если пароль неверен, система должна показать ошибку.',
    );
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('WHEN и IF');
  });
});

describe('F-26: SA-STR-027 без модальности (только при ears.enabled)', () => {
  const doc = (body: string, section = 'Формулировка'): string => `---
id: US-960
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## ${section}

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

  const run027 = (body: string, enabled = true, section?: string) => {
    const config = structuredClone(DEFAULT_CONFIG);
    if (enabled) config.ears = { enabled: true };
    const report = runStructural([{ path: 'a.md', source: doc(body, section) }], config);
    return (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-027');
  };

  it('по умолчанию выключено; при ears.enabled «Система сохраняет данные» — warn без модальности', () => {
    expect(run027('Система сохраняет данные.', false)).toHaveLength(0);
    const diags = run027('Система сохраняет данные.');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('без модальности');
    expect(diags[0]?.message).toContain('Система сохраняет данные');
  });

  it('EN ubiquitous и WHEN-оговорка без модальности тоже флагуются', () => {
    expect(run027('The system stores data.')).toHaveLength(1);
    expect(run027('Когда пользователь входит, система проверяет пароль.')).toHaveLength(1);
  });

  it('guardы precision: модальность есть / не-системный субъект / ненормативный раздел — чисто', () => {
    expect(run027('Система должна сохранять данные.')).toHaveLength(0);
    expect(run027('Пользователь сохраняет данные.')).toHaveLength(0);
    expect(run027('Система сохраняет данные.', true, 'Негативный сценарий')).toHaveLength(0);
  });

  it('десятичная дробь не режет предложение и не протекает плейсхолдером в сообщение', () => {
    const diags = run027('Система обрабатывает нагрузку 0.5 без очереди.');
    expect(diags).toHaveLength(1);
    expect(diags[0]?.message).toContain('0.5');
    expect(diags[0]?.message).not.toContain('\uE000');
  });
});

describe('P2-48: нормативные правила без H2 применяют ко всему документу', () => {
  it('плоский документ (только H1): 018/022/026/027 срабатывают по всему тексту', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.ears = { enabled: true };
    const source = `---
id: FR-970
type: prd
title: T
status: draft
---

# T

Система сохраняет данные. Пользователь может нажать кнопку. Этот обработчик не должен падать. Администратор обязан проверить заявку.
`;
    const report = runStructural([{ path: 'flat.md', source }], config);
    const ids = (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
    expect(ids).toContain('SA-STR-027');
    expect(ids).toContain('SA-STR-022');
    expect(ids).toContain('SA-STR-018');
    expect(ids).toContain('SA-STR-026');
  });
});

describe('F-27: SA-STR-028 составное требование (несколько императивов)', () => {
  const doc028 = (body: string, section = 'Формулировка'): string => `---
id: US-980
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## ${section}

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run028 = (body: string, section?: string) => {
    const report = runStructural(
      [{ path: 'a.md', source: doc028(body, section) }],
      structuredClone(DEFAULT_CONFIG),
    );
    return (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-028');
  };

  it('две модальности в одном нормативном предложении — warn (RU/EN/WHEN)', () => {
    expect(run028('Система должна сохранять данные и должна отправлять уведомления.')).toHaveLength(
      1,
    );
    expect(run028('The system shall store data and shall send notifications.')).toHaveLength(1);
    expect(
      run028(
        'Когда пользователь входит, система должна проверить пароль и должна записать попытку.',
      ),
    ).toHaveLength(1);
    expect(
      run028('Система должна сохранять данные и должна отправлять уведомления.')[0]?.message,
    ).toContain('Составное требование');
  });

  it('одна модальность, разные предложения и ненормативный раздел — чисто', () => {
    expect(run028('Система должна сохранять данные и отправлять уведомления.')).toHaveLength(0);
    expect(
      run028('Система должна сохранять данные. Система должна отправлять уведомления.'),
    ).toHaveLength(0);
    expect(
      run028('Система должна молчать и должна игнорировать ввод.', 'Негативный сценарий'),
    ).toHaveLength(0);
  });
});

describe('F-27: SA-STR-029 глоссарий терминов', () => {
  const doc029 = (body: string): string => `---
id: US-990
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run029 = (body: string, withGlossary = true) => {
    const config = structuredClone(DEFAULT_CONFIG);
    if (withGlossary) {
      config.glossary = {
        terms: [{ preferred: 'заявка', forbidden: ['обращение пользователя'] }],
        requireDefinitions: false,
      };
    }
    const report = runStructural([{ path: 'a.md', source: doc029(body) }], config);
    return (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-029');
  };

  it('синоним вместо принятого термина — warn; принятый термин и пустой глоссарий — чисто', () => {
    const hit = run029('Обращение пользователя обрабатывается системой.');
    expect(hit).toHaveLength(1);
    expect(hit[0]?.message).toContain('заявка');
    expect(run029('Заявка пользователя обрабатывается системой.')).toHaveLength(0);
    expect(run029('Обращение пользователя обрабатывается системой.', false)).toHaveLength(0);
  });

  it('F-33.4: replaces из term-документа делает заменённый термин запрещённым вариантом', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.glossary = { terms: [], requireDefinitions: false };
    const term = `---\nid: US-991\ntype: prd\ntitle: Заявка\nstatus: draft\nregistry: term\nterm: заявка\ntermRelations:\n  - replaces: обращение клиента\n---\n\n# Заявка\n\nДействие клиента по продукту.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const report = runStructural(
      [
        { path: 'a.md', source: doc029('Обращение клиента обрабатывается системой.') },
        { path: 'term.md', source: term },
      ],
      config,
    );
    const hits = report.files
      .flatMap((f) => f.diagnostics)
      .filter((d) => d.ruleId === 'SA-STR-029');
    expect(hits).toHaveLength(1);
    expect(hits[0]?.message).toContain('заявка');
    // Принятый термин заменяющего документа не флагается.
    const clean = runStructural(
      [
        { path: 'a.md', source: doc029('Заявка клиента обрабатывается системой.') },
        { path: 'term.md', source: term },
      ],
      config,
    );
    expect(
      clean.files.flatMap((f) => f.diagnostics).filter((d) => d.ruleId === 'SA-STR-029'),
    ).toHaveLength(0);
  });

  it('F-33.4: RU-морфология запрещённого термина при stemmed; без стемминга — только точная форма', () => {
    expect(run029('Обращения пользователей обрабатываются системой.')).toHaveLength(1);
    expect(run029('Обращений пользователя обрабатываются системой.')).toHaveLength(1);
    // Принятый термин «заявка» в формах не флагается.
    expect(run029('Заявки пользователей обрабатываются системой.')).toHaveLength(0);
    const config = structuredClone(DEFAULT_CONFIG);
    config.dictionaries.stemmed = false;
    config.glossary = {
      terms: [{ preferred: 'заявка', forbidden: ['обращение пользователя'] }],
      requireDefinitions: false,
    };
    const report = runStructural(
      [{ path: 'a.md', source: doc029('Обращения пользователей обрабатываются системой.') }],
      config,
    );
    expect(
      (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-029'),
    ).toHaveLength(0);
  });
});

describe('F-27: SA-STR-030 значение с единицей без допуска', () => {
  const doc030 = (body: string): string => `---
id: US-995
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run030 = (body: string) =>
    (
      runStructural([{ path: 'a.md', source: doc030(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-030');

  it('номинал с физ. единицей без допуска — warn (RU/EN); с ±/диапазоном/порогом и время — чисто', () => {
    expect(run030('Напряжение питания составляет 12 В.')).toHaveLength(1);
    expect(run030('The supply voltage is 12 V.')).toHaveLength(1);
    expect(run030('Напряжение питания составляет 12 В ±5%.')).toHaveLength(0);
    expect(run030('Напряжение питания составляет от 10 до 12 В.')).toHaveLength(0);
    expect(run030('Система отвечает за 2 секунды.')).toHaveLength(0);
    expect(run030('Входит 2 в систему.')).toHaveLength(0);
    // P2-36 (INCOSE R33): дистанции и аппроксиматоры перед числом с единицей.
    expect(run030('Устройство выдерживает падение с высоты 4 feet.')).toHaveLength(1);
    expect(run030('The LIR shall report within approximately every 10 sec.')).toHaveLength(1);
    expect(run030('Напряжение составляет около 12 В ±5%.')).toHaveLength(0);
    // P2-36 (INCOSE R33): аппроксиматор с bare-числом и концентрация без допуска.
    expect(run030('The LIR shall report about every 60.')).toHaveLength(1);
    expect(run030('The System shall limit contamination to 1 part per trillion.')).toHaveLength(1);
    // P2-36 (INCOSE R33): абсолютный процент-номинал без границы; целевое значение с «не менее» — чисто.
    expect(run030('This detector probability will be 100%.')).toHaveLength(1);
    expect(run030('Вероятность обнаружения будет 100%.')).toHaveLength(1);
    expect(run030('Доступность системы составляет не менее 99,9%.')).toHaveLength(0);
  });

  it('P1-46.2: допуск в другой клаузе не покрывает номинал без границы', () => {
    expect(
      run030('The system shall operate at 12 V and the clock shall be 50 Hz ± 1 Hz.'),
    ).toHaveLength(1);
    expect(run030('The system shall operate at 12 V ± 1 V and the clock at 50 Hz.')).toHaveLength(
      1,
    );
    // Оба числа с допусками в своих клаузах — чисто.
    expect(
      run030('The system shall operate at 12 V ± 1 V and the clock shall be 50 Hz ± 1 Hz.'),
    ).toHaveLength(0);
    expect(run030('Питание не более 12 В, часы 50 Гц ± 1 Гц.')).toHaveLength(0);
  });

  it('P2-60: percentAbsolute — любое число %, границы слов у is/are, доступность без границы', () => {
    expect(run030('This detector probability will be 95%.')).toHaveLength(1);
    expect(run030('Система должна обеспечить доступность 95%.')).toHaveLength(1);
    expect(run030('Availability is 95%.')).toHaveLength(1);
    // Подстрока is/are внутри слов не является глаголом-связкой.
    expect(run030('This 100% fine result was recorded.')).toHaveLength(0);
    expect(run030('Analysis 100% pass of the suite.')).toHaveLength(0);
    // Границы и допуски по-прежнему исключают.
    expect(run030('Доступность системы составляет не менее 99,9%.')).toHaveLength(0);
    expect(run030('Availability shall be at least 99.9%.')).toHaveLength(0);
    expect(run030('Вероятность будет 100% ± 0.1%.')).toHaveLength(0);
  });
});

describe('INCOSE R10: SA-STR-031 лишние инфинитивы', () => {
  const doc031 = (body: string): string => `---
id: US-997
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run031 = (body: string) =>
    (
      runStructural([{ path: 'a.md', source: doc031(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-031');

  it('be able/capable/try to и RU «должен быть способен» — warn; прямое действие — чисто', () => {
    expect(run031('The LIR shall be able to install lids on jars.')).toHaveLength(1);
    expect(run031('The LIR shall be capable of installing lids on jars.')).toHaveLength(1);
    expect(run031('The LIR shall try to install a lid.')).toHaveLength(1);
    expect(run031('Система должна быть способна выполнять операцию.')).toHaveLength(1);
    expect(run031('The LIR shall install lids on jars.')).toHaveLength(0);
    expect(run031('Система должна выполнять операцию.')).toHaveLength(0);
  });

  it('P1-47: RU «способна + инфинитив» ловится (кириллица в \\p{L}); «способна» с существительным — чисто', () => {
    expect(run031('Система способна обрабатывать 100 запросов в секунду.')).toHaveLength(1);
    expect(run031('Система способна выполнять операцию.')).toHaveLength(1);
    expect(run031('Система должна быть способна обрабатывать запросы.')).toHaveLength(1);
    expect(run031('Система способна к нагрузке 100 запросов.')).toHaveLength(0);
  });
});

describe('INCOSE R16: SA-STR-032 отрицательные формулировки', () => {
  const doc032 = (body: string): string => `---
id: US-996
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run032 = (body: string) =>
    (
      runStructural([{ path: 'a.md', source: doc032(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-032');

  it('shall not / never / не должна — warn; положительная формулировка — чисто', () => {
    expect(run032('The LIR shall not be damaged.')).toHaveLength(1);
    expect(run032('The LIR shall limit noise so as not to hurt people.')).toHaveLength(1);
    expect(run032('The LIR must never exceed 12 В.')).toHaveLength(1);
    expect(run032('Система не должна изменять конфигурацию.')).toHaveLength(1);
    expect(run032('The LIR shall remain below 12 В.')).toHaveLength(0);
    expect(run032('Система должна оставаться ниже 12 В.')).toHaveLength(0);
  });
});

describe('INCOSE R35: SA-STR-033 неопределённый временной срок', () => {
  const doc033 = (body: string): string => `---
id: US-995
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run033 = (body: string) =>
    (
      runStructural([{ path: 'a.md', source: doc033(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-033');

  it('as soon as possible / немедленно флагуются; числовой срок — чисто', () => {
    expect(run033('The LIR shall shut down as soon as possible.')).toHaveLength(1);
    expect(run033('Система должна отключиться немедленно.')).toHaveLength(1);
    expect(run033('The LIR shall report within 2 sec.')).toHaveLength(0);
    expect(run033('Система должна отключиться в течение 2 с.')).toHaveLength(0);
    // Несколько вхождений в одном сегменте — каждое получает собственную диагностику.
    expect(
      run033('The LIR shall report as soon as possible and shut down immediately.'),
    ).toHaveLength(2);
  });

  it('P1-45: EARS-триггер «As soon as <событие>» чист от 006/033 при ears on/off', () => {
    const body = 'As soon as the user submits the form, the system shall process it.';
    for (const earsEnabled of [true, false]) {
      const cfg = structuredClone(DEFAULT_CONFIG);
      cfg.ears.enabled = earsEnabled;
      const ids = (
        runStructural([{ path: 'a.md', source: doc033(body) }], cfg).files[0]?.diagnostics ?? []
      ).map((d) => d.ruleId);
      expect(ids).not.toContain('SA-STR-006');
      expect(ids).not.toContain('SA-STR-033');
    }
    expect(run033('The LIR shall respond as soon as practicable.')).toHaveLength(1);
  });

  it('P1-55: русские явные сроки подавляют 033; без срока и в соседнем предложении — нет', () => {
    expect(run033('Система должна ответить немедленно — не позднее 2 секунд.')).toHaveLength(0);
    expect(
      run033('Система должна ответить немедленно, но не позднее чем через 2 секунды.'),
    ).toHaveLength(0);
    expect(run033('Система должна ответить немедленно через 2 секунды.')).toHaveLength(0);
    expect(run033('Система должна ответить немедленно за 2 секунды.')).toHaveLength(0);
    expect(run033('Система должна ответить немедленно в срок до 2 минут.')).toHaveLength(0);
    expect(run033('Система должна ответить немедленно в течение 2 с.')).toHaveLength(0);
    expect(run033('Система должна ответить немедленно.')).toHaveLength(1);
    expect(run033('Система должна ответить немедленно. Ответ — не позднее 2 секунд.')).toHaveLength(
      1,
    );
  });

  it('P2-59: «одновременно» с измеримой нагрузкой — чисто; без числа — warn', () => {
    expect(
      run033('Система должна одновременно обслуживать не менее 1000 пользователей.'),
    ).toHaveLength(0);
    expect(run033('The system shall simultaneously serve at least 1000 users.')).toHaveLength(0);
    expect(run033('Система должна одновременно сохранять данные.')).toHaveLength(1);
    expect(run033('The system shall simultaneously save the data.')).toHaveLength(1);
  });

  it('P1-46.1: срок во втором предложении не покрывает «immediately» в первом', () => {
    expect(
      run033(
        'The system shall respond immediately. The audit log shall be retained within 24 hours.',
      ),
    ).toHaveLength(1);
    expect(
      run033('The system shall respond within 2 sec. The audit log is retained immediately.'),
    ).toHaveLength(1);
    expect(run033('The system shall respond immediately within 2 sec.')).toHaveLength(0);
  });
});

// F-42.3: языки словарей es/pt/uk/pl для SA-STR-006.
describe('F-42.3: дополнительные языки словарей', () => {
  const cases: { lang: 'es' | 'pt' | 'uk' | 'pl'; vague: string; clean: string }[] = [
    {
      lang: 'es',
      vague: 'El sistema debe responder rápidamente las solicitudes.',
      clean: 'El sistema debe responder en 2 segundos.',
    },
    {
      lang: 'pt',
      vague: 'O sistema deve responder rapidamente às solicitações.',
      clean: 'O sistema deve responder em 2 segundos.',
    },
    {
      lang: 'uk',
      vague: 'Система має швидко відповідати на запити.',
      clean: 'Система має відповідати за 2 секунди.',
    },
    {
      lang: 'pl',
      vague: 'System musi szybko odpowiadać na żądania.',
      clean: 'System musi odpowiadać w ciągu 2 sekund.',
    },
  ];
  it('каждый новый язык ловит своё слово-туман и не ловит измеримую формулировку', () => {
    for (const c of cases) {
      const cfg = structuredClone(DEFAULT_CONFIG);
      cfg.dictionaries.languages = [c.lang];
      const run = (text: string) =>
        (
          runStructural(
            [
              {
                path: 'a.md',
                source: `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${text}\n`,
              },
            ],
            cfg,
          ).files[0]?.diagnostics ?? []
        ).filter((d) => d.ruleId === 'SA-STR-006');
      expect(run(c.vague), c.lang).toHaveLength(1);
      expect(run(c.clean), c.lang).toHaveLength(0);
    }
  });
});

describe('F-19.1: DE/FR словари и триада', () => {
  const mkConfig = (lang: 'de' | 'fr') => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.dictionaries.languages = [lang];
    return cfg;
  };
  const story = (body: string): string => `---
id: US-900
type: user-story
title: T
status: draft
---

# T

${body}

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

  it('DE: триада Als…möchte…damit и слово-туман schnell', () => {
    const report = runStructural(
      [
        {
          path: 'de.md',
          source: story(
            'Als Nutzer möchte ich Slots sehen, damit ich planen kann. Das System ist schnell.',
          ),
        },
      ],
      mkConfig('de'),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-005');
    expect(ids).toContain('SA-STR-006');
  });

  it('FR: триада En tant que…je veux…afin que и слово-туман convivial', () => {
    const report = runStructural(
      [
        {
          path: 'fr.md',
          source: story(
            "En tant qu'utilisateur, je veux voir les créneaux, afin de planifier. L'interface est conviviale.",
          ),
        },
      ],
      mkConfig('fr'),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-005');
    expect(ids).toContain('SA-STR-006');
  });
});

describe('F-33.1: SA-STR-034 измеримость NFR', () => {
  const docNfr = (body: string): string => `---
id: NFR-900
type: nfr
title: T
status: draft
---

# T

## Формулировка

${body}

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;
  const run034 = (body: string) =>
    (
      runStructural([{ path: 'nfr.md', source: docNfr(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-034');

  it('NFR без порога — warn; с порогом/процентом — чисто; не-NFR не проверяется', () => {
    expect(run034('Система должна поддерживать работу в пиковые часы.')).toHaveLength(1);
    expect(run034('Система должна быть доступна не менее 99,9% времени.')).toHaveLength(0);
    expect(run034('Система должна отвечать в течение 2 секунд.')).toHaveLength(0);
    const usDoc = docNfr('Система должна поддерживать работу в пиковые часы.')
      .replace('id: NFR-900', 'id: US-900')
      .replace('type: nfr', 'type: user-story');
    const report = runStructural(
      [{ path: 'us.md', source: usDoc }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect((report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-034')).toEqual(
      [],
    );
  });

  // F-44.3: среднее время отклика вместо перцентиля — отдельная диагностика 034.
  it('F-44.3: «в среднем» без p95 флагается, с перцентилем — чисто', () => {
    const averaged = run034('Система должна иметь среднее время отклика 200 мс.');
    expect(averaged).toHaveLength(1);
    expect(averaged[0]?.message).toContain('перцентиля');
    expect(run034('Система должна иметь время отклика p95 < 200 мс.')).toHaveLength(0);
    expect(run034('Система должна отвечать в течение 2 секунд.')).toHaveLength(0);
  });
});

describe('F-30.5: SA-STR-036 AC без покрытия', () => {
  const doc036 = `---
id: US-970
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Отвечает за 2 секунды.
- AC2: Показывает ошибку при пустом вводе.

## Негативный сценарий

Ошибка ввода.
`;
  const run036 = (acIds?: string[]) =>
    (
      runStructural([{ path: 'a.md', source: doc036 }], structuredClone(DEFAULT_CONFIG), {
        traceRequirementIds: ['US-970'],
        traceCoveredAcIds: acIds,
      }).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-036');

  it('без trace-контура правило выключено; с AC1 покрыт только AC2 флагается', () => {
    expect(run036(undefined)).toEqual([]);
    expect(run036(['US-970.AC1'])).toHaveLength(1);
    expect(run036(['US-970.AC1', 'US-970.AC2'])).toEqual([]);
    expect(run036([])).toHaveLength(2);
  });
});

describe('F-30.2: SA-STR-042 use-case без альтернатив', () => {
  const doc042 = (body: string): string => `---
id: UC-900
type: use-case
title: Заказ
status: draft
---

# Заказ

${body}

## Критерии приёмки

- AC1: за 2 с.

## Негативный сценарий

Ошибка ввода.
`;
  const run042 = (body: string) =>
    (
      runStructural([{ path: 'uc.md', source: doc042(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-042');

  it('UC без альтернативного потока/исключений — warn; с альтернативой — чисто; не-UC не проверяется', () => {
    expect(run042('Система обрабатывает заказ пользователя.')).toHaveLength(1);
    expect(run042('Альтернативный поток: при ошибке показывается сообщение.')).toHaveLength(0);
    expect(run042('Исключение: если товар не найден — отказ.')).toHaveLength(0);
    const usDoc = doc042('Система обрабатывает заказ.')
      .replace('id: UC-900', 'id: US-900')
      .replace('type: use-case', 'type: user-story');
    const us = runStructural([{ path: 'us.md', source: usDoc }], structuredClone(DEFAULT_CONFIG));
    expect((us.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-042')).toEqual([]);
  });
});

describe('F-33.3: SA-STR-041 Gherkin-сценарии', () => {
  const doc041 = (body: string): string => `---
id: US-992
type: user-story
title: T
status: draft
---

# T

## Формулировка

${body}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run041 = (body: string) =>
    (
      runStructural([{ path: 'a.md', source: doc041(body) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-041');

  it('Scenario без Then и без When — warn; полный сценарий и RU-ключевые слова — чисто', () => {
    expect(run041('Scenario: Вход\n  Given пользователь\n  When вход\n')).toHaveLength(1);
    expect(run041('Scenario: Вход\n  Given пользователь\n  Then результат\n')).toHaveLength(1);
    expect(
      run041('Scenario: Вход\n  Given пользователь\n  When вход\n  Then результат\n'),
    ).toHaveLength(0);
    expect(
      run041('Сценарий: Вход\n  Дано пользователь\n  Когда вход\n  Тогда результат\n'),
    ).toHaveLength(0);
    expect(run041('Обычный текст без сценариев.')).toHaveLength(0);
  });
});

describe('F-34.2: SA-STR-040 PlantUML/Graphviz', () => {
  const doc040 = (block: string): string => `---
id: FR-001
type: prd
title: T
status: draft
---

# T

${block}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run040 = (block: string) =>
    (
      runStructural([{ path: 'a.md', source: doc040(block) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-040');

  it('незакрытый PlantUML, Graphviz без digraph и небаланс скобок — warn; валидные — чисто', () => {
    expect(run040('```plantuml\n@startuml\nclass A\n```')).toHaveLength(1);
    expect(run040('```plantuml\n@startuml\nclass A\n@enduml\n```')).toHaveLength(0);
    expect(run040('```dot\nA -> B;\n```')).toHaveLength(1);
    expect(run040('```dot\ndigraph G {\n  A -> B;\n}\n```')).toHaveLength(0);
    expect(run040('```graphviz\ndigraph G {\n  A -> B;\n```')).toHaveLength(1);
    expect(run040('Обычный текст.')).toHaveLength(0);
  });
});

describe('F-33.3: SA-STR-045 диаграммы состояний Mermaid', () => {
  const doc045 = (block: string): string => `---
id: FR-001
type: prd
title: T
status: draft
---

# T

${block}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run045 = (block: string) =>
    (
      runStructural([{ path: 'a.md', source: doc045(block) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-045');

  it('тупиковое и недостижимое состояния — warn; валидная диаграмма и не-state — чисто', () => {
    const dead = run045('```mermaid\nstateDiagram-v2\n  [*] --> Draft\n  Draft --> Review\n```');
    expect(dead).toHaveLength(1);
    expect(dead[0]?.message).toContain('тупиковое состояние Review');

    const unreachable = run045(
      '```mermaid\nstateDiagram-v2\n  [*] --> Draft\n  Draft --> [*]\n  Orphan --> Done\n```',
    );
    const msgs = unreachable.map((d) => d.message).join(' | ');
    expect(msgs).toContain('состояние Orphan недостижимо');
    expect(msgs).toContain('состояние Done недостижимо');
    expect(msgs).toContain('тупиковое состояние Done');
    expect(msgs).not.toContain('тупиковое состояние Orphan');

    expect(
      run045(
        '```mermaid\nstateDiagram-v2\n  [*] --> Draft\n  Draft --> Review\n  Review --> [*]\n```',
      ),
    ).toHaveLength(0);
    expect(run045('```mermaid\nflowchart LR\n  A --> B\n```')).toHaveLength(0);
    expect(run045('Обычный текст.')).toHaveLength(0);
  });

  // F-67.1: livelock (SCC без выхода), error-exit и bounded-достижимость.
  const run045Cfg = (block: string, mutate: (c: typeof DEFAULT_CONFIG) => void) => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    mutate(cfg);
    return (
      runStructural([{ path: 'a.md', source: doc045(block) }], cfg).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-045');
  };

  it('F-67.1: livelock-цикл без выхода в terminal детектируется, цикл с выходом — нет', () => {
    const closed = run045('```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> A\n```');
    const live = closed.find((d) => d.message.includes('livelock-цикл'));
    expect(live).toBeDefined();
    expect(live?.message).toContain('A');
    expect(live?.message).toContain('B');

    const withExit = run045(
      '```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> A\n  B --> [*]\n```',
    );
    expect(withExit.some((d) => d.message.includes('livelock'))).toBe(false);
  });

  it('F-67.1: requireErrorExit требует error-лейбл на переходе в [*]', () => {
    const noError = run045Cfg('```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> [*]\n```', (c) => {
      c.diagrams.requireErrorExit = true;
    });
    expect(noError.some((d) => d.message.includes('terminal-состояние A без error-перехода'))).toBe(
      true,
    );

    const withLabel = run045Cfg(
      '```mermaid\nstateDiagram-v2\n  [*] --> A\n  A -->|on error| [*]\n```',
      (c) => {
        c.diagrams.requireErrorExit = true;
      },
    );
    expect(withLabel.some((d) => d.message.includes('error-перехода'))).toBe(false);
  });

  it('F-67.1: maxReachabilitySteps детектирует слишком дальние состояния', () => {
    const far = run045Cfg(
      '```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> B\n  B --> C\n  C --> [*]\n```',
      (c) => {
        c.diagrams.maxReachabilitySteps = 1;
      },
    );
    const bounded = far.find((d) => d.message.includes('достигается за 2 переходов (>1)'));
    expect(bounded).toBeDefined();

    const near = run045Cfg('```mermaid\nstateDiagram-v2\n  [*] --> A\n  A --> [*]\n```', (c) => {
      c.diagrams.maxReachabilitySteps = 3;
    });
    expect(near.some((d) => d.message.includes('переходов (>'))).toBe(false);
  });
});

describe('F-34.2: SA-STR-046 BPMN-блоки', () => {
  const doc046 = (block: string): string => `---
id: FR-002
type: prd
title: T
status: draft
---

# T

${block}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run046 = (block: string) =>
    (
      runStructural([{ path: 'a.md', source: doc046(block) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-046');

  it('валидный BPMN — чисто; дубли ID, висячие sequenceFlow, недостижимые узлы и нет process/start/end — warn', () => {
    const valid =
      '```bpmn\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">\n  <bpmn:process id="P1">\n    <bpmn:startEvent id="Start"/>\n    <bpmn:userTask id="Approve"/>\n    <bpmn:endEvent id="End"/>\n    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Approve"/>\n    <bpmn:sequenceFlow id="F2" sourceRef="Approve" targetRef="End"/>\n  </bpmn:process>\n</bpmn:definitions>\n```';
    expect(run046(valid)).toHaveLength(0);

    const noProcess = run046(
      '```bpmn\n<bpmn:definitions xmlns:bpmn="x"><bpmn:task id="T1"/></bpmn:definitions>\n```',
    );
    expect(noProcess.some((d) => d.message.includes('не найден элемент process'))).toBe(true);

    const bad = run046(
      '```bpmn\n<bpmn:definitions xmlns:bpmn="x">\n<bpmn:process id="P1">\n<bpmn:startEvent id="S"/>\n<bpmn:task id="A"/>\n<bpmn:task id="A"/>\n<bpmn:task id="Orphan"/>\n<bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Missing"/>\n<bpmn:sequenceFlow id="F2" sourceRef="A"/>\n</bpmn:process>\n</bpmn:definitions>\n```',
    );
    const msgs = bad.map((d) => d.message).join(' | ');
    expect(msgs).toContain('дублирующийся id «A»');
    expect(msgs).toContain('targetRef «Missing»');
    expect(msgs).toContain('без targetRef');
    expect(msgs).toContain('нет endEvent');
    expect(msgs).toContain('элемент Orphan недостижим от startEvent');

    expect(run046('```xml\n<root><a/></root>\n```')).toHaveLength(0);
    expect(run046('Обычный текст.')).toHaveLength(0);
  });
});

describe('F-33.2: SA-STR-039 кросс-документные противоречия', () => {
  const doc = (id: string, body: string): string => `---
id: ${id}
type: prd
title: T
status: draft
---

# T

## Формулировка

${body}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run039 = (docs: { path: string; source: string }[]) =>
    runStructural(docs, structuredClone(DEFAULT_CONFIG)).files.map((f) => ({
      path: f.path,
      ids: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-039').map((d) => d.message),
    }));

  it('«должен» и «не должен» об одном предикате в разных документах — warn; одинаковые полярности — чисто', () => {
    const conflict = run039([
      {
        path: 'a.md',
        source: doc('FR-01', 'Система должна сохранять журнал входов в базу данных.'),
      },
      {
        path: 'b.md',
        source: doc('FR-02', 'Система не должна сохранять журнал входов в базу данных.'),
      },
    ]);
    expect(conflict[0]?.ids.join(' ')).toContain('b.md');
    expect(conflict[1]?.ids.join(' ')).toContain('a.md');

    const same = run039([
      {
        path: 'a.md',
        source: doc('FR-01', 'Система должна сохранять журнал входов в базу данных.'),
      },
      {
        path: 'b.md',
        source: doc('FR-02', 'Система должна сохранять журнал входов в базу данных.'),
      },
    ]);
    expect(same.every((r) => r.ids.length === 0)).toBe(true);

    const unrelated = run039([
      {
        path: 'a.md',
        source: doc('FR-01', 'Система должна сохранять журнал входов в базу данных.'),
      },
      { path: 'b.md', source: doc('FR-02', 'The system must not send emails without consent.') },
    ]);
    expect(unrelated.every((r) => r.ids.length === 0)).toBe(true);
  });
});

describe('F-33.3: SA-STR-050 таблицы истинности/решений', () => {
  const doc = (body = ''): string =>
    `---\nid: FR-906\ntype: prd\ntitle: Скидки\nstatus: draft\n---\n\n# Скидки\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run050 = (src: string) =>
    (
      runStructural([{ path: 'dt.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-050');
  const table = (heading: string, rows: string[]): string =>
    doc(
      [
        `## ${heading}`,
        '',
        '| Сумма >= 10000 | Клиент постоянный | Результат |',
        '| --- | --- | --- |',
        ...rows,
      ].join('\n'),
    );

  it('валидная таблица решений и обычная таблица — чисто', () => {
    expect(
      run050(
        table('Таблица истинности', ['| да | да | скидка 10% |', '| нет | да | без скидки |']),
      ),
    ).toHaveLength(0);
    expect(
      run050(table('Обычная таблица', ['| да | да | |', '| да | да | скидка 20% |'])),
    ).toHaveLength(0);
  });

  it('противоречивые строки, пустая ячейка и отсутствие колонки результата — warn', () => {
    const contra = run050(
      table('Таблица истинности', ['| да | да | скидка 10% |', '| да | да | скидка 20% |']),
    );
    expect(contra.some((d) => d.message.includes('одинаковые условия дают разный результат'))).toBe(
      true,
    );
    expect(
      run050(table('Таблица решений', ['| да |  | скидка 10% |'])).some((d) =>
        d.message.includes('пустые ячейки'),
      ),
    ).toBe(true);
    const noOutcome = run050(
      doc(
        '## Таблица решений\n\n| Сумма | Клиент | Статус |\n| --- | --- | --- |\n| да | да | новый |',
      ),
    );
    expect(noOutcome.some((d) => d.message.includes('нет колонки результата'))).toBe(true);
  });

  // F-43.2: полнота комбинаций условий (декартово произведение значений колонок).
  it('F-43.2: неполная таблица — warn с счётчиком; полная и wildcard-таблицы — чисто', () => {
    const incomplete = run050(
      table('Таблица решений', [
        '| да | да | скидка 10% |',
        '| да | нет | скидка 5% |',
        '| нет | да | без скидки |',
      ]),
    );
    expect(incomplete.some((d) => d.message.includes('покрыто 3 из 4 комбинаций условий'))).toBe(
      true,
    );
    const complete = run050(
      table('Таблица решений', [
        '| да | да | скидка 10% |',
        '| да | нет | скидка 5% |',
        '| нет | да | без скидки |',
        '| нет | нет | без скидки |',
      ]),
    );
    expect(complete).toHaveLength(0);
    // Wildcard («любое») покрывает диапазон — полнота не требуется.
    const wildcard = run050(
      table('Таблица решений', ['| да | да | скидка 10% |', '| нет | любое | без скидки |']),
    );
    expect(wildcard).toHaveLength(0);
  });
});

describe('F-33.3: SA-STR-051 аспекты сценариев (opt-in)', () => {
  const doc = (body: string): string =>
    `---\nid: US-907\ntype: user-story\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nКак пользователь, я хочу оплачивать, чтобы был результат.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run051 = (src: string, enabled = true) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.requirements.requireScenarioAspects = enabled;
    return (
      runStructural([{ path: 'us.md', source: src }], config).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-051');
  };
  it('off по умолчанию; неполный сценарий перечисляет отсутствующие аспекты; полный — чисто', () => {
    const thin = doc(
      '## Сценарий оплаты\n\nGiven заказ создан. When покупатель оплачивает. Then заказ оплачен.',
    );
    expect(run051(thin, false)).toHaveLength(0);
    const flagged = run051(thin);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.message).toContain('границы');
    expect(flagged[0]?.message).toContain('авторизация');
    expect(flagged[0]?.message).toContain('конкурентность');
    const full = doc(
      [
        '## Сценарий оплаты',
        '',
        'Предусловие: заказ создан, пользователь авторизован с правом оплаты.',
        'Граница: сумма на границе минимума, пустое значение обрабатывается.',
        'When покупатель оплачивает параллельно из двух вкладок (конкурентность, блокировка записи).',
        'Then заказ оплачен, постусловие: статус Paid.',
      ].join('\n'),
    );
    expect(run051(full)).toHaveLength(0);
    expect(run051(doc('Обычный текст без сценария.'))).toHaveLength(0);
  });
});

describe('F-33.3: SA-STR-054 обязательные позитивная/негативная ветки (opt-in)', () => {
  const doc = (body: string, type = 'user-story', id = 'US-908'): string =>
    `---\nid: ${id}\ntype: ${type}\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nКак пользователь, я хочу оплачивать, чтобы был результат.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
  const run054 = (src: string, enabled = true) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.requirements.requireScenarioBranches = enabled;
    return (
      runStructural([{ path: 'us.md', source: src }], config).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-054');
  };
  it('off по умолчанию; без явных веток перечисляет обе; с обеими ветками — чисто; не-US/UC не проверяется', () => {
    const bare = doc('Обычный текст: ошибка ввода не описана отдельно.');
    expect(run054(bare, false)).toHaveLength(0);
    const flagged = run054(bare);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.message).toContain('позитивной ветки');
    expect(flagged[0]?.message).toContain('негативной ветки');
    const both = doc(
      '## Основной сценарий\n\nПокупатель оплачивает, заказ оплачен.\n\n## Негативный сценарий\n\nОшибка оплаты: платёж отклоняется.',
    );
    expect(run054(both)).toHaveLength(0);
    const onlyNegative = doc(
      '## Негативный сценарий\n\nОшибка оплаты: платёж отклоняется.',
      'use-case',
      'UC-908',
    );
    const negOnly = run054(onlyNegative);
    expect(negOnly).toHaveLength(1);
    expect(negOnly[0]?.message).toContain('позитивной ветки');
    expect(negOnly[0]?.message).not.toContain('негативной ветки —');
    const fr = doc('Обычный текст без веток.', 'prd', 'FR-908');
    expect(run054(fr)).toHaveLength(0);
  });
});

describe('F-46.1: SA-STR-055 решение под видом требования', () => {
  const doc = (body: string, extraFm = ''): string =>
    `---\nid: US-920\ntype: user-story\ntitle: T\nstatus: draft\n${extraFm}---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run055 = (src: string) =>
    (
      runStructural([{ path: 'us.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-055');

  it('нормативное «использовать Redis» флагается; поведение без технологии — чисто', () => {
    const flagged = run055(doc('Система должна использовать Redis для кэширования сессий.'));
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.message).toContain('Redis');
    expect(run055(doc('Система должна отвечать в течение 2 секунд.'))).toHaveLength(0);
    // Упоминание без модальности/глагола использования — не smell.
    expect(run055(doc('Кэш Redis ускоряет чтение ответов для оператора.'))).toHaveLength(0);
  });

  it('allowlist: раздел ограничений и frontmatter designConstraints подавляют правило', () => {
    const inConstraints = run055(
      doc('## Ограничения проектирования\n\nСистема должна использовать Redis для кэширования.'),
    );
    expect(inConstraints).toHaveLength(0);
    const withField = run055(
      doc(
        'Система должна использовать PostgreSQL для хранения заказов.',
        'designConstraints: стек зафиксирован архитектурой\n',
      ),
    );
    expect(withField).toHaveLength(0);
  });
});

describe('F-34.2: SA-STR-053 UML classDiagram', () => {
  const doc = (body = ''): string =>
    `---\nid: FR-908\ntype: prd\ntitle: Модель классов\nstatus: draft\n---\n\n# Модель классов\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run053 = (src: string) =>
    (
      runStructural([{ path: 'uml.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-053');
  const cls = (lines: string[]): string =>
    doc(['```mermaid', 'classDiagram', ...lines, '```'].join('\n'));

  it('валидная classDiagram и неявные классы без объявлений — чисто', () => {
    expect(
      run053(
        cls([
          '  class Order {',
          '    +int id',
          '    +String code',
          '  }',
          '  class Customer {',
          '    +int id',
          '  }',
          '  Customer "1" --> "*" Order : размещает',
        ]),
      ),
    ).toHaveLength(0);
    expect(run053(cls(['  Animal --> Dog : наследует']))).toHaveLength(0);
  });

  it('висячий класс, дубль члена и незакрытый блок — warn', () => {
    const diags = run053(
      cls(['  class Order {', '    +int id', '    +int id', '  }', '  Order --> Ghost : связь']),
    );
    expect(diags.some((d) => d.message.includes('дублируется член Order.id'))).toBe(true);
    expect(diags.some((d) => d.message.includes('класс «Ghost» в связи не объявлен'))).toBe(true);
    const unclosed = run053(cls(['  class Order {', '    +int id']));
    expect(unclosed.some((d) => d.message.includes('незакрытый блок класса Order'))).toBe(true);
  });
});

describe('F-34.2: SA-STR-052 UML sequenceDiagram', () => {
  const doc = (body = ''): string =>
    `---\nid: FR-907\ntype: prd\ntitle: Последовательность\nstatus: draft\n---\n\n# Последовательность\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run052 = (src: string) =>
    (
      runStructural([{ path: 'uml.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-052');
  const seq = (lines: string[]): string =>
    doc(['```mermaid', 'sequenceDiagram', ...lines, '```'].join('\n'));

  it('валидная sequence и неявные участники без объявлений — чисто', () => {
    expect(
      run052(
        seq([
          '  participant Buyer',
          '  participant Shop',
          '  Buyer->>Shop: запрос',
          '  Shop-->>Buyer: ответ',
          '  loop Повтор',
          '    Buyer->>Shop: ещё раз',
          '  end',
        ]),
      ),
    ).toHaveLength(0);
    expect(run052(doc('```mermaid\ngraph TD\n A --> B\n```'))).toHaveLength(0);
    expect(run052(seq(['  Buyer->>Shop: запрос']))).toHaveLength(0);
  });

  it('висячий участник, дубль и незакрытый loop — warn', () => {
    const diags = run052(
      seq([
        '  participant Buyer',
        '  participant Buyer',
        '  Buyer->>Ghost: запрос',
        '  loop Повтор',
        '    Buyer->>Buyer: ещё раз',
      ]),
    );
    expect(diags.some((d) => d.message.includes('дублируется участник «Buyer»'))).toBe(true);
    expect(diags.some((d) => d.message.includes('участник «Ghost» в сообщении не объявлен'))).toBe(
      true,
    );
    expect(diags.some((d) => d.message.includes('незакрытый блок'))).toBe(true);
  });

  it('F-34.2 (остаток): жизненный цикл — deactivate без activate, сообщение после destroy, незакрытая активация', () => {
    const ok = run052(
      seq([
        '  participant Buyer',
        '  participant Shop',
        '  Buyer->>+Shop: запрос',
        '  Shop-->>Buyer: ответ',
        '  Buyer->>-Shop: завершено',
        '  activate Buyer',
        '  Buyer->>Shop: ещё раз',
        '  deactivate Buyer',
      ]),
    );
    expect(ok).toHaveLength(0);
    const bad = run052(
      seq([
        '  participant Buyer',
        '  participant Shop',
        '  deactivate Shop',
        '  Buyer->>Shop: запрос',
        '  destroy Shop',
        '  destroy Shop',
        '  Buyer->>Shop: после destroy',
        '  activate Buyer',
      ]),
    );
    expect(bad.some((d) => d.message.includes('без предшествующего activate'))).toBe(true);
    expect(bad.some((d) => d.message.includes('сообщение уничтоженному участнику «Shop»'))).toBe(
      true,
    );
    expect(bad.some((d) => d.message.includes('повторный destroy'))).toBe(true);
    expect(bad.some((d) => d.message.includes('активация участника «Buyer» не закрыта'))).toBe(
      true,
    );
  });
});

describe('F-34.2: SA-STR-049 DFD-диаграммы', () => {
  const doc = (body = ''): string =>
    `---\nid: FR-905\ntype: prd\ntitle: Потоки данных\nstatus: draft\n---\n\n# Потоки данных\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run049 = (src: string) =>
    (
      runStructural([{ path: 'dfd.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-049');
  const dfd = (lines: string[]): string => doc(['```dfd', ...lines, '```'].join('\n'));

  it('валидная DFD и обычная прозовая диаграмма — чисто', () => {
    expect(
      run049(
        dfd([
          'EXTERNAL Customer',
          'PROCESS 1.0 Обработка заказа',
          'STORE Orders',
          'Customer -> 1.0 Обработка заказа : заказ',
          '1.0 Обработка заказа -> STORE Orders : запись заказа',
          'STORE Orders -> 1.0 Обработка заказа : чтение заказа',
          '1.0 Обработка заказа -> Customer : подтверждение',
        ]),
      ),
    ).toHaveLength(0);
    expect(run049(doc('Обычный текст без dfd-блока.'))).toHaveLength(0);
  });

  it('висячий поток, дубль узла, поток без подписи и изолированный узел — warn', () => {
    const diags = run049(
      dfd([
        'EXTERNAL Customer',
        'EXTERNAL Customer',
        'PROCESS 1.0 Обработка',
        'STORE Orders',
        'Customer -> 1.0',
        '1.0 -> GHOST : запись',
      ]),
    );
    expect(diags.some((d) => d.message.includes('дублируется узел «Customer»'))).toBe(true);
    expect(diags.some((d) => d.message.includes('поток без подписи'))).toBe(true);
    expect(diags.some((d) => d.message.includes('узел «GHOST» в потоке не объявлен'))).toBe(true);
    expect(diags.some((d) => d.message.includes('узел «Orders» изолирован'))).toBe(true);
    expect(run049(dfd([]))[0]?.message).toContain('нет узлов');
  });

  it('F-34.2 (остаток): поток в сам себя и дублирующийся поток — warn; разные подписи — чисто', () => {
    const self = run049(
      dfd([
        'EXTERNAL Customer',
        'PROCESS 1.0 Обработка',
        'Customer -> 1.0 : заказ',
        '1.0 -> 1.0 : повтор',
      ]),
    );
    expect(self.some((d) => d.message.includes('в сам себя'))).toBe(true);
    const dup = run049(
      dfd([
        'EXTERNAL Customer',
        'PROCESS 1.0 Обработка',
        'STORE Orders',
        'Customer -> 1.0 : заказ',
        'Customer -> 1.0 : заказ',
        '1.0 -> STORE Orders : запись',
      ]),
    );
    expect(dup.some((d) => d.message.includes('дублирующийся поток'))).toBe(true);
    const distinct = run049(
      dfd([
        'EXTERNAL Customer',
        'PROCESS 1.0 Обработка',
        'STORE Orders',
        'Customer -> 1.0 : заказ',
        '1.0 -> STORE Orders : запись',
        '1.0 -> STORE Orders : журнал',
      ]),
    );
    expect(distinct).toHaveLength(0);
  });
});

describe('F-34.3: SA-STR-048 модель данных ER и инварианты', () => {
  const doc = (body = '', fmExtra = ''): string =>
    `---\nid: FR-904\ntype: prd\ntitle: Модель данных\nstatus: draft\n${fmExtra}---\n\n# Модель данных\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run048 = (src: string) =>
    (
      runStructural([{ path: 'er.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-048');
  const er = (body: string): string => `\`\`\`mermaid\nerDiagram\n${body}\n\`\`\``;

  it('корректная ER-диаграмма и инварианты — чисто', () => {
    expect(
      run048(
        doc(
          er(
            `  ORDER {\n    int id PK\n    string code\n  }\n  CUSTOMER {\n    int id PK\n  }\n  CUSTOMER ||--o{ ORDER : размещает`,
          ),
          'dataModel:\n  entities: [ORDER, CUSTOMER]\ninvariants:\n  - "сумма заказа неотрицательна"\n',
        ),
      ),
    ).toHaveLength(0);
  });

  it('CodeQL #10: суффикс PK/FK/UK без вложенного квантификатора (нет ReDoS)', () => {
    // Вложенный (?:\s*[...]+)* экспоненциально бэктрекал на «UK,,,,…!» и вешал проверку.
    const evil = run048(doc(er(`  ORDER {\n    int id PK${','.repeat(80)}!\n  }`)));
    expect(evil.some((d) => d.message.includes('нераспознанная строка диаграммы'))).toBe(true);
    // Многотокенный суффикс по-прежнему распознаётся как атрибут.
    const dup = run048(doc(er('  ORDER {\n    int id PK\n    int id PK, FK\n  }')));
    expect(dup.some((d) => d.message.includes('дублируется атрибут ORDER.id'))).toBe(true);
  });

  it('сверка диаграмм (ER/class/DFD) с dataModel.entities', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    const src = doc(
      '```mermaid\nclassDiagram\n  class Order {\n    +int id\n  }\n  class Ghost {\n    +int id\n  }\n```',
      'dataModel:\n  entities: [Order]\n',
    );
    const diags = (
      runStructural([{ path: 'er.md', source: src }], cfg).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-048');
    expect(
      diags.some((d) => d.message.includes('сущность «Ghost», которой нет в dataModel.entities')),
    ).toBe(true);
    expect(diags.some((d) => d.message.includes('сущность «Order», которой нет'))).toBe(false);
  });

  it('висячая сущность, дубль атрибута, связь без подписи и пустой инвариант — warn', () => {
    const dangling = run048(
      doc(
        er(
          `  ORDER {\n    int id PK\n    int id\n  }\n  CUSTOMER ||--o{ ORDER : размещает\n  ORDER ||--o{ GHOST : без_подписи`,
        ),
        'dataModel:\n  entities: [ORDER, CUSTOMER]\n',
      ),
    );
    expect(dangling.some((d) => d.message.includes('дублируется атрибут ORDER.id'))).toBe(true);
    expect(dangling.some((d) => d.message.includes('сущность GHOST в связи не объявлена'))).toBe(
      true,
    );
    expect(run048(doc(er('ORDER ||--o{ CUSTOMER : размещает')))).toHaveLength(0);
    expect(
      run048(doc('', 'invariants: []\n')).some((d) =>
        d.message.includes('Инварианты данных пусты'),
      ),
    ).toBe(true);
    expect(
      run048(doc('', 'invariants:\n  - ""\n')).some((d) =>
        d.message.includes('Инвариант данных пуст'),
      ),
    ).toBe(true);
  });
});

describe('F-33.2: SA-STR-043 диапазоны, допуски и статусные противоречия', () => {
  const doc = (id: string, body: string): string => `---
id: ${id}
type: prd
title: T
status: draft
---

# T

## Формулировка

${body}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run043 = (docs: { path: string; source: string }[]) =>
    runStructural(docs, structuredClone(DEFAULT_CONFIG)).files.map((f) => ({
      path: f.path,
      ids: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-043').map((d) => d.message),
    }));

  it('диапазоны и допуски одного параметра сверяются по обеим границам', () => {
    const res = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна отвечать от 2 до 5 секунд.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна отвечать от 3 до 5 секунд.') },
    ]);
    expect(res[0]?.ids.join(' ')).toContain('от 2 до 5 секунд vs от 3 до 5 секунд');
    expect(res[1]?.ids.join(' ')).toMatch(/a\.md:\d+/);
    const same = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна отвечать от 2 до 5 секунд.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна отвечать от 2000 до 5000 мс.') },
    ]);
    expect(same.every((r) => r.ids.length === 0)).toBe(true);
    const tol = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна хранить 10 ± 1 МБ данных.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна хранить 10 ± 2 МБ данных.') },
    ]);
    expect(tol[0]?.ids.join(' ')).toContain('10 ± 1 МБ vs 10 ± 2 МБ');
  });

  it('F-33.2 (остаток): недели/мкс/Мбит·с/кГц открывают новые сверки, равные значения в разных единицах — чисто', () => {
    const pairs: [string, string, boolean][] = [
      ['Система должна хранить данные 2 недели.', 'Система должна хранить данные 14 дней.', false],
      ['Система должна отвечать за 500 мкс.', 'Система должна отвечать за 0,5 мс.', false],
      ['Система должна передавать 100 Мбит/с.', 'Система должна передавать 1 Гбит/с.', true],
      [
        'Система должна работать на частоте 2 кГц.',
        'Система должна работать на частоте 3000 Гц.',
        true,
      ],
    ];
    for (const [first, second, conflict] of pairs) {
      const res = run043([
        { path: 'a.md', source: doc('FR-01', first) },
        { path: 'b.md', source: doc('FR-02', second) },
      ]);
      expect((res[0]?.ids.length ?? 0) > 0, `${first} / ${second}`).toBe(conflict);
    }
    // Диапазон в новых единицах: 1–2 недели vs 7–14 дней — равные границы, без предупреждения.
    const rangeSame = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна хранить данные от 1 до 2 недель.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна хранить данные от 7 до 14 дней.') },
    ]);
    expect(rangeSame.every((r) => r.ids.length === 0)).toBe(true);
  });

  it('противоположные статусы одного предиката в разных документах — warn, одинаковые — чисто', () => {
    const res = run043([
      { path: 'a.md', source: doc('FR-01', 'Оплата должна быть доступна за 2 секунды.') },
      { path: 'b.md', source: doc('FR-02', 'Оплата должна быть недоступна за 2 секунды.') },
    ]);
    expect(res[0]?.ids.join(' ')).toContain('Противоречие статуса с документом b.md:');
    expect(res[0]?.ids.join(' ')).toContain('доступна vs недоступна');
    expect(res[1]?.ids.join(' ')).toContain('a.md:');
    expect(
      run043([
        { path: 'a.md', source: doc('FR-01', 'Оплата должна быть доступна за 2 секунды.') },
        { path: 'b.md', source: doc('FR-02', 'Оплата должна быть доступна за 2 секунды.') },
      ]).every((r) => r.ids.length === 0),
    ).toBe(true);
  });
});

describe('F-33.2: SA-STR-043 числовые противоречия между документами', () => {
  const doc = (id: string, body: string): string => `---
id: ${id}
type: prd
title: T
status: draft
---

# T

## Формулировка

${body}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run043 = (docs: { path: string; source: string }[]) =>
    runStructural(docs, structuredClone(DEFAULT_CONFIG)).files.map((f) => ({
      path: f.path,
      ids: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-043').map((d) => d.message),
    }));

  // F-45.1: парафразные противоречия только при opt-in paraphraseContradictions.
  it('F-45.1: разные формулировки одного параметра — только с paraphraseContradictions', () => {
    const docs = [
      {
        path: 'a.md',
        source: doc('FR-01', 'Система должна ограничивать до 100 пользователей одновременно.'),
      },
      {
        path: 'b.md',
        source: doc('FR-02', 'Не более 50 concurrent users должно быть одновременно.'),
      },
    ];
    const off = run043(docs);
    expect(off[0]?.ids.join(' ')).not.toContain('парафразное противоречие');
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.requirements.paraphraseContradictions = true;
    const on = runStructural(docs, cfg).files.map((f) => ({
      path: f.path,
      ids: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-043').map((d) => d.message),
    }));
    expect((on[0]?.ids.join(' ') ?? '') + (on[1]?.ids.join(' ') ?? '')).toContain(
      'парафразное противоречие',
    );
  });

  it('разные значения одного параметра — warn с file:line конфликтующего документа', () => {
    const res = run043([
      {
        path: 'a.md',
        source: doc('FR-01', 'Система должна обрабатывать заказ за 2 секунды.'),
      },
      {
        path: 'b.md',
        source: doc('FR-02', 'Система должна обрабатывать заказ за 5 секунд.'),
      },
    ]);
    expect(res[0]?.ids.join(' ')).toMatch(/b\.md:\d+/);
    expect(res[0]?.ids.join(' ')).toContain('2 секунды vs 5 секунд');
    expect(res[1]?.ids.join(' ')).toMatch(/a\.md:\d+/);
    expect(res[1]?.ids.join(' ')).toContain('5 секунд vs 2 секунды');
  });

  it('единицы нормализуются: 2 секунды = 2000 мс, 99,9% = 99.9% — чисто; разные единицы — warn', () => {
    const sameTime = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна обрабатывать заказ за 2 секунды.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна обрабатывать заказ за 2000 мс.') },
    ]);
    expect(sameTime.every((r) => r.ids.length === 0)).toBe(true);

    const samePercent = run043([
      { path: 'a.md', source: doc('FR-01', 'Доступность должна быть не менее 99,9% времени.') },
      { path: 'b.md', source: doc('FR-02', 'Доступность должна быть не менее 99.9% времени.') },
    ]);
    expect(samePercent.every((r) => r.ids.length === 0)).toBe(true);

    const unitClash = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна обрабатывать заказ за 2 секунды.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна обрабатывать заказ за 2 минуты.') },
    ]);
    expect(unitClash[0]?.ids.join(' ')).toContain('2 секунды vs 2 минуты');
  });

  it('одинаковые значения и несвязанные формулировки — чисто', () => {
    const same = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна обрабатывать заказ за 2 секунды.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна обрабатывать заказ за 2 с.') },
    ]);
    expect(same.every((r) => r.ids.length === 0)).toBe(true);

    const unrelated = run043([
      { path: 'a.md', source: doc('FR-01', 'Система должна обрабатывать заказ за 2 секунды.') },
      { path: 'b.md', source: doc('FR-02', 'Система должна хранить журнал 30 дней.') },
    ]);
    expect(unrelated.every((r) => r.ids.length === 0)).toBe(true);
  });
});

describe('F-34.3: SA-STR-038 термин глоссария', () => {
  const termDoc = (term: string, body: string): string => `---
id: US-990
type: prd
title: Термин
status: draft
registry: term
${term}---

# Термин

${body}

## Критерии приёмки

- AC1: за 2 с.
`;
  const run038 = (docs: { path: string; source: string }[]) =>
    runStructural(docs, structuredClone(DEFAULT_CONFIG)).files.map((f) => ({
      path: f.path,
      ids: f.diagnostics.filter((d) => d.ruleId === 'SA-STR-038').map((d) => d.message),
    }));

  it('нет term/определения — warn; конфликт определений между документами — warn', () => {
    expect(run038([{ path: 't0.md', source: termDoc('', 'Текст.') }])[0]?.ids).toHaveLength(1);
    expect(run038([{ path: 't1.md', source: termDoc('term: заявка\n', '') }])[0]?.ids).toHaveLength(
      1,
    );
    // Одинаковые определения — чисто.
    const same = run038([
      { path: 'a.md', source: termDoc('term: заявка\n', 'Обращение клиента.') },
      {
        path: 'b.md',
        source: termDoc('term: заявка\n', 'Обращение клиента.').replace('US-990', 'US-991'),
      },
    ]);
    expect(same.every((r) => r.ids.length === 0)).toBe(true);
    // Разные определения — диагностика на каждом документе.
    const conflict = run038([
      { path: 'a.md', source: termDoc('term: заявка\n', 'Обращение клиента.') },
      {
        path: 'b.md',
        source: termDoc('term: заявка\n', 'Любой документ.').replace('US-990', 'US-991'),
      },
    ]);
    expect(conflict[0]?.ids.join(' ')).toContain('b.md');
    expect(conflict[1]?.ids.join(' ')).toContain('a.md');
  });

  it('F-34.3: онтология — синонимы и termRelations: конфликты, неизвестные цели/типы, самоссылки, циклы', () => {
    const base = (extra: string, body = 'Определение.') => termDoc(`term: заявка\n${extra}`, body);
    const selfSyn = run038([{ path: 'a.md', source: base('synonyms: [заявка]\n') }]);
    expect(selfSyn[0]?.ids.join(' ')).toContain('синоним совпадает с термином');

    const clash = run038([
      { path: 'a.md', source: base('synonyms: [обращение]\n') },
      {
        path: 'b.md',
        source: termDoc('term: обращение\n', 'Действие.').replace('US-990', 'US-991'),
      },
    ]);
    expect(clash[0]?.ids.join(' ')).toContain('совпадает с термином другого документа b.md');

    const dupSyn = run038([
      { path: 'a.md', source: base('synonyms: [запрос]\n') },
      {
        path: 'b.md',
        source: termDoc('term: обращение\nsynonyms: [запрос]\n', 'Действие.').replace(
          'US-990',
          'US-991',
        ),
      },
    ]);
    expect(dupSyn[0]?.ids.join(' ')).toContain('уже объявлен у термина');

    const okRel = run038([
      {
        path: 'a.md',
        source: base('termRelations:\n  - broader: обращение\n  - related: документ\n'),
      },
      {
        path: 'b.md',
        source: termDoc('term: обращение\n', 'Действие.').replace('US-990', 'US-991'),
      },
      { path: 'c.md', source: termDoc('term: документ\n', 'Файл.').replace('US-990', 'US-992') },
    ]);
    expect(okRel.every((r) => r.ids.length === 0)).toBe(true);

    const badRel = run038([
      {
        path: 'a.md',
        source: base('termRelations:\n  - broader: нечто\n  - magic: x\n  - related: заявка\n'),
      },
    ]);
    const badMsgs = badRel[0]?.ids.join(' | ') ?? '';
    expect(badMsgs).toContain('неопределённый термин «нечто»');
    expect(badMsgs).toContain('неизвестный тип связи «magic»');
    expect(badMsgs).toContain('ссылается на сам термин');

    const cyc = run038([
      { path: 'a.md', source: base('termRelations:\n  - broader: обращение\n') },
      {
        path: 'b.md',
        source: termDoc(
          'term: обращение\ntermRelations:\n  - broader: заявка\n',
          'Действие.',
        ).replace('US-990', 'US-991'),
      },
    ]);
    expect(cyc[0]?.ids.join(' ')).toContain('цикл отношений');
    expect(cyc[1]?.ids.join(' ')).toContain('цикл отношений');
  });

  it('F-34.3: запрещённый термин глоссария в диаграмме — warn SA-STR-038 с preferred', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.glossary = {
      terms: [{ preferred: 'заказ', forbidden: ['приказ покупки'] }],
      requireDefinitions: false,
    };
    const doc = `---\nid: US-996\ntype: user-story\ntitle: Заказ\nstatus: draft\n---\n\n# Заказ\n\nКак пользователь, я хочу оформить заказ, чтобы была польза.\n\n\`\`\`mermaid\ngraph TD\n  A[Приказ покупки] --> B[Заказ]\n\`\`\`\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const diags =
      runStructural([{ path: 'a.md', source: doc }], cfg).files[0]?.diagnostics.filter(
        (d) => d.ruleId === 'SA-STR-038',
      ) ?? [];
    expect(diags.some((d) => d.message.includes('использован в диаграмме'))).toBe(true);
    expect(diags[0]?.message).toContain('предпочитается «заказ»');
    // В обычной прозе тот же вариант ловит SA-STR-029, диаграммная ветка не дублирует.
    const prose =
      '---\nid: US-996\ntype: user-story\ntitle: Заказ\nstatus: draft\n---\n\n# Заказ\n\nКак пользователь, я хочу, чтобы приказ покупки оформлялся за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const prose038 =
      runStructural([{ path: 'a.md', source: prose }], cfg).files[0]?.diagnostics.filter(
        (d) => d.ruleId === 'SA-STR-038',
      ) ?? [];
    expect(prose038).toHaveLength(0);
  });

  it('F-34.3: glossary.requireDefinitions — термин глоссария без документа registry: term — warn при использовании', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.glossary = {
      terms: [{ preferred: 'заявка', forbidden: [] }],
      requireDefinitions: true,
    };
    const doc = `---\nid: US-995\ntype: user-story\ntitle: Заявка\nstatus: draft\n---\n\n# Заявка\n\nКак пользователь, я хочу создать заявку, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const noDef =
      runStructural([{ path: 'a.md', source: doc }], cfg).files[0]?.diagnostics.filter(
        (d) => d.ruleId === 'SA-STR-038',
      ) ?? [];
    expect(noDef).toHaveLength(1);
    expect(noDef[0]?.message).toContain('не определён');

    const withDef =
      runStructural(
        [
          { path: 'a.md', source: doc },
          { path: 'term.md', source: termDoc('term: заявка\n', 'Обращение клиента.') },
        ],
        cfg,
      )
        .files.find((f) => f.path === 'a.md')
        ?.diagnostics.filter((d) => d.ruleId === 'SA-STR-038') ?? [];
    expect(withDef).toHaveLength(0);

    // Синоним термина в term-документе тоже закрывает определение.
    const withSyn =
      runStructural(
        [
          { path: 'a.md', source: doc },
          {
            path: 'term.md',
            source: termDoc('term: обращение\nsynonyms: [заявка]\n', 'Действие клиента.'),
          },
        ],
        cfg,
      )
        .files.find((f) => f.path === 'a.md')
        ?.diagnostics.filter((d) => d.ruleId === 'SA-STR-038') ?? [];
    expect(withSyn).toHaveLength(0);

    const cfgOff = structuredClone(DEFAULT_CONFIG);
    cfgOff.glossary = {
      terms: [{ preferred: 'заявка', forbidden: [] }],
      requireDefinitions: false,
    };
    const off =
      runStructural([{ path: 'a.md', source: doc }], cfgOff).files[0]?.diagnostics.filter(
        (d) => d.ruleId === 'SA-STR-038',
      ) ?? [];
    expect(off).toHaveLength(0);
  });
});

describe('F-34.2: SA-STR-037 Mermaid', () => {
  const doc037 = (block: string): string => `---
id: US-980
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

${block}

## Критерии приёмки

- AC1: за 2 с.

## Негативный сценарий

Ошибка.
`;
  const run037 = (block: string) =>
    (
      runStructural([{ path: 'a.md', source: doc037(block) }], structuredClone(DEFAULT_CONFIG))
        .files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-037');

  it('висячий ID и небаланс — warn; валидная диаграмма со своим ID — чисто', () => {
    expect(run037('```mermaid\ngraph TD\n A[FR-99]\n```')).toHaveLength(1);
    expect(run037('```mermaid\ngraph TD\n A[US-980] --> B\n```')).toHaveLength(0);
    expect(run037('```mermaid\nA --> B\n```')).toHaveLength(1);
    expect(run037('```mermaid\ngraph TD\n A[broken --> B\n```')).toHaveLength(1);
    expect(run037('Обычный текст без диаграммы.')).toHaveLength(0);
    // F-34.3: кардинальность erDiagram (`o{`, `|{`) не считается незакрытым блоком.
    expect(
      run037(
        '```mermaid\nerDiagram\n  ORDER {\n    int id PK\n  }\n  CUSTOMER ||--o{ ORDER : размещает\n```',
      ),
    ).toHaveLength(0);
  });
});

describe('F-34.1: SA-STR-035 реестры', () => {
  const regDoc = (fmExtra: string, body = 'Текст записи.'): string => `---
id: US-960
type: prd
title: Запись реестра
status: draft
${fmExtra}---

# Запись

${body}

## Критерии приёмки

- AC1: за 2 с.

## Негативный сценарий

Ошибка.
`;
  const run035 = (src: string) =>
    (
      runStructural([{ path: 'reg.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-035');

  it('нет владельца, просрочка, ADR без связей — warn; корректная запись — чисто', () => {
    expect(run035(regDoc('registry: assumption\ndue: 2999-01-01\n'))).toHaveLength(1);
    expect(run035(regDoc('registry: risk\nowner: anna\ndue: 2020-01-01\n'))).toHaveLength(1);
    expect(run035(regDoc('registry: risk\nowner: anna\ndue: 2999-01-01\n'))).toHaveLength(0);
    expect(run035(regDoc('registry: adr\nowner: anna\n'))).toHaveLength(1);
    expect(run035(regDoc('registry: adr\nowner: anna\n', 'Решение связано с FR-01.'))).toHaveLength(
      0,
    );
    expect(run035(regDoc('', 'Обычный документ без реестра.'))).toHaveLength(0);
  });

  it('F-34.1: табличный реестр — нет колонки владельца / пустой владелец / формат и просрочка due / ADR без ссылки', () => {
    const table = (rows: string[], header = '| ID | Описание | Владелец | Срок | Статус |') =>
      regDoc(
        '',
        `## Реестр рисков\n\n${header}\n| --- | --- | --- | --- | --- |\n${rows.join('\n')}`,
      );
    expect(
      run035(
        table(
          ['| R-001 | Потеря данных | Иван | 2999-01-01 | открыт |'],
          '| ID | Описание | Срок | Статус |',
        ),
      ).some((d) => d.message.includes('нет колонки владельца')),
    ).toBe(true);
    expect(run035(table(['| R-001 | Потеря данных |  | 2999-01-01 | открыт |']))).toHaveLength(1);
    expect(
      run035(table(['| R-001 | Потеря данных |  | 2999-01-01 | открыт |']))[0]?.message,
    ).toContain('не указан владелец');
    const overdue = run035(table(['| R-001 | Потеря данных | Иван | 2020-01-01 | открыт |']));
    expect(overdue).toHaveLength(1);
    expect(overdue[0]?.message).toContain('просрочен');
    expect(run035(table(['| R-001 | Потеря данных | Иван | 2020-01-01 | закрыт |']))).toHaveLength(
      0,
    );
    expect(run035(table(['| R-001 | Потеря данных | Иван | 2999-01-01 | открыт |']))).toHaveLength(
      0,
    );
    const badDate = run035(table(['| R-001 | Потеря данных | Иван | 01.02.2026 | открыт |']));
    expect(badDate).toHaveLength(1);
    expect(badDate[0]?.message).toContain('ГГГГ-ММ-ДД');

    const adr = (row: string) =>
      regDoc(
        '',
        `## Реестр ADR\n\n| ID | Решение | Владелец | Ссылка |\n| --- | --- | --- | --- |\n${row}`,
      );
    const noLink = run035(adr('| ADR-001 | Своя БД | Иван | — |'));
    expect(noLink).toHaveLength(1);
    expect(noLink[0]?.message).toContain('без связи с требованиями');
    expect(run035(adr('| ADR-001 | Своя БД | Иван | FR-01 |'))).toHaveLength(0);
  });

  it('F-34.1: bullet-реестр — записи списком с полями владелец/срок/статус и ADR-ссылкой', () => {
    const bullets = (lines: string[]) => regDoc('', `## Реестр рисков\n\n${lines.join('\n')}`);
    const noOwner = run035(bullets(['- R-001: Потеря данных (срок: 2999-01-01, статус: открыт)']));
    expect(noOwner).toHaveLength(1);
    expect(noOwner[0]?.message).toContain('не указан владелец');
    const overdue = run035(
      bullets(['- R-001: Потеря данных (владелец: Анна, срок: 2020-01-01, статус: открыт)']),
    );
    expect(overdue).toHaveLength(1);
    expect(overdue[0]?.message).toContain('просрочен');
    expect(
      run035(
        bullets(['- R-001: Потеря данных (владелец: Анна, срок: 2020-01-01, статус: закрыт)']),
      ),
    ).toHaveLength(0);
    expect(
      run035(
        bullets(['- R-001: Потеря данных (владелец: Анна, срок: 2999-01-01, статус: открыт)']),
      ),
    ).toHaveLength(0);
    const adrNoLink = run035(regDoc('', '## Реестр ADR\n\n- ADR-001: Своя БД (владелец: Анна)'));
    expect(adrNoLink).toHaveLength(1);
    expect(adrNoLink[0]?.message).toContain('без связи с требованиями');
    expect(
      run035(regDoc('', '## Реестр ADR\n\n- ADR-001: Своя БД (владелец: Анна), см. FR-01')),
    ).toHaveLength(0);
  });

  it('F-34.1: section-реестр — подзаголовки-записи с полями Владелец/Срок/Статус', () => {
    const sec = (fields: string) =>
      regDoc('', `## Реестр допущений\n\n### A-001 Данные хранятся локально\n\n${fields}`);
    expect(
      run035(sec('- Срок: 2999-01-01\n- Статус: открыто\n')).some((d) =>
        d.message.includes('не указан владелец'),
      ),
    ).toBe(true);
    expect(run035(sec('- Владелец: Анна\n- Срок: 2999-01-01\n- Статус: открыто\n'))).toHaveLength(
      0,
    );
    expect(
      run035(sec('- Владелец: Анна\n- Срок: 2020-01-01\n- Статус: открыто\n')).some((d) =>
        d.message.includes('просрочен'),
      ),
    ).toBe(true);
    expect(run035(sec('- Владелец: Анна\n- Срок: 2020-01-01\n- Статус: принято\n'))).toHaveLength(
      0,
    );
  });
});

describe('F-34.1: жизненный цикл статусов реестров', () => {
  const regDoc = (fmExtra: string, body = 'Текст записи.'): string => `---
id: US-961
type: prd
title: Запись реестра
status: draft
${fmExtra}---

# Запись

${body}

## Критерии приёмки

- AC1: за 2 с.

## Негативный сценарий

Ошибка.
`;
  const run035 = (src: string) =>
    (
      runStructural([{ path: 'reg.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-035');

  it('неизвестный статус и недопустимый переход previousStatus — warn; допустимые — чисто', () => {
    // regDoc уже содержит status: draft — заменяем его, а не дублируем ключ YAML.
    const withStatus = (fmExtra: string, status: string, body?: string): string =>
      regDoc(fmExtra, body).replace('status: draft', `status: ${status}`);
    const unknown = run035(withStatus('registry: risk\nowner: anna\n', 'банановый'));
    expect(unknown.some((d) => d.message.includes('неизвестный статус'))).toBe(true);
    expect(run035(withStatus('registry: risk\nowner: anna\n', 'в работе'))).toHaveLength(0);
    expect(
      run035(
        withStatus('registry: adr\nowner: anna\npreviousStatus: proposed\n', 'accepted', 'FR-01.'),
      ),
    ).toHaveLength(0);
    const badTransition = run035(
      withStatus('registry: adr\nowner: anna\npreviousStatus: rejected\n', 'accepted', 'FR-01.'),
    );
    expect(badTransition.some((d) => d.message.includes('недопустимый переход'))).toBe(true);
    // Табличная запись: статус вне словаря вида.
    const table = run035(
      regDoc(
        '',
        '## Реестр рисков\n\n| ID | Владелец | Статус |\n| --- | --- | --- |\n| R-001 | Иван | банановый |',
      ),
    );
    expect(table.some((d) => d.message.includes('неизвестный статус'))).toBe(true);
    // Допущение на проверке — допустимый статус вида.
    expect(
      run035(
        regDoc(
          '',
          '## Реестр допущений\n\n### A-001 Данные локально\n\n- Владелец: Анна\n- Статус: на проверке\n',
        ),
      ),
    ).toHaveLength(0);
  });
});

describe('F-30.2: SA-STR-047 требование без бизнес-цели/источника', () => {
  const doc = (body = 'Система должна обрабатывать заказ за 2 секунды.', fmExtra = ''): string =>
    `---\nid: FR-903\ntype: prd\ntitle: Заказ\nstatus: draft\n${fmExtra}---\n\n# Заказ\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run047 = (src: string, enabled = true) => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.requirements.requireBusinessGoal = enabled;
    return (
      runStructural([{ path: 'fr.md', source: src }], config).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-047');
  };
  it('off по умолчанию; без цели/источника — warn; frontmatter/секция/ссылка — чисто', () => {
    expect(run047(doc(), false)).toHaveLength(0);
    expect(run047(doc())[0]?.message).toContain('без бизнес-цели');
    expect(run047(doc('', 'businessGoal: ускорение оформления\n'))).toHaveLength(0);
    expect(run047(doc('', 'source: BR-001\n'))).toHaveLength(0);
    expect(run047(doc('Бизнес-цель: ускорение оформления.'))).toHaveLength(0);
    expect(run047(doc('Источник: интервью с заказчиком.'))).toHaveLength(0);
    expect(run047(doc('Связано с BR-001.'))).toHaveLength(0);
    expect(run047(`${doc('', '')}\n## Бизнес-цель\n\nСократить время оформления.\n`)).toHaveLength(
      0,
    );
  });
});

describe('F-37.1: nfrCompleteness в summary.metrics', () => {
  const doc = (id: string, fm: string): string =>
    `---\nid: ${id}\ntype: nfr\ntitle: NFR\nstatus: draft\n${fm}---\n\n# NFR\n\nСистема должна отвечать за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const metrics = (docs: { path: string; source: string }[]) =>
    runStructural(docs, structuredClone(DEFAULT_CONFIG)).summary.metrics;
  it('null без NFR; 50% при одном полном и одном неполном; 100% при всех полных', () => {
    const plain = metrics([
      {
        path: 'a.md',
        source: doc('FR-01', '').replace('type: nfr', 'type: prd'),
      },
    ]);
    expect(plain?.nfrCompleteness).toBeNull();
    const full = doc(
      'NFR-001',
      'nfr:\n  attribute: performance\n  metric: p95\n  target: "не более 200 ms"\n  measurement: нагрузочный тест\n  conditions: 100 RPS\n  window: 5 минут\n',
    );
    const half = metrics([
      { path: 'full.md', source: full },
      { path: 'part.md', source: doc('NFR-002', 'nfr:\n  metric: p95\n') },
    ]);
    expect(half?.nfrCompleteness).toBe(50);
    expect(metrics([{ path: 'full.md', source: full }])?.nfrCompleteness).toBe(100);
  });
});

describe('P2-69: все AC-разделы, minScore и testability=null', () => {
  const docTwoAc = `---
id: US-950
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Отвечает за 2 секунды.
- AC2: Плохо сформулированный пункт.

## Дополнительные критерии приёмки

- AC3: Поддерживает 100 запросов за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

  it('P2-69.2: второй AC-раздел учитывается в testability (2 из 3 = 67%) и SA-STR-021', () => {
    const report = runStructural(
      [{ path: 'a.md', source: docTwoAc }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.metrics?.testability).toBe(67);
    const d021 = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-021');
    expect(d021).toHaveLength(1);
    expect(d021[0]?.range.start.line).toBe(15);
  });

  it('P2-69.2: при отсутствии AC-пунктов testability = null, а не 0', () => {
    const noAc = docTwoAc.replace(/## Критерии приёмки[\s\S]*?(?=## Негативный сценарий)/, '');
    const report = runStructural([{ path: 'a.md', source: noAc }], structuredClone(DEFAULT_CONFIG));
    expect(report.summary.metrics?.testability).toBeNull();
  });

  it('P2-69.3/P2-133: structured notices — diagnostics-truncated; отключения dedup по лимиту нет', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.thresholds.maxDiagnosticsPerRule = 2;
    const manyVague = docTwoAc.replace('действие', 'быстрое действие быстро и быстро');
    const report = runStructural([{ path: 'a.md', source: manyVague }], cfg);
    expect(
      report.notices?.some((n) => n.code === 'diagnostics-truncated' && n.ruleId === 'SA-STR-006'),
    ).toBe(true);

    // P2-112/P2-133: устаревший dedupMaxDocs не даёт notice — дубликаты находятся всегда.
    const cfgLimit = structuredClone(DEFAULT_CONFIG);
    cfgLimit.thresholds.dedupMaxDocs = 1;
    const limited = runStructural(
      [
        { path: 'a.md', source: docTwoAc },
        { path: 'b.md', source: docTwoAc.replace('US-950', 'US-951') },
      ],
      cfgLimit,
    );
    expect(limited.notice).toBeUndefined();
    expect(limited.notices ?? []).toEqual([]);
    expect(limited.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-STR-025')).toBe(
      true,
    );
  });

  it('P2-69.1: summary.minScore показывает худший файл при усреднении', () => {
    const good =
      '---\nid: US-951\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const bad = good.replace('id: US-951', 'id: US-952').replace('за 2 с.', 'плохо');
    const report = runStructural(
      [
        { path: 'good.md', source: good },
        { path: 'bad.md', source: bad },
      ],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.minScore).toBeLessThan(report.summary.score);
    expect(report.summary.minScore).toBe(
      Math.min(...(report.files.map((f) => f.score) as number[])),
    );
  });
});

// F-51.3: PM-поля MoSCoW/RICE валидируются SA-STR-004 как warn (формат, не наличие).
describe('F-51.3: PM-поля priority (MoSCoW) и rice в SA-STR-004', () => {
  const doc = (extraFm: string): string =>
    `---\nid: US-930\ntype: user-story\ntitle: T\nstatus: draft\n${extraFm}---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
  const run004 = (src: string) =>
    (
      runStructural([{ path: 'us.md', source: src }], structuredClone(DEFAULT_CONFIG)).files[0]
        ?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-004');

  it('priority must — чисто; неизвестное значение — warn про MoSCoW', () => {
    expect(run004(doc('priority: must\n'))).toHaveLength(0);
    const bad = run004(doc('priority: urgent-ish\n'));
    expect(bad).toHaveLength(1);
    expect(bad[0]?.message).toContain('MoSCoW');
    expect(bad[0]?.severity).toBe('warn');
  });

  it('rice: полный объект и плоские поля — чисто; неполный/невалидный — warn', () => {
    expect(
      run004(doc('rice:\n  reach: 100\n  impact: 2\n  confidence: 0.8\n  effort: 4\n')),
    ).toHaveLength(0);
    expect(
      run004(doc('riceReach: 100\nriceImpact: 1\nriceConfidence: 80\nriceEffort: 2\n')),
    ).toHaveLength(0);
    const partial = run004(doc('rice:\n  reach: 100\n  effort: 0\n'));
    expect(partial).toHaveLength(1);
    expect(partial[0]?.message).toContain('rice.impact');
    expect(partial[0]?.message).toContain('rice.effort');
    const badImpact = run004(
      doc('rice:\n  reach: 10\n  impact: 9\n  confidence: 120\n  effort: 1\n'),
    );
    expect(badImpact[0]?.message).toContain('rice.impact должно быть числом 0..3');
    expect(badImpact[0]?.message).toContain('rice.confidence');
  });
});

// F-43.3: opt-in проверка граничных AC и given/when/then (SA-STR-056).
describe('F-43.3: SA-STR-056 границы AC и триплеты given/when/then', () => {
  const doc = (acLines: string, negative = ''): string =>
    `---\nid: US-940\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n${acLines}\n\n## Негативный сценарий\n\n${negative || 'Ошибка ввода.'}\n`;
  const run056 = (src: string) => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.requirements.requireAcBoundaries = true;
    return (
      runStructural([{ path: 'us.md', source: src }], cfg).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-STR-056');
  };

  it('off по умолчанию; граница без негативной ветки флагается; с веткой — чисто', () => {
    const boundary = doc('- AC1: Отвечает не более чем за 2 секунды.');
    expect(
      (
        runStructural([{ path: 'us.md', source: boundary }], structuredClone(DEFAULT_CONFIG))
          .files[0]?.diagnostics ?? []
      ).filter((d) => d.ruleId === 'SA-STR-056'),
    ).toHaveLength(0);
    const flagged = run056(boundary);
    expect(flagged).toHaveLength(1);
    expect(flagged[0]?.message).toContain('без негативной ветки');
    expect(
      run056(
        doc(
          '- AC1: Отвечает не более чем за 2 секунды.',
          'При превышении 2 с запрос отклоняется с ошибкой.',
        ),
      ),
    ).toHaveLength(0);
  });

  it('неполный given/when/then флагается; полный триплет — чисто', () => {
    const partial = run056(
      doc(
        '- AC1: При условии существующей учётной записи, когда пользователь вводит пароль, система открывает главную страницу.',
        'Превышение лимита попыток блокирует доступ.',
      ),
    );
    expect(partial.some((d) => d.message.includes('given/when/then'))).toBe(true);
    const full = run056(
      doc(
        '- AC1: Дано: учётная запись существует; Когда: пользователь вводит верный пароль; Тогда: открывается главная страница.',
        'Превышение лимита попыток блокирует доступ.',
      ),
    );
    expect(full).toHaveLength(0);
  });
});

describe('F-05: метрики качества', () => {
  it('хорошая фикстура: completeness/clarity/testability/consistency заполнены, traceability=null', () => {
    const report = runStructural(
      [{ path: 'good/auth-login.md', source: fixture('good/auth-login.md') }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.metrics).toEqual({
      completeness: 100,
      clarity: 100,
      testability: 100,
      traceability: null,
      consistency: 100,
      ambiguityRate: 0,
      duplicateRate: 0,
      nfrCompleteness: null,
      penaltyPerRequirement: 0,
      penaltyPerThousandWords: 0,
    });
  });

  it('F-37.1: traceability считается при заданном trace-контуре; ambiguity/duplicate rates', () => {
    const dupDoc = (id: string): string =>
      `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const docs = [
      { path: 'a.md', source: dupDoc('US-950') },
      { path: 'b.md', source: dupDoc('US-951') },
    ];
    const cfg = structuredClone(DEFAULT_CONFIG);
    const withoutTrace = runStructural(docs, cfg);
    expect(withoutTrace.summary.metrics?.traceability).toBeNull();
    const withTrace = runStructural(docs, cfg, { traceRequirementIds: ['US-950'] });
    expect(withTrace.summary.metrics?.traceability).toBe(50);
    expect(withTrace.summary.metrics?.ambiguityRate).toBe(0);
    expect(withTrace.summary.metrics?.duplicateRate).toBe(100);
  });

  it('P1-25.2: testability — доля измеримых пунктов AC, а не «хоть один»', () => {
    const source = `---
id: US-901
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Критерии приёмки

- AC1: Отвечает за 2 секунды.
- AC2: Интерфейс удобный.
- AC3: Поддерживает 2 роли и OAuth 2.0.
- AC4: Всё быстро и качественно.

## Негативный сценарий

Ошибка ввода.
`;
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(report.summary.metrics?.testability).toBe(25);
  });

  // P2-113.1: completeness зависит от типа: UC без акторов/цели/потоков — не 100.
  it('P2-113.1: UC с одними 4 полями frontmatter — completeness 50, полный UC — 100', () => {
    const bareUc = `---\nid: UC-001\ntype: use-case\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nСистема должна принимать оплату.\n\n## Критерии приёмки\n\n- AC1: Оплата проходит за 2 с.\n`;
    const bare = runStructural(
      [{ path: 'uc.md', source: bareUc }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(bare.summary.metrics?.completeness).toBe(50);

    const fullUc = bareUc.replace(
      '## Критерии приёмки',
      '## Акторы\n\nОператор.\n\n## Цель\n\nЦель: принять оплату.\n\n## Основной поток\n\nШаг 1.\n\n## Альтернативные потоки и исключения\n\nОтказ терминала.\n\n## Критерии приёмки',
    );
    const full = runStructural(
      [{ path: 'uc.md', source: fullUc }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(full.summary.metrics?.completeness).toBe(100);
  });

  // P2-113.2: документ с SA-STR-028 без SA-STR-006 больше не clarity=100/ambiguityRate=0.
  it('P2-113.2: SA-STR-028 снижает clarity и поднимает ambiguityRate', () => {
    const source = `---
id: US-903
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

Система должен хранить записи и должен выдавать выписки.

## Критерии приёмки

- AC1: Проверяемо за 2 с.

## Негативный сценарий

Ошибка.
`;
    const report = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).toContain('SA-STR-028');
    const m = report.summary.metrics;
    expect(m?.clarity).toBeLessThan(100);
    expect(m?.ambiguityRate).toBe(100);
  });

  // P2-114: худший файл виден гейту только с minFileScore (opt-in); без него —
  // прежняя семантика среднего score. Плотность штрафа — рядом со scoreBreakdown.
  it('P2-114: 9 хороших + 1 катастрофический: minFileScore=70 → exit 1 при среднем score ≥90', () => {
    const good = (i: number): string =>
      `---\nid: US-10${i}\ntype: user-story\ntitle: T${i}\nstatus: draft\n---\n\n# T${i}\n\nКак пользователь, я хочу действие номер ${i} особым способом ${i}, чтобы была польза случаю ${i}.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const catastrophic =
      '---\nid: US-999\ntype: user-story\ntitle: Плохой\nstatus: draft\n---\n\n# Плохой\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n' +
      'Система работает быстро и удобно и просто и качественно. '.repeat(20) +
      '\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка.\n';
    const files = [
      ...Array.from({ length: 9 }, (_, i) => ({ path: `g${i}.md`, source: good(i) })),
      { path: 'bad.md', source: catastrophic },
    ];
    const base = structuredClone(DEFAULT_CONFIG);
    base.thresholds.maxDiagnosticsPerRule = 200;
    const legacy = runStructural(files, structuredClone(base));
    expect(legacy.summary.minScore).toBe(0);
    expect(legacy.summary.score).toBeGreaterThanOrEqual(base.thresholds.failUnder);
    expect(legacy.exitCode).toBe(0);

    const gated = structuredClone(base);
    gated.thresholds.minFileScore = 70;
    const withGate = runStructural(files, gated);
    expect(withGate.summary.minScore).toBe(0);
    expect(withGate.exitCode).toBe(1);

    // P2-114.2: плотность — сырой штраф на документ у катастрофы > 0.
    expect(withGate.summary.metrics?.penaltyPerRequirement).toBeGreaterThan(0);
    expect(withGate.summary.metrics?.penaltyPerThousandWords).not.toBeNull();
  });

  it('плохая фикстура: completeness и clarity ниже 100', () => {
    const report = runStructural(
      [{ path: 'bad/auth-login.md', source: fixture('bad/auth-login.md') }],
      structuredClone(DEFAULT_CONFIG),
    );
    const m = report.summary.metrics;
    expect(m).toBeDefined();
    expect(m?.completeness).toBeLessThan(100);
    expect(m?.clarity).toBeLessThan(100);
    expect(m?.consistency).toBeLessThan(100);
  });
});

describe('P2-56: лимит диагностик на правило с полным счётчиком', () => {
  const doc25 = `---
id: US-994
type: user-story
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

## Формулировка

Система должна быстро работать, быстро отвечать, быстро сохранять, быстро загружать, быстро отправлять, быстро проверять, быстро обновлять, быстро удалять, быстро создавать, быстро читать, быстро писать, быстро считать, быстро показывать, быстро скрывать, быстро искать, быстро находить, быстро менять, быстро хранить, быстро передавать, быстро получать, быстро обрабатывать, быстро запускать, быстро останавливать, быстро завершать и быстро открывать.

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

  it('25 вхождений SA-STR-006: 20 warn + info-notice «первые 20 из 25»', () => {
    const report = runStructural(
      [{ path: 'a.md', source: doc25 }],
      structuredClone(DEFAULT_CONFIG),
    );
    const diags006 = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-006');
    const warns = diags006.filter((d) => d.severity === 'warn');
    const infos = diags006.filter((d) => d.severity === 'info');
    expect(warns).toHaveLength(20);
    expect(infos).toHaveLength(1);
    expect(infos[0]?.message).toContain('первые 20 из 25');
    expect(report.summary.warnings).toBeGreaterThanOrEqual(20);
  });

  it('maxDiagnosticsPerRule из конфига меняет лимит; большой лимит показывает все', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.thresholds.maxDiagnosticsPerRule = 30;
    const report = runStructural([{ path: 'a.md', source: doc25 }], cfg);
    const diags006 = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-006');
    expect(diags006.filter((d) => d.severity === 'warn')).toHaveLength(25);
    expect(diags006.filter((d) => d.severity === 'info')).toHaveLength(0);

    const cfg5 = structuredClone(DEFAULT_CONFIG);
    cfg5.thresholds.maxDiagnosticsPerRule = 5;
    const report5 = runStructural([{ path: 'a.md', source: doc25 }], cfg5);
    const diags5 = (report5.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-006');
    expect(diags5.filter((d) => d.severity === 'warn')).toHaveLength(5);
    expect(diags5.find((d) => d.severity === 'info')?.message).toContain('первые 5 из 25');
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
