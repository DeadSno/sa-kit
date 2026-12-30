import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  acSectionRanges,
  applyBaseline,
  atomicWriteTextFileSync,
  BATCH_FINDINGS_JSON_SCHEMA,
  baseId,
  buildAcMatrix,
  buildDocumentInterviewQuestions,
  buildDraftPrompt,
  buildRequirementGraph,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  buildWorkspaceIndex,
  computeTraceGaps,
  configToJsonSchema,
  createBaseline,
  DRAFT_JSON_SCHEMA,
  DRAFT_KINDS,
  DRAFT_PROMPT_VERSION,
  diagnosticsFromFindings,
  docsOfInputs,
  draftAcFromStory,
  draftMeetingSummary,
  draftTcFromAc,
  FINDINGS_JSON_SCHEMA,
  fetchJsonGuarded,
  fetchOidcAccessToken,
  formatJira,
  graphHotspots,
  graphImpact,
  graphTestSelection,
  graphWhatIfRemove,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  MAX_DOC_BYTES,
  mergeDiagnostics,
  normalizeWorkspacePath,
  oidcConfigured,
  parseDocument,
  planFixes,
  queryGraph,
  type Report,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  saveBaseline,
  TARGET_TEMPLATES,
  TEMPLATES,
  traceRequirements,
  validateDraftProposal,
  validateFindings,
  workspaceFor,
} from '../core/index.js';
import { domainResourceContent } from './domain-prompts.js';

/**
 * P1-54: Jira Cloud REST v3 описывает description как ADF (объект), а не строку.
 * Минимальный конвертер ADF↔текст: абзацы/заголовки/списки/код/таблицы разворачиваются
 * в Markdown-подобный текст; обратно — абзацы и простые списки в ADF paragraph/listItem.
 */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (!node || typeof node !== 'object') return '';
  const n = node as {
    type?: unknown;
    text?: unknown;
    content?: unknown;
    attrs?: { level?: unknown };
  };
  if (n.type === 'text') return typeof n.text === 'string' ? n.text : '';
  if (n.type === 'hardBreak') return '\n';
  if (n.type === 'mention') {
    const attrs = (n.attrs ?? {}) as { text?: unknown; id?: unknown };
    const label = typeof attrs.text === 'string' ? attrs.text : attrs.id;
    return typeof label === 'string' && label ? `@${label.replace(/^@/, '')}` : '';
  }
  const children = Array.isArray(n.content) ? n.content : [];
  const inner = children.map((c) => adfToText(c)).join('');
  switch (n.type) {
    case 'paragraph':
      return inner ? `${inner}\n\n` : '';
    case 'heading': {
      const level =
        typeof n.attrs?.level === 'number' ? Math.min(6, Math.max(1, n.attrs.level)) : 2;
      return inner ? `${'#'.repeat(level)} ${inner}\n\n` : '';
    }
    case 'bulletList':
      return `${children.map((c) => adfToText(c)).join('')}\n`;
    case 'orderedList':
      return `${children.map((c, i) => adfToText(c).replace(/^- /, `${i + 1}. `)).join('')}\n`;
    case 'listItem':
      return inner ? `- ${inner.replace(/\n+$/g, '')}\n` : '';
    case 'codeBlock':
      return inner ? `\`\`\`\n${inner.replace(/\n+$/g, '')}\n\`\`\`\n\n` : '';
    case 'blockquote':
      return inner
        ? `${inner
            .replace(/\n+$/g, '')
            .split('\n')
            .map((l) => (l ? `> ${l}` : '>'))
            .join('\n')}\n\n`
        : '';
    case 'table':
      return `${children
        .map((row) =>
          Array.isArray((row as { content?: unknown }).content)
            ? `| ${(row as { content: unknown[] }).content.map((c) => adfToText(c).replace(/\n+/g, ' ').trim()).join(' | ')} |\n`
            : '',
        )
        .join('')}\n`;
    default:
      // doc и прочие контейнеры: дети как есть; inline-узлы без content уже обработаны выше.
      return inner;
  }
}

/** Текст → минимальный ADF (paragraph/text; списки `- `и `1.` — bullet/orderedList). */
export function textToAdf(text: string): Record<string, unknown> {
  const para = (value: string): Record<string, unknown> => ({
    type: 'paragraph',
    content: value
      ? value
          .split('\n')
          .flatMap((line, i) =>
            i === 0
              ? [{ type: 'text', text: line }]
              : [{ type: 'hardBreak' }, { type: 'text', text: line }],
          )
      : [],
  });
  const content: Record<string, unknown>[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const lines = trimmed.split('\n');
    const bullet = lines.filter((l) => /^\s*[-*]\s+/.test(l));
    const ordered = lines.filter((l) => /^\s*\d+[.)]\s+/.test(l));
    if (bullet.length === lines.length) {
      content.push({
        type: 'bulletList',
        content: bullet.map((l) => ({
          type: 'listItem',
          content: [para(l.replace(/^\s*[-*]\s+/, ''))],
        })),
      });
    } else if (ordered.length === lines.length) {
      content.push({
        type: 'orderedList',
        content: ordered.map((l) => ({
          type: 'listItem',
          content: [para(l.replace(/^\s*\d+[.)]\s+/, ''))],
        })),
      });
    } else {
      content.push(para(trimmed));
    }
  }
  return {
    type: 'doc',
    version: 1,
    content: content.length > 0 ? content : [{ type: 'paragraph', content: [] }],
  };
}

/** Конфиг через WorkspaceContext (F-01): кэш по mtime в рамках процесса. */
function loadConfigCached(root: string): SaKitConfig {
  return workspaceFor(root).getConfig();
}
function isWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return resolve(root);
  }
}

function resolveConfined(root: string, rel: string): string {
  if (isAbsolute(rel)) throw new Error(`Абсолютный путь вне корня воркспейса запрещён: ${rel}`);
  const base = realRoot(root);
  const abs = resolve(base, rel);
  if (!isWithin(base, abs)) throw new Error(`Путь вне корня воркспейса запрещён: ${rel}`);
  // Защита от symlink внутри root, указывающего наружу.
  try {
    const real = realpathSync(abs);
    if (isWithin(base, real)) return real;
  } catch {
    // Файл ещё не существует — проверяем ближайший существующий предок.
    // P1-38: если предок существует, но realpath уводит наружу (junction/symlink),
    // сразу отклоняем; раньше parent не двигался и цикл зависал навсегда.
    let parent = dirname(abs);
    while (isWithin(base, parent)) {
      try {
        if (isWithin(base, realpathSync(parent))) return abs;
        throw new Error(`Симлинк вне корня воркспейса запрещён: ${rel}`);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Симлинк вне корня')) throw err;
        parent = dirname(parent);
      }
    }
  }
  throw new Error(`Симлинк вне корня воркспейса запрещён: ${rel}`);
}

interface DocInput {
  path: string;
  source: string;
}

