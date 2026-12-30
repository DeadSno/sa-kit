import { DOMAIN_PROFILES, type SaKitDomain } from '../core/config/index.js';
import { lintAgainstWorkspace, resolveDoc } from './tools.js';

/**
 * F-62.1: библиотека MCP-промптов по 7 встроенным доменным профилям.
 * Три сценария на домен: elicitation (что выяснить у заказчика), review (что
 * проверить в требовании), interview (вопросы владельцу), плюс ресурсы
 * `sa-kit://domains` и `sa-kit://domains/<name>`. Доменные правила берутся из
 * `DOMAIN_PROFILES` (F-31.1), а не дублируются; промпты ничего не пишут.
 */
export type DomainPromptKind = 'elicitation' | 'review' | 'interview';

export const DOMAIN_PROFILE_NAMES = Object.keys(DOMAIN_PROFILES) as SaKitDomain[];

/** Контрольные точки по домену сверх формальных custom-правил профиля. */
const DOMAIN_CHECKLIST: Record<SaKitDomain, Record<DomainPromptKind, string[]>> = {
  bank: {
    elicitation: [
      'Нормативная база: 115-ФЗ, 161-ФЗ, PCI DSS, требования ЦБ к лимитам и аудиту.',
      'Идемпотентность платежей, ключи идемпотентности, reconciliation и rounding modes.',
      'Правила 2FA/SCA, лимиты на перевод/снятие, валюта сумм, негативные сценарии отказа и оспаривания.',
    ],
    review: [
      'Согласованы ли валюты и значения поименованных лимитов в одном документе?',
      'Есть ли реквизит regulatoryBasis, раздел аудита и негативные сценарии платежей?',
      'Зафиксированы ли идемпотентность, 2FA/SCA и порядок оспаривания операций?',
    ],
    interview: [
      'Какой нормативный акт регулирует лимит и кто утверждает его изменение?',
      'Что происходит при повторном запросе с тем же ключом идемпотентности?',
      'Кто отвечает за сверку (reconciliation) и округление сумм?',
    ],
  },
  insurance: {
    elicitation: [
      'Объект страхования, покрытие, франшиза, лимиты выплат и исключения покрытия.',
      'Порядок уведомления о страховом случае, сроки рассмотрения и споры по убыткам.',
    ],
    review: [
      'Описаны ли исключения покрытия и отказ в выплате?',
      'Измеримы ли сроки рассмотрения и лимиты выплат (SA-STR-021/030/034)?',
    ],
    interview: [
      'Какие события точно не покрываются полисом и кто согласовывает отказ?',
      'Как оспаривается расчёт убытка и в какие сроки?',
    ],
  },
  telecom: {
    elicitation: [
      'SLA: доступность, задержка, потеря пакетов, окно измерения и метод мониторинга.',
      'Трафик, протоколы, интерфейсы, пиковая нагрузка (rps/Gbps) и тарификация.',
    ],
    review: [
      'Есть ли измеримый SLA и раздел мониторинга доступности?',
      'Указаны ли протоколы/интерфейсы и единицы измерения нагрузки?',
    ],
    interview: [
      'Как измеряется SLA и кто владеет окном отчётности?',
      'Что происходит при превышении пикового трафика?',
    ],
  },
  aspice: {
    elicitation: [
      'ASIL/SIL, двусторонняя трассировка системных → программных → тестовых требований.',
      'Интерфейсы, временные ограничения, верификация и постмаркет (-field failure monitoring).',
    ],
    review: [
      'Есть ли реквизит asil и разделы интерфейсов/времени/постмаркета и верификации?',
      'Покрыты ли требования тестами и рисками (SA-CUS-943)?',
    ],
    interview: [
      'Какой уровень ASIL/SIL подтверждён и кто отвечает за верификацию?',
      'Как замыкается цепочка требование → риск → тест?',
    ],
  },
  iec62304: {
    elicitation: [
      'Класс безопасности ПО (A/B/C), цепочка hazard → risk control → verification, SOUP-реестр.',
      'Критерии верификации, связи риск-контролей с тестами и требованиями.',
    ],
    review: [
      'Задан ли safetyClass и есть ли раздел связи риск-контролей с верификацией и тестами?',
      'Учтены ли SOUP-компоненты и критерии их верификации?',
    ],
    interview: [
      'Какие опасности (hazards) связаны с этим требованием и какие меры их снижают?',
      'Какие сторонние компоненты (SOUP) используются и как проверяются их обновления?',
    ],
  },
  gost: {
    elicitation: [
      'Нормативная ссылка (ГОСТ Р 34.602-2009 и др.), стадии разработки, состав ТЗ.',
      'Порядок испытаний и приёмки, нотации IDEF0/IDEF1X при моделировании.',
    ],
    review: [
      'Есть ли gostRef и раздел испытаний/приёмки по нормативным ссылкам?',
      'Соответствует ли формулировка требования стилю ГОСТ (без разговорных оборотов)?',
    ],
    interview: [
      'По какому пункту ГОСТ принимается это требование и кто подписывает ТЗ?',
      'Какие испытания подтверждают выполнение требования?',
    ],
  },
  ecommerce: {
    elicitation: [
      'Корзина, оформление и оплата: статусы заказа, отказы платёжного шлюза, возвраты.',
      'Сроки доставки, идемпотентность заказа, негативные сценарии заказа и оплаты.',
    ],
    review: [
      'Есть ли условия возврата и негативный раздел заказа/оплаты (SA-CUS-972)?',
      'Определены ли измеримые сроки и статусы перехода заказа?',
    ],
    interview: [
      'Что происходит при двойном нажатии «Оплатить» и при отказе шлюза?',
      'Каков срок и порядок возврата средств покупателю?',
    ],
  },
};

