import { formatGraph, type RequirementGraph } from '../graph/index.js';
import { baseId, collectDeclaredIds } from '../ids/index.js';
import { buildAcMatrix } from '../tracer/index.js';
import type { ParsedDocument, Report, TraceReport } from '../types/index.js';
import { normalizeWorkspacePath } from '../workspace/index.js';

/**
 * F-88.1: генератор статичного портала корпуса (`sa-kit site`):
 * навигация по ID, страница требования (поля, связи, покрытие, история из report),
 * trace-матрица, граф и клиентский поиск по JSON-индексу. Без сети, один каталог.
 */

export interface SiteRequirement {
  id: string;
  type: string;
  title: string;
  status: string;
  version: string;
  priority: string;
  path: string;
  page: string;
  links: { relation: string; direction: 'out' | 'in'; target: string }[];
  tests: string[];
  diagnostics: number;
}

export interface SiteBundle {
  files: Map<string, string>;
  requirements: SiteRequirement[];
  index: {
    requirements: SiteRequirement[];
    searchTerms: { id: string; title: string; page: string; keywords: string }[];
  };
}

function escapeHtml(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function pageForId(id: string): string {
  return `req-${id.replace(/[^A-Za-z0-9_-]/g, '_')}.html`;
}

const STYLE = `<style>
body{font-family:system-ui,sans-serif;margin:0 auto;max-width:960px;padding:1.5rem;color:#111}
table{border-collapse:collapse;margin:1rem 0;width:100%}
th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}
header{border-bottom:2px solid #111;padding-bottom:.5rem;margin-bottom:1rem}
nav a{margin-right:1rem}
.search{margin:1rem 0}
pre{background:#f6f6f6;padding:1rem;overflow:auto}
</style>`;

function pageShell(title: string, body: string): string {
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>${STYLE}</head><body>
<header><strong>SA-Kit портал корпуса</strong> <nav><a href="index.html">Требования</a><a href="trace.html">Трассировка</a><a href="graph.html">Граф</a></nav></header>
${body}
</body></html>
`;
}

function str(v: unknown): string {
  return v === undefined || v === null ? '' : String(v).trim();
}

/** Строит полный портал в памяти (файлы ещё не записаны — запись делает CLI). */
export function buildSiteBundle(input: {
  docs: ParsedDocument[];
  graph: RequirementGraph;
  trace: TraceReport;
  report: Report;
  history?: { score: number; ts: string }[];
}): SiteBundle {
  const { docs, graph, trace } = input;

  const docById = new Map<string, ParsedDocument>();
  for (const doc of docs) {
    for (const id of collectDeclaredIds(doc)) {
      const base = baseId(id);
      if (!docById.has(base)) docById.set(base, doc);
    }
  }

  const testsById = new Map<string, string[]>();
  const covered = new Set<string>();
  for (const req of trace.requirements) {
    const id = baseId(req.id);
    const tests = [...new Set(req.refs.map((r) => r.testName ?? r.file))].sort();
    testsById.set(id, tests);
    if (req.refs.some((r) => r.kind !== 'mention' && r.status !== 'skipped')) covered.add(id);
  }

  const diagCountById = new Map<string, number>();
  for (const f of input.report.files) {
    const id = f.id ? baseId(f.id) : undefined;
    if (id) diagCountById.set(id, (diagCountById.get(id) ?? 0) + f.diagnostics.length);
  }

  const neighborsOf = (id: string): SiteRequirement['links'] => {
    const out: SiteRequirement['links'] = [];
    for (const e of graph.edges) {
      if (e.from === id) out.push({ relation: e.relation, direction: 'out', target: e.to });
      if (e.to === id) out.push({ relation: e.relation, direction: 'in', target: e.from });
    }
    return out.sort(
      (a, b) =>
        a.relation.localeCompare(b.relation) ||
        a.direction.localeCompare(b.direction) ||
        a.target.localeCompare(b.target),
    );
  };

  const requirements: SiteRequirement[] = [];
  const seen = new Set<string>();
  for (const doc of docs) {
    for (const rawId of collectDeclaredIds(doc)) {
      const id = baseId(rawId);
      if (seen.has(id) || id.startsWith('TC-')) continue;
      seen.add(id);
      requirements.push({
        id,
        type: str(doc.frontmatter?.type),
        title: str(doc.frontmatter?.title) || id,
        status: str(doc.frontmatter?.status),
        version: str(doc.frontmatter?.version),
        priority: str(doc.frontmatter?.priority),
        path: normalizeWorkspacePath((doc.path.split('#')[0] ?? doc.path).replaceAll('\\', '/')),
        page: pageForId(id),
        links: neighborsOf(id),
        tests: testsById.get(id) ?? [],
        diagnostics: diagCountById.get(id) ?? 0,
      });
    }
  }
  requirements.sort((a, b) => a.id.localeCompare(b.id));

  const files = new Map<string, string>();

  // Поиск по JSON-индексу (клиентский, без сервера).
  const searchTerms = requirements.map((r) => ({
    id: r.id,
    title: r.title,
    page: r.page,
    keywords: [r.id, r.type, r.status, r.title, ...r.tests].join(' ').toLowerCase(),
  }));
  const indexJson = JSON.stringify({ requirements, searchTerms }, null, 2);
  files.set('search-index.json', `${indexJson}\n`);

  // Главная: навигация по ID + поиск.
  const rows = requirements
    .map(
      (r) =>
        `<tr><td><a href="${escapeHtml(r.page)}">${escapeHtml(r.id)}</a></td><td>${escapeHtml(r.type)}</td><td>${escapeHtml(r.title)}</td><td>${escapeHtml(r.status)}</td><td>${escapeHtml(r.path)}</td><td>${covered.has(r.id) ? 'да' : 'нет'}</td></tr>`,
    )
    .join('\n');
  files.set(
    'index.html',
    pageShell(
      'Требования — SA-Kit',
      `<h1>Требования (${requirements.length})</h1>
<div class="search"><input id="q" type="search" placeholder="Поиск по ID и названию…" oninput="filterRows()"></div>
<table><thead><tr><th>ID</th><th>Тип</th><th>Заголовок</th><th>Статус</th><th>Файл</th><th>Покрыто</th></tr></thead><tbody>${rows}</tbody></table>
<script>
async function loadIndex(){try{return await (await fetch('search-index.json')).json()}catch(_){return null}}
let terms=[];
loadIndex().then(d=>{if(d)terms=d.searchTerms||[]});
function filterRows(){const q=document.getElementById('q').value.toLowerCase();document.querySelectorAll('tbody tr').forEach(tr=>{tr.style.display=tr.textContent.toLowerCase().includes(q)?'':'none'})}
</script>`,
    ),
  );

  // Страницы требований.
  for (const r of requirements) {
    const doc = docById.get(r.id);
    const linksHtml =
      r.links.length > 0
        ? r.links
            .map((l) => {
              const targetPage = pageForId(l.target);
              const exists = requirements.some((x) => x.id === l.target);
              return `<li>${escapeHtml(l.relation)} ${l.direction === 'out' ? '→' : '←'} ${exists ? `<a href="${escapeHtml(targetPage)}">${escapeHtml(l.target)}</a>` : escapeHtml(l.target)}</li>`;
            })
            .join('\n')
        : '<li>(нет)</li>';
    const fields: [string, string][] = [
      ['Тип', r.type],
      ['Статус', r.status],
      ['Версия', r.version],
      ['Приоритет', r.priority],
      ['Файл', r.path],
      ['Диагностик', String(r.diagnostics)],
      ['Покрытие', covered.has(r.id) ? 'да' : 'нет'],
    ];
    const body = `<h1>${escapeHtml(r.id)} — ${escapeHtml(r.title)}</h1>
<table><tbody>${fields.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('\n')}</tbody></table>
<h2>Связи</h2><ul>${linksHtml}</ul>
<h2>Тесты</h2>${r.tests.length > 0 ? `<ul>${r.tests.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>` : '<p>(нет)</p>'}
<h2>Текст</h2><pre>${escapeHtml(doc?.source ?? '')}</pre>`;
    files.set(r.page, pageShell(`${r.id} — ${r.title}`, body));
  }

  // Trace-матрица AC×TC.
  const matrix = buildAcMatrix(trace, docs);
  const matrixRows = matrix
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.id)}.${escapeHtml(row.ac)}</td><td>${escapeHtml(row.coveredBy.join(', '))}</td><td>${row.covered ? 'да' : 'нет'}</td></tr>`,
    )
    .join('\n');
  files.set(
    'trace.html',
    pageShell(
      'Трассировка — SA-Kit',
      `<h1>Trace-матрица AC×TC</h1><p>Покрыто требований: ${trace.coverage.covered}/${trace.coverage.total} (${trace.coverage.percent}%)</p>
<table><thead><tr><th>Критерий</th><th>Покрывающие тесты</th><th>Покрыто</th></tr></thead><tbody>${matrixRows}</tbody></table>`,
    ),
  );

  // Граф (mermaid без внешней сети: код блока + таблица рёбер).
  const mermaid = formatGraph(graph, 'mermaid');
  const edgeRows = graph.edges
    .map(
      (e) =>
        `<tr><td>${escapeHtml(e.from)}</td><td>${escapeHtml(e.relation)}</td><td>${escapeHtml(e.to)}</td><td>${escapeHtml(e.source)}</td></tr>`,
    )
    .join('\n');
  files.set(
    'graph.html',
    pageShell(
      'Граф — SA-Kit',
      `<h1>Граф требований</h1><p>Узлов: ${graph.nodes.length}, связей: ${graph.edges.length}</p>
<pre>${escapeHtml(mermaid)}</pre>
<table><thead><tr><th>От</th><th>Связь</th><th>Кому</th><th>Источник</th></tr></thead><tbody>${edgeRows}</tbody></table>`,
    ),
  );

  return { files, requirements, index: { requirements, searchTerms } };
}
