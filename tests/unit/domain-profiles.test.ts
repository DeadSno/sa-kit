import {
  applyDomainProfile,
  DEFAULT_CONFIG,
  runStructural,
  type SaKitConfig,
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

## Критерии приёмки

- AC1: Отвечает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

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
