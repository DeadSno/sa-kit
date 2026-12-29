import { buildDomainMetrics, formatDomainMetrics } from '../../src/core/index.js';

describe('F-31.4: метрики точности доменных профилей', () => {
  it('golden и anti кейсы дают TP/FP/FN и не смешивают домены', () => {
    const golden =
      '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\nregulatoryBasis: 152-ФЗ\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n## Аудит операций\n\nЖурнал хранится 30 дней.\n\n## Идемпотентность и 2FA/SCA\n\nПовтор не создаёт платёж.\n\n## Негативные сценарии платежей: отказ и оспаривание\n\nОтказ платежа описан.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const anti =
      '---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\nregulatoryBasis: 152-ФЗ\n---\n\n# T\n\nСистема должна отвечать за 2 секунды.\n\n## Пустой раздел\n\nТекст.\n\n## Идемпотентность и 2FA/SCA\n\nПовтор не создаёт платёж.\n\n## Негативные сценарии платежей: отказ и оспаривание\n\nОтказ платежа описан.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const corpus = [
      JSON.stringify({ domain: 'bank', case: 'golden', expect: null, text: golden }),
      JSON.stringify({ domain: 'bank', case: 'anti', expect: 'SA-CUS-911', text: anti }),
    ].join('\n');
    const report = buildDomainMetrics(corpus);
    expect(report.byDomain).toEqual([
      {
        domain: 'bank',
        cases: 2,
        tp: 1,
        fp: 0,
        fn: 0,
        precision: 100,
        recall: 100,
      },
    ]);
    expect(report.note).toContain('не является сертификацией');
    expect(report.skippedLines).toBe(0);
    expect(formatDomainMetrics(report)).toContain('bank: cases=2 TP=1 FP=0 FN=0 P=100% R=100%');
  });

  it('P2-93: битые строки не пропадают молча из доменных метрик', () => {
    const corpus = ['{broken', JSON.stringify({ domain: 'bank' })].join('\n');
    const report = buildDomainMetrics(corpus);
    expect(report.byDomain).toEqual([]);
    expect(report.skippedLines).toBe(2);
    expect(formatDomainMetrics(report)).toContain('Пропущено битых строк корпуса: 2');
  });
});
