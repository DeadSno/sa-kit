import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { listRuleDefinitions } from '../../src/core/index.js';

/** P2-51.2: дешёвый docs-check — диапазоны правил и размер корпуса не расходятся с кодом. */
describe('docs drift check (P2-51)', () => {
  const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');
  const ruleIds = listRuleDefinitions()
    .map((r) => r.id)
    .filter((id) => id.startsWith('SA-STR-'));
  const maxRule = Math.max(...ruleIds.map((id) => Number(id.slice('SA-STR-'.length))));
  const range = `SA-STR-001…${String(maxRule).padStart(3, '0')}`;
  const corpusLines = read('spec/corpus/labeled.jsonl')
    .split(/\r?\n/)
    .filter((l) => l.trim() !== '').length;

  it('README RU/EN и сайт указывают актуальный диапазон правил и новые правила поименно', () => {
    for (const rel of ['README.md', 'README.en.md', 'docs/site/index.html']) {
      expect(read(rel), rel).toContain(range);
    }
    for (const rel of ['README.md', 'README.en.md']) {
      const text = read(rel);
      for (const num of ['031', '032', '033']) {
        expect(text, `${rel} (${num})`).toContain(`(${num})`);
      }
    }
  });

  it('F-35.3: CI-шаблоны GitLab и Azure существуют и вызывают sa-kit lint с гейтом', () => {
    for (const rel of ['ci/gitlab-ci.example.yml', 'ci/azure-pipelines.example.yml']) {
      const text = read(rel);
      expect(text, rel).toContain('sa-kit');
      expect(text, rel).toContain('--fail-under');
      expect(text, rel).toContain('--format sarif');
      expect(text, rel).toContain('SA_KIT_PRIVACY');
    }
    expect(read('docs/INTEGRATION.md')).toContain('ci/gitlab-ci.example.yml');
  });

  // P2-117.3: минимум Node в package.json обоснован в ADR-1 и согласован с lockfile.
  it('P2-117.3: ADR-1 обосновывает engines.node фактическими зависимостями из pnpm-lock.yaml', () => {
    const pkg = JSON.parse(read('package.json')) as { engines: { node: string } };
    const adr = read('docs/ARCHITECTURE.md');
    const lock = read('pnpm-lock.yaml');
    expect(pkg.engines.node).toBe('>=22.12.0');
    expect(adr).toContain('@hono/node-server@2.2.0');
    expect(adr).toContain('vitest@5.1.2');
    expect(lock).toContain("'@hono/node-server@2.2.0'");
    expect(lock).toContain('>=22.12.0');
  });

  // P2-133: dedupMaxDocs — устаревшее поле; в доках не должно быть описаний как работающего лимита.
  it('P2-133: dedupMaxDocs нигде не описан как работающий лимит, примера конфига нет', () => {
    expect(read('sa-kit.config.example.json')).not.toContain('dedupMaxDocs');
    const files = [
      'README.md',
      'README.en.md',
      'docs/INTEGRATION.md',
      'docs/ARCHITECTURE.md',
      'docs/BENCHMARK.md',
      'docs/site/index.html',
    ];
    for (const rel of files) {
      const lines = read(rel)
        .split(/\r?\n/)
        .filter((l) => l.includes('dedupMaxDocs'));
      for (const line of lines) {
        expect(line, `${rel}: ${line}`).toMatch(
          /устарел|deprecated|историческ|совместимост|не влияет|no-op/i,
        );
      }
    }
  });

  it('BENCHMARK указывает фактическое число кейсов корпуса', () => {
    const benchmark = read('docs/BENCHMARK.md');
    expect(benchmark).toContain(`расширен с 53 до ${corpusLines} кейсов`);
    expect(benchmark).not.toContain('расширен до 437 кейсов — см.');
  });
});
