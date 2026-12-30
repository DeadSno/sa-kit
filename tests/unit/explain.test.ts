import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findRuleCatalogEntry,
  listRuleDefinitions,
  RULE_CATALOG,
  RULES_DOC_BASE,
  SEMANTIC_RULES,
} from '../../src/core/index.js';

/** F-83: единый каталог правил для `sa-kit explain` и `docs/RULES.md`. */
describe('F-83: каталог правил для explain', () => {
  it('содержит все структурные и семантические правила с уникальными ID и якорями', () => {
    const expected = [
      ...listRuleDefinitions().map((r) => r.id),
      ...SEMANTIC_RULES.map((r) => r.id),
    ];
    expect(RULE_CATALOG.map((e) => e.id)).toEqual(expected);
    expect(new Set(RULE_CATALOG.map((e) => e.anchor)).size).toBe(RULE_CATALOG.length);
    for (const e of RULE_CATALOG) {
      expect(e.anchor, e.id).toBe(e.id.toLowerCase());
      expect(e.helpUri, e.id).toBe(`${RULES_DOC_BASE}#${e.anchor}`);
      expect(e.titleRu, e.id).toBeTruthy();
      expect(e.titleEn, e.id).not.toMatch(/[А-Яа-яЁё]/);
      expect(e.descriptionRu, e.id).toBeTruthy();
      expect(e.descriptionEn, e.id).toBeTruthy();
      expect(e.configKey, e.id).toBe(e.layer === 'semantic' ? 'semantic.mode' : `rules["${e.id}"]`);
      expect(e.bad.text, e.id).toBeTruthy();
      expect(e.bad.source, e.id).toBeTruthy();
      expect(e.good.text, e.id).toBeTruthy();
      expect(e.good.source, e.id).toBeTruthy();
    }
  });

  it('поиск регистрационно-независим и не знает о несуществующих правилах', () => {
    expect(findRuleCatalogEntry('sa-str-021')?.id).toBe('SA-STR-021');
    expect(findRuleCatalogEntry('  SA-SEM-001 ')?.id).toBe('SA-SEM-001');
    expect(findRuleCatalogEntry('SA-STR-999')).toBeUndefined();
  });

  it('docs/RULES.md содержит заголовки и оба примера из каталога', () => {
    const docs = readFileSync(join(process.cwd(), 'docs', 'RULES.md'), 'utf8');
    for (const e of RULE_CATALOG) {
      expect(docs, `${e.id}: якорь`).toContain(`<a id="${e.anchor}"></a>`);
      expect(docs, `${e.id}: заголовок`).toContain(`### ${e.id} — ${e.titleRu}`);
      expect(docs, `${e.id}: bad`).toContain(e.bad.text.slice(0, 60));
      expect(docs, `${e.id}: good`).toContain(e.good.text.slice(0, 60));
    }
  });
});
