import { type CustomRuleConfig, expressionRuleMatches } from '../config/index.js';
import {
  buildRequirementGraph,
  findGraphCycles,
  type GraphRelation,
  type RequirementGraph,
} from '../graph/index.js';
import { baseId, collectDeclaredIds, idTokenRegex } from '../ids/index.js';
import { locateInSegment, topRange } from '../parser/index.js';
import { SEMANTIC_RULES } from '../semantic/prompts.js';
import type { Diagnostic, Severity } from '../types/index.js';
import {
  countCapped,
  diag,
  diagCap,
  finishDiagCap,
  type RuleContext,
  type RuleDef,
  registerRuleRegistry,
} from './context.js';
import moneyData from './data/money-currencies.json';
import { ADVANCED_RULES } from './families/advanced.js';
import { BASIC_RULES } from './families/basic.js';
import { CLARITY_RULES } from './families/clarity.js';
import { NUMERIC_RULES } from './families/numeric.js';
import { STRUCTURE_RULES } from './families/structure.js';
import { escapeRegExp, hasHeading, protectEarsDots } from './helpers.js';
import { convertValue, UNIT_SRC } from './units.js';

// P2-117.1: валютные словари и лимитные термины — данные, не код ядра.
const MONEY_UNIT_SRC = [
  ...moneyData.currencySymbols.map(escapeRegExp),
  moneyData.rubWord,
  ...moneyData.currencyCodes,
].join('|');
const MONEY_RE = new RegExp(
  `(?<![A-Za-zА-Яа-яЁё0-9])(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,](\\d+))?\\s*(${MONEY_UNIT_SRC})`,
  'giu',
);
const EXCHANGE_CONTEXT_RE = new RegExp(moneyData.exchangeContext, 'iu');
const LIMIT_RE = new RegExp(
  `(?:${moneyData.limitNouns.join('|')})\\s+(?:${moneyData.limitPrepositions.join('|')})?([а-яёa-z_ ]{0,40}?)\\s*(?:${moneyData.limitVerbs.join('|')}|=|:)\\s*(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+(?:[.,]\\d+)?)`,
  'giu',
);

export type { RuleContext, RuleDef } from './context.js';
export {
  cachedRegExp,
  dedupIndexOf,
  dedupMatchesOf,
  dedupWordsOf,
  hasBusinessGoal,
  indexDocCount,
  isMeasurableAcItem,
  regexCacheSize,
} from './helpers.js';
export type { PosAdapter } from './lexicon.js';
export {
  cachedPosAdapter,
  type LoadedPosAdapter,
  loadPosAdapter,
  type PosAdapterName,
} from './pos-adapter.js';

