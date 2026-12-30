import { existsSync } from 'node:fs';
import { dirname, isAbsolute, resolve, sep } from 'node:path';
import {
  baseId,
  collectDeclaredIds,
  findLineOfField,
  idTokenRegex,
  KNOWN_TYPES,
  patternForType,
  resolveRelation,
  TYPE_PREFIX,
  typeForIdPrefix,
} from '../../ids/index.js';
import { AC_HEADING_RE, locateInSegment, topRange } from '../../parser/index.js';
import type { Diagnostic } from '../../types/index.js';
import { countCapped, diag, diagCap, finishDiagCap, type RuleDef } from '../context.js';
import {
  DE_VAGUE_WORDS,
  EN_VAGUE_WORDS,
  ES_VAGUE_WORDS,
  FR_VAGUE_WORDS,
  PL_VAGUE_WORDS,
  PT_VAGUE_WORDS,
  RU_STEM_BY_WORD,
  RU_VAGUE_WORDS,
  UK_VAGUE_WORDS,
} from '../dictionaries.js';
import {
  BENEFIT_RE,
  BOUNDARY_AFTER,
  BOUNDARY_BEFORE,
  cachedRegExp,
  escapeRegExp,
  hasHeading,
  hasNegativeScenario,
  ROLE_GOAL_RE,
  sectionText,
  stemPattern,
  triadScopeText,
} from '../helpers.js';

