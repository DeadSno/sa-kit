import { parse as parseYaml } from 'yaml';
import type { ReqifItem } from '../exporter/index.js';
import { extractDocxParagraphs, extractXlsxRows } from './office.js';
import { extractPdfLines, type PdfDecodeQuality } from './pdf.js';

export {
  decodeHtmlEntities,
  extractHtmlLines,
  htmlLinesToMarkdown,
  importHtml,
} from './html.js';
export {
  extractOdtLines,
  importObsidianVault,
  importOdt,
  importTextMarkup,
  orgToMarkdown,
  rstToMarkdown,
  rtfToText,
  typToMarkdown,
} from './markup.js';
export { buildXlsxWorkbook, extractXlsxRows, readZipEntries, writeZipEntries } from './office.js';
export type { PdfDecodeQuality, PdfLine } from './pdf.js';
export { extractPdfLines } from './pdf.js';

export interface ImportedMarkdownDoc {
  file: string;
  content: string;
}

const PREFIX_BY_TYPE: Record<string, string> = {
  'user-story': 'US',
  story: 'US',
  'use-case': 'UC',
  usecase: 'UC',
  prd: 'FR',
  requirement: 'FR',
  software: 'FR',
  nfr: 'NFR',
};

function clean(s: unknown): string {
  return String(s ?? '')
    .replace(/\r\n?/g, '\n')
    .trim();
}

function toType(rawType: unknown): string {
  const t = String(rawType ?? '').toLowerCase();
  if (t.includes('story')) return 'user-story';
  if (t.includes('use') || t.includes('usecase')) return 'use-case';
  if (t.includes('nfr') || t.includes('non-functional') || t.includes('quality')) return 'nfr';
  return 'prd';
}

/** Встроенный префикс UID важнее внешнего поля type: SA-STR-002 сверяет ID с типом. */
function typeFromUid(uid: string, fallback: string): string {
  if (/^US(?:-[A-Z]{2,4})?-\d/.test(uid)) return 'user-story';
  if (/^UC(?:-[A-Z]{2,4})?-\d/.test(uid)) return 'use-case';
  if (/^NFR(?:-[A-Z]{2,4})?-\d/.test(uid)) return 'nfr';
  if (/^FR(?:-[A-Z]{2,4})?-\d/.test(uid)) return 'prd';
  return fallback;
}

function oneLine(s: string): string {
  return s.replace(/\r\n|\r|\n/g, ' ').trim();
}

/**
 * Внешний ID приводится к встроенному формату: навигация/трейсер понимают только
 * префиксы US|UC|FR|NFR|TC (P1-31). Исходный UID сохраняется в заголовке/описании.
 */
function normalizeId(rawId: string, type: string, used: Set<string>): string {
  const raw = rawId.trim();
  const builtin = raw.match(/^(?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}/)?.[0];
  const prefix = PREFIX_BY_TYPE[type] ?? 'FR';
  let candidate = builtin;
  if (!candidate) {
    const digits = raw.match(/(\d+)/)?.[1];
    const num = digits ? Number.parseInt(digits, 10) : 1;
    candidate = `${prefix}-${String(num).padStart(3, '0')}`;
  }
  let result = candidate;
  let n = 1;
  while (used.has(result)) {
    result = `${prefix}-${String(900 + n).padStart(3, '0')}`;
    n++;
  }
  used.add(result);
  return result;
}

/**
 * P2-52.2: единая нормализация внешних статусов к са-китовским (SA-STR-023).
 * Известные синонимы мапятся; неизвестный → `draft`, а исходное значение сохраняется
 * в теле документа (buildDoc), чтобы импортированный документ не падал в lint.
 */