// P2-70.3/P2-71: единый реестр правил по семействам; порядок сохранён identically исходному.
const ALL_FAMILY_RULES = [
  ...BASIC_RULES,
  ...CLARITY_RULES,
  ...STRUCTURE_RULES,
  ...ADVANCED_RULES,
  ...NUMERIC_RULES,
];
const BY_ID = new Map<string, RuleDef>();
for (const rule of ALL_FAMILY_RULES) {
  if (BY_ID.has(rule.id)) throw new Error(`Дубликат правила ${rule.id} в семействах RULES`);
  BY_ID.set(rule.id, rule);
}
const used = new Set<string>();
function pickRule(id: string): RuleDef {
  const rule = BY_ID.get(id);
  if (!rule) throw new Error(`Правило ${id} отсутствует в семействах RULES`);
  used.add(id);
  return rule;
}
export const RULES: RuleDef[] = [
  pickRule('SA-STR-001'),
  pickRule('SA-STR-002'),
  pickRule('SA-STR-003'),
  pickRule('SA-STR-004'),
  pickRule('SA-STR-005'),
  pickRule('SA-STR-006'),
  pickRule('SA-STR-007'),
  pickRule('SA-STR-008'),
  pickRule('SA-STR-009'),
  pickRule('SA-STR-010'),
  pickRule('SA-STR-011'),
  pickRule('SA-STR-012'),
  pickRule('SA-STR-013'),
  pickRule('SA-STR-014'),
  pickRule('SA-STR-015'),
  pickRule('SA-STR-016'),
  pickRule('SA-STR-017'),
  pickRule('SA-STR-018'),
  pickRule('SA-STR-019'),
  pickRule('SA-STR-020'),
  pickRule('SA-STR-021'),
  pickRule('SA-STR-022'),
  pickRule('SA-STR-023'),
  pickRule('SA-STR-026'),
  pickRule('SA-STR-027'),
  pickRule('SA-STR-024'),
  pickRule('SA-STR-025'),
  pickRule('SA-STR-028'),
  pickRule('SA-STR-029'),
  pickRule('SA-STR-030'),
  pickRule('SA-STR-031'),
  pickRule('SA-STR-032'),
  pickRule('SA-STR-033'),
  pickRule('SA-STR-034'),
  pickRule('SA-STR-035'),
  pickRule('SA-STR-036'),
  pickRule('SA-STR-037'),
  pickRule('SA-STR-038'),
  pickRule('SA-STR-039'),
  pickRule('SA-STR-040'),
  pickRule('SA-STR-041'),
  pickRule('SA-STR-042'),
  pickRule('SA-STR-043'),
  pickRule('SA-STR-044'),
  pickRule('SA-STR-048'),
  pickRule('SA-STR-045'),
  pickRule('SA-STR-046'),
  pickRule('SA-STR-047'),
  pickRule('SA-STR-049'),
  pickRule('SA-STR-050'),
  pickRule('SA-STR-051'),
  pickRule('SA-STR-052'),
  pickRule('SA-STR-053'),
  pickRule('SA-STR-054'),
  pickRule('SA-STR-055'),
  pickRule('SA-STR-056'),
  pickRule('SA-STR-057'),
  pickRule('SA-STR-058'),
  pickRule('SA-STR-059'),
];
if (used.size !== ALL_FAMILY_RULES.length) {
  const missing = ALL_FAMILY_RULES.filter((r) => !used.has(r.id)).map((r) => r.id);
  throw new Error(`Правила из семейств не включены в RULES: ${missing.join(', ')}`);
}
registerRuleRegistry(RULES);

export {
  type CompoundUnit,
  type CompoundUnitIssue,
  compoundUnitIssues,
  parseCompoundUnit,
} from './compound-units.js';
export {
  DE_VAGUE_WORDS,
  EN_VAGUE_WORDS,
  ES_VAGUE_WORDS,
  FR_VAGUE_WORDS,
  PL_VAGUE_WORDS,
  PT_VAGUE_WORDS,
  RU_STEM_BY_WORD,
  RU_VAGUE_WORDS,
  UK_VAGUE_WORDS,
} from './dictionaries.js';

export function listRuleDefinitions(): { id: string; title: string; defaultSeverity: Severity }[] {
  return RULES.map((r) => ({ id: r.id, title: r.title, defaultSeverity: r.defaultSeverity }));
}

const GRAPH_CACHE = new WeakMap<object, RequirementGraph>();

function graphOf(ctx: RuleContext): RequirementGraph {
  const cached = GRAPH_CACHE.get(ctx.index);
  if (cached) return cached;
  const docs = new Set([...ctx.index.values()].flat());
  docs.add(ctx.doc);
  const graph = buildRequirementGraph([...docs]);
  GRAPH_CACHE.set(ctx.index, graph);
  return graph;
}

/**
 * F-41.1/F-41.2: декларативные политики поверх графа воркспейса.
 * cross-doc: каждый выбранный узел (declared ID по `pattern`, либо все при пустом
 * pattern/`types`) обязан иметь min..max связей `relation` (по умолчанию ≥1) в
 * направлении `direction` на цели по `targetPattern`; непустой frontmatter-`field`
 * (например, владелец NFR) засчитывается выполненной связью.
 * graph-policy: запрет циклов `relation` (`forbidCycles`, по умолчанию true) и
 * опциональные границы числа связей на узел.
 */
