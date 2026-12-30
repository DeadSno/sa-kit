import { findHashEmbeddingDuplicates } from '../../embeddings/index.js';
import { baseId } from '../../ids/index.js';
import { acSectionRanges, locateInSegment, topRange } from '../../parser/index.js';
import type { Diagnostic, ParsedDocument } from '../../types/index.js';
import { countCapped, diag, diagCap, finishDiagCap, type RuleDef } from '../context.js';
import {
  BOUNDARY_AFTER,
  BOUNDARY_BEFORE,
  cachedRegExp,
  dedupMatchesOf,
  EARS_DOT,
  EARS_MODAL_SRC,
  escapeRegExp,
  isMeasurableAcItem,
  isNormativeSection,
  protectEarsDots,
  sectionHeadingAt,
  termRelationsOf,
} from '../helpers.js';
import { isSentenceStart, isVerbLike, tokenize } from '../lexicon.js';
import { cachedPosAdapter } from '../pos-adapter.js';

/** P2-70.3: семейство правил clarity (SA-STR-017…SA-STR-033). */
export const CLARITY_RULES: RuleDef[] = [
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
    check: ({ doc, config }) => {
      // F-42.1: опциональный POS-адаптер (wink) приоритетнее эвристик isVerbLike.
      const posAdapter =
        config.dictionaries?.posAdapter === 'wink' ? cachedPosAdapter('wink').adapter : undefined;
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
        // P1-61.4: POS-слой — местоимение-подлежащее в середине предложения
        // перед глаголом/вспомогательным («... and it shall validate ...»).
        const tokens = tokenize(segment.text, posAdapter);
        for (let i = 0; i < tokens.length; i++) {
          const t = tokens[i];
          if (!t || !/^(?:it|they|he|she|we|you)$/i.test(t.word)) continue;
          if (isSentenceStart(segment.text, t.start)) continue;
          const next = tokens[i + 1];
          if (!next || !isVerbLike(next)) continue;
          const tail = segment.text.slice(t.end, t.end + 90);
          // Expletive-конструкции («it is possible/necessary …») — не анафора.
          if (
            /^\s+(?:is|are|was|were|shall|must|should|will|can|may|might)\s+(?:be\s+)?(?:possible|necessary|required|important|recommended|expected|known|assumed|clear|unclear|likely|essential)\b/i.test(
              tail,
            )
          ) {
            continue;
          }
          out.push(
            diag(
              'SA-STR-018',
              `Местоимение «${t.word}» в середине предложения: назовите сущность явно`,
              locateInSegment(segment, t.start, t.word.length),
            ),
          );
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
      if (!ownId) return [];
      // P2-112.1: кандидаты — через инвертированный индекс (dedupMatchesOf — точный
      // Jaccard по общим словам), а не попарный перебор O(N²). dedupMaxDocs больше не
      // отключает проверку на весь корпус: порог в конфиге сохранён для совместимости,
      // но при любом размере корпуса дубликаты находятся.
      // P2-57: дубликат виден на обоих участниках пары, включая path-режим.
      const matches = dedupMatchesOf(index, doc, ownId);
      // F-45.2: opt-in hash-эмбеддинги поверх Jaccard (парафразы с малым пересечением слов).
      const embeddingMode = (config.thresholds as { embeddingDedup?: string }).embeddingDedup;
      if (embeddingMode === 'hash') {
        const seen = new Set(matches.map((m) => m.otherId));
        for (const m of findHashEmbeddingDuplicates(index, doc, 0.5)) {
          if (!seen.has(m.otherId)) {
            matches.push(m);
            seen.add(m.otherId);
          }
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
        // P1-61: составное нормативное утверждение при одной модальности —
        // «shall be portable and waterproof» (INCOSE R18): два требования к
        // сущности под одним «shall be», а не перечисление объектов действия.
        const coordinatedAttributesRe =
          /\b(?:shall|must|should)\s+be\s+[A-Za-zА-Яа-яЁё-]+\s+and\s+[A-Za-zА-Яа-яЁё-]+(?![A-Za-zА-Яа-яЁё0-9%])/i;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          const lead = raw.length - raw.trimStart().length;
          if (trimmed) {
            const modals = trimmed.match(modalGlobalRe) ?? [];
            if (modals.length >= 2 || coordinatedAttributesRe.test(trimmed)) {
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
    // F-27/F-33.4: глоссарий/controlled vocabulary — запрещённые синонимы вместо принятого термина.
    // Источники запрещённых вариантов: config.glossary.terms[].forbidden и онтология
    // term-документов (`replaces`: заменённый термин → новый принятый термин).
    id: 'SA-STR-029',
    title: 'Термин вне глоссария: синоним вместо принятого термина',
    defaultSeverity: 'warn',
    check: ({ doc, config, index }) => {
      const baseTerms = config.glossary?.terms ?? [];
      // F-33.4: онтология term-документов — `replaces` даёт запрещённые варианты:
      // заменённый термин должен писаться принятым (новым) термином документа.
      const normTerm = (s: string): string =>
        s.trim().toLowerCase().replaceAll('ё', 'е').replace(/\s+/g, ' ');
      interface EffectiveTerm {
        preferred: string;
        forbidden: string[];
      }
      const terms: EffectiveTerm[] = baseTerms.map((t) => ({
        preferred: t.preferred,
        forbidden: [...(t.forbidden ?? [])],
      }));
      const seenTermDocs = new Set<ParsedDocument>();
      for (const docs of index.values()) {
        for (const other of docs) {
          if (seenTermDocs.has(other)) continue;
          seenTermDocs.add(other);
          if (other.frontmatter?.registry !== 'term') continue;
          const preferred =
            typeof other.frontmatter?.term === 'string' ? other.frontmatter.term.trim() : '';
          if (!preferred) continue;
          const replaced = termRelationsOf(other)
            .filter((r) => r.type === 'replaces' && r.target.trim())
            .map((r) => r.target.trim())
            .filter((r) => normTerm(r) !== normTerm(preferred));
          if (replaced.length === 0) continue;
          const existing = terms.find((t) => normTerm(t.preferred) === normTerm(preferred));
          if (existing) {
            for (const r of replaced) {
              if (!existing.forbidden.some((f) => normTerm(f) === normTerm(r))) {
                existing.forbidden.push(r);
              }
            }
          } else {
            terms.push({ preferred, forbidden: replaced });
          }
        }
      }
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
            ) &&
            // P1-61.5: «available 99.9% of the time» — измеримая доля доступности, не голый номинал.
            !/\d+(?:[.,]\d+)?\s*%\s+of\s+the\s+time\b/i.test(trimmed);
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
        // P1-61.4: копулярные и посессивные варианты без модального глагола.
        /\b(?:is|are|was|were)\s+(?:able|capable)\s+(?:to|of)\b/gi,
        /\b(?:has|have|had)\s+(?:the\s+)?(?:ability|capability)\s+to\b/gi,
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
        /\b(?:is|are|was|were|will\s+be|shall\s+be)\s+not\s+(?:allowed|permitted|able)\s+to\b/gi,
        /(?<![A-Za-zА-Яа-яЁё])не\s+(?:должен|должна|должно|должны|обязан|обязана|будет|будут)(?![A-Za-zА-Яа-яЁё])/gi,
        /(?<![A-Za-zА-Яа-яЁё])(?:нельзя|не\s+следует)(?![A-Za-zА-Яа-яЁё])/giu,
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
        /\b(?:as\s+soon\s+as\s+(?:possible|practicable)|as\s+fast\s+as\s+possible|immediately|eventually|instantaneous(?:ly)?|simultaneous(?:ly)?|at\s+last|right\s+away|at\s+once|without\s+delay|in\s+a\s+timely\s+manner)\b|(?<![A-Za-zА-Яа-яЁё])(?:немедленно|сразу\s+же|вскоре|как\s+можно\s+быстрее|мгновенно|одновременно|в\s+конечном\s+счёте|без\s+промедления|в\s+кратчайшие\s+сроки)(?![A-Za-zА-Яа-яЁё])/gi;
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
    // F-46.1: spec-smell «решение под видом требования» — именование готовой
    // технологии/продукта в нормативном требовании с глаголом использования.
    // Разделы проектных ограничений и frontmatter designConstraints — allowlist.
    id: 'SA-STR-055',
    title: 'Решение под видом требования: технология вместо поведения',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      const constraints = doc.frontmatter?.designConstraints;
      const hasConstraints =
        constraints !== undefined &&
        constraints !== null &&
        !(typeof constraints === 'string' && constraints.trim() === '') &&
        !(Array.isArray(constraints) && constraints.length === 0);
      if (hasConstraints) return [];
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const TECH_RE =
        /(?<![A-Za-zА-Яа-яЁё0-9])(Redis|PostgreSQL|Postgres|MySQL|MariaDB|MongoDB|Cassandra|Kafka|RabbitMQ|NATS|Elasticsearch|OpenSearch|React|Angular|Vue(?:\.js)?|Java|Spring(?:\s+Boot)?|Python|Django|Node\.js|Kubernetes|K8s|Docker|AWS|Azure|Google Cloud|GCP|\bGolang\b|\bGo\b|TypeScript|C\+\+|C#|\.NET)(?![A-Za-zА-Яа-яЁё0-9])/i;
      const USE_RE =
        /(использ\w*|примен\w*|внедр\w*|реализ\w*\s+на|на\s+базе|на\s+основе|развёрнут\w*\s+на|use|using|apply|implement\w*\s+(?:with|using|on)|based\s+on)/i;
      const MODAL_RE =
        /(?<![A-Za-zА-Яа-яЁё])(?:должен|должна|должно|должны|обязан|обязана|обязаны|требуется|необходимо|shall|must|should|required)(?![A-Za-zА-Яа-яЁё])/i;
      const ALLOWLIST_SECTION_RE =
        /(ограничени|constraints?|архитектур|design|техническ\w*\s+решени|технологическ\w*\s+стек|стек\s+технологий|infrastructure|инфраструктур)/i;
      for (const segment of doc.segments) {
        const section = sectionHeadingAt(doc, segment.range.start.line);
        if (section && ALLOWLIST_SECTION_RE.test(section.text)) continue;
        if (section && !isNormativeSection(section.text)) continue;
        const text = protectEarsDots(segment.text);
        const sentenceRe = /[^.!?…\n]+/g;
        let s = sentenceRe.exec(text);
        while (s !== null) {
          const raw = s[0];
          const trimmed = raw.trim().replaceAll(EARS_DOT, '.');
          if (trimmed && MODAL_RE.test(trimmed) && USE_RE.test(trimmed)) {
            const tech = TECH_RE.exec(trimmed);
            if (tech?.[1]) {
              const found = trimmed;
              const start = s.index + (raw.length - raw.trimStart().length);
              const techName = tech[1];
              countCapped(cap, out, () =>
                diag(
                  'SA-STR-055',
                  `Решение под видом требования: именование технологии «${techName}» вместо наблюдаемого поведения — опишите поведение или вынесите ограничения в designConstraints: «${found.slice(0, 80)}»`,
                  locateInSegment(segment, start, trimmed.length),
                ),
              );
            }
          }
          s = sentenceRe.exec(text);
        }
      }
      finishDiagCap(cap, out, 'SA-STR-055', topRange());
      return out;
    },
  },
];
