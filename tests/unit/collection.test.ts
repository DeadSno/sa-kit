import {
  applySaKitPreset,
  clearParseCache,
  DEFAULT_CONFIG,
  parseDocument,
  runStructural,
  splitCollection,
  splitLargeDocument,
  TARGET_TEMPLATES,
} from '../../src/core/index.js';

const COLLECTION = `# Функциональные требования (FR)

| Поле | Значение |
|------|----------|
| Статус | draft |

---

### FR-01

| ID | FR-01 |
| Статус | draft |
| Приоритет (MoSCoW) | Must |

## Формулировка

Система должна показывать только свободные слоты.

## Критерии приёмки

- AC1: маркер-А только свободные слоты.

## Негативный сценарий

Нет свободных мест.

---

### FR-02

| ID | FR-02 |
| Статус | draft |
| Приоритет (MoSCoW) | Should |

## Формулировка

Система должна рассчитывать общую сумму.

## Критерии приёмки

- AC1: маркер-Б сумма из типов и количеств.

## Негативный сценарий

Количество билетов меньше одного.
`;

describe('collection mode (документы-коллекции ZooTicket)', () => {
  it('splitCollection режет по заголовкам секций и читает метаданные таблиц', () => {
    const doc = parseDocument('functional-requirements.md', COLLECTION);
    const parts = splitCollection(doc);
    expect(parts.map((p) => p.frontmatter?.id)).toEqual(['FR-01', 'FR-02']);
    expect(parts[0]?.frontmatter?.status).toBe('draft');
    expect(parts[0]?.frontmatter?.priority).toBe('Must');
    expect(parts[1]?.frontmatter?.priority).toBe('Should');
    expect(parts[1]?.frontmatter?.type).toBe('prd');
    const text0 = (parts[0]?.segments ?? []).map((s) => s.text).join(' ');
    const text1 = (parts[1]?.segments ?? []).map((s) => s.text).join(' ');
    expect(text0).toContain('маркер-А');
    expect(text0).not.toContain('маркер-Б');
    expect(text1).toContain('маркер-Б');
  });

  it('runStructural с collections.enabled литует коллекцию как отдельные требования', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const report = runStructural([{ path: 'fr.md', source: COLLECTION }], config);
    expect(report.files.map((f) => f.id)).toEqual(['FR-01', 'FR-02']);
    expect(report.summary.errors).toBe(0);
  });

  it('P0-8: чужой H2 после подсекций #### обрезает секцию, вложенный #### US-001 — своя секция', () => {
    const source = `# Требования

### FR-01

#### Формулировка

Система должна показывать слоты. Маркер-ФР1.

#### US-001

Как пользователь, я хочу видеть слоты, чтобы планировать визит.

##### Критерии приёмки

- AC1: Слот виден.

## Приложение

Чужой текст маркер-чужой.

### FR-02

#### Формулировка

Система должна рассчитывать сумму. Маркер-ФР2.

#### Критерии приёмки

- AC1: Сумма верна.
`;
    const doc = parseDocument('fr.md', source);
    const parts = splitCollection(doc);
    expect(parts.map((p) => p.frontmatter?.id)).toEqual(['FR-01', 'US-001', 'FR-02']);
    const texts = parts.map((p) => (p.segments ?? []).map((s) => s.text).join(' '));
    expect(texts[0]).toContain('Маркер-ФР1');
    expect(texts[0]).not.toContain('Маркер-ФР2');
    expect(texts[1]).not.toContain('маркер-чужой');
    expect(texts[1]).toContain('Слот виден');
    expect(texts[2]).toContain('Маркер-ФР2');
  });

  it('P2-64.1/64.4: шапка-таблица ниже 20 строк находится; экранированный пайп в значении цел', () => {
    const filler = Array.from({ length: 25 }, (_, i) => `Вводный абзац ${i}.`).join('\n\n');
    const source = `# FR-09 — Отчёт\n\n${filler}\n\n| Поле | Значение |\n|------|----------|\n| Статус | draft |\n| Название | A \\| B отчёт |\n\n## Формулировка\n\nСистема должна показывать отчёт.\n`;
    const doc = parseDocument('late-table.md', source);
    expect(doc.frontmatter?.status).toBe('draft');
    expect(doc.frontmatter?.title).toBe('A | B отчёт');
  });

  it('P2-64.2: вложенный ID-заголовок — собственная плоская секция, не часть родительской', () => {
    const source = `# Требования\n\n### FR-01\n\nРодительский текст.\n\n#### FR-02\n\nВложенный текст.\n`;
    const parts = splitCollection(parseDocument('nested.md', source));
    expect(parts.map((p) => p.frontmatter?.id)).toEqual(['FR-01', 'FR-02']);
    const texts = parts.map((p) => p.segments.map((s) => s.text).join(' '));
    expect(texts[0]).toContain('Родительский текст.');
    expect(texts[0]).not.toContain('Вложенный текст.');
    expect(texts[1]).toContain('Вложенный текст.');
  });

  it('P0-8: SA-STR-008 не читает пункты списка за границей виртуальной секции', () => {
    const source = `# Требования

### FR-01

#### Формулировка

Система должна показывать слоты.

#### Критерии приёмки

Текст без пунктов списка.

### FR-02

#### Формулировка

Система должна рассчитывать сумму.

#### Критерии приёмки

- AC1: Сумма верна.
`;
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const report = runStructural([{ path: 'fr.md', source }], config);
    const fr01 = report.files.find((f) => f.id === 'FR-01');
    const fr02 = report.files.find((f) => f.id === 'FR-02');
    expect(fr01?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-008');
    expect(fr02?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-008');
  });

  it('P0-8: pathConvention не применяется к виртуальным секциям коллекции', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    config.ids.pathConvention = true;
    const report = runStructural([{ path: 'fr.md', source: COLLECTION }], config);
    const ids = report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
    expect(ids).not.toContain('SA-STR-015');
  });

  it('P1-57: равный по глубине не-ID заголовок закрывает секцию (чужой TODO не приписан FR-01)', () => {
    const source = `# Требования

### FR-01

Система должна показывать слоты.

### Произвольный раздел

TODO дописать чужой раздел.
`;
    const doc = parseDocument('foreign-section.md', source);
    const parts = splitCollection(doc);
    expect(parts.map((p) => p.frontmatter?.id)).toEqual(['FR-01']);
    const text = (parts[0]?.segments ?? []).map((s) => s.text).join(' ');
    expect(text).toContain('показывать слоты');
    expect(text).not.toContain('TODO');
    const config = structuredClone(DEFAULT_CONFIG);
    config.collections.enabled = true;
    const report = runStructural([{ path: 'foreign-section.md', source }], config);
    expect(report.files.map((f) => f.id)).toEqual(['FR-01']);
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-012');
  });

  it('P1-57: равный заголовок после подсекций глубже тоже закрывает секцию, ZooTicket-инверсия остаётся', () => {
    const source = `# Требования

### FR-01

#### Формулировка

Система должна показывать слоты.

### Произвольный раздел

Чужой текст.

### FR-02

## Критерии приёмки

- AC1: Сумма верна.
`;
    const parts = splitCollection(parseDocument('mixed.md', source));
    expect(parts.map((p) => p.frontmatter?.id)).toEqual(['FR-01', 'FR-02']);
    const texts = parts.map((p) => p.segments.map((s) => s.text).join(' '));
    expect(texts[0]).toContain('показывать слоты');
    expect(texts[0]).not.toContain('Чужой текст');
    expect(texts[1]).toContain('Сумма верна');
  });

  it('без collections.enabled документ не режется', () => {
    const report = runStructural(
      [{ path: 'fr.md', source: COLLECTION }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.files).toHaveLength(1);
  });
});

describe('P2-116: разрезание большого документа по заголовкам до капа', () => {
  it('каждая часть ≤ капа, frontmatter сохранён, нарушение в последней секции найдено', () => {
    const fm = '---\nid: US-900\ntype: user-story\ntitle: Большой\nstatus: draft\n---\n';
    const pad = 'Служебный текст секции для объёма. '.repeat(20);
    const source = `${fm}\n# Большой документ\n\n## Секция 1\n\n${pad}\n\n## Секция 2\n\n${pad}\n\n## Секция 3\n\n${pad}\n\nОтвет занимает 999 с и работает быстро и удобно.\n`;
    const maxBytes = 3000;
    const parts = splitLargeDocument('big.md', source, maxBytes);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) {
      expect(Buffer.byteLength(p.source, 'utf8')).toBeLessThanOrEqual(maxBytes);
      expect(p.source.startsWith(fm)).toBe(true);
      expect(p.path).toMatch(/^big\.md#chunk-\d+$/);
    }
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.customRules = [
      {
        id: 'SA-CUS-201',
        title: 'Задержка',
        kind: 'value-range',
        pattern: '1..500',
        unit: 'мс',
        message: '{match} вне {range}',
        severity: 'warn',
      },
    ];
    const report = runStructural(parts, cfg);
    expect(report.files.flatMap((f) => f.diagnostics).some((d) => d.ruleId === 'SA-CUS-201')).toBe(
      true,
    );
  });
});

describe('ParseCache (P2-3.1)', () => {
  it('тот же источник и путь — тот же объект документа; другой источник — пересчёт', () => {
    clearParseCache();
    const a = parseDocument('x.md', '# T\n\nТекст.\n');
    const b = parseDocument('x.md', '# T\n\nТекст.\n');
    expect(b).toBe(a);
    const c = parseDocument('x.md', '# T\n\nДругой текст.\n');
    expect(c).not.toBe(a);
    const otherPath = parseDocument('y.md', '# T\n\nТекст.\n');
    expect(otherPath).not.toBe(a);
  });
});

describe('table-header adapter (шапка-таблица без frontmatter)', () => {
  const SOURCE = `# US-042 — Выбор слота

| Поле | Значение |
|------|----------|
| Статус | draft |
| Приоритет (MoSCoW) | Must |

Как посетитель, я хочу выбирать слот онлайн, чтобы планировать день.

## Критерии приёмки

- AC1: Только свободные слоты.

## Негативный сценарий

Нет свободных мест.
`;

  it('синтезирует frontmatter из H1 и таблицы', () => {
    const doc = parseDocument('us.md', SOURCE);
    expect(doc.frontmatter?.id).toBe('US-042');
    expect(doc.frontmatter?.type).toBe('user-story');
    expect(doc.frontmatter?.status).toBe('draft');
    expect(doc.frontmatter?.priority).toBe('Must');
    expect(doc.frontmatter?.title).toBe('Выбор слота');
  });

  it('документ проходит линтер без SA-STR-001/002/004', () => {
    const report = runStructural(
      [{ path: 'us.md', source: SOURCE }],
      structuredClone(DEFAULT_CONFIG),
    );
    const ids = report.files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
    expect(ids).not.toContain('SA-STR-001');
    expect(ids).not.toContain('SA-STR-002');
    expect(ids).not.toContain('SA-STR-004');
    expect(report.summary.errors).toBe(0);
  });

  it('P2-109: шапка-таблица без завершающего | сохраняет последнюю колонку', () => {
    const noTrailingPipe = SOURCE.replace(/ \|$/gm, '');
    const doc = parseDocument('us.md', noTrailingPipe);
    expect(doc.frontmatter?.id).toBe('US-042');
    expect(doc.frontmatter?.status).toBe('draft');
    expect(doc.frontmatter?.priority).toBe('Must');
    expect(doc.frontmatter?.title).toBe('Выбор слота');
    const report = runStructural(
      [{ path: 'us.md', source: noTrailingPipe }],
      structuredClone(DEFAULT_CONFIG),
    );
    expect(report.summary.errors).toBe(0);
  });
});

describe('preset zooticket', () => {
  it('включает коллекции и схемы ID теории/портфолио', () => {
    const cfg = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'zooticket');
    expect(cfg.collections.enabled).toBe(true);
    expect(cfg.ids.patterns.prd).toBe('^FR-\\d{2}$');
    expect(cfg.ids.patterns['user-story']).toBe('^US-\\d{3}$');
    expect(cfg.dictionaries.languages).toEqual(expect.arrayContaining(['ru', 'en']));
  });

  it('пресеты speckit/openspec: коллекции + отключённые ID/AC правила, шаблоны на месте', () => {
    for (const name of ['speckit', 'openspec'] as const) {
      const cfg = applySaKitPreset(structuredClone(DEFAULT_CONFIG), name);
      expect(cfg.collections.enabled).toBe(true);
      expect(cfg.rules['SA-STR-001']).toBe('off');
      expect(cfg.rules['SA-STR-007']).toBe('off');
      expect(cfg.dictionaries.languages).toContain('en');
    }
    expect(TARGET_TEMPLATES.speckit).toContain('FR-[001]');
    expect(TARGET_TEMPLATES.speckit).toContain('## User Scenarios & Testing');
    expect(TARGET_TEMPLATES.openspec).toContain('### Requirement:');
    expect(TARGET_TEMPLATES.openspec).toContain('#### Scenario:');
  });

  it('пресет gost: без триады, FR 2-3 цифры, шаблон «Система должна»', () => {
    const cfg = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'gost');
    expect(cfg.rules['SA-STR-005']).toBe('off');
    expect(cfg.ids.patterns.prd).toBe('^FR-\\d{2,3}$');
    expect(cfg.collections.enabled).toBe(true);
    expect(TARGET_TEMPLATES.gost).toContain('Система должна');
  });

  it('неизвестный пресет бросает ошибку', () => {
    expect(() => applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'nope')).toThrow(
      /Неизвестный пресет/,
    );
  });
});
