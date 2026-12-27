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
  configToJsonSchema,
  createBaseline,
  diagnosticsFromFindings,
  FINDINGS_JSON_SCHEMA,
  formatJira,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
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
  workspaceFor,
} from '../core/index.js';

const MAX_DOC_BYTES = 512_000;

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

function workspaceInputs(root: string, target?: DocInput): DocInput[] {
  return workspaceFor(root).listInputs(target ? [target] : []);
}

/** Линтует целевой документ против полного индекса воркспейса (F-01). */
function lintAgainstWorkspace(root: string, target: DocInput): Report {
  return workspaceFor(root).lintDocument(target);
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
      return lintAgainstWorkspace(root, doc);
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
      const structural = lintAgainstWorkspace(root, doc);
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
      const workspace = workspaceInputs(root, items.length === 1 ? items[0]?.doc : undefined);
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
      const workspace = workspaceInputs(root, doc);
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
      const workspace = workspaceInputs(root, doc);
      const [result] = planFixes([doc], config, { onlyRule, workspaceInputs: workspace });
      if (result?.changed) writeFileSync(abs, result.source, 'utf8');
      return {
        path: doc.path,
        changed: result?.changed ?? false,
        appliedRules: result?.appliedRules ?? [],
      };
    }
    case 'sa_sync_jira': {
      const tracker = args.tracker === 'youtrack' ? 'youtrack' : 'jira';
      const syncMode = typeof args.syncMode === 'string' ? args.syncMode : 'push';
      const syncProjectKey = typeof args.projectKey === 'string' ? args.projectKey : '';
      if (!syncProjectKey) throw new Error('sa_sync_jira требует projectKey');
      if (tracker === 'youtrack') {
        const ytBase = process.env.YOUTRACK_BASE_URL?.replace(/\/$/, '');
        const ytToken = process.env.YOUTRACK_TOKEN;
        if (!ytBase || !ytToken) {
          throw new Error('sa_sync_jira (youtrack) требует env YOUTRACK_BASE_URL, YOUTRACK_TOKEN');
        }
        const ytFetch = async (path: string, init: RequestInit = {}): Promise<unknown> => {
          const res = await fetch(`${ytBase}${path}`, {
            ...init,
            headers: {
              authorization: `Bearer ${ytToken}`,
              accept: 'application/json',
              'content-type': 'application/json',
              ...(init.headers ?? {}),
            },
          });
          const text = await res.text();
          if (!res.ok)
            throw new Error(
              `YouTrack ${init.method ?? 'GET'} ${path}: ${res.status} ${text.slice(0, 200)}`,
            );
          return text ? (JSON.parse(text) as unknown) : null;
        };
        const ytResult: Record<string, unknown> = {
          syncMode,
          projectKey: syncProjectKey,
          tracker,
        };
        if (syncMode === 'pull' || syncMode === 'bidirectional') {
          const fields = 'id,summary,description,state(name),type(name)';
          const data = (await ytFetch(
            `/api/issues?fields=${encodeURIComponent(fields)}&query=${encodeURIComponent(`project: ${syncProjectKey}`)}`,
          )) as {
            idReadable?: string;
            id?: string;
            summary?: string;
            description?: string;
          }[];
          ytResult.documents = (Array.isArray(data) ? data : []).map((issue) => {
            const key = issue.idReadable ?? issue.id ?? 'ISSUE';
            const summary = issue.summary ?? key;
            return {
              path: `${key}.md`,
              content: `---\nid: ${key}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${issue.description ?? ''}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
            };
          });
          ytResult.pulled = Array.isArray(data) ? data.length : 0;
        }
        if (syncMode === 'push' || syncMode === 'bidirectional') {
          const ctx = workspaceFor(root);
          const docs = ctx.listInputs().map((i) => parseDocument(i.path, i.source));
          const exported = JSON.parse(formatJira(docs)) as {
            issues: { key: string; fields: Record<string, unknown> }[];
          };
          let created = 0;
          for (const issue of exported.issues) {
            await ytFetch('/api/issues?fields=id,idReadable', {
              method: 'POST',
              body: JSON.stringify({
                project: { id: syncProjectKey },
                summary: issue.fields.summary,
                description: issue.fields.description,
                $type: 'Issue',
              }),
            });
            created++;
          }
          ytResult.pushed = created;
        }
        return ytResult;
      }
      const baseUrl = process.env.JIRA_BASE_URL?.replace(/\/$/, '');
      const email = process.env.JIRA_EMAIL;
      const apiToken = process.env.JIRA_API_TOKEN;
      if (!baseUrl || !email || !apiToken) {
        throw new Error('sa_sync_jira требует env JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN');
      }
      const projectKey = typeof args.projectKey === 'string' ? args.projectKey : '';
      if (!projectKey) throw new Error('sa_sync_jira требует projectKey');
      const mode = typeof args.syncMode === 'string' ? args.syncMode : 'push';
      const auth = Buffer.from(`${email}:${apiToken}`).toString('base64');
      const jiraFetch = async (path: string, init: RequestInit = {}): Promise<unknown> => {
        const res = await fetch(`${baseUrl}${path}`, {
          ...init,
          headers: {
            authorization: `Basic ${auth}`,
            accept: 'application/json',
            'content-type': 'application/json',
            ...(init.headers ?? {}),
          },
        });
        const text = await res.text();
        if (!res.ok)
          throw new Error(
            `Jira ${init.method ?? 'GET'} ${path}: ${res.status} ${text.slice(0, 200)}`,
          );
        return text ? (JSON.parse(text) as unknown) : null;
      };
      const result: Record<string, unknown> = { syncMode: mode, projectKey };
      if (mode === 'pull' || mode === 'bidirectional') {
        const data = (await jiraFetch(
          `/rest/api/3/search?jql=${encodeURIComponent(`project = ${projectKey}`)}&maxResults=50`,
        )) as { issues?: { key: string; fields?: Record<string, unknown> }[] };
        const typeByJira: Record<string, string> = { Story: 'user-story', Task: 'use-case' };
        result.documents = (data.issues ?? []).map((issue) => {
          const fields = issue.fields ?? {};
          const issueType = (fields.issuetype as { name?: string } | undefined)?.name ?? 'Task';
          const status = (fields.status as { name?: string } | undefined)?.name ?? 'To Do';
          const summary = typeof fields.summary === 'string' ? fields.summary : issue.key;
          const description = typeof fields.description === 'string' ? fields.description : '';
          return {
            path: `${issue.key}.md`,
            content: `---\nid: ${issue.key}\ntype: ${typeByJira[issueType] ?? 'prd'}\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${description}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
            status,
          };
        });
        result.pulled = (data.issues ?? []).length;
      }
      if (mode === 'push' || mode === 'bidirectional') {
        const ctx = workspaceFor(root);
        const docs = ctx.listInputs().map((i) => parseDocument(i.path, i.source));
        const exported = JSON.parse(formatJira(docs)) as {
          issues: { key: string; fields: Record<string, unknown> }[];
        };
        let created = 0;
        for (const issue of exported.issues) {
          await jiraFetch('/rest/api/3/issue', {
            method: 'POST',
            body: JSON.stringify({
              fields: {
                project: { key: projectKey },
                summary: issue.fields.summary,
                description: issue.fields.description,
                issuetype: issue.fields.issuetype,
              },
            }),
          });
          created++;
        }
        result.pushed = created;
      }
      return result;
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
