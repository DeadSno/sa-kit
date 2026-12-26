import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TEMPLATES } from '../../src/core/templates/index.js';

describe('шаблоны (P1-17)', () => {
  it('templates/*.md побайтово синхронны с TEMPLATES в TS', () => {
    for (const [name, content] of Object.entries(TEMPLATES)) {
      const file = readFileSync(join(process.cwd(), 'templates', `${name}.md`), 'utf8');
      expect(file, `templates/${name}.md расходится с TS`).toBe(content);
    }
  });
});
