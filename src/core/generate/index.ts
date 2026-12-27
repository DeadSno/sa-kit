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
  return s.replaceAll('\\', '\\\\').replaceAll("'", "\\'");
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
  for (const line of lines.slice(heading.line, end)) {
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
        const safeItem = item.replaceAll('"""', "'''");
        return [
          `def test_${fileSlug}_ac${n}():\n    """${id} AC${n}: ${safeItem}"""\n    # TODO: ${id} AC${n}\n    raise NotImplementedError("${id} AC${n}")\n`,
          `def test_${fileSlug}_ac${n}_negative():\n    """${id} AC${n} (негативный сценарий): недопустимый ввод и ошибки"""\n    # TODO: ${id} AC${n} negative\n    raise NotImplementedError("${id} AC${n} negative")\n`,
        ];
      });
      out.push({
        file: `test_${fileSlug}.py`,
        content: `# ${id} — ${title}\n# Сгенерировано из критериев приёмки (sa-kit generate-tests)\n\n${blocks.join('\n')}`,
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
