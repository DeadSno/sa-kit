import {
  applyDomainProfile,
  DEFAULT_CONFIG,
  runStructural,
  type SaKitConfig,
  validateCustomRules,
} from '../../src/core/index.js';

/**
 * F-31.4: «золотые» документы и анти-примеры для каждого доменного профиля.
 * Профиль — оверлей правил, не сертификация соответствия стандарту.
 */
interface DomainCase {
  domain: string;
  requiredRule: string;
  requiredSection: string;
  field: string;
}

const CASES: DomainCase[] = [
  {
    domain: 'bank',
    requiredRule: 'SA-CUS-911',
    requiredSection: '## Аудит операций',
    field: 'regulatoryBasis',
  },
  {
    domain: 'insurance',
    requiredRule: 'SA-CUS-921',
    requiredSection: '## Исключения покрытия',
    field: 'insuranceCoverage',
  },
  {
    domain: 'telecom',
    requiredRule: 'SA-CUS-931',
    requiredSection: '## SLA и доступность',
    field: 'sla',
  },
  {
    domain: 'aspice',
    requiredRule: 'SA-CUS-941',
    requiredSection: '## Безопасность и риски',
    field: 'asil',
  },
  {
    domain: 'iec62304',
    requiredRule: 'SA-CUS-951',
    requiredSection: '## Риски и верификация',
    field: 'safetyClass',
  },
  {
    domain: 'gost',
    requiredRule: 'SA-CUS-961',
    requiredSection: '## Нормативные ссылки',
    field: 'gostRef',
  },
  {
    domain: 'ecommerce',
    requiredRule: 'SA-CUS-971',
    requiredSection: '## Возвраты',
    field: 'returnTerms',
  },
];

const goldenDoc = (field: string, section: string): string => `---
id: FR-001
type: prd
title: Требование домена
status: draft
${field}: domain-value
---

# Требование домена

## Формулировка

Система должна отвечать за 2 секунды.

${section}

Содержимое раздела.

## Идемпотентность и 2FA/SCA

Повтор запроса с тем же ключом не создаёт платёж; требуется сильная аутентификация.

## Трафик, протоколы и интерфейсы

Протокол HTTP/2, задержка не более 200 мс.

## Интерфейсы и время

Интерфейс обмена данными с временем ответа не более 200 мс; постмаркет-мониторинг.

## Негативные сценарии платежей: отказ и оспаривание

Отказ платежа и оспаривание операции описаны.

## Отказ в покрытии и споры по убыткам

Отказ в покрытии и спор по убытку описаны.

## Негативные сценарии заказа и оплаты

Недоступность товара и ошибка оплаты описаны.

## Измерение SLA и мониторинг доступности

SLA измеряется и мониторится.

## Верификация и трассировка требований к тестам

Требования верифицируются тестами.

## Связь риск-контролей с верификацией и тестами

Риск-контроли покрыты тестами.

## Испытания и приёмка по нормативным ссылкам

Испытания по нормативным ссылкам описаны.

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

describe('F-31.3: трафик/протоколы и интерфейсы/время', () => {
  it('telecom SA-CUS-932 и aspice SA-CUS-942 требуют разделы и проходят при их наличии', () => {
    for (const [domain, ruleId, heading] of [
      ['telecom', 'SA-CUS-932', '## Трафик, протоколы и интерфейсы'],
      ['aspice', 'SA-CUS-942', '## Интерфейсы и время'],
    ] as const) {
      const cfg = applyDomainProfile(structuredClone(DEFAULT_CONFIG), domain);
      const fm = domain === 'telecom' ? 'sla: 99,9%' : 'asil: D';
      const base = `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n${fm}\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
      const without =
        runStructural([{ path: 'a.md', source: base }], cfg).files[0]?.diagnostics ?? [];
      expect(
        without.some((d) => d.ruleId === ruleId),
        domain,
      ).toBe(true);
      const withSection =
        runStructural(
          [
            {
              path: 'a.md',
              source: base.replace(
                '## Критерии приёмки',
                `${heading}\n\nПротокол HTTP/2, задержка не более 200 мс.\n\n## Критерии приёмки`,
              ),
            },
          ],
          cfg,
        ).files[0]?.diagnostics ?? [];
      expect(
        withSection.some((d) => d.ruleId === ruleId),
        domain,
      ).toBe(false);
    }
  });
});

