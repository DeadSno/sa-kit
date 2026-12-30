import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CORE_VERSION,
  type CustomRuleConfig,
  DEFAULT_CONFIG,
  loadConfig,
  packCompatibilityError,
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
      unit: 'с',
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

  // P1-62: required-relation не самоудовлетворяется собственным ID и не
  // засчитывает прозовое упоминание без явного opt-in.
  it('P1-62: собственный ID в заголовке не удовлетворяет required-relation; проза — только с allowTextMentions', () => {
    const relationRule: CustomRuleConfig = {
      id: 'SA-CUS-103',
      title: 'Связь с требованием',
      kind: 'required-relation',
      pattern: '^FR-',
      message: 'Нет связи с требованием {pattern}',
      severity: 'warn',
    };
    const cfgFor = (rule: CustomRuleConfig) => {
      const cfg = structuredClone(DEFAULT_CONFIG);
      cfg.customRules = [rule];
      return cfg;
    };
    const idsOf = (report: ReturnType<typeof runStructural>) =>
      (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);

    // FR-документ: собственный id FR-01 в frontmatter и в заголовке, связей нет → срабатывает.
    const frSource = `---\nid: FR-01\ntype: prd\ntitle: FR-01 Заголовок\nstatus: draft\n---\n\n# FR-01: требование\n\nСистема должна работать.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n`;
    expect(
      idsOf(runStructural([{ path: 'fr.md', source: frSource }], cfgFor(relationRule))),
    ).toContain('SA-CUS-103');
    // И с opt-in: собственные/заголовочные ID целью не бывают.
    expect(
      idsOf(
        runStructural(
          [{ path: 'fr.md', source: frSource }],
          cfgFor({ ...relationRule, allowTextMentions: true }),
        ),
      ),
    ).toContain('SA-CUS-103');

    // US-документ упоминает FR-99 только в прозе: по умолчанию срабатывает.
    const usSource = wrap('Реализует FR-99 из смежного документа.', 'user-story');
    expect(
      idsOf(runStructural([{ path: 'us.md', source: usSource }], cfgFor(relationRule))),
    ).toContain('SA-CUS-103');
    // С явным opt-in прозовое упоминание засчитывается.
    expect(
      idsOf(
        runStructural(
          [{ path: 'us.md', source: usSource }],
          cfgFor({ ...relationRule, allowTextMentions: true }),
        ),
      ),
    ).not.toContain('SA-CUS-103');

    // Явная связь в relations засчитывается всегда.
    const linked = usSource.replace(
      'status: draft\n',
      'status: draft\nrelations:\n  - implements: FR-001\n',
    );
    expect(
      idsOf(runStructural([{ path: 'us.md', source: linked }], cfgFor(relationRule))),
    ).not.toContain('SA-CUS-103');
  });

  it('value-range отклоняет некорректный диапазон при загрузке конфига', () => {
    expect(() =>
      validateCustomRules([{ ...(rules[1] as CustomRuleConfig), pattern: 'abc' }], 'rules.json'),
    ).toThrow(/value-range требует диапазон/);
    // P1-63.3: без единицы диапазон не привязан ни к чему — ошибка манифеста.
    const noUnit: CustomRuleConfig = { ...(rules[1] as CustomRuleConfig) };
    delete noUnit.unit;
    expect(() => validateCustomRules([noUnit], 'rules.json')).toThrow(/требует поле unit/);
  });

  // P1-63: value-range привязан к единице и размерности; конверсия мс/с.
  it('P1-63: чужая размерность не срабатывает, своя — с конверсией', () => {
    const latency: CustomRuleConfig = {
      id: 'SA-CUS-104',
      title: 'Задержка',
      kind: 'value-range',
      pattern: '0..500',
      unit: 'мс',
      message: 'Значение {match} вне диапазона {range} {unit}',
      severity: 'warn',
    };
    const capacity: CustomRuleConfig = {
      id: 'SA-CUS-105',
      title: 'Объём',
      kind: 'value-range',
      pattern: '0..500',
      unit: 'GB',
      message: 'Значение {match} вне диапазона {range} {unit}',
      severity: 'warn',
    };
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.customRules = [latency, capacity];
    const idsOf = (body: string) =>
      (
        runStructural([{ path: 'a.md', source: wrap(body) }], structuredClone(cfg)).files[0]
          ?.diagnostics ?? []
      )
        .filter((d) => d.ruleId.startsWith('SA-CUS-1'))
        .map((d) => d.ruleId);

    expect(idsOf('Нагрузка 600 кг.')).toEqual([]); // масса ≠ время/объём
    expect(idsOf('Задержка 600 мс.')).toEqual(['SA-CUS-104']); // своя единица, вне диапазона
    expect(idsOf('Хранилище 900 GB.')).toEqual(['SA-CUS-105']); // GB теперь в размерностях
    expect(idsOf('До 900 users одновременно.')).toEqual([]); // пользователи ≠ GB

    // Конверсия: диапазон в секундах, текст в мс.
    const seconds: CustomRuleConfig = { ...latency, id: 'SA-CUS-106', pattern: '1..10', unit: 'с' };
    const cfg2 = structuredClone(DEFAULT_CONFIG);
    cfg2.customRules = [seconds];
    const secIds = (body: string) =>
      (runStructural([{ path: 'a.md', source: wrap(body) }], cfg2).files[0]?.diagnostics ?? [])
        .filter((d) => d.ruleId === 'SA-CUS-106')
        .map((d) => d.message);
    expect(secIds('Ответ за 1500 мс.')).toEqual([]); // 1.5 с — внутри 1..10
    expect(secIds('Ответ за 25000 мс.')).toHaveLength(1); // 25 с — вне
    expect(secIds('Ответ за 25000 мс.')[0]).toContain('25');
  });
});