export function resolveDoc(root: string, args: Record<string, unknown>): DocInput {
  if (typeof args.content === 'string') {
    // P2-100: лимит в байтах UTF-8, как в ядре и LSP (раньше — .length в UTF-16 units:
    // кириллический документ на 800 КБ проходил под лимит 512 000).
    if (Buffer.byteLength(args.content, 'utf8') > MAX_DOC_BYTES)
      throw new Error('Документ превышает лимит 512KB');
    if (typeof args.path === 'string' && args.path !== '') {
      // content-режим не читает файл, но путь всё равно обязан быть внутри воркспейса.
      const abs = resolveConfined(root, args.path);
      return { path: relative(realRoot(root), abs).replaceAll('\\', '/'), source: args.content };
    }
    return { path: '<mcp>', source: args.content };
  }
  if (typeof args.path === 'string') {
    const abs = resolveConfined(root, args.path);
    const st = statSync(abs);
    if (!st.isFile()) throw new Error(`Не файл: ${args.path}`);
    if (st.size > MAX_DOC_BYTES) throw new Error('Документ превышает лимит 512KB');
    // P1-37: канонический относительный POSIX-путь (как в content-режиме выше),
    // иначе `./a.md`/`sub/../a.md` дублируют файл в индексе → ложный SA-STR-003.
    return {
      path: relative(realRoot(root), abs).replaceAll('\\', '/'),
      source: readFileSync(abs, 'utf8'),
    };
  }
  throw new Error('Укажите content или path');
}

function workspaceInputs(root: string, target?: DocInput | DocInput[]): DocInput[] {
  return workspaceFor(root).listInputs(target ? (Array.isArray(target) ? target : [target]) : []);
}

/** Нормализация пути документа батча (P1-37): единый ключ воркспейса, `./` и `..`-сегменты свёрнуты. */
function normalizeDocPath(p: string): string {
  return normalizeWorkspacePath(p);
}

