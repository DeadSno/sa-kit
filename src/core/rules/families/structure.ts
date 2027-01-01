import { cosineSimilarity, deterministicEmbedder } from '../../embeddings/index.js';
import { baseId, extractAllReferences, idTokenRegex, typeForIdPrefix } from '../../ids/index.js';
import { isNfrDocument, NFR_ATTRIBUTES, parseNfrSpec } from '../../nfr/index.js';
import { acSectionRanges, locateInSegment, topRange } from '../../parser/index.js';
import type { Diagnostic, ParsedDocument, SourceRange } from '../../types/index.js';
import { countCapped, diag, diagCap, finishDiagCap, type RuleDef } from '../context.js';
import {
  BOUNDARY_AFTER,
  BOUNDARY_BEFORE,
  cachedRegExp,
  EARS_DOT,
  EARS_MODAL_SRC,
  escapeRegExp,
  hasBusinessGoal,
  hasRegistryLink,
  isMeasurableAcItem,
  isNormativeSection,
  isTableSeparator,
  joinedText,
  lineRange,
  parseTableCells,
  protectEarsDots,
  registryColumnRole,
  registryDueIssue,
  registryKindFromHeading,
  registryStatusIssue,
  sectionHeadingAt,
  TERM_RELATION_TYPES,
  termRelationsOf,
  termSynonymsOf,
} from '../helpers.js';
import { UNIT_SRC, unitInfo } from '../units.js';

