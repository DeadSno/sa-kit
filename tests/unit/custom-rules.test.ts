import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CustomRuleConfig,
  DEFAULT_CONFIG,
  loadConfig,
  runStructural,
  validateCustomRules,
} from '../../src/core/index.js';

const wrap = (body: string, type = 'user-story'): string => `---
id: US-900
type: ${type}
title: T
status: draft
---

# T

Как пользователь, я хочу действие, чтобы была польза.

${body}

## Критерии приёмки

- AC1: Проверяемо.

## Негативный сценарий

Ошибка ввода.
`;

const MANUAL_RULE: CustomRuleConfig = {
  id: 'SA-CUS-001',
  title: 'Запрет ручной обработки',
  kind: 'pattern',
  pattern: 'обрабатывается в ручном режиме|ручной ввод данных',
  message: 'Ручная операция «{match}» запрещена',
  severity: 'warn',
};

describe('custom declarative rules (rule-паки)', () => {
  it('pattern-правило срабатывает и подставляет {match}', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [MANUAL_RULE];
    const report = runStructural(
      [{ path: 'a.md', source: wrap('Заказ обрабатывается в ручном режиме.') }],
      config,
    );
    const d = report.files[0]?.diagnostics.find((x) => x.ruleId === 'SA-CUS-001');
    expect(d?.message).toContain('«обрабатывается в ручном режиме»');
    expect(d?.severity).toBe('warn');
  });

  it('P0-20: паттерны с пустым матчем (x*, (?:), ^, a?) не зацикливаются и не дают пустых диагностик', () => {
    for (const pattern of ['x*', '(?:)', '^', 'a?']) {
      const config = structuredClone(DEFAULT_CONFIG);
      config.customRules = [
        {
          id: 'SA-CUS-001',
          title: 't',
          kind: 'pattern',
          pattern,
          message: 'hit «{match}»',
          severity: 'warn',
        },
      ];
      // До фикса каждый из этих паттернов вешал процесс (exec без сдвига lastIndex).
      const report = runStructural([{ path: 'a.md', source: wrap('Текст.') }], config);
      const diags = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-CUS-001');
      // Пустые матчи не засчитываются: ни одной диагностики с пустым {match}.
      expect(diags.every((d) => !d.message.includes('«»'))).toBe(true);
      if (pattern !== 'a?') expect(diags).toHaveLength(0);
    }
    // Непустые матчи того же x* по-прежнему находятся.
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-001',
        title: 't',
        kind: 'pattern',
        pattern: 'x+',
        message: 'hit «{match}»',
        severity: 'warn',
      },
    ];
    const report = runStructural([{ path: 'a.md', source: wrap('xxx тут.') }], config);
    const diags = (report.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-CUS-001');
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[0]?.message).toContain('«xxx»');
  });

  it('F-31.5: required-field и required-section срабатывают и проходят; валидация манифеста', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-020',
        title: 'Регуляторное основание',
        kind: 'required-field',
        field: 'regulatoryBasis',
        pattern: '',
        message: 'Нет реквизита {field}',
        severity: 'error',
      },
      {
        id: 'SA-CUS-021',
        title: 'Раздел рисков с содержимым',
        kind: 'required-section',
        pattern: 'риск|risk',
        message: 'Нет содержательного раздела рисков',
        severity: 'warn',
      },
    ];
    const bare = runStructural([{ path: 'a.md', source: wrap('Текст.') }], config);
    const bareIds = (bare.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
    expect(bareIds).toContain('SA-CUS-020');
    expect(bareIds).toContain('SA-CUS-021');

    const withField = wrap('## Риски\n\nПотеря данных при сбое.\n').replace(
      'status: draft\n',
      'status: draft\nregulatoryBasis: ГОСТ Р 34.12-2015\n',
    );
    const filled = runStructural([{ path: 'a.md', source: withField }], config);
    const filledIds = (filled.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
    expect(filledIds).not.toContain('SA-CUS-020');
    expect(filledIds).not.toContain('SA-CUS-021');

    // Пустой раздел не засчитывается.
    const emptySection = wrap('## Риски\n');
    const emptyReport = runStructural([{ path: 'a.md', source: emptySection }], config);
    expect((emptyReport.files[0]?.diagnostics ?? []).map((d) => d.ruleId)).toContain('SA-CUS-021');

    expect(() =>
      validateCustomRules(
        [
          {
            id: 'SA-CUS-029',
            title: 't',
            kind: 'required-field',
            pattern: '',
            message: 'm',
            severity: 'warn',
          },
        ],
        'pack.json',
      ),
    ).toThrow(/требует поле field/);
  });

  it('F-31.5: section-order проверяет порядок разделов', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-030',
        title: 'Порядок ADR',
        kind: 'section-order',
        pattern: 'контекст>решение>последствия',
        message: 'Нарушен порядок разделов {order} (проблема: {section})',
        severity: 'warn',
      },
    ];
    const good = runStructural(
      [
        {
          path: 'good.md',
          source: wrap(
            '## Контекст\n\nТекст.\n\n## Решение\n\nТекст.\n\n## Последствия\n\nТекст.',
          ).replace('## Критерии', '## Итог'),
        },
      ],
      config,
    );
    expect((good.files[0]?.diagnostics ?? []).map((d) => d.ruleId)).not.toContain('SA-CUS-030');

    const bad = runStructural(
      [
        {
          path: 'bad.md',
          source: wrap('## Последствия\n\nТекст.\n\n## Контекст\n\nТекст.\n\n## Решение\n\nТекст.'),
        },
      ],
      config,
    );
    expect((bad.files[0]?.diagnostics ?? []).map((d) => d.ruleId)).toContain('SA-CUS-030');

    expect(() =>
      validateCustomRules(
        [
          {
            id: 'SA-CUS-031',
            title: 't',
            kind: 'section-order',
            pattern: 'одно',
            message: 'm',
            severity: 'warn',
          },
        ],
        'pack.json',
      ),
    ).toThrow(/минимум 2 раздела/);
  });

  it('required-heading: нет раздела — диагностика, раздел есть — чисто', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-002',
        title: 'История изменений обязательна',
        kind: 'required-heading',
        pattern: 'история изменений',
        message: 'Нет раздела «История изменений»',
        severity: 'error',
      },
    ];
    const missing = runStructural(
      [{ path: 'a.md', source: wrap('Текст.') }],
      structuredClone(config),
    );
    expect(missing.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-CUS-002');

    const present = runStructural(
      [
        {
          path: 'a.md',
          source: wrap('Текст.\n\n## История изменений\n\n| Версия |\n|---|\n| 1 |'),
        },
      ],
      structuredClone(config),
    );
    expect(present.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-CUS-002');
  });

  it('types-фильтр и отключение через config.rules', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [{ ...MANUAL_RULE, types: ['prd'] }];
    const report = runStructural(
      [{ path: 'a.md', source: wrap('Заказ обрабатывается в ручном режиме.') }],
      structuredClone(config),
    );
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-CUS-001');

    config.customRules = [MANUAL_RULE];
    config.rules['SA-CUS-001'] = 'off';
    const offReport = runStructural(
      [{ path: 'a.md', source: wrap('Заказ обрабатывается в ручном режиме.') }],
      config,
    );
    expect(offReport.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-CUS-001');
  });

  it('некорректная регулярка и дубликаты валидируются с именем правила', () => {
    expect(() => validateCustomRules([{ ...MANUAL_RULE, pattern: '([' }], 'config.json')).toThrow(
      /SA-CUS-001.*регулярка/,
    );
    expect(() => validateCustomRules([MANUAL_RULE, MANUAL_RULE], 'config.json')).toThrow(
      /Дубликат.*SA-CUS-001/,
    );
  });

  it('ReDoS-гвард отклоняет вложенные квантификаторы и обратные ссылки', () => {
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a+)+$' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a|b)*$' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a|aa){10,}' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a+){2,4}$' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    // P1-43: {n,m} внутри группы под внешним квантификатором и соседние квантификаторы.
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a{1,2})+$' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a{2,3}){2,}$' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: 'a{2,3}+' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    // P1-56: вложенные группы под повторяющимся квантификатором (любая глубина).
    // codeql[js/redos] тест: заведомо опасные паттерны для гарда, на вход не исполняются
    for (const pattern of ['((a)*)*$', '((a|aa))+$', '((a+))+$', 'x((a|b)+)y$', '((a{2})+)+$']) {
      expect(
        () => validateCustomRules([{ ...MANUAL_RULE, pattern }], 'config.json'),
        pattern,
      ).toThrow(/небезопасный паттерн/);
    }
    // Опциональная группа с ограниченным классом внутри — не повтор, разрешена.
    expect(() =>
      validateCustomRules(
        [{ ...MANUAL_RULE, pattern: '^UC(?:-[A-Z]{2,4})?-\\d{2}$' }],
        'config.json',
      ),
    ).not.toThrow();
    // Обычные паттерны гард пропускает: ограниченные повторы без вложенности,
    // группы без внешнего квантификатора и ленивые квантификаторы.
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '^FR-\\d{2,3}$' }], 'config.json'),
    ).not.toThrow();
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '^(?:US|UC)-\\d{3}$' }], 'config.json'),
    ).not.toThrow();
    expect(() =>
      validateCustomRules(
        [{ ...MANUAL_RULE, pattern: '^UC(?:-[A-Z]{2,4})?-\\d{2}$' }],
        'config.json',
      ),
    ).not.toThrow();
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: 'a+?b' }], 'config.json'),
    ).not.toThrow();
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(a)\\1' }], 'config.json'),
    ).toThrow(/небезопасный паттерн/);
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: 'a'.repeat(501) }], 'config.json'),
    ).toThrow(/500 символов/);
    // P2-80: экранирования и классы не флагаются (раньше — ложные отказы):
    // повтор литерала \*, класс с квантификаторными символами, литеральный бэкслеш в классе.
    // (Сам [\1] при флагах iu — Invalid decimal escape уже на компиляции регулярки,
    // а не ложное срабатывание гарда, поэтому в accept-список не входит.)
    for (const pattern of ['\\*+', '[*+]', '\\}+', '\\\\1', '[\\d*]+', '[\\\\1]']) {
      expect(
        () => validateCustomRules([{ ...MANUAL_RULE, pattern }], 'config.json'),
        pattern,
      ).not.toThrow();
    }
    // Настоящие обратные ссылки вне класса по-прежнему отклоняются.
    expect(() =>
      validateCustomRules([{ ...MANUAL_RULE, pattern: '(ab)\\1' }], 'config.json'),
    ).toThrow(/обратные ссылки/);
  });

  it('P0-21: ReDoS-гвард применяется к каждой части kind=section-order', () => {
    const sectionOrder = (pattern: string): CustomRuleConfig => ({
      id: 'SA-CUS-002',
      title: 't',
      kind: 'section-order',
      pattern,
      message: 'm',
      severity: 'warn',
    });
    // До фикса части только компилировались — (a+)+$ проходил и вешал .test() на заголовке.
    // codeql[js/redos] тест: опасный паттерн для гарда, должен отклоняться, на вход не исполняется
    expect(() => validateCustomRules([sectionOrder('(a+)+$ > Second')], 'config.json')).toThrow(
      /небезопасный паттерн/,
    );
    // codeql[js/redos] тест: опасный паттерн для гарда, должен отклоняться, на вход не исполняется
    expect(() => validateCustomRules([sectionOrder('First > (a|aa)+$')], 'config.json')).toThrow(
      /небезопасный паттерн/,
    );
    expect(() =>
      validateCustomRules([sectionOrder('контекст>решение>последствия')], 'config.json'),
    ).not.toThrow();
  });

  it('F-03: тематические паки technical/bureaucratic подключаются через packs', () => {
    const base = mkdtempSync(join(tmpdir(), 'sa-kit-packs-'));
    const configPath = join(base, 'sa-kit.config.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        packs: [
          join(process.cwd(), 'spec', 'packs', 'technical.json'),
          join(process.cwd(), 'spec', 'packs', 'bureaucratic.json'),
        ],
      }),
      'utf8',
    );
    const { config } = loadConfig(tmpdir(), configPath);
    expect(config.customRules.map((r) => r.id)).toEqual(['SA-CUS-010', 'SA-CUS-020']);
    const report = runStructural(
      [{ path: 'a.md', source: wrap('Система высоконагруженная и работает в рамках регламента.') }],
      config,
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).toContain('SA-CUS-010');
    expect(ids).toContain('SA-CUS-020');
  });

  it('P1-41: rules-override для ID из пака работает, неизвестный ID отклоняется', () => {
    const base = mkdtempSync(join(tmpdir(), 'sa-kit-pack-override-'));
    const configPath = join(base, 'sa-kit.config.json');
    const technical = join(process.cwd(), 'spec', 'packs', 'technical.json');
    writeFileSync(
      configPath,
      JSON.stringify({ packs: [technical], rules: { 'SA-CUS-010': 'off' } }),
      'utf8',
    );
    const { config } = loadConfig(tmpdir(), configPath);
    expect(config.customRules.map((r) => r.id)).toContain('SA-CUS-010');
    const report = runStructural(
      [{ path: 'a.md', source: wrap('Система высоконагруженная и работает.') }],
      config,
    );
    expect(report.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-CUS-010');

    writeFileSync(
      configPath,
      JSON.stringify({ packs: [technical], rules: { 'SA-CUS-999': 'off' } }),
      'utf8',
    );
    expect(() => loadConfig(tmpdir(), configPath)).toThrow(/неизвестные ID.*SA-CUS-999/);
  });

  it('packs: JSON-пак рядом с конфигом подгружается, дубли с inline запрещены', () => {
    const base = mkdtempSync(join(tmpdir(), 'sa-kit-pack-'));
    mkdirSync(join(base, 'packs'), { recursive: true });
    writeFileSync(
      join(base, 'packs', 'team.json'),
      JSON.stringify({ name: 'team', rules: [MANUAL_RULE] }),
      'utf8',
    );
    const configPath = join(base, 'sa-kit.config.json');
    writeFileSync(configPath, JSON.stringify({ packs: ['packs/team.json'] }), 'utf8');

    const { config } = loadConfig(tmpdir(), configPath);
    expect(config.customRules.map((r) => r.id)).toEqual(['SA-CUS-001']);

    writeFileSync(
      configPath,
      JSON.stringify({ packs: ['packs/team.json'], customRules: [MANUAL_RULE] }),
      'utf8',
    );
    expect(() => loadConfig(tmpdir(), configPath)).toThrow(/Дубликат.*SA-CUS-001/);
  });
});