/** Линтует целевой документ против полного индекса воркспейса (F-01). */
export function lintAgainstWorkspace(root: string, target: DocInput): Report {
  return workspaceFor(root).lintDocument(target);
}
/** Проверка docHash из sa_semantic_start/sa_plan_fixes: документ не изменился (TOCTOU). */
function assertDocHash(source: string, expected: unknown, path: string): void {
  if (typeof expected !== 'string' || expected === '') return;
  const actual = createHash('sha256').update(source).digest('hex');
  if (actual !== expected) {
    throw new Error(
      `docHash не совпадает для ${path}: документ изменился после plan/semantic_start, повторите операцию`,
    );
  }
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  root: string,
): Promise<unknown> {
  const config: SaKitConfig = loadConfigCached(root);
  switch (name) {
    case 'sa_lint_structural': {
      const doc = resolveDoc(root, args);
      return lintAgainstWorkspace(root, doc);
    }
    case 'sa_semantic_start': {
      const doc = resolveDoc(root, args);
      const parsed = parseDocument(doc.path, doc.source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      });
      return {
        docHash: createHash('sha256').update(doc.source).digest('hex'),
        prompt: buildSemanticPrompt({
          id: parsed.frontmatter?.id ?? null,
          path: doc.path,
          source: doc.source,
        }),
        outputSchema: FINDINGS_JSON_SCHEMA,
        privacyNote:
          'sa-kit не отправляет документ в сеть в этом режиме; решает модель вашего MCP-клиента.',
      };
    }
    case 'sa_semantic_submit': {
      const doc = resolveDoc(root, args);
      assertDocHash(doc.source, args.docHash, doc.path);
      const parsed = parseDocument(doc.path, doc.source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      });
      const validated = validateFindings(args.findings, doc.source, {
        allowErrorSeverity: args.allowErrorSeverity === true,
      });
      const structural = lintAgainstWorkspace(root, doc);
      const diags = diagnosticsFromFindings(validated.findings, doc.source);
      const report = mergeDiagnostics(structural, doc.path, diags, config);
      return {
        report,
        semantic: { accepted: validated.findings.length, dropped: validated.dropped },
        requirementId: parsed.frontmatter?.id ?? null,
      };
    }
    case 'sa_draft_start': {
      // F-36.1: промпт черновика для хост-модели; ядро ничего не пишет.
      const kind = typeof args.kind === 'string' ? args.kind : '';
      if (!(DRAFT_KINDS as readonly string[]).includes(kind)) {
        throw new Error(
          `sa_draft_start: неизвестный kind "${kind}", ожидается ${DRAFT_KINDS.join(', ')}`,
        );
      }
      const doc = resolveDoc(root, args);
      const parsed = parseDocument(doc.path, doc.source, {
        fieldMap: config.frontmatterFieldMap,
        prefixes: config.ids.prefixes,
      });
      return {
        kind,
        docHash: createHash('sha256').update(doc.source).digest('hex'),
        promptVersion: DRAFT_PROMPT_VERSION,
        prompt: buildDraftPrompt(kind as (typeof DRAFT_KINDS)[number], {
          source: doc.source,
          path: doc.path,
        }),
        outputSchema: DRAFT_JSON_SCHEMA,
        ...(kind === 'tc-from-ac'
          ? { deterministicDraft: draftTcFromAc(parsed) }
          : kind === 'ac-from-story'
            ? { deterministicDraft: draftAcFromStory(parsed) }
            : kind === 'meeting-summary'
              ? { deterministicDraft: draftMeetingSummary(parsed) }
              : {}),
        privacyNote:
          'sa-kit не отправляет документ в сеть в этом режиме; решает модель вашего MCP-клиента.',
      };
    }
    case 'sa_draft_submit': {
      // F-36.2: валидация кандидатов модели по источнику; applied всегда false — запись только вручную человеком.
      const doc = resolveDoc(root, args);
      assertDocHash(doc.source, args.docHash, doc.path);
      const rawProposal = Array.isArray(args.proposal) ? { items: args.proposal } : args.proposal;
      const validated = validateDraftProposal(rawProposal, doc.source);
      return {
        proposals: validated.proposals,
        dropped: validated.dropped,
        applied: false,
        docHash: createHash('sha256').update(doc.source).digest('hex'),
      };
    }
    case 'sa_semantic_start_batch': {
      const paths = args.paths;
      if (
        !Array.isArray(paths) ||
        paths.length === 0 ||
        paths.length > 10 ||
        paths.some((p) => typeof p !== 'string')
      ) {
        throw new Error('paths: массив из 1..10 строковых путей');
      }
      // Дубли путей в батче схлопываем (P0-18): один документ — один раз в промпте.
      const uniquePaths = [...new Set((paths as string[]).map(normalizeDocPath))];
      const docs = uniquePaths.map((p) => resolveDoc(root, { path: p }));
      if (docs.reduce((sum, d) => sum + d.source.length, 0) > 1_000_000) {
        throw new Error('Суммарный размер документов превышает лимит 1MB');
      }
      return {
        documents: docs.map((d) => ({
          path: d.path,
          docHash: createHash('sha256').update(d.source).digest('hex'),
        })),
        prompt: buildSemanticBatchPrompt(
          docs.map((d) => ({
            id:
              parseDocument(d.path, d.source, {
                fieldMap: config.frontmatterFieldMap,
                prefixes: config.ids.prefixes,
              }).frontmatter?.id ?? null,
            path: d.path,
            source: d.source,
          })),
        ),
        outputSchema: BATCH_FINDINGS_JSON_SCHEMA,
        privacyNote:
          'sa-kit не отправляет документы в сеть в этом режиме; решает модель вашего MCP-клиента.',
      };
    }
    case 'sa_semantic_submit_batch': {
      const entries = args.documents;
      if (!Array.isArray(entries) || entries.length === 0 || entries.length > 10) {
        throw new Error('documents: массив из 1..10 элементов {path|content, findings}');
      }
      const items = entries.map((e) => {
        if (!e || typeof e !== 'object') throw new Error('Элемент documents должен быть объектом');
        const entry = e as Record<string, unknown>;
        return { entry, doc: resolveDoc(root, entry) };
      });
      if (items.reduce((sum, i) => sum + i.doc.source.length, 0) > 1_000_000) {
        throw new Error('Суммарный размер документов превышает лимит 1MB');
      }
      // Дедупликация по пути (P0-18): документы батча идут в воркспейс заменами
      // по пути (как один документ), а не дописываются к полному корпусу второй
      // копией; повторяющийся путь объединяет findings всех его вхождений.
      interface BatchGroup {
        doc: DocInput;
        diags: ReturnType<typeof diagnosticsFromFindings>;
        seenDiags: Set<string>;
        accepted: number;
        dropped: number;
      }
      const diagKey = (d: ReturnType<typeof diagnosticsFromFindings>[number]): string =>
        JSON.stringify([
          d.ruleId,
          d.severity,
          d.message,
          d.range.start.line,
          d.range.start.column,
          d.range.end.line,
          d.range.end.column,
          d.suggestion ?? '',
        ]);
      const groups = new Map<string, BatchGroup>();
      items.forEach(({ entry, doc }, index) => {
        assertDocHash(doc.source, entry.docHash, doc.path);
        const validated = validateFindings(entry.findings, doc.source, {
          allowErrorSeverity: args.allowErrorSeverity === true,
        });
        // Анонимные content-документы без пути различаем синтетическими путями,
        // иначе они схлопывались бы в один '<mcp>' с чужими находками.
        const path = doc.path === '<mcp>' ? `<mcp-${index + 1}>` : normalizeDocPath(doc.path);
        const group = groups.get(path);
        const fresh = diagnosticsFromFindings(validated.findings, doc.source).filter((d) => {
          const key = diagKey(d);
          if (group?.seenDiags.has(key)) return false;
          group?.seenDiags.add(key);
          return true;
        });
        if (group) {
          group.doc = { path, source: doc.source };
          group.diags.push(...fresh);
          group.accepted += fresh.length;
          group.dropped += validated.dropped;
        } else {
          groups.set(path, {
            doc: { path, source: doc.source },
            diags: fresh,
            seenDiags: new Set(fresh.map(diagKey)),
            accepted: fresh.length,
            dropped: validated.dropped,
          });
        }
      });
      const uniqueDocs = [...groups.values()];
      let report = runStructural(
        workspaceInputs(
          root,
          uniqueDocs.map((g) => g.doc),
        ),
        config,
        { rootDir: realRoot(root) },
      );
      const perDocument: {
        path: string;
        requirementId: string | null;
        accepted: number;
        dropped: number;
      }[] = [];
      for (const group of uniqueDocs) {
        report = mergeDiagnostics(report, group.doc.path, group.diags, config);
        perDocument.push({
          path: group.doc.path,
          requirementId:
            parseDocument(group.doc.path, group.doc.source, {
              fieldMap: config.frontmatterFieldMap,
              prefixes: config.ids.prefixes,
            }).frontmatter?.id ?? null,
          accepted: group.accepted,
          dropped: group.dropped,
        });
      }
      return { report, perDocument };
    }
    case 'sa_list_rules':
      return {
        structural: listRuleDefinitions(),
        semantic: SEMANTIC_RULES.map((r) => ({
          id: r.id,
          title: r.title,
          defaultSeverity: 'warn',
        })),
      };
    case 'sa_trace_requirements': {
      const codeRoot = typeof args.root === 'string' ? resolveConfined(root, args.root) : root;
      // P2-44: входы требований — через WorkspaceContext.listInputs (config.include,
      // exclude, кап 512 КБ и озвучивание пропущенных), а не прямой fg+readFileSync.
      const ctx = workspaceFor(root);
      const mdInputs = ctx.listInputs();
      const ids = [
        ...buildWorkspaceIndex(
          mdInputs.map((i) =>
            parseDocument(i.path, i.source, {
              fieldMap: config.frontmatterFieldMap,
              prefixes: config.ids.prefixes,
            }),
          ),
        ).keys(),
      ];
      const includeDocs = args.includeDocs === true;
      const junitFiles = Array.isArray(args.junitFiles)
        ? args.junitFiles
            .filter((p): p is string => typeof p === 'string')
            .map((p) => resolveConfined(root, p))
        : undefined;
      const trace = await traceRequirements({
        rootDir: codeRoot,
        requirementIds: ids,
        exclude: config.exclude,
        includeDocs,
        excludeDocs: includeDocs ? config.include : undefined,
        junitFiles,
        prefixes: config.ids.prefixes,
      });
      // P2-58: пропущенные по размеру — и документы требований (512 КБ), и код/тесты (1 МБ).
      const skippedLarge = [...(trace.skippedLarge ?? []), ...ctx.lastSkippedLarge];
      return skippedLarge.length > 0 ? { ...trace, skippedLarge } : trace;
    }
    case 'sa_trace_impact': {
      // F-30.3: транзитивный impact узла графа требований.
      const targetId = typeof args.id === 'string' ? args.id : '';
      if (!targetId) throw new Error('sa_trace_impact требует id');
      const docs = docsOfInputs(workspaceFor(root).listInputs(), config);
      const graph = buildRequirementGraph(docs);
      if (!graph.nodes.some((n) => n.id === baseId(targetId))) {
        throw new Error(`Неизвестный узел графа для sa_trace_impact: ${targetId}`);
      }
      return { id: baseId(targetId), impact: graphImpact(graph, targetId) };
    }
    case 'sa_trace_matrix': {
      // F-32.3 QA-контур: матрица требование×тест и AC×TC по трейсеру.
      const codeRoot = typeof args.root === 'string' ? resolveConfined(root, args.root) : root;
      const docs = docsOfInputs(workspaceFor(root).listInputs(), config);
      const ids = [...buildWorkspaceIndex(docs).keys()];
      const includeDocs = args.includeDocs === true;
      const junitFiles = Array.isArray(args.junitFiles)
        ? args.junitFiles
            .filter((p): p is string => typeof p === 'string')
            .map((p) => resolveConfined(root, p))
        : undefined;
      const trace = await traceRequirements({
        rootDir: codeRoot,
        requirementIds: ids,
        exclude: config.exclude,
        includeDocs,
        excludeDocs: includeDocs ? config.include : undefined,
        junitFiles,
        prefixes: config.ids.prefixes,
      });
      return {
        coverage: trace.coverage,
        requirements: trace.requirements.map((r) => ({
          id: r.id,
          covered: r.refs.some((x) => x.status !== 'skipped'),
          passed: r.refs.some(
            (x) => x.status === undefined || x.status === 'passed' || x.status === 'unknown',
          ),
          tests: trace.tests.filter((t) => t.requirements.includes(r.id)).map((t) => t.name),
        })),
        ac: buildAcMatrix(trace, docs),
      };
    }
    case 'sa_trace_gaps': {
      // F-30.3: пробелы покрытия (без тестов / AC без TC / orphan-тесты / циклы).
      const codeRoot = typeof args.root === 'string' ? resolveConfined(root, args.root) : root;
      const ctx = workspaceFor(root);
      const mdInputs = ctx.listInputs();
      const docs = docsOfInputs(mdInputs, config);
      const ids = [...buildWorkspaceIndex(docs).keys()];
      const includeDocs = args.includeDocs === true;
      const junitFiles = Array.isArray(args.junitFiles)
        ? args.junitFiles
            .filter((p): p is string => typeof p === 'string')
            .map((p) => resolveConfined(root, p))
        : undefined;
      const trace = await traceRequirements({
        rootDir: codeRoot,
        requirementIds: ids,
        exclude: config.exclude,
        includeDocs,
        excludeDocs: includeDocs ? config.include : undefined,
        junitFiles,
        prefixes: config.ids.prefixes,
      });
      const graph = buildRequirementGraph(docs);
      return { gaps: computeTraceGaps(trace, docs, graph), coverage: trace.coverage };
    }
    case 'sa_plan_fixes': {
      const doc = resolveDoc(root, args);
      const onlyRule = typeof args.onlyRule === 'string' ? args.onlyRule : undefined;
      const workspace = workspaceInputs(root, doc);
      const [result] = planFixes([doc], config, { onlyRule, workspaceInputs: workspace });
      return {
        files: result ? [result] : [],
        docHash: createHash('sha256').update(doc.source).digest('hex'),
        ...(result?.skippedReason ? { skippedReason: result.skippedReason } : {}),
      };
    }
    case 'sa_apply_fix': {
      if (typeof args.path !== 'string' || args.path === '') {
        throw new Error('sa_apply_fix требует path (content-режим не пишет файлы)');
      }
      const abs = resolveConfined(root, args.path);
      const doc = resolveDoc(root, { path: args.path });
      assertDocHash(doc.source, args.docHash, doc.path);
      const onlyRule = typeof args.onlyRule === 'string' ? args.onlyRule : undefined;
      const workspace = workspaceInputs(root, doc);
      const [result] = planFixes([doc], config, { onlyRule, workspaceInputs: workspace });
      if (result?.changed) atomicWriteTextFileSync(abs, result.source);
      return {
        path: doc.path,
        changed: result?.changed ?? false,
        appliedRules: result?.appliedRules ?? [],
        ...(result?.skippedReason ? { skippedReason: result.skippedReason } : {}),
      };
    }
    case 'sa_sync_jira': {
      // F-35.1: разрешение конфликтов и владелец истины статусов для pull/bidirectional.
      const conflictPolicy =
        args.conflictPolicy === 'skip'
          ? 'skip'
          : args.conflictPolicy === 'source-wins'
            ? 'source-wins'
            : 'report';
      const sourceOfTruth = args.sourceOfTruth === 'local' ? 'local' : 'tracker';
      const applyConflictResolution = (
        syncResult: Record<string, unknown>,
      ): Record<string, unknown> => {
        const docs = syncResult.documents as
          | { path: string; content: string; status?: string }[]
          | undefined;
        if (!docs || docs.length === 0) return syncResult;
        const cfg = loadConfigCached(root);
        const localDocs = docsOfInputs(workspaceFor(root).listInputs(), cfg);
        const byTitle = new Map<string, string>();
        for (const d of localDocs) {
          const title = typeof d.frontmatter?.title === 'string' ? d.frontmatter.title.trim() : '';
          const status =
            typeof d.frontmatter?.status === 'string' ? d.frontmatter.status.trim() : '';
          if (title && status) byTitle.set(title.toLowerCase(), status);
        }
        const conflicts: {
          path: string;
          trackerStatus?: string;
          localStatus?: string;
          resolution: string;
        }[] = [];
        const kept = [];
        for (const doc of docs) {
          const titleMatch = /^# (.+)$/m.exec(doc.content)?.[1]?.trim().toLowerCase() ?? '';
          const localStatus = byTitle.get(titleMatch);
          const trackerStatus = doc.status;
          if (localStatus && trackerStatus && localStatus !== trackerStatus) {
            const resolution =
              sourceOfTruth === 'local'
                ? 'локальный статус (sourceOfTruth=local)'
                : 'статус трекера (sourceOfTruth=tracker)';
            conflicts.push({
              path: doc.path,
              trackerStatus,
              localStatus,
              resolution:
                conflictPolicy === 'skip' ? 'пропущено (conflictPolicy=skip)' : resolution,
            });
            if (conflictPolicy === 'skip') continue;
            if (sourceOfTruth === 'local') doc.status = localStatus;
          }
          kept.push(doc);
        }
        syncResult.documents = kept;
        syncResult.pulled = kept.length;
        syncResult.conflicts = conflicts;
        return syncResult;
      };
      // Сетевой инструмент: egress через общий контур семантики (P0-16),
      // при privacy=local-only допускаются только loopback-стабы.
      const tracker =
        args.tracker === 'youtrack'
          ? 'youtrack'
          : args.tracker === 'gitlab'
            ? 'gitlab'
            : args.tracker === 'ado' || args.tracker === 'azure-devops'
              ? 'ado'
              : args.tracker === 'confluence'
                ? 'confluence'
                : args.tracker === 'notion'
                  ? 'notion'
                  : 'jira';
      const syncMode = typeof args.syncMode === 'string' ? args.syncMode : 'push';
      // F-35.1: dry-run — читаем, но не пишем в трекер.
      const dryRun = args.dryRun === true;
      const audit: string[] = [];
      const syncProjectKey = typeof args.projectKey === 'string' ? args.projectKey : '';
      if (!syncProjectKey) throw new Error('sa_sync_jira требует projectKey');
      const keyRe =
        tracker === 'jira'
          ? /^[A-Z][A-Z0-9_]*$/
          : tracker === 'gitlab'
            ? /^[A-Za-z0-9][A-Za-z0-9_./-]*$/
            : tracker === 'ado'
              ? /^[A-Za-z0-9][A-Za-z0-9 _.-]*$/
              : tracker === 'confluence'
                ? /^[A-Za-z][A-Za-z0-9_-]*$/
                : tracker === 'notion'
                  ? /^[A-Za-z0-9][A-Za-z0-9-]*$/
                  : /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
      if (!keyRe.test(syncProjectKey)) {
        throw new Error(`sa_sync_jira: некорректный projectKey "${syncProjectKey}"`);
      }
      const privacy = config.privacy;
      const oneLine = (s: string): string =>
        s
          .replace(/[\r\n]+/g, ' ')
          .replace(/^\s*#+\s*/, '')
          .trim() || 'Без названия';
      // P2-43: глобальная замена всех `---`-строк (без /g заменялся только первый).
      const safeBody = (s: string): string =>
        s.replace(/\r\n?/g, '\n').replace(/^---$/gm, '--- ').trim();
      // P2-43: внешний ключ трекера не должен ломать frontmatter или путь pull.
      const safePullKey = (raw: string): string => {
        const cleaned = raw
          .replace(/[^A-Za-z0-9_.-]/g, '_')
          .replace(/\.{2,}/g, '_')
          .replace(/^\.+/, '')
          .trim();
        return /^[A-Za-z0-9]/.test(cleaned) ? cleaned.slice(0, 80) : 'ISSUE';
      };
      const exportedIssues = (): { key: string; fields: Record<string, unknown> }[] => {
        const cfg = loadConfigCached(root);
        const docs = docsOfInputs(workspaceFor(root).listInputs(), cfg);
        return (
          JSON.parse(formatJira(docs)) as {
            issues: { key: string; fields: Record<string, unknown> }[];
          }
        ).issues;
      };
      if (tracker === 'ado') {
        // F-35.1: Azure DevOps Work Items (WIQL + batch) по PAT (Basic, пустой пользователь).
        const adoBase = process.env.AZURE_DEVOPS_BASE_URL?.replace(/\/$/, '');
        const adoToken =
          process.env.AZURE_DEVOPS_TOKEN ||
          (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
        if (!adoBase || !adoToken) {
          throw new Error(
            'sa_sync_jira (ado) требует env AZURE_DEVOPS_BASE_URL, AZURE_DEVOPS_TOKEN',
          );
        }
        const adoAuth = Buffer.from(`:${adoToken}`).toString('base64');
        const adoFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
          fetchJsonGuarded(
            adoBase,
            path,
            {
              ...init,
              headers: {
                authorization: `Basic ${adoAuth}`,
                accept: 'application/json',
                'content-type': 'application/json',
                ...(init.headers ?? {}),
              },
            },
            privacy,
          );
        const adoResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
          dryRun,
        };
        interface AdoWorkItem {
          id: number;
          fields?: Record<string, unknown>;
        }
        const projectEnc = encodeURIComponent(syncProjectKey);
        const adoQuery = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = '${syncProjectKey.replaceAll("'", "''")}' ORDER BY [System.Id]`;
        const wiql = (await adoFetch(`/${projectEnc}/_apis/wit/wiql?api-version=7.1`, {
          method: 'POST',
          body: JSON.stringify({ query: adoQuery }),
        })) as { workItems?: { id: number }[] };
        const ids = (wiql.workItems ?? []).map((w) => w.id).filter((id) => Number.isFinite(id));
        const items: AdoWorkItem[] = [];
        for (let start = 0; start < ids.length; start += 100) {
          const chunk = ids.slice(start, start + 100);
          if (chunk.length === 0) continue;
          const batch = (await adoFetch(
            `/_apis/wit/workitems?ids=${chunk.join(',')}&fields=${encodeURIComponent('System.Id,System.Title,System.Description,System.State,System.WorkItemType')}&api-version=7.1`,
          )) as { value?: AdoWorkItem[] };
          if (Array.isArray(batch.value)) items.push(...batch.value);
        }
        const fieldText = (item: AdoWorkItem, field: string): string => {
          const v = item.fields?.[field];
          return typeof v === 'string' ? v : '';
        };
        const plainDescription = (item: AdoWorkItem): string =>
          fieldText(item, 'System.Description').replace(/<[^>]+>/g, ' ');
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          adoResult.documents = items.map((item) => {
            const key = safePullKey(
              `ADO-${syncProjectKey.replace(/[^A-Za-z0-9]/g, '_')}-${item.id}`,
            );
            const summary = oneLine(fieldText(item, 'System.Title') || key);
            return {
              path: `${key}.md`,
              content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(plainDescription(item))}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
              status: fieldText(item, 'System.State') || 'New',
            };
          });
          adoResult.pulled = items.length;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const bySummary = new Map<string, number>();
          for (const item of items) {
            const title = fieldText(item, 'System.Title');
            if (title && Number.isFinite(item.id)) bySummary.set(title, item.id);
          }
          const patchBody = (summary: string, description: string, op: string): string =>
            JSON.stringify([
              { op, path: '/fields/System.Title', value: summary },
              { op, path: '/fields/System.Description', value: description },
            ]);
          let created = 0;
          let updated = 0;
          for (const issue of exportedIssues()) {
            const summary = oneLine(String(issue.fields.summary ?? issue.key));
            const description = safeBody(String(issue.fields.description ?? ''));
            const existingId = bySummary.get(summary);
            if (existingId !== undefined) {
              audit.push(`PATCH workitem ${existingId}`);
              if (!dryRun) {
                await adoFetch(`/_apis/wit/workitems/${existingId}?api-version=7.1`, {
                  method: 'PATCH',
                  headers: { 'content-type': 'application/json-patch+json' },
                  body: patchBody(summary, description, 'replace'),
                });
              }
              updated++;
            } else {
              audit.push(`POST workitem ${summary}`);
              if (!dryRun) {
                await adoFetch(`/${projectEnc}/_apis/wit/workitems/$User%20Story?api-version=7.1`, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json-patch+json' },
                  body: patchBody(summary, description, 'add'),
                });
              }
              created++;
            }
          }
          adoResult.pushed = created + updated;
          adoResult.created = created;
          adoResult.updated = updated;
        }
        adoResult.audit = audit;
        return applyConflictResolution(adoResult);
      }
      if (tracker === 'confluence') {
        // F-35.1: Confluence pages по spaceKey; auth — Basic email:token или Bearer PAT.
        const cfBase = process.env.CONFLUENCE_BASE_URL?.replace(/\/$/, '');
        const cfToken =
          process.env.CONFLUENCE_TOKEN ||
          (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
        const cfEmail = process.env.CONFLUENCE_EMAIL;
        if (!cfBase || !cfToken) {
          throw new Error(
            'sa_sync_jira (confluence) требует env CONFLUENCE_BASE_URL, CONFLUENCE_TOKEN',
          );
        }
        const cfAuth = cfEmail
          ? `Basic ${Buffer.from(`${cfEmail}:${cfToken}`).toString('base64')}`
          : `Bearer ${cfToken}`;
        const cfFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
          fetchJsonGuarded(
            cfBase,
            path,
            {
              ...init,
              headers: {
                authorization: cfAuth,
                accept: 'application/json',
                'content-type': 'application/json',
                ...(init.headers ?? {}),
              },
            },
            privacy,
          );
        const cfResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
          dryRun,
        };
        interface ConfluencePage {
          id?: string;
          title?: string;
          version?: { number?: number };
          body?: { storage?: { value?: string } };
        }
        const pages: ConfluencePage[] = [];
        for (let start = 0; start < 10_000; start += 100) {
          const data = (await cfFetch(
            `/wiki/rest/api/content?type=page&spaceKey=${encodeURIComponent(syncProjectKey)}&expand=body.storage,version&limit=100&start=${start}`,
          )) as { results?: ConfluencePage[] };
          const rows = data.results ?? [];
          pages.push(...rows);
          if (rows.length < 100) break;
        }
        const plainHtml = (html: string): string =>
          html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          cfResult.documents = pages.map((page) => {
            const key = safePullKey(`CF-${syncProjectKey}-${page.id ?? '0'}`);
            const summary = oneLine(page.title ?? key);
            return {
              path: `${key}.md`,
              content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(plainHtml(page.body?.storage?.value ?? ''))}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
              status: 'current',
            };
          });
          cfResult.pulled = pages.length;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const byTitle = new Map<string, ConfluencePage>();
          for (const page of pages) {
            if (page.title && page.id) byTitle.set(page.title, page);
          }
          let created = 0;
          let updated = 0;
          for (const issue of exportedIssues()) {
            const summary = oneLine(String(issue.fields.summary ?? issue.key));
            const description = safeBody(String(issue.fields.description ?? ''));
            const existing = byTitle.get(summary);
            const body = {
              type: 'page',
              title: summary,
              space: { key: syncProjectKey },
              body: { storage: { value: description, representation: 'storage' } },
            };
            if (existing?.id) {
              audit.push(`PUT page ${existing.id}`);
              if (!dryRun) {
                await cfFetch(`/wiki/rest/api/content/${existing.id}`, {
                  method: 'PUT',
                  body: JSON.stringify({
                    ...body,
                    id: existing.id,
                    version: { number: (existing.version?.number ?? 1) + 1 },
                  }),
                });
              }
              updated++;
            } else {
              audit.push(`POST page ${summary}`);
              if (!dryRun) {
                await cfFetch('/wiki/rest/api/content', {
                  method: 'POST',
                  body: JSON.stringify(body),
                });
              }
              created++;
            }
          }
          cfResult.pushed = created + updated;
          cfResult.created = created;
          cfResult.updated = updated;
        }
        cfResult.audit = audit;
        return applyConflictResolution(cfResult);
      }
      if (tracker === 'notion') {
        // F-35.1: Notion database по database_id (projectKey); заголовок — title-свойство страницы.
        const notionBase = (process.env.NOTION_BASE_URL ?? 'https://api.notion.com').replace(
          /\/$/,
          '',
        );
        const notionToken =
          process.env.NOTION_TOKEN ||
          (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
        if (!notionToken) {
          throw new Error(
            'sa_sync_jira (notion) требует env NOTION_TOKEN (NOTION_BASE_URL опционален)',
          );
        }
        const notionFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
          fetchJsonGuarded(
            notionBase,
            path,
            {
              ...init,
              headers: {
                authorization: `Bearer ${notionToken}`,
                'notion-version': '2022-06-28',
                accept: 'application/json',
                'content-type': 'application/json',
                ...(init.headers ?? {}),
              },
            },
            privacy,
          );
        const notionResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
          dryRun,
        };
        interface NotionProp {
          type?: string;
          title?: { plain_text?: string }[];
          rich_text?: { plain_text?: string }[];
          select?: { name?: string } | null;
        }
        interface NotionPage {
          id?: string;
          properties?: Record<string, NotionProp>;
        }
        const plainTexts = (arr?: { plain_text?: string }[]): string =>
          (arr ?? []).map((t) => t.plain_text ?? '').join('');
        const titlePropOf = (page: NotionPage): { key: string; text: string } => {
          for (const [key, prop] of Object.entries(page.properties ?? {})) {
            if (prop.type === 'title') return { key, text: plainTexts(prop.title) };
          }
          return { key: 'Name', text: '' };
        };
        const descOf = (page: NotionPage): string => {
          for (const prop of Object.values(page.properties ?? {})) {
            if (prop.type === 'rich_text') return plainTexts(prop.rich_text);
          }
          return '';
        };
        const statusOf = (page: NotionPage): string => {
          for (const prop of Object.values(page.properties ?? {})) {
            if (prop.type === 'select' && prop.select?.name) return prop.select.name;
          }
          return 'open';
        };
        const pages: NotionPage[] = [];
        let cursor: string | undefined;
        for (let pageNum = 0; pageNum < 100; pageNum++) {
          const data = (await notionFetch(`/v1/databases/${syncProjectKey}/query`, {
            method: 'POST',
            body: JSON.stringify({
              page_size: 100,
              ...(cursor ? { start_cursor: cursor } : {}),
            }),
          })) as { results?: NotionPage[]; has_more?: boolean; next_cursor?: string | null };
          const rows = data.results ?? [];
          pages.push(...rows);
          if (!data.has_more || !data.next_cursor) break;
          cursor = data.next_cursor;
        }
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          notionResult.documents = pages.map((page) => {
            const key = safePullKey(`NOTION-${page.id ?? 'page'}`);
            const summary = oneLine(titlePropOf(page).text || key);
            return {
              path: `${key}.md`,
              content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(descOf(page))}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
              status: statusOf(page),
            };
          });
          notionResult.pulled = pages.length;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const bySummary = new Map<string, NotionPage>();
          for (const page of pages) {
            const title = titlePropOf(page).text;
            if (title && page.id) bySummary.set(title, page);
          }
          const titleKey = pages.length > 0 ? titlePropOf(pages[0] as NotionPage).key : 'Name';
          const paragraph = (text: string) => ({
            object: 'block',
            type: 'paragraph',
            paragraph: { rich_text: [{ type: 'text', text: { content: text } }] },
          });
          let created = 0;
          let updated = 0;
          for (const issue of exportedIssues()) {
            const summary = oneLine(String(issue.fields.summary ?? issue.key));
            const description = safeBody(String(issue.fields.description ?? ''));
            const existing = bySummary.get(summary);
            if (existing?.id) {
              audit.push(`PATCH page ${existing.id}`);
              if (!dryRun) {
                await notionFetch(`/v1/pages/${existing.id}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    properties: {
                      [titleKey]: { title: [{ type: 'text', text: { content: summary } }] },
                    },
                  }),
                });
                if (description) {
                  await notionFetch(`/v1/blocks/${existing.id}/children`, {
                    method: 'PATCH',
                    body: JSON.stringify({ children: [paragraph(description)] }),
                  });
                }
              }
              updated++;
            } else {
              audit.push(`POST page ${summary}`);
              if (!dryRun) {
                await notionFetch('/v1/pages', {
                  method: 'POST',
                  body: JSON.stringify({
                    parent: { database_id: syncProjectKey },
                    properties: {
                      [titleKey]: { title: [{ type: 'text', text: { content: summary } }] },
                    },
                    ...(description ? { children: [paragraph(description)] } : {}),
                  }),
                });
              }
              created++;
            }
          }
          notionResult.pushed = created + updated;
          notionResult.created = created;
          notionResult.updated = updated;
        }
        notionResult.audit = audit;
        return applyConflictResolution(notionResult);
      }
      if (tracker === 'gitlab') {
        const glBase = process.env.GITLAB_BASE_URL?.replace(/\/$/, '');
        const glToken =
          process.env.GITLAB_TOKEN ||
          (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
        if (!glBase || !glToken) {
          throw new Error('sa_sync_jira (gitlab) требует env GITLAB_BASE_URL, GITLAB_TOKEN');
        }
        const projectEnc = encodeURIComponent(syncProjectKey);
        const glFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
          fetchJsonGuarded(
            glBase,
            path,
            {
              ...init,
              headers: {
                'private-token': glToken,
                accept: 'application/json',
                'content-type': 'application/json',
                ...(init.headers ?? {}),
              },
            },
            privacy,
          );
        const glResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
          dryRun,
        };
        const issues: { iid?: number; title?: string; description?: string; state?: string }[] = [];
        for (let page = 1; page <= 100; page++) {
          const rows = (await glFetch(
            `/api/v4/projects/${projectEnc}/issues?per_page=100&page=${page}&state=all`,
          )) as typeof issues;
          if (!Array.isArray(rows)) break;
          issues.push(...rows);
          if (rows.length < 100) break;
        }
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          glResult.documents = issues.map((issue) => {
            const key = safePullKey(
              `GL-${syncProjectKey.replace(/[^A-Za-z0-9]/g, '_')}-${issue.iid ?? '0'}`,
            );
            const summary = oneLine(typeof issue.title === 'string' ? issue.title : key);
            return {
              path: `${key}.md`,
              content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(issue.description ?? '')}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
              status: issue.state === 'closed' ? 'closed' : 'opened',
            };
          });
          glResult.pulled = issues.length;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const bySummary = new Map<string, number>();
          for (const issue of issues) {
            if (typeof issue.title === 'string' && typeof issue.iid === 'number') {
              bySummary.set(issue.title, issue.iid);
            }
          }
          let created = 0;
          let updated = 0;
          for (const issue of exportedIssues()) {
            const summary = oneLine(String(issue.fields.summary ?? issue.key));
            const description = safeBody(String(issue.fields.description ?? ''));
            const iid = bySummary.get(summary);
            if (iid !== undefined) {
              audit.push(`PUT issue ${iid}`);
              if (!dryRun) {
                await glFetch(`/api/v4/projects/${projectEnc}/issues/${iid}`, {
                  method: 'PUT',
                  body: JSON.stringify({ title: summary, description }),
                });
              }
              updated++;
            } else {
              audit.push(`POST issue ${summary}`);
              if (!dryRun) {
                await glFetch(`/api/v4/projects/${projectEnc}/issues`, {
                  method: 'POST',
                  body: JSON.stringify({ title: summary, description }),
                });
              }
              created++;
            }
          }
          glResult.pushed = created + updated;
          glResult.created = created;
          glResult.updated = updated;
        }
        glResult.audit = audit;
        return applyConflictResolution(glResult);
      }
      if (tracker === 'youtrack') {
        const ytBase = process.env.YOUTRACK_BASE_URL?.replace(/\/$/, '');
        const ytToken =
          process.env.YOUTRACK_TOKEN ||
          (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
        if (!ytBase || !ytToken) {
          throw new Error('sa_sync_jira (youtrack) требует env YOUTRACK_BASE_URL, YOUTRACK_TOKEN');
        }
        const ytFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
          fetchJsonGuarded(
            ytBase,
            path,
            {
              ...init,
              headers: {
                authorization: `Bearer ${ytToken}`,
                accept: 'application/json',
                'content-type': 'application/json',
                ...(init.headers ?? {}),
              },
            },
            privacy,
          );
        const ytResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
          dryRun,
        };
        const query = encodeURIComponent(`project: ${syncProjectKey}`);
        const fields = 'id,idReadable,summary,description,state(name),type(name)';
        // P2-43: пагинация YouTrack ($skip/$top; до 100 страниц как бюджет от бесконечного стаба).
        const existing: {
          idReadable?: string;
          id?: string;
          summary?: string;
          description?: string;
        }[] = [];
        const ytFields = syncMode !== 'push' ? fields : 'id,idReadable,summary';
        for (let skip = 0; skip < 10_000; skip += 100) {
          const page = (await ytFetch(
            `/api/issues?fields=${encodeURIComponent(ytFields)}&query=${query}&$skip=${skip}&$top=100`,
          )) as typeof existing;
          const rows = Array.isArray(page) ? page : [];
          existing.push(...rows);
          if (rows.length < 100) break;
        }
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          ytResult.documents = existing.map((issue) => {
            const key = safePullKey(issue.idReadable ?? issue.id ?? 'ISSUE');
            const summary = oneLine(issue.summary ?? key);
            return {
              path: `${key}.md`,
              content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(issue.description ?? '')}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
            };
          });
          ytResult.pulled = existing.length;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const bySummary = new Map<string, string>();
          for (const issue of Array.isArray(existing) ? existing : []) {
            if (issue.summary && (issue.idReadable ?? issue.id)) {
              bySummary.set(issue.summary, issue.idReadable ?? issue.id ?? '');
            }
          }
          let created = 0;
          let updated = 0;
          for (const issue of exportedIssues()) {
            const summary = oneLine(String(issue.fields.summary ?? issue.key));
            const body = {
              project: { id: syncProjectKey },
              summary,
              description: safeBody(String(issue.fields.description ?? '')),
              $type: 'Issue',
            };
            const key = bySummary.get(summary);
            if (key) {
              audit.push(`POST issue ${key}`);
              if (!dryRun) {
                await ytFetch(`/api/issues/${encodeURIComponent(key)}`, {
                  method: 'POST',
                  body: JSON.stringify(body),
                });
              }
              updated++;
            } else {
              audit.push(`POST issue ${summary}`);
              if (!dryRun) {
                await ytFetch('/api/issues?fields=id,idReadable', {
                  method: 'POST',
                  body: JSON.stringify(body),
                });
              }
              created++;
            }
          }
          ytResult.pushed = created + updated;
          ytResult.created = created;
          ytResult.updated = updated;
        }
        ytResult.audit = audit;
        return applyConflictResolution(ytResult);
      }
      const baseUrl = process.env.JIRA_BASE_URL?.replace(/\/$/, '');
      const email = process.env.JIRA_EMAIL;
      const apiToken = process.env.JIRA_API_TOKEN;
      const jiraOidc = !apiToken && oidcConfigured();
      if (!baseUrl || (!apiToken && !jiraOidc)) {
        throw new Error('sa_sync_jira требует env JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN');
      }
      const auth = apiToken
        ? `Basic ${Buffer.from(`${email ?? ''}:${apiToken}`).toString('base64')}`
        : `Bearer ${await fetchOidcAccessToken(privacy)}`;
      const jiraFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
        fetchJsonGuarded(
          baseUrl,
          path,
          {
            ...init,
            headers: {
              authorization: auth,
              accept: 'application/json',
              'content-type': 'application/json',
              ...(init.headers ?? {}),
            },
          },
          privacy,
        );
      const result: Record<string, unknown> = {
        syncMode,
        projectKey: syncProjectKey,
        dryRun,
      };
      // P2-43: Jira search пагинируется startAt/maxResults (до 100 страниц).
      const jiraSearch = async (): Promise<{
        issues?: { key: string; fields?: Record<string, unknown> }[];
      }> => {
        const jql = encodeURIComponent(`project = ${syncProjectKey}`);
        const issues: { key: string; fields?: Record<string, unknown> }[] = [];
        for (let startAt = 0; startAt < 10_000; startAt += 100) {
          const page = (await jiraFetch(
            `/rest/api/3/search?jql=${jql}&maxResults=100&startAt=${startAt}`,
          )) as {
            issues?: { key: string; fields?: Record<string, unknown> }[];
            total?: number;
          };
          const rows = page.issues ?? [];
          issues.push(...rows);
          if (
            rows.length < 100 ||
            (typeof page.total === 'number' && startAt + 100 >= page.total)
          ) {
            break;
          }
        }
        return { issues };
      };
      const existingData = syncMode === 'push' ? null : await jiraSearch();
      if (syncMode === 'pull' || syncMode === 'bidirectional') {
        const typeByJira: Record<string, string> = { Story: 'user-story', Task: 'use-case' };
        result.documents = (existingData?.issues ?? []).map((issue) => {
          const key = safePullKey(issue.key);
          const fields = issue.fields ?? {};
          const issueType = (fields.issuetype as { name?: string } | undefined)?.name ?? 'Task';
          const status = (fields.status as { name?: string } | undefined)?.name ?? 'To Do';
          const summary = oneLine(typeof fields.summary === 'string' ? fields.summary : issue.key);
          // P1-54: v3 возвращает ADF-объект — разворачиваем в текст; строковый формат
          // (старые инстансы) поддерживаем как есть, прочее — предупреждение, а не тишина.
          let description = '';
          if (typeof fields.description === 'string') {
            description = fields.description;
          } else if (
            fields.description &&
            typeof fields.description === 'object' &&
            (fields.description as { type?: unknown }).type === 'doc'
          ) {
            description = adfToText(fields.description).trim();
          } else if (fields.description !== undefined && fields.description !== null) {
            const warnings = (result.warnings as string[] | undefined) ?? [];
            result.warnings = warnings;
            warnings.push(
              `Jira ${issue.key}: неподдерживаемый формат description (${typeof fields.description}) — описание пропущено`,
            );
          }
          return {
            path: `${key}.md`,
            content: `---\nid: ${JSON.stringify(key)}\ntype: ${typeByJira[issueType] ?? 'prd'}\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(description)}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
            status,
          };
        });
        result.pulled = (existingData?.issues ?? []).length;
      }
      if (syncMode === 'push' || syncMode === 'bidirectional') {
        const existing = existingData ?? (await jiraSearch());
        const bySummary = new Map<string, string>();
        for (const issue of existing.issues ?? []) {
          const s = issue.fields?.summary;
          if (typeof s === 'string') bySummary.set(s, issue.key);
        }
        let created = 0;
        let updated = 0;
        for (const issue of exportedIssues()) {
          const summary = oneLine(String(issue.fields.summary ?? issue.key));
          const fields = {
            project: { key: syncProjectKey },
            summary,
            // P1-54: REST v3 ожидает ADF-объект, а не Markdown-строку.
            description: textToAdf(safeBody(String(issue.fields.description ?? ''))),
            issuetype: issue.fields.issuetype,
          };
          const key = bySummary.get(summary);
          if (key) {
            audit.push(`PUT issue ${key}`);
            if (!dryRun) {
              await jiraFetch(`/rest/api/3/issue/${encodeURIComponent(key)}`, {
                method: 'PUT',
                body: JSON.stringify({ fields }),
              });
            }
            updated++;
          } else {
            audit.push(`POST issue ${summary}`);
            if (!dryRun) {
              await jiraFetch('/rest/api/3/issue', {
                method: 'POST',
                body: JSON.stringify({ fields }),
              });
            }
            created++;
          }
        }
        result.pushed = created + updated;
        result.created = created;
        result.updated = updated;
      }
      result.audit = audit;
      return applyConflictResolution(result);
    }
    case 'sa_baseline': {
      const action = typeof args.action === 'string' ? args.action : 'apply';
      const baselinePath = resolveConfined(
        root,
        typeof args.path === 'string' && args.path !== '' ? args.path : '.sa-kit-baseline.json',
      );
      const inputs = workspaceInputs(root);
      const report = runStructural(inputs, config, { rootDir: realRoot(root) });
      if (action === 'create') {
        const baseline = createBaseline(report);
        saveBaseline(baselinePath, baseline);
        const applied = applyBaseline(report, baseline, config);
        return {
          action,
          path: relative(realRoot(root), baselinePath),
          entries: baseline.entries.length,
          suppressed: applied.suppressed,
          report: applied.report,
        };
      }
      if (action !== 'apply') throw new Error(`Неизвестный action baseline: ${action}`);
      if (!existsSync(baselinePath)) {
        return { action, path: relative(realRoot(root), baselinePath), suppressed: 0, report };
      }
      const applied = applyBaseline(report, loadBaseline(baselinePath), config);
      return {
        action,
        path: relative(realRoot(root), baselinePath),
        suppressed: applied.suppressed,
        report: applied.report,
      };
    }
    case 'sa_graph_query': {
      // F-47: GQL-lite запрос / what-if / hotspots / выбор тестов по графу воркспейса.
      const graph = buildRequirementGraph(docsOfInputs(workspaceInputs(root), config));
      if (typeof args.query === 'string' && args.query) return queryGraph(graph, args.query);
      if (typeof args.whatIf === 'string' && args.whatIf)
        return graphWhatIfRemove(graph, args.whatIf);
      if (typeof args.selectTests === 'string' && args.selectTests)
        return graphTestSelection(graph, args.selectTests);
      if (args.hotspots !== undefined) {
        const limit = args.hotspots === true ? 10 : Number(args.hotspots);
        if (!Number.isInteger(limit) || limit < 1) throw new Error('hotspots: ожидается целое ≥1');
        return { hotspots: graphHotspots(graph, limit) };
      }
      throw new Error('sa_graph_query: укажите query, whatIf, selectTests или hotspots');
    }
    case 'sa_init_template': {
      const target = typeof args.target === 'string' ? args.target : undefined;
      if (target !== undefined) {
        if (!isTargetTemplateType(target)) {
          throw new Error(`Неизвестный target "${target}": ожидается speckit|openspec|gost|ears`);
        }
        return { target, template: TARGET_TEMPLATES[target] };
      }
      const type = typeof args.type === 'string' ? args.type : '';
      if (!isTemplateType(type)) throw new Error(`Неизвестный тип "${type}"`);
      return { type, template: TEMPLATES[type] };
    }
    default:
      throw new Error(`Неизвестный инструмент: ${name}`);
  }
}