const KIND_TITLE: Record<DomainPromptKind, string> = {
  elicitation: ' elicitation-скрипт (что выяснить у заказчика)',
  review: ' сценарий ревью требования',
  interview: ' пак вопросов интервью владельца требования',
};

function domainRulesBlock(domain: SaKitDomain): string {
  const profile = DOMAIN_PROFILES[domain];
  return profile.customRules
    .map((r) => `- ${r.id} [${r.kind}, ${r.severity}] ${r.title}: ${r.message}`)
    .join('\n');
}

function optionalDocBlock(args: Record<string, unknown>, root: string): string {
  if (typeof args.content !== 'string' && typeof args.path !== 'string') return '';
  try {
    const doc = resolveDoc(root, args);
    const diagnostics = lintAgainstWorkspace(root, doc).files[0]?.diagnostics ?? [];
    const hits = diagnostics.slice(0, 12).map((d) => `- ${d.ruleId} (${d.severity}): ${d.message}`);
    return [
      '',
      `Документ: ${doc.path}`,
      'Текущие структурные диагностики:',
      ...(hits.length > 0 ? hits : ['- нет']),
    ].join('\n');
  } catch (err) {
    return `\nДокумент недоступен: ${err instanceof Error ? err.message : String(err)}`;
  }
}

export function getDomainPromptMessages(
  domain: SaKitDomain,
  kind: DomainPromptKind,
  args: Record<string, unknown>,
  root: string,
): { messages: { role: 'user'; content: { type: 'text'; text: string } }[] } {
  const profile = DOMAIN_PROFILES[domain];
  const points = DOMAIN_CHECKLIST[domain][kind];
  const text = [
    `Ты — аналитик требований в домене «${domain}»: ${profile.description}.`,
    `Задача:${KIND_TITLE[kind]}. Профиль — не сертификация соответствия стандарту; ответы фиксируются только после подтверждения человеком, файлы не меняются.`,
    '',
    'Контрольные точки дома:',
    ...points.map((p) => `- ${p}`),
    '',
    'Доменные правила sa-kit (переиспользованы из DOMAIN_PROFILES):',
    domainRulesBlock(domain),
    '',
    'Терминология профиля:',
    ...profile.glossaryTerms.map(
      (g) => `- предпочтительно «${g.preferred}», избегать: ${g.forbidden.join(', ')}`,
    ),
    optionalDocBlock(args, root),
  ].join('\n');
  return { messages: [{ role: 'user', content: { type: 'text', text } }] };
}

export function domainResourceContent(
  uri: string,
): { uri: string; mimeType: string; text: string } | undefined {
  if (uri === 'sa-kit://domains') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        DOMAIN_PROFILE_NAMES.map((name) => ({
          name,
          description: DOMAIN_PROFILES[name].description,
          customRules: DOMAIN_PROFILES[name].customRules.map((r) => r.id),
          prompts: (['elicitation', 'review', 'interview'] as const).map((k) => `${name}-${k}`),
        })),
        null,
        2,
      ),
    };
  }
  const m = /^sa-kit:\/\/domains\/([a-z][a-z0-9-]*)$/.exec(uri);
  const name = m?.[1];
  if (name && (DOMAIN_PROFILE_NAMES as string[]).includes(name)) {
    const domain = name as SaKitDomain;
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        {
          name: domain,
          ...DOMAIN_PROFILES[domain],
          checklist: DOMAIN_CHECKLIST[domain],
        },
        null,
        2,
      ),
    };
  }
  return undefined;
}
