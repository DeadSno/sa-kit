import { collectDeclaredIds } from '../ids/index.js';
import { writeZipEntries } from '../importer/office.js';
import { AC_HEADING_RE } from '../parser/index.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-92.1: экспорт требований в DOCX (Office Open XML) без внешних зависимостей —
 * по образцу собственного ZIP/XML-слоя импорта (src/core/importer/office.ts):
 * минимальный набор частей пакета, фиксированные стили заголовков, поля
 * frontmatter таблицей и критерии приёмки настоящей Word-таблицей.
 *
 * Раскладка секции требования заточена под обратный `import --format docx`:
 * один Word Heading1 на требование (`ID Заголовок`), остальные заголовки —
 * Heading2+, таблицы и абзацы читаются существующим extractDocxParagraphs
 * (ячейки таблиц содержат обычные <w:p> и извлекаются в порядке документа).
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';

/** Экранирование текста/атрибутов XML (как в office.ts, но без экспорта той функции). */
function escapeXml(s: unknown): string {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

/** Обычный абзац Word; опционально — стиль (Heading1…) и жирный текст. */
function wordParagraph(text: string, opts: { style?: string; bold?: boolean } = {}): string {
  const pPr = opts.style ? `<w:pPr><w:pStyle w:val="${opts.style}"/></w:pPr>` : '';
  const rPr = opts.bold ? '<w:rPr><w:b/><w:bCs/></w:rPr>' : '';
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

/** Пустой абзац — Word требует абзац после таблицы (иначе возможен повреждённый документ). */
function wordEmptyParagraph(): string {
  return '<w:p/>';
}

const TABLE_BORDERS = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
  .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="808080"/>`)
  .join('');

/**
 * Минимальная таблица Word: первая строка считается шапкой (жирный).
 * Многострочные ячейки разбиваются на несколько абзацев внутри <w:tc>.
 */
function wordTable(rows: string[][]): string {
  const cols = Math.max(1, ...rows.map((r) => r.length));
  const totalWidth = 9360; // twips, ~16.5 см — поле по умолчанию A4/Letter
  const colWidth = Math.floor(totalWidth / cols);
  const grid = Array.from({ length: cols }, () => `<w:gridCol w:w="${colWidth}"/>`).join('');
  const body = rows
    .map((cells, rowIdx) => {
      const isHeader = rowIdx === 0;
      const tcs = Array.from({ length: cols }, (_, cIdx) => {
        const cellText = cells[cIdx] ?? '';
        const paragraphs = String(cellText)
          .split('\n')
          .map((line) => {
            const rPr = isHeader ? '<w:rPr><w:b/><w:bCs/></w:rPr>' : '';
            return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`;
          })
          .join('');
        return `<w:tc><w:tcPr><w:tcW w:w="${colWidth}" w:type="dxa"/></w:tcPr>${paragraphs}</w:tc>`;
      }).join('');
      return `<w:tr>${tcs}</w:tr>`;
    })
    .join('');
  return (
    `<w:tbl><w:tblPr><w:tblW w:w="${totalWidth}" w:type="dxa"/>` +
    `<w:tblBorders>${TABLE_BORDERS}</w:tblBorders></w:tblPr>` +
    `<w:tblGrid>${grid}</w:tblGrid>${body}</w:tbl>`
  );
}

const MARKDOWN_HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const MARKDOWN_LIST_RE = /^\s*(?:[-*]|(\d+)[.)])\s+(.*\S)\s*$/;

/** Ячейки markdown-таблицы без крайних пайпов; экранированный \| не считается разделителем. */
function splitMarkdownRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.replaceAll('\\|', '|').trim());
}

function isSeparatorRow(line: string): boolean {
  const cells = splitMarkdownRow(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

/** Значение frontmatter, пригодное для однострочной ячейки; сложные объекты пропускаем. */
function scalarFieldValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.every((x) => ['string', 'number', 'boolean'].includes(typeof x))
      ? value.map((x) => String(x)).join(', ')
      : null;
  }
  if (typeof value === 'object') return null;
  return String(value);
}

/** Канонический заголовок требования: ID + название, без двойного ID в начале. */
function requirementHeading(doc: ParsedDocument, id: string): string {
  const fmTitle = doc.frontmatter?.title;
  let title = typeof fmTitle === 'string' ? fmTitle.trim() : '';
  if (!title) {
    const h1 = doc.headings.find((h) => h.depth === 1) ?? doc.headings[0];
    title = h1?.text.trim() ?? '';
  }
  title = title.replace(/^[A-Z]{2,}(?:-[A-Z]{2,4})?-\d{2,6}\b[\s:—–-]*/, '').trim();
  if (!title) return id;
  if (
    title === id ||
    title.startsWith(`${id} `) ||
    title.startsWith(`${id}:`) ||
    title.startsWith(`${id} —`) ||
    title.startsWith(`${id} –`)
  ) {
    return title;
  }
  return `${id} ${title}`;
}

