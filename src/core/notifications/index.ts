import type { Report } from '../types/index.js';

/**
 * F-58.2: детерминированные полезные нагрузки уведомлений о ревью требований
 * (Telegram MarkdownV2 и GitHub PR-comment) без сети и токенов — отправку
 * выполняет внешний конвейер с секретами из env.
 */

const escapeTelegram = (s: string): string => s.replace(/([_*[\]()~`>#+\-=|{}.!])/g, '\\$1');

export interface TelegramReviewOptions {
  title?: string;
  maxItems?: number;
  repoUrl?: string;
}

/** Компактный отчёт для Telegram Bot API (parse_mode=MarkdownV2). */
export function formatTelegramReview(report: Report, opts: TelegramReviewOptions = {}): string {
  const s = report.summary;
  const items = report.files.flatMap((f) => f.diagnostics.map((d) => ({ path: f.path, ...d })));
  const limit = Math.max(1, opts.maxItems ?? 10);
  const lines = [
    `*${escapeTelegram(opts.title ?? 'SA-Kit: ревью требований')}*`,
    `score: ${escapeTelegram(String(s.score))} · errors: ${s.errors} · warnings: ${s.warnings}`,
    `gate: ${escapeTelegram(report.exitCode === 0 ? 'пройден' : 'НЕ пройден')}`,
  ];
  if (opts.repoUrl) lines.push(escapeTelegram(opts.repoUrl));
  if (report.notice) lines.push(escapeTelegram(report.notice));
  const shown = items.filter((d) => d.severity !== 'info').slice(0, limit);
  for (const d of shown) {
    lines.push(
      `• ${escapeTelegram(`${d.path}: ${d.ruleId} (${d.severity}) — ${d.message.slice(0, 140)}`)}`,
    );
  }
  if (items.length > shown.length) {
    lines.push(escapeTelegram(`… и ещё ${items.length - shown.length} диагностик`));
  }
  return lines.join('\n');
}

export interface GitHubCommentOptions {
  maxItems?: number;
}

/** PR-comment для GitHub App / Actions (GitHub Flavored Markdown). */
export function formatGitHubPrComment(report: Report, opts: GitHubCommentOptions = {}): string {
  const s = report.summary;
  const items = report.files.flatMap((f) => f.diagnostics.map((d) => ({ path: f.path, ...d })));
  const limit = Math.max(1, opts.maxItems ?? 30);
  const shown = items.slice(0, limit);
  const lines = [
    '## SA-Kit: объективный гейт требований',
    `**${report.exitCode === 0 ? 'Пройден' : 'Не пройден'}** · score=${s.score} · errors=${s.errors} · warnings=${s.warnings} · infos=${s.infos}`,
    '',
  ];
  if (report.notice) lines.push(`> ${report.notice}`, '');
  if (shown.length === 0) {
    lines.push('Нарушений нет.');
  } else {
    lines.push('| Файл | Строка | Правило | Severity | Сообщение |', '|---|---:|---|---|---|');
    for (const d of shown) {
      lines.push(
        `| \`${d.path}\` | ${d.range.start.line} | \`${d.ruleId}\` | ${d.severity} | ${d.message.replace(/\|/g, '\\|').replace(/\n/g, ' ')} |`,
      );
    }
    if (items.length > shown.length)
      lines.push('', `Показаны первые ${shown.length} из ${items.length}.`);
  }
  return lines.join('\n');
}

interface SarifResult {
  level?: string;
  ruleId?: string;
  message?: { text?: string };
  locations?: {
    physicalLocation?: { artifactLocation?: { uri?: string }; region?: { startLine?: number } };
  }[];
}

/** Сводка по SARIF-отчёту без повторного запуска линтера. */
export function formatSarifReviewComment(sarif: unknown, maxItems = 30): string {
  const runs = (sarif as { runs?: { results?: SarifResult[] }[] })?.runs ?? [];
  const results = runs.flatMap((r) => r.results ?? []);
  const errors = results.filter((r) => (r.level ?? 'warning') === 'error').length;
  const warnings = results.length - errors;
  const lines = [
    '## SA-Kit: SARIF-ревью требований',
    `**${errors > 0 ? 'Не пройден' : 'Пройден'}** · errors=${errors} · warnings=${warnings}`,
    '',
  ];
  if (results.length === 0) lines.push('Нарушений нет.');
  for (const r of results.slice(0, maxItems)) {
    const loc = r.locations?.[0]?.physicalLocation;
    lines.push(
      `- \`${loc?.artifactLocation?.uri ?? '?'}:${loc?.region?.startLine ?? 1}\` \`${r.ruleId ?? ''}\` (${r.level ?? 'warning'}): ${r.message?.text ?? ''}`,
    );
  }
  return lines.join('\n');
}
