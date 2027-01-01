import {
  DEFAULT_CONFIG,
  formatDocx,
  importDocx,
  parseDocument,
  readZipEntries,
  runStructural,
} from '../../src/core/index.js';

/**
 * F-92.1/F-92.2: DOCX-экспорт требований — структура OOXML, сохранность
 * ID/полей/AC при round-trip через собственный DOCX-импортёр, враждебные строки.
 */

const FIVE_DOCS: { path: string; source: string }[] = [
  {
    path: 'US-100.md',
    source: `---
id: US-100
type: user-story
title: Вход по паролю
status: approved
priority: must
---

# Вход по паролю

Как пользователь, я хочу входить по паролю, чтобы получить доступ к заказам.

## Критерии приёмки

- AC1: Верный пароль открывает главную страницу за 2 секунды.
- AC2: После трёх попыток учётная запись блокируется на 15 минут.

## Негативный сценарий

При пустом пароле показывается ошибка.
`,
  },
  {
    path: 'UC-100.md',
    source: `---
id: UC-100
type: use-case
title: Оформление заказа
status: draft
---

# Оформление заказа

Основной поток:

1. Добавить товар.
2. Подтвердить оплату.

## Критерии приёмки

- AC1: Заказ создаётся за 1 секунду.

## Негативный сценарий

При отклонённой оплате заказ не создаётся.
`,
  },
  {
    path: 'FR-100.md',
    source: `---
id: FR-100
type: prd
title: Расчёт стоимости
status: in-review
priority: should
version: 2
---

# Расчёт стоимости

Система обязана считать сумму с учётом скидок.

## Критерии приёмки

| ID | Критерий |
|---|---|
| AC1 | Сумма пересчитывается за 500 мс. |
| AC2 | Скидка не превышает 20 процентов. |

## Негативный сценарий

При недоступном сервисе скидок расчёт идёт без скидки.
`,
  },
  {
    path: 'NFR-100.md',
    source: `---
id: NFR-100
type: nfr
title: Производительность поиска
status: approved
priority: must
---

# Производительность поиска

Система должна отвечать на поиск не более чем за 200 мс по p95 при 1000 RPS.

## Критерии приёмки

- AC1: p95 не превышает 200 мс при 1000 RPS 30 минут.

## Негативный сценарий

При деградации возвращается кэш.
`,
  },
  {
    path: 'FR-200.md',
    source: `---
id: FR-200
type: prd
title: Экспорт отчёта в PDF
status: draft
---

# Экспорт отчёта в PDF

Система должна экспортировать отчёт; символы \`<>&"\` и кавычки 'апостроф' сохраняются.

## Критерии приёмки

- AC1: Кириллица и символы <>&" отображаются за 5 секунд.

## Негативный сценарий

При пустом периоде показывается «Нет данных».
`,
  },
];

/** Достать текстовую часть DOCX-архива с понятной ошибкой вместо `!`. */
function zipXml(buf: Buffer, name = 'word/document.xml'): string {
  const part = readZipEntries(buf).get(name);
  if (!part) throw new Error(`В DOCX отсутствует часть ${name}`);
  return part.toString('utf8');
}

function lintErrorIds(files: { file: string; content: string }[]): string[] {
  const report = runStructural(
    files.map((d) => ({ path: d.file, source: d.content })),
    structuredClone(DEFAULT_CONFIG),
  );
  return report.files.flatMap((f) =>
    f.diagnostics.filter((d) => d.severity === 'error').map((d) => `${f.path}:${d.ruleId}`),
  );
}