/**
 * Строки тела документа для экспорта: для коллекционных виртуальных документов
 * режем исходник по границам секции (doc.collectionEndLine), для обычных —
 * снимаем YAML-frontmatter. Собственный заголовок требования не дублируем.
 */
function bodyLinesOf(doc: ParsedDocument): string[] {
  const all = doc.source.split(/\r\n?|\n/);
  if (doc.collectionSection) {
    const firstHeadingLine = doc.headings[0]?.line;
    const start = firstHeadingLine ? firstHeadingLine - 1 : 0;
    const end = doc.collectionEndLine ?? all.length; // 1-based inclusive
    const slice = all.slice(start, end);
    if (slice[0] !== undefined && MARKDOWN_HEADING_RE.test(slice[0])) slice.shift();
    return slice;
  }
  let start = 0;
  if (all[0]?.trim() === '---') {
    for (let i = 1; i < all.length; i++) {
      if (all[i]?.trim() === '---') {
        start = i + 1;
        break;
      }
    }
  }
  const slice = all.slice(start);
  // Единственный H1 документа — дубль канонического Heading1, который мы уже вывели.
  for (let i = 0; i < slice.length; i++) {
    const line = slice[i];
    if (line === undefined || line.trim() === '') continue;
    const m = MARKDOWN_HEADING_RE.exec(line);
    if (m && (m[1]?.length ?? 0) === 1) slice.splice(i, 1);
    break;
  }
  return slice;
}

/** Разбор пункта AC: выделяем его номер (AC1, AC-2 …), остальное — текст критерия. */
function splitAcItem(content: string, index: number): { acId: string; text: string } {
  const m = /^(AC[-.\s]?\d+)\s*[:.)-]?\s*(.*)$/i.exec(content.trim());
  if (m?.[1]) {
    const num = Number.parseInt(m[1].match(/\d+/)?.[0] ?? String(index), 10);
    return {
      acId: `AC${Number.isFinite(num) ? num : index}`,
      text: m[2]?.trim() || content.trim(),
    };
  }
  return { acId: `AC${index}`, text: content.trim() };
}

/**
 * Рендер markdown-тела в OOXML: заголовки → Heading2+, markdown-таблицы →
 * настоящие таблицы Word, списки внутри AC-секции → таблица AC (ID/Критерий),
 * остальные строки — абзацы (с сохранением маркеров списков и markdown-разметки).
 *
 * `dropPreambleTable` — для документов без YAML-frontmatter: их поля живут
 * в мета-таблице после H1; отдельную таблицу полей мы уже вывели, поэтому
 * первую таблицу до первого содержательного заголовка глубины 2 пропускаем.
 */
