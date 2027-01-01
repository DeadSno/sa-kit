import { idTokenRegex, type WorkspaceIndex } from '../ids/index.js';
import type { HeadingRef, ParsedDocument, SourceRange } from '../types/index.js';

export function joinedText(doc: ParsedDocument): string {
  return doc.segments.map((s) => s.text).join(' ');
}

/**
 * Текст для поиска триады SA-STR-005: преамбула под H1 и формулировочные
 * разделы — не весь документ, иначе случайные «как … хочу» из приложений
 * закрывают отсутствующую историю.
 */
export function triadScopeText(doc: ParsedDocument): string {
  const subHeadings = doc.headings.filter((h) => h.depth >= 2);
  if (subHeadings.length === 0) return joinedText(doc);
  const formulationRe = /(формулиров|описани|истор|требован|story|statement|overview|назначение)/i;
  const firstSubLine = subHeadings[0]?.line ?? Number.MAX_SAFE_INTEGER;
  return doc.segments
    .filter((s) => {
      if (s.range.start.line < firstSubLine) return true;
      const heading = [...subHeadings].filter((h) => h.line <= s.range.start.line).pop();
      if (heading === undefined) return false;
      // Виртуальный документ коллекции: текст под собственным заголовком секции — тоже формулировка.
      if (doc.collectionSection && heading === subHeadings[0]) return true;
      return formulationRe.test(heading.text);
    })
    .map((s) => s.text)
    .join(' ');
}

export function hasHeading(doc: ParsedDocument, re: RegExp): boolean {
  return doc.headings.some((h) => re.test(h.text));
}

/**
 * F-51.3/F-30.2: бизнес-цель/источник требования — frontmatter-поля цели,
 * секция «Бизнес-цель» или ссылка на цель/заказчика в тексте.
 * Единый источник для SA-STR-047 и semantic-diff scope-creep.
 */