describe('F-92: DOCX export', () => {
  it('F-92.1: формат собирает валидный ZIP-пакет с обязательными OOXML-частями и стилями', () => {
    const docs = FIVE_DOCS.map((d) => parseDocument(d.path, d.source));
    const buf = formatDocx(docs);
    expect(Buffer.isBuffer(buf)).toBe(true);
    // Сигнатура ZIP (локальный заголовок PK..).
    expect(buf.subarray(0, 2).toString('latin1')).toBe('PK');
    const entries = readZipEntries(buf);
    for (const name of [
      '[Content_Types].xml',
      '_rels/.rels',
      'word/document.xml',
      'word/styles.xml',
      'word/_rels/document.xml.rels',
      'docProps/core.xml',
      'docProps/app.xml',
    ]) {
      expect(entries.has(name), `отсутствует часть ${name}`).toBe(true);
    }
    const documentXml = zipXml(buf);
    // Один Heading1 на требование и настоящие таблицы (поля + AC).
    expect(documentXml.match(/<w:pStyle w:val="Heading1"\/>/g)).toHaveLength(5);
    expect(documentXml).toContain('<w:tbl>');
    expect(documentXml).toContain('Heading2');
    // Стили определены.
    expect(zipXml(buf, 'word/styles.xml')).toContain('w:styleId="Heading1"');
  });

  it('F-92.2: round-trip export→import сохраняет ID, значения полей и тексты AC для 5 требований', () => {
    const docs = FIVE_DOCS.map((d) => parseDocument(d.path, d.source));
    const buf = formatDocx(docs);
    const imported = importDocx(buf, 'requirements.docx');
    expect(imported).toHaveLength(5);
    expect(imported.map((d) => d.file).sort()).toEqual(
      ['FR-100.md', 'FR-200.md', 'NFR-100.md', 'UC-100.md', 'US-100.md'].sort(),
    );
    const all = imported.map((d) => d.content).join('\n\n');
    // ID и заголовки.
    for (const id of ['US-100', 'UC-100', 'FR-100', 'NFR-100', 'FR-200']) {
      expect(all).toContain(id);
    }
    expect(all).toContain('Вход по паролю');
    expect(all).toContain('Оформление заказа');
    expect(all).toContain('Расчёт стоимости');
    expect(all).toContain('Производительность поиска');
    // Значения frontmatter-полей переживают экспорт (таблица полей → абзацы импорта).
    for (const value of ['approved', 'in-review', 'must', 'should', 'version', '2']) {
      expect(all).toContain(value);
    }
    // Тексты AC (и из списков, и из markdown-таблицы) сохранены.
    expect(all).toContain('Верный пароль открывает главную страницу за 2 секунды.');
    expect(all).toContain('учётная запись блокируется на 15 минут');
    expect(all).toContain('Заказ создаётся за 1 секунду.');
    expect(all).toContain('Сумма пересчитывается за 500 мс.');
    expect(all).toContain('Скидка не превышает 20 процентов.');
    expect(all).toContain('p95 не превышает 200 мс');
    expect(all).toContain('Кириллица и символы');
    // Негативные сценарии тоже на месте.
    expect(all).toContain('При пустом пароле показывается ошибка.');
    expect(all).toContain('При деградации возвращается кэш.');
    // Сгенерированные импортёром документы не содержат error-диагностик (exit 0 на физическом прогоне).
    expect(lintErrorIds(imported)).toEqual([]);
  });

  it('F-92.2: враждебные строки (<>&", кавычки, кириллица) экранируются в XML и возвращаются без искажений', () => {
    const hostile = `---
id: FR-900
type: prd
title: 'A <b> & "q" ''apos'' 日本語'
status: draft
---

# A <b> & "q"

Система должна сохранить \`<script>alert(1)</script>\`, амперсанд & и кавычки " and '.

## Критерии приёмки

- AC1: Значение <>&" и 'одинарная' кавычка сохраняются за 1 секунду.

## Негативный сценарий

Ошибка &amp; <data>.
`;
    const doc = parseDocument('FR-900.md', hostile);
    const buf = formatDocx([doc]);
    const xml = zipXml(buf);
    // Сырые опасные последовательности не попадают в XML как разметка.
    expect(xml).not.toContain('<script>');
    expect(xml).not.toContain('<b>');
    expect(xml).toContain('&lt;script&gt;');
    expect(xml).toContain('&amp;');
    expect(xml).toContain('&quot;');
    // Импортёр снимает XML-сущности и возвращает исходные символы.
    const back = importDocx(buf, 'hostile.docx');
    expect(back).toHaveLength(1);
    const text = back[0]?.content ?? '';
    expect(text).toContain('<script>alert(1)</script>');
    expect(text).toContain('<>&"');
    expect(text).toContain("'одинарная'");
    expect(text).toContain('日本語');
    expect(lintErrorIds(back)).toEqual([]);
  });

  it('F-92.1: детерминированный вывод при равных входах (фиксированные даты ZIP/OOXML)', () => {
    const docs = FIVE_DOCS.map((d) => parseDocument(d.path, d.source));
    const a = formatDocx(docs);
    const b = formatDocx(docs);
    expect(a.equals(b)).toBe(true);
  });

  it('F-92.1: документ без ID не экспортируется; пустой набор даёт валидный ZIP', () => {
    const noId = parseDocument('notes.md', '# Заметки\n\nПросто текст без идентификатора.\n');
    const withId = parseDocument(
      'FR-001.md',
      '---\nid: FR-001\ntype: prd\ntitle: T\n---\n\n# T\n\nСистема должна работать за 1 секунду.\n\n## Критерии приёмки\n\n- AC1: OK за 1 секунду.\n\n## Негативный сценарий\n\nОшибка.\n',
    );
    const buf = formatDocx([noId, withId]);
    const xml = zipXml(buf);
    expect(xml.match(/<w:pStyle w:val="Heading1"\/>/g)).toHaveLength(1);
    // Пустой набор тоже не бросает и открывается нашим ридером.
    const empty = formatDocx([]);
    expect(readZipEntries(empty).has('word/document.xml')).toBe(true);
  });
});