function renderBody(lines: string[], opts: { dropPreambleTable: boolean }): string {
  const out: string[] = [];
  let acDepth: number | null = null;
  let droppedPreambleTable = false;
  let seenSectionHeading = false;
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i] ?? '';
    const line = raw;
    if (line.trim() === '') {
      i++;
      continue;
    }

    // Ограждённый кодовый блок — сохраняем как есть (включая ```), моноширинный шрифт.
    if (/^\s*```/.test(line)) {
      const code: string[] = [line];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i] ?? '')) {
        code.push(lines[i] ?? '');
        i++;
      }
      if (i < lines.length) {
        code.push(lines[i] ?? '');
        i++;
      }
      for (const codeLine of code) {
        out.push(
          `<w:p><w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/></w:rPr><w:t xml:space="preserve">${escapeXml(codeLine)}</w:t></w:r></w:p>`,
        );
      }
      continue;
    }

    const heading = MARKDOWN_HEADING_RE.exec(line);
    if (heading?.[1] && heading[2] !== undefined) {
      const depth = heading[1].length;
      const text = heading[2].trim();
      if (acDepth !== null && depth <= acDepth) acDepth = null;
      if (AC_HEADING_RE.test(text)) acDepth = depth;
      if (depth >= 2) seenSectionHeading = true;
      out.push(wordParagraph(text, { style: `Heading${Math.min(depth, 6)}` }));
      i++;
      continue;
    }

    // Markdown-таблица: строка с пайпами + строка-разделитель под ней.
    if (line.includes('|') && i + 1 < lines.length && isSeparatorRow(lines[i + 1] ?? '')) {
      const tableLines: string[] = [line, lines[i + 1] ?? ''];
      let j = i + 2;
      while (j < lines.length && (lines[j] ?? '').includes('|') && (lines[j] ?? '').trim() !== '') {
        tableLines.push(lines[j] ?? '');
        j++;
      }
      const header = splitMarkdownRow(tableLines[0] ?? '');
      const rows = tableLines.slice(2).map((l) => splitMarkdownRow(l));
      const isPreambleMeta = opts.dropPreambleTable && !droppedPreambleTable && !seenSectionHeading;
      if (isPreambleMeta) {
        droppedPreambleTable = true;
      } else {
        out.push(wordTable([header, ...rows]));
        out.push(wordEmptyParagraph());
      }
      i = j;
      continue;
    }

    // Список: собираем подряд идущие маркеры (без пустых строк между ними).
    if (MARKDOWN_LIST_RE.test(line)) {
      const items: { raw: string; content: string }[] = [];
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const m = MARKDOWN_LIST_RE.exec(current);
        if (!m) break;
        items.push({ raw: current.trim(), content: (m[2] ?? '').trim() });
        i++;
      }
      if (acDepth !== null) {
        const acRows: string[][] = [['ID', 'Критерий приёмки']];
        items.forEach((item, idx) => {
          const ac = splitAcItem(item.content, idx + 1);
          acRows.push([ac.acId, ac.text]);
        });
        out.push(wordTable(acRows));
        out.push(wordEmptyParagraph());
      } else {
        // Вне AC сохраняем исходную строку с маркером дословно — пункты переживают round-trip.
        for (const item of items) out.push(wordParagraph(item.raw));
      }
      continue;
    }

    // Обычный абзац.
    out.push(wordParagraph(line.trim()));
    i++;
  }
  return out.join('');
}

/** Таблица полей frontmatter в стабильном порядке (известные поля — первыми). */
function frontmatterRows(doc: ParsedDocument, primaryId: string): string[][] {
  const fm = doc.frontmatter ?? {};
  const rows: string[][] = [['Поле', 'Значение']];
  const ordered = ['id', 'type', 'title', 'status', 'priority', 'version', 'supersedes'];
  const emitted = new Set<string>();
  const emit = (key: string, value: unknown): void => {
    const v = scalarFieldValue(value);
    if (v === null || v === '') return;
    rows.push([key, v]);
    emitted.add(key);
  };
  if (!fm.id) emit('id', primaryId);
  for (const key of ordered) {
    if (key in fm) emit(key, fm[key]);
  }
  for (const key of Object.keys(fm).sort()) {
    if (emitted.has(key) || ordered.includes(key)) continue;
    emit(key, fm[key]);
  }
  return rows;
}

function stylesXml(): string {
  const heading = (level: number, sizeHalfPoints: number): string => `
  <w:style w:type="paragraph" w:styleId="Heading${level}">
    <w:name w:val="heading ${level}"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr><w:keepNext/><w:outlineLvl w:val="${level - 1}"/></w:pPr>
    <w:rPr><w:b/><w:bCs/><w:sz w:val="${sizeHalfPoints}"/><w:szCs w:val="${sizeHalfPoints}"/></w:rPr>
  </w:style>`;
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>
    <w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
  </w:style>
  ${heading(1, 32)}
  ${heading(2, 28)}
  ${heading(3, 24)}
  ${heading(4, 22)}
  ${heading(5, 22)}
  ${heading(6, 22)}
</w:styles>`;
}

function contentTypesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="${CONTENT_TYPES_NS}">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;
}

function rootRelsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;
}

function documentRelsXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="${REL_NS}">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

function corePropertiesXml(): string {
  // Фиксированная дата: воспроизводимый вывод (как фиксированная DOS-дата в writeZipEntries).
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>SA-Kit requirements export</dc:title>
  <dc:creator>sa-kit</dc:creator>
  <cp:lastModifiedBy>sa-kit</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">2024-01-01T00:00:00Z</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">2024-01-01T00:00:00Z</dcterms:modified>
</cp:coreProperties>`;
}

function appPropertiesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">
  <Application>sa-kit</Application>
</Properties>`;
}

/**
 * F-92.1: отформатировать собранные документы требований в DOCX-буфер.
 * Документы без объявленного ID пропускаются (как в formatReqif/formatJira).
 */
export function formatDocx(docs: ParsedDocument[]): Buffer {
  const bodyParts: string[] = [];
  let rendered = 0;
  for (const doc of docs) {
    const declared = collectDeclaredIds(doc);
    const firstDeclared = declared[0];
    if (!firstDeclared) continue;
    const primaryId = String(doc.frontmatter?.id ?? firstDeclared).trim() || firstDeclared;
    rendered++;
    bodyParts.push(wordParagraph(requirementHeading(doc, primaryId), { style: 'Heading1' }));
    bodyParts.push(wordTable(frontmatterRows(doc, primaryId)));
    bodyParts.push(wordEmptyParagraph());
    const hadYamlFrontmatter = /^(?:\uFEFF)?---\r?\n/.test(doc.source);
    bodyParts.push(renderBody(bodyLinesOf(doc), { dropPreambleTable: !hadYamlFrontmatter }));
    // Разделитель между требованиями: абзац гарантирует, что следующий Heading1
    // не слипнется с возможной концевой таблицей предыдущей секции.
    bodyParts.push(wordEmptyParagraph());
  }
  if (rendered === 0) {
    bodyParts.push(wordParagraph('Нет требований для экспорта.'));
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}"><w:body>${bodyParts.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return writeZipEntries([
    ['[Content_Types].xml', contentTypesXml()],
    ['_rels/.rels', rootRelsXml()],
    ['word/document.xml', documentXml],
    ['word/styles.xml', stylesXml()],
    ['word/_rels/document.xml.rels', documentRelsXml()],
    ['docProps/core.xml', corePropertiesXml()],
    ['docProps/app.xml', appPropertiesXml()],
  ]);
}
