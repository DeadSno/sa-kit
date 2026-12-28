import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import type { CustomRuleConfig, SaKitConfig } from '../config/index.js';
import type { WorkspaceIndex } from '../ids/index.js';
import {
  baseId,
  collectDeclaredIds,
  extractAllReferences,
  findLineOfField,
  ID_TOKEN_REGEX,
  KNOWN_TYPES,
  patternForType,
  resolveRelation,
  TYPE_PREFIX,
} from '../ids/index.js';
import { isNfrDocument, NFR_ATTRIBUTES, parseNfrSpec } from '../nfr/index.js';
import { AC_HEADING_RE, acSectionRanges, locateInSegment, topRange } from '../parser/index.js';
import { SEMANTIC_RULES } from '../semantic/prompts.js';
import type {
  Diagnostic,
  HeadingRef,
  ParsedDocument,
  Severity,
  SourceRange,
} from '../types/index.js';
import {
  DE_VAGUE_WORDS,
  EN_VAGUE_WORDS,
  FR_VAGUE_WORDS,
  RU_STEM_BY_WORD,
  RU_VAGUE_WORDS,
} from './dictionaries.js';

export interface RuleContext {
  doc: ParsedDocument;
  config: SaKitConfig;
  index: WorkspaceIndex;
  /** Корень воркспейса для ограничения проверок локальных ссылок (MCP content-режим). */
  rootDir?: string;
  /** Покрытые тестами ID из tracer (F-06.4); undefined — проверка отключена. */
  traceCoveredIds?: Set<string>;
  /** F-30.5: покрытые AC-токены (`US-001.AC1`) из tracer; undefined — AC-проверка отключена. */
  traceCoveredAcIds?: Set<string>;
}

export interface RuleDef {
  id: string;
  title: string;
  defaultSeverity: Severity;
  types?: string[];
  check: (ctx: RuleContext) => Diagnostic[];
}

/** Единственный источник severity для встроенных правил — RuleDef.defaultSeverity. */
function diag(
  ruleId: string,
  message: string,
  range: SourceRange,
  override?: Severity,
): Diagnostic {
  const severity =
    override ??
    RULES.find((r) => r.id === ruleId)?.defaultSeverity ??
    (ruleId.startsWith('SA-SEM-') ? 'warn' : 'error');
  return { ruleId, severity, message, range, source: 'structural' };
}

/**
 * P2-56: единый лимит показанных диагностик на правило. Вхождения сверх лимита
 * считаются, а не теряются: в конце — одна info-диагностика с полным счётчиком.
 */
interface DiagCapState {
  limit: number;
  total: number;
  shown: number;
}

function diagCap(config: SaKitConfig): DiagCapState {
  return { limit: config.thresholds.maxDiagnosticsPerRule ?? 20, total: 0, shown: 0 };
}

function countCapped(state: DiagCapState, out: Diagnostic[], make: () => Diagnostic): void {
  state.total++;
  if (state.shown < state.limit) {
    out.push(make());
    state.shown++;
  }
}

function finishDiagCap(
  state: DiagCapState,
  out: Diagnostic[],
  ruleId: string,
  range: SourceRange,
): void {
  if (state.total > state.limit) {
    out.push(
      diag(
        ruleId,
        `Показаны первые ${state.limit} из ${state.total} вхождений: остальные скрыты лимитом thresholds.maxDiagnosticsPerRule`,
        range,
        'info',
      ),
    );
  }
}

function joinedText(doc: ParsedDocument): string {
  return doc.segments.map((s) => s.text).join(' ');
}

/**
 * Текст для поиска триады SA-STR-005: преамбула под H1 и формулировочные
 * разделы — не весь документ, иначе случайные «как … хочу» из приложений
 * закрывают отсутствующую историю.
 */
function triadScopeText(doc: ParsedDocument): string {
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

function hasHeading(doc: ParsedDocument, re: RegExp): boolean {
  return doc.headings.some((h) => re.test(h.text));
}

/**
 * Общий классификатор нормативных разделов для SA-STR-018/022 (P1-26.1):
 * формулировки/критерии/требования — нормативны, но подсекции негативных и
 * ошибочных сценариев («может вернуть ошибку» там легитимно) — нет.
 */
const NORMATIVE_HEADING_RE =
  /(формулиров|критер|требован|acceptance|requirement|сценари|scenario|постуслов|postcondition)/i;
const NEGATIVE_HEADING_RE = /(негативн|ошибк|исключ|error|negative|failure|exception|invalid)/i;

function isNormativeSection(headingText: string): boolean {
  return NORMATIVE_HEADING_RE.test(headingText) && !NEGATIVE_HEADING_RE.test(headingText);
}

/**
 * Общий источник модальности EARS-правил 026/027 (P1-35.1/N-13): детект
 * нормативности и шаблоны обязаны использовать один набор, иначе «обязан»
 * детектится, но не принимается ни одним шаблоном.
 */
const EARS_MODAL_SRC = 'долж[а-я]*|обязан[а-я]*|shall|must|should';
const EARS_DOT = '\uE000';

/**
 * P1-35.2/N-14: точки в десятичных дробях (0.5) и сокращениях (т.е., e.g.)
 * не должны резать предложения при сплите. Точка заменяется плейсхолдером
 * той же длины — индексы и range не смещаются; перед показом восстанавливается.
 */
function protectEarsDots(s: string): string {
  return s
    .replace(/(\d)\.(?=\d)/g, `$1${EARS_DOT}`)
    .replace(/(?<![A-Za-zА-Яа-яЁё])(т\.е\.|т\.д\.|т\.п\.|e\.g\.|i\.e\.|etc\.|vs\.)/gi, (m) =>
      m.replaceAll('.', EARS_DOT),
    );
}

/** Ближайший предшествующий сегменту заголовок второго+ уровня. */
function sectionHeadingAt(doc: ParsedDocument, line: number): HeadingRef | undefined {
  return [...doc.headings].filter((h) => h.depth >= 2 && h.line <= line).pop();
}

/** F-34.1: вид реестра по заголовку секции («## Реестр рисков», «## Открытые вопросы»…). */
function registryKindFromHeading(text: string): string | undefined {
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
  return undefined;
}

function lineRange(line: number): SourceRange {
  return { start: { line, column: 1 }, end: { line, column: 1 } };
}

/** Таблица markdown: ячейки строки без крайних `|`; поддерживает `\|`. */
function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replaceAll('\\|', '|').trim());
}

function isTableSeparator(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));
}

/** F-34.1: проверка due/статуса для записи реестра (frontmatter, таблица, секция). */
function registryDueIssue(dueText: string, status: string): string | undefined {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueText) || Number.isNaN(Date.parse(dueText))) {
    return `due должен быть датой ГГГГ-ММ-ДД, получено «${dueText}»`;
  }
  const terminal =
    /(resolved|closed|accepted|rejected|done|отклон|закрыт|решён|решен|принят[аоы]?)/.test(
      status.toLowerCase(),
    );
  const today = new Date();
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
const REGISTRY_LIFECYCLES: Record<string, Record<string, string[]>> = {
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
};

/** F-34.1: допустимые переходы канонических статусов (previousStatus → status). */
const REGISTRY_TRANSITIONS: Record<string, Record<string, string[]>> = {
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
};

function canonicalRegistryStatus(kind: string, raw: string): string | undefined {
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
function registryStatusIssue(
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

/** F-34.1: в строке/тексте записи есть ссылка на требование или URL. */
function hasRegistryLink(text: string): boolean {
  return (
    /\b(?:US|UC|FR|NFR|TC)(?:-[A-Z]{2,4})?-\d{2,6}(?:\.AC\d+)?\b/.test(text) ||
    /https?:\/\/|\[[^\]]+\]\([^)]+\)/.test(text)
  );
}

const TERM_RELATION_TYPES = ['broader', 'narrower', 'related', 'part-of', 'replaces'] as const;