const STATUS_SYNONYMS: Record<string, string> = {
  draft: 'draft',
  new: 'draft',
  open: 'draft',
  proposed: 'draft',
  todo: 'draft',
  'to-do': 'draft',
  backlog: 'draft',
  created: 'draft',
  unreviewed: 'draft',
  planned: 'draft',
  'not-started': 'draft',
  'in-review': 'in-review',
  review: 'in-review',
  'in progress': 'in-review',
  'in-progress': 'in-review',
  wip: 'in-review',
  pending: 'in-review',
  'pending-review': 'in-review',
  'under-review': 'in-review',
  active: 'in-review',
  'in-development': 'in-review',
  development: 'in-review',
  approved: 'approved',
  accepted: 'approved',
  implemented: 'approved',
  tested: 'approved',
  verified: 'approved',
  released: 'approved',
  done: 'approved',
  closed: 'approved',
  resolved: 'approved',
  complete: 'approved',
  completed: 'approved',
  ready: 'approved',
  deprecated: 'deprecated',
  obsolete: 'deprecated',
  archived: 'deprecated',
  retired: 'deprecated',
  superseded: 'superseded',
  replaced: 'superseded',
};

export function normalizeImportStatus(raw: unknown): { status: string; original?: string } {
  const original = clean(raw);
  if (!original) return { status: 'draft' };
  const mapped =
    STATUS_SYNONYMS[original.toLowerCase().replaceAll('_', '-')] ??
    STATUS_SYNONYMS[original.toLowerCase()];
  const status = mapped ?? 'draft';
  return status === original ? { status } : { status, original };
}

export function buildDoc(opts: {
  id: string;
  type: string;
  title: string;
  body: string;
  originalUid?: string;
  links?: string[];
  status?: string;
  /** F-35.2: провенанс импорта (файл/лист/строка) — попадает в тело документа. */
  provenance?: string;
}): ImportedMarkdownDoc {
  const title = oneLine(opts.title) || opts.id;
  const normalizedStatus = normalizeImportStatus(opts.status);
  const bodyParts = [clean(opts.body)];
  if (opts.provenance) {
    bodyParts.push(`Источник: ${oneLine(opts.provenance)}.`);
  }
  if (opts.originalUid && opts.originalUid !== opts.id) {
    bodyParts.push(`Исходный UID: ${oneLine(opts.originalUid)}.`);
  }
  if (normalizedStatus.original) {
    bodyParts.push(`Исходный статус: ${oneLine(normalizedStatus.original)}.`);
  }
  if (opts.links && opts.links.length > 0) {
    bodyParts.push(`Связанные требования: ${opts.links.join(', ')}.`);
  }
  const bodyText = bodyParts.filter(Boolean).join('\n\n');
  const triad =
    opts.type === 'user-story' && !/(как\s+[^.]+\s+я\s+хочу|as\s+a\s+.+\s+i\s+want)/i.test(bodyText)
      ? 'Как пользователь, я хочу выполнить требование, чтобы получить измеримую пользу.'
      : '';
  const content = [
    '---',
    `id: ${opts.id}`,
    `type: ${opts.type}`,
    `title: ${JSON.stringify(title)}`,
    `status: ${normalizedStatus.status}`,
    '---',
    '',
    `# ${title}`,
    '',
    ...(triad ? [triad, ''] : []),
    bodyText || 'Требование импортировано из внешней системы.',
    '',
    '## Критерии приёмки',
    '',
    '- AC1: Требование выполняется и проверяется за 2 секунды.',
    '',
    '## Негативный сценарий',
    '',
    'При ошибке ввода или недоступности сервиса система возвращает понятную ошибку.',
    '',
  ].join('\n');
  return { file: `${opts.id}.md`, content };
}

export interface ImportFile {
  path: string;
  content: string;
}

