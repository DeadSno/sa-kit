import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CORE_VERSION,
  listRuleDefinitions,
  RULES_DOC_BASE,
  SEMANTIC_RULES,
} from '../../src/core/index.js';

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

  // P2-126.1/126.2: генерируемый каталог правил и якоря для SARIF helpUri не расходятся с реестром.
  it('P2-126: docs/RULES.md содержит секцию, якорь, конфиг-ключ и good/bad для каждого правила', () => {
    const rulesMd = read('docs/RULES.md');
    const allIds = [...listRuleDefinitions().map((r) => r.id), ...SEMANTIC_RULES.map((r) => r.id)];
    expect((rulesMd.match(/<a id="/g) ?? []).length).toBe(allIds.length);
    for (const id of allIds) {
      const anchor = `<a id="${id.toLowerCase()}"></a>`;
      expect(rulesMd, `${id}: якорь`).toContain(anchor);
      const start = rulesMd.indexOf(anchor);
      const next = rulesMd.indexOf('<a id="', start + anchor.length);
      const section = rulesMd.slice(start, next < 0 ? undefined : next);
      expect(section, `${id}: заголовок`).toContain(`### ${id} —`);
      expect(section, `${id}: конфиг-ключ`).toContain('**Конфиг-ключ:**');
      expect(section, `${id}: bad`).toContain('**Bad');
      expect(section, `${id}: good`).toContain('**Good');
      expect(section, `${id}: примеры`).toContain('```text');
    }
    expect(rulesMd).toContain(`${RULES_DOC_BASE}#sa-str-021`);
  });

  // P2-130.1: контракт стабильности сверяется с текущим кодом и ссылками из README.
  it('P2-130: STABILITY.md фиксирует актуальные CORE_VERSION, schemaVersion и контракты', () => {
    const stability = read('docs/STABILITY.md');
    const pkg = JSON.parse(read('package.json')) as { version: string };
    expect(pkg.version).toBe(CORE_VERSION);
    expect(stability).toContain(CORE_VERSION);
    expect(stability).toContain('Report.schemaVersion = 1');
    expect(stability).toContain('packCompatibilityError');
    expect(stability).toContain('deprecated: true');
    expect(stability).toContain('≥1 minor');
    for (const code of ['`0`', '`1`', '`2`']) expect(stability, code).toContain(code);
    for (const contract of ['sa_lint_structural', 'sa-kit://rules', 'sa-kit-lsp']) {
      expect(stability, contract).toContain(contract);
    }
    expect(read('README.md')).toContain('docs/STABILITY.md');
    expect(read('README.en.md')).toContain('docs/STABILITY.md');
  });

  // Актуализация роадмапа: только открытые подзадачи, единый формат, без закрытых блоков.
  it('ROADMAP.md содержит только нереализованные задачи в едином формате', () => {
    const roadmap = read('ROADMAP.md');
    expect(roadmap).not.toMatch(/qwen/i);
    expect(roadmap).not.toMatch(/^[-*] (?:Подзадача )?Закрыто\b/m);
    expect(roadmap).not.toContain('- Подзадача ');
    expect(roadmap).not.toMatch(/603\/603|HEAD `4bf577c`|(?<![\d])9 `scripts\/\*-physical-test/);

    const lines = [...roadmap.split(/\r?\n/), '#'];
    let detail = '';
    let detailHasTask = false;
    const emptyDetails: string[] = [];
    let task = '';
    let taskHasSub = false;
    const emptyTasks: string[] = [];
    for (const line of lines) {
      if (/^## /.test(line)) {
        if (detail && !detailHasTask) emptyDetails.push(detail);
        detail = line.startsWith('## Деталь:') ? line : '';
        detailHasTask = false;
      } else if (/^### Задача /.test(line)) {
        if (task && !taskHasSub) emptyTasks.push(task);
        task = line;
        taskHasSub = false;
      } else if (/^- \*\*(?:P2|F)-\d/.test(line)) {
        detailHasTask = true;
        taskHasSub = true;
      }
    }
    expect(emptyDetails, 'пустые детали').toEqual([]);
    expect(emptyTasks, 'задачи без подзадач').toEqual([]);
    const ids = [...roadmap.matchAll(/^- \*\*((?:P2|F)-\d{1,3}(?:\.\d+)?)\*\*:/gm)].map(
      (m) => m[1] ?? '',
    );
    expect(new Set(ids).size).toBe(ids.length);
    // Санитарный порог от случайной обрезки роадмапа (после закрытия F-68/69/70/73/74/75/76/80/81/88/92/P2-121/P2-122 открыто 12 подзадач).
    expect(ids.length).toBeGreaterThan(10);
  });
});
