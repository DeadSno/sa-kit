import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CustomRuleConfig, SaKitConfig } from '../config/index.js';
import type { WorkspaceIndex } from '../ids/index.js';
import {
  baseId,
  extractReferences,
  findLineOfField,
  KNOWN_TYPES,
  patternForType,
} from '../ids/index.js';
import { locateInSegment, topRange } from '../parser/index.js';
import type { Diagnostic, ParsedDocument, Severity, SourceRange } from '../types/index.js';
import { EN_VAGUE_WORDS, RU_STEM_BY_WORD, RU_VAGUE_WORDS } from './dictionaries.js';

export interface RuleContext {
  doc: ParsedDocument;
  config: SaKitConfig;
  index: WorkspaceIndex;
}

export interface RuleDef {
  id: string;
  title: string;
  defaultSeverity: Severity;
  types?: string[];
  check: (ctx: RuleContext) => Diagnostic[];
}

function diag(ruleId: string, severity: Severity, message: string, range: SourceRange): Diagnostic {
  return { ruleId, severity, message, range, source: 'structural' };
}

function joinedText(doc: ParsedDocument): string {
  return doc.segments.map((s) => s.text).join(' ');
}

function hasHeading(doc: ParsedDocument, re: RegExp): boolean {
  return doc.headings.some((h) => re.test(h.text));
}

