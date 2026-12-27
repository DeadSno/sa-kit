import { baseId } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

export type TestFramework = 'pytest' | 'jest';

export interface GeneratedTestFile {
  file: string;
  content: string;
}

function slug(id: string): string {
  return baseId(id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function escapeSingle(s: string): string {
  return s
    .replaceAll('\\', '\\\\')
    .replaceAll("'", "\\'")
    .replaceAll('\n', '\\n')
    .replaceAll('\r', '\\r');
}

/** Одна строка для комментариев/заголовков: переносы (в т.ч. CRLF) → пробел (P2-25). */
function oneLine(s: string): string {
  return s.replace(/\r\n|\r|\n/g, ' ').trim();
}

/**
 * Строковый литерал в стиле JSON: для Python `"..."` совместим (экраны `\n`, `\"`, `\\`),
 * гарантирует одну физическую строку и корректность при обратном слеше в конце (P2-25).
 */
function pyString(s: string): string {
  return JSON.stringify(oneLine(s));
}

/** Извлекает пункты AC из раздела критериев приёмки документа. */
export function extractAcceptanceItems(doc: ParsedDocument): string[] {
  const heading = doc.headings.find((h) =>
    /(критер|acceptance|постуслов|postcondition)/i.test(h.text),
  );
  if (!heading) return [];
  const lines = doc.source.split('\n');
  const next = doc.headings.find((h) => h.depth <= heading.depth && h.line > heading.line);
  const end = Math.min(next ? next.line - 1 : lines.length, doc.collectionEndLine ?? lines.length);
  const items: string[] = [];
  for (const rawLine of lines.slice(heading.line, end)) {
    // CRLF (P1-30): `.` не матчится с завершающим `\r`, поэтому с конца строки его срезаем.
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const m = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/);
    if (m?.[1]) items.push(m[1].trim());
  }
  return items;
}

/** Генерирует позитивные и негативные шаблоны тест-кейсов с трассируемыми ID требований. */
export function generateTests(
  docs: ParsedDocument[],
  framework: TestFramework,
): GeneratedTestFile[] {
  const out: GeneratedTestFile[] = [];
  for (const doc of docs) {
    const id = doc.frontmatter?.id ? baseId(doc.frontmatter.id) : undefined;
    if (!id) continue;
    const items = extractAcceptanceItems(doc);
    if (items.length === 0) continue;
    const title = doc.frontmatter?.title ?? id;
    const fileSlug = slug(id);
    if (framework === 'pytest') {
      const blocks = items.flatMap((item, i) => {
        const n = i + 1;
        return [
          `def test_${fileSlug}_ac${n}():\n    ${pyString(`${id} AC${n}: ${item}`)}\n    # TODO: ${id} AC${n}\n    raise NotImplementedError(${pyString(`${id} AC${n}`)})\n`,
          `def test_${fileSlug}_ac${n}_negative():\n    ${pyString(`${id} AC${n} (негативный сценарий): недопустимый ввод и ошибки`)}\n    # TODO: ${id} AC${n} negative\n    raise NotImplementedError(${pyString(`${id} AC${n} negative`)})\n`,
        ];
      });
      out.push({
        file: `test_${fileSlug}.py`,
        content: `# ${id} — ${oneLine(title)}\n# Сгенерировано из критериев приёмки (sa-kit generate-tests)\n\n${blocks.join('\n')}`,
      });
    } else {
      const cases = items.flatMap((item, i) => {
        const n = i + 1;
        const safeItem = escapeSingle(item);
        return [
          `  it('${id} AC${n}: ${safeItem}', () => {\n    // TODO: ${id} AC${n}\n    throw new Error('TODO ${id} AC${n}');\n  });`,
          `  it('${id} AC${n} negative: недопустимый ввод и ошибки', () => {\n    // TODO: ${id} AC${n} negative\n    throw new Error('TODO ${id} AC${n} negative');\n  });`,
        ];
      });
      out.push({
        file: `${fileSlug}.test.ts`,
        content: `describe('${id} — ${escapeSingle(title)}', () => {\n${cases.join('\n')}\n});\n`,
      });
    }
  }
  return out;
}
