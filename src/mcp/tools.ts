import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import fg from 'fast-glob';
import {
  applyBaseline,
  BATCH_FINDINGS_JSON_SCHEMA,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  buildWorkspaceIndex,
  computeQualityMetrics,
  configToJsonSchema,
  createBaseline,
  diagnosticsFromFindings,
  FINDINGS_JSON_SCHEMA,
  findConfigFile,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  loadConfig,
  mergeDiagnostics,
  parseDocument,
  planFixes,
  type Report,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  saveBaseline,
  TARGET_TEMPLATES,
  TEMPLATES,
  traceRequirements,
  validateFindings,
} from '../core/index.js';

const MAX_DOC_BYTES = 512_000;

/** Кэш конфига по пути и mtime в рамках процесса MCP-сервера (P2-13). */
const configCache = new Map<string, { mtimeMs: number; config: SaKitConfig }>();

function loadConfigCached(root: string): SaKitConfig {
  const found = findConfigFile(root);
  if (found) {
    let mtimeMs = 0;
    try {
      mtimeMs = statSync(found).mtimeMs;
    } catch {
      mtimeMs = 0;
    }
    const hit = configCache.get(found);
    if (hit && hit.mtimeMs === mtimeMs) return structuredClone(hit.config);
    const loaded = loadConfig(root).config;
    if (configCache.size > 16) configCache.clear();
    configCache.set(found, { mtimeMs, config: structuredClone(loaded) });
    return loaded;
  }
  return loadConfig(root).config;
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
    let parent = dirname(abs);
    while (isWithin(base, parent)) {
      try {
        if (isWithin(base, realpathSync(parent))) return abs;
      } catch {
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

function resolveDoc(root: string, args: Record<string, unknown>): DocInput {
  if (typeof args.content === 'string') {
    if (args.content.length > MAX_DOC_BYTES) throw new Error('Документ превышает лимит 512KB');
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
    return { path: args.path, source: readFileSync(abs, 'utf8') };
  }
  throw new Error('Укажите content или path');
}

function workspaceInputs(root: string, config: SaKitConfig, target?: DocInput): DocInput[] {
  const paths = fg.sync(config.include, {
    cwd: root,
    ignore: config.exclude,
    absolute: true,
    onlyFiles: true,
  });
  const inputs: DocInput[] = [];
  const norm = (p: string): string => p.replaceAll('\\', '/');
  const targetKey = target?.path ? norm(target.path) : '';
  let hasTarget = false;
  for (const abs of paths) {
    try {
      const st = statSync(abs);
      if (!st.isFile() || st.size > MAX_DOC_BYTES) continue;
      const rel = norm(relative(root, abs));
      if (target && targetKey !== '' && rel === targetKey) {
        inputs.push({ path: targetKey, source: target.source });
        hasTarget = true;
      } else {
        inputs.push({ path: rel, source: readFileSync(abs, 'utf8') });
      }
    } catch {
      // недоступный файл пропускаем
    }
  }
  if (target && !hasTarget)
    inputs.push({ path: targetKey || target.path, source: target?.source ?? '' });
  return inputs;
}

/** Линтует целевой документ против полного индекса воркспейса, оставляя только его диагностики. */
function lintAgainstWorkspace(root: string, config: SaKitConfig, target: DocInput): Report {
  const inputs = workspaceInputs(root, config, target);
  const report = runStructural(inputs, config, { rootDir: realRoot(root) });
  const targetKey = target.path.replaceAll('\\', '/');
  const isVirtualTarget = target.path.includes('#');
  const files = isVirtualTarget
    ? report.files.filter((f) => f.path === target.path || f.path === targetKey)
    : report.files.filter((f) => {
        const base = f.path.split('#')[0] ?? f.path;
        return base === target.path || base === targetKey;
      });
  const targetDocs = inputs
    .filter((i) => files.some((f) => (f.path.split('#')[0] ?? f.path) === i.path))
    .map((i) => parseDocument(i.path, i.source));
  return {
    ...report,
    files,
    summary: {
      metrics: computeQualityMetrics(targetDocs, files),
      errors: files.reduce(
        (s, f) => s + f.diagnostics.filter((d) => d.severity === 'error').length,
        0,
      ),
      warnings: files.reduce(
        (s, f) => s + f.diagnostics.filter((d) => d.severity === 'warn').length,
        0,
      ),
      infos: files.reduce(
        (s, f) => s + f.diagnostics.filter((d) => d.severity === 'info').length,
        0,
      ),
      score:
        files.length === 0
          ? 100
          : Math.round(files.reduce((s, f) => s + f.score, 0) / files.length),
    },
  };
}

/** Проверка docHash из sa_semantic_start: документ не должен был измениться (TOCTOU). */
function assertDocHash(source: string, expected: unknown, path: string): void {
  if (typeof expected !== 'string' || expected === '') return;
  const actual = createHash('sha256').update(source).digest('hex');
  if (actual !== expected) {
    throw new Error(
      `docHash не совпадает для ${path}: документ изменился после sa_semantic_start, повторите ревью`,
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
      return lintAgainstWorkspace(root, config, doc);
    }
    case 'sa_semantic_start': {
      const doc = resolveDoc(root, args);
      const parsed = parseDocument(doc.path, doc.source);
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
      const parsed = parseDocument(doc.path, doc.source);
      const validated = validateFindings(args.findings, doc.source, {
        allowErrorSeverity: args.allowErrorSeverity === true,
      });
      const structural = lintAgainstWorkspace(root, config, doc);
      const diags = diagnosticsFromFindings(validated.findings, doc.source);
      const report = mergeDiagnostics(structural, doc.path, diags, config);
      return {
        report,
        semantic: { accepted: validated.findings.length, dropped: validated.dropped },
        requirementId: parsed.frontmatter?.id ?? null,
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
      const docs = paths.map((p) => resolveDoc(root, { path: p as string }));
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
            id: parseDocument(d.path, d.source).frontmatter?.id ?? null,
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
      const workspace = workspaceInputs(
        root,
        config,
        items.length === 1 ? items[0]?.doc : undefined,
      );
      let report = runStructural(
        items.length === 1
          ? workspace
          : [...workspace, ...items.map((i) => ({ path: i.doc.path, source: i.doc.source }))],
        config,
        { rootDir: realRoot(root) },
      );
      const perDocument: {
        path: string;
        requirementId: string | null;
        accepted: number;
        dropped: number;
      }[] = [];
      for (const { entry, doc } of items) {
        assertDocHash(doc.source, entry.docHash, doc.path);
        const validated = validateFindings(entry.findings, doc.source, {
          allowErrorSeverity: args.allowErrorSeverity === true,
        });
        report = mergeDiagnostics(
          report,
          doc.path,
          diagnosticsFromFindings(validated.findings, doc.source),
          config,
        );
        perDocument.push({
          path: doc.path,
          requirementId: parseDocument(doc.path, doc.source).frontmatter?.id ?? null,
          accepted: validated.findings.length,
          dropped: validated.dropped,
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
      const mdFiles = fg.sync(config.include, {
        cwd: root,
        ignore: config.exclude,
        absolute: true,
        onlyFiles: true,
      });
      const ids = [
        ...buildWorkspaceIndex(
          mdFiles.map((p) => parseDocument(p, readFileSync(p, 'utf8'))),
        ).keys(),
      ];
      const includeDocs = args.includeDocs === true;
      const junitFiles = Array.isArray(args.junitFiles)
        ? args.junitFiles
            .filter((p): p is string => typeof p === 'string')
            .map((p) => resolveConfined(root, p))
        : undefined;
      return traceRequirements({
        rootDir: codeRoot,
        requirementIds: ids,
        exclude: config.exclude,
        includeDocs,
        excludeDocs: includeDocs ? config.include : undefined,
        junitFiles,
      });
    }
    case 'sa_plan_fixes': {
      const doc = resolveDoc(root, args);
      const onlyRule = typeof args.onlyRule === 'string' ? args.onlyRule : undefined;
      const workspace = workspaceInputs(root, config, doc);
      const [result] = planFixes([doc], config, { onlyRule, workspaceInputs: workspace });
      return { files: result ? [result] : [] };
    }
    case 'sa_apply_fix': {
      if (typeof args.path !== 'string' || args.path === '') {
        throw new Error('sa_apply_fix требует path (content-режим не пишет файлы)');
      }
      const abs = resolveConfined(root, args.path);
      const doc = resolveDoc(root, { path: args.path });
      const onlyRule = typeof args.onlyRule === 'string' ? args.onlyRule : undefined;
      const workspace = workspaceInputs(root, config, doc);
      const [result] = planFixes([doc], config, { onlyRule, workspaceInputs: workspace });
      if (result?.changed) writeFileSync(abs, result.source, 'utf8');
      return {
        path: doc.path,
        changed: result?.changed ?? false,
        appliedRules: result?.appliedRules ?? [],
      };
    }
    case 'sa_baseline': {
      const action = typeof args.action === 'string' ? args.action : 'apply';
      const baselinePath = resolveConfined(
        root,
        typeof args.path === 'string' && args.path !== '' ? args.path : '.sa-kit-baseline.json',
      );
      const inputs = workspaceInputs(root, config);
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
    case 'sa_init_template': {
      const target = typeof args.target === 'string' ? args.target : undefined;
      if (target !== undefined) {
        if (!isTargetTemplateType(target)) {
          throw new Error(`Неизвестный target "${target}": ожидается speckit|openspec|gost`);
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

export function getPromptMessages(args: Record<string, unknown>, root: string) {
  const doc = resolveDoc(root, args);
  const parsed = parseDocument(doc.path, doc.source);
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