/** F-22.1: Doorstop (YAML-дерево документов и items). */
export function importDoorstop(files: ImportFile[]): ImportedMarkdownDoc[] {
  const items: ImportedMarkdownDoc[] = [];
  const used = new Set<string>();
  const uidToMapped = new Map<string, string>();
  // Сначала собираем UID и назначаем нормализованные ID, затем ссылки.
  const rawItems: { path: string; uid: string; data: Record<string, unknown> }[] = [];
  for (const f of files) {
    if (!/\.ya?ml$/i.test(f.path) || /doorstop\.ya?ml$/i.test(f.path)) continue;
    let data: unknown;
    try {
      data = parseYaml(f.content);
    } catch {
      continue;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
    const obj = data as Record<string, unknown>;
    const uid = typeof obj.uid === 'string' && obj.uid ? obj.uid : f.path.replace(/\.ya?ml$/i, '');
    rawItems.push({ path: f.path, uid, data: obj });
  }
  for (const item of rawItems) {
    const type = typeFromUid(
      item.uid,
      toType(item.data.type ?? item.data.item_type ?? 'requirement'),
    );
    const mapped = normalizeId(item.uid, type, used);
    uidToMapped.set(item.uid, mapped);
    // исходный путь сохраняем для порядка
    (item.data as Record<string, unknown>).__mapped = mapped;
    (item.data as Record<string, unknown>).__type = type;
  }
  for (const item of rawItems) {
    const data = item.data;
    const mapped = String(data.__mapped);
    const type = String(data.__type);
    const links = Array.isArray(data.links)
      ? data.links
          .map((l) => {
            const raw = typeof l === 'string' ? l : String((l as { uid?: unknown })?.uid ?? '');
            const m = /^([\w.-]+)/.exec(raw)?.[1];
            return m ? uidToMapped.get(m) : undefined;
          })
          .filter((x): x is string => Boolean(x))
      : [];
    const text = clean(data.text ?? data.body ?? data.statement ?? data.title ?? data.header ?? '');
    const title =
      typeof data.title === 'string' && data.title.trim()
        ? data.title
        : (text.split('\n')[0] ?? item.uid).slice(0, 80);
    items.push(
      buildDoc({
        id: mapped,
        type,
        title,
        body: text,
        originalUid: item.uid,
        links,
        status: clean(data.status) || 'draft',
      }),
    );
  }
  return items;
}

/** F-22.2: StrictDoc (.sdoc): блоки [REQUIREMENT] с полями UID/TITLE/STATEMENT/RATIONALE. */
export function importStrictDoc(source: string): ImportedMarkdownDoc[] {
  const docs: ImportedMarkdownDoc[] = [];
  const used = new Set<string>();
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: { fields: Record<string, string>; order: string[] }[] = [];
  let current: { fields: Record<string, string>; order: string[] } | null = null;
  let lastKey: string | null = null;
  const flush = (): void => {
    if (current && Object.keys(current.fields).length > 0) blocks.push(current);
    current = null;
    lastKey = null;
  };
  for (const line of lines) {
    const header = line.match(/^\s*\[([A-Z_-]+)\]\s*$/);
    if (header) {
      flush();
      if (header[1] === 'REQUIREMENT') current = { fields: {}, order: [] };
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^([A-Z_-]+):\s*(.*)$/);
    if (kv?.[1]) {
      const key = kv[1];
      // `KEY: |` — YAML literal block: значение начинается со следующей строки.
      current.fields[key] = (kv[2] ?? '').trim() === '|' ? '' : (kv[2] ?? '');
      current.order.push(key);
      lastKey = key;
      continue;
    }
    if (lastKey && line.trim() !== '') {
      // Продолжение многострочного значения (в т.ч. отступы YAML-блока `|`).
      current.fields[lastKey] =
        `${current.fields[lastKey] ?? ''}\n${line.replace(/^ {2}/, '')}`.trim();
    }
  }
  flush();
  for (const block of blocks) {
    const f = block.fields;
    const uid = clean(f.UID) || `SD-${docs.length + 1}`;
    const type = typeFromUid(uid, toType(f.TYPE ?? f.ROLE ?? 'requirement'));
    const id = normalizeId(uid, type, used);
    const statement = clean(f.STATEMENT);
    const rationale = clean(f.RATIONALE);
    const freeform = clean(f.FREEFORM_TEXT);
    const title = clean(f.TITLE) || statement.split('\n')[0]?.slice(0, 80) || id;
    const body = [statement, rationale ? `Обоснование: ${rationale}` : '', freeform]
      .filter(Boolean)
      .join('\n\n');
    // P2-52.2: StrictDoc STATUS читаем (раньше терялся) и нормализуем в buildDoc.
    docs.push(buildDoc({ id, type, title, body, originalUid: uid, status: clean(f.STATUS) }));
  }
  return docs;
}

/** F-22.2: sphinx-needs (needs.json): needs с id/type/status. */
export function importSphinxNeeds(raw: unknown): ImportedMarkdownDoc[] {
  const docs: ImportedMarkdownDoc[] = [];
  const used = new Set<string>();
  const needsList: Record<string, unknown>[] = [];
  if (raw && typeof raw === 'object') {
    const root = raw as {
      versions?: Record<string, { needs?: Record<string, unknown> }>;
      needs?: Record<string, unknown>;
    };
    let latestNeeds: Record<string, unknown> | undefined;
    if (root.versions && typeof root.versions === 'object') {
      const keys = Object.keys(root.versions);
      const latest = keys[keys.length - 1];
      latestNeeds = latest ? root.versions[latest]?.needs : undefined;
    }
    latestNeeds ??= root.needs;
    if (latestNeeds && typeof latestNeeds === 'object') {
      for (const [key, value] of Object.entries(latestNeeds)) {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          needsList.push({
            ...(value as Record<string, unknown>),
            id: (value as Record<string, unknown>).id ?? key,
          });
        }
      }
    }
  }
  const mappedByUid = new Map<string, string>();
  const prepared = needsList.map((need) => {
    const rawId = clean(need.id);
    const type = typeFromUid(rawId, toType(need.type));
    const mapped = normalizeId(rawId, type, used);
    mappedByUid.set(rawId, mapped);
    return { need, type, rawId, mapped };
  });
  for (const { need, type, rawId, mapped } of prepared) {
    const title =
      clean(need.title) || clean(need.description).split('\n')[0]?.slice(0, 80) || mapped;
    const description = clean(need.description);
    const linksRaw = Array.isArray(need.links) ? need.links : [];
    const links = linksRaw
      .map((l) => mappedByUid.get(clean(l)))
      .filter((x): x is string => Boolean(x));
    docs.push(
      buildDoc({
        id: mapped,
        type,
        title,
        body: description,
        originalUid: rawId,
        links,
        status: clean(need.status) || 'draft',
      }),
    );
  }
  return docs;
}

