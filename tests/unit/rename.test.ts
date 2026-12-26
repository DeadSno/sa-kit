import { applySaKitPreset, DEFAULT_CONFIG } from '../../src/core/index.js';
import { planRename } from '../../src/core/navigation/index.js';

const DOC = `---
id: US-001
type: user-story
title: Выбор слота
status: draft
---

# US-001 — Выбор слота

См. US-001.AC1 и US-001.
`;

const REF_DOC = '# T\n\nРеализует US-001 полностью.\n';

const inputs = [
  { path: 'us.md', source: DOC },
  { path: 'ref.md', source: REF_DOC },
];

describe('planRename (core)', () => {
  it('переименовывает объявления и упоминания, суффикс .ACn сохраняется', () => {
    const plan = planRename(inputs, 'US-001', 'US-009', structuredClone(DEFAULT_CONFIG));
    expect(plan.oldId).toBe('US-001');
    expect(plan.files).toHaveLength(2);
    const texts = plan.files.flatMap((f) => f.edits.map((e) => e.newText));
    expect(texts).toContain('US-009');
    expect(texts).toContain('US-009.AC1');
    const total = plan.files.reduce((n, f) => n + f.edits.length, 0);
    expect(total).toBe(5);
  });

  it('коллизия с существующим ID запрещена', () => {
    const many = [...inputs, { path: 'other.md', source: '---\nid: US-009\n---\n' }];
    expect(() => planRename(many, 'US-001', 'US-009', structuredClone(DEFAULT_CONFIG))).toThrow(
      /уже существует/,
    );
  });

  it('смена префикса запрещена', () => {
    expect(() => planRename(inputs, 'US-001', 'FR-009', structuredClone(DEFAULT_CONFIG))).toThrow(
      /Префикс/,
    );
  });

  it('TC-id: переименовывает тест-кейс по заголовку, коллизии запрещены', () => {
    const tcInputs = [
      {
        path: 'tc.md',
        source:
          '# Тест-кейсы\n\n### TC-001 — Покупка\n\n- **ID**: TC-001\n\n### TC-002 — Возврат\n',
      },
      { path: 'ref.md', source: 'Покрывает TC-001 полностью.\n' },
    ];
    const plan = planRename(tcInputs, 'TC-001', 'TC-099', structuredClone(DEFAULT_CONFIG));
    const texts = plan.files.flatMap((f) => f.edits.map((e) => e.newText));
    expect(texts).toEqual(['TC-099', 'TC-099', 'TC-099']);
    expect(() => planRename(tcInputs, 'TC-001', 'TC-002', structuredClone(DEFAULT_CONFIG))).toThrow(
      /уже существует/,
    );
    expect(() => planRename(tcInputs, 'TC-777', 'TC-099', structuredClone(DEFAULT_CONFIG))).toThrow(
      /не объявлен/,
    );
  });

  it('невалидный формат и несуществующий ID отклоняются', () => {
    expect(() => planRename(inputs, 'US-001', 'US-9', structuredClone(DEFAULT_CONFIG))).toThrow(
      /формату/,
    );
    const preset = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'zooticket');
    expect(() => planRename(inputs, 'US-001', 'US-0001', preset)).toThrow(/паттерн/);
    expect(() => planRename(inputs, 'US-777', 'US-009', structuredClone(DEFAULT_CONFIG))).toThrow(
      /не найдено/,
    );
    expect(() => planRename(inputs, 'US-001', 'US-001', structuredClone(DEFAULT_CONFIG))).toThrow(
      /совпадает/,
    );
  });
});