function sectionText(doc: ParsedDocument, headingRe: RegExp): string {
  const lines = doc.source.split('\n');
  const heading = doc.headings.find((h) => headingRe.test(h.text));
  if (!heading) return '';
  const next = doc.headings.find((h) => h.depth <= heading.depth && h.line > heading.line);
  const endLine = next ? next.line - 1 : lines.length;
  return lines.slice(heading.line, endLine).join('\n');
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

export const RULES: RuleDef[] = [
  {
    id: 'SA-STR-001',
    title: 'Требуется идентификатор (поле id во frontmatter)',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      doc.frontmatter?.id
        ? []
        : [
            diag(
              'SA-STR-001',
              'error',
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
          'error',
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
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const list = index.get(id) ?? [];
      if (list.length <= 1 || list[0] === doc) return [];
      const line = findLineOfField(doc.source, 'id');
      return [
        diag('SA-STR-003', 'error', `Дубликат ID ${id}: уже объявлен в ${list[0]?.path}`, {
          start: { line, column: 1 },
          end: { line, column: 1 },
        }),
      ];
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
            diag(
              'SA-STR-004',
              'error',
              `Не заполнено обязательное поле frontmatter "${field}"`,
              topRange(),
            ),
          );
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-005',
    title: 'Триада истории «роль → хочу → чтобы» (RU/EN)',
    defaultSeverity: 'warn',
    types: ['user-story'],
    check: ({ doc }) => {
      const text = joinedText(doc);
      const roleGoal = /(как|as)\s+[^.]{0,120}?(хочу|want)/iu.test(text);
      const benefit = /(чтобы|so that)/iu.test(text);
      if (roleGoal && benefit) return [];
      const missing = [
        !roleGoal ? '«Как …, я хочу …»' : null,
        !benefit ? '«чтобы …» (ценность)' : null,
      ]
        .filter(Boolean)
        .join(' и ');
      return [
        diag('SA-STR-005', 'warn', `Не найдена часть триады истории: ${missing}`, topRange()),
      ];
    },
  },
  {
    id: 'SA-STR-006',
    title: 'Слова-туманы (непроверяемые формулировки, словари RU/EN)',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const allow = new Set(config.dictionaries.allow.map((w) => w.toLowerCase()));
      const terms: { label: string; pattern: string }[] = [];
      const seenPatterns = new Set<string>();
      const pushTerm = (label: string, pattern: string): void => {
        if (allow.has(label) || seenPatterns.has(pattern)) return;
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
      for (const w of config.dictionaries.extra) pushTerm(w.toLowerCase(), escapeRegExp(w));
      const out: Diagnostic[] = [];
      absorb: for (const segment of doc.segments) {
        for (const term of terms) {
          const re = new RegExp(`${BOUNDARY_BEFORE}${term.pattern}${BOUNDARY_AFTER}`, 'giu');
          let m = re.exec(segment.text);
          while (m !== null) {
            if (allow.has(m[0].toLowerCase())) {
              m = re.exec(segment.text);
              continue;
            }
            out.push(
              diag(
                'SA-STR-006',
                'warn',
                `Слово-туман "${m[0]}": замените измеримым критерием`,
                locateInSegment(segment, m.index, m[0].length),
              ),
            );
            if (out.length >= 20) break absorb;
            m = re.exec(segment.text);
          }
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-007',
    title: 'Нет раздела критериев приёмки',
    defaultSeverity: 'error',
    check: ({ doc }) =>
      hasHeading(
        doc,
        /(критер|acceptance|условия приёмки|условия выполнения|definition of done|постуслов|postcondition)/i,
      )
        ? []
        : [
            diag(
              'SA-STR-007',
              'error',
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
      const section = sectionText(doc, /(критер|acceptance|постуслов|postcondition)/i);
      if (!section) return [];
      const items = section.split('\n').filter((l) => /^\s*([-*]|(\d+)\.)\s+/.test(l));
      return items.length > 0
        ? []
        : [
            diag(
              'SA-STR-008',
              'warn',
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
              'warn',
              'Не описан негативный сценарий: что происходит при ошибке или недопустимом вводе',
              topRange(),
            ),
          ];
    },
  },
  {
    id: 'SA-STR-010',
    title: 'Ссылка на несуществующее требование',
    defaultSeverity: 'error',
    check: ({ doc, index }) => {
      const own = doc.frontmatter?.id;
      return extractReferences(doc)
        .filter((ref) => /^(?:US|UC|FR|NFR)-/.test(baseId(ref.id)))
        .filter((ref) => baseId(ref.id) !== own && !index.has(baseId(ref.id)))
        .map((ref) =>
          diag('SA-STR-010', 'error', `Ссылка на отсутствующее требование ${ref.id}`, ref.range),
        );
    },
  },
  {
    id: 'SA-STR-011',
    title: 'Битая локальная ссылка в Markdown',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const out: Diagnostic[] = [];
      const docDir = dirname(resolve(doc.path));
      for (const link of doc.links) {
        const url = link.url.trim();
        if (!url || /^(https?:|mailto:|#|\/\/|data:)/i.test(url)) continue;
        const target = url.split('#')[0];
        if (!target) continue;
        const decoded = decodeURIComponent(target);
        if (!existsSync(join(docDir, decoded))) {
          out.push(
            diag('SA-STR-011', 'warn', `Локальный файл по ссылке не найден: ${url}`, link.range),
          );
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
      for (const segment of doc.segments) {
        const re = new RegExp(`${BOUNDARY_BEFORE}(TODO|TBD|XXX|FIXME)${BOUNDARY_AFTER}`, 'g');
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-012',
              'warn',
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
        ? [diag('SA-STR-013', 'error', `Frontmatter: ${doc.frontmatterError}`, topRange())]
        : [],
  },
  {
    id: 'SA-STR-014',
    title: 'Нет заголовка уровня 1',
    defaultSeverity: 'warn',
    check: ({ doc }) =>
      doc.collectionSection || doc.headings.some((h) => h.depth === 1)
        ? []
        : [
            diag(
              'SA-STR-014',
              'warn',
              'Нет заголовка # уровня 1 с названием документа',
              topRange(),
            ),
          ],
  },
  {
    id: 'SA-STR-015',
    title: 'Файл назван не по конвенции <ID>.md (опция ids.pathConvention)',
    defaultSeverity: 'error',
    check: ({ doc, config }) => {
      if (!config.ids.pathConvention) return [];
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const base = doc.path.split(/[\\/]/).pop() ?? doc.path;
      return base === `${id}.md`
        ? []
        : [
            diag(
              'SA-STR-015',
              'error',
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
          'warn',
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
      for (const segment of doc.segments) {
        const re = new RegExp(
          `${BOUNDARY_BEFORE}(?:и\\s*\\/\\s*или|and\\/or)${BOUNDARY_AFTER}`,
          'giu',
        );
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-017',
              'warn',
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
      const re =
        /(?:^|[.!?]\s+)(Этот|Эта|Эти|Это|Он|Она|Они|Данный|Указанный|This|That|It|They)(?![A-Za-zА-Яа-яЁё])/giu;
      const normativeHeading =
        /(формулиров|критер|требован|acceptance|requirement|сценари|scenario|постуслов|postcondition)/i;
      for (const segment of doc.segments) {
        const section = [...doc.headings]
          .filter((h) => h.depth >= 2 && h.line <= segment.range.start.line)
          .pop();
        if (section && !normativeHeading.test(section.text)) continue;
        re.lastIndex = 0;
        let m = re.exec(segment.text);
        while (m !== null) {
          const word = m[1] ?? m[0];
          const start = m.index + (m[0].length - word.length);
          out.push(
            diag(
              'SA-STR-018',
              'warn',
              `Местоимение «${word}» в начале предложения: назовите сущность явно`,
              locateInSegment(segment, start, word.length),
            ),
          );
          m = re.exec(segment.text);
        }
      }
      return out;
    },
  },
  {
    id: 'SA-STR-019',
    title: 'Пассивные/канцелярские конструкции вместо деятеля',
    defaultSeverity: 'warn',
    check: ({ doc }) => {
      const phrases =
        'должно быть обеспечено|должна быть обеспечена|должны быть обеспечены|будет осуществляться|осуществляется посредством|осуществляется путём|производится путём|в установленном порядке|will be provided|will be stored|shall be ensured|must be ensured|is performed|are stored';
      const out: Diagnostic[] = [];
      for (const segment of doc.segments) {
        const re = new RegExp(`(${phrases})`, 'giu');
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-019',
              'warn',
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
      for (const segment of doc.segments) {
        const re = new RegExp(
          `${BOUNDARY_BEFORE}(?:см\\.\\s*(?:ниже|выше)|подробнее\\s+(?:ниже|выше)|детали\\s+ниже|see\\s+(?:below|above))${BOUNDARY_AFTER}`,
          'giu',
        );
        let m = re.exec(segment.text);
        while (m !== null) {
          out.push(
            diag(
              'SA-STR-020',
              'warn',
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
];

export { EN_VAGUE_WORDS, RU_STEM_BY_WORD, RU_VAGUE_WORDS } from './dictionaries.js';

export function listRuleDefinitions(): { id: string; title: string; defaultSeverity: Severity }[] {
  return RULES.map((r) => ({ id: r.id, title: r.title, defaultSeverity: r.defaultSeverity }));
}

function customRuleDiagnostics(rule: CustomRuleConfig, ctx: RuleContext): Diagnostic[] {
  const { doc } = ctx;
  if (rule.kind === 'required-heading') {
    return hasHeading(doc, new RegExp(rule.pattern, 'iu'))
      ? []
      : [diag(rule.id, rule.severity, rule.message, topRange())];
  }
  const out: Diagnostic[] = [];
  absorb: for (const segment of doc.segments) {
    const re = new RegExp(rule.pattern, 'giu');
    let m = re.exec(segment.text);
    while (m !== null) {
      out.push(
        diag(
          rule.id,
          rule.severity,
          rule.message.replaceAll('{match}', m[0]),
          locateInSegment(segment, m.index, m[0].length),
        ),
      );
      if (out.length >= 20) break absorb;
      m = re.exec(segment.text);
    }
  }
  return out;
}

export function runStructuralRules(ctx: RuleContext): Diagnostic[] {
  const disabled = new Set(ctx.doc.frontmatter?.lint?.disable ?? []);
  const out: Diagnostic[] = [];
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
