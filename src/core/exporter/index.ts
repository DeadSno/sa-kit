import { baseId, collectDeclaredIds } from '../ids/index.js';
import type { ParsedDocument, TraceReport } from '../types/index.js';

export { formatDocx } from './docx.js';

export interface ReqifItem {
  id: string;
  title: string;
  type: string;
  status: string;
  description: string;
}

export interface ReqifRelation {
  id: string;
  source: string;
  target: string;
  /** Атрибут ATTR-AC связи (суффикс критерия приёмки, например AC1). */
  ac?: string;
}

/**
 * F-35.2: связи трассировки из ReqIF (`SPEC-RELATION`: source → target, опционально
 * ATTR-AC). Порядок source/target — по первым двум SPEC-OBJECT-REF внутри связи.
 */
export function parseReqifRelations(xml: string): ReqifRelation[] {
  const clean = xml.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
  const relations: ReqifRelation[] = [];
  for (const m of clean.matchAll(/<SPEC-RELATION(?=[\s>])([^>]*)>([\s\S]*?)<\/SPEC-RELATION>/g)) {
    const id = decodeXml((m[1] ?? '').match(/IDENTIFIER="([^"]+)"/)?.[1] ?? '');
    const body = m[2] ?? '';
    const refs = [...body.matchAll(/<SPEC-OBJECT-REF>([^<]+)<\/SPEC-OBJECT-REF>/g)].map((r) =>
      decodeXml((r[1] ?? '').trim()),
    );
    const source = refs[0] ?? '';
    const target = refs[1] ?? '';
    if (!source || !target) continue;
    const acValue = /<ATTRIBUTE-VALUE-STRING\b[^>]*THE-VALUE="([^"]*)"/.exec(body)?.[1];
    const ac = acValue !== undefined ? decodeXml(acValue) : undefined;
    relations.push({ id, source, target, ...(ac ? { ac } : {}) });
  }
  return relations;
}

function decodeXml(s: string): string {
  return s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&amp;', '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_w, hex: string) => {
      try {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      } catch {
        return '\uFFFD';
      }
    })
    .replace(/&#(\d+);/g, (_w, dec: string) => {
      try {
        return String.fromCodePoint(Number.parseInt(dec, 10));
      } catch {
        return '\uFFFD';
      }
    });
}

function escapeXml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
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
        path: (doc.path.split('#')[0] ?? doc.path).replaceAll('\\', '/'),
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

/** Каноническое поле ReqIF-атрибута по LONG-NAME/IDENTIFIER (для импорта чужих файлов). */
function canonicalField(name: string): keyof ReqifItem | undefined {
  const n = name.toLowerCase();
  if (/(^|[\s_-])(title|name|summary|заголовок|название)/.test(n) || n.includes('attr-title')) {
    return 'title';
  }
  if (/(^|[\s_-])(status|state|статус)/.test(n) || n.includes('attr-status')) return 'status';
  if (/(^|[\s_-])(type|kind|тип)/.test(n) || n.includes('attr-type')) return 'type';
  if (
    /(description|statement|text|rationale|описан|формул|текст)/.test(n) ||
    n.includes('attr-description')
  ) {
    return 'description';
  }
  return undefined;
}

/**
 * Обратный разбор ReqIF (F-23.2): понимает собственный экспорт и общий ReqIF 1.0
 * (неймспейсы, произвольный порядок атрибутов/значений, IDENTIFIER как id,
 * определения атрибутов через SPEC-TYPES). Для старых минимальных файлов без
 * определений сохраняется позиционный fallback THE-VALUE.
 */
