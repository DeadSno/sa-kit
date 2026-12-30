import type { RequirementGraph } from '../graph/index.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-48: volatility/churn требований из git-истории файлов и defect-метрики
 * по графу. Git-вызовы инжектируются вызывающей стороной (CLI), ядро работает
 * с разобранными данными — детерминированно и тестируемо.
 */

export interface GitCommitRef {
  hash: string;
  /** YYYY-MM-DD */
  date: string;
  subject: string;
}

export interface RequirementVolatility {
  /** ID требования (или путь, если ID нет). */
  id: string;
  path: string;
  commits: number;
  firstChanged?: string;
  lastChanged?: string;
  /** Коммитов на 30 дней истории файла (span первого→последнего коммита ≥1 дня). */
  commitsPer30Days: number;
  /** Дней с последнего коммита относительно самого свежего коммита корпуса. */
  daysSinceLastChange: number | null;
}

export interface VolatilityReport {
  requirements: RequirementVolatility[];
  /** Самые нестабильные сверху вниз. */
  mostVolatile: RequirementVolatility[];
  /** F-48.2: число дефектов на требование по графу, убывание. */
  defectHotspots: { id: string; defects: number; defectIds: string[] }[];
  totalCommits: number;
}

const DAY_MS = 86_400_000;

function parseDay(date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

/** Разбор `git log --pretty=format:%h%x09%ad%x09%s --date=short`. */
export function parseGitLogLines(text: string): GitCommitRef[] {
  const out: GitCommitRef[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [hash, date, ...rest] = line.split('\t');
    if (!hash || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    out.push({ hash, date, subject: rest.join('\t') });
  }
  return out;
}

/**
 * F-48.1: volatility по файлам документов: коммиты файла приписываются
 * объявленным ID документа (история файла — прокси истории требований;
 * переименование ID внутри файла не отслеживается — ограничение задокументировано).
 */
export function computeVolatility(
  docs: ParsedDocument[],
  commitsByPath: ReadonlyMap<string, GitCommitRef[]>,
): VolatilityReport {
  const allDates: number[] = [];
  for (const commits of commitsByPath.values()) {
    for (const c of commits) {
      const t = parseDay(c.date);
      if (Number.isFinite(t)) allDates.push(t);
    }
  }
  const freshest = allDates.length > 0 ? Math.max(...allDates) : null;
  const requirements: RequirementVolatility[] = [];
  let totalCommits = 0;
  const seen = new Set<string>();
  for (const doc of docs) {
    const pathKey = doc.path.split('#')[0] ?? doc.path;
    if (seen.has(`${pathKey}|${doc.frontmatter?.id ?? ''}`)) continue;
    seen.add(`${pathKey}|${doc.frontmatter?.id ?? ''}`);
    const commits = commitsByPath.get(pathKey) ?? [];
    totalCommits += commits.length;
    const dates = commits
      .map((c) => c.date)
      .filter((d) => Number.isFinite(parseDay(d)))
      .sort();
    const first = dates[0];
    const last = dates[dates.length - 1];
    const spanDays =
      first && last ? Math.max(1, Math.round((parseDay(last) - parseDay(first)) / DAY_MS)) : 1;
    requirements.push({
      id: doc.frontmatter?.id ? String(doc.frontmatter.id) : pathKey,
      path: pathKey,
      commits: commits.length,
      ...(first ? { firstChanged: first } : {}),
      ...(last ? { lastChanged: last } : {}),
      commitsPer30Days: Math.round((commits.length / spanDays) * 30 * 100) / 100,
      daysSinceLastChange:
        last && freshest !== null ? Math.round((freshest - parseDay(last)) / DAY_MS) : null,
    });
  }
  const mostVolatile = [...requirements].sort(
    (a, b) => b.commits - a.commits || a.id.localeCompare(b.id),
  );
  return {
    requirements: requirements.sort((a, b) => a.id.localeCompare(b.id)),
    mostVolatile,
    defectHotspots: defectCountsByRequirement(null),
    totalCommits,
  };
}

/**
 * F-48.2: дефекты на требование по графу — рёбра от дефектных узлов
 * (kind=defect) к требованиям; без графа — пустой список (заполняется вызывающим).
 */
export function defectCountsByRequirement(
  graph: RequirementGraph | null,
): VolatilityReport['defectHotspots'] {
  if (!graph) return [];
  const defectNodes = new Set(graph.nodes.filter((n) => n.kind === 'defect').map((n) => n.id));
  const byRequirement = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (!defectNodes.has(edge.from)) continue;
    const set = byRequirement.get(edge.to) ?? new Set<string>();
    set.add(edge.from);
    byRequirement.set(edge.to, set);
  }
  return [...byRequirement.entries()]
    .map(([id, defectIds]) => ({ id, defects: defectIds.size, defectIds: [...defectIds].sort() }))
    .sort((a, b) => b.defects - a.defects || a.id.localeCompare(b.id));
}

/** Полный отчёт: volatility + defect hotspots поверх графа. */
export function buildVolatilityReport(
  docs: ParsedDocument[],
  commitsByPath: ReadonlyMap<string, GitCommitRef[]>,
  graph: RequirementGraph | null,
): VolatilityReport {
  const report = computeVolatility(docs, commitsByPath);
  return { ...report, defectHotspots: defectCountsByRequirement(graph) };
}