/**
 * F-29: элементы ReqIF (после `parseReqif`) → markdown-документы.
 * Внешние UID нормализуются к встроенным префиксам и сохраняются в описании;
 * статус нормализуется единой `normalizeImportStatus` в buildDoc (P2-52.2).
 */
export function importReqif(items: ReqifItem[]): ImportedMarkdownDoc[] {
  const used = new Set<string>();
  const docs: ImportedMarkdownDoc[] = [];
  items.forEach((item, index) => {
    const rawId = clean(item.id);
    const title = clean(item.title);
    const description = clean(item.description);
    if (!rawId && !title && !description) return;
    const type = typeFromUid(rawId, toType(item.type));
    const id = normalizeId(rawId || `REQ-${index + 1}`, type, used);
    docs.push(
      buildDoc({
        id,
        type,
        title: title || description.split('\n')[0]?.slice(0, 80) || id,
        body: description,
        originalUid: rawId || undefined,
        status: item.status,
      }),
    );
  });
  return docs;
}

/** Уровень заголовка Word по стилю параграфа (Heading1/Title → 1, Heading2 → 2…). */
function docxHeadingLevel(style: string): number | undefined {
  const s = style.trim();
  if (!s) return undefined;
  const m = /^heading\s*(\d+)$/i.exec(s) ?? /^заголовок\s*(\d+)$/i.exec(s);
  if (m?.[1]) return Math.min(6, Math.max(1, Number(m[1])));
  if (/^title$/i.test(s)) return 1;
  if (/^[1-6]$/.test(s)) return Number(s);
  return undefined;
}

