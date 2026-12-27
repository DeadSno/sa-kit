import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import {
  applyBaseline,
  atomicWriteTextFileSync,
  BATCH_FINDINGS_JSON_SCHEMA,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  buildWorkspaceIndex,
  configToJsonSchema,
  createBaseline,
  diagnosticsFromFindings,
  FINDINGS_JSON_SCHEMA,
  fetchJsonGuarded,
  formatJira,
  isTargetTemplateType,
  isTemplateType,
  listRuleDefinitions,
  loadBaseline,
  mergeDiagnostics,
  normalizeWorkspacePath,
  parseDocument,
  planFixes,
  type Report,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  saveBaseline,
  splitCollection,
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
function lintAgainstWorkspace(root: string, target: DocInput): Report {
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
          requirementId: parseDocument(group.doc.path, group.doc.source).frontmatter?.id ?? null,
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
        ...buildWorkspaceIndex(mdInputs.map((i) => parseDocument(i.path, i.source))).keys(),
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
      });
      return ctx.lastSkippedLarge.length > 0
        ? { ...trace, skippedLarge: ctx.lastSkippedLarge }
        : trace;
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
      // Сетевой инструмент: egress через общий контур семантики (P0-16),
      // при privacy=local-only допускаются только loopback-стабы.
      const tracker = args.tracker === 'youtrack' ? 'youtrack' : 'jira';
      const syncMode = typeof args.syncMode === 'string' ? args.syncMode : 'push';
      const syncProjectKey = typeof args.projectKey === 'string' ? args.projectKey : '';
      if (!syncProjectKey) throw new Error('sa_sync_jira требует projectKey');
      const keyRe = tracker === 'jira' ? /^[A-Z][A-Z0-9_]*$/ : /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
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
        const docs = workspaceFor(root)
          .listInputs()
          .flatMap((i) => {
            const doc = parseDocument(i.path, i.source);
            if (cfg.collections.enabled && !doc.frontmatter?.id) {
              const parts = splitCollection(doc);
              if (parts.length > 0) return parts;
            }
            return [doc];
          });
        return (
          JSON.parse(formatJira(docs)) as {
            issues: { key: string; fields: Record<string, unknown> }[];
          }
        ).issues;
      };
      if (tracker === 'youtrack') {
        const ytBase = process.env.YOUTRACK_BASE_URL?.replace(/\/$/, '');
        const ytToken = process.env.YOUTRACK_TOKEN;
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
              await ytFetch(`/api/issues/${encodeURIComponent(key)}`, {
                method: 'POST',
                body: JSON.stringify(body),
              });
              updated++;
            } else {
              await ytFetch('/api/issues?fields=id,idReadable', {
                method: 'POST',
                body: JSON.stringify(body),
              });
              created++;
            }
          }
          ytResult.pushed = created + updated;
          ytResult.created = created;
          ytResult.updated = updated;
        }
        return ytResult;
      }
      const baseUrl = process.env.JIRA_BASE_URL?.replace(/\/$/, '');
      const email = process.env.JIRA_EMAIL;
      const apiToken = process.env.JIRA_API_TOKEN;
      if (!baseUrl || !email || !apiToken) {
        throw new Error('sa_sync_jira требует env JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN');
      }
      const auth = Buffer.from(`${email}:${apiToken}`).toString('base64');
      const jiraFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
        fetchJsonGuarded(
          baseUrl,
          path,
          {
            ...init,
            headers: {
              authorization: `Basic ${auth}`,
              accept: 'application/json',
              'content-type': 'application/json',
              ...(init.headers ?? {}),
            },
          },
          privacy,
        );
      const result: Record<string, unknown> = { syncMode, projectKey: syncProjectKey };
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
          const description = typeof fields.description === 'string' ? fields.description : '';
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
            description: safeBody(String(issue.fields.description ?? '')),
            issuetype: issue.fields.issuetype,
          };
          const key = bySummary.get(summary);
          if (key) {
            await jiraFetch(`/rest/api/3/issue/${encodeURIComponent(key)}`, {
              method: 'PUT',
              body: JSON.stringify({ fields }),
            });
            updated++;
          } else {
            await jiraFetch('/rest/api/3/issue', {
              method: 'POST',
              body: JSON.stringify({ fields }),
            });
            created++;
          }
        }
        result.pushed = created + updated;
        result.created = created;
        result.updated = updated;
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