/** P2-70.3: семейство правил structure (SA-STR-034…SA-STR-047). */
export const STRUCTURE_RULES: RuleDef[] = [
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
      // P1-61: в NFR нормативность выражается не только модальностью «shall/must»,
      // но и конструкциями «are defined by …» (INCOSE R33 «allowable levels»).
      const modalRe = new RegExp(
        `(?<![A-Za-zА-Яа-яЁё])(?:${EARS_MODAL_SRC}|are\\s+defined\\s+by|is\\s+defined\\s+by)(?![A-Za-zА-Яа-яЁё])`,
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
          } else if (
            trimmed &&
            modalRe.test(trimmed) &&
            /(средн[а-яё]*\s+(время|latency|response|отклик)|average\s+(latency|response)|mean\s+(latency|response))/i.test(
              trimmed,
            ) &&
            !/(p9\d|перцентиль|percentile|процентиль)/i.test(trimmed)
          ) {
            // F-44.3: латентность средним значением маскирует хвосты распределения —
            // нужен перцентиль («p95 < 200 мс»), а не «в среднем быстро» с числом.
            const foundTrimmed = trimmed;
            const foundIndex = s.index + lead;
            countCapped(cap, out, () =>
              diag(
                'SA-STR-034',
                `Латентность задана средним значением вместо перцентиля: укажите p95/p99 (например «p95 < 200 мс») — «${foundTrimmed.slice(0, 60)}»`,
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
    check: ({ doc, config, now }) => {
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const clock = now ?? new Date();
      const push = (msg: string, range: SourceRange): void => {
        countCapped(cap, out, () => diag('SA-STR-035', msg, range));
      };
      // F-79: привязка STRIDE к требованию/элементу DFD (токен DFD:P1/DFD-1), FMEA — к требованию/NFR.
      const bindingIssue = (kind: string, text: string): string | undefined => {
        if (kind === 'stride') {
          const bound =
            hasRegistryLink(text, config.ids.prefixes) || /\bDFD[-:]\s*[A-Za-z0-9_]+/i.test(text);
          return bound ? undefined : 'угроза без связи с требованием или элементом DFD';
        }
        if (kind === 'fmea') {
          return hasRegistryLink(text, config.ids.prefixes)
            ? undefined
            : 'строка без связи с требованием/NFR';
        }
        return undefined;
      };
      const fm = doc.frontmatter ?? {};
      const registry = fm.registry;
      if (typeof registry === 'string' && registry.trim() !== '') {
        const kind = registry.trim().toLowerCase();
        const owner = fm.owner;
        if (
          (kind === 'question' ||
            kind === 'risk' ||
            kind === 'assumption' ||
            kind === 'conflict' ||
            kind === 'raci' ||
            kind === 'stride' ||
            kind === 'fmea' ||
            kind === 'cr') &&
          !(typeof owner === 'string' && owner.trim())
        ) {
          push(`Реестр (${kind}): не указан владелец (поле owner)`, topRange());
        }
        // F-79: STRIDE-угроза привязывается к требованию или элементу DFD, FMEA-строка — к требованию/NFR.
        if (kind === 'stride' || kind === 'fmea') {
          const fmText = doc.segments.map((s) => s.text).join(' ');
          const bound =
            kind === 'stride'
              ? hasRegistryLink(fmText, config.ids.prefixes) ||
                /\bDFD[-:]\s*[A-Za-z0-9_]+/i.test(fmText)
              : hasRegistryLink(fmText, config.ids.prefixes);
          if (!bound) {
            push(
              kind === 'stride'
                ? 'Реестр (stride): угроза без связи с требованием или элементом DFD'
                : 'Реестр (fmea): строка без связи с требованием/NFR',
              topRange(),
            );
          }
        }
        // F-51.1: RACI-запись обязана назвать роли и вид деятельности;
        // запись журнала конфликтов — связать конфликт с требованиями.
        if (kind === 'raci') {
          const raciRoles = ['responsible', 'accountable', 'consulted', 'informed'];
          if (!raciRoles.some((r) => fm[r] !== undefined && String(fm[r]).trim() !== '')) {
            push(
              'Реестр (raci): не указаны роли RACI (responsible/accountable/consulted/informed)',
              topRange(),
            );
          }
          if (!fm.activity && !fm.role) {
            push(
              'Реестр (raci): не указана деятельность/роль (поле activity или role)',
              topRange(),
            );
          }
        }
        if (
          kind === 'conflict' &&
          !hasRegistryLink(doc.segments.map((s) => s.text).join(' '), config.ids.prefixes)
        ) {
          push(
            'Реестр (conflict): нет ссылки на конфликтующие требования или внешний источник',
            topRange(),
          );
        }
        const due = fm.due;
        if (typeof due === 'string' && due.trim()) {
          const issue = registryDueIssue(due.trim(), String(fm.status ?? ''), clock);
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
        const needsOwner =
          kind === 'question' ||
          kind === 'risk' ||
          kind === 'assumption' ||
          kind === 'stride' ||
          kind === 'fmea' ||
          kind === 'cr';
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
                const issue = registryDueIssue(dueCell, statusCell, clock);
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
              if (!hasRegistryLink(rowText, config.ids.prefixes)) {
                push(
                  `Реестр (adr, строка ${row.line}): строка без связи с требованиями`,
                  lineRange(row.line),
                );
              }
            }
            if (kind === 'stride' || kind === 'fmea') {
              const rowText =
                (linkIdx >= 0 ? `${row.cells[linkIdx] ?? ''} ` : '') + row.cells.join(' ');
              const issue = bindingIssue(kind, rowText);
              if (issue) {
                push(`Реестр (${kind}, строка ${row.line}): ${issue}`, lineRange(row.line));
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
          // P2-97: подписи полей реестра RU/EN/de/fr.
          const fieldRe =
            /(владелец|owner|verantwortlich\w*|eigentümer|responsable|срок|due|frist|échéance|дата|статус|status|statut)\s*:\s*([^,;)\n]+)/gi;
          let fmMatch = fieldRe.exec(bullet);
          while (fmMatch !== null) {
            const key = (fmMatch[1] ?? '').toLowerCase();
            const val = (fmMatch[2] ?? '').trim();
            if (
              /^(владелец|owner|verantwortlich\w*|eigentümer|responsable)$/.test(key) &&
              !fields.has('owner')
            )
              fields.set('owner', val);
            else if (/^(срок|due|frist|échéance|дата)$/.test(key) && !fields.has('due'))
              fields.set('due', val);
            else if (/^(статус|status|statut)$/.test(key) && !fields.has('status')) {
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
            const issue = registryDueIssue(dueVal, fields.get('status') ?? '', clock);
            if (issue) push(`Реестр (${kind}, строка ${lineNo}): ${issue}`, lineRange(lineNo));
          }
          const bulletStatusIssue = registryStatusIssue(kind, fields.get('status') ?? '');
          if (bulletStatusIssue)
            push(`Реестр (${kind}, строка ${lineNo}): ${bulletStatusIssue}`, lineRange(lineNo));
          if (kind === 'adr' && !hasRegistryLink(bullet, config.ids.prefixes)) {
            push(
              `Реестр (adr, строка ${lineNo}): запись без связи с требованиями`,
              lineRange(lineNo),
            );
          }
          if (kind === 'stride' || kind === 'fmea') {
            const issue = bindingIssue(kind, bullet);
            if (issue) push(`Реестр (${kind}, строка ${lineNo}): ${issue}`, lineRange(lineNo));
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
              /^\s*(?:[-*]\s*)?(?:\*\*|__)?(владелец|owner|verantwortlich\w*|eigentümer|responsable|срок|due|frist|échéance|дата|статус|status|statut)(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.+?)\s*$/i.exec(
                l,
              );
            if (m?.[1] && m[2]) {
              const key = m[1].toLowerCase();
              const val = m[2].replace(/(\*\*|__)\s*$/, '').trim();
              if (/^(владелец|owner|verantwortlich\w*|eigentümer|responsable)$/.test(key))
                fields.set('owner', val);
              else if (/^(срок|due|frist|échéance|дата)$/.test(key)) fields.set('due', val);
              else if (/^(статус|status|statut)$/.test(key)) fields.set('status', val);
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
            const issue = registryDueIssue(dueVal, fields.get('status') ?? '', clock);
            if (issue) push(`Реестр (${kind}, строка ${sub.line}): ${issue}`, lineRange(sub.line));
          }
          const sectionStatusIssue = registryStatusIssue(kind, fields.get('status') ?? '');
          if (sectionStatusIssue)
            push(
              `Реестр (${kind}, строка ${sub.line}): ${sectionStatusIssue}`,
              lineRange(sub.line),
            );
          if (
            kind === 'adr' &&
            !hasRegistryLink(`${sub.text}\n${bodyLines.join('\n')}`, config.ids.prefixes)
          ) {
            push(
              `Реестр (adr, строка ${sub.line}): запись без связи с требованиями`,
              lineRange(sub.line),
            );
          }
          if (kind === 'stride' || kind === 'fmea') {
            const issue = bindingIssue(kind, `${sub.text}\n${bodyLines.join('\n')}`);
            if (issue) {
              push(`Реестр (${kind}, строка ${sub.line}): ${issue}`, lineRange(sub.line));
            }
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
        const tokenRe = idTokenRegex(config.ids.prefixes);
        blockLines.forEach((blockLine, offset) => {
          tokenRe.lastIndex = 0;
          for (const m of blockLine.matchAll(tokenRe)) {
            const base = baseId(m[0]);
            if (!typeForIdPrefix(base, config.ids.prefixes) && !base.startsWith('TC-')) continue;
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
        // F-33.4: цель replaces — историческое название; term-документа у него может не быть
        // (SA-STR-029 запрещает его употребление, а 038 не требует для него определения).
        if (rel.type !== 'replaces' && !defined.has(targetKey)) {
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
      // F-33.2/P1-63.2: единицы и их нормализация — общий слой units.ts
      // (NUM_SRC и RANGE_SRC ниже используют UNIT_SRC, unitInfo — оттуда же).
      const NUM_SRC = `(?<![A-Za-zА-Яа-яЁё0-9])(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`;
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
                const RANGE_SRC = `(?<![A-Za-zА-Яа-яЁё0-9])(?:от\\s+)?(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(?:до|[-–—]|±)\\s*(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s*(${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`;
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
      // F-45.1: свободное извлечение чисел для парафраз («50 concurrent users») —
      // число + до двух слов-прилагательных + единица; только при opt-in.
      interface ParaItem {
        dim: string;
        value: number;
        raw: string;
        display: string;
        line: number;
        range: SourceRange;
      }
      const extractParaphrase = (d: ParsedDocument): ParaItem[] => {
        if (!config.requirements?.paraphraseContradictions) return [];
        const items: ParaItem[] = [];
        const looseRe = new RegExp(
          `(?<![A-Za-zА-Яа-яЁё0-9])(\\d{1,3}(?:[ \\u00A0\\u202F]\\d{3})+|\\d+)(?:[.,\\uE000](\\d+))?\\s+(?:[A-Za-zА-Яа-яЁё]+\\s+){0,2}?(${UNIT_SRC})(?![A-Za-zА-Яа-яЁё0-9])`,
          'giu',
        );
        for (const segment of d.segments) {
          const section = sectionHeadingAt(d, segment.range.start.line);
          if (section && !isNormativeSection(section.text)) continue;
          const text = protectEarsDots(segment.text);
          const sentenceRe = /[^.!?…\n]+/g;
          let s = sentenceRe.exec(text);
          while (s !== null) {
            const rawSentence = s[0];
            const trimmed = rawSentence.trim().replaceAll(EARS_DOT, '.');
            if (trimmed && POS_RE.test(trimmed)) {
              let m: RegExpExecArray | null = looseRe.exec(trimmed);
              while (m !== null) {
                const info = unitInfo(m[3] ?? '');
                if (info) {
                  const intPart = (m[1] ?? '').replaceAll(/[ \u00A0\u202F]/g, '');
                  const value = Number(`${intPart}${m[2] ? `.${m[2]}` : ''}`) * info.factor;
                  if (Number.isFinite(value)) {
                    const range = locateInSegment(
                      segment,
                      s.index + Math.max(0, rawSentence.indexOf(m[0])),
                      m[0].length,
                    );
                    items.push({
                      dim: info.dim,
                      value,
                      raw: m[0].trim(),
                      display: trimmed
                        .toLowerCase()
                        .replaceAll('ё', 'е')
                        .replace(/\d+(?:[.,]\d+)?/g, '<n>'),
                      line: range.start.line,
                      range,
                    });
                  }
                }
                m = looseRe.exec(trimmed);
              }
              looseRe.lastIndex = 0;
            }
            s = sentenceRe.exec(text);
          }
        }
        return items;
      };
      const ownPara = extractParaphrase(doc);
      const own = extract(doc);
      const ownStatus = extractStatus(doc);
      if (own.length === 0 && ownStatus.length === 0 && ownPara.length === 0) return [];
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
          // F-45.1: парафразные противоречия (opt-in) — разные формулировки одного
          // параметра (одинаковая размерность, разные значения, близкие
          // hash-эмбеддинги предложений; свободное извлечение чисел).
          if (config.requirements?.paraphraseContradictions) {
            const otherPara = extractParaphrase(other);
            for (const o of ownPara) {
              for (const t of otherPara) {
                if (o.dim !== t.dim) continue;
                const tol = 1e-9 * Math.max(1, Math.abs(o.value), Math.abs(t.value));
                if (Math.abs(o.value - t.value) <= tol) continue;
                if (o.display === t.display) continue; // уже покрыто точным шаблоном выше
                const sim = cosineSimilarity(
                  deterministicEmbedder.embed(o.display) as number[],
                  deterministicEmbedder.embed(t.display) as number[],
                );
                if (sim < 0.35) continue;
                countCapped(cap, out, () =>
                  diag(
                    'SA-STR-043',
                    `Возможное парафразное противоречие с документом ${other.path}:${t.line}: «${o.display.slice(0, 60)}» vs «${t.display.slice(0, 60)}» — ${o.raw} vs ${t.raw} (сходство ${Math.round(sim * 100)}%)`,
                    o.range,
                  ),
                );
              }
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
      // F-67.1: парсер переходов с лейблами: `A --> B`, `A -->|err| B`, `A --> B : err`,
      // `A -- err --> B`. Прежний regex не понимал `|label|` и терял такие рёбра.
      const stateId = '(?:\\[\\*\\]|[A-Za-zА-Яа-яЁё0-9_]+)';
      const parseTransition = (t: string): { from: string; to: string; label: string } | null => {
        const arrow = new RegExp(
          `^(${stateId})\\s*-->\\s*(?:\\|([^|]*)\\|\\s*)?(${stateId})(?:\\s*:\\s*(.+))?$`,
        ).exec(t);
        if (arrow?.[1] && arrow[3]) {
          return {
            from: arrow[1],
            to: arrow[3],
            label: (arrow[2] ?? arrow[4] ?? '').trim(),
          };
        }
        const middle = new RegExp(`^(${stateId})\\s*--\\s*(.+?)\\s*-->\\s*(${stateId})$`).exec(t);
        if (middle?.[1] && middle[3]) {
          return { from: middle[1], to: middle[3], label: (middle[2] ?? '').trim() };
        }
        return null;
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
        const transitions: { from: string; to: string; label: string }[] = [];
        const addState = (name: string, line: number): void => {
          states.add(name);
          if (!stateLine.has(name)) stateLine.set(name, line);
        };
        for (const l of blockLines.slice(1)) {
          const t = l.text.trim();
          if (!t || t.startsWith('%%') || t.startsWith('note ')) continue;
          const tr = parseTransition(t);
          if (tr) {
            transitions.push(tr);
            if (tr.from !== '[*]') addState(tr.from, l.line);
            if (tr.to !== '[*]') addState(tr.to, l.line);
            continue;
          }
          const decl = /^state\s+(?:"[^"]*"\s+as\s+)?([A-Za-zА-Яа-яЁё0-9_]+)/.exec(t);
          if (decl?.[1]) addState(decl[1], l.line);
        }
        if (transitions.length === 0) continue;
        // F-67.1: рёбра храним с лейблами (включая переходы в [*]) — они нужны
        // для error-exit; переходы в [*] считаются выходом из SCC.
        const outgoing = new Map<string, { to: string; label: string }[]>();
        for (const tr of transitions) {
          if (tr.from === '[*]') continue;
          const next = outgoing.get(tr.from) ?? [];
          next.push({ to: tr.to, label: tr.label });
          outgoing.set(tr.from, next);
        }
        const reachesEnd = new Set(
          [...outgoing.entries()]
            .filter(([, edges]) => edges.some((e) => e.to === '[*]'))
            .map(([s]) => s),
        );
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
        // F-67.1: SCC (Тарьян) для livelock-циклов — замкнутая компонента с циклом
        // и без единого ребра наружу (включая переход в [*]).
        const adjacency = (s: string): string[] =>
          (outgoing.get(s) ?? []).map((e) => e.to).filter((to) => to !== '[*]' && states.has(to));
        for (const scc of tarjanScc([...states], adjacency)) {
          const set = new Set(scc);
          const first = scc[0] ?? '';
          const hasCycle = scc.length > 1 || (scc.length === 1 && adjacency(first).includes(first));
          if (!hasCycle) continue;
          const hasExit = scc.some(
            (s) => reachesEnd.has(s) || (outgoing.get(s) ?? []).some((e) => !set.has(e.to)),
          );
          if (!hasExit) {
            push(
              `Диаграмма состояний: livelock-цикл ${scc.join(' ↔ ')} без выхода в terminal`,
              stateLine.get(first) ?? startLine,
            );
          }
        }
        // F-67.1: каждое terminal-состояние (→ [*]) имеет error-переход при opt-in.
        if (config.diagrams?.requireErrorExit === true) {
          const errorLabelRe =
            /ошиб|error|exception|исключ|отказ|invalid|reject|fail|timeout|таймаут/i;
          for (const s of reachesEnd) {
            const edges = outgoing.get(s) ?? [];
            if (!edges.some((e) => errorLabelRe.test(e.label))) {
              push(
                `Диаграмма состояний: terminal-состояние ${s} без error-перехода (diagrams.requireErrorExit)`,
                stateLine.get(s) ?? startLine,
              );
            }
          }
        }
        if (starts.length > 0) {
          const reachable = new Set<string>();
          const distance = new Map<string, number>();
          const queue: { s: string; d: number }[] = [];
          for (const tr of starts) {
            if (tr.to !== '[*]' && !reachable.has(tr.to)) queue.push({ s: tr.to, d: 0 });
          }
          while (queue.length > 0) {
            const cur = queue.shift();
            if (!cur || reachable.has(cur.s)) continue;
            reachable.add(cur.s);
            distance.set(cur.s, cur.d);
            for (const edge of outgoing.get(cur.s) ?? []) {
              if (edge.to === '[*]' || reachable.has(edge.to)) continue;
              queue.push({ s: edge.to, d: cur.d + 1 });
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
          // F-67.1: bounded-достижимость — состояние дальше N переходов от старта.
          const maxSteps = config.diagrams?.maxReachabilitySteps;
          if (typeof maxSteps === 'number') {
            for (const [s, d] of distance) {
              if (d > maxSteps) {
                push(
                  `Диаграмма состояний: состояние ${s} достигается за ${d} переходов (>${maxSteps})`,
                  stateLine.get(s) ?? startLine,
                );
              }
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
      // F-51.3: единый предикат с semantic-diff scope-creep (rules/helpers.ts).
      if (hasBusinessGoal(doc)) return [];
      return [
        diag(
          'SA-STR-047',
          'Требование без бизнес-цели/источника: укажите businessGoal или source во frontmatter либо секцию «Бизнес-цель»',
          topRange(),
        ),
      ];
    },
  },
];

/** F-67.1: алгоритм Тарьяна — компоненты сильной связности графа состояний. */
function tarjanScc<T extends string>(nodes: T[], adjacency: (node: T) => T[]): T[][] {
  let index = 0;
  const indices = new Map<T, number>();
  const low = new Map<T, number>();
  const stack: T[] = [];
  const onStack = new Set<T>();
  const result: T[][] = [];
  const strongConnect = (v: T): void => {
    indices.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of adjacency(v)) {
      if (!indices.has(w)) {
        strongConnect(w);
        low.set(v, Math.min(low.get(v) ?? 0, low.get(w) ?? 0));
      } else if (onStack.has(w)) {
        low.set(v, Math.min(low.get(v) ?? 0, indices.get(w) ?? 0));
      }
    }
    if ((low.get(v) ?? -1) === (indices.get(v) ?? -2)) {
      const component: T[] = [];
      let w: T;
      do {
        w = stack.pop() as T;
        onStack.delete(w);
        component.push(w);
      } while (w !== v);
      result.push(component);
    }
  };
  for (const n of nodes) if (!indices.has(n)) strongConnect(n);
  return result;
}