/**
 * F-35.2: DOCX → markdown-документы. Секции по Heading1 (подзаголовки → ##),
 * без заголовков — по абзацам с модальностью (должен/shall/must), иначе один
 * документ на файл. Провенанс (файл/абзац) сохраняется в теле.
 */
export function importDocx(buffer: Buffer, fileName = 'document.docx'): ImportedMarkdownDoc[] {
  const paragraphs = extractDocxParagraphs(buffer);
  const used = new Set<string>();
  const docs: ImportedMarkdownDoc[] = [];
  if (paragraphs.length === 0) return docs;
  const headings = paragraphs
    .map((p, idx) => ({ idx, level: docxHeadingLevel(p.style) }))
    .filter((h): h is { idx: number; level: number } => h.level === 1);
  if (headings.length > 0) {
    let docIndex = 0;
    for (let h = 0; h < headings.length; h++) {
      const start = headings[h]?.idx ?? 0;
      const end = headings[h + 1]?.idx ?? paragraphs.length;
      const title = paragraphs[start]?.text ?? '';
      const bodyLines: string[] = [];
      for (let i = start + 1; i < end; i++) {
        const p = paragraphs[i];
        if (!p) continue;
        const lvl = docxHeadingLevel(p.style);
        bodyLines.push(lvl && lvl >= 2 ? `${'#'.repeat(Math.min(6, lvl + 1))} ${p.text}` : p.text);
      }
      docIndex++;
      const rawId = /^([A-Z]{2,}(?:-[A-Z]{2,4})?-\d{2,6})\b/.exec(title)?.[1] ?? `REQ-${docIndex}`;
      const type = typeFromUid(rawId, 'prd');
      const id = normalizeId(rawId, type, used);
      docs.push(
        buildDoc({
          id,
          type,
          title: title.slice(0, 120),
          body: bodyLines.join('\n\n'),
          status: 'draft',
          provenance: `${fileName} (§ ${docIndex}, абзац ${start + 1})`,
        }),
      );
    }
    return docs;
  }
  // Без H1: требования ищем по модальности; если не нашли — один документ из файла.
  const reqRe = /(?:должен|должна|должно|должны|обязан[а]?|shall|must)(?![A-Za-zА-Яа-яЁё])/i;
  const reqParas = paragraphs.filter((p) => reqRe.test(p.text));
  if (reqParas.length > 0) {
    reqParas.forEach((p, i) => {
      const type = 'prd';
      const id = normalizeId(`REQ-${i + 1}`, type, used);
      docs.push(
        buildDoc({
          id,
          type,
          title: p.text.slice(0, 120),
          body: p.text,
          status: 'draft',
          provenance: `${fileName} (абзац ${paragraphs.indexOf(p) + 1})`,
        }),
      );
    });
    return docs;
  }
  const type = 'prd';
  const id = normalizeId('REQ-1', type, used);
  docs.push(
    buildDoc({
      id,
      type,
      title: paragraphs[0]?.text.slice(0, 120) || fileName,
      body: paragraphs.map((p) => p.text).join('\n\n'),
      status: 'draft',
      provenance: `${fileName} (весь документ, абзацев: ${paragraphs.length})`,
    }),
  );
  return docs;
}

/** Заголовок колонки XLSX → роль (id/title/description/type/status). */
function xlsxColumnRole(header: string): string | undefined {
  const h = header.trim().toLowerCase().replace(/ё/g, 'е');
  if (!h) return undefined;
  if (/^(id|идентификатор|код|№|номер|uid)$/.test(h)) return 'id';
  if (/^(title|название|наименование|заголовок|тема|summary)$/.test(h)) return 'title';
  if (
    /^(description|описание|текст|требование|requirement|statement|формулировка|текст требования)$/.test(
      h,
    )
  ) {
    return 'description';
  }
  if (/^(type|тип)$/.test(h)) return 'type';
  if (/^(status|статус)$/.test(h)) return 'status';
  if (/^(priority|приоритет)$/.test(h)) return 'priority';
  return undefined;
}

