import {
  ARTIFACT_TEMPLATE_DOCS,
  buildNfrGapReport,
  DEFAULT_CONFIG,
  formatNfrReport,
  parseDocument,
  parseNfrSpec,
  runStructural,
} from '../../src/core/index.js';

const nfrDoc = (
  id: string,
  title: string,
  fmExtra = '',
  body = 'Система должна отвечать не более чем за 200 мс.',
) => `---
id: ${id}
type: nfr
title: ${title}
status: draft
${fmExtra}---

# ${title}

## Формулировка

${body}

## Критерии приёмки

- AC1: не более 200 мс.

## Негативный сценарий

Ошибка при превышении 200 мс.
`;

const nestedComplete = `nfr:
  attribute: performance
  metric: p95 времени ответа
  target: "не более 200 ms"
  measurement: нагрузочный тест JMeter, 100 RPS
  conditions: датасет 10 000 заказов
  window: 5 минут
`;

const run044 = (source: string) =>
  (
    runStructural([{ path: 'nfr.md', source }], structuredClone(DEFAULT_CONFIG)).files[0]
      ?.diagnostics ?? []
  ).filter((d) => d.ruleId === 'SA-STR-044');

describe('F-33.1: структурированная NFR-схема и отчёт пробелов', () => {
  it('parseNfrSpec читает вложенную и плоскую схему, выводит атрибут и недостающие поля', () => {
    const nested = parseNfrSpec(
      parseDocument('a.md', nfrDoc('NFR-101', 'Время отклика API', nestedComplete)),
    );
    expect(nested.declared).toBe(true);
    expect(nested.missing).toEqual([]);
    expect(nested.attribute).toBe('performance');
    expect(nested.attributeExplicit).toBe(true);
    expect(nested.target).toBe('не более 200 ms');
    expect(nested.fields.metric).toContain('p95');

    const flat = parseNfrSpec(
      parseDocument('b.md', nfrDoc('NFR-102', 'Время отклика API', 'metric: p95\n')),
    );
    expect(flat.declared).toBe(true);
    expect(flat.attribute).toBe('performance');
    expect(flat.attributeExplicit).toBe(false);
    expect(flat.missing).toEqual(['measurement', 'conditions', 'window']);

    const none = parseNfrSpec(parseDocument('c.md', nfrDoc('NFR-103', 'Прочее')));
    expect(none.declared).toBe(false);
    expect(none.missing).toEqual([]);
  });

  it('SA-STR-044: без схемы — тихо; неполная схема и неизвестный атрибут — warn', () => {
    // Без объявленных полей правило молчит (совместимость с SA-STR-034).
    expect(run044(nfrDoc('NFR-103', 'Прочее'))).toHaveLength(0);
    // Полная вложенная схема — чисто.
    expect(run044(nfrDoc('NFR-101', 'Время отклика API', nestedComplete))).toHaveLength(0);
    // Плоское частичное объявление — перечислены недостающие поля.
    const partial = run044(nfrDoc('NFR-102', 'Время отклика API', 'metric: p95\n'));
    expect(partial).toHaveLength(1);
    expect(partial[0]?.message).toContain('не заданы поля: measurement, conditions, window');
    // Неизвестный атрибут — отдельная диагностика.
    const unknown = run044(
      nfrDoc('NFR-104', 'Время отклика API', 'nfr:\n  attribute: speed\n  metric: p95\n'),
    );
    expect(unknown.some((d) => d.message.includes('неизвестный атрибут «speed»'))).toBe(true);
    // Не-NFR документ с похожими полями не проверяется.
    const prd = nfrDoc('FR-100', 'Функция', 'metric: p95\n').replace('type: nfr', 'type: prd');
    expect(run044(prd)).toHaveLength(0);
  });

  it('шаблон init --artifact nfr валиден и проходит SA-STR-044', () => {
    const doc = parseDocument('nfr.md', ARTIFACT_TEMPLATE_DOCS.nfr);
    const spec = parseNfrSpec(doc);
    expect(spec.declared).toBe(true);
    expect(spec.missing).toEqual([]);
    expect(spec.attribute).toBe('performance');
    expect(run044(ARTIFACT_TEMPLATE_DOCS.nfr)).toHaveLength(0);
  });

  it('buildNfrGapReport/formatNfrReport группируют по атрибутам и показывают пробелы', () => {
    const docs = [
      parseDocument('spec/nfr-101.md', nfrDoc('NFR-101', 'Время отклика API', nestedComplete)),
      parseDocument(
        'spec/nfr-102.md',
        nfrDoc('NFR-102', 'Безопасность доступа', 'metric: число попыток входа\n'),
      ),
      parseDocument('spec/nfr-103.md', nfrDoc('NFR-103', 'Прочее')),
    ];
    const report = buildNfrGapReport(docs);
    expect(report.total).toBe(3);
    expect(report.structured).toBe(2);
    expect(report.complete).toBe(1);
    expect(report.unclassified).toBe(1);
    const perf = report.byAttribute.find((a) => a.attribute === 'performance');
    expect(perf).toEqual({ attribute: 'performance', docs: 1, structured: 1, complete: 1 });
    const sec = report.byAttribute.find((a) => a.attribute === 'security');
    expect(sec).toEqual({ attribute: 'security', docs: 1, structured: 1, complete: 0 });
    expect(report.uncoveredAttributes).toContain('usability');
    expect(report.uncoveredAttributes).toContain('compliance');
    expect(report.uncoveredAttributes).not.toContain('performance');
    const incomplete = report.docs.find((d) => d.id === 'NFR-102');
    expect(incomplete?.missing).toEqual(['measurement', 'conditions', 'window']);
    const text = formatNfrReport(report);
    expect(text).toContain('NFR-документов: 3; структурированная схема: 2 (полная: 1)');
    expect(text).toContain('performance: 1 (схема: 1, полная: 1)');
    expect(text).toContain('usability: 0 (схема: 0, полная: 0) [пробел]');
    expect(text).toContain('Без структурированной схемы');
    expect(text).toContain('NFR-103');
    expect(text).toContain('Неполная схема');
    expect(text).toContain('NFR-102');
    expect(formatNfrReport(buildNfrGapReport([]))).toBe('NFR-документов не найдено.');
  });

  // F-44.1: ISO/IEC 25010 (8 характеристик) и QAS-полнота в отчёте пробелов.
  it('F-44.1: compatibility как атрибут, ISO-покрытие и QAS в nfr-report', () => {
    const docs = [
      parseDocument(
        'spec/nfr-201.md',
        nfrDoc(
          'NFR-201',
          'Совместимость с внешними системами',
          'attribute: compatibility\nqas:\n  stimulus: пик запросов\n  environment: продакшн\n  artifact: API\n  response: отвечает\n  responseMeasure: p95 < 200 мс\n',
        ),
      ),
      parseDocument('spec/nfr-202.md', nfrDoc('NFR-202', 'Прочее', 'qas:\n  stimulus: запрос\n')),
      parseDocument(
        'spec/fr-201.md',
        '---\nid: FR-201\ntype: prd\ntitle: Оплата\nstatus: draft\n---\n\n# Оплата\n\nСистема должна принимать оплату.\n',
      ),
    ];
    const report = buildNfrGapReport(docs);
    const compat = report.byAttribute.find((a) => a.attribute === 'compatibility');
    expect(compat?.docs).toBe(1);
    expect(report.iso25010).toHaveLength(8);
    const isoCompat = report.iso25010.find((c) => c.characteristic === 'compatibility');
    expect(isoCompat?.docs).toBe(1);
    const isoFunc = report.iso25010.find((c) => c.characteristic === 'functional-suitability');
    expect(isoFunc?.docs).toBe(1);
    expect(report.qasDeclared).toBe(2);
    expect(report.qasComplete).toBe(1);
    const incompleteQas = report.docs.find((d) => d.id === 'NFR-202');
    expect(incompleteQas?.qasComplete).toBe(false);
    expect(incompleteQas?.qasMissing).toEqual([
      'environment',
      'artifact',
      'response',
      'responseMeasure',
    ]);
    const text = formatNfrReport(report);
    expect(text).toContain('Покрытие ISO/IEC 25010:');
    expect(text).toContain('compatibility (Совместимость): 1');
    expect(text).toContain('QAS-сценарии: объявлено 2, полностью заполнено 1');
    expect(text).toContain('Неполный QAS');
  });
});
