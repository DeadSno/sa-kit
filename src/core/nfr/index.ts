import type { ParsedDocument } from '../types/index.js';

/** F-33.1: атрибуты качества NFR (чек-лист VOLERE/INCOSE, docs/INTEGRATION.md). */
export const NFR_ATTRIBUTES = [
  'performance',
  'security',
  'reliability',
  'usability',
  'maintainability',
  'portability',
  'compliance',
] as const;

export type NfrAttribute = (typeof NFR_ATTRIBUTES)[number];

/** Обязательные поля структурированной NFR-схемы. */
export const NFR_SCHEMA_FIELDS = ['metric', 'measurement', 'conditions', 'window'] as const;
export type NfrSchemaField = (typeof NFR_SCHEMA_FIELDS)[number];

export interface NfrSpec {
  /** В документе объявлена структурированная схема (nfr: {...} или плоские поля). */
  declared: boolean;
  fields: Partial<Record<NfrSchemaField, string>>;
  /** Целевое значение/порог из схемы (необязательное поле). */
  target?: string;
  /** Атрибут качества: явно указанный либо выведенный из текста. */
  attribute?: NfrAttribute;
  /** Атрибут указан явно (поле attribute), а не выведен эвристикой. */
  attributeExplicit: boolean;
  /** Не заданные обязательные поля схемы. */
  missing: NfrSchemaField[];
}

/** F-33.1: документ является NFR (тип nfr или ID NFR-*). */
export function isNfrDocument(doc: ParsedDocument): boolean {
  return doc.frontmatter?.type === 'nfr' || /^NFR-/.test(doc.frontmatter?.id ?? '');
}

const ATTRIBUTE_PATTERNS: { attribute: NfrAttribute; re: RegExp }[] = [
  {
    attribute: 'performance',
    re: /(производительн|отклик|latency|throughput|пропускн|время\s+ответа|запрос\w*\s+в\s+секунду|\brps\b|\bp9\d\b|нагрузк|performance)/i,
  },
  {
    attribute: 'security',
    re: /(безопасн|аутентифик|авторизац|шифрован|security|auth|tls|\bsca\b|\b2fa\b|уязвим)/i,
  },
  {
    attribute: 'reliability',
    re: /(надёжн|надежн|доступн|отказоустойч|reliability|availability|uptime|\bmtbf\b|\brto\b|\brpo\b|\bsla\b)/i,
  },
  {
    attribute: 'usability',
    re: /(удобств|юзабилит|usability|понятн|время\s+задачи|success\s+rate)/i,
  },
  {
    attribute: 'maintainability',
    re: /(сопровожд|поддержив|maintainab|сложност|покрыти\w*\s+тест|time\s+to\s+change)/i,
  },
  {
    attribute: 'portability',
    re: /(переносимост|portab|платформ|верси\w*\s+окруж|окружени)/i,
  },
  {
    attribute: 'compliance',
    re: /(соответств|комплаенс|compliance|норматив|стандарт|регламент|гост|\bgost\b|152-фз|gdpr)/i,
  },
];

/** F-33.1: вывод атрибута качества из текста (заголовок + начало документа). */
export function inferNfrAttribute(text: string): NfrAttribute | undefined {
  for (const { attribute, re } of ATTRIBUTE_PATTERNS) {
    if (re.test(text)) return attribute;
  }
  return undefined;
}

const asString = (v: unknown): string =>
  typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v).trim() : '';

/**
 * F-33.1: разбор структурированной NFR-схемы из frontmatter.
 * Поддерживаются вложенный `nfr: { metric, measurement, conditions, window, target, attribute }`
 * и плоские поля верхнего уровня (`metric`, `measurement`, `conditions`, `window`).
 */
export function parseNfrSpec(doc: ParsedDocument): NfrSpec {
  const fm = doc.frontmatter ?? {};
  const rawNfr = fm.nfr;
  const nested =
    rawNfr && typeof rawNfr === 'object' && !Array.isArray(rawNfr)
      ? (rawNfr as Record<string, unknown>)
      : undefined;
  const pick = (key: string): string => asString(nested?.[key]) || asString(fm[key]);
  const fields: Partial<Record<NfrSchemaField, string>> = {};
  for (const field of NFR_SCHEMA_FIELDS) {
    const value = pick(field);
    if (value) fields[field] = value;
  }
  const target = pick('target');
  const declared =
    nested !== undefined || NFR_SCHEMA_FIELDS.some((field) => (fields[field] ?? '') !== '');
  const explicitAttr = pick('attribute') || asString(fm.nfrAttribute);
  const lowerAttr = explicitAttr.toLowerCase();
  const attributeExplicit = (NFR_ATTRIBUTES as readonly string[]).includes(lowerAttr);
  const inferred = attributeExplicit
    ? (lowerAttr as NfrAttribute)
    : inferNfrAttribute(
        `${doc.frontmatter?.title ?? ''} ${doc.frontmatter?.id ?? ''} ${doc.source.slice(0, 1500)}`,
      );
  const missing = declared ? NFR_SCHEMA_FIELDS.filter((field) => !fields[field]) : [];
  return {
    declared,
    fields,
    ...(target ? { target } : {}),
    ...(inferred ? { attribute: inferred } : {}),
    attributeExplicit,
    missing,
  };
}

