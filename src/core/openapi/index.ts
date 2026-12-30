export interface ImportedDoc {
  file: string;
  content: string;
}

const METHOD_ORDER = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * P2-52.1: безопасный YAML-скаляр для title. Голые `true`/`null`/`123`/`[x]`
 * верхнеуровневый YAML читает не строкой — такие (и прочие рискованные) заголовки
 * экранируем JSON.stringify (валидный double-quoted YAML).
 */
function yamlTitle(title: string): string {
  const t = title;
  const hazardous =
    t.trim() !== t ||
    /[\n\r\t]/.test(t) ||
    /^(?:true|false|null|yes|no|on|off|~)$/i.test(t) ||
    /^[-+]?(?:\d[\d_]*|\d*\.\d+|\d+\.\d*)(?:[eE][-+]?\d+)?$/.test(t) ||
    /^[-+]?\.(?:inf|nan)$/i.test(t) ||
    /^[[\]{},&*#?|>"'!%@`=-]/.test(t) ||
    /^[-:](?:\s|$)/.test(t) ||
    /:\s/.test(t) ||
    /:$/.test(t) ||
    /\s#/.test(t) ||
    /[:#"']/.test(t);
  return hazardous ? JSON.stringify(t) : t;
}

/** Одна строка для заголовка/пунктов списка: переносы → пробел (P2-25). */
function oneLine(s: string): string {
  return s.replace(/\r\n|\r|\n/g, ' ').trim();
}

function domainOf(path: string): string {
  const first = path.split('/').filter(Boolean)[0] ?? 'api';
  const letters = first.replace(/[^A-Za-z]/g, '').toUpperCase();
  return (letters.slice(0, 3) || 'API').padEnd(2, 'X').slice(0, 4);
}

/** Импорт OpenAPI 3.x: каждая операция — use-case с AC по 2xx и негативом по ошибкам. */
export function importOpenApi(spec: unknown): ImportedDoc[] {
  if (!isRecord(spec) || !isRecord(spec.paths)) {
    throw new Error('Не OpenAPI-документ: отсутствует объект paths');
  }
  const counters = new Map<string, number>();
  const out: ImportedDoc[] = [];
  for (const path of Object.keys(spec.paths).sort()) {
    const item = spec.paths[path];
    if (!isRecord(item)) continue;
    for (const method of METHOD_ORDER) {
      const op = item[method];
      if (!isRecord(op)) continue;
      const domain = domainOf(path);
      const n = (counters.get(domain) ?? 0) + 1;
      counters.set(domain, n);
      const id = `UC-${domain}-${String(n).padStart(2, '0')}`;
      const methodUpper = method.toUpperCase();
      const title =
        (typeof op.summary === 'string' && op.summary) ||
        (typeof op.operationId === 'string' && op.operationId) ||
        `${methodUpper} ${path}`;
      const responses = isRecord(op.responses) ? op.responses : {};
      const codes = Object.keys(responses).sort();
      const positive = codes.filter((c) => /^2\d\d$/.test(c) || c === 'default');
      const negative = codes.filter((c) => /^[45]\d\d$/.test(c));
      const describe = (code: string): string => {
        const r = responses[code];
        const desc = isRecord(r) && typeof r.description === 'string' ? r.description : '';
        return oneLine(`${methodUpper} ${path} возвращает код ${code}${desc ? ` (${desc})` : ''}`);
      };
      const acItems =
        positive.length > 0
          ? positive.map((c, i) => `- AC${i + 1}: ${describe(c)}`)
          : [`- AC1: ${oneLine(`${methodUpper} ${path} выполняется успешно (HTTP 2xx)`)}`];
      const negItems =
        negative.length > 0
          ? negative.map((c, i) => `- ACneg${i + 1}: ${describe(c)}`)
          : ['Опишите поведение при недопустимом вводе или ошибке обращения.'];
      const description =
        typeof op.description === 'string' && op.description
          ? op.description
          : `Основной поток: ${methodUpper} ${path}.`;
      out.push({
        file: `${id}.md`,
        content: [
          '---',
          `id: ${id}`,
          'type: use-case',
          `title: ${yamlTitle(title)}`,
          'status: draft',
          '---',
          '',
          `# ${oneLine(title)}`,
          '',
          description,
          '',
          '## Критерии приёмки',
          '',
          ...acItems,
          '',
          // F-30.2: ошибочные ответы API — это альтернативный поток use-case (SA-STR-042).
          '## Альтернативный поток и негативный сценарий',
          '',
          ...negItems,
          '',
        ].join('\n'),
      });
    }
  }
  return out;
}

/** F-55.3: одна операция OpenAPI для сверки с требованиями. */
export interface OpenApiOperationRef {
  id: string;
  method: string;
  path: string;
  summary: string;
  codes: string[];
  title: string;
}

/** F-55.3: результат сверки спецификации с требованиями воркспейса. */
export interface OpenApiDriftReport {
  operations: number;
  /** Операции, для которых нет требования-покрытия (по ID, пути или summary). */
  uncovered: {
    id: string;
    method: string;
    path: string;
    reason: 'no-mention' | 'status-code-drift';
    missingCodes?: string[];
  }[];
  /** Требования, ссылающиеся на METHOD path, отсутствующий в спецификации. */
  staleRequirements: { id: string; path: string; ref: string }[];
}

function flattenOperations(spec: unknown): OpenApiOperationRef[] {
  if (!isRecord(spec) || !isRecord(spec.paths)) {
    throw new Error('Не OpenAPI-документ: отсутствует объект paths');
  }
  const counters = new Map<string, number>();
  const out: OpenApiOperationRef[] = [];
  for (const path of Object.keys(spec.paths).sort()) {
    const item = spec.paths[path];
    if (!isRecord(item)) continue;
    for (const method of METHOD_ORDER) {
      const op = item[method];
      if (!isRecord(op)) continue;
      const domain = domainOf(path);
      const n = (counters.get(domain) ?? 0) + 1;
      counters.set(domain, n);
      const methodUpper = method.toUpperCase();
      const title =
        (typeof op.summary === 'string' && op.summary) ||
        (typeof op.operationId === 'string' && op.operationId) ||
        `${methodUpper} ${path}`;
      const codes = isRecord(op.responses) ? Object.keys(op.responses).sort() : [];
      out.push({
        id: `UC-${domain}-${String(n).padStart(2, '0')}`,
        method: methodUpper,
        path,
        summary: oneLine(title),
        codes,
        title: oneLine(title),
      });
    }
  }
  return out;
}

/**
 * F-55.3: drift-детект «спецификация изменилась, требование не обновлено».
 * Покрытие ищется в теле/frontmatter документов по:
 * - `METHOD /path` (например, `GET /orders/{id}`),
 * - пути `/orders/{id}` вместе с методом в том же документе,
 * - summary/operationId операции,
 * - ID операции из сгенерированного импорта (`UC-ORD-01`).
 * Если операция упомянута, но в требовании перечислены не все коды ответов
 * спецификации — сообщается `status-code-drift` с пропущенными кодами.
 */
export function detectOpenApiDrift(
  spec: unknown,
  reqDocs: { path: string; content: string }[],
): OpenApiDriftReport {
  const operations = flattenOperations(spec);
  const uncovered: OpenApiDriftReport['uncovered'] = [];
  const specPaths = new Set(operations.map((o) => `${o.method} ${o.path}`));
  const rawRe =
    /(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s+(\/[A-Za-z0-9_{}\-/]*(?:\.[A-Za-z0-9_{}\-/]+)*)/gi;
  for (const op of operations) {
    const exactRef = `${op.method} ${op.path}`.toLowerCase();
    const softRefs = [op.path, op.summary, op.id]
      .map((r) => r.toLowerCase())
      .filter((r) => r.length >= 4);
    const matching = reqDocs.filter((d) => {
      const text = d.content.toLowerCase();
      if (text.includes(exactRef)) return true;
      // Мягкое совпадение (путь/summary/ID) засчитывается только при совпадении
      // метода в том же документе: иначе GET /orders покрывает и POST /orders.
      const hasMethod = new RegExp(`\\b${op.method}\\b`, 'i').test(d.content);
      return hasMethod && softRefs.some((r) => text.includes(r));
    });
    if (matching.length === 0) {
      uncovered.push({ id: op.id, method: op.method, path: op.path, reason: 'no-mention' });
      continue;
    }
    const documentedCodes = new Set<string>();
    for (const d of matching) {
      for (const m of d.content.matchAll(/\b([1-5]\d\d)\b/g)) documentedCodes.add(m[1] as string);
    }
    const missingCodes = op.codes.filter((c) => /^[1-5]\d\d$/.test(c) && !documentedCodes.has(c));
    if (missingCodes.length > 0 && documentedCodes.size > 0) {
      uncovered.push({
        id: op.id,
        method: op.method,
        path: op.path,
        reason: 'status-code-drift',
        missingCodes,
      });
    }
  }
  const staleRequirements: OpenApiDriftReport['staleRequirements'] = [];
  for (const d of reqDocs) {
    for (const m of d.content.matchAll(rawRe)) {
      const ref = `${m[1]?.toUpperCase()} ${m[2]}`;
      if (!specPaths.has(ref)) {
        staleRequirements.push({ id: d.path, path: d.path, ref });
      }
    }
  }
  return {
    operations: operations.length,
    uncovered,
    staleRequirements: staleRequirements.filter(
      (x, i, arr) => arr.findIndex((y) => y.id === x.id && y.ref === x.ref) === i,
    ),
  };
}
