import { formatBadge } from '../reporter/index.js';
import type { Report } from '../types/index.js';

/**
 * F-54.3: витрина публикации — отчёт lint → страница Confluence (storage XHTML)
 * или Notion (blocks JSON) с badge score. Сеть не используется: формируется
 * полезная нагрузка для последующей публикации API трекера/вики.
 */

export type ShowcaseTarget = 'confluence' | 'notion' | 'badge';

export interface ShowcaseOptions {
  target: ShowcaseTarget;
  title?: string;
  /** Внешний URL для SVG-бейджа в Notion (Notion image требует URL). */
  badgeUrl?: string;
}

function esc(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

const summaryLine = (report: Report): string => {
  const s = report.summary;
  return `score=${s.score} · minScore=${s.minScore ?? s.score} · errors=${s.errors} · warnings=${s.warnings} · infos=${s.infos} · exit=${report.exitCode}`;
};

/** Confluence storage format (XHTML) с вложением SVG-бейджа и таблицей нарушений. */
export function formatConfluenceShowcase(
  report: Report,
  title = 'SA-Kit — отчёт качества требований',
): string {
  const rows = report.files.flatMap((f) =>
    f.diagnostics.map(
      (d) =>
        `<tr><td>${esc(f.path)}</td><td>${esc(d.ruleId)}</td><td>${esc(d.severity)}</td><td>${esc(d.message)}</td></tr>`,
    ),
  );
  return [
    `<h1>${esc(title)}</h1>`,
    '<p><ac:image><ri:attachment ri:filename="sa-kit-badge.svg" /></ac:image></p>',
    `<p>${esc(summaryLine(report))}</p>`,
    ...(report.notice ? [`<p><strong>${esc(report.notice)}</strong></p>`] : []),
    '<table><tbody><tr><th>Файл</th><th>Правило</th><th>Severity</th><th>Сообщение</th></tr>',
    ...(rows.length > 0 ? rows : ['<tr><td colspan="4">Нарушений нет</td></tr>']),
    '</tbody></table>',
  ].join('\n');
}

/** Notion blocks JSON (API v1): heading + image(badge) + summary + diag list. */
export function buildNotionShowcase(
  report: Report,
  opts: { title?: string; badgeUrl?: string } = {},
): { object: 'list'; results: Record<string, unknown>[] } {
  const title = opts.title ?? 'SA-Kit — отчёт качества требований';
  const blocks: Record<string, unknown>[] = [
    {
      object: 'block',
      type: 'heading_1',
      heading_1: { rich_text: [{ type: 'text', text: { content: title } }] },
    },
  ];
  if (opts.badgeUrl) {
    blocks.push({
      object: 'block',
      type: 'image',
      image: { type: 'external', external: { url: opts.badgeUrl } },
    });
  }
  blocks.push({
    object: 'block',
    type: 'paragraph',
    paragraph: { rich_text: [{ type: 'text', text: { content: summaryLine(report) } }] },
  });
  if (report.notice) {
    blocks.push({
      object: 'block',
      type: 'paragraph',
      paragraph: {
        rich_text: [
          { type: 'text', text: { content: report.notice }, annotations: { bold: true } },
        ],
      },
    });
  }
  const items = report.files.flatMap((f) =>
    f.diagnostics.map((d) => `${f.path}: ${d.ruleId} (${d.severity}) — ${d.message}`),
  );
  for (const item of items.slice(0, 100)) {
    blocks.push({
      object: 'block',
      type: 'bulleted_list_item',
      bulleted_list_item: { rich_text: [{ type: 'text', text: { content: item.slice(0, 2000) } }] },
    });
  }
  return { object: 'list', results: blocks };
}

/** Единая точка сборки витрины по отчёту. */
export function buildShowcase(report: Report, opts: ShowcaseOptions): string {
  if (opts.target === 'badge') return formatBadge(report);
  if (opts.target === 'notion') {
    return JSON.stringify(buildNotionShowcase(report, opts), null, 2);
  }
  return formatConfluenceShowcase(report, opts.title);
}