/** F-34.3: синонимы термина из frontmatter (`synonyms`: массив или строка через ,/;). */
function termSynonymsOf(doc: ParsedDocument): string[] {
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
function termRelationsOf(doc: ParsedDocument): { type: string; target: string }[] {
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
function registryColumnRole(header: string): string | undefined {
  const h = header.trim().toLowerCase().replaceAll('ё', 'е');
  if (/владел|owner|ответственн/.test(h)) return 'owner';
  if (/^(?:срок|due|дедлайн|deadline|дата)(?![A-Za-zА-Яа-яЁё])/.test(h)) return 'due';
  if (/^(?:статус|status|состояние)(?![A-Za-zА-Яа-яЁё])/.test(h)) return 'status';
  if (/ссылк|требован|связ/.test(h)) return 'links';
  return undefined;
}

function sectionText(doc: ParsedDocument, headingRe: RegExp): string {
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
const DEDUP_SKELETON_PHRASES = [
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
const DEDUP_WORDS_CACHE = new WeakMap<ParsedDocument, Set<string>>();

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
const INDEX_DOC_COUNT_CACHE = new WeakMap<WorkspaceIndex, number>();

export function indexDocCount(index: WorkspaceIndex): number {
  const cached = INDEX_DOC_COUNT_CACHE.get(index);
  if (cached !== undefined) return cached;
  const unique = new Set<ParsedDocument>();
  for (const docs of index.values()) for (const d of docs) unique.add(d);
  INDEX_DOC_COUNT_CACHE.set(index, unique.size);
  return unique.size;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stemPattern(stem: string): string {
  const body = [...stem]
    .map((ch) => (ch === 'е' || ch === 'ё' ? '[её]' : escapeRegExp(ch)))
    .join('');
  return `${body}(?:[а-яё]+)?`;
}

const BOUNDARY_BEFORE = '(?<![A-Za-zА-Яа-яЁё0-9])';
const BOUNDARY_AFTER = '(?![A-Za-zА-Яа-яЁё0-9])';

/**
 * Единый предикат измеримости пункта AC (P1-25.2): SA-STR-021 и метрика качества
 * используют одну проверку. Измеримо — число с единицей из предметного списка
 * («2 секунды», «99,9 %», «≤48 ч») либо пороговое сравнение с числом
 * («не более 3 попыток», «at least 10»). Голая цифра без единицы/контекста
 * («2 роли», «OAuth 2.0», даты, номера серий) измеримостью не считается.
 */
const AC_NUMBER = String.raw`\d+(?:[.,]\d+)?`;
const AC_UNIT = String.raw`(?:%|процент\w*|percent|мс|ms|миллисекунд\w*|millisecond\w*|секунд\w*|seconds?|минут\w*|minutes?|час\w*|hours?|дней|дня|день|days?|байт\w*|bytes?|КБ|МБ|ГБ|KB|MB|GB|rps|tps|px|пиксел\w*|с(?![А-Яа-яЁёA-Za-z])|ч(?![А-Яа-яЁёA-Za-z]))`;
const AC_NUMBER_UNIT_RE = new RegExp(
  `${AC_NUMBER}\\s*(?:[-–—]\\s*${AC_NUMBER}\\s*)?${AC_UNIT}`,
  'i',
);
const AC_COMPARATOR_RE = new RegExp(
  `(?:<=|>=|≤|≥|<|>|не более|не менее|at most|at least|within|в пределах)\\s*${AC_NUMBER}`,
  'i',
);

// Точный ожидаемый HTTP-код — проверяемый критерий (импорт OpenAPI строит AC так).
const AC_HTTP_CODE_RE =
  /(?<![A-Za-zА-Яа-яЁё0-9])(?:код|http(?:-код)?|статус\w*|status)\s*:?\s*\d{3}(?!\d)/i;

export function isMeasurableAcItem(item: string): boolean {
  const text = item.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/^AC\d+\s*[:.)-]?\s*/i, '');
  return AC_NUMBER_UNIT_RE.test(text) || AC_COMPARATOR_RE.test(text) || AC_HTTP_CODE_RE.test(text);
}

/** Кэш скомпилированных regex по ключу паттерна (P2-2.1): не компилируем на каждый сегмент. */
const REGEX_CACHE = new Map<string, RegExp>();
function cachedRegExp(source: string, flags: string): RegExp {
  const key = `${flags}:${source}`;
  let re = REGEX_CACHE.get(key);
  if (!re) {
    re = new RegExp(source, flags);
    REGEX_CACHE.set(key, re);
  }
  return re;
}

const ROLE_GOAL_RE = new RegExp(
  `${BOUNDARY_BEFORE}(как|as|als|en tant qu[\\w']*)${BOUNDARY_AFTER}(?:,\\s*|\\s+)[^.]{0,120}?${BOUNDARY_BEFORE}(хочу|want|möchte|je veux|veux)${BOUNDARY_AFTER}`,
  'iu',
);
const BENEFIT_RE = new RegExp(
  `${BOUNDARY_BEFORE}(чтобы|so that|damit|afin que|afin de|pour que)${BOUNDARY_AFTER}`,
  'iu',
);

export const RULES: RuleDef[] = [
  {
    id: 'SA-STR-001',
    title: 'Требуется идентификатор (поле id во frontmatter)',
    defaultSeverity: 'error',
    // При непарсящемся frontmatter единственная корневая ошибка — SA-STR-013;
    // SA-STR-001 поверх неё не выдаём (P1-33.2: одна причина — одна ошибка).
    check: ({ doc }) =>
      doc.frontmatter?.id || doc.frontmatterError
        ? []
        : [
            diag(
              'SA-STR-001',
              'Нет идентификатора: заполните поле "id" во frontmatter, например US-042',
              topRange(),
            ),
          ],
  },
  {
    id: 'SA-STR-002',
    title: 'Идентификатор не соответствует формату типа документа',
    defaultSeverity: 'error',
    check: ({ doc, config }) => {
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const pattern = patternForType(doc.frontmatter?.type, config.ids.patterns);
      if (pattern.test(id)) return [];
      const line = findLineOfField(doc.source, 'id');
      return [
        diag(
          'SA-STR-002',
          `ID "${id}" не соответствует формату для типа "${doc.frontmatter?.type ?? '?'}": ожидается ${pattern.source}`,
          { start: { line, column: 1 }, end: { line, column: 1 } },
        ),
      ];
    },
  },
  {
    id: 'SA-STR-003',
    title: 'Дубликат идентификатора в воркспейсе',
    defaultSeverity: 'error',
    check: ({ doc, index }) => {
      // P2-64.3: проверяем все объявленные ID (frontmatter + ID-заголовки, как индекс),
      // а не только frontmatter.id — иначе дубль виден только на одном участнике.
      const declared = [...new Set(collectDeclaredIds(doc))];
      if (declared.length === 0) return [];
      const out: Diagnostic[] = [];
      for (const id of declared) {
        const list = index.get(id) ?? [];
        if (list.length <= 1) continue;
        if (!list.some((d) => d !== doc)) continue;
        const fmLine = findLineOfField(doc.source, 'id');
        const heading = doc.headings.find((h) => h.text.includes(id));
        const line = doc.frontmatter?.id === id ? fmLine : (heading?.line ?? fmLine);
        // Сообщение не зависит от порядка файлов (переименование не сдвигает fingerprint).
        out.push(
          diag('SA-STR-003', `Дубликат ID ${id} в воркспейсе`, {
            start: { line, column: 1 },
            end: { line, column: 1 },
          }),
        );
      }
      return out;
    },
  },
  {
    id: 'SA-STR-004',
    title: 'Обязательные поля frontmatter: type, title, status',
    defaultSeverity: 'error',
    check: ({ doc }) => {
      const fm = doc.frontmatter;
      if (!fm) return [];
      const out: Diagnostic[] = [];
      for (const field of ['type', 'title', 'status'] as const) {
        if (!fm[field]) {
          out.push(
            diag('SA-STR-004', `Не заполнено обязательное поле frontmatter "${field}"`, topRange()),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-005',
    title: 'Триада истории «роль → хочу → чтобы» (RU/EN/de/fr)',
    defaultSeverity: 'warn',
    types: ['user-story'],
    check: ({ doc }) => {
      const text = triadScopeText(doc);
      const roleGoal = ROLE_GOAL_RE.test(text);
      const benefit = BENEFIT_RE.test(text);
      if (roleGoal && benefit) return [];
      const missing = [
        !roleGoal ? '«Как …, я хочу …»' : null,
        !benefit ? '«чтобы …» (ценность)' : null,
      ]
        .filter(Boolean)
        .join(' и ');
      return [diag('SA-STR-005', `Не найдена часть триады истории: ${missing}`, topRange())];
    },
  },
  {
    id: 'SA-STR-006',
    title: 'Слова-туманы (непроверяемые формулировки, словари RU/EN/de/fr)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const allow = new Set(config.dictionaries.allow.map((w) => w.toLowerCase()));
      // Allow-list по стеммам: «удобный» в allow подавляет и «удобного», и «удобную».
      const normalizeWord = (w: string): string => w.toLowerCase().replaceAll('ё', 'е');
      const stemByWord = new Map(
        Object.entries(RU_STEM_BY_WORD).map(([k, v]) => [normalizeWord(k), normalizeWord(v)]),
      );
      const knownStems = [...new Set(stemByWord.values())];
      const projectStem = (word: string): string | null => {
        const w = normalizeWord(word);
        let best: string | null = null;
        for (const stem of knownStems) {
          if (w.startsWith(stem) && (best === null || stem.length > best.length)) best = stem;
        }
        return best;
      };
      const stemOfWord = (word: string): string | null =>
        stemByWord.get(normalizeWord(word)) ?? projectStem(word);
      const allowStems = new Set<string>();
      if (config.dictionaries.stemmed) {
        for (const w of allow) {
          const stem = stemOfWord(w);
          if (stem) allowStems.add(stem);
        }
      }
      const terms: { label: string; pattern: string }[] = [];
      const seenPatterns = new Set<string>();
      const pushTerm = (label: string, pattern: string): void => {
        if (allow.has(label) || seenPatterns.has(pattern)) return;
        if (allowStems.has(normalizeWord(label)) || allowStems.has(projectStem(label) ?? '')) {
          return;
        }
        seenPatterns.add(pattern);
        terms.push({ label, pattern });
      };
      if (config.dictionaries.languages.includes('ru')) {
        for (const w of RU_VAGUE_WORDS) {
          const lw = w.toLowerCase();
          const stem =
            config.dictionaries.stemmed && !w.includes(' ') ? RU_STEM_BY_WORD[lw] : undefined;
          if (stem) pushTerm(stem, stemPattern(stem));
          else pushTerm(lw, escapeRegExp(w));
        }
      }
      if (config.dictionaries.languages.includes('en')) {
        for (const w of EN_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      if (config.dictionaries.languages.includes('de')) {
        for (const w of DE_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      if (config.dictionaries.languages.includes('fr')) {
        for (const w of FR_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      for (const w of config.dictionaries.extra) pushTerm(w.toLowerCase(), escapeRegExp(w));
      const compiledTerms = terms.map((term) => ({
        ...term,
        re: cachedRegExp(`${BOUNDARY_BEFORE}${term.pattern}${BOUNDARY_AFTER}`, 'giu'),
      }));
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      for (const segment of doc.segments) {
        for (const term of compiledTerms) {
          const re = term.re;
          re.lastIndex = 0;
          let m = re.exec(segment.text);
          while (m !== null) {
            const matchedStem = stemOfWord(m[0]);
            if (
              allow.has(m[0].toLowerCase()) ||
              (matchedStem !== null && allowStems.has(matchedStem))
            ) {
              m = re.exec(segment.text);
              continue;
            }
            const found = m;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-006',
                `Слово-туман "${found[0]}": замените измеримым критерием`,
                locateInSegment(segment, found.index, found[0].length),
              ),
            );
            m = re.exec(segment.text);
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-006', topRange());
      return out;
    },
  },
  {
    id: 'SA-STR-007',
    title: 'Нет раздела критериев приёмки',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      hasHeading(doc, AC_HEADING_RE)
        ? []
        : [
            diag(
              'SA-STR-007',
              'Нет заголовка критериев приёмки (например "Критерии приёмки")',
              topRange(),
            ),
          ],
  },
  {
    id: 'SA-STR-008',
    title: 'Критерии приёмки без пунктов списка',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const section = sectionText(doc, AC_HEADING_RE);
      if (!section) return [];
      const items = section.split('\n').filter((l) => /^\s*([-*]|(\d+)\.)\s+/.test(l));
      return items.length > 0
        ? []
        : [
            diag(
              'SA-STR-008',
              'В критериях приёмки нет пунктов списка: добавьте проверяемые пункты AC1, AC2, …',
              topRange(),
            ),
          ];
    },
  },
  {
    id: 'SA-STR-009',
    title: 'Нет негативного сценария / обработки ошибок',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${joinedText(doc)}`;
      return /(негативн|ошибк|исключ|сбо|недопустим|не допускает|превышен|отсутств|недостаточ|error|exception|negative|failure|invalid)/i.test(
        haystack,
      )
        ? []
        : [
            diag(
              'SA-STR-009',
              'Не описан негативный сценарий: что происходит при ошибке или недопустимом вводе',
              topRange(),
            ),
          ];
    },
  },
  {
    id: 'SA-STR-010',
    title: 'Ссылка на отсутствующее требование или неверный тип связи (F-04)',
    defaultSeverity: 'error',
    check: ({ doc, index }) => {
      const own = doc.frontmatter?.id;
      const ownBase = own ? baseId(own) : undefined;
      const ownPrefix = ownBase?.match(/^(US|UC|FR|NFR)/)?.[1];
      const typeByPrefix: Record<string, string> = Object.fromEntries(
        Object.entries(TYPE_PREFIX).map(([type, prefix]) => [prefix, type]),
      );
      const allowedFor = (relation: string, sourcePrefix: string): string[] | undefined => {
        if (relation === 'implements') {
          return { US: ['FR', 'UC'], UC: ['FR'], FR: ['FR', 'UC'], NFR: ['FR'] }[sourcePrefix];
        }
        if (relation === 'supersedes') return [sourcePrefix];
        return undefined;
      };
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        ID_TOKEN_REGEX.lastIndex = 0;
        let m = ID_TOKEN_REGEX.exec(segment.text);
        while (m !== null) {
          const refId = m[0];
          const refBase = baseId(refId);
          const range = locateInSegment(segment, m.index, refId.length);
          if (/^(?:US|UC|FR|NFR)-/.test(refBase) && refBase !== ownBase) {
            const targets = index.get(refBase);
            if (!targets || targets.length === 0) {
              out.push(diag('SA-STR-010', `Ссылка на отсутствующее требование ${refId}`, range));
            } else if (ownPrefix) {
              const targetType =
                targets[0]?.frontmatter?.type ??
                typeByPrefix[refBase.match(/^(US|UC|FR|NFR)/)?.[1] ?? ''];
              const targetPrefix =
                Object.entries(TYPE_PREFIX).find(([, p]) => p === targetType)?.[1] ??
                refBase.match(/^(US|UC|FR|NFR)/)?.[1];
              // Отношение ищем только в том же предложении перед ID (P1-24.2):
              // глагол из предыдущего предложения не определяет тип этой ссылки.
              const beforeId = segment.text.slice(0, m.index);
              const sentenceStart =
                Math.max(
                  beforeId.lastIndexOf('.'),
                  beforeId.lastIndexOf('!'),
                  beforeId.lastIndexOf('?'),
                  beforeId.lastIndexOf(';'),
                  beforeId.lastIndexOf('\n'),
                ) + 1;
              const windowText = beforeId.slice(sentenceStart);
              // P2-61/F-30.1: общий резолвер связи — явный маркер `implements:` перед ID
              // (error), иначе ближайший глагол в пределах предложения до или после ID.
              let sentenceEnd = segment.text.length;
              for (const sep of ['.', '!', '?', ';', '\n']) {
                const pos = segment.text.indexOf(sep, m.index + refId.length);
                if (pos !== -1 && pos < sentenceEnd) sentenceEnd = pos;
              }
              let afterText = segment.text.slice(m.index + refId.length, sentenceEnd);
              if (ownBase) {
                const ownPos = afterText.indexOf(ownBase);
                if (ownPos >= 0) afterText = afterText.slice(0, ownPos);
              }
              const resolved = resolveRelation(windowText, afterText);
              const relation = resolved.relation;
              const explicit = resolved.explicit;
              const allowed = allowedFor(relation, ownPrefix);
              if (allowed && targetPrefix && !allowed.includes(targetPrefix)) {
                out.push(
                  diag(
                    'SA-STR-010',
                    `Тип связи ${relation} не соответствует для ${refId}: ${ownPrefix} → ${targetPrefix} (ожидается ${allowed.join('|')})`,
                    range,
                    explicit ? undefined : 'warn',
                  ),
                );
              }
            }
          }
          m = ID_TOKEN_REGEX.exec(segment.text);
        }
      }
      // P2-63: ссылки из inline-code — тот же контроль существования и типа связи,
      // окно глагола берётся из исходной строки; лексические правила их не видят.
      for (const ref of doc.inlineRefs ?? []) {
        const refBase = baseId(ref.id);
        if (!/^(?:US|UC|FR|NFR)-/.test(refBase) || refBase === ownBase) continue;
        const targets = index.get(refBase);
        if (!targets || targets.length === 0) {
          out.push(diag('SA-STR-010', `Ссылка на отсутствующее требование ${ref.id}`, ref.range));
          continue;
        }
        if (!ownPrefix) continue;
        const targetType =
          targets[0]?.frontmatter?.type ??
          typeByPrefix[refBase.match(/^(US|UC|FR|NFR)/)?.[1] ?? ''];
        const targetPrefix =
          Object.entries(TYPE_PREFIX).find(([, p]) => p === targetType)?.[1] ??
          refBase.match(/^(US|UC|FR|NFR)/)?.[1];
        const lineText = doc.source.split('\n')[ref.range.start.line - 1] ?? '';
        const col = Math.max(0, ref.range.start.column - 1);
        const beforeLine = lineText.slice(0, col);
        const lineSentenceStart =
          Math.max(
            beforeLine.lastIndexOf('.'),
            beforeLine.lastIndexOf('!'),
            beforeLine.lastIndexOf('?'),
            beforeLine.lastIndexOf(';'),
          ) + 1;
        const windowText = beforeLine.slice(lineSentenceStart);
        let afterText = lineText.slice(col + ref.id.length);
        const dotPos = afterText.search(/[.!?;]/);
        if (dotPos >= 0) afterText = afterText.slice(0, dotPos);
        if (ownBase) {
          const ownPos = afterText.indexOf(ownBase);
          if (ownPos >= 0) afterText = afterText.slice(0, ownPos);
        }
        const resolved = resolveRelation(windowText, afterText);
        const relation = resolved.relation;
        const explicit = resolved.explicit;
        const allowed = allowedFor(relation, ownPrefix);
        if (allowed && targetPrefix && !allowed.includes(targetPrefix)) {
          out.push(
            diag(
              'SA-STR-010',
              `Тип связи ${relation} не соответствует для ${ref.id}: ${ownPrefix} → ${targetPrefix} (ожидается ${allowed.join('|')})`,
              ref.range,
              explicit ? undefined : 'warn',
            ),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-011',
    title: 'Битая локальная ссылка в Markdown',
    defaultSeverity: 'warn',
    check: ({ doc, rootDir }) => {
      const out: Diagnostic[] = [];
      const root = rootDir ? resolve(rootDir) : undefined;
      // P1-49: относительный путь документа разрешаем от корня воркспейса, а не от
      // process.cwd() сервера (LSP/VS Code могут стартовать вне проекта).
      const docAbs = root && !isAbsolute(doc.path) ? resolve(root, doc.path) : resolve(doc.path);
      const docDir = dirname(docAbs);
      const within = (p: string): boolean =>
        !root || p === root || p.startsWith(root + sep) || p.startsWith(`${root}/`);
      for (const link of doc.links) {
        const url = link.url.trim();
        // P2-64.5: file:/ftp: — не локальные относительные ссылки, SA-STR-011 их не проверяет.
        if (!url || /^(https?:|mailto:|#|\/\/|data:|file:|ftp:)/i.test(url)) continue;
        const target = url.split('#')[0];
        if (!target) continue;
        let decoded: string;
        try {
          decoded = decodeURIComponent(target);
        } catch {
          decoded = target;
        }
        const resolved = resolve(docDir, decoded);
        // При заданном корне не проверяем существование файлов вне воркспейса.
        if (root && !within(resolved)) continue;
        if (!existsSync(resolved)) {
          out.push(diag('SA-STR-011', `Локальный файл по ссылке не найден: ${url}`, link.range));
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-012',
    title: 'Плейсхолдеры TODO/TBD/XXX/FIXME',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      const re = cachedRegExp(`${BOUNDARY_BEFORE}(TODO|TBD|XXX|FIXME)${BOUNDARY_AFTER}`, 'g');
      for (const segment of doc.segments) {
        re.lastIndex = 0;
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-012',
              `Незавершённая часть документа: маркер ${m[1]}`,
              locateInSegment(segment, m.index, m[0].length),
            ),
          );
          m = re.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-013',
    title: 'Некорректный frontmatter',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      doc.frontmatterError
        ? [diag('SA-STR-013', `Frontmatter: ${doc.frontmatterError}`, topRange())]
        : [],
  },
  {
    id: 'SA-STR-014',
    title: 'Нет заголовка уровня 1',
    defaultSeverity: 'warn',
    check: ({ doc }) =>
      doc.collectionSection || doc.headings.some((h) => h.depth === 1)
        ? []
        : [diag('SA-STR-014', 'Нет заголовка # уровня 1 с названием документа', topRange())],
  },
  {
    id: 'SA-STR-015',
    title: 'Файл назван не по конвенции <ID>.md (опция ids.pathConvention)',
    defaultSeverity: 'error',
    check: ({ doc, config }) => {
      if (!config.ids.pathConvention) return [];
      if (doc.collectionSection) return [];
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const base = doc.path.split(/[\\/]/).pop() ?? doc.path;
      return base === `${id}.md`
        ? []
        : [
            diag(
              'SA-STR-015',
              `Имя файла "${base}" не соответствует ID: ожидается ${id}.md`,
              topRange(),
            ),
          ];
    },
  },
  {
    id: 'SA-STR-016',
    title: 'Неизвестное значение поля type',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const type = doc.frontmatter?.type;
      if (!type || KNOWN_TYPES.includes(type)) return [];
      return [
        diag(
          'SA-STR-016',
          `Неизвестный тип "${type}": ожидается один из ${KNOWN_TYPES.join(', ')}`,
          topRange(),
        ),
      ];
    },
  },
  {
    id: 'SA-STR-017',
    title: 'Конструкция «и/или» (лексическая двусмысленность)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      const re = cachedRegExp(
        `${BOUNDARY_BEFORE}(?:и\\s*\\/\\s*или|and\\/or)${BOUNDARY_AFTER}`,
        'giu',
      );
      for (const segment of doc.segments) {
        re.lastIndex = 0;
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-017',
              'Конструкция «и/или» двусмысленна: разведите случаи или укажите точное условие',
              locateInSegment(segment, m.index, m[0].length),
            ),
          );
          m = re.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-018',
    title: 'Местоимение в начале предложения без явного антецедента (нормативные разделы)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      // EN-местоимения — регистрозависимо: «IT department» — не местоимение It.
      const reRu =
        /(?:^|[.!?]\s+)(Этот|Эта|Эти|Это|Он|Она|Они|Данный|Указанный)(?![A-Za-zА-Яа-яЁё])/giu;
      const reEn = /(?:^|[.!?]\s+)(This|That|It|They)(?![A-Za-zА-Яа-яЁё0-9])/g;
      const startupLine = (segment: (typeof doc.segments)[number]): number =>
        segment.range.start.line;
      const isSentenceStartAtZero = (
        segment: (typeof doc.segments)[number],
        prev: (typeof doc.segments)[number] | undefined,
      ): boolean => {
        if (!prev) return true;
        const prevText = prev.text.trimEnd();
        if (/[.!?…]$/.test(prevText)) return true;
        // Новый блок (абзац/список по пустой строке) или заголовок между сегментами.
        if (startupLine(segment) - prev.range.end.line >= 2) return true;
        return doc.headings.some(
          (h) =>
            h.line > prev.range.start.line &&
            h.range.end.line < startupLine(segment) &&
            h.range.end.line >= prev.range.end.line,
        );
      };
      doc.segments.forEach((segment, segmentIndex) => {
        const prev = doc.segments[segmentIndex - 1];
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) return;
        for (const re of [reRu, reEn]) {
          re.lastIndex = 0;
          let m = re.exec(segment.text);
          while (m !== null) {
            const word = m[1] ?? m[0];
            const start = m.index + (m[0].length - word.length);
            if (m.index === 0 && !isSentenceStartAtZero(segment, prev)) {
              m = re.exec(segment.text);
              continue;
            }
            // P2-36: детерминатив «This function…» и expletive «It shall be possible…»
            // на ReqEval дают FP, но их исключения ломают собственный корпус (S105/S106)
            // и TP на внешних nocuous-строках (детерминатив/expletive неотличимы без POS) —
            // правило сознательно остаётся широким, ограничение зафиксировано в BENCHMARK.
            out.push(
              diag(
                'SA-STR-018',
                `Местоимение «${word}» в начале предложения: назовите сущность явно`,
                locateInSegment(segment, start, word.length),
              ),
            );
            m = re.exec(segment.text);
          }
        }
      });
      return out;
    },
  },
  {
    id: 'SA-STR-019',
    title: 'Пассивные/канцелярские конструкции вместо деятеля',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const phrases =
        'должно быть обеспечено|должна быть обеспечена|должны быть обеспечены|будет осуществляться|осуществляется посредством|осуществляется путём|производится путём|в установленном порядке|will be provided|will be stored|shall be ensured|must be ensured|is performed|are stored|wird bereitgestellt|wird gespeichert|muss gewährleistet werden|sera fourni|sera stocké|doit être assuré';
      const out: Diagnostic[] = [];
      const re = new RegExp(`${BOUNDARY_BEFORE}(${phrases})${BOUNDARY_AFTER}`, 'giu');
      for (const segment of doc.segments) {
        re.lastIndex = 0;
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-019',
              `Пассивная конструкция «${m[0]}»: укажите деятеля и действие («Система должна …»)`,
              locateInSegment(segment, m.index, m[0].length),
            ),
          );
          m = re.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-020',
    title: 'Отсылка без цели («см. ниже», «подробнее ниже»)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      const re = cachedRegExp(
        `${BOUNDARY_BEFORE}(?:см\\.\\s*(?:ниже|выше)|подробнее\\s+(?:ниже|выше)|детали\\s+ниже|see\\s+(?:below|above))${BOUNDARY_AFTER}`,
        'giu',
      );
      for (const segment of doc.segments) {
        re.lastIndex = 0;
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-020',
              'Отсылка без конкретной цели: укажите раздел, документ или требование',
              locateInSegment(segment, m.index, m[0].length),
            ),
          );
          m = re.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-021',
    title: 'Измеримость критериев приёмки (число с единицей или пороговое сравнение в AC)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      // P2-69.2: проверяем пункты во всех AC-разделах документа, не только в первом.
      const ranges = acSectionRanges(doc);
      if (ranges.length === 0) return [];
      // Диагностика — на строку конкретного пункта AC (P1-25.3), а не на заголовок.
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      for (const range of ranges) {
        for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
          const line = lines[idx] ?? '';
          if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
          if (isMeasurableAcItem(line)) continue;
          const lineNo = idx + 1;
          out.push(
            diag(
              'SA-STR-021',
              `AC без измеримого критерия (нужны число с единицей или пороговое сравнение): «${line.trim().slice(0, 60)}»`,
              {
                start: { line: lineNo, column: 1 },
                end: { line: lineNo, column: line.length + 1 },
              },
            ),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-022',
    title: 'RFC-2119 модальность: слабые «может/may» в нормативных разделах',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      const weakRe = new RegExp(
        `${BOUNDARY_BEFORE}(может|могут|можно|may|might)${BOUNDARY_AFTER}`,
        'giu',
      );
      const canRe = new RegExp(`${BOUNDARY_BEFORE}can${BOUNDARY_AFTER}`, 'giu');
      // Опциональное требование легитимно помечается как таковое (P1-26.2):
      // RFC-2119 MAY капсом или слово «optional/необязательно» в том же предложении.
      const optionalRe = /(опциональн|необязательно|по желанию|optional)/i;
      const sentenceAround = (text: string, index: number): string => {
        const start =
          Math.max(
            text.lastIndexOf('.', index),
            text.lastIndexOf('!', index),
            text.lastIndexOf('?', index),
            text.lastIndexOf(';', index),
            text.lastIndexOf('\n', index),
          ) + 1;
        let end = text.length;
        for (const sep of ['.', '!', '?', ';', '\n']) {
          const at = text.indexOf(sep, index);
          if (at >= 0 && at < end) end = at;
        }
        return text.slice(start, end);
      };
      const messageFor = (word: string): string =>
        `Слабая модальность «${word}» в нормативном тексте: для требований нужен «должен/must» (RFC 2119)`;
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        weakRe.lastIndex = 0;
        let m = weakRe.exec(segment.text);
        while (m !== null) {
          const isRfcMay = m[0] === 'MAY';
          if (!isRfcMay && !optionalRe.test(sentenceAround(segment.text, m.index))) {
            out.push(
              diag('SA-STR-022', messageFor(m[0]), locateInSegment(segment, m.index, m[0].length)),
            );
          }
          m = weakRe.exec(segment.text);
        }
        // EN «can» чаще описывает способность, а не ослабленную обязанность, — только info.
        canRe.lastIndex = 0;
        let c = canRe.exec(segment.text);
        while (c !== null) {
          out.push(
            diag(
              'SA-STR-022',
              messageFor(c[0]),
              locateInSegment(segment, c.index, c[0].length),
              'info',
            ),
          );
          c = canRe.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    // Проверяемые переходы статусов не реализуются (P1-28.3): правило валидирует
    // допустимость статуса, наличие цели supersedes и отсутствие циклов в цепочках.
    id: 'SA-STR-023',
    title: 'Статус документа и цепочки supersedes (допустимые статусы, отсутствующие цели, циклы)',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      const out: Diagnostic[] = [];
      const known =
        config.statuses && config.statuses.length > 0
          ? config.statuses
          : ['draft', 'in-review', 'approved', 'deprecated', 'superseded'];
      const status = doc.frontmatter?.status;
      if (status && !known.includes(String(status))) {
        out.push(
          diag(
            'SA-STR-023',
            `Неизвестный статус "${String(status)}": ожидается один из ${known.join(', ')}`,
            topRange(),
          ),
        );
      }
      if (status === 'superseded' && !doc.frontmatter?.supersedes) {
        out.push(
          diag(
            'SA-STR-023',
            'Статус superseded без поля supersedes: укажите заменяющий документ',
            topRange(),
          ),
        );
      }
      const supersedes = doc.frontmatter?.supersedes;
      if (supersedes && !index.has(baseId(String(supersedes)))) {
        out.push(
          diag(
            'SA-STR-023',
            `Поле supersedes ссылается на отсутствующее требование ${String(supersedes)}`,
            topRange(),
          ),
        );
      }
      // Циклы и самоссылки в цепочках supersedes (P1-28.2): идём по индексу
      // от текущего документа, пока не повторится уже виденный ID.
      const ownBase = doc.frontmatter?.id ? baseId(doc.frontmatter.id) : undefined;
      if (supersedes && ownBase) {
        const chain: string[] = [ownBase];
        const seen = new Set(chain);
        let cur: string | undefined = baseId(String(supersedes));
        while (cur) {
          chain.push(cur);
          if (seen.has(cur)) {
            out.push(
              diag('SA-STR-023', `Цикл в цепочке supersedes: ${chain.join(' → ')}`, topRange()),
            );
            break;
          }
          seen.add(cur);
          const next: unknown = index.get(cur)?.[0]?.frontmatter?.supersedes;
          cur = next ? baseId(String(next)) : undefined;
        }
      }
      return out;
    },
  },
  {
    // F-21: EARS-шаблоны (WHEN/IF…THEN, WHILE, WHERE, ubiquitous). Включается
    // только явной настройкой ears.enabled, чтобы не ломать существующие корпуса.
    id: 'SA-STR-026',
    title: 'EARS: нормативное предложение вне шаблона EARS (только при ears.enabled)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.ears?.enabled) return [];
      const modalRe = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'i',
      );
      const earsRe = new RegExp(
        `^(?:когда|если|пока|там\\s*,?\\s*где|где|в\\s+случае|при|when|while|if|where|whenever|as\\s+soon\\s+as)(?![A-Za-zА-Яа-яЁё])[\\s\\S]{0,400}?(?<![A-Za-zА-Яа-яЁё])(систем[аыуе]?|system|сервис|service|приложение|application)(?![A-Za-zА-Яа-яЁё])[\\s\\S]{0,120}?(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'i',
      );
      const ubiquitousRe = new RegExp(
        `^(?:система|сервис|приложение|the\\s+system|the\\s+service|the\\s+application)(?![A-Za-zА-Яа-яЁё])[\\s\\S]{0,80}?(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'i',
      );
      // P1-35.3/N-15: WHEN и IF в одном предложении — конфликт шаблонов.
      const whenRe = /(?<![A-Za-zА-Яа-яЁё])(?:когда|when)(?![A-Za-zА-Яа-яЁё])/i;
      const ifRe = /(?<![A-Za-zА-Яа-яЁё])(?:если|if)(?![A-Za-zА-Яа-яЁё])/i;
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          if (trimmed && modalRe.test(trimmed)) {
            if (whenRe.test(trimmed) && ifRe.test(trimmed)) {
              out.push(
                diag(
                  'SA-STR-026',
                  `EARS: в одном предложении одновременно WHEN и IF — оставьте один шаблон: «${trimmed.slice(0, 60)}»`,
                  locateInSegment(segment, s.index + lead, trimmed.length),
                ),
              );
            } else {
              const isEars = earsRe.test(trimmed) || ubiquitousRe.test(trimmed);
              if (!isEars) {
                out.push(
                  diag(
                    'SA-STR-026',
                    `Нормативное предложение вне шаблона EARS: используйте «Когда/Если … система должна …», «Пока …», «Там, где …» или безусловное «Система должна …»: «${trimmed.slice(0, 60)}»`,
                    locateInSegment(segment, s.index + lead, trimmed.length),
                  ),
                );
              }
            }
          }
          s = sentenceRe.exec(text);
        }
      }
      return out;
    },
  },
  {
    // F-26: «No Imperatives» — нормативное предложение без модальности. Только при
    // ears.enabled и только «системные» предложения (субъект-система в начале или
    // WHEN/IF/WHILE/WHERE-оговорка), чтобы описательные предложения не шумели:
    // 026 ловит предложения С модальностью вне шаблона, 027 — без модальности вовсе.
    id: 'SA-STR-027',
    title: 'Нормативное предложение без модальности «должен/shall/must» (только при ears.enabled)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.ears?.enabled) return [];
      const modalRe = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'i',
      );
      const normativeStartRe =
        /^(?:система|сервис|приложение|the\s+system|the\s+service|the\s+application)(?![A-Za-zА-Яа-яЁё])|^(?:когда|если|пока|там\s*,?\s*где|где|в\s+случае|при|when|while|if|where|whenever|as\s+soon\s+as)(?![A-Za-zА-Яа-яЁё])/i;
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          if (
            trimmed &&
            normativeStartRe.test(trimmed) &&
            !modalRe.test(trimmed) &&
            trimmed.split(/\s+/).filter(Boolean).length >= 3
          ) {
            out.push(
              diag(
                'SA-STR-027',
                `Нормативное предложение без модальности: укажите «должен/shall/must» — «${trimmed.slice(0, 60)}»`,
                locateInSegment(segment, s.index + lead, trimmed.length),
              ),
            );
          }
          s = sentenceRe.exec(text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-024',
    title: 'AC без TC: требование не покрыто тестами (только с трассировкой)',
    defaultSeverity: 'warn',
    check: ({ doc, traceCoveredIds }) => {
      if (!traceCoveredIds) return [];
      const id = doc.frontmatter?.id;
      if (!id) return [];
      // P2-69.2: AC-пункты любого из разделов приёмки документа.
      const ranges = acSectionRanges(doc);
      if (ranges.length === 0) return [];
      const heading = ranges[0]?.heading;
      if (!heading) return [];
      const lines = doc.source.split('\n');
      const hasItems = ranges.some((range) =>
        lines.slice(range.fromLine - 1, range.toLine).some((l) => /^\s*([-*]|(\d+)\.)\s+/.test(l)),
      );
      if (!hasItems) return [];
      if (traceCoveredIds.has(baseId(id))) return [];
      return [
        diag(
          'SA-STR-024',
          `AC без TC: требование ${id} не покрыто тестами (sa-kit trace)`,
          heading.range,
        ),
      ];
    },
  },
  {
    id: 'SA-STR-025',
    title: 'Семантический дубликат требования в воркспейсе',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      const ownId = doc.frontmatter?.id ? baseId(doc.frontmatter.id) : undefined;
      // Лимит — из конфига (P1-27.4, P2-49: считаются документы в индексе, не уникальные ID);
      // отключение озвучено через report.notice в валидаторе.
      if (!ownId || indexDocCount(index) > config.thresholds.dedupMaxDocs) return [];
      const ownWords = dedupWordsOf(doc);
      if (ownWords.size === 0) return [];
      const seenDocs = new Set<ParsedDocument>();
      const matches: { otherId: string; similarity: number }[] = [];
      for (const [otherId, docs] of index) {
        // P2-57: без лексикографического фильтра — дубликат виден на обоих участниках
        // пары, включая path-режим (MCP/LSP одного документа с большим ID).
        if (otherId === ownId) continue;
        for (const other of docs) {
          if (other === doc || seenDocs.has(other)) continue;
          seenDocs.add(other);
          const otherWords = dedupWordsOf(other);
          if (otherWords.size === 0) continue;
          let inter = 0;
          for (const w of ownWords) if (otherWords.has(w)) inter++;
          const union = ownWords.size + otherWords.size - inter;
          const similarity = union === 0 ? 0 : inter / union;
          if (similarity >= 0.85) matches.push({ otherId, similarity });
        }
      }
      matches.sort((a, b) => a.otherId.localeCompare(b.otherId));
      // Все дубли пары с капом и счётчиком оставшихся (P1-27.3), а не только первый.
      const MAX_DUP_DIAGS = 5;
      const out = matches
        .slice(0, MAX_DUP_DIAGS)
        .map(({ otherId, similarity }) =>
          diag(
            'SA-STR-025',
            `Возможный дубликат требования ${otherId} (сходство ${(similarity * 100).toFixed(0)}%): сведите в одно или разведите формулировки`,
            topRange(),
          ),
        );
      if (matches.length > MAX_DUP_DIAGS) {
        out.push(
          diag(
            'SA-STR-025',
            `Возможные дубликаты требований: ещё ${matches.length - MAX_DUP_DIAGS} совпадений с сходством ≥85% (показаны первые ${MAX_DUP_DIAGS})`,
            topRange(),
          ),
        );
      }
      return out;
    },
  },
  {
    // F-27.1: составное требование — несколько модальностей (императивов) в одном
    // нормативном предложении; каждое обязательство должно быть отдельным требованием.
    id: 'SA-STR-028',
    title: 'Составное требование: несколько императивов в одном предложении',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const modalGlobalRe = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'gi',
      );
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          if (trimmed) {
            const modals = trimmed.match(modalGlobalRe) ?? [];
            if (modals.length >= 2) {
              out.push(
                diag(
                  'SA-STR-028',
                  `Составное требование: несколько модальностей («должен/shall/must») в одном предложении — разделите на отдельные требования: «${trimmed.slice(0, 60)}»`,
                  locateInSegment(segment, s.index + lead, trimmed.length),
                ),
              );
            }
          }
          s = sentenceRe.exec(text);
        }
      }
      return out;
    },
  },
  {
    // F-27: глоссарий/controlled vocabulary — запрещённые синонимы вместо принятого термина.
    // Без заданного glossary в конфиге правило неактивно (terms пуст по умолчанию).
    id: 'SA-STR-029',
    title: 'Термин вне глоссария: синоним вместо принятого термина',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const terms = config.glossary?.terms ?? [];
      if (terms.length === 0) return [];
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      // F-33.4: морфология RU-терминов (окончания) при dictionaries.stemmed —
      // «обращение пользователя» ловит и «обращения пользователя/обращений пользователей».
      const RU_ENDINGS = '(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)?';
      const ruWordPattern = (word: string, morph: boolean): string => {
        if (!morph || !/^[а-яё]+$/i.test(word) || word.length < 4) return escapeRegExp(word);
        const stem = word.replace(
          /(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)$/i,
          '',
        );
        if (stem.length < 3) return escapeRegExp(word);
        return `${escapeRegExp(stem)}${RU_ENDINGS}`;
      };
      const phrasePattern = (phrase: string): string =>
        phrase
          .split(/\s+/)
          .map((w) => ruWordPattern(w, config.dictionaries.stemmed))
          .join('\\s+');
      for (const segment of doc.segments) {
        for (const term of terms) {
          for (const forbidden of term.forbidden) {
            const phrase = forbidden.trim();
            if (!phrase) continue;
            const re = cachedRegExp(
              `${BOUNDARY_BEFORE}${phrasePattern(phrase)}${BOUNDARY_AFTER}`,
              'giu',
            );
            re.lastIndex = 0;
            let m = re.exec(segment.text);
            while (m !== null) {
              const found = m;
              countCapped(cap, out, () =>
                diag(
                  'SA-STR-029',
                  `Термин «${found[0]}» не из глоссария: используйте принятый термин «${term.preferred}»`,
                  locateInSegment(segment, found.index, found[0].length),
                ),
              );
              m = re.exec(segment.text);
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-029', topRange());
      return out;
    },
  },
  {
    // F-27: номинальное значение с физической единицей без допуска/границы в нормативном
    // предложении (QVscribe/IBM «missing limits»). Единицы времени не флагаются: порог
    // отклика «за 2 секунды» — уже граница. Регистр важен: «12 В» (вольт) ≠ «12 в» (предлог).
    // P2-36 (INCOSE R33): аппроксиматор перед числом с единицей («approximately every
    // 10 sec») — сама граница неопределена, флаг даже при within (без сильного допуска).
    id: 'SA-STR-030',
    title: 'Значение с единицей без допуска или границы (нет ±, диапазона или порога)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const physicalWithUnit =
        /\d+(?:[.,]\d+)?\s*(?:В|Вт|кВт|кг|см|мм|км|метр\w*|фут\w*|ярд\w*|°C|°F|Гц|кГц|МГц|Ом|Па|бар|parts?\s+per\s+(?:trillion|million|billion)|ppm|V|W|kW|kg|cm|mm|km|meters?|metres?|feet|foot|ft|yards?|miles?|Hz|MHz|Pa|bar)(?![A-Za-zА-Яа-яЁё0-9])/;
      const approxRe = /(approximately|about|около|примерно|приблизительн\w*)/i;
      const strongToleranceRe = /(±|\+\/-|погрешност|допуск|≤|≥|<=|>=|в пределах)|\d\s*[–—-]\s*\d/i;
      const toleranceRe =
        /(±|\+\/-|погрешност|допуск|не более|не менее|≤|≥|<=|>=|в пределах|максимум|минимум|maximum|minimum|within)|\d\s*[–—-]\s*\d|(?<![A-Za-zА-Яа-яЁё])от\s+\d/i;
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          // P2-36: аппроксиматор + любое число (даже без единицы: «about every 30»)
          // без сильного допуска — граница неопределена.
          const vagueBound =
            approxRe.test(trimmed) && /\d/.test(trimmed) && !strongToleranceRe.test(trimmed);
          // P2-36/P2-60 (INCOSE R33): абсолютный процент-номинал без границы («will be 95%»,
          // «доступность 95%») — неподдающееся проверке значение; целевые «не менее 99,9%» не флагаются.
          // Границы слов обязательны: «This 100% fine»/«Analysis 100% pass» не должны срабатывать
          // на подстроку `is` внутри слов.
          const percentAbsolute =
            /\b\d+(?:[.,]\d+)?\s*%/.test(trimmed) &&
            (/\b(?:will be|shall be|must be|is|are|becomes?|equals?)\b/i.test(trimmed) ||
              /(?<![A-Za-zА-Яа-яЁё])(?:составляет|составит|будет|будут|достигает|достигнет|равна|равен|равно|обеспечивает|обеспечит|гарантирует)(?![A-Za-zА-Яа-яЁё])/i.test(
                trimmed,
              ) ||
              /(доступность|безотказность|готовность|availability|uptime)/i.test(trimmed)) &&
            !/(at least|at most|within|≤|≥|<=|>=|±|погрешност|допуск|не менее|не более|минимум|максимум|minimum|maximum|(?<![A-Za-zА-Яа-яЁё])not\s+\d|(?<![A-Za-zА-Яа-яЁё])не\s+\d)/i.test(
              trimmed,
            );
          // P1-46.2: допуск/граница привязывается к конкретному числу с единицей (клауза
          // вокруг вхождения; разделители — запятая, точка с запятой, «and»/«и»), а не ищется
          // «±» где угодно в предложении.
          const globalUnit = new RegExp(physicalWithUnit.source, 'g');
          let untoleratedUnit = false;
          let um = globalUnit.exec(trimmed);
          while (um !== null) {
            const before = trimmed.slice(0, um.index);
            const after = trimmed.slice(um.index + um[0].length);
            const startSep = Math.max(
              before.lastIndexOf(','),
              before.lastIndexOf(';'),
              before.toLowerCase().lastIndexOf(' and '),
              before.toLowerCase().lastIndexOf(' и '),
            );
            const commaPos = after.indexOf(',');
            const semiPos = after.indexOf(';');
            const andMatch = /\s+(?:and|и)\s+/i.exec(after);
            let endOff = after.length;
            if (commaPos !== -1) endOff = Math.min(endOff, commaPos);
            if (semiPos !== -1) endOff = Math.min(endOff, semiPos);
            if (andMatch) endOff = Math.min(endOff, andMatch.index);
            const local =
              (startSep >= 0 ? before.slice(startSep) : trimmed.slice(0, um.index + um[0].length)) +
              um[0] +
              after.slice(0, endOff);
            if (!toleranceRe.test(local)) untoleratedUnit = true;
            if (untoleratedUnit) break;
            um = globalUnit.exec(trimmed);
          }
          if (trimmed && (untoleratedUnit || vagueBound || percentAbsolute)) {
            out.push(
              diag(
                'SA-STR-030',
                `Значение с единицей без допуска или границы: укажите ±, диапазон или пороговое сравнение — «${trimmed.slice(0, 60)}»`,
                locateInSegment(segment, s.index + lead, trimmed.length),
              ),
            );
          }
          s = sentenceRe.exec(text);
        }
      }
      return out;
    },
  },
  {
    // INCOSE R10 (superfluous infinitives): «shall be able/capable to», «shall try to» —
    // заменяются прямым глаголом действия. Целевые конструкции (to allow/enable) не трогаем.
    id: 'SA-STR-031',
    title: 'Лишний инфинитив «be able to / try to» вместо прямого действия',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const patterns = [
        /\b(?:shall|must|should|will)\s+be\s+(?:able|capable|available)\s+(?:to|of)\b/gi,
        /\bto\s+be\s+(?:able|capable)\s+(?:to|of)\b/gi,
        /\b(?:shall|must|should|will)\s+try\s+to\b/gi,
        /(?:должен|должна|обязан|обязана)\s+быть\s+способ(?:ен|на|но|ны)(?![A-Za-zА-Яа-яЁё0-9])/gi,
        // P1-47: \w в JS не включает кириллицу — русский инфинитив ловим через \p{L} с флагом u.
        /способ(?:ен|на|но|ны)\s+[\p{L}]+?(?:ть|ти)(?![A-Za-zА-Яа-яЁё0-9])/giu,
      ];
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        // Дедупликация перекрытий: «должна быть способна выполнять» матчится и веткой
        // «должен быть способен», и веткой «способна + инфинитив» — это одно нарушение.
        const taken: [number, number][] = [];
        for (const re of patterns) {
          re.lastIndex = 0;
          let m = re.exec(segment.text);
          while (m !== null) {
            const start = m.index;
            const end = m.index + m[0].length;
            if (!taken.some(([s, e]) => start < e && s < end)) {
              taken.push([start, end]);
              const found = m;
              countCapped(cap, out, () =>
                diag(
                  'SA-STR-031',
                  `Лишний инфинитив «${found[0]}»: замените прямым глаголом действия`,
                  locateInSegment(segment, found.index, found[0].length),
                ),
              );
            }
            m = re.exec(segment.text);
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-031', topRange());
      return out;
    },
  },
  {
    // INCOSE R16 (negative statements): «shall not / must not / не должна» — отрицательные
    // требования труднее проверять и они легко читаются наоборот; сформулируйте положительно
    // с измеримой границей (например «≤ 1 отказ за 24 ч» вместо «не должна отказывать»).
    id: 'SA-STR-032',
    title:
      'Отрицательная формулировка требования (shall not / не должна) вместо положительной границы',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const patterns = [
        /\b(?:shall|must|should|will)\s+not\b/gi,
        /\b(?:shalln'?t|mustn'?t|shouldn'?t|won'?t|never)\b/gi,
        /\bso\s+as\s+not\s+to\b/gi,
        /(?<![A-Za-zА-Яа-яЁё])не\s+(?:должен|должна|должно|должны|обязан|обязана|будет|будут)(?![A-Za-zА-Яа-яЁё])/gi,
      ];
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        for (const re of patterns) {
          re.lastIndex = 0;
          let m = re.exec(segment.text);
          while (m !== null) {
            const found = m;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-032',
                `Отрицательная формулировка «${found[0]}»: сформулируйте положительно с измеримой границей`,
                locateInSegment(segment, found.index, found[0].length),
              ),
            );
            m = re.exec(segment.text);
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-032', topRange());
      return out;
    },
  },
  {
    // INCOSE R35 ( indefinite temporal dependencies): неопределённые временные слова
    // без числового срока («as soon as possible», «immediately», «eventually», RU
    // «немедленно/как можно быстрее») — укажите измеримый срок («в течение 2 с»).
    // EARS-триггеры «Когда/Как только…» и «once <событие>» не флагаются.
    id: 'SA-STR-033',
    title: 'Неопределённый временной срок без числовой границы (as soon as possible / немедленно)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      // P1-45: «as soon as <событие>» — EARS-триггер, не флаг; только possible/practicable.
      const vagueTime =
        /\b(?:as\s+soon\s+as\s+(?:possible|practicable)|as\s+fast\s+as\s+possible|immediately|eventually|instantaneous(?:ly)?|simultaneous(?:ly)?|at\s+last)\b|(?<![A-Za-zА-Яа-яЁё])(?:немедленно|сразу\s+же|вскоре|как\s+можно\s+быстрее|мгновенно|одновременно|в\s+конечном\s+счёте)(?![A-Za-zА-Яа-яЁё])/gi;
      // P1-55: русские явные сроки — единицы (секунд/минут/час/дней/мс, «2 с») и маркеры
      // «не позднее (чем) (через) N», «через N», «за N <единиц>», «в срок до N», «в течение N».
      const explicitTime =
        /\b\d+(?:[.,]\d+)?\s*(?:sec\w*|min\w*|hours?|days?|ms|s)\b|\b\d+(?:[.,]\d+)?\s*(?:секунд\w*|минут\w*|час\w*|дн\w*|мс|с(?![А-Яа-яЁё]))|\bwithin\s+\d|\bв\s+течение\s+\d|\bне\s+позднее\s+(?:чем\s+)?(?:через\s+)?\d|\bчерез\s+\d|\bза\s+\d+(?:[.,]\d+)?\s*(?:секунд\w*|минут\w*|час\w*|дн\w*|мс|\bс\b)|\bв\s+срок\s+до\s+\d/i;
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = segment.text;
        // P1-46.1: явный срок относится к конкретному предложению/клаузе с вхождением,
        // а не ко всему сегменту («respond immediately. retained within 24 hours» —
        // срок второго предложения не покрывает немедленно первого).
        vagueTime.lastIndex = 0;
        let m = vagueTime.exec(text);
        while (m !== null) {
          const winStart = Math.max(
            text.lastIndexOf('.', m.index),
            text.lastIndexOf('!', m.index),
            text.lastIndexOf('?', m.index),
            text.lastIndexOf(';', m.index),
            text.lastIndexOf('\n', m.index),
          );
          let winEnd = text.length;
          for (const sep of ['.', '!', '?', ';', '\n']) {
            const pos = text.indexOf(sep, m.index + m[0].length);
            if (pos !== -1 && pos < winEnd) winEnd = pos;
          }
          const window = text.slice(winStart + 1, winEnd);
          // P2-59: «одновременно/simultaneously» с измеримой нагрузкой (число + единица
          // нагрузки) — не неопределённый срок, а concurrency-NFR; голое «одновременно» флагается.
          const isConcurrencyLoad =
            (/^одновременно$/i.test(m[0]) || /^simultaneous(?:ly)?$/i.test(m[0])) &&
            /\d/.test(window) &&
            /(пользовател|соединен|запрос|сесси|клиент|users?|requests?|sessions?|connections?|clients?)/i.test(
              window,
            );
          if (!explicitTime.test(window) && !isConcurrencyLoad) {
            const found = m;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-033',
                `Неопределённый временной срок «${found[0]}»: укажите измеримый срок (например «в течение 2 с»)`,
                locateInSegment(segment, found.index, found[0].length),
              ),
            );
          }
          m = vagueTime.exec(text);
        }
        vagueTime.lastIndex = 0;
      }
      finishDiagCap(cap, out, 'SA-STR-033', topRange());
      return out;
    },
  },
  {
    // F-33.1: NFR должен быть измеримым (VOLERE/INCOSE): нормативное предложение
    // документа типа nfr — с числом+единицей, пороговым сравнением или %; иначе warn.
    // Чек-лист атрибутов — в docs/INTEGRATION.md (Метрики/NFR).
    id: 'SA-STR-034',
    title: 'NFR без измеримого порога (нет числа с единицей, порога или процента)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const isNfr = doc.frontmatter?.type === 'nfr' || /^NFR-/.test(doc.frontmatter?.id ?? '');
      if (!isNfr) return [];
      const modalRe = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`,
        'i',
      );
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          if (trimmed && modalRe.test(trimmed) && !isMeasurableAcItem(trimmed)) {
            const foundTrimmed = trimmed;
            const foundIndex = s.index + lead;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-034',
                `NFR без измеримого порога: укажите метрику и границу (например «не менее 99,9%») — «${foundTrimmed.slice(0, 60)}»`,
                locateInSegment(segment, foundIndex, foundTrimmed.length),
              ),
            );
          }
          s = sentenceRe.exec(text);
        }
      }
      finishDiagCap(cap, out, 'SA-STR-034', topRange());
      return out;
    },
  },
  {
    // F-34.1: реестровые документы (frontmatter `registry: assumption|risk|question|adr|stakeholder|constraint`):
    // владелец обязателен для вопроса/риска/допущения, просроченный due при незакрытом статусе —
    // warn, ADR без связей с требованиями — warn; статус записи должен быть из словаря жизненного
    // цикла вида реестра, переход из previousStatus — допустимым. Конвенция полей — docs/INTEGRATION.md.
    id: 'SA-STR-035',
    title: 'Реестр: нет владельца / просрочено / ADR без связей с требованиями',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const push = (msg: string, range: SourceRange): void => {
        countCapped(cap, out, () => diag('SA-STR-035', msg, range));
      };
      const fm = doc.frontmatter ?? {};
      const registry = fm.registry;
      if (typeof registry === 'string' && registry.trim() !== '') {
        const kind = registry.trim().toLowerCase();
        const owner = fm.owner;
        if (
          (kind === 'question' || kind === 'risk' || kind === 'assumption') &&
          !(typeof owner === 'string' && owner.trim())
        ) {
          push(`Реестр (${kind}): не указан владелец (поле owner)`, topRange());
        }
        const due = fm.due;
        if (typeof due === 'string' && due.trim()) {
          const issue = registryDueIssue(due.trim(), String(fm.status ?? ''));
          if (issue) push(`Реестр (${kind}): ${issue}`, topRange());
        }
        const statusIssue = registryStatusIssue(
          kind,
          String(fm.status ?? ''),
          typeof fm.previousStatus === 'string' ? fm.previousStatus : undefined,
        );
        if (statusIssue) push(`Реестр (${kind}): ${statusIssue}`, topRange());
        if (kind === 'adr') {
          const hasRelations =
            Array.isArray(fm.relations) && (fm.relations as unknown[]).length > 0;
          if (!hasRelations && extractAllReferences(doc).length === 0) {
            push(
              'Реестр (adr): решение без связи с требованиями (нет ссылок или relations)',
              topRange(),
            );
          }
        }
      }
      // F-34.1: табличные и section-реестры — «## Реестр рисков», «## Открытые вопросы»,
      // «## Допущения», «## ADR» и т.п.: строки таблиц или подзаголовки-записи с полями.
      const lines = doc.source.split('\n');
      const docEnd = doc.collectionEndLine ?? lines.length;
      for (const h of doc.headings) {
        if (h.depth < 2) continue;
        const kind = registryKindFromHeading(h.text);
        if (!kind) continue;
        const next = doc.headings.find((x) => x.line > h.line && x.depth <= h.depth);
        const endLine = Math.min(next ? next.line - 1 : docEnd, docEnd);
        const needsOwner = kind === 'question' || kind === 'risk' || kind === 'assumption';
        let idx = h.line;
        while (idx < endLine) {
          if (!(lines[idx] ?? '').trim().startsWith('|')) {
            idx++;
            continue;
          }
          const tableStart = idx;
          const rows: { line: number; cells: string[] }[] = [];
          while (idx < endLine && (lines[idx] ?? '').trim().startsWith('|')) {
            rows.push({ line: idx + 1, cells: parseTableCells(lines[idx] ?? '') });
            idx++;
          }
          if (rows.length < 2) continue;
          const header = rows[0]?.cells ?? [];
          const dataRows = rows.slice(1).filter((r) => !isTableSeparator(r.cells));
          if (dataRows.length === 0) continue;
          const roles = header.map((cell) => registryColumnRole(cell));
          const ownerIdx = roles.indexOf('owner');
          const dueIdx = roles.indexOf('due');
          const statusIdx = roles.indexOf('status');
          const linkIdx = roles.indexOf('links');
          if (needsOwner && ownerIdx < 0) {
            push(
              `Реестр (${kind}, строка ${tableStart + 1}): в таблице нет колонки владельца`,
              lineRange(tableStart + 1),
            );
          }
          for (const row of dataRows) {
            if (needsOwner && ownerIdx >= 0 && !(row.cells[ownerIdx] ?? '').trim()) {
              push(`Реестр (${kind}, строка ${row.line}): не указан владелец`, lineRange(row.line));
            }
            if (dueIdx >= 0) {
              const dueCell = (row.cells[dueIdx] ?? '').trim();
              if (dueCell) {
                const statusCell = statusIdx >= 0 ? (row.cells[statusIdx] ?? '') : '';
                const issue = registryDueIssue(dueCell, statusCell);
                if (issue) {
                  push(`Реестр (${kind}, строка ${row.line}): ${issue}`, lineRange(row.line));
                }
              }
            }
            if (statusIdx >= 0) {
              const statusIssue = registryStatusIssue(kind, row.cells[statusIdx] ?? '');
              if (statusIssue)
                push(`Реестр (${kind}, строка ${row.line}): ${statusIssue}`, lineRange(row.line));
            }
            if (kind === 'adr') {
              const rowText =
                (linkIdx >= 0 ? `${row.cells[linkIdx] ?? ''} ` : '') + row.cells.join(' ');
              if (!hasRegistryLink(rowText)) {
                push(
                  `Реестр (adr, строка ${row.line}): строка без связи с требованиями`,
                  lineRange(row.line),
                );
              }
            }
          }
        }
        const subHeadings = doc.headings.filter(
          (x) => x.line > h.line && x.line <= endLine && x.depth > h.depth,
        );
        const inSubBody = (lineNo: number): boolean => {
          for (const sub of subHeadings) {
            const nextSub = subHeadings.find((x) => x.line > sub.line && x.depth <= sub.depth);
            const subEnd = Math.min(nextSub ? nextSub.line - 1 : endLine, endLine);
            if (lineNo > sub.line && lineNo <= subEnd) return true;
          }
          return false;
        };
        // F-34.1: bullet-реестр — каждая запись списком с полями «владелец:/срок:/статус:».
        for (let li = h.line; li < endLine; li++) {
          const lineNo = li + 1;
          if (inSubBody(lineNo)) continue;
          const bulletMatch = /^\s*[-*]\s+(.+)$/.exec(lines[li] ?? '');
          if (!bulletMatch?.[1]) continue;
          const bullet = bulletMatch[1].trim();
          const fields = new Map<string, string>();
          const fieldRe = /(владелец|owner|срок|due|дата|статус|status)\s*:\s*([^,;)\n]+)/gi;
          let fmMatch = fieldRe.exec(bullet);
          while (fmMatch !== null) {
            const key = (fmMatch[1] ?? '').toLowerCase();
            const val = (fmMatch[2] ?? '').trim();
            if (/^(владелец|owner)$/.test(key) && !fields.has('owner')) fields.set('owner', val);
            else if (/^(срок|due|дата)$/.test(key) && !fields.has('due')) fields.set('due', val);
            else if (/^(статус|status)$/.test(key) && !fields.has('status')) {
              fields.set('status', val);
            }
            fmMatch = fieldRe.exec(bullet);
          }
          const looksLikeEntry = fields.size > 0 || /^[A-ZА-ЯЁ]{1,8}[-–]\d+/.test(bullet);
          if (!looksLikeEntry) continue;
          if (needsOwner && !(fields.get('owner') ?? '').trim()) {
            push(`Реестр (${kind}, строка ${lineNo}): не указан владелец`, lineRange(lineNo));
          }
          const dueVal = (fields.get('due') ?? '').trim();
          if (dueVal) {
            const issue = registryDueIssue(dueVal, fields.get('status') ?? '');
            if (issue) push(`Реестр (${kind}, строка ${lineNo}): ${issue}`, lineRange(lineNo));
          }
          const bulletStatusIssue = registryStatusIssue(kind, fields.get('status') ?? '');
          if (bulletStatusIssue)
            push(`Реестр (${kind}, строка ${lineNo}): ${bulletStatusIssue}`, lineRange(lineNo));
          if (kind === 'adr' && !hasRegistryLink(bullet)) {
            push(
              `Реестр (adr, строка ${lineNo}): запись без связи с требованиями`,
              lineRange(lineNo),
            );
          }
        }
        for (const sub of subHeadings) {
          const nextSub = subHeadings.find((x) => x.line > sub.line && x.depth <= sub.depth);
          const subEnd = Math.min(nextSub ? nextSub.line - 1 : endLine, endLine);
          const fields = new Map<string, string>();
          const bodyLines: string[] = [];
          for (let li = sub.line; li < subEnd; li++) {
            const l = lines[li] ?? '';
            bodyLines.push(l);
            const m =
              /^\s*(?:[-*]\s*)?(?:\*\*|__)?(владелец|owner|срок|due|дата|статус|status)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.+?)\s*$/i.exec(
                l,
              );
            if (m?.[1] && m[2]) {
              const key = m[1].toLowerCase();
              const val = m[2].replace(/(\*\*|__)\s*$/, '').trim();
              if (/^(владелец|owner)$/.test(key)) fields.set('owner', val);
              else if (/^(срок|due|дата)$/.test(key)) fields.set('due', val);
              else if (/^(статус|status)$/.test(key)) fields.set('status', val);
            }
          }
          const hasTable = bodyLines.some((l) => l.trim().startsWith('|'));
          const looksLikeEntry =
            fields.size > 0 || (!hasTable && /^[A-ZА-ЯЁ]{1,8}[-–]\d+/.test(sub.text.trim()));
          if (!looksLikeEntry) continue;
          if (needsOwner && !(fields.get('owner') ?? '').trim()) {
            push(`Реестр (${kind}, строка ${sub.line}): не указан владелец`, lineRange(sub.line));
          }
          const dueVal = (fields.get('due') ?? '').trim();
          if (dueVal) {
            const issue = registryDueIssue(dueVal, fields.get('status') ?? '');
            if (issue) push(`Реестр (${kind}, строка ${sub.line}): ${issue}`, lineRange(sub.line));
          }
          const sectionStatusIssue = registryStatusIssue(kind, fields.get('status') ?? '');
          if (sectionStatusIssue)
            push(
              `Реестр (${kind}, строка ${sub.line}): ${sectionStatusIssue}`,
              lineRange(sub.line),
            );
          if (kind === 'adr' && !hasRegistryLink(`${sub.text}\n${bodyLines.join('\n')}`)) {
            push(
              `Реестр (adr, строка ${sub.line}): запись без связи с требованиями`,
              lineRange(sub.line),
            );
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-035', topRange());
      return out;
    },
  },
  {
    // F-30.5: AC-пункт без покрытия (только при заданном trace-контуре с AC-токенами,
    // lint --with-trace). Нумерация ACn — по порядку пунктов во всех AC-разделах.
    id: 'SA-STR-036',
    title: 'Пункт AC без покрытия тестами (только с трассировкой)',
    defaultSeverity: 'warn',
    check: ({ doc, config, traceCoveredAcIds }) => {
      if (!traceCoveredAcIds) return [];
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const ownBase = baseId(id).toUpperCase();
      const ranges = acSectionRanges(doc);
      if (ranges.length === 0) return [];
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      let acIndex = 0;
      for (const range of ranges) {
        for (let idx = range.fromLine - 1; idx < range.toLine; idx++) {
          const line = lines[idx] ?? '';
          if (!/^\s*([-*]|(\d+)\.)\s+/.test(line)) continue;
          acIndex++;
          const token = `${ownBase}.AC${acIndex}`;
          if (traceCoveredAcIds.has(token)) continue;
          const lineNo = idx + 1;
          const foundLine = line;
          countCapped(cap, out, () =>
            diag(
              'SA-STR-036',
              `Пункт ${token} без покрытия тестами (нет ссылки ${token} в тест-контексте)`,
              {
                start: { line: lineNo, column: 1 },
                end: { line: lineNo, column: foundLine.length + 1 },
              },
            ),
          );
        }
      }
      finishDiagCap(cap, out, 'SA-STR-036', topRange());
      return out;
    },
  },
  {
    // F-34.2: Mermaid-блоки — тип диаграммы на первой строке, баланс скобок/кавычек
    // и ID-токены, не объявленные в воркспейсе (висячие узлы диаграммы).
    id: 'SA-STR-037',
    title: 'Диаграмма Mermaid: нет типа/небаланс скобок/висячий ID',
    defaultSeverity: 'warn',
    check: ({ doc, config, index }) => {
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const lineRange = (line: number): SourceRange => ({
        start: { line, column: 1 },
        end: { line, column: 1 },
      });
      const push = (message: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-037', message, lineRange(line)));
      };
      const diagramTypes =
        /^(graph|flowchart|sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|mindmap|timeline|pie|gantt|gitGraph|journey|quadrantChart|sankey-beta|xychart-beta|kanban|architecture-beta)\b/;
      let i = 0;
      while (i < lines.length) {
        if (!/^```mermaid\s*$/.test((lines[i] ?? '').trim())) {
          i++;
          continue;
        }
        const startLine = i + 1; // 1-based строка fences
        const blockLines: string[] = [];
        i++;
        while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
          blockLines.push(lines[i] ?? '');
          i++;
        }
        i++; // закрывающий fence
        const firstMeaningful = blockLines.find(
          (l) => l.trim() !== '' && !l.trim().startsWith('%%'),
        );
        if (!firstMeaningful || !diagramTypes.test(firstMeaningful.trim())) {
          push('Диаграмма Mermaid: первая строка не задаёт тип диаграммы', startLine);
        }
        const joined = blockLines.join('\n');
        // F-34.3: в erDiagram фигурные скобки в кардинальности (`o{`, `|{`) — не блоки сущностей.
        const isEr = /^erDiagram\b/.test((firstMeaningful ?? '').trim());
        const braceText = isEr ? joined.replace(/[|o]\{/g, '').replace(/\}[|o]/g, '') : joined;
        for (const [open, close] of [
          ['[', ']'],
          ['{', '}'],
          ['(', ')'],
        ] as const) {
          const textForPair = open === '{' ? braceText : joined;
          const opens = textForPair.split(open).length - 1;
          const closes = textForPair.split(close).length - 1;
          if (opens !== closes) {
            push(
              `Диаграмма Mermaid: небаланс «${open}…${close}» (${opens} открывающих, ${closes} закрывающих)`,
              startLine,
            );
            break;
          }
        }
        if (joined.split('"').length % 2 === 0) {
          push('Диаграмма Mermaid: непарная двойная кавычка', startLine);
        }
        const tokenRe = new RegExp(ID_TOKEN_REGEX.source, 'g');
        blockLines.forEach((blockLine, offset) => {
          tokenRe.lastIndex = 0;
          for (const m of blockLine.matchAll(tokenRe)) {
            const base = baseId(m[0]);
            if (!/^(?:US|UC|FR|NFR|TC)-/.test(base)) continue;
            const targets = index.get(base);
            if (!targets || targets.length === 0) {
              push(
                `Диаграмма Mermaid: ID ${m[0]} не объявлен в воркспейсе`,
                startLine + 1 + offset,
              );
            }
          }
        });
      }
      finishDiagCap(cap, out, 'SA-STR-037', topRange());
      return out;
    },
  },
  {
    // F-34.3: термин-документ (frontmatter `registry: term`, поле `term`) — определение
    // обязательно и не должно противоречить определению того же термина в другом документе.
    id: 'SA-STR-038',
    title: 'Термин глоссария: нет определения или конфликт определений',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (message: string): void => {
        countCapped(cap, out, () => diag('SA-STR-038', message, topRange()));
      };
      const normalize = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();
      const ruEndingsShared =
        '(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)?';
      const glossaryWordPattern = (word: string): string => {
        if (!config.dictionaries.stemmed || !/^[а-яё]+$/i.test(word) || word.length < 4) {
          return escapeRegExp(word);
        }
        const stem = word.replace(
          /(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)$/i,
          '',
        );
        if (stem.length < 3) return escapeRegExp(word);
        return `${escapeRegExp(stem)}${ruEndingsShared}`;
      };
      const appearsIn = (text: string, phrase: string): boolean => {
        const pattern = phrase
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => glossaryWordPattern(w))
          .join('\\s+');
        if (!pattern) return false;
        const re = cachedRegExp(`${BOUNDARY_BEFORE}${pattern}${BOUNDARY_AFTER}`, 'giu');
        re.lastIndex = 0;
        return re.test(text);
      };
      // F-34.3: запрещённые варианты глоссария в диаграммах (подписи узлов/потоков
      // не являются сегментами прозы, SA-STR-029 их не видит).
      {
        const docLines = doc.source.split('\n');
        const diagramLines: { line: number; text: string }[] = [];
        let inFence = false;
        let fenceIsDiagram = false;
        for (let li = 0; li < docLines.length; li++) {
          const raw = docLines[li] ?? '';
          const fence = /^\s*```([A-Za-z0-9_-]*)\s*$/.exec(raw);
          if (fence) {
            if (!inFence) {
              const lang = (fence[1] ?? '').toLowerCase();
              const first = (docLines[li + 1] ?? '').trim();
              fenceIsDiagram =
                ['mermaid', 'dfd', 'bpmn', 'plantuml', 'puml'].includes(lang) ||
                /^(graph|flowchart|sequencediagram|classdiagram|erdiagram|statediagram|journey|gantt|pie|mindmap|timeline|quadrantchart|architecture-beta)\b/i.test(
                  first,
                ) ||
                /^@startuml\b/i.test(first) ||
                /<(?:bpmn:)?definitions\b/i.test(first) ||
                /^(?:EXTERNAL|PROCESS|STORE)\b/i.test(first);
            }
            inFence = !inFence;
            if (!inFence) fenceIsDiagram = false;
            continue;
          }
          if (inFence && fenceIsDiagram && raw.trim()) {
            diagramLines.push({ line: li + 1, text: raw });
          }
        }
        if (diagramLines.length > 0) {
          for (const entry of config.glossary?.terms ?? []) {
            for (const forbidden of entry.forbidden ?? []) {
              if (!forbidden.trim()) continue;
              const hit = diagramLines.find((l) => appearsIn(l.text, forbidden.trim()));
              if (hit) {
                countCapped(cap, out, () =>
                  diag(
                    'SA-STR-038',
                    `Запрещённый термин «${forbidden.trim()}» использован в диаграмме (предпочитается «${entry.preferred.trim()}»)`,
                    lineRange(hit.line),
                  ),
                );
              }
            }
          }
        }
      }
      const termOf = (d: ParsedDocument): string =>
        typeof d.frontmatter?.term === 'string' ? normalize(d.frontmatter.term) : '';
      // Все term-документы воркспейса — для онтологии и проверки определений глоссария.
      const termDocs: ParsedDocument[] = [];
      const seenAll = new Set<ParsedDocument>();
      for (const docs of index.values()) {
        for (const other of docs) {
          if (seenAll.has(other)) continue;
          seenAll.add(other);
          if (other.frontmatter?.registry === 'term') termDocs.push(other);
        }
      }
      if (doc.frontmatter?.registry !== 'term') {
        // F-34.3: «термин не определён» по глоссарию при glossary.requireDefinitions.
        if (config.glossary?.requireDefinitions) {
          const defined = new Set<string>();
          for (const td of termDocs) {
            const t = termOf(td);
            if (t) defined.add(t);
            for (const syn of termSynonymsOf(td)) defined.add(normalize(syn));
          }
          const haystack = `${doc.frontmatter?.title ?? ''}\n${doc.source}`;
          const ruEndings =
            '(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)?';
          const wordPattern = (word: string): string => {
            if (!config.dictionaries.stemmed || !/^[а-яё]+$/i.test(word) || word.length < 4) {
              return escapeRegExp(word);
            }
            const stem = word.replace(
              /(?:ая|ое|ые|ие|ия|ий|ой|ей|ов|ев|ам|ям|ах|ях|ом|ем|а|я|о|е|ы|и|у|ю|ь|й)$/i,
              '',
            );
            if (stem.length < 3) return escapeRegExp(word);
            return `${escapeRegExp(stem)}${ruEndings}`;
          };
          const appears = (phrase: string): boolean => {
            const pattern = phrase
              .split(/\s+/)
              .map((w) => wordPattern(w))
              .join('\\s+');
            const re = cachedRegExp(`${BOUNDARY_BEFORE}${pattern}${BOUNDARY_AFTER}`, 'giu');
            re.lastIndex = 0;
            return re.test(haystack);
          };
          for (const entry of config.glossary.terms) {
            const preferred = entry.preferred.trim();
            if (!preferred || defined.has(normalize(preferred))) continue;
            if (appears(preferred)) {
              push(
                `Термин глоссария «${preferred}» не определён: добавьте документ registry: term с term: ${preferred}`,
              );
            }
          }
        }
        finishDiagCap(cap, out, 'SA-STR-038', topRange());
        return out;
      }
      const termRaw = doc.frontmatter?.term;
      const term = typeof termRaw === 'string' ? termRaw.trim() : '';
      if (!term) {
        push('Термин-документ: не указано поле term');
        return out;
      }
      const ownKey = normalize(term);
      const definition = (d: ParsedDocument): string => {
        const fromFm = d.frontmatter?.definition;
        if (typeof fromFm === 'string' && fromFm.trim()) return normalize(fromFm);
        // Текст определения — абзац после H1 до следующего заголовка (AC-разделы не считаются).
        const lines = d.source.split('\n');
        const h1 = d.headings.find((h) => h.depth === 1);
        if (!h1) return normalize(d.segments.map((s) => s.text).join(' '));
        const body: string[] = [];
        for (let i = h1.line; i < lines.length; i++) {
          const line = lines[i] ?? '';
          if (/^#{1,6}\s/.test(line)) break;
          if (line.trim()) body.push(line.trim());
        }
        return normalize(body.join(' '));
      };
      const ownDef = definition(doc);
      if (!ownDef) {
        push(`Термин «${term}»: не задано определение (поле definition или текст)`);
        return out;
      }
      // Конфликт определений того же термина в другом документе.
      for (const other of termDocs) {
        if (other === doc) continue;
        if (termOf(other) !== ownKey) continue;
        const otherDef = definition(other);
        if (otherDef && otherDef !== ownDef) {
          push(`Термин «${term}»: определение конфликтует с документом ${other.path}`);
        }
      }
      // F-34.3: онтология — синонимы (конфликты владения/совпадение с термином).
      const synonyms = termSynonymsOf(doc);
      const seenSyn = new Set<string>();
      for (const synRaw of synonyms) {
        const syn = normalize(synRaw);
        if (!syn || seenSyn.has(syn)) continue;
        seenSyn.add(syn);
        if (syn === ownKey) {
          push(`Термин «${term}»: синоним совпадает с термином`);
          continue;
        }
        for (const other of termDocs) {
          if (other === doc) continue;
          const otherTerm = termOf(other);
          if (!otherTerm) continue;
          if (otherTerm === syn) {
            push(
              `Термин «${term}»: синоним «${synRaw}» совпадает с термином другого документа ${other.path}`,
            );
          } else if (termSynonymsOf(other).some((s) => normalize(s) === syn)) {
            push(
              `Термин «${term}»: синоним «${synRaw}» уже объявлен у термина «${String(other.frontmatter?.term ?? '')}» (${other.path})`,
            );
          }
        }
      }
      // Онтологические связи: типы, самоссылки, неопределённые цели, циклы.
      const defined = new Map<string, ParsedDocument>();
      for (const td of termDocs) {
        const t = termOf(td);
        if (t && !defined.has(t)) defined.set(t, td);
        for (const syn of termSynonymsOf(td)) {
          const key = normalize(syn);
          if (key && !defined.has(key)) defined.set(key, td);
        }
      }
      const relations = termRelationsOf(doc);
      for (const rel of relations) {
        if (!(TERM_RELATION_TYPES as readonly string[]).includes(rel.type)) {
          push(
            `Термин «${term}»: неизвестный тип связи «${rel.type}» (ожидается ${TERM_RELATION_TYPES.join('|')})`,
          );
          continue;
        }
        const targetKey = normalize(rel.target);
        if (!targetKey) {
          push(`Термин «${term}»: связь ${rel.type} без целевого термина`);
          continue;
        }
        if (targetKey === ownKey) {
          push(`Термин «${term}»: связь ${rel.type} ссылается на сам термин`);
          continue;
        }
        if (!defined.has(targetKey)) {
          push(
            `Термин «${term}»: связь ${rel.type} ссылается на неопределённый термин «${rel.target}»`,
          );
        }
      }
      // Циклы broader/narrower/part-of, содержащие этот термин.
      const parentEdges = new Map<string, string[]>();
      const addEdge = (child: string, parent: string): void => {
        if (!child || !parent) return;
        const list = parentEdges.get(child) ?? [];
        list.push(parent);
        parentEdges.set(child, list);
      };
      for (const td of termDocs) {
        const t = termOf(td);
        if (!t) continue;
        for (const rel of termRelationsOf(td)) {
          const target = normalize(rel.target);
          if (!target) continue;
          if (rel.type === 'broader' || rel.type === 'part-of') addEdge(t, target);
          else if (rel.type === 'narrower') addEdge(target, t);
        }
      }
      const stack = [...(parentEdges.get(ownKey) ?? [])];
      const visited = new Set<string>();
      let cycle = false;
      while (stack.length > 0) {
        const cur = stack.pop();
        if (cur === undefined) break;
        if (cur === ownKey) {
          cycle = true;
          break;
        }
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (const next of parentEdges.get(cur) ?? []) stack.push(next);
      }
      if (cycle) push(`Термин «${term}»: цикл отношений broader/narrower/part-of`);
      finishDiagCap(cap, out, 'SA-STR-038', topRange());
      return out;
    },
  },
  {
    // F-33.2: детерминированное кросс-документное противоречие «должен / не должен»
    // для одинакового нормализованного предиката в разных документах воркспейса.
    id: 'SA-STR-039',
    title: 'Противоречие между документами: «должен» и «не должен» об одном предикате',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const normalize = (s: string): string =>
        s
          .toLowerCase()
          .replaceAll('ё', 'е')
          .replace(/[.,;:!?…]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const NEG_RE =
        /(?<![A-Za-zА-Яа-яЁё])(не\s+(?:должен|должна|должно|должны|обязан|обязана)|shall\s+not|must\s+not|should\s+not|shalln'?t|shouldn'?t|mustn'?t)(?![A-Za-zА-Яа-яЁё])/i;
      const POS_RE =
        /(?<![A-Za-zА-Яа-яЁё])(должен|должна|должно|должны|обязан|обязана|обязаны|shall|must|should)(?![A-Za-zА-Яа-яЁё])/i;
      const extract = (d: ParsedDocument): { predicate: string; polarity: 'pos' | 'neg' }[] => {
        const items: { predicate: string; polarity: 'pos' | 'neg' }[] = [];
        for (const segment of d.segments) {
          const section = sectionHeadingAt(d, segment.range.start.line);
          if (section && !isNormativeSection(section.text)) continue;
          for (const raw of segment.text.split(/[.!?…\n]+/)) {
            const sentence = raw.trim();
            if (!sentence) continue;
            const neg = NEG_RE.exec(sentence);
            if (neg) {
              const predicate = normalize(sentence.replace(NEG_RE, ' '));
              if (predicate.length >= 12) items.push({ predicate, polarity: 'neg' });
              continue;
            }
            if (POS_RE.test(sentence)) {
              const predicate = normalize(sentence.replace(POS_RE, ' '));
              if (predicate.length >= 12) items.push({ predicate, polarity: 'pos' });
            }
          }
        }
        return items;
      };
      const own = extract(doc);
      if (own.length === 0) return [];
      const ownMap = new Map(own.map((x) => [x.predicate, x.polarity] as const));
      const seen = new Set<ParsedDocument>([doc]);
      for (const docs of index.values()) {
        for (const other of docs) {
          if (seen.has(other)) continue;
          seen.add(other);
          const otherItems = extract(other);
          for (const item of otherItems) {
            const ownPolarity = ownMap.get(item.predicate);
            if (ownPolarity === undefined || ownPolarity === item.polarity) continue;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-039',
                `Противоречие с документом ${other.path}: «${item.predicate}» ${ownPolarity === 'pos' ? 'должен' : 'не должен'} / ${item.polarity === 'pos' ? 'должен' : 'не должен'}`,
                topRange(),
              ),
            );
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-039', topRange());
      return out;
    },
  },
  {
    // F-34.2 (остаток): PlantUML (@start…/@end…) и Graphviz (```dot/```graphviz) — парность
    // маркеров/скобок; Mermaid проверяет SA-STR-037.
    id: 'SA-STR-040',
    title: 'Диаграмма PlantUML/Graphviz: незакрытый блок или небаланс скобок',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (message: string, line: number): void => {
        countCapped(cap, out, () =>
          diag('SA-STR-040', message, { start: { line, column: 1 }, end: { line, column: 1 } }),
        );
      };
      let i = 0;
      while (i < lines.length) {
        const fence = /^```(plantuml|puml|dot|graphviz)\s*$/i.exec((lines[i] ?? '').trim());
        if (!fence) {
          i++;
          continue;
        }
        const kind = fence[1]?.toLowerCase() ?? '';
        const startLine = i + 1;
        const blockLines: string[] = [];
        i++;
        while (i < lines.length && !(lines[i] ?? '').trim().startsWith('```')) {
          blockLines.push(lines[i] ?? '');
          i++;
        }
        i++;
        const joined = blockLines.join('\n');
        if (kind === 'plantuml' || kind === 'puml') {
          const starts = (joined.match(/@start\w+/gi) ?? []).length;
          const ends = (joined.match(/@end\w+/gi) ?? []).length;
          if (starts !== ends) {
            push(
              `Диаграмма PlantUML: непарные маркеры @start…/@end… (${starts} открывающих, ${ends} закрывающих)`,
              startLine,
            );
          } else if (starts === 0 && joined.trim() !== '') {
            push('Диаграмма PlantUML: нет маркеров @startuml/@enduml', startLine);
          }
        } else {
          const first = blockLines.find((l) => l.trim() !== '' && !l.trim().startsWith('//'));
          if (!first || !/^(?:strict\s+)?(?:di)?graph\b/i.test(first.trim())) {
            push('Диаграмма Graphviz: первая строка должна объявлять digraph/graph', startLine);
          }
          for (const [open, close] of [
            ['{', '}'],
            ['[', ']'],
          ] as const) {
            const opens = joined.split(open).length - 1;
            const closes = joined.split(close).length - 1;
            if (opens !== closes) {
              push(
                `Диаграмма Graphviz: небаланс «${open}…${close}» (${opens} открывающих, ${closes} закрывающих)`,
                startLine,
              );
              break;
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-040', topRange());
      return out;
    },
  },
  {
    // F-33.3: Gherkin-сценарий (`Scenario:`/`Сценарий:` или `Scenario Outline`) без
    // действий (When/Когда/Если) или без результата (Then/Тогда) — неполный сценарий.
    id: 'SA-STR-041',
    title: 'Gherkin-сценарий без When/Then (неполная структура сценария)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const scenarioRe = /^\s*(Scenario(?: Outline)?|Сценарий|Пример)\s*:\s*(.*)$/i;
      const isBoundary = (line: string): boolean =>
        scenarioRe.test(line) ||
        /^\s*#{1,6}\s/.test(line) ||
        /^\s*(Feature|Функционал)\s*:/i.test(line);
      let i = 0;
      while (i < lines.length) {
        const m = scenarioRe.exec(lines[i] ?? '');
        if (!m) {
          i++;
          continue;
        }
        const startIdx = i;
        const title = (m[2] ?? '').trim();
        i++;
        const body: string[] = [];
        while (i < lines.length && !isBoundary(lines[i] ?? '')) {
          body.push(lines[i] ?? '');
          i++;
        }
        const text = body.join('\n');
        const hasWhen = /(?:^|\s)(?:when|когда|если)(?:\s|$)/i.test(text);
        const hasThen = /(?:^|\s)(?:then|тогда)(?:\s|$)/i.test(text);
        const missing: string[] = [];
        if (!hasWhen) missing.push('When/Когда');
        if (!hasThen) missing.push('Then/Тогда');
        if (missing.length > 0) {
          countCapped(cap, out, () =>
            diag(
              'SA-STR-041',
              `Сценарий «${title || 'без названия'}» неполный: нет ${missing.join(' и ')}`,
              {
                start: { line: startIdx + 1, column: 1 },
                end: { line: startIdx + 1, column: (lines[startIdx]?.length ?? 0) + 1 },
              },
            ),
          );
        }
      }
      finishDiagCap(cap, out, 'SA-STR-041', topRange());
      return out;
    },
  },
  {
    // F-30.2/F-33.3: use-case без альтернативного потока/исключений (UC должен описывать
    // не только основной сценарий; SA-STR-009 проверяет негатив в целом по документу).
    id: 'SA-STR-042',
    title: 'Use-case без альтернативного потока или исключений',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const type = doc.frontmatter?.type;
      const id = doc.frontmatter?.id;
      const isUseCase = type === 'use-case' || /^UC-/.test(id ?? '');
      if (!isUseCase) return [];
      const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${joinedText(doc)}`;
      if (
        /(альтернатив|alternative|исключен|исключительн|exception|отклон|rejected|отмен|cancel)/i.test(
          haystack,
        )
      ) {
        return [];
      }
      return [
        diag(
          'SA-STR-042',
          'Use-case без альтернативного потока или исключений: опишите ветвления, ошибки и отказные сценарии',
          topRange(),
        ),
      ];
    },
  },
  {
    // F-33.2: кросс-документное противоречие числовых параметров — одинаковая нормативная
    // формулировка с разными значениями/единицами (2 с vs 5 с, 99,9% vs 99,5%);
    // единицы нормализуются (мс/с/мин/ч, байты/КБ/МБ/ГБ, %, валюты, запросы/с).
    id: 'SA-STR-043',
    title: 'Противоречие между документами: разные числовые значения одного параметра',
    defaultSeverity: 'warn',
    check: ({ doc, index, config }) => {
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const NEG_RE =
        /(?<![A-Za-zА-Яа-яЁё])(не\s+(?:должен|должна|должно|должны|обязан|обязана)|shall\s+not|must\s+not|should\s+not|shalln'?t|shouldn'?t|mustn'?t)(?![A-Za-zА-Яа-яЁё])/i;
      const POS_RE =
        /(?<![A-Za-zА-Яа-яЁё])(должен|должна|должно|должны|обязан|обязана|обязаны|shall|must|should)(?![A-Za-zА-Яа-яЁё])/i;
      const NUM_SRC =
        '(?<![A-Za-zА-Яа-яЁё0-9])(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(%|процент(?:а|ов)?|percent(?:s)?|мс|ms|миллисекунд[а-яё]*|milliseconds?|сек(?:унд[а-яё]*)?|sec(?:ond[s]?)?|с|мин(?:ут[а-яё]*)?|min(?:ute[s]?)?|час(?:а|ов)?|ч|hours?|дн(?:я|ей|ь)?|день|дня|дней|сут(?:ки|ок)|days?|байт[а-яё]*|bytes?|кб|kb|килобайт[а-яё]*|мб|mb|мегабайт[а-яё]*|гб|gb|гигабайт[а-яё]*|тб|tb|терабайт[а-яё]*|руб(?:\\.|лей|ля|ль)?|₽|rub|usd|\\$|eur|€|запрос(?:ов|а)?\\s+в\\s+секунду|rps|qps|tps)(?![A-Za-zА-Яа-яЁё0-9])';
      const unitInfo = (rawUnit: string): { dim: string; factor: number } | undefined => {
        const u = rawUnit.toLowerCase().replaceAll('ё', 'е').replace(/\./g, '').trim();
        if (u === '%' || /^процент/.test(u) || /^percent/.test(u))
          return { dim: 'percent', factor: 1 };
        if (u === 'мс' || u === 'ms' || /^миллисекунд/.test(u) || /^millisecond/.test(u))
          return { dim: 'time', factor: 0.001 };
        if (u === 'с' || u === 's' || /^сек/.test(u) || /^sec/.test(u))
          return { dim: 'time', factor: 1 };
        if (/^мин/.test(u) || /^min/.test(u)) return { dim: 'time', factor: 60 };
        if (u === 'ч' || u === 'h' || /^час/.test(u) || /^hour/.test(u))
          return { dim: 'time', factor: 3600 };
        if (/^(?:дн|день|дня|дней|сут|day)/.test(u)) return { dim: 'time', factor: 86400 };
        if (/^(?:байт|byte)/.test(u)) return { dim: 'bytes', factor: 1 };
        if (u === 'кб' || u === 'kb' || /^килобайт/.test(u)) return { dim: 'bytes', factor: 1024 };
        if (u === 'мб' || u === 'mb' || /^мегабайт/.test(u))
          return { dim: 'bytes', factor: 1024 ** 2 };
        if (u === 'гб' || u === 'gb' || /^гигабайт/.test(u))
          return { dim: 'bytes', factor: 1024 ** 3 };
        if (u === 'тб' || u === 'tb' || /^терабайт/.test(u))
          return { dim: 'bytes', factor: 1024 ** 4 };
        if (u === '₽' || u === 'rub' || /^руб/.test(u)) return { dim: 'rub', factor: 1 };
        if (u === '$' || u === 'usd') return { dim: 'usd', factor: 1 };
        if (u === '€' || u === 'eur') return { dim: 'eur', factor: 1 };
        if (u === 'rps' || u === 'qps' || u === 'tps' || /в\s+секунду/.test(u))
          return { dim: 'rps', factor: 1 };
        return undefined;
      };
      interface NumHit {
        dim: string;
        value: number;
        /** Верхняя граница для диапазона/допуска (`от 2 до 5 с`, `2±0.5 с`), иначе равно value. */
        high: number;
        raw: string;
        offset: number;
        length: number;
      }
      interface NumSentence {
        key: string;
        display: string;
        hits: NumHit[];
        line: number;
        range: SourceRange;
      }
      const extract = (d: ParsedDocument): NumSentence[] => {
        const items: NumSentence[] = [];
        for (const segment of d.segments) {
          const section = sectionHeadingAt(d, segment.range.start.line);
          if (section && !isNormativeSection(section.text)) continue;
          // Точки в десятичных дробях защищены от сплита предложений (как в SA-STR-034).
          const text = protectEarsDots(segment.text);
          const sentenceRe = /[^.!?…\n]+/g;
          let s = sentenceRe.exec(text);
          while (s !== null) {
            const rawSentence = s[0];
            if (rawSentence.trim()) {
              const neg = NEG_RE.test(rawSentence);
              const pos = neg || POS_RE.test(rawSentence);
              if (pos) {
                const numVal = (intPartRaw: string, fracPartRaw?: string): number =>
                  Number(
                    `${intPartRaw.replace(/[ \u00A0\u202F]/g, '')}${fracPartRaw ? `.${fracPartRaw}` : ''}`,
                  );
                // F-33.2: диапазоны «от 2 до 5 с», «2–5 с» и допуски «2 ± 0,5 с» / «±10%».
                const RANGE_SRC =
                  '(?<![A-Za-zА-Яа-яЁё0-9])(?:от\\s+)?(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(?:до|[-–—]|±)\\s*(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(%|процент(?:а|ов)?|percent(?:s)?|мс|ms|миллисекунд[а-яё]*|milliseconds?|сек(?:унд[а-яё]*)?|sec(?:ond[s]?)?|с|мин(?:ут[а-яё]*)?|min(?:ute[s]?)?|час(?:а|ов)?|ч|hours?|дн(?:я|ей|ь)?|день|дня|дней|сут(?:ки|ок)|days?|байт[а-яё]*|bytes?|кб|kb|килобайт[а-яё]*|мб|mb|мегабайт[а-яё]*|гб|gb|гигабайт[а-яё]*|тб|tb|терабайт[а-яё]*|руб(?:\\.|лей|ля|ль)?|₽|rub|usd|\\$|eur|€|запрос(?:ов|а)?\\s+в\\s+секунду|rps|qps|tps)(?![A-Za-zА-Яа-яЁё0-9])';
                const rangeRe = new RegExp(RANGE_SRC, 'giu');
                const re = new RegExp(NUM_SRC, 'giu');
                const hits: NumHit[] = [];
                const parts: string[] = [];
                let last = 0;
                let m = rangeRe.exec(rawSentence);
                while (m !== null) {
                  const info = unitInfo(m[5] ?? '');
                  const lo = numVal(m[1] ?? '', m[2]);
                  const hi = numVal(m[3] ?? '', m[4]);
                  if (info && Number.isFinite(lo) && Number.isFinite(hi)) {
                    const isTolerance = m[0].includes('±');
                    const low = isTolerance ? lo - hi : Math.min(lo, hi);
                    const high = isTolerance ? lo + hi : Math.max(lo, hi);
                    const raw = m[0].replaceAll(EARS_DOT, '.');
                    parts.push(rawSentence.slice(last, m.index), '<n>');
                    last = m.index + m[0].length;
                    hits.push({
                      dim: info.dim,
                      value: low * info.factor,
                      high: high * info.factor,
                      raw,
                      offset: s.index + m.index,
                      length: m[0].length,
                    });
                  }
                  m = rangeRe.exec(rawSentence);
                }
                m = re.exec(rawSentence);
                while (m !== null) {
                  const info = unitInfo(m[3] ?? '');
                  if (info) {
                    const value = numVal(m[1] ?? '', m[2]);
                    if (Number.isFinite(value) && m.index >= last) {
                      parts.push(rawSentence.slice(last, m.index), '<n>');
                      last = m.index + m[0].length;
                      const val = value * info.factor;
                      hits.push({
                        dim: info.dim,
                        value: val,
                        high: val,
                        raw: m[0].replaceAll(EARS_DOT, '.'),
                        offset: s.index + m.index,
                        length: m[0].length,
                      });
                    }
                  }
                  m = re.exec(rawSentence);
                }
                if (hits.length > 0) {
                  hits.sort((a, b) => a.offset - b.offset);
                  parts.push(rawSentence.slice(last));
                  const keyBase = parts
                    .join('')
                    .replaceAll(EARS_DOT, '.')
                    .toLowerCase()
                    .replaceAll('ё', 'е')
                    .replace(/[.,;:!?…()"«»]+/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim();
                  const letters = keyBase.replace(/<n>/g, '').replace(/[^a-zа-яе0-9]/g, '');
                  const firstHit = hits[0];
                  if (letters.length >= 12 && firstHit) {
                    const range = locateInSegment(segment, firstHit.offset, firstHit.length);
                    items.push({
                      key: `${neg ? 'neg' : 'pos'}|${keyBase}`,
                      display: keyBase,
                      hits,
                      line: range.start.line,
                      range,
                    });
                  }
                }
              }
            }
            s = sentenceRe.exec(text);
          }
        }
        return items;
      };
      // F-33.2: статусные противоречия — один и тот же предикат с противоположной
      // полярностью статуса в разных документах (доступен/недоступен, включён/выключен…).
      const STATUS_LEXICON: [RegExp, string, boolean][] = [
        [/^(?:доступн|available)\p{L}*$/iu, 'available', true],
        [/^(?:недоступн|unavailable)\p{L}*$/iu, 'available', false],
        [/^(?:включ[её]н|enabled)\p{L}*$/iu, 'enabled', true],
        [/^(?:отключ[её]н|выключ[её]н|disabled)\p{L}*$/iu, 'enabled', false],
        [/^(?:активн|active)\p{L}*$/iu, 'active', true],
        [/^(?:неактивн|inactive)\p{L}*$/iu, 'active', false],
        [/^(?:открыт|open)\p{L}*$/iu, 'open', true],
        [/^(?:закрыт|closed)\p{L}*$/iu, 'open', false],
        [/^(?:разреш[её]н|allowed)\p{L}*$/iu, 'allowed', true],
        [/^(?:запрещ[её]н|forbidden|prohibited)\p{L}*$/iu, 'allowed', false],
        [/^(?:обязательн|required)\p{L}*$/iu, 'required', true],
        [/^(?:необязательн|опциональн|optional)\p{L}*$/iu, 'required', false],
      ];
      const statusWord = (s: string): { group: string; positive: boolean } | undefined => {
        for (const [re, group, positive] of STATUS_LEXICON) {
          if (re.test(s)) return { group, positive };
        }
        return undefined;
      };
      interface StatusSentence {
        key: string;
        group: string;
        positive: boolean;
        display: string;
        word: string;
        line: number;
        range: SourceRange;
      }
      const extractStatus = (d: ParsedDocument): StatusSentence[] => {
        const items: StatusSentence[] = [];
        for (const segment of d.segments) {
          const section = sectionHeadingAt(d, segment.range.start.line);
          if (section && !isNormativeSection(section.text)) continue;
          const text = protectEarsDots(segment.text);
          const sentenceRe = /[^.!?…\n]+/g;
          let s = sentenceRe.exec(text);
          while (s !== null) {
            const rawSentence = s[0];
            const neg = NEG_RE.test(rawSentence);
            if (neg || POS_RE.test(rawSentence)) {
              const wordMatch = /(?<![\p{L}\p{N}-])([\p{L}\p{N}-]+)(?![\p{L}\p{N}-])/gu;
              let wm = wordMatch.exec(rawSentence);
              while (wm !== null) {
                const found = statusWord(wm[1] ?? '');
                if (found) {
                  const keyBase =
                    `${rawSentence.slice(0, wm.index)}<status>${rawSentence.slice((wm.index ?? 0) + (wm[0]?.length ?? 0))}`
                      .replaceAll(EARS_DOT, '.')
                      .toLowerCase()
                      .replaceAll('ё', 'е')
                      .replace(/[.,;:!?…()"«»]+/g, ' ')
                      .replace(/\s+/g, ' ')
                      .trim();
                  const letters = keyBase.replace(/<status>/g, '').replace(/[^a-zа-яе0-9]/g, '');
                  if (letters.length >= 12) {
                    const range = locateInSegment(
                      segment,
                      s.index + (wm.index ?? 0),
                      wm[0]?.length ?? 0,
                    );
                    items.push({
                      key: keyBase,
                      group: found.group,
                      positive: found.positive !== neg,
                      display: keyBase,
                      word: wm[1] ?? '',
                      line: range.start.line,
                      range,
                    });
                  }
                }
                wm = wordMatch.exec(rawSentence);
              }
            }
            s = sentenceRe.exec(text);
          }
        }
        return items;
      };
      const own = extract(doc);
      const ownStatus = extractStatus(doc);
      if (own.length === 0 && ownStatus.length === 0) return [];
      const seen = new Set<ParsedDocument>([doc]);
      for (const docs of index.values()) {
        for (const other of docs) {
          if (seen.has(other)) continue;
          seen.add(other);
          const otherItems = extract(other);
          const otherStatus = extractStatus(other);
          for (const o of ownStatus) {
            for (const t of otherStatus) {
              if (o.key !== t.key || o.group !== t.group || o.positive === t.positive) continue;
              countCapped(cap, out, () =>
                diag(
                  'SA-STR-043',
                  `Противоречие статуса с документом ${other.path}:${t.line}: «${o.display.slice(0, 70)}» — ${o.word} vs ${t.word}`,
                  o.range,
                ),
              );
            }
          }
          for (const o of own) {
            for (const t of otherItems) {
              if (o.key !== t.key || o.hits.length !== t.hits.length) continue;
              let mismatch = false;
              for (let i = 0; i < o.hits.length; i++) {
                const a = o.hits[i];
                const b = t.hits[i];
                if (!a || !b || a.dim !== b.dim) {
                  mismatch = true;
                  break;
                }
                const tol =
                  1e-9 *
                  Math.max(
                    1,
                    Math.abs(a.value),
                    Math.abs(b.value),
                    Math.abs(a.high),
                    Math.abs(b.high),
                  );
                if (Math.abs(a.value - b.value) > tol || Math.abs(a.high - b.high) > tol) {
                  mismatch = true;
                  break;
                }
              }
              if (!mismatch) continue;
              const pairs = o.hits.map((h, i) => `${h.raw} vs ${t.hits[i]?.raw ?? '?'}`).join('; ');
              countCapped(cap, out, () =>
                diag(
                  'SA-STR-043',
                  `Противоречие с документом ${other.path}:${t.line}: «${o.display.slice(0, 70)}» — ${pairs}`,
                  o.range,
                ),
              );
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-043', topRange());
      return out;
    },
  },
  {
    // F-33.1: структурированная NFR-схема (frontmatter `nfr: { metric, measurement,
    // conditions, window, target?, attribute? }` или плоские поля). Проверяется только
    // при объявленной схеме — старые NFR-документы остаются совместимыми (SA-STR-034).
    id: 'SA-STR-044',
    title: 'NFR: неполная структурированная схема (metric/measurement/conditions/window)',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      if (!isNfrDocument(doc)) return [];
      const spec = parseNfrSpec(doc);
      if (!spec.declared) return [];
      const out: Diagnostic[] = [];
      if (spec.missing.length > 0) {
        out.push(
          diag(
            'SA-STR-044',
            `NFR: структурированная схема неполна — не заданы поля: ${spec.missing.join(', ')} (metric, measurement, conditions, window)`,
            topRange(),
          ),
        );
      }
      const rawAttr = doc.frontmatter?.nfr;
      const nestedAttr =
        rawAttr && typeof rawAttr === 'object' && !Array.isArray(rawAttr)
          ? (rawAttr as Record<string, unknown>).attribute
          : undefined;
      const explicit = nestedAttr ?? doc.frontmatter?.attribute ?? doc.frontmatter?.nfrAttribute;
      if (typeof explicit === 'string' && explicit.trim() && !spec.attributeExplicit) {
        out.push(
          diag(
            'SA-STR-044',
            `NFR: неизвестный атрибут «${explicit.trim()}» (ожидается ${NFR_ATTRIBUTES.join('|')})`,
            topRange(),
          ),
        );
      }
      return out;
    },
  },
  {
    // F-34.3: модель данных/ER — блоки Mermaid `erDiagram` (объявление сущностей,
    // висячие концы связей, дубли сущностей/атрибутов, связь без подписи) и
    // frontmatter-инварианты (`invariants` / `dataModel.invariants`).
    id: 'SA-STR-048',
    title: 'Модель данных ER: висячая связь, дубль сущности или пустой инвариант',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-048', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      const dm = doc.frontmatter?.dataModel;
      const dmEntities =
        dm &&
        typeof dm === 'object' &&
        !Array.isArray(dm) &&
        Array.isArray((dm as Record<string, unknown>).entities)
          ? ((dm as Record<string, unknown>).entities as unknown[])
          : [];
      // F-34.3: сверка имён сущностей/классов/DFD-узлов с объявленной моделью данных.
      const modelNames = new Set(
        dmEntities
          .filter((e): e is string => typeof e === 'string')
          .map((e) => e.trim().toLowerCase()),
      );
      if (modelNames.size > 0) {
        let inFence = false;
        let blockKind: 'er' | 'class' | 'dfd' | undefined;
        for (let li = 0; li < lines.length; li++) {
          const raw = (lines[li] ?? '').trim();
          const fence = /^```([a-z0-9_-]*)/i.exec(raw);
          if (fence) {
            if (!inFence) {
              const lang = (fence[1] ?? '').toLowerCase();
              const next = (lines[li + 1] ?? '').trim();
              blockKind =
                next.startsWith('erDiagram') || (/^erDiagram/.test(next) && lang === '')
                  ? 'er'
                  : /^classDiagram\b/i.test(next) && (lang === 'mermaid' || lang === '')
                    ? 'class'
                    : lang === 'dfd'
                      ? 'dfd'
                      : undefined;
            } else {
              blockKind = undefined;
            }
            inFence = !inFence;
            continue;
          }
          if (!inFence || !blockKind) continue;
          const names: string[] = [];
          const decl =
            blockKind === 'dfd'
              ? /^(?:EXTERNAL|PROCESS|STORE|ВНЕШНЯЯ|ПРОЦЕСС|ХРАНИЛИЩЕ)\s+(.+)$/i.exec(raw)
              : blockKind === 'class'
                ? /^(?:class\s+)?([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё.]*)\s*\{$/.exec(raw)
                : null;
          if (decl?.[1]) names.push(decl[1].trim());
          if (blockKind === 'class' && !decl && !raw.endsWith('{')) {
            const single = /^class\s+([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё.]*)\b/.exec(raw);
            if (single?.[1]) names.push(single[1]);
          }
          for (const n of names) {
            if (!modelNames.has(n.toLowerCase())) {
              push(
                `Модель данных: диаграмма объявляет сущность «${n}», которой нет в dataModel.entities`,
                li + 1,
              );
            }
          }
        }
      }
      for (let i = 0; i < lines.length; i++) {
        const open = /^\s*```(?:mermaid)?\s*$/i.exec(lines[i] ?? '');
        if (!open) continue;
        const header = (lines[i + 1] ?? '').trim();
        if (!/^erDiagram\b/i.test(header)) continue;
        let end = i + 2;
        while (end < lines.length && !/^\s*```\s*$/.test(lines[end] ?? '')) end++;
        const body = lines.slice(i + 2, end);
        const declared = new Map<string, number>();
        for (const e of dmEntities) {
          if (typeof e === 'string' && e.trim()) declared.set(e.trim(), 1);
        }
        const blockDeclared = new Set<string>();
        const attributes = new Map<string, Map<string, number>>();
        let openEntity: string | undefined;
        const rels: { left: string; right: string; line: number; label: string }[] = [];
        for (let j = 0; j < body.length; j++) {
          const lineNo = i + 3 + j;
          const text = (body[j] ?? '').trim();
          if (!text || text.startsWith('%%')) continue;
          const entityBlock = /^([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)\s*\{$/.exec(text);
          if (entityBlock?.[1]) {
            const name = entityBlock[1];
            if (blockDeclared.has(name)) {
              push(`ER: дублируется объявление сущности ${name}`, lineNo);
            } else {
              blockDeclared.add(name);
              declared.set(name, lineNo);
            }
            openEntity = name;
            attributes.set(name, new Map());
            continue;
          }
          if (text === '}') {
            openEntity = undefined;
            continue;
          }
          if (openEntity) {
            const attrs = attributes.get(openEntity);
            const attrMatch =
              /^([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)\s+([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)(?:\s+(?:PK|FK|UK)(?:\s*[,A-Za-zА-Яа-яЁё_]+)*)?$/.exec(
                text,
              );
            if (attrs && attrMatch?.[2]) {
              const attr = attrMatch[2];
              if (attrs.has(attr)) {
                push(`ER: дублируется атрибут ${openEntity}.${attr}`, lineNo);
              } else attrs.set(attr, lineNo);
              continue;
            }
          }
          const relMatch =
            /^([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)\s*[|}o]{1,2}[-]{2}[|{o]{1,2}\s*([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)\s*:\s*(.+?)\s*$/.exec(
              text,
            );
          if (relMatch) {
            rels.push({
              left: relMatch[1] ?? '',
              right: relMatch[2] ?? '',
              line: lineNo,
              label: (relMatch[3] ?? '').trim(),
            });
          } else {
            push(`ER: нераспознанная строка диаграммы «${text.slice(0, 60)}»`, lineNo);
          }
        }
        if (declared.size === 0 && rels.length === 0) {
          push('ER: в блоке erDiagram нет сущностей', i + 2);
        }
        for (const rel of rels) {
          // Если сущности объявлены блоками или dataModel.entities, концы связей
          // обязаны ссылаться на них; в диаграмме только со связями концы считаем
          // неявным объявлением (не ложно флагуем корректный компактный ER).
          if (declared.size > 0) {
            for (const entity of [rel.left, rel.right]) {
              if (!declared.has(entity)) {
                push(
                  `ER: сущность ${entity} в связи не объявлена (нет блока ${entity} { … } и записи в dataModel.entities)`,
                  rel.line,
                );
              }
            }
          }
          if (!rel.label) push('ER: связь без подписи', rel.line);
        }
        i = end;
      }
      // Инварианты данных из frontmatter (если объявлены).
      const rawInvariants = doc.frontmatter?.invariants;
      const nestedInvariants =
        dm && typeof dm === 'object' && !Array.isArray(dm)
          ? (dm as Record<string, unknown>).invariants
          : undefined;
      const sourceInv = nestedInvariants ?? rawInvariants;
      if (sourceInv !== undefined) {
        const list = Array.isArray(sourceInv) ? sourceInv : [sourceInv];
        if (list.length === 0) push('Инварианты данных пусты: заполните invariants', 1);
        for (const item of list) {
          if (typeof item !== 'string' || !item.trim()) {
            push('Инвариант данных пуст: укажите проверяемое условие', 1);
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-048', topRange());
      return out;
    },
  },
  {
    // F-33.3: диаграмма состояний Mermaid (stateDiagram/stateDiagram-v2) — недостижимые
    // из [*] состояния и тупиковые состояния без исходящих переходов/перехода в [*].
    id: 'SA-STR-045',
    title: 'Диаграмма состояний: недостижимое или тупиковое состояние',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (message: string, line: number): void => {
        countCapped(cap, out, () =>
          diag('SA-STR-045', message, {
            start: { line, column: 1 },
            end: { line, column: 1 },
          }),
        );
      };
      let i = 0;
      while (i < lines.length) {
        if (!/^```mermaid\s*$/.test((lines[i] ?? '').trim())) {
          i++;
          continue;
        }
        const startLine = i + 1;
        const blockLines: { line: number; text: string }[] = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test((lines[i] ?? '').trim())) {
          blockLines.push({ line: i + 1, text: lines[i] ?? '' });
          i++;
        }
        i++;
        const first = blockLines[0]?.text.trim() ?? '';
        if (!/^stateDiagram(?:-v2)?\b/.test(first)) continue;
        const states = new Set<string>();
        const stateLine = new Map<string, number>();
        const transitions: { from: string; to: string }[] = [];
        const addState = (name: string, line: number): void => {
          states.add(name);
          if (!stateLine.has(name)) stateLine.set(name, line);
        };
        for (const l of blockLines.slice(1)) {
          const t = l.text.trim();
          if (!t || t.startsWith('%%') || t.startsWith('note ')) continue;
          const tr = /^(\[\*\]|[A-Za-zА-Яа-яЁё0-9_]+)\s*-->\s*(\[\*\]|[A-Za-zА-Яа-яЁё0-9_]+)/.exec(
            t,
          );
          if (tr?.[1] && tr[2]) {
            transitions.push({ from: tr[1], to: tr[2] });
            if (tr[1] !== '[*]') addState(tr[1], l.line);
            if (tr[2] !== '[*]') addState(tr[2], l.line);
            continue;
          }
          const decl = /^state\s+(?:"[^"]*"\s+as\s+)?([A-Za-zА-Яа-яЁё0-9_]+)/.exec(t);
          if (decl?.[1]) addState(decl[1], l.line);
        }
        if (transitions.length === 0) continue;
        const outgoing = new Map<string, string[]>();
        const reachesEnd = new Set<string>();
        for (const tr of transitions) {
          if (tr.from === '[*]') continue;
          if (tr.to === '[*]') {
            reachesEnd.add(tr.from);
            continue;
          }
          const next = outgoing.get(tr.from) ?? [];
          next.push(tr.to);
          outgoing.set(tr.from, next);
        }
        for (const s of states) {
          const outs = outgoing.get(s) ?? [];
          if (outs.length === 0 && !reachesEnd.has(s)) {
            push(
              `Диаграмма состояний: тупиковое состояние ${s} (нет исходящих переходов)`,
              stateLine.get(s) ?? startLine,
            );
          }
        }
        const starts = transitions.filter((tr) => tr.from === '[*]');
        if (starts.length > 0) {
          const reachable = new Set<string>();
          const queue: string[] = [];
          for (const tr of starts) {
            if (tr.to !== '[*]' && !reachable.has(tr.to)) queue.push(tr.to);
          }
          while (queue.length > 0) {
            const cur = queue.shift();
            if (cur === undefined) break;
            if (reachable.has(cur)) continue;
            reachable.add(cur);
            for (const next of outgoing.get(cur) ?? []) {
              if (!reachable.has(next)) queue.push(next);
            }
          }
          for (const s of states) {
            if (!reachable.has(s)) {
              push(
                `Диаграмма состояний: состояние ${s} недостижимо (нет пути от [*])`,
                stateLine.get(s) ?? startLine,
              );
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-045', topRange());
      return out;
    },
  },
  {
    // F-34.2: BPMN XML в блоках ```bpmn/```xml — наличие process, startEvent/endEvent,
    // уникальность id, ссылки sequenceFlow sourceRef/targetRef, достижимость узлов от старта.
    id: 'SA-STR-046',
    title: 'BPMN-диаграмма: нет process/startEvent/endEvent, дубли ID или висячие sequenceFlow',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const lines = doc.source.split('\n');
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (message: string, line: number): void => {
        countCapped(cap, out, () =>
          diag('SA-STR-046', message, {
            start: { line, column: 1 },
            end: { line, column: 1 },
          }),
        );
      };
      const FLOW_NODE = new Set([
        'startEvent',
        'endEvent',
        'task',
        'userTask',
        'serviceTask',
        'scriptTask',
        'manualTask',
        'businessRuleTask',
        'sendTask',
        'receiveTask',
        'callActivity',
        'subProcess',
        'exclusiveGateway',
        'parallelGateway',
        'inclusiveGateway',
        'eventBasedGateway',
        'complexGateway',
        'intermediateCatchEvent',
        'intermediateThrowEvent',
        'boundaryEvent',
      ]);
      let i = 0;
      while (i < lines.length) {
        if (!/^```(?:bpmn|xml)\s*$/.test((lines[i] ?? '').trim())) {
          i++;
          continue;
        }
        const startLine = i + 1;
        const blockLines: string[] = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test((lines[i] ?? '').trim())) {
          blockLines.push(lines[i] ?? '');
          i++;
        }
        i++;
        const xml = blockLines.join('\n');
        if (!/<(?:bpmn2?:)?(?:definitions|process)\b|xmlns:bpmn2?=/i.test(xml)) continue;
        const lineAt = (index: number): number =>
          startLine + 1 + (xml.slice(0, index).match(/\n/g)?.length ?? 0);
        interface BpmnTag {
          local: string;
          attrs: string;
          line: number;
          id?: string;
        }
        const tags: BpmnTag[] = [];
        const tagRe = /<([A-Za-z_][\w:.-]*)\b([^>]*)>/g;
        let m = tagRe.exec(xml);
        while (m !== null) {
          const rawName = m[1] ?? '';
          const attrs = m[2] ?? '';
          const local = rawName.includes(':') ? rawName.slice(rawName.indexOf(':') + 1) : rawName;
          const idMatch = /\bid\s*=\s*"([^"]*)"/.exec(attrs) ?? /\bid\s*=\s*'([^']*)'/.exec(attrs);
          tags.push({
            local,
            attrs,
            line: lineAt(m.index),
            ...(idMatch?.[1] ? { id: idMatch[1] } : {}),
          });
          m = tagRe.exec(xml);
        }
        if (!tags.some((t) => t.local === 'process')) {
          push('BPMN: не найден элемент process', startLine);
        }
        const ids = new Map<string, BpmnTag>();
        for (const tag of tags) {
          if (!tag.id) continue;
          if (ids.has(tag.id)) {
            push(`BPMN: дублирующийся id «${tag.id}»`, tag.line);
          } else {
            ids.set(tag.id, tag);
          }
        }
        const flowNodes = tags.filter((t) => FLOW_NODE.has(t.local) && t.id);
        const flows = tags.filter((t) => t.local === 'sequenceFlow');
        const outgoing = new Map<string, string[]>();
        for (const flow of flows) {
          const source = /\bsourceRef\s*=\s*["']([^"']*)["']/.exec(flow.attrs)?.[1]?.trim() ?? '';
          const target = /\btargetRef\s*=\s*["']([^"']*)["']/.exec(flow.attrs)?.[1]?.trim() ?? '';
          const fname = flow.id ? `sequenceFlow ${flow.id}` : 'sequenceFlow';
          if (!source) push(`BPMN: ${fname} без sourceRef`, flow.line);
          if (!target) push(`BPMN: ${fname} без targetRef`, flow.line);
          if (source && !ids.has(source)) {
            push(`BPMN: ${fname} ссылается на несуществующий sourceRef «${source}»`, flow.line);
          }
          if (target && !ids.has(target)) {
            push(`BPMN: ${fname} ссылается на несуществующий targetRef «${target}»`, flow.line);
          }
          if (source && target) {
            const list = outgoing.get(source) ?? [];
            list.push(target);
            outgoing.set(source, list);
          }
        }
        const starts = tags.filter((t) => t.local === 'startEvent' && t.id);
        const ends = tags.filter((t) => t.local === 'endEvent' && t.id);
        if (tags.some((t) => t.local === 'process') && (flowNodes.length > 0 || flows.length > 0)) {
          if (starts.length === 0) push('BPMN: в процессе нет startEvent', startLine);
          if (ends.length === 0) push('BPMN: в процессе нет endEvent', startLine);
        }
        if (starts.length > 0) {
          const reachable = new Set<string>();
          const queue: string[] = [];
          for (const s of starts) if (s.id && !reachable.has(s.id)) queue.push(s.id);
          while (queue.length > 0) {
            const cur = queue.shift();
            if (cur === undefined) break;
            if (reachable.has(cur)) continue;
            reachable.add(cur);
            for (const next of outgoing.get(cur) ?? []) {
              if (!reachable.has(next)) queue.push(next);
            }
          }
          for (const node of flowNodes) {
            if (node.local === 'boundaryEvent') continue;
            if (node.id && !reachable.has(node.id)) {
              push(`BPMN: элемент ${node.id} недостижим от startEvent`, node.line);
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-046', topRange());
      return out;
    },
  },
  {
    // F-30.2: требование без бизнес-цели/источника (opt-in: requirements.requireBusinessGoal).
    // Цель/источник объявляются во frontmatter (businessGoal/goal/source/origin/rationale/
    // stakeholder/businessCase) либо в секции «Бизнес-цель/Источник/Обоснование», ссылкой
    // на цель/заказчика (BR-/BG-/US-…) в тексте документа.
    id: 'SA-STR-047',
    title: 'Требование без бизнес-цели или источника',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.requirements?.requireBusinessGoal) return [];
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
      if (hasFmGoal) return [];
      const goalHeadingRe =
        /^(?:бизнес[-\s]?цель|цель|источник|обоснование|заинтересованн\w*|business\s+goal|goal|source|rationale|stakeholder)/i;
      if (doc.headings.some((h) => goalHeadingRe.test(h.text.trim()))) return [];
      const goalTokenRe =
        /\b(?:BR|BG|GOAL|US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b|бизнес[-\s]?цел|источник:|обоснование:|заказчик:|business\s+goal:|source:/i;
      if (doc.segments.some((s) => goalTokenRe.test(s.text))) return [];
      return [
        diag(
          'SA-STR-047',
          'Требование без бизнес-цели/источника: укажите businessGoal или source во frontmatter либо секцию «Бизнес-цель»',
          topRange(),
        ),
      ];
    },
  },
  {
    // F-34.2: DFD-диаграммы (```dfd): узлы EXTERNAL/PROCESS/STORE объявляются
    // явными строками, потоки — `Источник -> Приёмник : подпись`. Проверяются
    // дубли узлов, висячие концы потоков, потоки без подписи и изолированные узлы.
    id: 'SA-STR-049',
    title: 'DFD-диаграмма: висячий поток, дубль узла или изолированный узел',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-049', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      const normName = (s: string): string =>
        s.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
      for (let i = 0; i < lines.length; i++) {
        if (!/^\s*```dfd\s*$/i.test(lines[i] ?? '')) continue;
        let end = i + 1;
        while (end < lines.length && !/^\s*```\s*$/.test(lines[end] ?? '')) end++;
        const nodes = new Map<string, { name: string; line: number; flows: number }>();
        const flows: { from: string; to: string; label: string; line: number }[] = [];
        for (let j = i + 1; j < end; j++) {
          const lineNo = j + 1;
          const text = (lines[j] ?? '').trim();
          if (!text || text.startsWith('#')) continue;
          // Поток проверяем раньше объявления: строка `STORE Orders -> ...` — это поток,
          // а не объявление хранилища (ключевое слово не должно перехватывать `->`).
          const flow = /^(.+?)\s*->\s*(.+?)(?:\s*:\s*(.+))?$/.exec(text);
          const decl = /^(EXTERNAL|PROCESS|STORE|ВНЕШНЯЯ|ПРОЦЕСС|ХРАНИЛИЩЕ)\s+(.+)$/i.exec(text);
          if (flow?.[1] && flow?.[2] && !/^\s*$/.test(flow[2])) {
            flows.push({
              from: flow[1].trim(),
              to: flow[2].trim(),
              label: (flow[3] ?? '').trim(),
              line: lineNo,
            });
            continue;
          }
          if (decl?.[2]) {
            const rawName = decl[2].trim();
            // PROCESS `1.0 Обработка заказа`: узел адресуется и полным именем,
            // и коротким (`1.0` / `Обработка заказа`) — алиасы указывают на один узел.
            const aliases = [normName(rawName)];
            const numId = /^(\d+(?:\.\d+)*)\s+(.+)$/.exec(rawName);
            if (numId?.[2]) aliases.push(normName(numId[2]), normName(numId[1] ?? ''));
            const key = aliases[0] ?? normName(rawName);
            if (nodes.has(key)) {
              push(`DFD: дублируется узел «${rawName}»`, lineNo);
            } else {
              const node = { name: rawName, line: lineNo, flows: 0 };
              nodes.set(key, node);
              for (const alias of aliases) nodes.set(alias, node);
            }
            continue;
          }
          push(`DFD: нераспознанная строка диаграммы «${text.slice(0, 60)}»`, lineNo);
        }
        if (nodes.size === 0 && flows.length === 0) {
          push('DFD: в блоке нет узлов (EXTERNAL/PROCESS/STORE)', i + 1);
        }
        for (const flow of flows) {
          for (const rawEndpoint of [flow.from, flow.to]) {
            // В потоках узел можно писать с префиксом типа (`STORE Orders`).
            const endpoint = rawEndpoint.replace(
              /^(?:EXTERNAL|PROCESS|STORE|ВНЕШНЯЯ|ПРОЦЕСС|ХРАНИЛИЩЕ)\s+/i,
              '',
            );
            const node = nodes.get(normName(endpoint));
            if (!node) {
              push(`DFD: узел «${endpoint}» в потоке не объявлен`, flow.line);
            } else {
              node.flows++;
            }
          }
          if (!flow.label) push('DFD: поток без подписи', flow.line);
        }
        for (const node of new Set(nodes.values())) {
          if (node.flows === 0)
            push(`DFD: узел «${node.name}» изолирован (нет потоков)`, node.line);
        }
        i = end;
      }
      finishDiagCap(cap, out, 'SA-STR-049', topRange());
      return out;
    },
  },
  {
    // F-33.3: таблицы истинности/решений бизнес-правил — markdown-таблицы под
    // заголовками «Таблица истинности/решений», «decision table»: колонка
    // результата обязательна, пустые ячейки и одинаковые условия с разным
    // результатом — противоречие.
    id: 'SA-STR-050',
    title: 'Таблица решений: пустые ячейки или противоречивые строки',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-050', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      const docEnd = doc.collectionEndLine ?? lines.length;
      const normCell = (s: string): string =>
        s.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
      for (const h of doc.headings) {
        if (h.depth < 2) continue;
        if (
          !/(таблиц[аеуыи]*\s+(?:истинност|решени)|decision\s+table|бизнес-правил)/i.test(h.text)
        ) {
          continue;
        }
        const next = doc.headings.find((x) => x.line > h.line && x.depth <= h.depth);
        const endLine = Math.min(next ? next.line - 1 : docEnd, docEnd);
        let idx = h.line;
        while (idx < endLine) {
          if (!(lines[idx] ?? '').trim().startsWith('|')) {
            idx++;
            continue;
          }
          const tableStart = idx + 1;
          const rows: { line: number; cells: string[] }[] = [];
          while (idx < endLine && (lines[idx] ?? '').trim().startsWith('|')) {
            rows.push({ line: idx + 1, cells: parseTableCells(lines[idx] ?? '') });
            idx++;
          }
          if (rows.length < 2) {
            push('Таблица решений: нет строк данных', tableStart);
            continue;
          }
          const header = rows[0]?.cells ?? [];
          const dataRows = rows.slice(1).filter((r) => !isTableSeparator(r.cells));
          if (header.length < 3) {
            push('Таблица решений: нужны минимум колонка условий и колонка результата', tableStart);
            continue;
          }
          const outcomeIdx = header.findIndex((c) =>
            /^(?:результат|outcome|решение|action|итог)$/i.test(c.trim()),
          );
          if (outcomeIdx < 0) {
            push('Таблица решений: нет колонки результата (Результат/Outcome)', tableStart);
            continue;
          }
          if (dataRows.length === 0) {
            push('Таблица решений: нет строк данных', tableStart);
            continue;
          }
          const byConditions = new Map<string, { outcome: string; line: number }>();
          for (const row of dataRows) {
            const conditionCells = row.cells
              .map((c, i) => (i === outcomeIdx ? '' : normCell(c)))
              .filter((_, i) => i !== outcomeIdx);
            const outcome = normCell(row.cells[outcomeIdx] ?? '');
            if (row.cells.some((c) => c.trim() === '')) {
              push('Таблица решений: пустые ячейки в строке', row.line);
              continue;
            }
            const key = conditionCells.join('|');
            const prev = byConditions.get(key);
            if (prev && prev.outcome !== outcome) {
              push(
                `Таблица решений: одинаковые условия дают разный результат (строки ${prev.line} и ${row.line})`,
                row.line,
              );
            } else if (!prev) {
              byConditions.set(key, { outcome, line: row.line });
            }
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-050', topRange());
      return out;
    },
  },
  {
    // F-33.3: полнота сценариев по аспектам (opt-in: requirements.requireScenarioAspects).
    // Сценарий = раздел «Сценарий/Scenario» в US/UC-документе; проверяются группы
    // границ, авторизации, конкурентности, предусловий (Given) и постусловий (Then).
    id: 'SA-STR-051',
    title: 'Сценарий без аспектов: границы/авторизация/конкурентность/пред- и постусловия',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.requirements?.requireScenarioAspects) return [];
      const type = doc.frontmatter?.type;
      const id = doc.frontmatter?.id;
      const isScenarioDoc =
        type === 'user-story' || type === 'use-case' || /^(?:US|UC)-/.test(id ?? '');
      if (!isScenarioDoc) return [];
      const aspects: { label: string; re: RegExp }[] = [
        {
          label: 'границы',
          re: /границ|граничн|boundary|edge case|минимум|максимум|пуст\w*\s+значени|null|0\s+элемент/i,
        },
        {
          label: 'авторизация',
          re: /авториз|аутентиф|прав\w*\s+доступ|роль польз|permission|unauthor|forbidden|401|403/i,
        },
        {
          label: 'конкурентность',
          re: /конкурент|параллельн|одновременн|race condition|concurren|блокировк\w*\s+запис/i,
        },
        {
          label: 'предусловия',
          re: /предуслови|precondition|\bGiven\b|допустим,\s|исходн\w+\s+состояни/i,
        },
        {
          label: 'постусловия',
          re: /постуслови|postcondition|\bThen\b|тогда\s|результат\w*\s+должен/i,
        },
      ];
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const lines = doc.source.split('\n');
      const docEnd = doc.collectionEndLine ?? lines.length;
      for (const h of doc.headings) {
        if (!/^(?:сценари|scenario)/i.test(h.text.trim())) continue;
        const next = doc.headings.find((x) => x.line > h.line && x.depth <= h.depth);
        const endLine = Math.min(next ? next.line - 1 : docEnd, docEnd);
        const text = lines.slice(h.line, endLine).join('\n');
        const missing = aspects.filter((a) => !a.re.test(text)).map((a) => a.label);
        if (missing.length === 0) continue;
        const title = h.text.trim();
        countCapped(cap, out, () =>
          diag(
            'SA-STR-051',
            `Сценарий «${title}» не покрывает аспекты: ${missing.join(', ')}`,
            lineRange(h.line),
          ),
        );
      }
      finishDiagCap(cap, out, 'SA-STR-051', topRange());
      return out;
    },
  },
  {
    // F-34.2: UML sequenceDiagram (Mermaid) — участники объявлены явно
    // (participant/actor/create), тогда концы сообщений обязаны быть объявлены;
    // дубли участников, сообщения без подписи и незакрытые блоки loop/alt/opt/par.
    // Без явных объявлений Mermaid-участники неявны — висячими они не считаются.
    id: 'SA-STR-052',
    title: 'UML sequence: висячий участник, дубль участника или незакрытый блок',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-052', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      const ARROWS = [
        '<<-->>',
        '<<-->',
        '<<->>',
        '-->>',
        '->>',
        '--x',
        '--)',
        '->',
        '--',
        '-x',
        '-)',
      ];
      const tokenSrc = '[A-Za-zА-Яа-яЁё_][\\wА-Яа-яЁё.]*';
      const arrowSrc = ARROWS.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      const msgRe2 = new RegExp(
        `^(${tokenSrc})\\s*(?:${arrowSrc})\\s*([+\\-]?${tokenSrc})\\s*(?::\\s*(.*))?$`,
      );
      const declRe = new RegExp(
        `^\\s*(?:create\\s+)?(?:participant|actor)\\s+(${tokenSrc})(?:\\s+as\\s+.+)?$`,
        'i',
      );
      const blockOpenRe = /^\s*(loop|alt|opt|par|rect|box)\b/i;
      const knownLineRe =
        /^\s*(%%|note\b|link\b|links\b|properties\b|details\b|activate\b|deactivate\b|destroy\b|create\b|box\b|rect\b|autonumber\b|title\b|end\b|else\b|opt\b|alt\b|loop\b|par\b|sequencediagram\b)/i;
      for (let i = 0; i < lines.length; i++) {
        if (!/^\s*```mermaid\s*$/i.test(lines[i] ?? '')) continue;
        const headerIdx = i + 1;
        if (!/^\s*sequenceDiagram\b/i.test(lines[headerIdx] ?? '')) continue;
        let end = headerIdx + 1;
        while (end < lines.length && !/^\s*```\s*$/.test(lines[end] ?? '')) end++;
        const declared = new Map<string, number>();
        const messages: { from: string; to: string; label: string; line: number }[] = [];
        let openBlocks = 0;
        let firstBlockLine = 0;
        for (let j = headerIdx + 1; j < end; j++) {
          const lineNo = j + 1;
          const text = (lines[j] ?? '').trim();
          if (!text || text.startsWith('%%')) continue;
          const decl = declRe.exec(text);
          if (decl?.[1]) {
            const name = decl[1];
            const key = name.toLowerCase();
            if (declared.has(key)) {
              push(`UML: дублируется участник «${name}»`, lineNo);
            } else {
              declared.set(key, lineNo);
            }
            continue;
          }
          if (blockOpenRe.test(text)) {
            if (openBlocks === 0) firstBlockLine = lineNo;
            openBlocks++;
            continue;
          }
          if (/^end\b/i.test(text)) {
            openBlocks = Math.max(0, openBlocks - 1);
            continue;
          }
          const msg = msgRe2.exec(text);
          if (msg?.[1] && msg?.[2]) {
            messages.push({
              from: msg[1],
              to: msg[2].replace(/^[+-]/, ''),
              label: (msg[3] ?? '').trim(),
              line: lineNo,
            });
            continue;
          }
          if (knownLineRe.test(text)) continue;
          push(`UML: нераспознанная строка sequenceDiagram «${text.slice(0, 60)}»`, lineNo);
        }
        if (openBlocks > 0) {
          push(
            'UML: незакрытый блок (loop/alt/opt/par/rect/box без end)',
            firstBlockLine || headerIdx + 1,
          );
        }
        if (declared.size > 0) {
          for (const msg of messages) {
            for (const endpoint of [msg.from, msg.to]) {
              if (!declared.has(endpoint.toLowerCase())) {
                push(`UML: участник «${endpoint}» в сообщении не объявлен`, msg.line);
              }
            }
            if (!msg.label) push('UML: сообщение без подписи', msg.line);
          }
        }
        i = end;
      }
      finishDiagCap(cap, out, 'SA-STR-052', topRange());
      return out;
    },
  },
  {
    // F-34.2: UML classDiagram (Mermaid) — классы объявлены явно (class/блок/одиночный
    // токен): концы связей обязаны быть объявлены, члены класса не дублируются,
    // блок класса закрыт. Без явных объявлений классы связей неявны (валидный Mermaid).
    id: 'SA-STR-053',
    title: 'UML class: висячий класс в связи, дубль члена или незакрытый блок',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const out: Diagnostic[] = [];
      const cap = diagCap(config);
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-053', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      const tokenSrc = '[A-Za-zА-Яа-яЁё_][\\wА-Яа-яЁё.]*';
      const arrows = ['<|--', '--|>', '*--', '--*', 'o--', '--o', '<--', '-->', '..>', '..', '--'];
      const arrowSrc = arrows.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      for (let i = 0; i < lines.length; i++) {
        const fence = /^\s*```(mermaid|classdiagram)\s*$/i.exec(lines[i] ?? '');
        if (!fence) continue;
        const lang = (fence[1] ?? '').toLowerCase();
        let bodyStart = i + 1;
        if (lang === 'mermaid') {
          if (!/^\s*classDiagram\b/i.test(lines[bodyStart] ?? '')) continue;
          bodyStart++;
        }
        let end = bodyStart;
        while (end < lines.length && !/^\s*```\s*$/.test(lines[end] ?? '')) end++;
        const declared = new Map<string, number>();
        const membersByClass = new Map<string, Map<string, number>>();
        const relations: { from: string; to: string; line: number }[] = [];
        let openClass: string | undefined;
        let openClassLine = 0;
        let namespaceDepth = 0;
        const declareClass = (name: string, lineNo: number): void => {
          const key = name.toLowerCase();
          if (!declared.has(key)) declared.set(key, lineNo);
          if (!membersByClass.has(key)) membersByClass.set(key, new Map());
        };
        for (let j = bodyStart; j < end; j++) {
          const lineNo = j + 1;
          const text = (lines[j] ?? '').trim();
          if (!text || text.startsWith('%%')) continue;
          if (openClass) {
            if (text === '}') {
              openClass = undefined;
              continue;
            }
            if (text.startsWith('<<')) continue;
            const stripped = text
              .replace(/^[-+*#~]\s*/, '')
              .replace(/\$.*$/, '')
              .trim();
            const parenIdx = stripped.indexOf('(');
            const head = (parenIdx >= 0 ? stripped.slice(0, parenIdx) : stripped).trim();
            const nameTok = head.split(/\s+/).filter(Boolean).at(-1) ?? '';
            const member = nameTok.replace(/[*\s]+$/g, '');
            if (member) {
              const members = membersByClass.get(openClass.toLowerCase());
              if (members?.has(member.toLowerCase())) {
                push(`UML class: дублируется член ${openClass}.${member}`, lineNo);
              } else {
                members?.set(member.toLowerCase(), lineNo);
              }
            }
            continue;
          }
          if (/^namespace\b/i.test(text)) {
            if (text.includes('{')) namespaceDepth++;
            continue;
          }
          if (text === '}' && namespaceDepth > 0) {
            namespaceDepth--;
            continue;
          }
          const blockOpen = new RegExp(
            `^(?:class\\s+)?(${tokenSrc})(?:\\s*<<[^>]*>>)?\\s*\\{$`,
            'i',
          ).exec(text);
          if (blockOpen?.[1]) {
            openClass = blockOpen[1];
            openClassLine = lineNo;
            declareClass(openClass, lineNo);
            continue;
          }
          const classDecl = new RegExp(`^class\\s+(${tokenSrc})\\b`, 'i').exec(text);
          if (classDecl?.[1]) {
            declareClass(classDecl[1], lineNo);
            continue;
          }
          const relRe = new RegExp(
            `^(${tokenSrc})\\s+(?:"[^"]*"\\s+)?(?:${arrowSrc})\\s+(?:"[^"]*"\\s+)?(${tokenSrc})(?:\\s*:\\s*.*)?$`,
          );
          const rel = relRe.exec(text);
          if (rel?.[1] && rel?.[2]) {
            relations.push({ from: rel[1], to: rel[2], line: lineNo });
            continue;
          }
          if (new RegExp(`^${tokenSrc}$`).test(text)) {
            declareClass(text, lineNo);
            continue;
          }
          if (/^(classdef|cssclass|click|style|direction|<<)/i.test(text)) {
            continue;
          }
          push(`UML class: нераспознанная строка classDiagram «${text.slice(0, 60)}»`, lineNo);
        }
        if (openClass) {
          push(`UML class: незакрытый блок класса ${openClass}`, openClassLine);
        }
        if (declared.size > 0) {
          for (const rel of relations) {
            for (const endpoint of [rel.from, rel.to]) {
              if (!declared.has(endpoint.toLowerCase())) {
                push(`UML class: класс «${endpoint}» в связи не объявлен`, rel.line);
              }
            }
          }
        }
        i = end;
      }
      finishDiagCap(cap, out, 'SA-STR-053', topRange());
      return out;
    },
  },
];

export {
  DE_VAGUE_WORDS,
  EN_VAGUE_WORDS,
  FR_VAGUE_WORDS,
  RU_STEM_BY_WORD,
  RU_VAGUE_WORDS,
} from './dictionaries.js';

export function listRuleDefinitions(): { id: string; title: string; defaultSeverity: Severity }[] {
  return RULES.map((r) => ({ id: r.id, title: r.title, defaultSeverity: r.defaultSeverity }));
}

function customRuleDiagnostics(rule: CustomRuleConfig, ctx: RuleContext): Diagnostic[] {
  const { doc } = ctx;
  if (rule.kind === 'required-heading') {
    return hasHeading(doc, new RegExp(rule.pattern, 'iu'))
      ? []
      : [diag(rule.id, rule.message, topRange(), rule.severity)];
  }
  // F-31.5: обязательное frontmatter-поле (реквизит доменного/регуляторного профиля).
  if (rule.kind === 'required-field') {
    const value = rule.field ? doc.frontmatter?.[rule.field] : undefined;
    const present =
      value !== undefined && value !== null && !(typeof value === 'string' && value.trim() === '');
    return present
      ? []
      : [
          diag(
            rule.id,
            rule.message.replaceAll('{field}', rule.field ?? ''),
            topRange(),
            rule.severity,
          ),
        ];
  }
  // F-31.2: согласованность валют/лимитов одного параметра в документе:
  // не более одной валюты на денежную сумму, не более одного значения у поименованного лимита.
  if (rule.kind === 'money-consistency') {
    const out: Diagnostic[] = [];
    const moneyRe =
      /(?<![A-Za-zА-Яа-яЁё0-9])(\d{1,3}(?:[ \u00A0\u202F]\d{3})+|\d+)(?:[.,](\d+))?\s*(₽|руб(?:лей|ля|ль)?|RUB|\$|USD|€|EUR)/giu;
    const seenCurrencies = new Set<string>();
    for (const segment of doc.segments) {
      const text = protectEarsDots(segment.text);
      for (const m of text.matchAll(moneyRe)) {
        const cur = (m[3] ?? '')
          .toLowerCase()
          .replace(/^[₽$€]/, (c) => ({ '₽': 'rub', $: 'usd', '€': 'eur' })[c] ?? c);
        const canonical = /^руб/.test(cur) ? 'rub' : cur;
        seenCurrencies.add(canonical);
      }
    }
    if (seenCurrencies.size > 1) {
      out.push(
        diag(
          rule.id,
          rule.message.replaceAll('{currencies}', [...seenCurrencies].sort().join(', ')),
          topRange(),
          rule.severity,
        ),
      );
    }
    const limitRe =
      /лимит\w*\s+(?:на\s+)?([а-яёa-z_ ]{3,40}?)\s*(?:составляет|равен|равно|не\s+более|не\s+превышает|=|:)\s*(\d{1,3}(?:[ \u00A0\u202F]\d{3})+|\d+(?:[.,]\d+)?)/giu;
    const byLimit = new Map<string, { value: string; line: number }>();
    for (const segment of doc.segments) {
      const text = protectEarsDots(segment.text);
      for (const m of text.matchAll(limitRe)) {
        const key = (m[1] ?? '').trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
        const value = (m[2] ?? '').replaceAll(/[ \u00A0\u202F]/g, '');
        const prev = byLimit.get(key);
        if (prev && prev.value !== value) {
          out.push(
            diag(
              rule.id,
              `Противоречие лимита «${key}»: ${prev.value} и ${value} в одном документе`,
              locateInSegment(segment, m.index ?? 0, m[0].length),
              rule.severity,
            ),
          );
        } else if (!prev) {
          byLimit.set(key, { value, line: segment.range.start.line });
        }
      }
    }
    return out;
  }
  // F-31.5: порядок обязательных разделов — regex-ы через `>` (или `|`), в этом порядке.
  if (rule.kind === 'section-order') {
    const parts = rule.pattern
      .split('>')
      .map((p) => p.trim())
      .filter(Boolean);
    const orderedParts =
      parts.length >= 2
        ? parts
        : rule.pattern
            .split('|')
            .map((p) => p.trim())
            .filter(Boolean);
    const found: { idx: number; line: number; pattern: string }[] = [];
    let missing: string | undefined;
    for (const part of orderedParts) {
      let re: RegExp;
      try {
        re = new RegExp(part, 'iu');
      } catch {
        missing = part;
        break;
      }
      const heading = doc.headings.find((h) => re.test(h.text));
      if (!heading) {
        missing = part;
        break;
      }
      found.push({ idx: found.length, line: heading.line, pattern: part });
    }
    if (missing !== undefined) {
      return [
        diag(
          rule.id,
          rule.message.replaceAll('{section}', missing).replaceAll('{order}', rule.pattern),
          topRange(),
          rule.severity,
        ),
      ];
    }
    for (let i = 1; i < found.length; i++) {
      if ((found[i]?.line ?? 0) < (found[i - 1]?.line ?? 0)) {
        return [
          diag(
            rule.id,
            rule.message
              .replaceAll('{section}', found[i]?.pattern ?? '')
              .replaceAll('{order}', rule.pattern),
            topRange(),
            rule.severity,
          ),
        ];
      }
    }
    return [];
  }
  // F-31.5: обязательный раздел с непустым содержимым (не только заголовок).
  if (rule.kind === 'required-section') {
    const re = new RegExp(rule.pattern, 'iu');
    const heading = doc.headings.find((h) => re.test(h.text));
    if (!heading) {
      return [diag(rule.id, rule.message, topRange(), rule.severity)];
    }
    const lines = doc.source.split('\n');
    const next = doc.headings.find((h) => h.depth <= heading.depth && h.line > heading.line);
    const toLine = Math.min(
      next ? next.line - 1 : lines.length,
      doc.collectionEndLine ?? lines.length,
    );
    const body = lines.slice(heading.line, toLine).join('\n').trim();
    return body ? [] : [diag(rule.id, rule.message, heading.range, rule.severity)];
  }
  const out: Diagnostic[] = [];
  const cap = diagCap(ctx.config);
  for (const segment of doc.segments) {
    const re = new RegExp(rule.pattern, 'giu');
    let m = re.exec(segment.text);
    while (m !== null) {
      const found = m;
      countCapped(cap, out, () =>
        diag(
          rule.id,
          rule.message.replaceAll('{match}', found[0]),
          locateInSegment(segment, found.index, found[0].length),
          rule.severity,
        ),
      );
      m = re.exec(segment.text);
    }
  }
  finishDiagCap(cap, out, rule.id, topRange());
  return out;
}

export function runStructuralRules(ctx: RuleContext): Diagnostic[] {
  const disableList = ctx.doc.frontmatter?.lint?.disable ?? [];
  const knownIds = new Set<string>([
    ...RULES.map((r) => r.id),
    ...SEMANTIC_RULES.map((r) => r.id),
    ...ctx.config.customRules.map((r) => r.id),
  ]);
  // Неизвестный ID в per-document lint.disable — ошибка файла, а не молчаливый
  // игнор (P2-19.2): опечатка в disable иначе создаёт иллюзию отключённого правила.
  const unknownDisable = disableList.filter((id) => !knownIds.has(id));
  const disabled = new Set(disableList.filter((id) => knownIds.has(id)));
  const out: Diagnostic[] = unknownDisable.map((id) =>
    diag('SA-STR-013', `Неизвестный ID правила в lint.disable: ${id}`, topRange()),
  );
  for (const rule of RULES) {
    if (disabled.has(rule.id)) continue;
    if (
      rule.types &&
      !(ctx.doc.frontmatter?.type && rule.types.includes(ctx.doc.frontmatter.type))
    ) {
      continue;
    }
    const override = ctx.config.rules[rule.id];
    if (override === 'off') continue;
    const diags = rule.check(ctx).map((d) => ({
      ...d,
      severity: override ?? d.severity,
    }));
    out.push(...diags);
  }
  for (const rule of ctx.config.customRules) {
    if (disabled.has(rule.id)) continue;
    if (rule.types && !rule.types.some((t) => t === ctx.doc.frontmatter?.type)) {
      continue;
    }
    const override = ctx.config.rules[rule.id];
    if (override === 'off') continue;
    out.push(
      ...customRuleDiagnostics(rule, ctx).map((d) => ({
        ...d,
        severity: override ?? d.severity,
      })),
    );
  }
  return out;
}