/**
 * F-35.2: XLSX → markdown-документы (первый лист: заголовок колонок id/title/
 * description/type/status, иначе колонки 0/1/2). Провенанс: файл/лист/строка.
 */
export function importXlsx(buffer: Buffer, fileName = 'table.xlsx'): ImportedMarkdownDoc[] {
  const rows = extractXlsxRows(buffer);
  if (rows.length === 0) return [];
  const sheetName = rows[0]?.sheet ?? 'Sheet1';
  const sheetRows = rows
    .filter((r) => r.sheet === sheetName)
    .sort((a, b) => a.rowNumber - b.rowNumber);
  const used = new Set<string>();
  const docs: ImportedMarkdownDoc[] = [];
  const header = sheetRows[0]?.cells ?? [];
  const roles = header.map((h) => xlsxColumnRole(h));
  const hasHeader = roles.some((r) => r === 'description' || r === 'title' || r === 'id');
  const colIndex = (role: string): number => roles.indexOf(role);
  const dataRows = hasHeader ? sheetRows.slice(1) : sheetRows;
  const getCell = (cells: string[], role: string, fallbackIdx?: number): string => {
    if (hasHeader) {
      const idx = colIndex(role);
      return idx >= 0 ? (cells[idx] ?? '').trim() : '';
    }
    return (cells[fallbackIdx ?? 0] ?? '').trim();
  };
  let docIndex = 0;
  for (const row of dataRows) {
    if (row.cells.every((c) => c.trim() === '')) continue;
    const rawId = getCell(row.cells, 'id', 0);
    const rawType = getCell(row.cells, 'type');
    const type = typeFromUid(rawId, toType(rawType || 'requirement'));
    const title = getCell(row.cells, 'title', 1);
    const description = getCell(row.cells, 'description', 2);
    const status = getCell(row.cells, 'status');
    const priority = getCell(row.cells, 'priority');
    docIndex++;
    const id = normalizeId(rawId || `REQ-${docIndex}`, type, used);
    const bodyParts = [description];
    if (priority) bodyParts.push(`Приоритет: ${priority}.`);
    docs.push(
      buildDoc({
        id,
        type,
        title:
          title || description.split('\n')[0]?.slice(0, 80) || `${sheetName} r${row.rowNumber}`,
        body: bodyParts.filter(Boolean).join('\n\n'),
        originalUid: rawId || undefined,
        status: status || 'draft',
        provenance: `${fileName} › лист «${sheetName}», строка ${row.rowNumber}`,
      }),
    );
  }
  return docs;
}

function pdfProvenance(fileName: string, pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const first = sorted[0] ?? 1;
  const last = sorted[sorted.length - 1] ?? first;
  return first === last
    ? `${fileName} (страница ${first})`
    : `${fileName} (страницы ${first}–${last})`;
}

/**
 * F-35.2: PDF → markdown-документы по текстовому слою (см. pdf.ts): секции по
 * строкам с встроенным ID, иначе группы строк с модальностью (должен/shall/must
 * плюс строки-продолжения), иначе — один документ на файл. Провенанс: страница.
 */
