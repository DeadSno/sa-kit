#!/usr/bin/env node
/**
 * Бенчмарк инкрементального прогона (F-02.4): корпус из 120 требований.
 * Запуск: pnpm build && node scripts/benchmark-incremental.mjs
 */
import { DEFAULT_CONFIG, runIncremental, runStructural } from '../dist/index.js';

const N = 120;
// Непересекающаяся лексика тел: иначе SA-STR-025 находит дубликаты по общему
// шаблону, и любая правка одного слова каскадно меняет пары (корректно, но не
// измеряет сам инкрементальный движок). Референс US-002 → US-001 остаётся.
const files = Array.from({ length: N }, (_, i) => {
  const id = `US-${String(i + 1).padStart(3, '0')}`;
  const uniqueBody = Array.from({ length: 15 }, (_, j) => `тема${i}слово${j}альфа`).join(' ') + '.';
  const body =
    i === 0 ? 'Система работает быстро.' : i === 1 ? 'См. US-001.' : uniqueBody;
  return {
    path: `spec/us-${i + 1}.md`,
    source: `---\nid: ${id}\ntype: user-story\ntitle: T${i + 1}\nstatus: draft\n---\n\n# T${i + 1}\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Формулировка\n\n${body}\n\n## Критерии приёмки\n\n- AC1: Проверяемо за 100 мс.\n\n## Негативный сценарий\n\nОшибка ввода.\n`,
  };
});
const config = structuredClone(DEFAULT_CONFIG);

function timeIt(label, fn) {
  const t0 = performance.now();
  const result = fn();
  const ms = performance.now() - t0;
  console.log(`${label}: ${ms.toFixed(1)}ms`);
  return { ms, result };
}

const full = timeIt(`full (${N} files)`, () => runStructural(files, config));
const state = { hashes: new Map() };
const firstInc = timeIt('incremental-first', () => runIncremental(files, config, state));
const unchanged = timeIt('incremental-unchanged', () =>
  runIncremental(files, config, state, firstInc.result.report),
);
const changedFiles = files.map((f, i) =>
  i === 0 ? { ...f, source: f.source.replace('быстро', 'медленно') } : f,
);
const oneChanged = timeIt('incremental-one-changed', () =>
  runIncremental(changedFiles, config, state, firstInc.result.report),
);

const summary = {
  files: N,
  fullMs: Number(full.ms.toFixed(1)),
  incrementalUnchangedMs: Number(unchanged.ms.toFixed(1)),
  incrementalOneChangedMs: Number(oneChanged.ms.toFixed(1)),
  unchangedCount: unchanged.result.unchangedFiles.length,
  changedCount: oneChanged.result.changedFiles.length,
  affectedCount: oneChanged.result.affectedFiles.length,
};
console.log(JSON.stringify(summary));
if (summary.unchangedCount !== N || summary.changedCount !== 1 || summary.affectedCount !== 1) {
  console.error('benchmark-incremental: неожиданные множества файлов');
  process.exit(1);
}
