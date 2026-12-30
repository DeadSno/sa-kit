import {
  docsOfInputs,
  fetchJsonGuarded,
  fetchOidcAccessToken,
  formatJira,
  oidcConfigured,
  type SaKitConfig,
  workspaceFor,
} from '../../core/index.js';
import { adfToText, loadConfigCached, textToAdf } from '../tools.js';

/**
 * F-35.1/P2-117.2: сетевая синхронизация с трекерами (sa_sync_jira) вынесена
 * из mcp/tools.ts отдельной группой инструментов.
 */

export async function runSyncJiraTool(
  args: Record<string, unknown>,
  root: string,
): Promise<Record<string, unknown>> {
  const config: SaKitConfig = loadConfigCached(root);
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
      const status = typeof d.frontmatter?.status === 'string' ? d.frontmatter.status.trim() : '';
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
          resolution: conflictPolicy === 'skip' ? 'пропущено (conflictPolicy=skip)' : resolution,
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
              : args.tracker === 'yandex' || args.tracker === 'yandex-tracker'
                ? 'yandex'
                : args.tracker === 'kaiten'
                  ? 'kaiten'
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
      throw new Error('sa_sync_jira (ado) требует env AZURE_DEVOPS_BASE_URL, AZURE_DEVOPS_TOKEN');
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
        const key = safePullKey(`ADO-${syncProjectKey.replace(/[^A-Za-z0-9]/g, '_')}-${item.id}`);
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
    const notionBase = (process.env.NOTION_BASE_URL ?? 'https://api.notion.com').replace(/\/$/, '');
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
  if (tracker === 'yandex') {
    // F-54.1: Яндекс Tracker (REST v2): поиск по очереди, создание/обновление задач.
    const ytBase = (
      process.env.YANDEX_TRACKER_BASE_URL || 'https://api.tracker.yandex.net'
    ).replace(/\/$/, '');
    const ytToken =
      process.env.YANDEX_TRACKER_TOKEN ||
      (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
    if (!ytToken) {
      throw new Error('sa_sync_jira (yandex) требует env YANDEX_TRACKER_TOKEN');
    }
    const ytFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
      fetchJsonGuarded(
        ytBase,
        path,
        {
          ...init,
          headers: {
            authorization: `OAuth ${ytToken}`,
            'x-org-id': process.env.YANDEX_TRACKER_ORG_ID || '',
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
    const queueQuery = encodeURIComponent(`queue:${syncProjectKey}`);
    const existing: { key?: string; summary?: string; description?: string }[] =
      syncMode === 'push'
        ? []
        : ((await ytFetch(
            `/v2/issues/_search?queue=${encodeURIComponent(syncProjectKey)}&perPage=100`,
          )) as typeof existing);
    void queueQuery;
    if (syncMode === 'pull' || syncMode === 'bidirectional') {
      ytResult.documents = existing.map((issue) => {
        const key = safePullKey(issue.key ?? 'ISSUE');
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
      for (const issue of existing) {
        if (issue.summary && issue.key) bySummary.set(issue.summary, issue.key);
      }
      let created = 0;
      let updated = 0;
      const fld = (process.env.YANDEX_TRACKER_FIELD_MAPPING || '').trim();
      const fieldMapping: Record<string, string> = fld
        ? (JSON.parse(fld) as Record<string, string>)
        : { summary: 'summary', description: 'description' };
      for (const issue of exportedIssues()) {
        const summary = oneLine(
          String(issue.fields[fieldMapping.summary ?? 'summary'] ?? issue.key),
        );
        const payloadWithMapping: Record<string, unknown> = {
          queue: syncProjectKey,
          summary,
          description: safeBody(
            String(issue.fields[fieldMapping.description ?? 'description'] ?? ''),
          ),
        };
        const key = bySummary.get(summary);
        if (key) {
          audit.push(`PATCH issue ${key}`);
          if (!dryRun) {
            await ytFetch(`/v2/issues/${encodeURIComponent(key)}`, {
              method: 'PATCH',
              body: JSON.stringify(payloadWithMapping),
            });
          }
          updated++;
        } else {
          audit.push(`POST issue ${summary}`);
          if (!dryRun) {
            await ytFetch('/v2/issues', {
              method: 'POST',
              body: JSON.stringify(payloadWithMapping),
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
  if (tracker === 'kaiten') {
    // F-54.1: Kaiten (коммерческий RU-трекер) REST: списки/карточки доски по projectKey=boardId.
    const ktBase = (process.env.KAITEN_BASE_URL || 'https://company.kaiten.ru').replace(/\/$/, '');
    const ktToken =
      process.env.KAITEN_TOKEN ||
      (oidcConfigured() ? await fetchOidcAccessToken(privacy) : undefined);
    if (!ktToken) {
      throw new Error('sa_sync_jira (kaiten) требует env KAITEN_TOKEN');
    }
    const ktFetch = (path: string, init: RequestInit = {}): Promise<unknown> =>
      fetchJsonGuarded(
        ktBase,
        path,
        {
          ...init,
          headers: {
            authorization: `Bearer ${ktToken}`,
            accept: 'application/json',
            'content-type': 'application/json',
            ...(init.headers ?? {}),
          },
        },
        privacy,
      );
    const ktResult: Record<string, unknown> = {
      syncMode,
      projectKey: syncProjectKey,
      tracker,
      dryRun,
    };
    const existing: { id?: number; title?: string; description?: string }[] =
      syncMode === 'push'
        ? []
        : ((await ktFetch(
            `/api/v1/boards/${encodeURIComponent(syncProjectKey)}/cards`,
          )) as typeof existing);
    if (syncMode === 'pull' || syncMode === 'bidirectional') {
      ktResult.documents = existing.map((card) => {
        const key = safePullKey(String(card.id ?? 'CARD'));
        const summary = oneLine(card.title ?? key);
        return {
          path: `${key}.md`,
          content: `---\nid: ${JSON.stringify(key)}\ntype: prd\ntitle: ${JSON.stringify(summary)}\nstatus: draft\n---\n\n# ${summary}\n\n${safeBody(card.description ?? '')}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
        };
      });
      ktResult.pulled = existing.length;
    }
    if (syncMode === 'push' || syncMode === 'bidirectional') {
      const byTitle = new Map<string, number>();
      for (const card of existing) {
        if (card.title && card.id !== undefined) byTitle.set(card.title, card.id);
      }
      let created = 0;
      let updated = 0;
      const fld = (process.env.KAITEN_FIELD_MAPPING || '').trim();
      const fieldMapping: Record<string, string> = fld
        ? (JSON.parse(fld) as Record<string, string>)
        : { title: 'title', description: 'description' };
      for (const issue of exportedIssues()) {
        const title = oneLine(String(issue.fields[fieldMapping.title ?? 'title'] ?? issue.key));
        const body = {
          title,
          description: safeBody(
            String(issue.fields[fieldMapping.description ?? 'description'] ?? ''),
          ),
          board_id: Number(syncProjectKey) || syncProjectKey,
        };
        const id = byTitle.get(title);
        if (id !== undefined) {
          audit.push(`PATCH card ${id}`);
          if (!dryRun) {
            await ktFetch(`/api/v1/cards/${id}`, {
              method: 'PATCH',
              body: JSON.stringify(body),
            });
          }
          updated++;
        } else {
          audit.push(`POST card ${title}`);
          if (!dryRun) {
            await ktFetch(`/api/v1/cards?board_id=${encodeURIComponent(syncProjectKey)}`, {
              method: 'POST',
              body: JSON.stringify(body),
            });
          }
          created++;
        }
      }
      ktResult.pushed = created + updated;
      ktResult.created = created;
      ktResult.updated = updated;
    }
    ktResult.audit = audit;
    return applyConflictResolution(ktResult);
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
      if (rows.length < 100 || (typeof page.total === 'number' && startAt + 100 >= page.total)) {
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
