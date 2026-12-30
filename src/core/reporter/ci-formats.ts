import { createHash } from 'node:crypto';
import type { Report, Severity } from '../types/index.js';

/**
 * F-90.1: конвертеры отчёта в форматы CI-платформ:
 * - GitLab Code Quality (https://docs.gitlab.com/ci/testing/code_quality/#code-quality-report-format)
 * - CodeClimate issues (https://github.com/codeclimate/platform/blob/master/spec/analyzers/SPEC.md)
 * - SonarQube Generic Issue Import (https://docs.sonarsource.com/sonarqube-server/latest/analyzing-source-code/importing-external-issues/generic-issue-import-format/)
 *
 * Конвертеры чистые: локализация сообщений применяется снаружи через `translate`.
 */

export type CiFormat = 'gitlab-codequality' | 'codeclimate' | 'sonar';

interface FlatIssue {
  path: string;
  line: number;
  endLine: number;
  ruleId: string;
  message: string;
  severity: Severity;
  fingerprint: string;
}

/** Путь файла без виртуального фрагмента коллекции (`spec/a.md#FR-01` → `spec/a.md`). */
function realPath(path: string): string {
  return path.split('#')[0] ?? path;
}

function fingerprintOf(path: string, ruleId: string, message: string, line: number): string {
  return createHash('sha256').update(`${path}|${ruleId}|${line}|${message}`).digest('hex');
}

function flatten(report: Report, translate: (message: string) => string): FlatIssue[] {
  const issues: FlatIssue[] = [];
  for (const file of report.files) {
    const path = realPath(file.path);
    for (const d of file.diagnostics) {
      const line = Math.max(1, d.range.start.line);
      const endLine = Math.max(line, d.range.end.line);
      const message = translate(d.message);
      issues.push({
        path,
        line,
        endLine,
        ruleId: d.ruleId,
        message,
        severity: d.severity,
        fingerprint: fingerprintOf(path, d.ruleId, message, line),
      });
    }
  }
  return issues;
}

/** GitLab Code Quality: error→major, warn→minor, info→info. */
function gitlabSeverity(s: Severity): 'blocker' | 'critical' | 'major' | 'minor' | 'info' {
  if (s === 'error') return 'major';
  if (s === 'warn') return 'minor';
  return 'info';
}

/** SonarQube Generic Issue: error→CRITICAL, warn→MAJOR, info→INFO. */
function sonarSeverity(s: Severity): 'BLOCKER' | 'CRITICAL' | 'MAJOR' | 'MINOR' | 'INFO' {
  if (s === 'error') return 'CRITICAL';
  if (s === 'warn') return 'MAJOR';
  return 'INFO';
}

interface CodeClimateIssue {
  type: 'issue';
  check_name: string;
  description: string;
  categories: string[];
  severity: 'blocker' | 'critical' | 'major' | 'minor' | 'info';
  fingerprint: string;
  location: { path: string; lines: { begin: number; end: number } };
}

function toCodeClimate(i: FlatIssue): CodeClimateIssue {
  return {
    type: 'issue',
    check_name: i.ruleId,
    description: i.message,
    categories: ['Style'],
    severity: gitlabSeverity(i.severity),
    fingerprint: i.fingerprint,
    location: { path: i.path, lines: { begin: i.line, end: i.endLine } },
  };
}

export function formatCiReport(
  report: Report,
  format: CiFormat,
  translate: (message: string) => string = (m) => m,
): string {
  const issues = flatten(report, translate);
  if (format === 'codeclimate') {
    return JSON.stringify(issues.map(toCodeClimate), null, 2);
  }
  if (format === 'gitlab-codequality') {
    // GitLab принимает CodeClimate-совместимый массив; лишние поля (type/categories)
    // убираем для строгого соответствия схеме GitLab.
    const gitlab = issues.map((i) => {
      const cc = toCodeClimate(i);
      return {
        description: cc.description,
        check_name: cc.check_name,
        fingerprint: cc.fingerprint,
        severity: cc.severity,
        location: cc.location,
      };
    });
    return JSON.stringify(gitlab, null, 2);
  }
  // sonar
  const sonar = {
    issues: issues.map((i) => ({
      engineId: 'sa-kit',
      ruleId: i.ruleId,
      severity: sonarSeverity(i.severity),
      type: 'CODE_SMELL' as const,
      primaryLocation: {
        filePath: i.path,
        textRange: { startLine: i.line, endLine: i.endLine },
        message: i.message,
      },
    })),
  };
  return JSON.stringify(sonar, null, 2);
}
