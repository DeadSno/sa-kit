#!/usr/bin/env node
/**
 * Precision/recall эвристик SA-STR-006/017/018/019/020 на размеченном корпусе
 * spec/corpus/labeled.jsonl. Режимы: dictionaries.stemmed = false | true.
 * Использование: pnpm build && node scripts/corpus-eval.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CONFIG, runStructural } from '../dist/index.js';

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const corpusPath = join(repoRoot, 'spec', 'corpus', 'labeled.jsonl');
const items = readFileSync(corpusPath, 'utf8')
  .trim()
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const RULES = ['SA-STR-006', 'SA-STR-017', 'SA-STR-018', 'SA-STR-019', 'SA-STR-020'];

function docFor(item) {
  const section = item.section ? `\n\n## ${item.section}\n` : '\n';
  return `---\nid: US-900\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n${section}\n${item.text}\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
}

function evaluate(stemmed) {
  const config = structuredClone(DEFAULT_CONFIG);
  config.dictionaries.stemmed = stemmed;
  const stats = new Map(RULES.map((r) => [r, { tp: 0, fp: 0, fn: 0 }]));
  const misses = [];
  for (const item of items) {
    const report = runStructural([{ path: 'corpus.md', source: docFor(item) }], config);
    const predicted = new Set(
      (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId).filter((r) => RULES.includes(r)),
    );
    for (const rule of RULES) {
      const s = stats.get(rule);
      const isPred = predicted.has(rule);
      const isExp = item.expect === rule;
      if (isPred && isExp) s.tp++;
      else if (isPred && !isExp) s.fp++;
      else if (!isPred && isExp) s.fn++;
    }
    const expectedHit = item.expect !== null && predicted.has(item.expect);
    const unexpected = [...predicted].filter((r) => r !== item.expect);
    if ((item.expect && !expectedHit) || unexpected.length > 0) {
      misses.push({ id: item.id, expect: item.expect, predicted: [...predicted] });
    }
  }
  return { stats, misses };
}

function fmtPercent(num, den) {
  return den === 0 ? '—' : `${Math.round((num / den) * 100)}%`;
}

const args = process.argv.slice(2);
function flagValue(name) {
  const idx = args.indexOf(name);
  return idx >= 0 && args[idx + 1] !== undefined ? Number(args[idx + 1]) : undefined;
}
const failPrecision = flagValue('--fail-under-precision');
const failRecall = flagValue('--fail-under-recall');
let gateFailed = false;

for (const stemmed of [false, true]) {
  const { stats, misses } = evaluate(stemmed);
  console.log(`## stemmed=${stemmed}`);
  console.log('');
  console.log('| Правило | TP | FP | FN | Precision | Recall |');
  console.log('|---|---:|---:|---:|---:|---:|');
  let totTp = 0;
  let totFp = 0;
  let totFn = 0;
  for (const rule of RULES) {
    const s = stats.get(rule);
    totTp += s.tp;
    totFp += s.fp;
    totFn += s.fn;
    console.log(
      `| ${rule} | ${s.tp} | ${s.fp} | ${s.fn} | ${fmtPercent(s.tp, s.tp + s.fp)} | ${fmtPercent(s.tp, s.tp + s.fn)} |`,
    );
  }
  console.log(
    `| **Micro** | ${totTp} | ${totFp} | ${totFn} | ${fmtPercent(totTp, totTp + totFp)} | ${fmtPercent(totTp, totTp + totFn)} |`,
  );
  // Гейт (P2-8) применяется к production-режиму stemmed=true.
  if (stemmed === true) {
    const precision = totTp + totFp === 0 ? 100 : (totTp / (totTp + totFp)) * 100;
    const recall = totTp + totFn === 0 ? 100 : (totTp / (totTp + totFn)) * 100;
    if (failPrecision !== undefined && precision < failPrecision) {
      console.error(`corpus-eval: precision ${precision.toFixed(1)}% < ${failPrecision}%`);
      gateFailed = true;
    }
    if (failRecall !== undefined && recall < failRecall) {
      console.error(`corpus-eval: recall ${recall.toFixed(1)}% < ${failRecall}%`);
      gateFailed = true;
    }
  }
  console.log('');
  if (misses.length) {
    console.log(`Ошибки (${misses.length}):`);
    for (const m of misses) {
      console.log(`- ${m.id}: expected=${m.expect ?? 'null'} predicted=[${m.predicted.join(', ')}]`);
    }
    console.log('');
  }
}

if (gateFailed) process.exit(1);
