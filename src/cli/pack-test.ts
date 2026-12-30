import { readFileSync } from 'node:fs';
import type { CustomRuleConfig } from '../core/index.js';
import { DEFAULT_CONFIG, runStructural } from '../core/index.js';

/**
 * F-81.1: golden/anti-корпус rule-пака в формате spec/corpus/labeled.jsonl
 * (та же схема кейсов: text/section/expect + опциональные поля сборки документа).
 */
export interface PackCase {
  id?: string;
  text?: string;
  section?: string | null;
  expect?: string | string[] | null;
  acceptance?: string;
  noTriad?: boolean;
  status?: string;
  supersedes?: string;
  fm?: Record<string, unknown>;
  type?: string;
  idOverride?: string;
  document?: string;
  documents?: string[];
  [key: string]: unknown;
}

export interface PackRuleStats {
  ruleId: string;
  tp: number;
  fp: number;
  fn: number;
  precision: number | null;
  recall: number | null;
}

export interface PackEvalResult {
  cases: number;
  ruleIds: string[];
  perRule: PackRuleStats[];
  tp: number;
  fp: number;
  fn: number;
  precision: number;
  recall: number;
  /** Кейсы с расхождениями (для текстового отчёта и отладки пака). */
  misses: {
    id: string;
    expected: string[];
    predicted: string[];
    missing: string[];
    unexpected: string[];
  }[];
}

/** Путь корпуса по умолчанию: `packs/demo.json` → `packs/demo.labeled.jsonl`. */
export function defaultCorpusPath(packPath: string): string {
  return `${packPath.replace(/\.json$/i, '')}.labeled.jsonl`;
}

export function loadPackCases(path: string): PackCase[] {
  const raw = readFileSync(path, 'utf8');
  return raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, i) => {
      try {
        return JSON.parse(l) as PackCase;
      } catch (err) {
        throw new Error(
          `Некорректный JSONL в корпусе пака ${path}, строка ${i + 1}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    });
}

function expectedSet(item: PackCase): Set<string> {
  if (item.expect === null || item.expect === undefined) return new Set();
  return new Set(Array.isArray(item.expect) ? item.expect : [item.expect]);
}

/** Та же сборка документа, что в scripts/corpus-eval.mjs (совместимость корпусов). */
function docFor(item: PackCase): string {
  const section = item.section ? `\n\n## ${item.section}\n` : '\n';
  const status = item.status ?? 'draft';
  const fmExtra = `${item.supersedes ? `supersedes: ${item.supersedes}\n` : ''}${
    item.fm
      ? `${Object.entries(item.fm)
          .map(([k, v]) => `${k}: ${String(v)}\n`)
          .join('')}`
      : ''
  }`;
  const triad =
    item.noTriad === true ? '' : 'Как пользователь, я хочу действие, чтобы была польза.\n\n';
  const ac = item.acceptance ?? '- AC1: Отвечает за 2 секунды.';
  return `---\nid: ${item.idOverride ?? 'US-900'}\ntype: ${item.type ?? 'user-story'}\ntitle: T\nstatus: ${status}\n${fmExtra}---\n\n# T\n\n${triad}${section}\n${item.text ?? ''}\n\n## Критерии приёмки\n\n${ac}\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
}

function inputsFor(item: PackCase): { path: string; source: string }[] {
  if (Array.isArray(item.documents)) {
    return item.documents.map((source, i) => ({ path: `case${i + 1}.md`, source }));
  }
  return [
    {
      path: 'case.md',
      source: typeof item.document === 'string' ? item.document : docFor(item),
    },
  ];
}

/**
 * Прогоняет корпус через правила пака (поверх DEFAULT_CONFIG) и считает TP/FP/FN
 * только по ID правил пака. Детерминированно, без сети.
 */
export function evaluatePackCorpus(rules: CustomRuleConfig[], cases: PackCase[]): PackEvalResult {
  const ruleIds = rules.map((r) => r.id);
  const ruleSet = new Set(ruleIds);
  const config = structuredClone(DEFAULT_CONFIG);
  config.customRules = rules;

  const stats = new Map<string, PackRuleStats>();
  for (const id of ruleIds) {
    stats.set(id, { ruleId: id, tp: 0, fp: 0, fn: 0, precision: null, recall: null });
  }
  const misses: PackEvalResult['misses'] = [];
  let tp = 0;
  let fp = 0;
  let fn = 0;

  cases.forEach((item, idx) => {
    const report = runStructural(inputsFor(item), config);
    const predicted = new Set(
      (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId).filter((id) => ruleSet.has(id)),
    );
    const expected = expectedSet(item);
    for (const id of ruleIds) {
      const s = stats.get(id);
      if (!s) continue;
      const isPred = predicted.has(id);
      const isExp = expected.has(id);
      if (isPred && isExp) {
        s.tp++;
        tp++;
      } else if (isPred && !isExp) {
        s.fp++;
        fp++;
      } else if (!isPred && isExp) {
        s.fn++;
        fn++;
      }
    }
    const missing = [...expected].filter((id) => !predicted.has(id));
    const unexpected = [...predicted].filter((id) => !expected.has(id));
    if (missing.length > 0 || unexpected.length > 0) {
      misses.push({
        id: item.id ?? `case-${idx + 1}`,
        expected: [...expected],
        predicted: [...predicted],
        missing,
        unexpected,
      });
    }
  });

  const perRule = [...stats.values()].map((s) => ({
    ...s,
    precision: s.tp + s.fp === 0 ? null : s.tp / (s.tp + s.fp),
    recall: s.tp + s.fn === 0 ? null : s.tp / (s.tp + s.fn),
  }));
  return {
    cases: cases.length,
    ruleIds,
    perRule,
    tp,
    fp,
    fn,
    precision: tp + fp === 0 ? 1 : tp / (tp + fp),
    recall: tp + fn === 0 ? 1 : tp / (tp + fn),
    misses,
  };
}

/** F-81.1: скаффолд пака для `packs new`. */
export function buildPackScaffold(name: string): {
  name: string;
  version: string;
  rules: CustomRuleConfig[];
} {
  return {
    name,
    version: '0.1.0',
    rules: [
      {
        id: 'SA-CUS-001',
        title: 'Запрещённое слово TODO в требованиях',
        kind: 'pattern',
        pattern: 'TODO',
        message: 'Найдено запрещённое слово: {match}',
        severity: 'warn',
      },
    ],
  };
}

/** Минимальный golden/anti-корпус для скаффолдного правила. */
export function buildCorpusScaffold(): PackCase[] {
  return [
    {
      id: 'POS-1',
      text: 'В тексте требования осталась пометка TODO: уточнить позже.',
      section: 'Формулировка',
      expect: 'SA-CUS-001',
    },
    {
      id: 'NEG-1',
      text: 'Система должна обрабатывать заявку не позднее чем за 2 секунды.',
      section: 'Формулировка',
      expect: null,
    },
  ];
}