describe('F-31.2: идемпотентность/2FA/SCA в банковском профиле', () => {
  const cfg = applyDomainProfile(structuredClone(DEFAULT_CONFIG), 'bank');
  const run913 = (body: string) => {
    const withoutSection = goldenDoc('regulatoryBasis', '## Аудит операций').replace(
      /## Идемпотентность и 2FA\/SCA[\s\S]*?(?=## Критерии приёмки)/i,
      '',
    );
    const source = withoutSection.replace('Содержимое раздела.', `Содержимое раздела.\n\n${body}`);
    return (runStructural([{ path: 'a.md', source }], cfg).files[0]?.diagnostics ?? []).filter(
      (d) => d.ruleId === 'SA-CUS-913',
    );
  };
  it('без раздела про идемпотентность/2FA/SCA — warn; с разделом — чисто', () => {
    expect(run913('Журнал хранится 30 дней.')).toHaveLength(1);
    expect(
      run913(
        '## Идемпотентность и 2FA/SCA\n\nПовтор запроса с тем же ключом не создаёт платёж; требуется SCA.',
      ),
    ).toHaveLength(0);
  });
});

describe('F-31.2: согласованность валют и лимитов (money-consistency)', () => {
  const cfg = applyDomainProfile(structuredClone(DEFAULT_CONFIG), 'bank');
  const run912 = (body: string) =>
    (
      runStructural(
        [
          {
            path: 'a.md',
            source: goldenDoc('regulatoryBasis', `## Аудит операций\n\n${body}`).replace(
              '## Идемпотентность и 2FA/SCA\n\nПовтор запроса с тем же ключом не создаёт платёж; требуется сильная аутентификация.\n\n',
              '',
            ),
          },
        ],
        cfg,
      ).files[0]?.diagnostics ?? []
    ).filter((d) => d.ruleId === 'SA-CUS-912');

  it('разные валюты и разные значения одного лимита — warn', () => {
    const mixed = run912(
      'Комиссия составляет 100 ₽. Лимит на перевод равен 1000 руб. Операция до 50 USD.',
    );
    expect(mixed.some((d) => d.message.includes('Несогласованные валюты'))).toBe(true);
    const conflict = run912('Лимит на перевод равен 1000 ₽. Лимит на перевод не более 2000 ₽.');
    expect(conflict.some((d) => d.message.includes('Противоречие лимита'))).toBe(true);
  });

  it('одна валюта и согласованные суммы — чисто', () => {
    expect(
      run912('Комиссия составляет 100 ₽. Лимит на перевод равен 1000 ₽. Лимит на снятие 5000 ₽.'),
    ).toHaveLength(0);
  });

  // P2-111: обмен — не мультивалютность; EN limit конфликтует; GBP/KZT видны;
  // мультивалютность — info, противоречие лимита — на severity правила (warn).
  it('P2-111: обменный контекст чист, EN limit противоречие ловится, GBP/KZT распознаются', () => {
    expect(run912('Обмен валют: 100 USD → 9000 ₽ по курсу операции.')).toHaveLength(0);

    const enConflict = run912(
      'The limit on transactions is 1000. The limit on transactions is 2000.',
    );
    expect(enConflict.some((d) => d.message.includes('Противоречие лимита'))).toBe(true);
    expect(enConflict.find((d) => d.message.includes('Противоречие лимита'))?.severity).toBe(
      'warn',
    );

    const gbpKzt = run912('Комиссия составляет 100 £. Оплата равна 200 KZT.');
    const currencyDiag = gbpKzt.find((d) => d.message.includes('Несогласованные валюты'));
    expect(currencyDiag).toBeTruthy();
    expect(currencyDiag?.message).toContain('gbp');
    expect(currencyDiag?.message).toContain('kzt');
    expect(currencyDiag?.severity).toBe('info');
  });

  // F-49.1: содержательные проверки платёжного профиля по required-tokens + whenPattern.
  it('F-49.1: платёжное требование проверяет нормативную базу, идемпотентность/сверку/округление и иерархию лимитов', () => {
    const allOf = (body: string) =>
      (
        runStructural(
          [
            {
              path: 'a.md',
              source: goldenDoc('regulatoryBasis', `## Аудит операций\n\n${body}`).replace(
                '## Идемпотентность и 2FA/SCA\n\nПовтор запроса с тем же ключом не создаёт платёж; требуется сильная аутентификация.\n\n',
                '',
              ),
            },
          ],
          applyDomainProfile(structuredClone(DEFAULT_CONFIG), 'bank'),
        ).files[0]?.diagnostics ?? []
      ).filter((d) => ['SA-CUS-915', 'SA-CUS-916', 'SA-CUS-917'].includes(d.ruleId));

    const bad = allOf('Платёж по карте проходит через эквайринг. Лимит на перевод равен 1000 ₽.');
    expect(bad.some((d) => d.ruleId === 'SA-CUS-915')).toBe(true);
    expect(bad.some((d) => d.ruleId === 'SA-CUS-916')).toBe(true);
    expect(bad.some((d) => d.ruleId === 'SA-CUS-917')).toBe(true);

    const good = allOf(
      'Платёж по карте проходит через эквайринг по 115-ФЗ и PCI DSS. «Ключ идемпотентности» исключает повтор, проводится ежедневная сверка (reconciliation) и округление (rounding modes). Иерархия лимитов: разовый, дневной и месячный на уровне клиента; лимит на перевод равен 1000 ₽.',
    );
    expect(
      good.filter((d) => ['SA-CUS-915', 'SA-CUS-916', 'SA-CUS-917'].includes(d.ruleId)),
    ).toEqual([]);
  });

  it('P2-111.3: pattern:"" допустим для money-consistency', () => {
    expect(() =>
      validateCustomRules(
        [
          {
            id: 'SA-CUS-912',
            title: 't',
            kind: 'money-consistency',
            pattern: '',
            message: 'Валюты: {currencies}',
            severity: 'warn',
          },
        ],
        'pack.json',
      ),
    ).not.toThrow();
  });
});

