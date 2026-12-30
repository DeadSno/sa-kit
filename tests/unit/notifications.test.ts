import {
  DEFAULT_CONFIG,
  formatGitHubPrComment,
  formatSarifReviewComment,
  formatTelegramReview,
  runStructural,
} from '../../src/core/index.js';

describe('F-58.2: уведомления Telegram и GitHub PR-comment', () => {
  const report = runStructural(
    [
      {
        path: 'spec/us.md',
        source:
          '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nПользователь должен быстро входить.\n',
      },
    ],
    structuredClone(DEFAULT_CONFIG),
  );

  it('Telegram MarkdownV2 экранирует спецсимволы и показывает gate/диагностики', () => {
    const text = formatTelegramReview(report, { title: 'SA-Kit: ревью (dev)' });
    expect(text).toContain('*SA\\-Kit: ревью \\(dev\\)*');
    expect(text).toContain('gate:');
    expect(text).toContain('SA\\-STR\\-');
    expect(text).toContain('\\(');
  });

  it('GitHub PR-comment — GFM-таблица с путями и правилами', () => {
    const md = formatGitHubPrComment(report, { maxItems: 5 });
    expect(md).toContain('## SA-Kit: объективный гейт требований');
    expect(md).toContain('| Файл | Строка | Правило | Severity | Сообщение |');
    expect(md).toContain('spec/us.md');
    expect(md).toContain('SA-STR-');
  });

  it('SARIF-сводка считает error/warning из SARIF', () => {
    const md = formatSarifReviewComment({
      runs: [
        {
          results: [
            { level: 'error', ruleId: 'SA-STR-001', message: { text: 'Нет ID' } },
            { level: 'warning', ruleId: 'SA-STR-006', message: { text: 'Туманно' } },
          ],
        },
      ],
    });
    expect(md).toContain('errors=1 · warnings=1');
    expect(md).toContain('SA-STR-001');
  });
});