/** P2-70.3: семейство правил basic (SA-STR-001…SA-STR-016). */
export const BASIC_RULES: RuleDef[] = [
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
      const pattern = patternForType(
        doc.frontmatter?.type,
        config.ids.patterns,
        config.ids.prefixes,
      );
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
        // P1-66: части одного большого файла (`path#chunk-N`) сохраняют исходный
        // frontmatter — дубликатом считаем только ID в другом физическом файле.
        const physicalPath = doc.path.split('#')[0] ?? doc.path;
        if (!list.some((d) => d !== doc && (d.path.split('#')[0] ?? d.path) !== physicalPath))
          continue;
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
    title: 'Обязательные поля frontmatter: type, title, status; формат PM-полей priority/rice',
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
      // F-51.3: PM-поля — приоритет MoSCoW и оценка RICE (reach/impact/confidence/effort),
      // примитивные или вложенным объектом rice: {...}; нарушения — warn (формат, не наличие).
      const priority = fm.priority;
      if (priority !== undefined && priority !== null && String(priority).trim() !== '') {
        // Известные шкалы: MoSCoW, high/medium/low (табличные шаблоны ZooTicket), P0..P3.
        const PRIORITY_VALUES = new Set([
          'must',
          'should',
          'could',
          'wont',
          "won't",
          'must-have',
          'should-have',
          'could-have',
          "won't-have",
          'high',
          'medium',
          'low',
          'critical',
          'major',
          'minor',
          'p0',
          'p1',
          'p2',
          'p3',
        ]);
        if (!PRIORITY_VALUES.has(String(priority).trim().toLowerCase())) {
          out.push(
            diag(
              'SA-STR-004',
              `Некорректный приоритет "${priority}": ожидается известная шкала (MoSCoW must|should|could|wont, high|medium|low или P0..P3)`,
              topRange(),
              'warn',
            ),
          );
        }
      }
      const riceRaw = fm.rice;
      const riceObj =
        riceRaw && typeof riceRaw === 'object' && !Array.isArray(riceRaw)
          ? (riceRaw as Record<string, unknown>)
          : undefined;
      const flatKeys = ['riceReach', 'riceImpact', 'riceConfidence', 'riceEffort'] as const;
      const hasFlat = flatKeys.some((k) => fm[k] !== undefined);
      if (riceObj !== undefined || hasFlat) {
        const riceIssues: string[] = [];
        const pickNum = (key: string, flatKey: string): number | undefined => {
          const v = riceObj?.[key] ?? fm[flatKey];
          if (v === undefined || v === null || v === '') return undefined;
          const n = typeof v === 'number' ? v : Number(String(v));
          return Number.isFinite(n) ? n : NaN;
        };
        const reach = pickNum('reach', 'riceReach');
        const impact = pickNum('impact', 'riceImpact');
        const confidence = pickNum('confidence', 'riceConfidence');
        const effort = pickNum('effort', 'riceEffort');
        if (reach === undefined) riceIssues.push('нет поля rice.reach');
        else if (Number.isNaN(reach) || reach < 0)
          riceIssues.push('rice.reach должно быть числом ≥ 0');
        if (impact === undefined) riceIssues.push('нет поля rice.impact');
        else if (Number.isNaN(impact) || impact < 0 || impact > 3)
          riceIssues.push('rice.impact должно быть числом 0..3');
        if (confidence === undefined) riceIssues.push('нет поля rice.confidence');
        else if (Number.isNaN(confidence) || confidence < 0 || confidence > 100)
          riceIssues.push('rice.confidence должно быть числом 0..1 или 0..100');
        if (effort === undefined) riceIssues.push('нет поля rice.effort');
        else if (Number.isNaN(effort) || effort <= 0)
          riceIssues.push('rice.effort должно быть числом > 0');
        if (riceIssues.length > 0) {
          out.push(
            diag(
              'SA-STR-004',
              `Некорректная оценка RICE: ${riceIssues.join('; ')}`,
              topRange(),
              'warn',
            ),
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
      // F-42.3: словари es/pt/uk/pl для правил ясности (расширение списка языков).
      if (config.dictionaries.languages.includes('es')) {
        for (const w of ES_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      if (config.dictionaries.languages.includes('pt')) {
        for (const w of PT_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      if (config.dictionaries.languages.includes('uk')) {
        for (const w of UK_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
      }
      if (config.dictionaries.languages.includes('pl')) {
        for (const w of PL_VAGUE_WORDS) pushTerm(w.toLowerCase(), escapeRegExp(w));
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
      return hasNegativeScenario(doc)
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
    check: ({ doc, index, config }) => {
      const own = doc.frontmatter?.id;
      const ownBase = own ? baseId(own) : undefined;
      const prefixes = config.ids.prefixes;
      // P2-94: кастомный префикс сводится к каноническому префиксу своего типа.
      const canonicalPrefix = (id: string): string | undefined => {
        const type = typeForIdPrefix(id, prefixes);
        return type ? TYPE_PREFIX[type] : undefined;
      };
      const ownPrefix = ownBase ? canonicalPrefix(ownBase) : undefined;
      const allowedFor = (relation: string, sourcePrefix: string): string[] | undefined => {
        if (relation === 'implements') {
          return { US: ['FR', 'UC'], UC: ['FR'], FR: ['FR', 'UC'], NFR: ['FR'] }[sourcePrefix];
        }
        if (relation === 'supersedes') return [sourcePrefix];
        return undefined;
      };
      const out: Diagnostic[] = [];
      const tokenRe = idTokenRegex(prefixes);
      for (const segment of doc.segments) {
        tokenRe.lastIndex = 0;
        let m = tokenRe.exec(segment.text);
        while (m !== null) {
          const refId = m[0];
          const refBase = baseId(refId);
          const range = locateInSegment(segment, m.index, refId.length);
          if (typeForIdPrefix(refBase, prefixes) && refBase !== ownBase) {
            const targets = index.get(refBase);
            if (!targets || targets.length === 0) {
              out.push(diag('SA-STR-010', `Ссылка на отсутствующее требование ${refId}`, range));
            } else if (ownPrefix) {
              const targetType =
                targets[0]?.frontmatter?.type ?? typeForIdPrefix(refBase, prefixes);
              const targetPrefix = targetType
                ? (TYPE_PREFIX[targetType] ?? canonicalPrefix(refBase))
                : canonicalPrefix(refBase);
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
          m = tokenRe.exec(segment.text);
        }
      }
      // P2-63: ссылки из inline-code — тот же контроль существования и типа связи,
      // окно глагола берётся из исходной строки; лексические правила их не видят.
      for (const ref of doc.inlineRefs ?? []) {
        const refBase = baseId(ref.id);
        if (!typeForIdPrefix(refBase, prefixes) || refBase === ownBase) continue;
        const targets = index.get(refBase);
        if (!targets || targets.length === 0) {
          out.push(diag('SA-STR-010', `Ссылка на отсутствующее требование ${ref.id}`, ref.range));
          continue;
        }
        if (!ownPrefix) continue;
        const targetType = targets[0]?.frontmatter?.type ?? typeForIdPrefix(refBase, prefixes);
        const targetPrefix = targetType
          ? (TYPE_PREFIX[targetType] ?? canonicalPrefix(refBase))
          : canonicalPrefix(refBase);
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
      // P2-85: на Windows сравнение префикса без учёта регистра (root и путь из
      // LSP-URI могут различаться регистром одного сегмента) — иначе проверка
      // молча пропускала ссылку, считая её «вне воркспейса». На POSIX регистр значим.
      const fold =
        typeof process !== 'undefined' && process.platform === 'win32'
          ? (s: string): string => s.toLowerCase()
          : (s: string): string => s;
      const rootCmp = root ? fold(root) : undefined;
      const within = (p: string): boolean => {
        if (!rootCmp) return true;
        const pCmp = fold(p);
        return pCmp === rootCmp || pCmp.startsWith(rootCmp + sep) || pCmp.startsWith(`${rootCmp}/`);
      };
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
    title: 'Файл назван не по конвенции <ID>.md/<ID>.adoc (опция ids.pathConvention)',
    defaultSeverity: 'error',
    check: ({ doc, config }) => {
      if (!config.ids.pathConvention) return [];
      if (doc.collectionSection) return [];
      const id = doc.frontmatter?.id;
      if (!id) return [];
      const base = doc.path.split(/[\\/]/).pop() ?? doc.path;
      // P2-83: AsciiDoc-документы называются <ID>.adoc — принимаем расширение
      // исходного файла (.adoc/.md), в сообщении ожидаемое имя с тем же расширением.
      const ext = base.toLowerCase().endsWith('.adoc') ? '.adoc' : '.md';
      const expected = `${id}${ext}`;
      return base === expected
        ? []
        : [
            diag(
              'SA-STR-015',
              `Имя файла "${base}" не соответствует ID: ожидается ${expected}`,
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
];
