import { DOMAIN_PROFILES, type SaKitDomain } from '../config/index.js';

/**
 * F-51.1: elicitation kits — воркшоп/интервью-сценарии по доменным профилям
 * поверх интервью аналитика; шаблоны RACI и журнала конфликтов.
 * Промпты не пишут файлы и не подменяют решение человека.
 */

export type ElicitationStage = 'workshop' | 'interview' | 'raci' | 'conflict' | 'stride' | 'fmea';

export interface ElicitationKit {
  domain: string;
  stage: ElicitationStage;
  description: string;
  steps: string[];
  questions: string[];
  domainRules: string[];
}

const RACI_BASE_STEPS = [
  'Определить деятельности (elicitation, анализ, ревью, утверждение, реализация, приёмка).',
  'Для каждой деятельности назначить R (исполнитель), A (подотчётный, ровно один), C (консультируемые), I (информируемые).',
  'Оформить записи как `registry: raci` с полями `owner` (A), `activity`, `responsible`, `consulted`, `informed` и проверить `sa-kit lint`.',
];

const CONFLICT_BASE_STEPS = [
  'Зафиксировать конфликтующие требования (ID обеих сторон) и источник расхождения.',
  'Указать владельца (`owner`), срок (`due`), статус и предлагаемое разрешение.',
  'Оформить запись как `registry: conflict` со ссылкой на требования (`FR-…`/`US-…`) и проверить `sa-kit lint`.',
];

// F-79: шаблоны реестров STRIDE-угроз и FMEA-отказов.
const STRIDE_BASE_STEPS = [
  'Построить DFD (SA-STR-049: внешние сущности, процессы, хранилища, потоки) и пронумеровать элементы (`P1`, `DS1`, `E1`, `F1`).',
  'Для каждого элемента перебрать шесть классов STRIDE: Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege.',
  'Оформить таблицу `## Реестр STRIDE` с колонками `Угроза | Класс | DFD-элемент | Требование | Владелец | Срок | Статус`; каждая строка — владелец и связь (`FR-…`/`NFR-…` или токен `DFD:P1`).',
  'Проверить `sa-kit lint`: SA-STR-035 требует владельца и привязки угрозы к требованию/элементу DFD.',
];

const FMEA_BASE_STEPS = [
  'Собрать функции/отказы компонентов и режимы отказа (отказ, деградация, неверный результат, задержка).',
  'Для каждого отказа оценить S (тяжесть), O (частоту), D (обнаружение) и RPN = S·O·D; связать строку с NFR (`NFR-…`) или требованием (`FR-…`).',
  'Оформить таблицу `## Реестр FMEA` с колонками `Отказ | Последствие | NFR/Требование | S | O | D | RPN | Владелец | Срок | Статус`; у каждой строки — владелец и связь с NFR/требованием.',
  'Проверить `sa-kit lint`: SA-STR-035 требует владельца и связи строки с требованием/NFR.',
];

const DOMAIN_SCENARIOS: Record<SaKitDomain, { workshop: string[]; interview: string[] }> = {
  bank: {
    workshop: [
      'Картировать платежные потоки, лимиты, комиссии и регулирование (115-ФЗ/161-ФЗ/PCI DSS).',
      'Согласовать идемпотентность, reconciliation, rounding modes и иерархию лимитов с риск-контролёром.',
    ],
    interview: [
      'Какой нормативный акт и лимит применяется к операции, кто утверждает исключения?',
      'Как обрабатываются повтор запроса, отказ и оспаривание (chargeback)?',
    ],
  },
  insurance: {
    workshop: ['Согласовать покрытие, исключения, франшизу и споры по убыткам.'],
    interview: ['Какие события исключены из покрытия и кто принимает решение об отказе?'],
  },
  telecom: {
    workshop: ['Согласовать SLA, трафик, протоколы и окна мониторинга.'],
    interview: ['Как измеряется доступность и что происходит при пиковой нагрузке?'],
  },
  aspice: {
    workshop: [
      'Согласовать ASIL/SIL, интерфейсы, временные ограничения и двустороннюю трассировку.',
    ],
    interview: ['Как замыкается цепочка требование → риск → верификация → тест?'],
  },
  iec62304: {
    workshop: [
      'Согласовать класс безопасности, цепочки hazard→risk control→verification и SOUP-реестр.',
    ],
    interview: ['Какие опасности связаны с требованием и как проверяются сторонние компоненты?'],
  },
  gost: {
    workshop: [
      'Согласовать ссылки на ГОСТ, состав и стадии ТЗ по 34.602-2009, испытания и приёмку.',
    ],
    interview: ['По какому пункту ГОСТ принимается требование и какие испытания его подтверждают?'],
  },
  ecommerce: {
    workshop: ['Согласовать статусы заказа, оплату, возвраты и негативные сценарии.'],
    interview: ['Что происходит при повторной оплате, отказе шлюза и запросе возврата?'],
  },
};