function crossDocDiagnostics(rule: CustomRuleConfig, ctx: RuleContext): Diagnostic[] {
  const { doc } = ctx;
  const graph = graphOf(ctx);
  const sourceRe = rule.pattern ? new RegExp(rule.pattern, 'u') : undefined;
  const targetRe =
    rule.kind === 'cross-doc' ? new RegExp(rule.targetPattern ?? '', 'u') : undefined;
  const ownIds = [...new Set(collectDeclaredIds(doc).map(baseId))];
  const selected = ownIds.filter((id) => !sourceRe || sourceRe.test(id));
  if (selected.length === 0) return [];
  const relationOk = (rel: string): boolean => !rule.relation || rule.relation === rel;
  const countLinks = (id: string): number => {
    const seen = new Set<string>();
    for (const e of graph.edges) {
      if (!relationOk(e.relation)) continue;
      if (rule.direction === 'incoming') {
        if (e.to === id && (!targetRe || targetRe.test(e.from))) seen.add(e.from);
      } else if (e.from === id && (!targetRe || targetRe.test(e.to))) {
        seen.add(e.to);
      }
    }
    return seen.size;
  };
  const out: Diagnostic[] = [];
  const fill = (id: string, found: number, extra: Record<string, string> = {}): string =>
    rule.message
      .replaceAll('{id}', id)
      .replaceAll('{found}', String(found))
      .replaceAll('{min}', String(rule.minCount ?? (rule.kind === 'cross-doc' ? 1 : 0)))
      .replaceAll('{max}', rule.maxCount !== undefined ? String(rule.maxCount) : '')
      .replaceAll('{relation}', rule.relation ?? '*')
      .replaceAll('{targetPattern}', rule.targetPattern ?? '')
      .replaceAll('{pattern}', rule.pattern)
      .replaceAll('{cycle}', extra.cycle ?? '');
  const fieldValue = rule.field ? doc.frontmatter?.[rule.field] : undefined;
  const fieldSatisfies =
    rule.kind === 'cross-doc' &&
    fieldValue !== undefined &&
    fieldValue !== null &&
    !(typeof fieldValue === 'string' && fieldValue.trim() === '');
  for (const id of selected) {
    const found = countLinks(id);
    const min = rule.minCount ?? (rule.kind === 'cross-doc' ? 1 : 0);
    if (!fieldSatisfies && found < min) {
      out.push(diag(rule.id, fill(id, found), topRange(), rule.severity));
    } else if (rule.maxCount !== undefined && found > rule.maxCount) {
      out.push(diag(rule.id, fill(id, found), topRange(), rule.severity));
    }
  }
  if (rule.kind === 'graph-policy' && rule.forbidCycles !== false) {
    const cycles = findGraphCycles(
      graph,
      rule.relation ? [rule.relation as GraphRelation] : undefined,
    );
    for (const cycle of cycles) {
      if (!cycle.some((n) => selected.includes(n))) continue;
      out.push(
        diag(
          rule.id,
          fill(selected[0] ?? '', 0, { cycle: cycle.join(' → ') }),
          topRange(),
          rule.severity,
        ),
      );
    }
  }
  return out;
}

