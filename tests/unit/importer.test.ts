import { deflateRawSync, deflateSync } from 'node:zlib';
import {
  DEFAULT_CONFIG,
  detectImportFormat,
  detectOpenApiDrift,
  extractHtmlLines,
  formatReqif,
  importDocx,
  importDoorstop,
  importHtml,
  importObsidianVault,
  importOpenApi,
  importPdf,
  importReqif,
  importSphinxNeeds,
  importStrictDoc,
  importTextMarkup,
  importXlsx,
  orgToMarkdown,
  parseDocument,
  parseReqif,
  readZipEntries,
  rstToMarkdown,
  rtfToText,
  runStructural,
  typToMarkdown,
} from '../../src/core/index.js';

/** Минимальный ZIP-writer (deflate) для тестовых DOCX/XLSX-контейнеров. */
function makeZip(files: Record<string, string>): Buffer {
  const chunks: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(text, 'utf8');
    const comp = deflateRawSync(data);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    chunks.push(local, nameBuf, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x800, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  const count = Object.keys(files).length;
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cd, eocd]);
}

/** Минимальный PDF-writer: объекты + xref; потоки plain или FlateDecode. */
function makePdf(objects: (string | Buffer)[], trailerExtra = ''): Buffer {
  const header = Buffer.from('%PDF-1.4\n', 'latin1');
  const chunks: Buffer[] = [header];
  const offsets: number[] = [];
  let offset = header.length;
  objects.forEach((body, i) => {
    offsets.push(offset);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const tail = Buffer.from('\nendobj\n', 'latin1');
    const bodyBuf = Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1');
    chunks.push(head, bodyBuf, tail);
    offset += head.length + bodyBuf.length + tail.length;
  });
  const xrefStart = offset;
  const xref = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f `];
  for (const off of offsets) xref.push(`${String(off).padStart(10, '0')} 00000 n `);
  const trailer = Buffer.from(
    `${xref.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${trailerExtra} >>\nstartxref\n${xrefStart}\n%%EOF\n`,
    'latin1',
  );
  return Buffer.concat([...chunks, trailer]);
}

/** ASCII85-энкодер для тестовых цепочек фильтров (как у reportlab: ASCII85 поверх Flate). */
function ascii85Encode(data: Buffer): Buffer {
  let out = '';
  for (let i = 0; i < data.length; i += 4) {
    const chunk = data.subarray(i, i + 4);
    if (chunk.length === 4 && chunk.every((b) => b === 0)) {
      out += 'z';
      continue;
    }
    let value = 0;
    for (let j = 0; j < 4; j++) value = value * 256 + (chunk[j] ?? 0);
    const chars: string[] = [];
    for (let j = 0; j < 5; j++) {
      chars.unshift(String.fromCharCode(33 + (value % 85)));
      value = Math.floor(value / 85);
    }
    out += chars.slice(0, chunk.length + 1).join('');
  }
  return Buffer.from(out, 'latin1');
}

function pdfStream(content: string, flate = false, extraDict = ''): Buffer {
  const data = Buffer.from(content, 'latin1');
  const payload = flate ? deflateSync(data) : data;
  const filter = flate ? ' /Filter /FlateDecode' : '';
  return Buffer.concat([
    Buffer.from(`<< /Length ${payload.length}${filter}${extraDict} >>\nstream\n`, 'latin1'),
    payload,
    Buffer.from('\nendstream', 'latin1'),
  ]);
}

const lintErrors = (docs: { file: string; content: string }[]): string[] => {
  const report = runStructural(
    docs.map((d) => ({ path: d.file, source: d.content })),
    structuredClone(DEFAULT_CONFIG),
  );
  return report.files.flatMap((f) =>
    f.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => `${f.path}:${d.ruleId}:${d.message}`),
  );
};

describe('F-22: импорт Doorstop / StrictDoc / sphinx-needs', () => {
  it('Doorstop: items YAML → markdown с UID, связями и без ошибок линта', () => {
    const docs = importDoorstop([
      {
        path: 'reqs/REQ-001.yml',
        content: [
          'active: true',
          'derived: false',
          'header: Авторизация пользователя',
          'uid: REQ-001',
          'type: requirement',
          'links:',
          '  - REQ-002',
          'text: |',
          '  Система должна проверять пароль пользователя за 2 секунды.',
        ].join('\n'),
      },
      {
        path: 'reqs/REQ-002.yml',
        content: [
          'active: true',
          'uid: REQ-002',
          'type: requirement',
          'text: |',
          '  Журнал входов должен храниться 30 дней.',
        ].join('\n'),
      },
    ]);
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('Исходный UID: REQ-001');
    expect(docs[0]?.content).toContain('Связанные требования: FR-002');
    expect(docs[0]?.content).toContain('id: FR-001');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('StrictDoc: [REQUIREMENT] с STATEMENT/RATIONALE/FREEFORM_TEXT', () => {
    const sdoc = [
      '[DOCUMENT]',
      'TITLE: Требования',
      '',
      '[REQUIREMENT]',
      'UID: SD-77',
      'TITLE: Проверка пароля',
      'STATEMENT: |',
      '  Система должна проверять пароль за 2 секунды.',
      'RATIONALE: |',
      '  Безопасность учётной записи.',
      'FREEFORM_TEXT: |',
      '  Дополнительный контекст.',
      '',
      '[REQUIREMENT]',
      'UID: US-042',
      'TITLE: История',
      'STATEMENT: |',
      '  Как пользователь, я хочу видеть отчёты, чтобы планировать работу.',
    ].join('\n');
    const docs = importStrictDoc(sdoc);
    expect(docs).toHaveLength(2);
    expect(docs[0]?.file).toBe('FR-077.md');
    expect(docs[0]?.content).toContain('Обоснование: Безопасность учётной записи.');
    expect(docs[1]?.file).toBe('US-042.md');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('sphinx-needs: needs.json с id/type/status/links', () => {
    const json = {
      current_version: '1.0',
      versions: {
        '1.0': {
          needs: {
            'REQ-A': {
              id: 'REQ-A',
              title: 'Вход по паролю',
              description: 'Система должна проверять пароль за 2 секунды.',
              type: 'requirement',
              status: 'approved',
            },
            'US-10': {
              id: 'US-10',
              title: 'Отчёт',
              description: 'Как пользователь, я хочу видеть отчёт, чтобы планировать работу.',
              type: 'story',
              links: ['REQ-A'],
            },
          },
        },
      },
    };
    const docs = importSphinxNeeds(json);
    expect(docs).toHaveLength(2);
    expect(docs[1]?.content).toContain('Связанные требования: FR-001');
    expect(docs[0]?.content).toContain('status: approved');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('F-22.3: минимальные фикстуры форматов импортируются и проходят lint без ошибок', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.cwd(), 'tests', 'fixtures', 'import');
    const doorFiles = readdirSync(join(dir, 'doorstop'))
      .filter((f) => f.endsWith('.yml') && f !== 'doorstop.yml')
      .map((f) => ({ path: f, content: readFileSync(join(dir, 'doorstop', f), 'utf8') }));
    const doorDocs = importDoorstop(doorFiles);
    const sdocDocs = importStrictDoc(readFileSync(join(dir, 'requirement.sdoc'), 'utf8'));
    const needsDocs = importSphinxNeeds(JSON.parse(readFileSync(join(dir, 'needs.json'), 'utf8')));
    expect(doorDocs.length).toBeGreaterThan(0);
    expect(sdocDocs.length).toBeGreaterThan(0);
    expect(needsDocs.length).toBeGreaterThan(0);
    expect(lintErrors([...doorDocs, ...sdocDocs, ...needsDocs])).toEqual([]);
  });

  it('F-29: ReqIF → markdown с нормализацией ID, сохранением UID и без ошибок линта', () => {
    const docs = importReqif([
      {
        id: 'EXT-001',
        title: 'Заголовок из DOORS',
        type: '',
        status: 'Принято',
        description: 'Чужое описание & детали',
      },
      {
        id: 'US-042',
        title: 'История входа',
        type: 'user-story',
        status: 'approved',
        description: 'Как пользователь, я хочу вход, чтобы видеть заказы.',
      },
    ]);
    expect(docs).toHaveLength(2);
    expect(docs[0]?.file).toBe('FR-001.md');
    expect(docs[0]?.content).toContain('Исходный UID: EXT-001');
    expect(docs[0]?.content).toContain('status: draft');
    expect(docs[1]?.file).toBe('US-042.md');
    expect(docs[1]?.content).toContain('status: approved');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('F-29: round-trip formatReqif → parseReqif → importReqif сохраняет ID', () => {
    const doc = parseDocument(
      'fr.md',
      '---\nid: FR-01\ntype: prd\ntitle: Отчёт\nstatus: approved\n---\n\n# Отчёт\n\nСистема должна показывать отчёт.\n\n## Критерии приёмки\n\n- AC1: за 2 секунды\n',
    );
    const back = importReqif(parseReqif(formatReqif([doc])));
    expect(back).toHaveLength(1);
    expect(back[0]?.file).toBe('FR-01.md');
    expect(back[0]?.content).toContain('title: "Отчёт"');
    expect(lintErrors(back)).toEqual([]);
  });

  it('detectImportFormat: автоопределение по расширению и имени', () => {
    expect(detectImportFormat('spec')).toBe('openapi');
    expect(detectImportFormat('reqs', true)).toBe('doorstop');
    expect(detectImportFormat('docs/req.sdoc')).toBe('strictdoc');
    expect(detectImportFormat('build/needs.json')).toBe('sphinx-needs');
    expect(detectImportFormat('.doorstop.yml')).toBe('doorstop');
    expect(detectImportFormat('openapi.yaml')).toBe('openapi');
    expect(detectImportFormat('requirements.reqif')).toBe('reqif');
    expect(detectImportFormat('export.xml')).toBe('reqif');
    expect(detectImportFormat('spec.docx')).toBe('docx');
    expect(detectImportFormat('spec.xlsx')).toBe('xlsx');
    expect(detectImportFormat('spec.pdf')).toBe('pdf');
    expect(detectImportFormat('spec.html')).toBe('html');
    expect(detectImportFormat('spec.xhtml')).toBe('html');
  });

  it('F-35.2: DOCX импортируется с провенансом (секции по Heading1, fallback по модальности)', () => {
    const para = (text: string, style?: string): string =>
      `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
    const xml = `<w:document><w:body>${para('FR-001 Оплата заказа', 'Heading1')}${para('Система должна обрабатывать заказ за 2 секунды.')}${para('Дополнительный контекст.', 'Heading2')}${para('Детали контекста.')}${para('FR-002 Возврат', 'Heading1')}${para('Система должна возвращать средства за 5 дней.')}</w:body></w:document>`;
    const docs = importDocx(makeZip({ 'word/document.xml': xml }), 'spec.docx');
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('title: "FR-001 Оплата заказа"');
    expect(docs[0]?.content).toContain('Система должна обрабатывать заказ за 2 секунды.');
    expect(docs[0]?.content).toContain('### Дополнительный контекст.');
    expect(docs[0]?.content).toContain('Источник: spec.docx');
    expect(docs[1]?.content).toContain('возвращать средства за 5 дней');
    expect(lintErrors(docs)).toEqual([]);

    // Без заголовков: требования — абзацы с модальностью.
    const plain = `<w:document><w:body>${para('Система должна отвечать за 2 секунды.')}${para('Вводный абзац без модальности.')}${para('Система должна хранить журнал 30 дней.')}</w:body></w:document>`;
    const plainDocs = importDocx(makeZip({ 'word/document.xml': plain }), 'plain.docx');
    expect(plainDocs).toHaveLength(2);
    expect(plainDocs[0]?.content).toContain('отвечать за 2 секунды');
    expect(plainDocs[1]?.content).toContain('хранить журнал 30 дней');
    // Не DOCX — понятная ошибка.
    expect(() => importDocx(Buffer.from('not a zip'))).toThrow(/Не ZIP-архив/);
  });

  it('F-35.2: XLSX импортируется с провенансом (лист/строка), статусы и типы нормализуются', () => {
    const shared = [
      '<sst>',
      '<si><t>ID</t></si><si><t>Название</t></si><si><t>Описание</t></si>',
      '<si><t>Статус</t></si><si><t>US-001</t></si><si><t>Вход</t></si>',
      '<si><t>Как пользователь, я хочу входить за 2 секунды.</t></si>',
      '<si><t>implemented</t></si>',
      '</sst>',
    ].join('');
    const sheet = [
      '<worksheet><sheetData>',
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>',
      '<row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="s"><v>5</v></c><c r="C2" t="s"><v>6</v></c><c r="D2" t="s"><v>7</v></c></row>',
      '</sheetData></worksheet>',
    ].join('');
    const zip = makeZip({
      'xl/sharedStrings.xml': shared,
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="Требования" sheetId="1" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/worksheets/sheet1.xml': sheet,
    });
    const docs = importXlsx(zip, 'spec.xlsx');
    expect(docs).toHaveLength(1);
    expect(docs[0]?.file).toBe('US-001.md');
    expect(docs[0]?.content).toContain('title: "Вход"');
    expect(docs[0]?.content).toContain('status: approved');
    expect(docs[0]?.content).toContain('Источник: spec.xlsx › лист «Требования», строка 2');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('P2-103: ZIP-бомба (малый архив с огромным deflate-потоком) отклоняется по лимиту распаковки', () => {
    const inflated = Buffer.alloc(33 * 1024 * 1024, 0);
    const comp = deflateRawSync(inflated);
    expect(comp.length).toBeLessThan(100_000);
    const name = Buffer.from('word/document.xml');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(inflated.length, 22);
    local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x800, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(inflated.length, 24);
    cd.writeUInt16LE(name.length, 28);
    cd.writeUInt32LE(0, 42);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(cd.length + local.length + name.length, 12);
    eocd.writeUInt32LE(local.length + name.length + comp.length, 16);
    const zip = Buffer.concat([local, name, comp, cd, name, eocd]);
    expect(() => readZipEntries(zip)).toThrow(/лимит распакованных данных ZIP/);
    expect(() => importDocx(zip, 'bomb.docx')).toThrow(/лимит распакованных данных ZIP/);
  });

  it('F-35.2: PDF (WinAnsi, FlateDecode, Tj/TJ) импортируется по ID-секциям с провенансом страниц', () => {
    const page1 =
      'BT /F1 12 Tf 50 800 Td (FR-001 Order payment) Tj 0 -14 Td (The system \\(core\\) must process an order in 2 seconds.) Tj ET';
    const page2 =
      'BT /F1 12 Tf 50 800 Td (FR-002 Refund) Tj T* [(The system must refund) -300 (money in 5 days.)] TJ ET';
    // Цепочка ASCII85Decode + FlateDecode (так пишет reportlab контент-потоки).
    const page2Encoded = ascii85Encode(deflateSync(Buffer.from(page2, 'latin1')));
    const page2Stream = Buffer.concat([
      Buffer.from(
        `<< /Length ${page2Encoded.length} /Filter [ /ASCII85Decode /FlateDecode ] >>\nstream\n`,
        'latin1',
      ),
      page2Encoded,
      Buffer.from('\nendstream', 'latin1'),
    ]);
    const pdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
      pdfStream(page1, true),
      page2Stream,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ]);
    const docs = importPdf(pdf, 'spec.pdf');
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('title: "FR-001 Order payment"');
    expect(docs[0]?.content).toContain('The system (core) must process an order in 2 seconds.');
    expect(docs[0]?.content).toContain('Источник: spec.pdf (страница 1)');
    expect(docs[1]?.content).toContain('must refund money in 5 days');
    expect(docs[1]?.content).toContain('Источник: spec.pdf (страница 2)');
    expect(lintErrors(docs)).toEqual([]);
  });

  // P2-115: CP1251-байты «Привет» без ToUnicode → WinAnsi-fallback даёт «Ïðèâåò»,
  // качество должно явно сигнализировать о риске mojibake; ToUnicode-кейсы — чисто.
  it('P2-115: счётчик качества PDF различает WinAnsi-fallback и ToUnicode', () => {
    const cp1251 = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    const pdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
      '<< /Length 0 >>',
      pdfStream(`BT /F1 12 Tf 50 800 Td <${cp1251.toString('hex')}> Tj ET`),
      '<< /Length 0 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ]);
    const quality = {
      totalChars: 0,
      winAnsiChars: 0,
      replacementChars: 0,
      riskyRatio: 0,
    };
    const docs = importPdf(pdf, 'cp1251.pdf', quality);
    expect(docs[0]?.content).toContain('Ïðèâåò');
    expect(quality.winAnsiChars).toBe(6);
    expect(quality.totalChars).toBeGreaterThanOrEqual(6);
    quality.riskyRatio = (quality.winAnsiChars + quality.replacementChars) / quality.totalChars;
    expect(quality.riskyRatio).toBeGreaterThan(0.3);
  });

  it('F-35.2: PDF с Type0-шрифтом и ToUnicode-CMap — кириллица из 2-байтных кодов', () => {
    const lines = ['FR-001 Оплата заказа', 'Система должна обрабатывать заказ за 2 секунды.'];
    const codes = new Map<string, number>();
    for (const line of lines) {
      for (const ch of line) if (!codes.has(ch)) codes.set(ch, codes.size + 1);
    }
    const encode = (line: string): string =>
      `<${[...line].map((ch) => (codes.get(ch) ?? 0).toString(16).padStart(4, '0')).join('')}>`;
    const bfchar = [...codes.entries()]
      .map(
        ([ch, code]) =>
          `<${code.toString(16).padStart(4, '0')}> <${(ch.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}>`,
      )
      .join('\n');
    const cmap = `/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n${codes.size} beginbfchar\n${bfchar}\nendbfchar\nendcmap\nend`;
    const content = `BT /F1 12 Tf 50 800 Td ${lines.map((l) => `${encode(l)} Tj T*`).join(' ')} ET`;
    const pdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>',
      '<< /Length 0 >>',
      pdfStream(content, true),
      '<< /Length 0 >>',
      '<< /Type /Font /Subtype /Type0 /BaseFont /FakeCyrillic /Encoding /Identity-H /DescendantFonts [8 0 R] /ToUnicode 9 0 R >>',
      '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /FakeCyrillic /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 1000 >>',
      pdfStream(cmap, true),
    ]);
    const quality = { totalChars: 0, winAnsiChars: 0, replacementChars: 0, riskyRatio: 0 };
    const docs = importPdf(pdf, 'spec.pdf', quality);
    expect(quality.winAnsiChars).toBe(0);
    expect(quality.replacementChars).toBe(0);
    expect(docs).toHaveLength(1);
    expect(docs[0]?.file).toBe('FR-001.md');
    expect(docs[0]?.content).toContain('Оплата заказа');
    expect(docs[0]?.content).toContain('Система должна обрабатывать заказ за 2 секунды.');
    expect(docs[0]?.content).toContain('Источник: spec.pdf (страница 1)');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('F-35.2: PDF — шрифты по косвенной цепочке Resources→Font со своими ToUnicode (не глобальный CMap)', () => {
    // Один и тот же байт-код в двух сабсет-шрифтах значит разные буквы:
    // глобальный CMap дал бы обеим строкам одинаковый текст.
    const cmap = (a: string, b: string): Buffer =>
      pdfStream(`begincmap\n2 beginbfchar\n<41> <${a}>\n<42> <${b}>\nendbfchar\nendcmap`);
    const content = 'BT /F2 14 Tf <4142> Tj T* /F1 12 Tf <4142> Tj ET';
    const pdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Contents 4 0 R /Resources 5 0 R >>',
      pdfStream(content),
      '<< /Font 6 0 R >>',
      '<< /F1 7 0 R /F2 8 0 R >>',
      '<< /Type /Font /Subtype /TrueType /BaseFont /Reg /ToUnicode 9 0 R >>',
      '<< /Type /Font /Subtype /TrueType /BaseFont /Bold /ToUnicode 10 0 R >>',
      cmap('0421', '0438'), // F1: С, и
      cmap('041E', '043F'), // F2: О, п
    ]);
    const docs = importPdf(pdf, 'fonts.pdf');
    expect(docs[0]?.content).toContain('title: "Оп"');
    expect(docs[0]?.content).toContain('Си');
  });

  it('F-35.2: PDF без ID — fallback по модальности с переносом строки; ошибки формата — явные', () => {
    const literal = (t: string): string => `(${t}) Tj T*`;
    const content = `BT /F1 12 Tf 50 800 Td ${[
      literal('Intro text without modality'),
      literal('The system must respond in 2 seconds'),
      literal('and store the log.'),
      literal('The system must keep the journal for 30 days.'),
    ].join(' ')} ET`;
    const pdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      pdfStream(content),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ]);
    const docs = importPdf(pdf, 'plain.pdf');
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('must respond in 2 seconds');
    expect(docs[0]?.content).toContain('and store the log.');
    expect(docs[1]?.content).toContain('keep the journal for 30 days');
    expect(lintErrors(docs)).toEqual([]);

    // Не PDF, зашифрованный и без текстового слоя — понятные ошибки, а не пустой импорт.
    expect(() => importPdf(Buffer.from('not a pdf'))).toThrow(
      /Не PDF: отсутствует заголовок %PDF-/,
    );
    const encrypted = makePdf(
      [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
        pdfStream('BT (hello) Tj ET'),
      ],
      '/Encrypt 5 0 R',
    );
    expect(() => importPdf(encrypted)).toThrow(/Зашифрованный PDF/);
    const scanned = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
      pdfStream('1 0 0 rg 0 0 10 10 re f'),
    ]);
    expect(() => importPdf(scanned)).toThrow(/Не удалось извлечь текст из PDF/);

    // FlateDecode с PNG-predictor (DecodeParms): строки с нулевыми фильтрами.
    const plain =
      'BT /F1 12 Tf 50 800 Td (FR-009 Predictor) Tj T* (The system must respond in 2 seconds.) Tj ET';
    const padded = plain.padEnd(Math.ceil(plain.length / 20) * 20, ' ');
    const predicted: number[] = [];
    for (let i = 0; i < padded.length; i += 20) {
      predicted.push(0, ...Buffer.from(padded.slice(i, i + 20), 'latin1'));
    }
    const comp = deflateSync(Buffer.from(predicted));
    const predPdf = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>',
      Buffer.concat([
        Buffer.from(
          `<< /Length ${comp.length} /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 20 >> >>\nstream\n`,
          'latin1',
        ),
        comp,
        Buffer.from('\nendstream', 'latin1'),
      ]),
    ]);
    const predDocs = importPdf(predPdf, 'pred.pdf');
    expect(predDocs[0]?.file).toBe('FR-009.md');
    expect(predDocs[0]?.content).toContain('must respond in 2 seconds');
  });

  // F-55.1: HTML / Confluence storage format.
  it('F-55.1: importHtml разбирает заголовки, списки, таблицы и сущности, игнорирует script/macro', () => {
    const html = `<html><head><script>alert('x')</script></head><body>
      <h1>Требования &amp; проверки</h1>
      <h2>FR-001 Оплата заказа</h2>
      <p>Система должна принимать оплату за 2 секунды.</p>
      <table><tr><td>Роль</td><td>Клиент</td></tr></table>
      <ac:structured-macro ac:name="status"><ac:parameter>draft</ac:parameter></ac:structured-macro>
      <h2>FR-002 Возврат</h2>
      <ul><li>Система должна возвращать средства за 1 день.</li></ul>
    </body></html>`;
    const docs = importHtml(html, 'spec.html');
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('Оплата заказа');
    expect(extractHtmlLines(html)[0]?.text).toBe('Требования & проверки');
    expect(docs[0]?.content).toContain('| Роль | Клиент |');
    expect(docs[0]?.content).toContain('Источник: spec.html');
    expect(docs[0]?.content).not.toContain('alert');
    expect(docs[0]?.content).not.toContain('ac:structured-macro');
    expect(docs[1]?.content).toContain('возвращать средства за 1 день');
    expect(() => importHtml('просто текст', 'bad.html')).toThrow(/Не HTML/);
  });

  // P2-115.3: внешний OCR-хук для скан-PDF без текстового слоя.
  it('P2-115.3: importPdf использует внешний хук, когда встроенный ридер не извлёк текст', () => {
    const scanned = makePdf([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 5 0 R /Resources << >> >>',
      '<< /Length 0 >>',
      pdfStream('1 0 0 rg 0 0 10 10 re f'),
      '<< /Length 0 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    ]);
    expect(() => importPdf(scanned, 'scan.pdf')).toThrow(/Не удалось извлечь текст/);
    const docs = importPdf(
      scanned,
      'scan.pdf',
      undefined,
      () => 'FR-001 Оплата\nСистема должна принимать оплату за 2 секунды.',
    );
    expect(docs[0]?.content).toContain('принимать оплату');
  });

  // F-55.1/F-55.2: rst/org/typ/rtf/obsidian.
  it('F-55.2: rst/org/typ конвертируются в Markdown с заголовками и кодом', () => {
    const rst = rstToMarkdown(
      'Заголовок FR-001\n=====\n\nТекст.\n\n.. code-block:: ts\n\n    const x = 1;\n',
    );
    expect(rst).toContain('# Заголовок FR-001');
    expect(rst).toContain('```ts');
    const org = orgToMarkdown('* FR-001 Заголовок\n\n#+BEGIN_SRC ts\nconst x = 1;\n#+END_SRC\n');
    expect(org).toContain('# FR-001 Заголовок');
    expect(org).toContain('```ts');
    const typ = typToMarkdown('= FR-001 Заголовок\n\nТекст *жирный*.\n\n```py\nprint(1)\n```\n');
    expect(typ).toContain('# FR-001 Заголовок');
    expect(typ).toContain('**жирный**');
    const docs = importTextMarkup(
      'FR-001 Оплата\n=====\n\nСистема должна принимать оплату.\n',
      'a.rst',
      'rst',
    );
    expect(docs[0]?.file).toBe('FR-001.md');
  });

  it('F-55.1: RTF-парсер и Obsidian vault с wiki-ссылками', () => {
    const rtf =
      '{\\rtf1 {\\*\\fonttbl{\\f0 Arial;}} \\f0 Система \\b должна \\par принимать оплату}';
    expect(rtfToText(rtf)).toContain('Система');
    // P1-67: \uN + запасной символ ('?' / \'xx) не должны оставлять мусор.
    expect(rtfToText('{\\rtf1 \\u1057?\\u1080?\\u1089?\\u1090?\\u1077?\\u1084?\\u1072?}')).toBe(
      'Система',
    );
    expect(rtfToText("{\\rtf1 \\u1057\\'d1\\u1080\\'e8}")).toBe('Си');
    const vault = importObsidianVault([
      {
        path: 'vault/FR-001.md',
        content: '# FR-001 Оплата\n\nСистема принимает оплату. См. [[FR-002|возврат]].\n',
      },
      { path: 'vault/FR-002.md', content: '# FR-002 Возврат\n\nСистема возвращает средства.\n' },
      { path: 'vault/notes.txt', content: 'не markdown — пропускается' },
    ]);
    expect(vault.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(vault[0]?.content).toContain('возврат');
  });

  // F-55.3: OpenAPI ↔ требования drift.
  it('F-55.3: detectOpenApiDrift находит операции без требования, дрейф кодов и устаревшие ссылки', () => {
    const spec = {
      openapi: '3.0.0',
      paths: {
        '/orders': {
          get: { summary: 'Список заказов', responses: { '200': {}, '404': {} } },
          post: { summary: 'Создать заказ', responses: { '201': {}, '400': {} } },
        },
      },
    };
    const reqDocs = [
      {
        path: 'spec/orders.md',
        content:
          'GET /orders возвращает коды 200 и 404. Старая операция DELETE /legacy не поддерживается с 2024 года.',
      },
    ];
    const drift = detectOpenApiDrift(spec, reqDocs);
    expect(drift.operations).toBe(2);
    expect(drift.uncovered).toEqual([
      expect.objectContaining({ method: 'POST', reason: 'no-mention' }),
    ]);
    // Если операция упомянута, но не все коды спецификации описаны — status-code-drift.
    const partialDrift = detectOpenApiDrift(spec, [
      { path: 'spec/orders.md', content: 'GET /orders возвращает код 200.' },
    ]);
    expect(partialDrift.uncovered).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          method: 'GET',
          path: '/orders',
          reason: 'status-code-drift',
          missingCodes: ['404'],
        }),
      ]),
    );
    expect(drift.staleRequirements).toEqual([
      { id: 'spec/orders.md', path: 'spec/orders.md', ref: 'DELETE /legacy' },
    ]);
    const synced = detectOpenApiDrift(spec, [
      {
        path: 'spec/orders.md',
        content: 'GET /orders (200, 404) и POST /orders (201, 400).',
      },
    ]);
    expect(synced.uncovered).toEqual([]);
    expect(synced.staleRequirements).toEqual([]);
  });

  it('P2-52.1: OpenAPI summary true/[x]/null/123/двоеточие/решётка — строковый YAML title', () => {
    const summaries = [
      'true',
      '[Create] user',
      'null',
      '123',
      'a: b',
      'with # hash',
      'Обычный заголовок',
    ];
    const paths: Record<string, unknown> = {};
    summaries.forEach((summary, i) => {
      paths[`/items${i}`] = {
        post: {
          summary,
          responses: { '201': { description: 'Создан' }, '400': { description: 'Ошибка' } },
        },
      };
    });
    const docs = importOpenApi({ openapi: '3.0.0', paths });
    expect(docs).toHaveLength(summaries.length);
    docs.forEach((doc, i) => {
      const parsed = parseDocument(doc.file, doc.content);
      expect(parsed.frontmatter?.title, doc.file).toBe(summaries[i]);
    });
    expect(docs[0]?.content).toContain('title: "true"');
    expect(docs[3]?.content).toContain('title: "123"');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('P2-52.2: статусы Doorstop/Sphinx/StrictDoc нормализуются, неизвестный — draft с provenance', () => {
    const door = importDoorstop([
      {
        path: 'reqs/REQ-009.yml',
        content: [
          'uid: REQ-009',
          'type: requirement',
          'status: implemented',
          'text: Система должна работать.',
        ].join('\n'),
      },
    ]);
    expect(door[0]?.content).toContain('status: approved');
    expect(door[0]?.content).toContain('Исходный статус: implemented');

    const sphinx = importSphinxNeeds({
      needs: {
        'REQ-B': {
          id: 'REQ-B',
          title: 'Вход',
          description: 'Система должна проверять пароль.',
          type: 'requirement',
          status: 'In Progress',
        },
      },
    });
    expect(sphinx[0]?.content).toContain('status: in-review');

    const strict = importStrictDoc(
      [
        '[REQUIREMENT]',
        'UID: SD-9',
        'TITLE: Проверка',
        'STATUS: Implemented',
        'STATEMENT: Система должна проверять пароль.',
      ].join('\n'),
    );
    expect(strict[0]?.content).toContain('status: approved');

    const unknown = importSphinxNeeds({
      needs: {
        'REQ-C': {
          id: 'REQ-C',
          title: 'Странный',
          description: 'Система должна что-то делать.',
          type: 'requirement',
          status: 'weird-sphinx-status',
        },
      },
    });
    expect(unknown[0]?.content).toContain('status: draft');
    expect(unknown[0]?.content).toContain('Исходный статус: weird-sphinx-status');

    for (const docs of [door, sphinx, strict, unknown]) {
      const report = runStructural(
        docs.map((d) => ({ path: d.file, source: d.content })),
        structuredClone(DEFAULT_CONFIG),
      );
      const s023 = report.files
        .flatMap((f) => f.diagnostics)
        .filter((d) => d.ruleId === 'SA-STR-023');
      expect(s023).toEqual([]);
    }
  });
});
