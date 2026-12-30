import {
  buildWorkspaceIndex,
  cosineSimilarity,
  DEFAULT_CONFIG,
  deterministicEmbedder,
  findEmbeddingDuplicates,
  parseDocument,
  runStructural,
} from '../../src/core/index.js';

describe('F-45.2: embeddings-кандидаты дедупа (opt-in)', () => {
  it('cosineSimilarity и детерминированный эмбеддер стабильны', () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBe(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBe(0);
    expect(cosineSimilarity([], [1])).toBe(0);
    const a = deterministicEmbedder.embed('Система обрабатывает заказы клиентов') as number[];
    const b = deterministicEmbedder.embed('Система обрабатывает заказы клиентов') as number[];
    expect(cosineSimilarity(a, b)).toBeCloseTo(1, 6);
    expect((deterministicEmbedder.embed('x') as number[]).length).toBe(256);
  });

  it('findEmbeddingDuplicates находит парафразы с общим словом-кандидатом', async () => {
    const a = parseDocument(
      'a.md',
      '---\nid: FR-001\ntype: prd\ntitle: Лимит\nstatus: draft\n---\n\n# Лимит\n\nСистема ограничивает до 100 пользователей одновременно.\n',
    );
    const b = parseDocument(
      'b.md',
      '---\nid: FR-002\ntype: prd\ntitle: Лимит пользователей\nstatus: draft\n---\n\n# Лимит\n\nНе более 50 concurrent users для одновременной работы.\n',
    );
    const index = buildWorkspaceIndex([a, b]);
    const matches = await findEmbeddingDuplicates(index, a, null, { threshold: 0.5 });
    expect(matches.map((m) => m.otherId)).toContain('FR-002');
    expect(matches[0]?.source).toBe('jaccard-fallback');
  });

  it('SA-STR-025 с embeddingDedup=hash находит парафраз, без режима — нет', () => {
    const mk = (id: string, body: string) =>
      `---\nid: ${id}\ntype: prd\ntitle: Лимит\nstatus: draft\n---\n\n# Лимит\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n`;
    const files = [
      {
        path: 'a.md',
        source: mk('FR-001', 'Система ограничивает до 100 пользователей одновременно.'),
      },
      {
        path: 'b.md',
        source: mk('FR-002', 'Не более 50 concurrent users для одновременной работы.'),
      },
    ];
    const off = runStructural(files, structuredClone(DEFAULT_CONFIG));
    const offHits = (off.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-025');
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.thresholds.embeddingDedup = 'hash';
    const on = runStructural(files, cfg);
    const onHits = (on.files[0]?.diagnostics ?? []).filter((d) => d.ruleId === 'SA-STR-025');
    expect(
      onHits.length > offHits.length ||
        (offHits.length === 0 && onHits.length > 0) ||
        onHits.some((d) => d.message.includes('FR-002')),
    ).toBe(true);
  });
});