function customRuleDiagnostics(rule: CustomRuleConfig, ctx: RuleContext): Diagnostic[] {
  const { doc } = ctx;
  // F-49.1: доменная адресация — правило исполняется только на подходящих документах.
  if (rule.whenPattern && !new RegExp(rule.whenPattern, 'iu').test(doc.source)) return [];
  if (rule.kind === 'required-tokens') {
    const tokens = rule.tokens ?? [];
    const missing = tokens.filter((t) => !new RegExp(t, 'iu').test(doc.source));
    return missing.length === 0
      ? []
      : [
          diag(
            rule.id,
            rule.message
              .replaceAll('{missing}', missing.join(', '))
              .replaceAll('{pattern}', rule.pattern),
            topRange(),
            rule.severity,
          ),
        ];
  }
  if (rule.kind === 'required-heading') {
    return hasHeading(doc, new RegExp(rule.pattern, 'iu'))
      ? []
      : [diag(rule.id, rule.message, topRange(), rule.severity)];
  }
  // F-80.1: mini-expression по frontmatter/датам — без regex, без eval.
  if (rule.kind === 'expression') {
    return expressionRuleMatches(doc, rule.pattern, ctx.now)
      ? [
          diag(
            rule.id,
            rule.message.replaceAll('{match}', rule.pattern).replaceAll('{pattern}', rule.pattern),
            topRange(),
            rule.severity,
          ),
        ]
      : [];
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
  // F-31.2/P2-111: согласованность валют/лимитов одного параметра в документе:
  // не более одной валюты на денежную сумму, не более одного значения у поименованного лимита.
  // Валюты расширены (GBP/CNY/JPY/KZT…), суммы в контексте обмена/конвертации
  // («100 USD → 9000 ₽») мультивалютностью не считаются; сама мультивалютность —
  // info-диагностика, противоречия лимитов — на severity правила.
  if (rule.kind === 'money-consistency') {
    const out: Diagnostic[] = [];
    const seenCurrencies = new Set<string>();
    for (const segment of doc.segments) {
      const text = protectEarsDots(segment.text);
      for (const m of text.matchAll(MONEY_RE)) {
        // P2-111.2: сумма в обменном контексте (окно ±60 символов) — легитимная
        // пара конвертации, в набор валют документа не входит.
        const from = Math.max(0, (m.index ?? 0) - 60);
        const window = text.slice(from, (m.index ?? 0) + m[0].length + 60);
        if (EXCHANGE_CONTEXT_RE.test(window)) continue;
        const cur = (m[3] ?? '').toLowerCase();
        // ¥ сам по себе неоднозначен (CNY/JPY) — честно помечаем обе возможности;
        // буквенные коды CNY/JPY различаются.
        const canonical = /^руб/.test(cur)
          ? 'rub'
          : ((moneyData.canonicalBySymbol as Record<string, string>)[cur] ?? cur);
        seenCurrencies.add(canonical);
      }
    }
    if (seenCurrencies.size > 1) {
      out.push(
        diag(
          rule.id,
          rule.message.replaceAll('{currencies}', [...seenCurrencies].sort().join(', ')),
          topRange(),
          'info',
        ),
      );
    }
    // P2-111.1: лимиты не только RU — EN limit / FR limite / DE Limit (+ «on/of/de»),
    // соединители «is/equals/at most/no more than» рядом с русскими.
    const byLimit = new Map<string, { value: string; line: number }>();
    for (const segment of doc.segments) {
      const text = protectEarsDots(segment.text);
      for (const m of text.matchAll(LIMIT_RE)) {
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
  // P2-95: формат обязательного/присутствующего поля frontmatter.
  if (rule.kind === 'field-pattern') {
    const value = rule.field ? doc.frontmatter?.[rule.field] : undefined;
    const text = value === undefined || value === null ? '' : String(value);
    const re = new RegExp(rule.pattern, 'u');
    return text && re.test(text)
      ? []
      : [
          diag(
            rule.id,
            rule.message
              .replaceAll('{field}', rule.field ?? '')
              .replaceAll('{pattern}', rule.pattern),
            topRange(),
            rule.severity,
          ),
        ];
  }
  // P2-95/P1-63: числовое значение вне диапазона `min..max`, но только в единице
  // правила (поле unit обязательно): чужая размерность игнорируется, своя —
  // конвертируется в единицу правила (1500 мс при unit=с — это 1.5, а не 1500).
  if (rule.kind === 'value-range') {
    const m = /^(\d+(?:[.,]\d+)?)\.\.(\d+(?:[.,]\d+)?)$/.exec(rule.pattern.trim());
    if (!m?.[1] || !m[2]) {
      throw new Error(
        `Правило ${rule.id}: value-range требует диапазон «min..max», получено «${rule.pattern}»`,
      );
    }
    if (!rule.unit?.trim()) {
      throw new Error(
        `Правило ${rule.id}: kind=value-range требует поле unit (единицу измерения диапазона)`,
      );
    }
    const min = Number(m[1].replace(',', '.'));
    const max = Number(m[2].replace(',', '.'));
    const valueRe = new RegExp(
      `(?<![A-Za-zА-Яа-яЁё0-9])(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
      'giu',
    );
    const out: Diagnostic[] = [];
    for (const segment of doc.segments) {
      for (const hit of segment.text.matchAll(valueRe)) {
        const rawVal = Number((hit[1] ?? '').replace(',', '.'));
        // Чужая размерность (600 кг при диапазоне «под мс») — не это правило.
        const converted = convertValue(rawVal, hit[2] ?? '', rule.unit);
        if (converted === undefined) continue;
        if (converted < min || converted > max) {
          out.push(
            diag(
              rule.id,
              rule.message
                .replaceAll('{match}', hit[0])
                .replaceAll('{range}', `${m[1]}..${m[2]}`)
                .replaceAll('{unit}', rule.unit)
                .replaceAll('{value}', String(converted)),
              locateInSegment(segment, hit.index ?? 0, hit[0].length),
              rule.severity,
            ),
          );
        }
      }
    }
    return out;
  }
  // P2-95/P1-62: документ обязан объявить связь с целью по pattern в frontmatter.relations.
  // Упоминание ID в прозе связью по умолчанию НЕ считается (allowTextMentions=true — явный opt-in);
  // собственные объявленные ID (frontmatter id и ID в заголовках) целями никогда не бывают:
  // иначе документ самоудовлетворял required-relation собственным заголовком.
  if (rule.kind === 'required-relation') {
    const re = new RegExp(rule.pattern, 'u');
    const raw = doc.frontmatter?.relations;
    const ownId = typeof doc.frontmatter?.id === 'string' ? doc.frontmatter.id : undefined;
    const targets: string[] = [];
    if (Array.isArray(raw)) {
      for (const entry of raw) {
        if (typeof entry === 'string') {
          targets.push(entry.includes(':') ? (entry.split(':')[1] ?? '').trim() : entry.trim());
        } else if (entry && typeof entry === 'object') {
          const rec = entry as Record<string, unknown>;
          const explicit = rec.target ?? rec.id ?? rec.to;
          if (explicit !== undefined && explicit !== null && String(explicit)) {
            targets.push(String(explicit));
          } else {
            // P1-62: форма «метка связи — цель» одним объектом (`implements: FR-001`):
            // цель — строковое значение не мета-ключа. Раньше такая связь засчитывалась
            // лишь по совпадению через скан текста frontmatter.
            for (const [key, value] of Object.entries(rec)) {
              if (['relation', 'type', 'kind', 'mandatory', 'cardinality'].includes(key)) continue;
              if (typeof value === 'string' && value.trim()) targets.push(value.trim());
            }
          }
        }
      }
    }
    // Целью не может быть сам документ: связь «на себя» не засчитываем.
    const declaredTargets = targets.filter((t) => t !== ownId);
    const textTargets: string[] = [];
    if (rule.allowTextMentions === true) {
      // Opt-in: сканируем только сегменты прозы (frontmatter-блок туда не входит),
      // исключая собственные ID и все ID, объявленные в заголовках.
      const excluded = new Set<string>(ownId ? [ownId] : []);
      const idRe = idTokenRegex(ctx.config.ids.prefixes);
      for (const heading of doc.headings) {
        for (const m of heading.text.matchAll(idRe)) excluded.add(m[0]);
      }
      for (const segment of doc.segments) {
        for (const m of segment.text.matchAll(idRe)) {
          if (!excluded.has(m[0])) textTargets.push(m[0]);
        }
      }
    }
    return [...declaredTargets, ...textTargets].some((t) => re.test(t))
      ? []
      : [
          diag(
            rule.id,
            rule.message.replaceAll('{pattern}', rule.pattern),
            topRange(),
            rule.severity,
          ),
        ];
  }
  // F-41: кросс-документные кардинальности и graph-политики поверх индекса.
  if (rule.kind === 'cross-doc' || rule.kind === 'graph-policy') {
    return crossDocDiagnostics(rule, ctx);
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
  // P0-20: компиляция один раз на исполнение правила; matchAll продвигает lastIndex
  // и на пустых матчах (exec в цикле на пустом матче зацикливается). Пустые матчи
  // не засчитываем как вхождения: правило ищет текст, а не позиции между символами.
  const re = new RegExp(rule.pattern, 'giu');
  for (const segment of doc.segments) {
    for (const m of segment.text.matchAll(re)) {
      if (m[0] === '') continue;
      const found = m;
      countCapped(cap, out, () =>
        diag(
          rule.id,
          rule.message.replaceAll('{match}', found[0]),
          locateInSegment(segment, found.index, found[0].length),
          rule.severity,
        ),
      );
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
  // P1-61.2: эвристические правила (лексика/составность/пороги) в advisory-режиме
  // выдаются как info-рекомендации, если явный config.rules[id] не задан.
  const advisoryRules = new Set([
    'SA-STR-006',
    'SA-STR-018',
    'SA-STR-019',
    'SA-STR-028',
    'SA-STR-029',
    'SA-STR-030',
    'SA-STR-031',
    'SA-STR-032',
    'SA-STR-033',
  ]);
  const advisory = ctx.config.heuristics?.mode === 'advisory';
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
    const advice = advisory && advisoryRules.has(rule.id);
    const diags = rule.check(ctx).map((d) => ({
      ...d,
      severity: override ?? (advice ? ('info' as const) : d.severity),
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
