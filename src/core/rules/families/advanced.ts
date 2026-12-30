import { acSectionRanges, topRange } from '../../parser/index.js';
import type { Diagnostic } from '../../types/index.js';
import { countCapped, diag, diagCap, finishDiagCap, type RuleDef } from '../context.js';
import { isTableSeparator, joinedText, lineRange, parseTableCells } from '../helpers.js';

/** P2-70.3: семейство правил advanced (SA-STR-048…SA-STR-054). */
export const ADVANCED_RULES: RuleDef[] = [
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
            // Суффикс ключей одним классом, без вложенного квантификатора:
            // прежний (?:\s*[...]+)* экспоненциально бэктрекал (CodeQL #10).
            const attrMatch =
              /^([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)\s+([A-Za-zА-Яа-яЁё_][\wА-Яа-яЁё-]*)(?:\s+(?:PK|FK|UK)[\s,A-Za-zА-Яа-яЁё_]*)?$/.exec(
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
    // F-34.2: DFD-диаграммы (```dfd): узлы EXTERNAL/PROCESS/STORE объявляются
    // явными строками, потоки — `Источник -> Приёмник : подпись`. Проверяются
    // дубли узлов, висячие концы потоков, потоки без подписи и изолированные узлы.
    // F-34.2 (остаток): переходы — поток из узла в сам себя и дублирующийся поток.
    id: 'SA-STR-049',
    title: 'DFD-диаграмма: висячий поток, дубль узла, изолированный узел или поток в сам себя',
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
        const seenFlows = new Set<string>();
        for (const flow of flows) {
          const resolved: ({ name: string } | undefined)[] = [];
          for (const rawEndpoint of [flow.from, flow.to]) {
            // В потоках узел можно писать с префиксом типа (`STORE Orders`).
            const endpoint = rawEndpoint.replace(
              /^(?:EXTERNAL|PROCESS|STORE|ВНЕШНЯЯ|ПРОЦЕСС|ХРАНИЛИЩЕ)\s+/i,
              '',
            );
            const node = nodes.get(normName(endpoint));
            resolved.push(node);
            if (!node) {
              push(`DFD: узел «${endpoint}» в потоке не объявлен`, flow.line);
            } else {
              node.flows++;
            }
          }
          if (!flow.label) push('DFD: поток без подписи', flow.line);
          // F-34.2 (остаток): переходы DFD — поток в сам себя и дублирующиеся потоки.
          // (Циклы из нескольких узлов легитимны: PROCESS↔STORE в валидных примерах.)
          const fromNode = resolved[0];
          const toNode = resolved[1];
          if (fromNode && toNode) {
            if (fromNode === toNode) {
              push(`DFD: поток из узла «${fromNode.name}» в сам себя`, flow.line);
            }
            const flowKey = `${normName(fromNode.name)}|${normName(toNode.name)}|${normName(flow.label)}`;
            if (seenFlows.has(flowKey)) {
              push(`DFD: дублирующийся поток «${fromNode.name}» -> «${toNode.name}»`, flow.line);
            } else {
              seenFlows.add(flowKey);
            }
          }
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
    title: 'Таблица решений: пустые ячейки, противоречия или неполные комбинации условий',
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
          let hasEmptyCell = false;
          for (const row of dataRows) {
            const conditionCells = row.cells
              .map((c, i) => (i === outcomeIdx ? '' : normCell(c)))
              .filter((_, i) => i !== outcomeIdx);
            const outcome = normCell(row.cells[outcomeIdx] ?? '');
            if (row.cells.some((c) => c.trim() === '')) {
              hasEmptyCell = true;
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
          // F-43.2: полнота комбинаций условий — декартово произведение различных
          // значений колонок условий; таблицы с wildcard-ячейками («любое») и
          // пустыми ячейками из проверки полноты исключены (don't-care/уже флаги).
          if (!hasEmptyCell) {
            const WILDCARDS = new Set([
              '*',
              '—',
              '-',
              'любое',
              'любые',
              'any',
              'неважно',
              'не важно',
              '×',
            ]);
            const condIdxs = header.map((_, i) => i).filter((i) => i !== outcomeIdx);
            const hasWildcard = dataRows.some((r) =>
              condIdxs.some((ci) => WILDCARDS.has(normCell(r.cells[ci] ?? ''))),
            );
            if (!hasWildcard && condIdxs.length > 0) {
              const distinct = condIdxs.map(
                (ci) => new Set(dataRows.map((r) => normCell(r.cells[ci] ?? ''))),
              );
              const total = distinct.reduce((acc, s) => acc * Math.max(1, s.size), 1);
              const covered = byConditions.size;
              if (total >= 2 && total <= 256 && covered < total) {
                push(
                  `Таблица решений: покрыто ${covered} из ${total} комбинаций условий (не хватает ${total - covered})`,
                  tableStart,
                );
              }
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
    // F-34.2 (остаток): переходы жизненного цикла — activate/deactivate (и +/- в стрелках)
    // сбалансированы, destroy завершает участнику: сообщений после destroy нет.
    id: 'SA-STR-052',
    title: 'UML sequence: висячий участник, дубль участника, незакрытый блок или жизненный цикл',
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
        // F-34.2 (остаток): стек активаций по участнику и уничтоженные участники (destroy).
        const activations = new Map<string, { count: number; line: number; name: string }>();
        const destroyed = new Map<string, number>();
        const bumpActivation = (name: string, delta: 1 | -1, line: number): void => {
          const key = name.toLowerCase();
          const cur = activations.get(key) ?? { count: 0, line, name };
          if (delta === -1 && cur.count === 0) {
            push(`UML: deactivate участника «${name}» без предшествующего activate`, line);
            return;
          }
          cur.count += delta;
          cur.line = delta === 1 ? line : cur.line;
          activations.set(key, cur);
        };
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
          const lifecycle = new RegExp(`^(activate|deactivate|destroy)\\s+(${tokenSrc})`, 'i').exec(
            text,
          );
          if (lifecycle?.[1] && lifecycle[2]) {
            const verb = lifecycle[1].toLowerCase();
            const name = lifecycle[2];
            const key = name.toLowerCase();
            if (verb === 'activate') {
              bumpActivation(name, 1, lineNo);
            } else if (verb === 'deactivate') {
              bumpActivation(name, -1, lineNo);
            } else {
              if (destroyed.has(key)) {
                push(`UML: участник «${name}» уже уничтожен (повторный destroy)`, lineNo);
              }
              destroyed.set(key, lineNo);
              const cur = activations.get(key);
              if (cur) cur.count = 0;
            }
            continue;
          }
          const msg = msgRe2.exec(text);
          if (msg?.[1] && msg?.[2]) {
            const rawTo = msg[2];
            const sign = rawTo.startsWith('+') ? '+' : rawTo.startsWith('-') ? '-' : '';
            const toName = rawTo.replace(/^[+-]/, '');
            messages.push({
              from: msg[1],
              to: toName,
              label: (msg[3] ?? '').trim(),
              line: lineNo,
            });
            // F-34.2 (остаток): уничтоженный участник (destroy) больше не участвует в сообщениях;
            // +/- в стрелке — activate/deactivate получателя.
            if (destroyed.has(toName.toLowerCase())) {
              push(`UML: сообщение уничтоженному участнику «${toName}» после destroy`, lineNo);
            }
            if (
              msg[1].toLowerCase() !== toName.toLowerCase() &&
              destroyed.has(msg[1].toLowerCase())
            ) {
              push(`UML: уничтоженный участник «${msg[1]}» отправляет сообщение`, lineNo);
            }
            if (sign === '+') bumpActivation(toName, 1, lineNo);
            if (sign === '-') bumpActivation(toName, -1, lineNo);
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
        for (const act of activations.values()) {
          if (act.count > 0) {
            push(`UML: активация участника «${act.name}» не закрыта (нет deactivate)`, act.line);
          }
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
      // codeql[js/bad-tag-filter] стрелка UML classDiagram, не HTML-комментарий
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

  {
    // F-33.3 (остаток): позитивная и негативная ветки — отдельные обязательные ветки
    // сценария (opt-in: requirements.requireScenarioBranches). Сверх SA-STR-009
    // (негатив в целом по документу) и SA-STR-042 (только UC): US/UC-документ обязан
    // явно называть обе ветки — «основной/успешный сценарий» и «негативный/альтернативный
    // сценарий» (заголовок или фраза); одного упоминания ошибки недостаточно.
    id: 'SA-STR-054',
    title: 'Сценарий без позитивной или негативной ветки',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.requirements?.requireScenarioBranches) return [];
      const type = doc.frontmatter?.type;
      const id = doc.frontmatter?.id;
      const isScenarioDoc =
        type === 'user-story' || type === 'use-case' || /^(?:US|UC)-/.test(id ?? '');
      if (!isScenarioDoc) return [];
      const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${joinedText(doc)}`;
      const branches: { label: string; re: RegExp }[] = [
        {
          label: 'позитивной ветки',
          re: /(?:основн[A-Za-zА-Яа-яЁё]*|позитивн[A-Za-zА-Яа-яЁё]*|успешн[A-Za-zА-Яа-яЁё]*|положительн[A-Za-zА-Яа-яЁё]*)\s+(?:сценари[A-Za-zА-Яа-яЁё]*|поток[A-Za-zА-Яа-яЁё]*|путь[A-Za-zА-Яа-яЁё]*|исход[A-Za-zА-Яа-яЁё]*)|happy\s*path|main\s+(?:scenario|flow)|primary\s+flow|success\s+(?:scenario|path|case)/i,
        },
        {
          label: 'негативной ветки',
          re: /(?:негативн[A-Za-zА-Яа-яЁё]*|альтернативн[A-Za-zА-Яа-яЁё]*|ошибочн[A-Za-zА-Яа-яЁё]*|отказн[A-Za-zА-Яа-яЁё]*|исключительн[A-Za-zА-Яа-яЁё]*)\s+(?:сценари[A-Za-zА-Яа-яЁё]*|поток[A-Za-zА-Яа-яЁё]*|путь[A-Za-zА-Яа-яЁё]*|ветк[A-Za-zА-Яа-яЁё]*|исход[A-Za-zА-Яа-яЁё]*|случай[A-Za-zА-Яа-яЁё]*)|сценари[A-Za-zА-Яа-яЁё]*\s+ошибк|ветк[A-Za-zА-Яа-яЁё]*\s+ошибк|negative\s+(?:scenario|case|path)|alternative\s+(?:flow|scenario|path)|error\s+(?:scenario|path|case|handling)|failure\s+(?:scenario|path|case)/i,
        },
      ];
      const missing = branches.filter((b) => !b.re.test(haystack)).map((b) => b.label);
      if (missing.length === 0) return [];
      return [
        diag(
          'SA-STR-054',
          `Сценарий без обязательной ветки: нет ${missing.join(' и ')} — назовите основной/успешный и негативный/альтернативный сценарии отдельными разделами`,
          topRange(),
        ),
      ];
    },
  },

  {
    // F-43.3: AC на границе (>=, ≤, «не более», «до N») без негативной ветки
    // за границей и неполные given/when/then-триплеты (opt-in: requireAcBoundaries).
    id: 'SA-STR-056',
    title: 'AC на границе без негативной ветки или неполный given/when/then',
    defaultSeverity: 'warn',
    check: ({ doc, config }) => {
      if (!config.requirements?.requireAcBoundaries) return [];
      const cap = diagCap(config);
      const out: Diagnostic[] = [];
      const push = (msg: string, line: number): void => {
        countCapped(cap, out, () => diag('SA-STR-056', msg, lineRange(line)));
      };
      const lines = doc.source.split('\n');
      for (const range of acSectionRanges(doc)) {
        const items: { line: number; text: string }[] = [];
        for (let i = range.fromLine - 1; i < range.toLine; i++) {
          const line = lines[i] ?? '';
          if (/^\s*([-*]|(\d+)\.)\s+/.test(line)) {
            items.push({ line: i + 1, text: line.replace(/^\s*([-*]|(\d+)\.)\s+/, '').trim() });
          }
        }
        const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${joinedText(doc)}`;
        // Негативная ветка для границы — именно выход за предел/отказ, а не общее «ошибка ввода».
        const NEGATIVE_RE =
          /(превыш|за\s+границ|за\s+предел|сверх|недопустим|недостаточн|отказ|invalid|exceed|outside|reject|negative|error\s+(?:case|path|scenario)|boundary)/i;
        const BOUNDARY_RE =
          /(не\s+более|не\s+менее|не\s+превышает|до\s+\d+|от\s+\d+|более\s+\d+|менее\s+\d+|максимум|минимум|at\s+most|at\s+least|no\s+more\s+than|no\s+less\s+than|above|below|>=|<=|≥|≤)/i;
        const hasNegative = NEGATIVE_RE.test(`${haystack}`);
        for (const item of items) {
          if (BOUNDARY_RE.test(item.text) && !hasNegative) {
            push(
              `AC на границе без негативной ветки: опишите поведение при выходе за границу (отказ/ошибка) — «${item.text.slice(0, 80)}»`,
              item.line,
            );
          }
          // Gherkin-подобная строка: Given/When без Then — неполный триплет.
          // Границы слов — по буквам (ASCII \b не работает для кириллицы).
          const hasGivenWhen =
            /(?<![A-Za-zА-Яа-яЁё])(?:given|дано|если|при\s+условии|when|когда)(?![A-Za-zА-Яа-яЁё])/i.test(
              item.text,
            );
          const hasThen =
            /(?<![A-Za-zА-Яа-яЁё])(?:then|тогда|результат|ожидается)(?![A-Za-zА-Яа-яЁё])/i.test(
              item.text,
            );
          if (hasGivenWhen && !hasThen) {
            push(
              `Неполный given/when/then в AC: нет then/«тогда» — «${item.text.slice(0, 80)}»`,
              item.line,
            );
          }
        }
      }
      finishDiagCap(cap, out, 'SA-STR-056', topRange());
      return out;
    },
  },
];