export interface NfrGapDoc {
  id: string;
  path: string;
  attribute: NfrAttribute | 'unclassified';
  attributeExplicit: boolean;
  structured: boolean;
  complete: boolean;
  missing: NfrSchemaField[];
  hasTarget: boolean;
}

export interface NfrGapReport {
  total: number;
  /** Документы с объявленной структурированной схемой. */
  structured: number;
  /** Документы с полной структурированной схемой. */
  complete: number;
  byAttribute: {
    attribute: NfrAttribute;
    docs: number;
    structured: number;
    complete: number;
  }[];
  unclassified: number;
  /** Атрибуты чек-листа без единого NFR-документа. */
  uncoveredAttributes: NfrAttribute[];
  docs: NfrGapDoc[];
}

/** F-33.1: отчёт пробелов NFR по атрибутам качества и структурированной схеме. */
export function buildNfrGapReport(docs: ParsedDocument[]): NfrGapReport {
  const nfrDocs = docs.filter(isNfrDocument);
  const counts = new Map<NfrAttribute, { docs: number; structured: number; complete: number }>();
  for (const attribute of NFR_ATTRIBUTES) {
    counts.set(attribute, { docs: 0, structured: 0, complete: 0 });
  }
  const items: NfrGapDoc[] = [];
  let unclassified = 0;
  let structured = 0;
  let complete = 0;
  for (const doc of nfrDocs) {
    const spec = parseNfrSpec(doc);
    const id = doc.frontmatter?.id ? String(doc.frontmatter.id) : doc.path;
    const isComplete = spec.declared && spec.missing.length === 0;
    if (spec.declared) structured++;
    if (isComplete) complete++;
    const attribute = spec.attribute ?? 'unclassified';
    if (attribute === 'unclassified') {
      unclassified++;
    } else {
      const c = counts.get(attribute);
      if (c) {
        c.docs++;
        if (spec.declared) c.structured++;
        if (isComplete) c.complete++;
      }
    }
    items.push({
      id,
      path: doc.path,
      attribute,
      attributeExplicit: spec.attributeExplicit,
      structured: spec.declared,
      complete: isComplete,
      missing: spec.missing,
      hasTarget: Boolean(spec.target),
    });
  }
  const byAttribute = NFR_ATTRIBUTES.map((attribute) => ({
    attribute,
    ...(counts.get(attribute) ?? { docs: 0, structured: 0, complete: 0 }),
  }));
  return {
    total: nfrDocs.length,
    structured,
    complete,
    byAttribute,
    unclassified,
    uncoveredAttributes: byAttribute.filter((a) => a.docs === 0).map((a) => a.attribute),
    docs: items,
  };
}

/** Текстовое представление отчёта пробелов NFR (CLI). */
export function formatNfrReport(report: NfrGapReport): string {
  if (report.total === 0) return 'NFR-документов не найдено.';
  const lines: string[] = [];
  lines.push(
    `NFR-документов: ${report.total}; структурированная схема: ${report.structured} (полная: ${report.complete}); без атрибута: ${report.unclassified}`,
  );
  lines.push('Атрибуты качества:');
  for (const row of report.byAttribute) {
    const gap = row.docs === 0 ? ' [пробел]' : '';
    lines.push(
      `  ${row.attribute}: ${row.docs} (схема: ${row.structured}, полная: ${row.complete})${gap}`,
    );
  }
  if (report.uncoveredAttributes.length > 0) {
    lines.push(`Не покрыты атрибуты: ${report.uncoveredAttributes.join(', ')}`);
  }
  const withoutSchema = report.docs.filter((d) => !d.structured);
  if (withoutSchema.length > 0) {
    lines.push('Без структурированной схемы (metric/measurement/conditions/window):');
    for (const d of withoutSchema) {
      lines.push(`  - ${d.id} (${d.path}, ${d.attribute})`);
    }
  }
  const incomplete = report.docs.filter((d) => d.structured && !d.complete);
  if (incomplete.length > 0) {
    lines.push('Неполная схема:');
    for (const d of incomplete) {
      lines.push(`  - ${d.id} (${d.path}): не заданы ${d.missing.join(', ')}`);
    }
  }
  return lines.join('\n');
}