export function parseReqif(xml: string): ReqifItem[] {
  // Namespace-префиксы тегов (reqif:, ns0: и т.п.) не должны мешать разбору (F-23.2).
  xml = xml.replace(/<(\/?)[A-Za-z_][\w.-]*:/g, '<$1');
  // 1) Определения атрибутов: IDENTIFIER -> каноническое поле.
  const defs = new Map<string, keyof ReqifItem>();
  for (const m of xml.matchAll(
    /<ATTRIBUTE-DEFINITION-(?:STRING|ENUMERATION|XHTML|BOOLEAN|INTEGER)\b([^>]*)>/g,
  )) {
    const attrs = m[1] ?? '';
    const id = attrs.match(/IDENTIFIER="([^"]+)"/)?.[1];
    const longName = decodeXml(
      attrs.match(/LONG-NAME="([^"]*)"/)?.[1] ?? attrs.match(/LONG-NAME='([^']*)'/)?.[1] ?? '',
    );
    if (!id) continue;
    const field = canonicalField(longName) ?? canonicalField(id);
    if (field) defs.set(id, field);
  }
  // 2) Значения перечислений: IDENTIFIER -> LONG-NAME.
  const enumValues = new Map<string, string>();
  for (const m of xml.matchAll(/<ENUM-VALUE\b([^>]*)>/g)) {
    const attrs = m[1] ?? '';
    const id = attrs.match(/IDENTIFIER="([^"]+)"/)?.[1];
    const name = decodeXml(
      attrs.match(/LONG-NAME="([^"]*)"/)?.[1] ?? attrs.match(/LONG-NAME='([^']*)'/)?.[1] ?? '',
    );
    if (id) enumValues.set(id, name);
  }
  const items: ReqifItem[] = [];
  for (const m of xml.matchAll(/<SPEC-OBJECT(?=[\s>])([^>]*)>([\s\S]*?)<\/SPEC-OBJECT>/g)) {
    const attrs = m[1] ?? '';
    const id = decodeXml(attrs.match(/IDENTIFIER="([^"]+)"/)?.[1] ?? '');
    const body = m[2] ?? '';
    const fields: Partial<Record<keyof ReqifItem, string>> = {};
    const positional: string[] = [];
    const valueRe =
      /<ATTRIBUTE-VALUE-(STRING|ENUMERATION|XHTML|INTEGER|BOOLEAN)\b([^>]*)>([\s\S]*?)<\/ATTRIBUTE-VALUE-\1>/g;
    for (const vm of body.matchAll(valueRe)) {
      const vattrs = vm[2] ?? '';
      const vbody = vm[3] ?? '';
      const defRef = vbody.match(/<ATTRIBUTE-DEFINITION-[A-Z]+-REF>([^<]+)<\//)?.[1];
      let value = '';
      const attrValue = vattrs.match(/THE-VALUE="([^"]*)"/)?.[1];
      if (attrValue !== undefined) value = decodeXml(attrValue);
      else {
        const child = vbody.match(/<THE-VALUE>([\s\S]*?)<\/THE-VALUE>/)?.[1];
        if (child !== undefined) {
          value = decodeXml(child);
          // XHTML-значения в ReqIF обёрнуты в разметку — текст извлекаем без тегов.
          if (vm[1] === 'XHTML')
            value = value
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim();
        } else {
          const enumRef = vbody.match(/<ENUM-VALUE-REF>([^<]+)<\//)?.[1];
          if (enumRef) value = enumValues.get(enumRef.trim()) ?? '';
        }
      }
      positional.push(value);
      const field = defRef ? defs.get(defRef.trim()) : undefined;
      if (field && !fields[field]) fields[field] = value;
    }
    if (Object.keys(fields).length === 0) {
      // Legacy-подмножество собственного экспорта: THE-VALUE в фиксированном порядке.
      const legacy = [...body.matchAll(/<THE-VALUE>([\s\S]*?)<\/THE-VALUE>/g)].map((v) =>
        decodeXml(v[1] ?? ''),
      );
      items.push({
        id,
        title: legacy[0] ?? '',
        type: legacy[1] ?? '',
        status: legacy[2] ?? '',
        description: legacy[3] ?? '',
      });
      continue;
    }
    items.push({
      id,
      title: fields.title ?? '',
      type: fields.type ?? '',
      status: fields.status ?? '',
      description: fields.description ?? '',
    });
  }
  return items;
}

/**
 * F-23.1: экспорт ReqIF 1.0-совместимой структуры — THE-HEADER/REQ-IF-HEADER,
 * CORE-CONTENT/REQ-IF-CONTENT с DATATYPES, SPEC-TYPES (SPEC-OBJECT-TYPE,
 * SPECIFICATION-TYPE и ATTRIBUTE-DEFINITION-*), SPEC-OBJECTS с типом и
 * типизированными ATTRIBUTE-VALUE (P1-42).
 */