describe('P2-95: новые kind декларативных правил', () => {
  const rules: CustomRuleConfig[] = [
    {
      id: 'SA-CUS-101',
      title: 'Версия документа',
      kind: 'field-pattern',
      field: 'version',
      pattern: '^\\d+\\.\\d+\\.\\d+$',
      message: 'Некорректная версия {field}: ожидается {pattern}',
      severity: 'warn',
    },
    {
      id: 'SA-CUS-102',
      title: 'Диапазон времени ответа',
      kind: 'value-range',
      pattern: '1..10',
      message: 'Значение {match} вне диапазона {range}',
      severity: 'warn',
    },
    {
      id: 'SA-CUS-103',
      title: 'Связь с требованием',
      kind: 'required-relation',
      pattern: '^FR-',
      message: 'Нет связи с требованием {pattern}',
      severity: 'warn',
    },
  ];

  it('field-pattern / value-range / required-relation срабатывают и не дают ложных срабатываний', () => {
    expect(() => validateCustomRules(rules, 'rules.json')).not.toThrow();
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.customRules = rules;
    const bad = runStructural([{ path: 'a.md', source: wrap('Ответ занимает 25 с.') }], cfg);
    expect(bad.files[0]?.diagnostics.map((d) => d.ruleId)).toEqual(
      expect.arrayContaining(['SA-CUS-101', 'SA-CUS-102', 'SA-CUS-103']),
    );

    const goodSource = `---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\nversion: 1.2.3\nrelations:\n  - implements: FR-001\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const good = runStructural([{ path: 'b.md', source: goodSource }], cfg);
    expect(good.files[0]?.diagnostics.map((d) => d.ruleId)).toEqual([]);
  });

  it('value-range отклоняет некорректный диапазон при загрузке конфига', () => {
    expect(() =>
      validateCustomRules([{ ...(rules[1] as CustomRuleConfig), pattern: 'abc' }], 'rules.json'),
    ).toThrow(/value-range требует диапазон/);
  });
});
