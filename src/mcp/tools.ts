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
  graphHotspots,
  graphImpact,
  graphTestSelection,
  graphWhatIfRemove,
  isSplittableDocPath,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  MAX_DOC_BYTES,
  mergeDiagnostics,
  normalizeWorkspacePath,
  parseDocument,
  planFixes,
  queryGraph,
  type Report,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  saveBaseline,
  semanticContextForDoc,
  TARGET_TEMPLATES,
  TEMPLATES,
  traceRequirements,
  validateDraftProposal,
  validateFindings,
  workspaceFor,
} from '../core/index.js';
import { domainResourceContent } from './domain-prompts.js';
import { runSyncJiraTool } from './tool-groups/sync.js';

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
export function loadConfigCached(root: string): SaKitConfig {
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

function docLimitError(maxBytes: number): Error {
  return new Error(
    `Документ превышает лимит ${maxBytes === MAX_DOC_BYTES ? '512KB' : `${maxBytes} байт`}`,
  );
}

export function resolveDoc(root: string, args: Record<string, unknown>): DocInput {
  const maxBytes = loadConfigCached(root).thresholds.maxDocBytes ?? MAX_DOC_BYTES;
  if (typeof args.content === 'string') {
    const rawPath = typeof args.path === 'string' && args.path !== '' ? args.path : '<mcp>';
    // P2-100: лимит в байтах UTF-8, как в ядре и LSP (раньше — .length в UTF-16 units:
    // кириллический документ на 800 КБ проходил под лимит 512 000).
    // P1-69: .md/.adoc сверх лимита не отклоняются, а режутся на #chunk-N в workspace ниже.
    if (Buffer.byteLength(args.content, 'utf8') > maxBytes && !isSplittableDocPath(rawPath)) {
      throw docLimitError(maxBytes);
    }
    if (typeof args.path === 'string' && args.path !== '') {
      // content-режим не читает файл, но путь всё равно обязан быть внутри воркспейса.
      const abs = resolveConfined(root, args.path);
      const rel = relative(realRoot(root), abs).replaceAll('\\', '/');
      if (Buffer.byteLength(args.content, 'utf8') > maxBytes && !isSplittableDocPath(rel)) {
        throw docLimitError(maxBytes);
      }
      return { path: rel, source: args.content };
    }
    return { path: '<mcp>', source: args.content };
  }
  if (typeof args.path === 'string') {
    const abs = resolveConfined(root, args.path);
    const st = statSync(abs);
    if (!st.isFile()) throw new Error(`Не файл: ${args.path}`);
    // P1-37: канонический относительный POSIX-путь (как в content-режиме выше),
    // иначе `./a.md`/`sub/../a.md` дублируют файл в индексе → ложный SA-STR-003.
    const rel = relative(realRoot(root), abs).replaceAll('\\', '/');
    // P1-69: .md/.adoc сверх лимита разрезаются в WorkspaceContext, прочие — ошибка лимита.
    if (st.size > maxBytes && !isSplittableDocPath(rel)) throw docLimitError(maxBytes);
    return { path: rel, source: readFileSync(abs, 'utf8') };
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
      // F-70.1: справочный контекст (глоссарий/соседи/NFR) по воркспейсу.
      const wsDocs = docsOfInputs(workspaceFor(root).listInputs(), config);
      const allDocs = wsDocs.some((d) => d.path === parsed.path) ? wsDocs : [...wsDocs, parsed];
      const context = semanticContextForDoc(parsed, allDocs, config.glossary.terms, {
        ...(config.semantic.contextMaxChars !== undefined
          ? { maxContextChars: config.semantic.contextMaxChars }
          : {}),
      });
      return {
        docHash: createHash('sha256').update(doc.source).digest('hex'),
        prompt: buildSemanticPrompt(
          {
            id: parsed.frontmatter?.id ?? null,
            path: doc.path,
            source: doc.source,
          },
          context ? { context } : {},
        ),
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
        strict: config.trace.strict,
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
        strict: config.trace.strict,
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
        strict: config.trace.strict,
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
    case 'sa_sync_jira':
      return await runSyncJiraTool(args, root);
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
      strict: config.trace.strict,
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
