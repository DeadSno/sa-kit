import * as fc from 'fast-check';
import {
  DEFAULT_CONFIG,
  parseDocument,
  planFixes,
  positionAtSourceIndex,
  type SaKitConfig,
} from '../../src/core/index.js';

/**
 * P2-121: property-based инварианты парсера и фиксера (fast-check, фиксированный сид 42):
 *   1) --fix сохраняет EOL/BOM и исходный текст вне вставок;
 *   2) parse∘serialize идемпотентен и --fix идемпотентен;
 *   3) позиции UTF-16 в границах текста на случайных md (эмодзи, CRLF, вложенные секции).
 */
fc.configureGlobal({ seed: 42, numRuns: 80 });

const configOff = (): SaKitConfig => {
  const c = structuredClone(DEFAULT_CONFIG);
  for (const key of Object.keys(c.rules) as (keyof SaKitConfig['rules'])[]) {
    c.rules[key] = 'off';
  }
  return c;
};

const FRAGMENTS = [
  'Система должна обрабатывать заявку за 2 секунды.',
  'Как пользователь, я хочу входить, чтобы видеть заказы.',
  '## Формулировка',
  '### Вложенная секция',
  '#### Глубокая секция',
  '- AC1: Ответ за 2 секунды.',
  '## Критерии приёмки',
  '## Негативный сценарий',
  'При ошибке система показывает понятное сообщение.',
  'Текст с эмодзи 🚀 и юникодом «кавычки» & <теги>.',
  '# Заголовок 👤 документа',
];

const mdArbitrary = fc.record({
  eol: fc.constantFrom('\n', '\r\n'),
  bom: fc.boolean(),
  lines: fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 14 }),
  withFrontmatter: fc.boolean(),
});

interface MdInput {
  eol: string;
  bom: boolean;
  lines: string[];
  withFrontmatter: boolean;
}

function makeDoc(input: MdInput): string {
  const fm = input.withFrontmatter
    ? `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n${'---'}`
    : '';
  const parts = [...(fm ? [fm] : []), `# Документ`, ...input.lines];
  return `${input.bom ? '\uFEFF' : ''}${parts.join(input.eol)}${input.eol}`;
}

/** Подпоследовательность непустых строк (проверяет сохранность исходного текста вне вставок). */
function isSubsequence(needles: string[], haystackLines: string[]): boolean {
  let j = 0;
  for (const line of haystackLines) {
    if (j < needles.length && line === needles[j]) j++;
  }
  return j === needles.length;
}

describe('P2-121: property-инварианты парсера и фиксера', () => {
  it('1) --fix сохраняет BOM, стиль EOL и исходные строки вне вставок', () => {
    fc.assert(
      fc.property(mdArbitrary, (input) => {
        const source = makeDoc(input);
        const [fixed] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
        const out = fixed?.source ?? source;
        expect(out.startsWith('\uFEFF')).toBe(input.bom);
        const withoutBom = out.replace(/^\uFEFF/, '');
        if (input.eol === '\r\n') {
          // Каждая строка разделена CRLF, без «одиночных» LF.
          expect(withoutBom.replaceAll('\r\n', '')).not.toContain('\n');
        } else {
          expect(withoutBom).not.toContain('\r\n');
        }
        const originalLines = source
          .replace(/^\uFEFF/, '')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const outLines = withoutBom
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        expect(isSubsequence(originalLines, outLines)).toBe(true);
      }),
    );
  });

  it('2) parse∘serialize идемпотентен; --fix не меняет текст повторно', () => {
    fc.assert(
      fc.property(mdArbitrary, (input) => {
        const source = makeDoc(input);
        const [first] = planFixes([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
        const afterFix = first?.source ?? source;
        const [second] = planFixes(
          [{ path: 'a.md', source: afterFix }],
          structuredClone(DEFAULT_CONFIG),
        );
        expect(second?.changed).toBe(false);
        expect(second?.source).toBe(afterFix);

        // Тождественная сериализация (все правила выключены) не меняет ни исходник, ни разбор.
        const [serialized] = planFixes([{ path: 'a.md', source: afterFix }], configOff());
        expect(serialized?.source).toBe(afterFix);
        const p1 = parseDocument('a.md', afterFix);
        const p2 = parseDocument('a.md', serialized?.source ?? afterFix);
        expect(p2.headings).toEqual(p1.headings);
        expect(p2.segments).toEqual(p1.segments);
        expect(p2.frontmatter).toEqual(p1.frontmatter);
      }),
    );
  });

  it('3) позиции UTF-16 в границах текста на эмодзи/CRLF/вложенных секциях', () => {
    fc.assert(
      fc.property(mdArbitrary, (input) => {
        const source = makeDoc(input);
        const doc = parseDocument('a.md', source);
        const lineCount = source.split('\n').length;
        for (const h of doc.headings) {
          expect(h.line).toBeGreaterThanOrEqual(1);
          expect(h.line).toBeLessThanOrEqual(lineCount);
          expect(h.range.start.line).toBe(h.line);
        }
        for (const seg of doc.segments) {
          expect(seg.range.start.line).toBeGreaterThanOrEqual(1);
          expect(seg.range.end.line).toBeGreaterThanOrEqual(seg.range.start.line);
          expect(seg.range.end.line).toBeLessThanOrEqual(lineCount);
          expect(seg.range.start.column).toBeGreaterThanOrEqual(1);
          expect(seg.range.end.column).toBeGreaterThanOrEqual(1);
          // Сравниваем позицию только для уникального фрагмента (иначе indexOf найдёт не тот).
          // BOM: mdast-позиции не учитывают BOM, offsetOf по исходнику — учитывает (разница в 1 колонку на строке 1).
          const first = source.indexOf(seg.text);
          if (first >= 0 && source.indexOf(seg.text, first + 1) === -1) {
            const pos = positionAtSourceIndex(source, first);
            if (input.bom && pos.line === 1) {
              expect(pos.column).toBe(seg.range.start.column + 1);
            } else {
              expect(pos).toEqual(seg.range.start);
            }
          }
        }
      }),
    );
  });
});