export function hasBusinessGoal(doc: ParsedDocument): boolean {
  const fm = doc.frontmatter ?? {};
  const fmKeys = [
    'businessGoal',
    'goal',
    'source',
    'origin',
    'rationale',
    'businessCase',
    'stakeholder',
    'бизнесЦель',
    'источник',
  ];
  const hasFmGoal = fmKeys.some((k) => {
    const v = fm[k];
    return (typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.length > 0);
  });
  if (hasFmGoal) return true;
  const goalHeadingRe =
    /^(?:бизнес[-\s]?цель|цель|источник|обоснование|заинтересованн\w*|business\s+goal|goal|source|rationale|stakeholder)/i;
  if (doc.headings.some((h) => goalHeadingRe.test(h.text.trim()))) return true;
  const goalTokenRe =
    /\b(?:BR|BG|GOAL|US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b|бизнес[-\s]?цел|источник:|обоснование:|заказчик:|business\s+goal:|source:/i;
  return doc.segments.some((s) => goalTokenRe.test(s.text));
}

/**
 * SA-STR-009 (P2-84/P1-58): негативный сценарий — заголовок со стемом либо
 * предложение со стемом с начала слова («сбор» не считается, `terror` не
 * содержит `error`) и условием (при/если/…) или действием обработки
 * (возвращает/показывает/…). Единый источник для правила и фиксера.
 */
const NEGATIVE_STEM_SRC =
  'негативн|ошибк|исключ|сбо(?:й|я|е|и|ю|ем|ев|ях)|недопустим|не допускает|превышен|отсутств|недостаточ|error|exception|negative|failure|invalid|fehler|ausfall|ungültig|ablehnung|erreur|échec|invalide|rejet|négatif';
const NEGATIVE_STEM_RE = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${NEGATIVE_STEM_SRC})`, 'iu');
const NEGATIVE_CONDITION_RE =
  /(?<![\p{L}])(?:при|в\s+случае|если|когда|на\s+случай|if|when|in\s+case\s+of|on|bei|wenn|falls|si|quand|lorsque)(?![\p{L}])/iu;
const NEGATIVE_HANDLING_RE =
  /(?:обраб|возвращ|вывод|вывест|выда|сообщ|показ|отображ|блокир|отклон|отказ|запрещ|заверш|перенаправ|логир|запис|повтор|игнор|сброс|сбрасыв|очист|rollback|retry|handle|return|show|display|report|reject|block|abort|log|ignor|skip|reset|zurückgeb|zeig|ablehn|protokoll|renvoyer|affich|rejeter|journalis)/iu;

export function hasNegativeScenario(doc: {
  headings: { text: string }[];
  segments: { text: string }[];
}): boolean {
  if (doc.headings.some((h) => NEGATIVE_STEM_RE.test(h.text))) return true;
  for (const segment of doc.segments) {
    for (const sentence of segment.text.split(/(?<=[.!?…])\s+|\n+/u)) {
      if (!NEGATIVE_STEM_RE.test(sentence)) continue;
      if (NEGATIVE_CONDITION_RE.test(sentence) || NEGATIVE_HANDLING_RE.test(sentence)) return true;
    }
  }
  return false;
}

/**
 * Общий классификатор нормативных разделов для SA-STR-018/022 (P1-26.1):
 * формулировки/критерии/требования — нормативны, но подсекции негативных и
 * ошибочных сценариев («может вернуть ошибку» там легитимно) — нет.
 */
export const NORMATIVE_HEADING_RE =
  /(формулиров|критер|требован|acceptance|requirement|сценари|scenario|постуслов|postcondition)/i;
export const NEGATIVE_HEADING_RE =
  /(негативн|ошибк|исключ|error|negative|failure|exception|invalid)/i;

export function isNormativeSection(headingText: string): boolean {
  return NORMATIVE_HEADING_RE.test(headingText) && !NEGATIVE_HEADING_RE.test(headingText);
}

/**
 * Общий источник модальности EARS-правил 026/027 (P1-35.1/N-13): детект
 * нормативности и шаблоны обязаны использовать один набор, иначе «обязан»
 * детектится, но не принимается ни одним шаблоном.
 */
export const EARS_MODAL_SRC = 'долж[а-я]*|обязан[а-я]*|shall|must|should';
export const EARS_DOT = '\uE000';

/**
 * P1-35.2/N-14: точки в десятичных дробях (0.5) и сокращениях (т.е., e.g.)
 * не должны резать предложения при сплите. Точка заменяется плейсхолдером
 * той же длины — индексы и range не смещаются; перед показом восстанавливается.
 */
export function protectEarsDots(s: string): string {
  return s
    .replace(/(\d)\.(?=\d)/g, `$1${EARS_DOT}`)
    .replace(/(?<![A-Za-zА-Яа-яЁё])(т\.е\.|т\.д\.|т\.п\.|e\.g\.|i\.e\.|etc\.|vs\.)/gi, (m) =>
      m.replaceAll('.', EARS_DOT),
    );
}

/** Ближайший предшествующий сегменту заголовок второго+ уровня. */
export function sectionHeadingAt(doc: ParsedDocument, line: number): HeadingRef | undefined {
  return [...doc.headings].filter((h) => h.depth >= 2 && h.line <= line).pop();
}

/** F-34.1: вид реестра по заголовку секции («## Реестр рисков», «## Открытые вопросы»…). */
export function registryKindFromHeading(text: string): string | undefined {
  const t = text
    .trim()
    .replace(/^[\d.)\s]+/, '')
    .toLowerCase()
    .replaceAll('ё', 'е');
  if (/^(?:реестр\s+)?риск/.test(t)) return 'risk';
  if (/^(?:реестр\s+)?допущен/.test(t)) return 'assumption';
  if (/^(?:реестр\s+|открытые\s+|открытых\s+)?вопрос/.test(t)) return 'question';
  if (/^(?:реестр\s+)?(?:adr|архитектурн[а-я]*\s+решени)/.test(t)) return 'adr';
  if (/^(?:реестр\s+)?(?:стейкхолдер|заинтересованн)/.test(t)) return 'stakeholder';
  if (/^(?:реестр\s+)?ограничен/.test(t)) return 'constraint';
  // F-51.1: RACI-матрица и журнал конфликтов.
  if (/^(?:реестр\s+)?(?:raci|матриц[а-я]*\s+(?:raci|ответственност))/.test(t)) return 'raci';
  if (/^(?:журнал\s+|реестр\s+)?конфликт/.test(t)) return 'conflict';
  // F-79: реестры угроз STRIDE и отказов FMEA.
  if (/^(?:реестр\s+|таблица\s+)?(?:stride|угроз[а-я]*\s*stride|модел[ь]?\s+угроз)/.test(t))
    return 'stride';
  if (/^(?:реестр\s+|таблица\s+)?(?:fmea|анализ\s+видов\s+и\s+последствий\s+отказ)/.test(t))
    return 'fmea';
  // F-76.2: реестр запросов на изменение (change request, CR). Требуем явный маркер
  // (cr/change request/запрос на изменение/реестр|журнал изменений), чтобы не принять
  // обычную секцию «История изменений» за реестр.
  if (
    /^(?:реестр\s+)?(?:cr|change[\s-]?requests?)\b/.test(t) ||
    /^(?:реестр\s+)?запрос[а-я]*\s+на\s+изменени/.test(t) ||
    /^(?:реестр|журнал)\s+изменени/.test(t)
  )
    return 'cr';
  return undefined;
}

export function lineRange(line: number): SourceRange {
  return { start: { line, column: 1 }, end: { line, column: 1 } };
}

/** Таблица markdown: ячейки строки без крайних `|`; поддерживает `\|`. */
export function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replaceAll('\\|', '|').trim());
}

export function isTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

/**
 * F-34.1/P2-86: проверка due/статуса для записи реестра (frontmatter, таблица, секция).
 * `now` инъецируется из контекста правил для детерминированной границы due == today;
 * по умолчанию — текущая дата (overdue-семантика календарно-зависима по замыслу).
 */
export function registryDueIssue(
  dueText: string,
  status: string,
  now: Date = new Date(),
): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueText) || Number.isNaN(Date.parse(dueText))) {
    return `due должен быть датой ГГГГ-ММ-ДД, получено «${dueText}»`;
  }
  const terminal =
    /(resolved|closed|accepted|rejected|done|verified|отклон|закрыт|решён|решен|принят[аоы]?|верифицирован|проверен[аоы]?)/.test(
      status.toLowerCase(),
    );
  const today = now;
  const todayText = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  if (!terminal && dueText < todayText) {
    return `срок due=${dueText} просрочен при незакрытом статусе`;
  }
  return undefined;
}

/**
 * F-34.1: словарь жизненного цикла записей реестра и допустимые переходы между
 * каноническими статусами. Синонимы — RU/EN с вариантами окончаний; статусы
 * жизненного цикла документа (draft/in-review/...) признаются общими, чтобы
 * реестровый документ со своим статусным полем требования не флагался лишним.
 */
export const REGISTRY_LIFECYCLES: Record<string, Record<string, string[]>> = {
  question: {
    open: ['открыт', 'открыта', 'открыто', 'открытые', 'новый', 'новая', 'new', 'open', 'draft'],
    answered: ['отвечен', 'ответ дан', 'answered', 'responded'],
    deferred: ['отложен', 'отложена', 'отложено', 'deferred', 'postponed'],
    closed: ['закрыт', 'закрыта', 'закрыто', 'closed', 'resolved', 'решён', 'решен', 'done'],
  },
  risk: {
    open: ['открыт', 'открыта', 'открыто', 'выявлен', 'выявлена', 'новый', 'new', 'open', 'draft'],
    mitigating: ['обрабатывается', 'в работе', 'mitigating', 'in progress', 'in-progress'],
    accepted: ['принят', 'принята', 'принято', 'accepted'],
    occurred: ['реализовался', 'материализовался', 'occurred', 'materialized'],
    closed: ['закрыт', 'закрыта', 'закрыто', 'closed', 'resolved', 'решён', 'решен', 'done'],
  },
  assumption: {
    open: ['открыт', 'открыта', 'открыто', 'новый', 'new', 'open', 'draft'],
    'under-review': ['на проверке', 'проверяется', 'in review', 'in-review', 'under review'],
    accepted: ['принят', 'принята', 'принято', 'accepted', 'approved', 'подтверждено'],
    rejected: ['отклонён', 'отклонена', 'отклонено', 'rejected', 'invalid', 'неверно'],
  },
  adr: {
    proposed: ['предложено', 'предложен', 'proposed', 'draft', 'черновик'],
    accepted: ['принято', 'принят', 'принята', 'accepted', 'approved'],
    rejected: ['отклонено', 'отклонён', 'rejected'],
    deprecated: ['устарело', 'deprecated', 'obsolete'],
    superseded: ['заменено', 'superseded', 'replaced'],
  },
  stakeholder: {
    identified: ['выявлен', 'выявлена', 'identified', 'active', 'активен', 'draft'],
    engaged: ['вовлечён', 'вовлечена', 'engaged', 'involved', 'в работе'],
    blocked: ['заблокирован', 'blocked', 'ожидает'],
    satisfied: ['удовлетворён', 'удовлетворена', 'satisfied'],
  },
  constraint: {
    proposed: ['предложено', 'proposed', 'draft', 'новый'],
    active: ['действует', 'активно', 'active', 'открыто'],
    waived: ['исключение', 'waived', 'exception'],
    lifted: ['снято', 'lifted', 'removed', 'closed', 'закрыто'],
    rejected: ['отклонено', 'rejected'],
  },
  // F-79: STRIDE-угрозы и FMEA-отказы.
  stride: {
    open: ['открыта', 'выявлена', 'new', 'open', 'draft'],
    mitigating: ['обрабатывается', 'в работе', 'mitigating', 'in progress'],
    accepted: ['принята', 'accepted', 'risk accepted'],
    closed: ['закрыта', 'устранена', 'closed', 'resolved', 'done'],
  },
  fmea: {
    open: ['открыт', 'выявлен', 'new', 'open', 'draft'],
    analyzing: ['анализ', 'analyzing', 'in analysis'],
    mitigated: ['снижен', 'mitigated', 'controlled'],
    closed: ['закрыт', 'closed', 'resolved', 'done'],
  },
  // F-76.2: change request — предложен → одобрен → реализован → проверен.
  cr: {
    proposed: [
      'proposed',
      'предложен',
      'предложена',
      'предложено',
      'создан',
      'создана',
      'новый',
      'новая',
      'open',
      'draft',
    ],
    approved: [
      'approved',
      'принят',
      'принята',
      'принято',
      'одобрен',
      'одобрена',
      'одобрено',
      'согласован',
      'согласована',
    ],
    implemented: [
      'implemented',
      'реализован',
      'реализована',
      'реализовано',
      'внедрен',
      'внедрена',
      'внедрено',
      'выполнен',
      'выполнена',
    ],
    verified: [
      'verified',
      'проверен',
      'проверена',
      'проверено',
      'верифицирован',
      'верифицирована',
      'закрыт',
      'закрыта',
      'закрыто',
      'closed',
      'done',
    ],
  },
};

/** F-34.1: допустимые переходы канонических статусов (previousStatus → status). */
export const REGISTRY_TRANSITIONS: Record<string, Record<string, string[]>> = {
  question: {
    open: ['answered', 'deferred', 'closed'],
    answered: ['closed', 'open', 'deferred'],
    deferred: ['open', 'closed'],
    closed: ['open'],
  },
  risk: {
    open: ['mitigating', 'accepted', 'occurred', 'closed'],
    mitigating: ['accepted', 'occurred', 'closed', 'open'],
    occurred: ['closed', 'open'],
    accepted: ['closed', 'open'],
    closed: ['open'],
  },
  assumption: {
    open: ['under-review', 'accepted', 'rejected'],
    'under-review': ['accepted', 'rejected', 'open'],
    accepted: ['under-review', 'open'],
    rejected: ['open'],
  },
  adr: {
    proposed: ['accepted', 'rejected'],
    accepted: ['deprecated', 'superseded'],
    rejected: ['proposed'],
    deprecated: ['proposed'],
    superseded: [],
  },
  stakeholder: {
    identified: ['engaged', 'blocked'],
    engaged: ['satisfied', 'blocked', 'identified'],
    blocked: ['engaged', 'identified'],
    satisfied: ['engaged'],
  },
  constraint: {
    proposed: ['active', 'rejected'],
    active: ['lifted', 'waived', 'proposed'],
    waived: ['active'],
    lifted: ['proposed'],
    rejected: ['proposed'],
  },
  stride: {
    open: ['mitigating', 'accepted', 'closed'],
    mitigating: ['accepted', 'closed', 'open'],
    accepted: ['closed', 'open'],
    closed: ['open'],
  },
  fmea: {
    open: ['analyzing', 'mitigated', 'closed'],
    analyzing: ['mitigated', 'closed', 'open'],
    mitigated: ['closed', 'open'],
    closed: ['open'],
  },
  // F-76.2: строгая цепочка proposed→approved→implemented→verified;
  // возврат на доработку и reopen после проверки — допустимы.
  cr: {
    proposed: ['approved'],
    approved: ['implemented', 'proposed'],
    implemented: ['verified', 'approved'],
    verified: ['proposed'],
  },
};

export function canonicalRegistryStatus(kind: string, raw: string): string | undefined {
  const vocab = REGISTRY_LIFECYCLES[kind];
  if (!vocab) return undefined;
  const key = raw
    .trim()
    .toLowerCase()
    .replaceAll('ё', 'е')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (!key) return undefined;
  for (const [canonical, synonyms] of Object.entries(vocab)) {
    if (canonical.replaceAll('-', ' ') === key || synonyms.includes(key)) return canonical;
  }
  return undefined;
}

/** F-34.1: неизвестный статус записи или недопустимый переход из previousStatus. */
export function registryStatusIssue(
  kind: string,
  statusRaw: string,
  previousRaw?: string,
): string | undefined {
  if (!REGISTRY_LIFECYCLES[kind] || !statusRaw.trim()) return undefined;
  const current = canonicalRegistryStatus(kind, statusRaw);
  const allowed = Object.keys(REGISTRY_LIFECYCLES[kind] ?? []).join('/');
  if (!current) {
    return `неизвестный статус «${statusRaw.trim()}» (допустимые: ${allowed})`;
  }
  if (previousRaw?.trim()) {
    const previous = canonicalRegistryStatus(kind, previousRaw);
    if (previous && previous !== current) {
      const targets = REGISTRY_TRANSITIONS[kind]?.[previous] ?? [];
      if (!targets.includes(current)) {
        return `недопустимый переход статуса ${previous} → ${current} (поле previousStatus)`;
      }
    }
  }
  return undefined;
}

/** F-34.1/P2-94: в строке/тексте записи есть ссылка на требование (вкл. кастомные префиксы) или URL. */
export function hasRegistryLink(text: string, prefixes?: Record<string, string>): boolean {
  return (
    /https?:\/\/|\[[^\]]+\]\([^)]+\)/.test(text) ||
    /\b(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}(?:\.AC\d+)?\b/.test(text) ||
    (prefixes ? idTokenRegex(prefixes).test(text) : false)
  );
}

export const TERM_RELATION_TYPES = [
  'broader',
  'narrower',
  'related',
  'part-of',
  'replaces',
] as const;

/** F-34.3: синонимы термина из frontmatter (`synonyms`: массив или строка через ,/;). */
export function termSynonymsOf(doc: ParsedDocument): string[] {
  const raw = doc.frontmatter?.synonyms;
  if (Array.isArray(raw)) {
    return raw
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;]/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/** F-34.3: связи онтологии термина (`termRelations`: строки `type: term` или объекты). */
export function termRelationsOf(doc: ParsedDocument): { type: string; target: string }[] {
  const raw = doc.frontmatter?.termRelations;
  const out: { type: string; target: string }[] = [];
  const pushEntry = (entry: unknown): void => {
    if (typeof entry === 'string') {
      const trimmed = entry.trim();
      if (!trimmed) return;
      const m = /^([A-Za-z_-]+)\s*:\s*(.+)$/.exec(trimmed);
      if (m?.[1] && m[2]) {
        out.push({
          type: m[1].toLowerCase().replaceAll('_', '-'),
          target: m[2].trim(),
        });
      } else {
        out.push({ type: 'related', target: trimmed });
      }
      return;
    }
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      // YAML `- broader: термин` парсится как { broader: "термин" }.
      const typeKeys = Object.keys(rec).filter((k) =>
        (TERM_RELATION_TYPES as readonly string[]).includes(k.toLowerCase().replaceAll('_', '-')),
      );
      const hasExplicit =
        rec.type !== undefined ||
        rec.relation !== undefined ||
        rec.term !== undefined ||
        rec.target !== undefined;
      const candidateKeys =
        typeKeys.length > 0 ? typeKeys : hasExplicit ? [] : Object.keys(rec).slice(0, 1);
      if (candidateKeys.length > 0) {
        for (const key of candidateKeys) {
          const value = rec[key];
          out.push({
            type: key.toLowerCase().replaceAll('_', '-'),
            target: (typeof value === 'string' ? value : String(value ?? '')).trim(),
          });
        }
        return;
      }
      const typeRaw = String(rec.type ?? rec.relation ?? 'related')
        .trim()
        .toLowerCase()
        .replaceAll('_', '-');
      const target = String(rec.term ?? rec.target ?? '').trim();
      out.push({ type: typeRaw || 'related', target });
    }
  };
  if (Array.isArray(raw)) {
    for (const entry of raw) pushEntry(entry);
  } else if (typeof raw === 'string') {
    for (const part of raw.split(/[,;]/)) pushEntry(part);
  }
  return out;
}

/** F-34.1: роль колонки табличного реестра по заголовку. */
export function registryColumnRole(header: string): string | undefined {
  const h = header.trim().toLowerCase().replaceAll('ё', 'е');
  if (/владел|owner|ответственн/.test(h)) return 'owner';
  if (/^(?:срок|due|дедлайн|deadline|дата)(?![A-Za-zА-Яа-яЁё])/.test(h)) return 'due';
  if (/^(?:статус|status|состояние)(?![A-Za-zА-Яа-яЁё])/.test(h)) return 'status';
  if (/ссылк|требован|связ/.test(h)) return 'links';
  return undefined;
}

export function sectionText(doc: ParsedDocument, headingRe: RegExp): string {
  const lines = doc.source.split('\n');
  const heading = doc.headings.find((h) => headingRe.test(h.text));
  if (!heading) return '';
  const next = doc.headings.find((h) => h.depth <= heading.depth && h.line > heading.line);
  // Виртуальный документ коллекции не читаем за его границу в исходном файле.
  const docEnd = doc.collectionEndLine ?? lines.length;
  const endLine = Math.min(next ? next.line - 1 : docEnd, docEnd);
  return lines.slice(heading.line, endLine).join('\n');
}

/**
 * Типовые скелетные фразы шаблонов/генераторов/импорта (P1-27.1): они одинаковы
 * у разных требований по построению и не должны давать ложное сходство.
 */
export const DEDUP_SKELETON_PHRASES = [
  'Как пользователь, я хочу <действие>, чтобы <ценность>.',
  'Как пользователь приложения, я хочу выполнять действие, чтобы получать измеримую пользу.',
  'Опишите поведение при недопустимом вводе или ошибке.',
  'Основной поток:',
];

/**
 * Текст для сравнения дубликатов (P1-27.1): формулировочная область
 * (как triadScopeText для SA-STR-005 — преамбула и формулировочные разделы,
 * без шаблонных «Критерии приёмки»/«Негативный сценарий»), минус скелетные
 * фразы и плейсхолдеры шаблонов `[...]`/`<...>`. Word-set кэшируется по объекту
 * документа один раз на прогон (P1-27.2), а не пересчитывается на каждую пару.
 */
export const DEDUP_WORDS_CACHE = new WeakMap<ParsedDocument, Set<string>>();

export function dedupWordsOf(doc: ParsedDocument): Set<string> {
  const cached = DEDUP_WORDS_CACHE.get(doc);
  if (cached) return cached;
  let text = triadScopeText(doc);
  for (const phrase of DEDUP_SKELETON_PHRASES) text = text.replaceAll(phrase, ' ');
  text = text.replace(/\[[^\]]*\]/g, ' ').replace(/<[^>]+>/g, ' ');
  const words = new Set(
    `${doc.frontmatter?.title ?? ''} ${text}`
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length >= 3),
  );
  DEDUP_WORDS_CACHE.set(doc, words);
  return words;
}

/**
 * Число документов в индексе воркспейса (P2-49): уникальные ParsedDocument по всем
 * спискам индекса; виртуальные документы коллекций — отдельные документы, документы
 * без ID в индекс не попадают и в сравнение дубликатов не участвуют.
 */
/**
 * P2-112.1: инвертированный индекс слов дедупликации по воркспейсу (слово → документы),
 * строится один раз на объект индекса (WeakMap, как INDEX_DOC_COUNT_CACHE ниже) —
 * вместо попарного Jaccard O(N²) кандидаты в дубликаты берутся только из документов,
 * делящих слова с проверяемым. Метод точный: пересечение считается по тем же словам,
 * пара без общих слов не может дать Jaccard ≥ порога.
 */
export interface DedupCandidateIndex {
  postings: Map<string, ParsedDocument[]>;
  idsByDoc: Map<ParsedDocument, string[]>;
}

export const DEDUP_INDEX_CACHE = new WeakMap<WorkspaceIndex, DedupCandidateIndex>();

export function dedupIndexOf(index: WorkspaceIndex): DedupCandidateIndex {
  const cached = DEDUP_INDEX_CACHE.get(index);
  if (cached) return cached;
  const postings = new Map<string, ParsedDocument[]>();
  const idsByDoc = new Map<ParsedDocument, string[]>();
  const seen = new Set<ParsedDocument>();
  for (const [id, docs] of index) {
    for (const d of docs) {
      const ids = idsByDoc.get(d);
      if (ids) ids.push(id);
      else idsByDoc.set(d, [id]);
      if (seen.has(d)) continue;
      seen.add(d);
      for (const w of dedupWordsOf(d)) {
        const list = postings.get(w);
        if (list) list.push(d);
        else postings.set(w, [d]);
      }
    }
  }
  const built = { postings, idsByDoc };
  DEDUP_INDEX_CACHE.set(index, built);
  return built;
}

/**
 * P2-112.1: совпадения SA-STR-025 (Jaccard ≥ 0.85) через инвертированный индекс:
 * пересечение по общим словам — из posting-списков, не попарным перебором всех
 * документов. Семантика совпадает с прежним попарным кодом (по одной записи на
 * пару «документ × объявленный ID другого документа»).
 */
export function dedupMatchesOf(
  index: WorkspaceIndex,
  doc: ParsedDocument,
  ownId: string,
): { otherId: string; similarity: number }[] {
  const ownWords = dedupWordsOf(doc);
  if (ownWords.size === 0) return [];
  const { postings, idsByDoc } = dedupIndexOf(index);
  // P2-112.2: prefix-filter поверх инвертированного индекса. При Jaccard ≥ 0.85
  // пересечение |A∩B| ≥ ⌈0.85·|A|⌉, поэтому какая-то часть первых
  // |A|−⌈0.85·|A|⌉+1 слов A (глобальный порядок — по частоте в корпусе, редкие
  // первыми) обязана встретиться в B: кандидаты берём только по posting-спискам
  // префиксных слов, а пересечение считаем точно по множествам. Фильтр точный
  // (ложных пропусков нет), на корпусе с общими словами он срезает почти всех.
  const threshold = 0.85;
  const prefixLen = ownWords.size - Math.ceil(threshold * ownWords.size) + 1;
  const sorted = [...ownWords].sort((x, y) => {
    const fx = postings.get(x)?.length ?? 0;
    const fy = postings.get(y)?.length ?? 0;
    return fx - fy || (x < y ? -1 : 1);
  });
  const candidates = new Set<ParsedDocument>();
  for (const w of sorted.slice(0, prefixLen)) {
    for (const other of postings.get(w) ?? []) {
      if (other !== doc) candidates.add(other);
    }
  }
  const matches: { otherId: string; similarity: number }[] = [];
  for (const other of candidates) {
    const otherWords = dedupWordsOf(other);
    if (otherWords.size === 0) continue;
    // Точное пересечение по меньшему множеству.
    const [small, large] =
      ownWords.size <= otherWords.size ? [ownWords, otherWords] : [otherWords, ownWords];
    let inter = 0;
    for (const w of small) if (large.has(w)) inter++;
    const union = ownWords.size + otherWords.size - inter;
    const similarity = union === 0 ? 0 : inter / union;
    if (similarity < threshold) continue;
    for (const otherId of idsByDoc.get(other) ?? []) {
      if (otherId === ownId) continue;
      matches.push({ otherId, similarity });
    }
  }
  return matches;
}

export const INDEX_DOC_COUNT_CACHE = new WeakMap<WorkspaceIndex, number>();

export function indexDocCount(index: WorkspaceIndex): number {
  const cached = INDEX_DOC_COUNT_CACHE.get(index);
  if (cached !== undefined) return cached;
  const unique = new Set<ParsedDocument>();
  for (const docs of index.values()) for (const d of docs) unique.add(d);
  INDEX_DOC_COUNT_CACHE.set(index, unique.size);
  return unique.size;
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function stemPattern(stem: string): string {
  const body = [...stem]
    .map((ch) => (ch === 'е' || ch === 'ё' ? '[её]' : escapeRegExp(ch)))
    .join('');
  return `${body}(?:[а-яё]+)?`;
}

export const BOUNDARY_BEFORE = '(?<![A-Za-zА-Яа-яЁё0-9])';
export const BOUNDARY_AFTER = '(?![A-Za-zА-Яа-яЁё0-9])';

/**
 * Единый предикат измеримости пункта AC (P1-25.2): SA-STR-021 и метрика качества
 * используют одну проверку. Измеримо — число с единицей из предметного списка
 * («2 секунды», «99,9 %», «≤48 ч») либо пороговое сравнение с числом
 * («не более 3 попыток», «at least 10»). Голая цифра без единицы/контекста
 * («2 роли», «OAuth 2.0», даты, номера серий) измеримостью не считается.
 */
export const AC_NUMBER = String.raw`\d+(?:[.,]\d+)?`;
export const AC_UNIT = String.raw`(?:%|процент\w*|percent|мс|ms|миллисекунд\w*|millisecond\w*|секунд\w*|seconds?|минут\w*|minutes?|час\w*|hours?|дней|дня|день|days?|лет|год\w*|years?|месяц\w*|months?|недел\w*|weeks?|байт\w*|bytes?|КБ|МБ|ГБ|ТБ|KB|MB|GB|TB|rps|tps|fps|Mbps|Gbps|Кбит\w*|Мбит\w*|Mbit\w*|px|пиксел\w*|(?:concurrent|active|simultaneous)\s+users?|(?:concurrent|active|simultaneous)\s+sessions?|одновременн\w*\s+пользовател\w*|активн\w*\s+пользовател\w*|users?|sessions?|пользовател\w*|сесси\w*|с(?![А-Яа-яЁёA-Za-z])|ч(?![А-Яа-яЁёA-Za-z]))`;
// P1-61.5: именованные проверяемые стандарты (AES-256, TLS 1.2, HTTP-код и т.п.) —
// конкретный критерий, а не «голое число».
export const AC_STANDARD_RE = /\b(?:AES|SHA|RSA|ECC|DSA|TLS|FIPS)[-\s]?\d+(?:[.-]\d+)*\b/i;
// P1-61.4: измеримые единицы темпа/ёмкости — «500 requests per second», «100 orders per minute».
export const AC_RATE_RE =
  /\d+(?:[.,]\d+)?\s+(?:requests?|orders?|events?|operations?|calls?|запрос\w*|заказ\w*|событ\w*|операц\w*|вызов\w*)\s+(?:per\s+(?:second|minute|hour|day)|в\s+(?:секунд\w*|минут\w*|час|день))/i;
export const AC_NUMBER_UNIT_RE = new RegExp(
  `${AC_NUMBER}\\s*(?:[-–—]\\s*${AC_NUMBER}\\s*)?${AC_UNIT}`,
  'i',
);
export const AC_COMPARATOR_RE = new RegExp(
  `(?:<=|>=|≤|≥|<|>|не более|не менее|at most|at least|within|в пределах)\\s*${AC_NUMBER}`,
  'i',
);

// Точный ожидаемый HTTP-код — проверяемый критерий (импорт OpenAPI строит AC так).
export const AC_HTTP_CODE_RE =
  /(?<![A-Za-zА-Яа-яЁё0-9])(?:код|http(?:-код)?|статус\w*|status)\s*:?\s*\d{3}(?!\d)/i;

export function isMeasurableAcItem(item: string): boolean {
  const text = item.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/^AC\d+\s*[:.)-]?\s*/i, '');
  return (
    AC_NUMBER_UNIT_RE.test(text) ||
    AC_RATE_RE.test(text) ||
    AC_STANDARD_RE.test(text) ||
    AC_COMPARATOR_RE.test(text) ||
    AC_HTTP_CODE_RE.test(text)
  );
}

/** Кэш скомпилированных regex по ключу паттерна (P2-2.1): не компилируем на каждый сегмент. */
export const REGEX_CACHE = new Map<string, RegExp>();
/** P2-82: кап кэша как у parse-кэша (LRU, доступ обновляет позицию). */
export const REGEX_CACHE_MAX = 256;
export function regexCacheSize(): number {
  return REGEX_CACHE.size;
}
export function cachedRegExp(source: string, flags: string): RegExp {
  const key = `${flags}:${source}`;
  let re = REGEX_CACHE.get(key);
  if (re) {
    REGEX_CACHE.delete(key);
    REGEX_CACHE.set(key, re);
    return re;
  }
  re = new RegExp(source, flags);
  REGEX_CACHE.set(key, re);
  while (REGEX_CACHE.size > REGEX_CACHE_MAX) {
    const oldest = REGEX_CACHE.keys().next().value;
    if (oldest === undefined) break;
    REGEX_CACHE.delete(oldest);
  }
  return re;
}

export const ROLE_GOAL_RE = new RegExp(
  `${BOUNDARY_BEFORE}(как|as|als|en tant qu[\\w']*)${BOUNDARY_AFTER}(?:,\\s*|\\s+)[^.]{0,120}?${BOUNDARY_BEFORE}(хочу|want|möchte|je veux|veux)${BOUNDARY_AFTER}`,
  'iu',
);
export const BENEFIT_RE = new RegExp(
  `${BOUNDARY_BEFORE}(чтобы|so that|damit|afin que|afin de|pour que)${BOUNDARY_AFTER}`,
  'iu',
);