export function importPdf(
  buffer: Buffer,
  fileName = 'document.pdf',
  quality?: PdfDecodeQuality,
  externalHook?: (buffer: Buffer) => string | null,
): ImportedMarkdownDoc[] {
  const lines = extractPdfLines(buffer, quality, externalHook);
  const used = new Set<string>();
  const docs: ImportedMarkdownDoc[] = [];
  const idHeadRe = /^(?:\d+(?:\.\d+)*\.?\s+)?((?:US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6})\b\s*(.*)$/;
  const heads = lines
    .map((line, idx) => ({ idx, match: idHeadRe.exec(line.text) }))
    .filter((h) => h.match !== null);
  if (heads.length > 0) {
    heads.forEach((head, h) => {
      const start = head.idx;
      const end = heads[h + 1]?.idx ?? lines.length;
      const titleLine = lines[start]?.text ?? '';
      const rawId = head.match?.[1] ?? `REQ-${h + 1}`;
      const type = typeFromUid(rawId, 'prd');
      const id = normalizeId(rawId, type, used);
      const bodyLines = lines.slice(start + 1, end);
      docs.push(
        buildDoc({
          id,
          type,
          title: titleLine.slice(0, 120),
          body: bodyLines.map((l) => l.text).join('\n'),
          status: 'draft',
          provenance: pdfProvenance(
            fileName,
            lines.slice(start, end).map((l) => l.page),
          ),
        }),
      );
    });
    return docs;
  }
  const reqRe = /(?:должен|должна|должно|должны|обязан[а]?|shall|must)(?![A-Za-zА-Яа-яЁё])/i;
  const terminalRe = /[.!?…]["'»)\]]?\s*$/;
  const groups: (typeof lines)[] = [];
  for (const line of lines) {
    const currentGroup = groups[groups.length - 1];
    const lastText = currentGroup?.[currentGroup.length - 1]?.text ?? '';
    const continues =
      currentGroup !== undefined && currentGroup.length > 0 && !terminalRe.test(lastText);
    if (reqRe.test(line.text) && !continues) {
      groups.push([line]);
    } else if (continues && currentGroup) {
      // Строка-продолжение незавершённого модального предложения.
      currentGroup.push(line);
    }
  }
  if (groups.length > 0) {
    groups.forEach((group, i) => {
      const first = group[0];
      if (!first) return;
      const type = 'prd';
      const id = normalizeId(`REQ-${i + 1}`, type, used);
      docs.push(
        buildDoc({
          id,
          type,
          title: first.text.slice(0, 120),
          body: group.map((l) => l.text).join('\n'),
          status: 'draft',
          provenance: pdfProvenance(
            fileName,
            group.map((l) => l.page),
          ),
        }),
      );
    });
    return docs;
  }
  const type = 'prd';
  const id = normalizeId('REQ-1', type, used);
  docs.push(
    buildDoc({
      id,
      type,
      title: lines[0]?.text.slice(0, 120) || fileName,
      body: lines.map((l) => l.text).join('\n'),
      status: 'draft',
      provenance: `${fileName} (весь документ, страниц: ${Math.max(...lines.map((l) => l.page))})`,
    }),
  );
  return docs;
}

/** Автоопределение формата импорта по имени/расширению (F-22.3, F-29: ReqIF, F-35.2: DOCX/XLSX/PDF). */
export function detectImportFormat(
  input: string,
  isDirectory = false,
):
  | 'doorstop'
  | 'strictdoc'
  | 'sphinx-needs'
  | 'openapi'
  | 'reqif'
  | 'docx'
  | 'xlsx'
  | 'pdf'
  | 'html'
  | 'rst'
  | 'org'
  | 'typ'
  | 'rtf'
  | 'odt'
  | 'obsidian' {
  const lower = input.toLowerCase();
  if (isDirectory || /(?:^|[\\/])(?:doorstop\.ya?ml|\.doorstop\.yml)$/.test(lower))
    return 'doorstop';
  if (lower.endsWith('.sdoc')) return 'strictdoc';
  if (/(?:^|[\\/])needs\.json$/.test(lower)) return 'sphinx-needs';
  if (lower.endsWith('.docx')) return 'docx';
  if (lower.endsWith('.xlsx')) return 'xlsx';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.xhtml')) return 'html';
  if (lower.endsWith('.rst')) return 'rst';
  if (lower.endsWith('.org')) return 'org';
  if (lower.endsWith('.typ')) return 'typ';
  if (lower.endsWith('.rtf')) return 'rtf';
  if (lower.endsWith('.odt')) return 'odt';
  if (lower.endsWith('.reqif') || lower.endsWith('.xml')) return 'reqif';
  return 'openapi';
}