describe('F-31.2/F-31.3: негативные доменные сценарии и связь с тестами/рисками', () => {
  const NEGATIVE_CASES: [string, string, string, string][] = [
    // [domain, ruleId, frontmatter, heading]
    [
      'bank',
      'SA-CUS-914',
      'regulatoryBasis: 152-ФЗ',
      '## Негативные сценарии платежей: отказ и оспаривание',
    ],
    [
      'insurance',
      'SA-CUS-922',
      'insuranceCoverage: полное',
      '## Отказ в покрытии и споры по убыткам',
    ],
    ['ecommerce', 'SA-CUS-972', 'returnTerms: 14 дней', '## Негативные сценарии заказа и оплаты'],
    ['telecom', 'SA-CUS-933', 'sla: 99,9%', '## Измерение SLA и мониторинг доступности'],
    ['aspice', 'SA-CUS-943', 'asil: D', '## Верификация и трассировка требований к тестам'],
    [
      'iec62304',
      'SA-CUS-952',
      'safetyClass: B',
      '## Связь риск-контролей с верификацией и тестами',
    ],
    [
      'gost',
      'SA-CUS-962',
      'gostRef: ГОСТ Р 34.602',
      '## Испытания и приёмка по нормативным ссылкам',
    ],
  ];
  it('без доменного раздела (общий «Негативный сценарий» не засчитывается) — warn; с разделом — чисто', () => {
    for (const [domain, ruleId, fm, heading] of NEGATIVE_CASES) {
      const cfg = applyDomainProfile(structuredClone(DEFAULT_CONFIG), domain);
      const base = `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n${fm}\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
      const without =
        runStructural([{ path: 'a.md', source: base }], cfg).files[0]?.diagnostics ?? [];
      expect(
        without.some((d) => d.ruleId === ruleId),
        domain,
      ).toBe(true);
      const withSection =
        runStructural(
          [
            {
              path: 'a.md',
              source: base.replace(
                '## Критерии приёмки',
                `${heading}\n\nСодержимое раздела.\n\n## Критерии приёмки`,
              ),
            },
          ],
          cfg,
        ).files[0]?.diagnostics ?? [];
      expect(
        withSection.some((d) => d.ruleId === ruleId),
        domain,
      ).toBe(false);
    }
  });
});

describe('F-31.4: маркировка «требует валидации организации» в отчёте', () => {
  it('notice появляется при активном домене и отсутствует в обычном конфиге', () => {
    const doc = [{ path: 'golden.md', source: goldenDoc('regulatoryBasis', '## Аудит операций') }];
    const plain = runStructural(doc, structuredClone(DEFAULT_CONFIG));
    expect(plain.notice ?? '').not.toContain('валидации организации');
    const bank = applyDomainProfile(structuredClone(DEFAULT_CONFIG), 'bank');
    const report = runStructural(doc, bank);
    expect(report.notice).toContain('Доменный профиль «bank» требует валидации организации');
    expect(report.notices ?? []).toContainEqual(
      expect.objectContaining({
        code: 'notice',
        message:
          'Доменный профиль «bank» требует валидации организации: проверки не являются сертификацией',
      }),
    );
  });
});

describe('F-31.4: доменные профили — золотые документы и анти-примеры', () => {
  for (const c of CASES) {
    it(`${c.domain}: золотой документ проходит доменные правила, анти-пример ловит ${c.requiredRule}`, () => {
      const config: SaKitConfig = applyDomainProfile(structuredClone(DEFAULT_CONFIG), c.domain);
      const golden = runStructural(
        [{ path: 'golden.md', source: goldenDoc(c.field, c.requiredSection) }],
        config,
      );
      const goldenDomain = (golden.files[0]?.diagnostics ?? []).filter((d) =>
        d.ruleId.startsWith('SA-CUS-9'),
      );
      expect(goldenDomain).toEqual([]);

      const anti = runStructural(
        [{ path: 'anti.md', source: goldenDoc('x', '## Пропущенный раздел') }],
        config,
      );
      const antiDomain = (anti.files[0]?.diagnostics ?? []).filter((d) =>
        d.ruleId.startsWith('SA-CUS-9'),
      );
      expect(antiDomain.map((d) => d.ruleId)).toContain(c.requiredRule);
    });
  }
});