export function formatReqif(docs: ParsedDocument[], report?: TraceReport): string {
  const items = itemsOf(docs);
  // F-35.2: трассировка как ReqIF-связи требование → тест; тесты — отдельными
  // SPEC-OBJECT с IDENTIFIER SAKIT-TEST-* и названием теста в ATTR-TITLE.
  const relations: ReqifRelation[] = [];
  if (report) {
    const testKey = (ref: TraceReport['requirements'][number]['refs'][number]): string =>
      ref.testName ?? ref.file;
    const testIds = new Map<string, string>();
    const usedIds = new Set(items.map((i) => i.id));
    let testCounter = 0;
    const freshTestId = (): string => {
      for (;;) {
        testCounter++;
        const candidate = `SAKIT-TEST-${testCounter}`;
        if (!usedIds.has(candidate)) {
          usedIds.add(candidate);
          return candidate;
        }
      }
    };
    for (const test of report.tests) {
      const ownRefs: { id: string; file: string; line: number; ac?: string; status?: string }[] =
        [];
      for (const req of report.requirements) {
        for (const ref of [...req.refs, ...req.mentions]) {
          if (testKey(ref) === test.name) {
            ownRefs.push({
              id: req.id,
              file: ref.file,
              line: ref.line,
              ac: ref.ac,
              status: ref.status,
            });
          }
        }
      }
      const statuses = new Set(ownRefs.map((r) => r.status).filter(Boolean));
      const status =
        statuses.size === 0
          ? ''
          : statuses.has('failed') || statuses.has('error')
            ? 'failed'
            : statuses.has('passed')
              ? 'passed'
              : statuses.has('skipped')
                ? 'skipped'
                : 'unknown';
      const id = freshTestId();
      testIds.set(test.name, id);
      items.push({
        id,
        type: 'test',
        title: test.name,
        status,
        description: ownRefs
          .map(
            (r) =>
              `${r.id}: ${r.file}:${r.line}${r.ac ? `.${r.ac}` : ''}${r.status ? ` [${r.status}]` : ''}`,
          )
          .join('; '),
        path: '',
      });
    }
    const seenRelations = new Set<string>();
    for (const req of report.requirements) {
      for (const ref of req.refs) {
        if (ref.kind === 'mention') continue;
        const target = testIds.get(testKey(ref));
        if (!target) continue;
        const key = `${req.id}|${target}|${ref.ac ?? ''}`;
        if (seenRelations.has(key)) continue;
        seenRelations.add(key);
        relations.push({
          id: `REL-${req.id}-${target}${ref.ac ? `-${ref.ac}` : ''}`,
          source: req.id,
          target,
          ...(ref.ac ? { ac: ref.ac } : {}),
        });
      }
    }
  }
  const now = new Date().toISOString();
  const enumType = new Map<string, Set<string>>();
  for (const i of items) {
    if (!enumType.has('DT-TYPE')) enumType.set('DT-TYPE', new Set());
    if (i.type) enumType.get('DT-TYPE')?.add(i.type);
    if (!enumType.has('DT-STATUS')) enumType.set('DT-STATUS', new Set());
    if (i.status) enumType.get('DT-STATUS')?.add(i.status);
  }
  const enumValues = (dt: string): string =>
    [...(enumType.get(dt) ?? [])]
      .sort()
      .map(
        (v) =>
          `          <ENUM-VALUE IDENTIFIER="${escapeXml(`${dt}-${v}`)}" LONG-NAME="${escapeXml(v)}" LAST-CHANGE="${now}"/>`,
      )
      .join('\n');
  const objects = items
    .map((i) => {
      const lines = [
        `    <SPEC-OBJECT IDENTIFIER="${escapeXml(i.id)}" LAST-CHANGE="${now}">`,
        '      <TYPE><SPEC-OBJECT-TYPE-REF>TYPE-REQUIREMENT</SPEC-OBJECT-TYPE-REF></TYPE>',
        '      <VALUES>',
        `        <ATTRIBUTE-VALUE-STRING THE-VALUE="${escapeXml(i.title)}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>ATTR-TITLE</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>`,
        `        <ATTRIBUTE-VALUE-STRING THE-VALUE="${escapeXml(i.description)}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>ATTR-DESCRIPTION</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING>`,
      ];
      if (i.type) {
        lines.push(
          `        <ATTRIBUTE-VALUE-ENUMERATION><DEFINITION><ATTRIBUTE-DEFINITION-ENUMERATION-REF>ATTR-TYPE</ATTRIBUTE-DEFINITION-ENUMERATION-REF></DEFINITION><VALUES><ENUM-VALUE-REF>DT-TYPE-${escapeXml(i.type)}</ENUM-VALUE-REF></VALUES></ATTRIBUTE-VALUE-ENUMERATION>`,
        );
      }
      if (i.status) {
        lines.push(
          `        <ATTRIBUTE-VALUE-ENUMERATION><DEFINITION><ATTRIBUTE-DEFINITION-ENUMERATION-REF>ATTR-STATUS</ATTRIBUTE-DEFINITION-ENUMERATION-REF></DEFINITION><VALUES><ENUM-VALUE-REF>DT-STATUS-${escapeXml(i.status)}</ENUM-VALUE-REF></VALUES></ATTRIBUTE-VALUE-ENUMERATION>`,
        );
      }
      lines.push('      </VALUES>', '    </SPEC-OBJECT>');
      return lines.join('\n');
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<REQ-IF xmlns="http://www.omg.org/reqif" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <THE-HEADER>
    <REQ-IF-HEADER IDENTIFIER="SA-KIT-HEADER">
      <CREATION-TIME>${now}</CREATION-TIME>
      <REQ-IF-TOOL-ID>sa-kit</REQ-IF-TOOL-ID>
      <REQ-IF-VERSION>1.0</REQ-IF-VERSION>
      <SOURCE-TOOL-ID>sa-kit</SOURCE-TOOL-ID>
      <TITLE>SA-Kit requirements export</TITLE>
    </REQ-IF-HEADER>
  </THE-HEADER>
  <CORE-CONTENT>
    <REQ-IF-CONTENT>
      <DATATYPES>
        <DATATYPE-DEFINITION-STRING IDENTIFIER="DT-STRING" LONG-NAME="String" LAST-CHANGE="${now}" MAX-LENGTH="10000" DESCRIPTION="Строковый тип"/>
        <DATATYPE-DEFINITION-ENUMERATION IDENTIFIER="DT-TYPE" LONG-NAME="Type" LAST-CHANGE="${now}" DESCRIPTION="Тип требования">
          <SPECIFIED-VALUES>
${enumValues('DT-TYPE')}
          </SPECIFIED-VALUES>
        </DATATYPE-DEFINITION-ENUMERATION>
        <DATATYPE-DEFINITION-ENUMERATION IDENTIFIER="DT-STATUS" LONG-NAME="Status" LAST-CHANGE="${now}" DESCRIPTION="Статус требования">
          <SPECIFIED-VALUES>
${enumValues('DT-STATUS')}
          </SPECIFIED-VALUES>
        </DATATYPE-DEFINITION-ENUMERATION>
      </DATATYPES>
      <SPEC-TYPES>
        <SPEC-OBJECT-TYPE IDENTIFIER="TYPE-REQUIREMENT" LONG-NAME="Requirement" LAST-CHANGE="${now}" DESCRIPTION="Требование">
          <SPEC-ATTRIBUTES>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ATTR-TITLE" LONG-NAME="Title" LAST-CHANGE="${now}" DESCRIPTION="Заголовок">
              <TYPE><DATATYPE-DEFINITION-STRING-REF>DT-STRING</DATATYPE-DEFINITION-STRING-REF></TYPE>
            </ATTRIBUTE-DEFINITION-STRING>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ATTR-DESCRIPTION" LONG-NAME="Description" LAST-CHANGE="${now}" DESCRIPTION="Описание">
              <TYPE><DATATYPE-DEFINITION-STRING-REF>DT-STRING</DATATYPE-DEFINITION-STRING-REF></TYPE>
            </ATTRIBUTE-DEFINITION-STRING>
            <ATTRIBUTE-DEFINITION-ENUMERATION IDENTIFIER="ATTR-TYPE" LONG-NAME="Type" LAST-CHANGE="${now}" DESCRIPTION="Тип">
              <TYPE><DATATYPE-DEFINITION-ENUMERATION-REF>DT-TYPE</DATATYPE-DEFINITION-ENUMERATION-REF></TYPE>
            </ATTRIBUTE-DEFINITION-ENUMERATION>
            <ATTRIBUTE-DEFINITION-ENUMERATION IDENTIFIER="ATTR-STATUS" LONG-NAME="Status" LAST-CHANGE="${now}" DESCRIPTION="Статус">
              <TYPE><DATATYPE-DEFINITION-ENUMERATION-REF>DT-STATUS</DATATYPE-DEFINITION-ENUMERATION-REF></TYPE>
            </ATTRIBUTE-DEFINITION-ENUMERATION>
          </SPEC-ATTRIBUTES>
        </SPEC-OBJECT-TYPE>
        <SPECIFICATION-TYPE IDENTIFIER="SA-KIT-SPEC-TYPE" LONG-NAME="SA-Kit Specification" LAST-CHANGE="${now}" DESCRIPTION="Спецификация требований"/>
${
  relations.some((r) => r.ac)
    ? `        <SPEC-RELATION-TYPE IDENTIFIER="TYPE-SA-KIT-TRACE" LONG-NAME="Trace" LAST-CHANGE="${now}" DESCRIPTION="Трассировка требование-тест">
          <SPEC-ATTRIBUTES>
            <ATTRIBUTE-DEFINITION-STRING IDENTIFIER="ATTR-AC" LONG-NAME="AC" LAST-CHANGE="${now}" DESCRIPTION="Критерий приёмки">
              <TYPE><DATATYPE-DEFINITION-STRING-REF>DT-STRING</DATATYPE-DEFINITION-STRING-REF></TYPE>
            </ATTRIBUTE-DEFINITION-STRING>
          </SPEC-ATTRIBUTES>
        </SPEC-RELATION-TYPE>`
    : ''
}
      </SPEC-TYPES>
      <SPEC-OBJECTS>
${objects}
      </SPEC-OBJECTS>
      <SPECIFICATIONS>
        <SPECIFICATION IDENTIFIER="SA-KIT-SPEC" LAST-CHANGE="${now}" LONG-NAME="SA-Kit requirements">
          <TYPE><SPECIFICATION-TYPE-REF>SA-KIT-SPEC-TYPE</SPECIFICATION-TYPE-REF></TYPE>
          <CHILDREN>
${items.map((i) => `            <SPEC-HIERARCHY IDENTIFIER="H-${escapeXml(i.id)}" LAST-CHANGE="${now}"><OBJECT><SPEC-OBJECT-REF>${escapeXml(i.id)}</SPEC-OBJECT-REF></OBJECT></SPEC-HIERARCHY>`).join('\n')}
          </CHILDREN>
        </SPECIFICATION>
      </SPECIFICATIONS>
      ${
        relations.length > 0
          ? `<SPEC-RELATIONS>\n${relations
              .map(
                (r) => `        <SPEC-RELATION IDENTIFIER="${escapeXml(r.id)}" LAST-CHANGE="${now}">
          <TYPE><SPEC-RELATION-TYPE-REF>TYPE-SA-KIT-TRACE</SPEC-RELATION-TYPE-REF></TYPE>
          <SOURCE><SPEC-OBJECT-REF>${escapeXml(r.source)}</SPEC-OBJECT-REF></SOURCE>
          <TARGET><SPEC-OBJECT-REF>${escapeXml(r.target)}</SPEC-OBJECT-REF></TARGET>${r.ac ? `\n          <VALUES><ATTRIBUTE-VALUE-STRING THE-VALUE="${escapeXml(r.ac)}"><DEFINITION><ATTRIBUTE-DEFINITION-STRING-REF>ATTR-AC</ATTRIBUTE-DEFINITION-STRING-REF></DEFINITION></ATTRIBUTE-VALUE-STRING></VALUES>` : ''}
        </SPEC-RELATION>`,
              )
              .join('\n')}\n      </SPEC-RELATIONS>`
          : '<SPEC-RELATIONS/>'
      }
      <SPEC-RELATION-GROUPS/>
    </REQ-IF-CONTENT>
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

/** Безопасный Jira-лейбл из пути: без бэкслешей и пробелов (F-23.3). */
function jiraLabelPath(path: string): string {
  return path.replaceAll('\\', '/').replace(/\s+/g, '-');
}

/** Экспорт в Jira-подобные issue (JSON для импорта/синхронизации). */
export function formatJira(docs: ParsedDocument[]): string {
  const issues = itemsOf(docs).map((i) => ({
    key: i.id,
    fields: {
      summary: i.title,
      description: i.description,
      issuetype: { name: JIRA_TYPE[i.type] ?? 'Task' },
      labels: ['sa-kit', jiraLabelPath(i.path)],
      ...(i.status ? { saKitStatusLabel: `sa-kit-status-${i.status}` } : {}),
    },
  }));
  return JSON.stringify({ issues }, null, 2);
}
