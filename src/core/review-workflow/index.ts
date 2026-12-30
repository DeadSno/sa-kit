import type { Report } from '../types/index.js';

/**
 * F-51.2: review workflow — multi-reviewer комментарии в Markdown, статусная
 * машина approval поверх history-approved, проверки DoR/DoD.
 * Формат комментария: `- [APPROVE|CHANGES|BLOCK] @reviewer: текст`
 * либо HTML-маркер `<!-- review: @reviewer [approve|changes|block] -->`.
 */

export type ReviewDecision = 'approve' | 'changes' | 'block';
export type ApprovalStatus = 'pending' | 'approved' | 'changes-requested' | 'blocked';

export interface ReviewComment {
  reviewer: string;
  decision: ReviewDecision;
  text: string;
  line?: number;
}

const DECISION_MAP: Record<string, ReviewDecision> = {
  approve: 'approve',
  approved: 'approve',
  yes: 'approve',
  changes: 'changes',
  'changes-requested': 'changes',
  block: 'block',
  blocked: 'block',
  'request-changes': 'changes',
};

/** Разбор markdown-комментариев ревьюеров (детерминированно, без LLM). */
export function parseReviewComments(markdown: string): ReviewComment[] {
  const out: ReviewComment[] = [];
  const lines = markdown.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const html =
      /<!--\s*review:\s*@?([A-Za-z0-9_.-]+)\s*\[?(approve|approved|changes|changes-requested|request-changes|block|blocked)\]?\s*-->/i.exec(
        raw,
      );
    if (html?.[1] && html[2]) {
      out.push({
        reviewer: html[1],
        decision: DECISION_MAP[html[2].toLowerCase()] ?? 'changes',
        text: '',
        line: idx + 1,
      });
      return;
    }
    const bullet =
      /^\s*(?:[-*]|\d+\.)\s*\[(approve|approved|changes|changes-requested|request-changes|block|blocked)\]\s*@?([A-Za-z0-9_.-]+)\s*:?\s*(.*)$/i.exec(
        raw,
      );
    if (bullet?.[1] && bullet[2]) {
      out.push({
        reviewer: bullet[2],
        decision: DECISION_MAP[bullet[1].toLowerCase()] ?? 'changes',
        text: (bullet[3] ?? '').trim(),
        line: idx + 1,
      });
    }
  });
  return out;
}

export interface ApprovalState {
  status: ApprovalStatus;
  approvals: string[];
  changeRequests: string[];
  blockers: string[];
  /** Последнее решение каждого ревьюера (override при повторном комментарии). */
  byReviewer: Record<string, ReviewDecision>;
}

/** Статусная машина approval: block > changes > approve > pending. */
export function computeApprovalState(
  comments: ReviewComment[],
  requiredApprovals = 1,
): ApprovalState {
  const byReviewer: Record<string, ReviewDecision> = {};
  for (const c of comments) byReviewer[c.reviewer.toLowerCase()] = c.decision;
  const approvals = Object.entries(byReviewer)
    .filter(([, d]) => d === 'approve')
    .map(([r]) => r);
  const changeRequests = Object.entries(byReviewer)
    .filter(([, d]) => d === 'changes')
    .map(([r]) => r);
  const blockers = Object.entries(byReviewer)
    .filter(([, d]) => d === 'block')
    .map(([r]) => r);
  const status: ApprovalStatus =
    blockers.length > 0
      ? 'blocked'
      : changeRequests.length > 0
        ? 'changes-requested'
        : approvals.length >= Math.max(0, requiredApprovals)
          ? 'approved'
          : 'pending';
  return { status, approvals, changeRequests, blockers, byReviewer };
}

export interface WorkflowGates {
  /** DoR: требования готовы к приёмке в работу (нет error, есть измеримость AC и бизнес-цель). */
  definitionOfReady: boolean;
  /** DoD: требования готовы к закрытию (gate пройден, approval подтверждён). */
  definitionOfDone: boolean;
  reasons: { dor: string[]; dod: string[] };
}

/** Проверки DoR/DoD поверх отчёта lint и статуса approval. */
export function evaluateWorkflowGates(
  report: Report,
  approval: ApprovalState,
  opts: { requiredApprovals?: number; hasBusinessGoal?: boolean } = {},
): WorkflowGates {
  const dor: string[] = [];
  const dod: string[] = [];
  const required = opts.requiredApprovals ?? 1;
  if ((report.summary.errors ?? 0) > 0) {
    dor.push('есть error-диагностики');
    dod.push('есть error-диагностики');
  }
  if ((report.summary.metrics?.completeness ?? 0) < 100) {
    dor.push('completeness < 100');
  }
  const testability = report.summary.metrics?.testability;
  if (testability !== undefined && testability !== null && testability < 100) {
    dor.push('измеримость AC < 100%');
  }
  if (opts.hasBusinessGoal === false) dor.push('нет бизнес-цели/источника');
  if (report.exitCode !== 0) dod.push('lint gate не пройден (exit 1)');
  if (approval.status !== 'approved') {
    dod.push(
      `approval: ${approval.status} (нужно подтверждений: ${Math.min(approval.approvals.length, required)}/${required})`,
    );
  }
  return {
    definitionOfReady: dor.length === 0,
    definitionOfDone: dod.length === 0,
    reasons: { dor, dod },
  };
}
