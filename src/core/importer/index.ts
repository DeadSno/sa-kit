import { parse as parseYaml } from 'yaml';
import type { ReqifItem } from '../exporter/index.js';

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

function buildDoc(opts: {
  id: string;
  type: string;
  title: string;
  body: string;
  originalUid?: string;
  links?: string[];
  status?: string;
}): ImportedMarkdownDoc {
  const title = oneLine(opts.title) || opts.id;
  const normalizedStatus = normalizeImportStatus(opts.status);
  const bodyParts = [clean(opts.body)];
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

/** Автоопределение формата импорта по имени/расширению (F-22.3, F-29: ReqIF). */
export function detectImportFormat(
  input: string,
  isDirectory = false,
): 'doorstop' | 'strictdoc' | 'sphinx-needs' | 'openapi' | 'reqif' {
  const lower = input.toLowerCase();
  if (isDirectory || /(?:^|[\\/])(?:doorstop\.ya?ml|\.doorstop\.yml)$/.test(lower))
    return 'doorstop';
  if (lower.endsWith('.sdoc')) return 'strictdoc';
  if (/(?:^|[\\/])needs\.json$/.test(lower)) return 'sphinx-needs';
  if (lower.endsWith('.reqif') || lower.endsWith('.xml')) return 'reqif';
  return 'openapi';
}
