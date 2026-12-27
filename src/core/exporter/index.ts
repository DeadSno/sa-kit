import { baseId, collectDeclaredIds } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

export interface ReqifItem {
  id: string;
  title: string;
  type: string;
  status: string;
  description: string;
}

function decodeXml(s: string): string {
  return s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');
}

/** Обратный разбор ReqIF, записанного formatReqif (round-trip F-13.3). */
export function parseReqif(xml: string): ReqifItem[] {
  const items: ReqifItem[] = [];
  for (const m of xml.matchAll(/<SPEC-OBJECT IDENTIFIER="([^"]+)">([\s\S]*?)<\/SPEC-OBJECT>/g)) {
    const values = [...(m[2] ?? '').matchAll(/<THE-VALUE>([\s\S]*?)<\/THE-VALUE>/g)].map((v) =>
      decodeXml(v[1] ?? ''),
    );
    items.push({
      id: decodeXml(m[1] ?? ''),
      title: values[0] ?? '',
      type: values[1] ?? '',
      status: values[2] ?? '',
      description: values[3] ?? '',
    });
  }
  return items;
}

function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export type ExportFormat = 'reqif' | 'jira';

interface ExportItem {
  id: string;
  type: string;
  title: string;
  status: string;
  description: string;
  path: string;
}

function itemsOf(docs: ParsedDocument[]): ExportItem[] {
  const items: ExportItem[] = [];
  for (const doc of docs) {
    const declared = collectDeclaredIds(doc);
    if (declared.length === 0) continue;
    const description = doc.segments
      .map((s) => s.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    for (const rawId of declared) {
      items.push({
        id: baseId(rawId),
        type: String(doc.frontmatter?.type ?? ''),
        title: String(doc.frontmatter?.title ?? baseId(rawId)),
        status: String(doc.frontmatter?.status ?? ''),
        description,
        path: doc.path.split('#')[0] ?? doc.path,
      });
    }
  }
  const seen = new Set<string>();
  return items.filter((i) => {
    if (seen.has(i.id)) return false;
    seen.add(i.id);
    return true;
  });
}

/** Экспорт требований в ReqIF (минимальный читаемый подмножества схемы). */
export function formatReqif(docs: ParsedDocument[]): string {
  const items = itemsOf(docs);
  const objects = items
    .map(
      (i) =>
        `    <SPEC-OBJECT IDENTIFIER="${escapeXml(i.id)}">\n` +
        `      <VALUES>\n` +
        `        <ATTRIBUTE-VALUES><ATTRIBUTE-VALUE kind="ATTRIBUTE-DEFINITION-STRING"><THE-VALUE>${escapeXml(i.title)}</THE-VALUE></ATTRIBUTE-VALUE></ATTRIBUTE-VALUES>\n` +
        `        <ATTRIBUTE-VALUES><ATTRIBUTE-VALUE kind="ATTRIBUTE-DEFINITION-ENUMERATION"><THE-VALUE>${escapeXml(i.type)}</THE-VALUE></ATTRIBUTE-VALUE></ATTRIBUTE-VALUES>\n` +
        `        <ATTRIBUTE-VALUES><ATTRIBUTE-VALUE kind="ATTRIBUTE-DEFINITION-ENUMERATION"><THE-VALUE>${escapeXml(i.status)}</THE-VALUE></ATTRIBUTE-VALUE></ATTRIBUTE-VALUES>\n` +
        `        <ATTRIBUTE-VALUES><ATTRIBUTE-VALUE kind="ATTRIBUTE-DEFINITION-XHTML"><THE-VALUE>${escapeXml(i.description)}</THE-VALUE></ATTRIBUTE-VALUE></ATTRIBUTE-VALUES>\n` +
        `      </VALUES>\n    </SPEC-OBJECT>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<REQ-IF xmlns="http://www.omg.org/reqif" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <CORE-CONTENT>
    <REQ-IF-HEADER>
      <REQ-IF-TOOL-ID>sa-kit</REQ-IF-TOOL-ID>
      <REQ-IF-VERSION>1.0</REQ-IF-VERSION>
      <SOURCE-TOOL-ID>sa-kit</SOURCE-TOOL-ID>
      <TITLE>SA-Kit requirements export</TITLE>
    </REQ-IF-HEADER>
    <SPEC-OBJECTS>
${objects}
    </SPEC-OBJECTS>
  </CORE-CONTENT>
</REQ-IF>
`;
}

const JIRA_TYPE: Record<string, string> = {
  'user-story': 'Story',
  'use-case': 'Task',
  prd: 'Requirement',
  nfr: 'Requirement',
};

/** Экспорт в Jira-подобные issue (JSON для импорта/синхронизации). */
export function formatJira(docs: ParsedDocument[]): string {
  const issues = itemsOf(docs).map((i) => ({
    key: i.id,
    fields: {
      summary: i.title,
      description: i.description,
      issuetype: { name: JIRA_TYPE[i.type] ?? 'Task' },
      status: { name: i.status || 'To Do' },
      labels: ['sa-kit', i.path],
    },
  }));
  return JSON.stringify({ issues }, null, 2);
}