export const ELICITATION_STAGES: readonly ElicitationStage[] = [
  'workshop',
  'interview',
  'raci',
  'conflict',
  'stride',
  'fmea',
] as const;

/** Собрать доменный elicitation kit (шаги + вопросы + правила профиля). */
export function buildElicitationKit(domain: string, stage: ElicitationStage): ElicitationKit {
  if (!(domain in DOMAIN_PROFILES)) {
    throw new Error(
      `Неизвестный домен «${domain}»: ожидается ${Object.keys(DOMAIN_PROFILES).join(', ')}`,
    );
  }
  const profile = DOMAIN_PROFILES[domain as SaKitDomain];
  const scenario = DOMAIN_SCENARIOS[domain as SaKitDomain];
  const domainRules = profile.customRules.map((r) => `${r.id} [${r.kind}]: ${r.message}`);
  if (stage === 'raci') {
    return {
      domain,
      stage,
      description: 'Шаблон RACI-реестра ответственности (F-51.1)',
      steps: RACI_BASE_STEPS,
      questions: [
        'Кто подотчётен (A) за это требование и кто непосредственно исполняет (R)?',
        'Кого необходимо консультировать (C) и кого информировать (I)?',
      ],
      domainRules,
    };
  }
  if (stage === 'conflict') {
    return {
      domain,
      stage,
      description: 'Шаблон журнала конфликтов требований (F-51.1)',
      steps: CONFLICT_BASE_STEPS,
      questions: [
        'Какие два требования (ID) противоречат друг другу и в чём именно?',
        'Кто разрешает конфликт и к какому сроку?',
      ],
      domainRules,
    };
  }
  if (stage === 'stride') {
    return {
      domain,
      stage,
      description: 'Шаблон реестра угроз STRIDE с привязкой к DFD (F-79)',
      steps: STRIDE_BASE_STEPS,
      questions: [
        'Какие элементы DFD (процессы, хранилища, внешние сущности, потоки) участвуют в угрозе?',
        'Какое требование/NFR закрывает угрозу и кто владелец риска?',
      ],
      domainRules,
    };
  }
  if (stage === 'fmea') {
    return {
      domain,
      stage,
      description: 'Шаблон FMEA-реестра отказов с привязкой к NFR (F-79)',
      steps: FMEA_BASE_STEPS,
      questions: [
        'Какой режим отказа и последствие для пользователя/системы?',
        'Какой NFR/требование задаёт порог обнаружения или устойчивости и кто владелец?',
      ],
      domainRules,
    };
  }
  return {
    domain,
    stage,
    description: `${stage === 'workshop' ? 'Воркшоп' : 'Интервью'} по домену «${domain}»: ${profile.description}`,
    steps:
      stage === 'workshop'
        ? scenario.workshop
        : ['Сопроводить детерминированные вопросы `sa-kit interview` по диагностикам документа.'],
    questions: scenario.interview,
    domainRules,
  };
}

/** Текстовое представление кита для CLI/MCP. */
export function formatElicitationKit(kit: ElicitationKit): string {
  return [
    `Elicitation kit: ${kit.domain} / ${kit.stage} — ${kit.description}`,
    '',
    'Шаги:',
    ...kit.steps.map((s, i) => `${i + 1}. ${s}`),
    '',
    'Вопросы:',
    ...kit.questions.map((q, i) => `${i + 1}. ${q}`),
    '',
    'Доменные правила sa-kit:',
    ...kit.domainRules.map((r) => `- ${r}`),
  ].join('\n');
}
