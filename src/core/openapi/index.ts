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