describe('F-50.1: совместимость версии пака с ядром', () => {
  const pack = (coreVersion?: string) => ({
    rules: [] as CustomRuleConfig[],
    ...(coreVersion ? { coreVersion } : {}),
  });

  it('exact/>=/caret и отсутствие требования', () => {
    expect(packCompatibilityError(pack(), CORE_VERSION)).toBeNull();
    expect(packCompatibilityError(pack(CORE_VERSION), CORE_VERSION)).toBeNull();
    expect(packCompatibilityError(pack(`>=${CORE_VERSION}`), CORE_VERSION)).toBeNull();
    expect(packCompatibilityError(pack(`^${CORE_VERSION}`), CORE_VERSION)).toBeNull();
    expect(packCompatibilityError(pack('99.0.0'), CORE_VERSION)).toContain(
      'требует ядро версии 99.0.0',
    );
    expect(packCompatibilityError(pack('>=99.0.0'), CORE_VERSION)).toContain('>=99.0.0');
    expect(packCompatibilityError(pack('^99.0.0'), CORE_VERSION)).toContain('^99.0.0');
    expect(packCompatibilityError(pack('banana'), CORE_VERSION)).toContain(
      'некорректное требование',
    );
    expect(packCompatibilityError(pack('>=banana'), CORE_VERSION)).toContain(
      'некорректное требование',
    );
  });
});

describe('F-41: cross-doc и graph-policy kinds поверх графа', () => {
  const doc = (
    id: string,
    type: string,
    relations?: string[],
  ): { path: string; source: string } => ({
    path: `${id.toLowerCase()}.md`,
    source: `---\nid: ${id}\ntype: ${type}\ntitle: ${id}\nstatus: draft\n${relations ? `relations:\n${relations.map((r) => `  - ${r}\n`).join('')}` : ''}---\n\n# ${id}\n\nСистема работает.\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`,
  });
  const hits = (report: ReturnType<typeof runStructural>, ruleId: string) =>
    report.files.flatMap((f) => f.diagnostics.filter((d) => d.ruleId === ruleId));

  it('cross-doc: каждый FR обязан иметь входящий verifies от TC', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.customRules = [
      {
        id: 'SA-CUS-301',
        title: 'FR покрыт тестом',
        kind: 'cross-doc',
        pattern: '^FR-',
        targetPattern: '^TC-',
        relation: 'verifies',
        direction: 'incoming',
        message: 'FR {id}: найдено {found} verifies-связей от TC (минимум {min})',
        severity: 'error',
      },
    ];
    const report = runStructural(
      [doc('FR-001', 'prd'), doc('FR-002', 'prd'), doc('TC-002', 'prd', ['verifies: FR-002'])],
      cfg,
    );
    const found = hits(report, 'SA-CUS-301');
    expect(found).toHaveLength(1);
    expect(found[0]?.message).toContain('FR-001');
    expect(found[0]?.message).toContain('найдено 0');
  });

  it('cross-doc: maxCount и graph-policy: запрет циклов depends-on', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.customRules = [
      {
        id: 'SA-CUS-302',
        title: 'Не более двух исходящих depends-on',
        kind: 'graph-policy',
        pattern: '^FR-',
        relation: 'depends-on',
        maxCount: 2,
        forbidCycles: false,
        message: 'FR {id}: {found} исходящих depends-on > {max}',
        severity: 'warn',
      },
      {
        id: 'SA-CUS-303',
        title: 'Циклы depends-on запрещены',
        kind: 'graph-policy',
        pattern: '^FR-',
        relation: 'depends-on',
        message: 'Цикл: {cycle}',
        severity: 'error',
      },
    ];
    const report = runStructural(
      [
        doc('FR-001', 'prd', ['depends-on: FR-002', 'depends-on: FR-003', 'depends-on: FR-004']),
        doc('FR-002', 'prd', ['depends-on: FR-001']),
        doc('FR-003', 'prd'),
        doc('FR-004', 'prd'),
      ],
      cfg,
    );
    expect(hits(report, 'SA-CUS-302')).toHaveLength(1); // только FR-001 с тремя связями
    const cycles = hits(report, 'SA-CUS-303');
    expect(cycles.length).toBeGreaterThanOrEqual(1);
    expect(cycles[0]?.message).toContain('FR-001');
    expect(cycles[0]?.message).toContain('FR-002');
  });

  it('F-41: валидация cross-doc/graph-policy', () => {
    const base: CustomRuleConfig = {
      id: 'SA-CUS-304',
      title: 't',
      kind: 'cross-doc',
      pattern: '^FR-',
      message: 'm',
      severity: 'warn',
    };
    expect(() => validateCustomRules([base], 'pack.json')).toThrow(/требует targetPattern/);
    expect(() =>
      validateCustomRules([{ ...base, targetPattern: '^TC-', relation: 'nope' }], 'pack.json'),
    ).toThrow(/неизвестный тип связи/);
    expect(() =>
      validateCustomRules(
        [{ ...base, targetPattern: '^TC-', minCount: 3, maxCount: 1 }],
        'pack.json',
      ),
    ).toThrow(/больше maxCount/);
    expect(() =>
      validateCustomRules([{ ...base, targetPattern: '^TC-' }], 'pack.json'),
    ).not.toThrow();
    expect(() =>
      validateCustomRules([{ ...base, kind: 'graph-policy', pattern: '' }], 'pack.json'),
    ).not.toThrow();
  });
});
