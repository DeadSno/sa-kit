import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assessDocument,
  buildSemanticContext,
  buildSemanticPrompt,
  FileCache,
  parseDocument,
  type SemanticProvider,
  semanticContextForDoc,
} from '../../src/core/index.js';

// F-70.1: контекстное host-ревью — глоссарий, граф-соседи, связанные NFR, бюджет.

const fr1 = parseDocument(
  'spec/FR-001.md',
  `---
id: FR-001
type: prd
title: Оформление заказа
status: draft
---

# Оформление заказа

Система должна создавать заказ не более чем за 2 секунды и проверять остаток.

## Критерии приёмки

- AC1: Заказ создаётся за 2 секунды.

## Негативный сценарий

Ошибка оплаты.
`,
);

const fr2 = parseDocument(
  'spec/FR-002.md',
  `---
id: FR-002
type: prd
title: Детализация заказа
status: draft
relations:
  - derives:FR-001
---

# Детализация заказа

Система детализирует состав заказа за 1 секунду.

## Критерии приёмки

- AC1: Состав виден за 1 секунду.

## Негативный сценарий

Ошибка.
`,
);

const fr3 = parseDocument(
  'spec/FR-003.md',
  `---
id: FR-003
type: prd
title: Новый заказ
status: draft
relations:
  - supersedes:FR-001
---

# Новый заказ

Система создаёт новый заказ за 3 секунды.

## Критерии приёмки

- AC1: Создаётся за 3 секунды.

## Негативный сценарий

Ошибка.
`,
);

const nfr1 = parseDocument(
  'spec/NFR-001.md',
  `---
id: NFR-001
type: nfr
title: Производительность оформления
status: approved
relations:
  - related:FR-001
---

# Производительность оформления

Система должна оформлять заказ не более чем за 200 мс по p95.

## Критерии приёмки

- AC1: p95 не более 200 мс.

## Негативный сценарий

Деградация.
`,
);

const ALL = [fr1, fr2, fr3, nfr1];
const GLOSSARY = [
  { preferred: 'заказ', forbidden: ['order', 'приказ'] },
  { preferred: 'абонемент', forbidden: ['подписка'] },
];

describe('F-70.1: buildSemanticContext', () => {
  it('включает только встречающиеся термины глоссария с запрещёнными синонимами', () => {
    const ctx = buildSemanticContext(fr1, { glossaryTerms: GLOSSARY, docs: ALL });
    expect(ctx).toContain('Принятые термины глоссария');
    expect(ctx).toContain('«заказ» (не использовать: order, приказ)');
    expect(ctx).not.toContain('абонемент');
  });

  it('добавляет соседей derives/supersedes и связанный NFR со сниппетами', () => {
    const ctx = buildSemanticContext(fr1, { docs: ALL });
    expect(ctx).toContain('Связанные требования и NFR');
    expect(ctx).toContain('FR-002 (требование, derives ← FR-001): Детализация заказа');
    expect(ctx).toContain('FR-003 (требование, supersedes ← FR-001): Новый заказ');
    expect(ctx).toContain('NFR-001 (NFR, related ← FR-001): Производительность оформления');
    // Приоритет supersedes — раньше derives.
    expect(ctx.indexOf('FR-003')).toBeLessThan(ctx.indexOf('FR-002'));
  });

  it('соблюдает бюджет символов и лимит соседей', () => {
    const tiny = buildSemanticContext(fr1, {
      docs: ALL,
      glossaryTerms: GLOSSARY,
      maxContextChars: 120,
    });
    expect(tiny.length).toBeLessThanOrEqual(120);
    expect(tiny).toContain('Принятые термины глоссария');

    const one = buildSemanticContext(fr1, { docs: ALL, maxNeighbors: 1 });
    expect(one).toContain('FR-003');
    expect(one).not.toContain('FR-002');
  });

  it('без совпадений и соседей возвращает пустую строку', () => {
    const lone = parseDocument(
      'spec/FR-099.md',
      '---\nid: FR-099\ntype: prd\ntitle: Соло\nstatus: draft\n---\n\n# Соло\n\nТекст без связей и терминов глоссария.\n',
    );
    expect(buildSemanticContext(lone, { docs: [lone], glossaryTerms: GLOSSARY })).toBe('');
    expect(semanticContextForDoc(lone, [lone], GLOSSARY)).toBe('');
  });

  it('контекст попадает в промпт вне документа; без контекста промпт прежний', () => {
    const ctx = buildSemanticContext(fr1, { docs: ALL, glossaryTerms: GLOSSARY });
    const withCtx = buildSemanticPrompt(
      { id: 'FR-001', path: 'spec/FR-001.md', source: fr1.source },
      { context: ctx },
    );
    expect(withCtx).toContain('Справочный контекст');
    expect(withCtx).toContain('FR-002');
    expect(withCtx).toContain('evidenceQuote по-прежнему бери из текста документа ниже');

    const plain = buildSemanticPrompt({ id: 'FR-001', path: 'spec/FR-001.md', source: fr1.source });
    expect(plain).not.toContain('Справочный контекст');
  });

  it('assessDocument передаёт контекст провайдеру (промпт содержит соседа)', async () => {
    const seen: string[] = [];
    const provider: SemanticProvider = {
      name: 'fake',
      model: 'stub',
      assessRaw: async (prompt: string) => {
        seen.push(prompt);
        return { findings: [] };
      },
    };
    const ctx = semanticContextForDoc(fr1, ALL, GLOSSARY);
    await assessDocument(
      provider,
      { id: 'FR-001', path: 'spec/FR-001.md', source: fr1.source },
      { context: ctx },
    );
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain('FR-003');
    expect(seen[0]).toContain('NFR-001');
  });
});

describe('F-70.2: cacheOnly (diff-aware семантика)', () => {
  const source = 'Система должна работать быстро.\n';
  const mkProvider = () => {
    const state = { calls: 0 };
    const provider: SemanticProvider = {
      name: 'fake',
      model: 'stub',
      assessRaw: async () => {
        state.calls++;
        return {
          findings: [
            { ruleId: 'SA-SEM-003', severity: 'warn', message: 'm', evidenceQuote: 'быстро' },
          ],
        };
      },
    };
    return { provider, state };
  };

  it('cacheOnly: хит кэша без вызовов; мисс — пустой результат без вызовов', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-cacheonly-'));
    try {
      const cache = new FileCache({ enabled: true, dir });
      const doc = { path: 'a.md', source };
      const first = mkProvider();
      const r1 = await assessDocument(first.provider, doc, { cache });
      expect(first.state.calls).toBe(1);
      expect(r1.findings).toHaveLength(1);

      const second = mkProvider();
      const r2 = await assessDocument(second.provider, doc, { cache, cacheOnly: true });
      expect(second.state.calls).toBe(0);
      expect(r2.findings).toHaveLength(1);

      const coldCache = new FileCache({ enabled: true, dir: join(dir, 'cold') });
      const third = mkProvider();
      const r3 = await assessDocument(third.provider, doc, { cache: coldCache, cacheOnly: true });
      expect(third.state.calls).toBe(0);
      expect(r3.findings).toEqual([]);

      const fourth = mkProvider();
      const r4 = await assessDocument(fourth.provider, doc, { cacheOnly: true });
      expect(fourth.state.calls).toBe(0);
      expect(r4.findings).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