/**
 * F-36.3: «интервьюер аналитика» — детерминированные вопросы по диагностикам документа,
 * непокрытым AC (trace-контур) и реестровым записям; ответы фиксируются только после
 * подтверждения человеком (промпт ничего не пишет).
 */
export async function getInterviewMessages(args: Record<string, unknown>, root: string) {
  const config = loadConfigCached(root);
  const doc = resolveDoc(root, args);
  const structural = lintAgainstWorkspace(root, doc);
  const fileReport = structural.files.find(
    (f) => f.path === normalizeWorkspacePath(doc.path) || f.path === doc.path,
  );
  const parsed = parseDocument(doc.path, doc.source, {
    fieldMap: config.frontmatterFieldMap,
    prefixes: config.ids.prefixes,
  });
  const fm = parsed.frontmatter;
  // Вопросы по покрытию AC: непокрытые тестами пункты (по trace-контуру root).
  const reqId = fm?.id ? baseId(String(fm.id)) : undefined;
  let coveredAc: Set<string> | undefined;
  if (reqId && acSectionRanges(parsed).length > 0) {
    const trace = await traceRequirements({
      rootDir: root,
      requirementIds: [reqId],
      exclude: config.exclude,
      prefixes: config.ids.prefixes,
    });
    coveredAc = new Set(
      (trace.requirements[0]?.refs ?? [])
        .filter((r) => r.ac && r.status !== 'skipped')
        .map((r) => r.ac as string),
    );
  }
  const questions = buildDocumentInterviewQuestions(
    parsed,
    fileReport?.diagnostics ?? [],
    coveredAc ? { coveredAc } : {},
  );
  const lines = questions.map((q, i) => `${i + 1}. ${q.text}`);
  const text = [
    'Ты — интервьюер аналитика требований. Задай перечисленные вопросы владельцу требования, не выдумывай факты.',
    'Ответы и решения фиксируются только после явного подтверждения человеком; сам ты файлы не меняешь и статусы не ставишь.',
    '',
    ...(lines.length > 0
      ? lines
      : ['Вопросов нет: структурных пробелов в документе не обнаружено.']),
  ].join('\n');
  return {
    messages: [
      {
        role: 'user' as const,
        content: { type: 'text' as const, text },
      },
    ],
  };
}

export function getPromptMessages(args: Record<string, unknown>, root: string) {
  const doc = resolveDoc(root, args);
  const config = loadConfigCached(root);
  const parsed = parseDocument(doc.path, doc.source, {
    fieldMap: config.frontmatterFieldMap,
    prefixes: config.ids.prefixes,
  });
  return {
    messages: [
      {
        role: 'user' as const,
        content: {
          type: 'text' as const,
          text: buildSemanticPrompt({
            id: parsed.frontmatter?.id ?? null,
            path: doc.path,
            source: doc.source,
          }),
        },
      },
    ],
  };
}

export interface ResourceContent {
  uri: string;
  mimeType: string;
  text: string;
}

export function readResourceContent(uri: string): ResourceContent {
  // F-62.1: доменный каталог/профиль — общий источник с доменными промптами.
  const domainContent = domainResourceContent(uri);
  if (domainContent) return domainContent;
  if (uri === 'sa-kit://rules') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(
        { structural: listRuleDefinitions(), semantic: SEMANTIC_RULES },
        null,
        2,
      ),
    };
  }
  if (uri === 'sa-kit://config/schema') {
    return {
      uri,
      mimeType: 'application/json',
      text: JSON.stringify(configToJsonSchema(), null, 2),
    };
  }
  const m = uri.match(/^sa-kit:\/\/templates\/(user-story|use-case|prd)$/);
  if (m?.[1] && isTemplateType(m[1])) {
    return { uri, mimeType: 'text/markdown', text: TEMPLATES[m[1]] };
  }
  throw new Error(`Ресурс не найден: ${uri}`);
}
