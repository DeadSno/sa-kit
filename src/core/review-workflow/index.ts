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
  /** F-76.1: относительный путь документа, к версии которого привязано решение. */
  targetPath?: string;
  /** F-76.1: sha256-хэш содержимого документа на момент approval (без префикса sha256:). */
  docHash?: string;
}

/** F-76.1: нормализация пути привязки к POSIX-виду относительно корня воркспейса. */
export function normalizeReviewPath(p: string): string {
  return p.replaceAll('\\', '/').replace(/^\.\//, '');
}

// Хэш в комментарии: hash=… / docHash: …, опционально в кавычках и с префиксом sha256:.
const REVIEW_HASH_RE = /(?:\bdocHash|\bhash)\s*[=:]\s*"?(?:sha256:)?([0-9a-f]{16,128})"?/i;
const REVIEW_PATH_QUOTED_RE = /(?:\bpath|\bfile)\s*[=:]\s*"([^"]+)"/i;
const REVIEW_PATH_BARE_RE = /(?:\bpath|\bfile)\s*[=:]\s*([^\s"']+)/i;
const REVIEW_BINDING_MARKER_RE = /<!--\s*sa-kit:review[\s\S]*?-->/g;

/** F-76.1: извлечь привязку к файлу/хэшу из строки комментария (маркер или голые атрибуты). */
export function extractReviewBinding(rawLine: string): { targetPath?: string; docHash?: string } {
  const binding: { targetPath?: string; docHash?: string } = {};
  const hashMatch = REVIEW_HASH_RE.exec(rawLine);
  if (hashMatch?.[1]) binding.docHash = hashMatch[1].toLowerCase();
  const pathMatch = REVIEW_PATH_QUOTED_RE.exec(rawLine) ?? REVIEW_PATH_BARE_RE.exec(rawLine);
  if (pathMatch?.[1]) binding.targetPath = normalizeReviewPath(pathMatch[1]);
  return binding;
}

/** Убрать служебный маркер привязки из текста комментария. */
function stripBindingMarker(text: string): string {
  return text.replace(REVIEW_BINDING_MARKER_RE, '').trim();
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
    // F-76.1: привязка к docHash может стоять отдельным маркером в той же строке.
    const binding = extractReviewBinding(raw);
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
        ...binding,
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
        text: stripBindingMarker((bullet[3] ?? '').trim()),
        line: idx + 1,
        ...binding,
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

/**
 * F-76.1: последний комментарий каждого ревьюера (повторное решение перекрывает старое).
 * Хэш привязки проверяется именно на актуальном решении, а не на всей истории строк.
 */
export function effectiveReviewComments(comments: ReviewComment[]): ReviewComment[] {
  const last = new Map<string, ReviewComment>();
  for (const c of comments) last.set(c.reviewer.toLowerCase(), c);
  return [...last.values()];
}

export interface StaleReviewComment extends ReviewComment {
  reason: string;
}

export interface ApprovalFreshness {
  /** Approval, построенный только по актуальным (не устаревшим) решениям. */
  approval: ApprovalState;
  /** Последнее решение каждого ревьюера. */
  effective: ReviewComment[];
  /** Решения, чей docHash совпал с текущей версией документа. */
  fresh: ReviewComment[];
  /** Решения, привязанные к другой/удалённой версии документа. */
  stale: StaleReviewComment[];
  /** Человекочитаемые пометки для CLI/JSON (содержат фразу «одобрена другая версия»). */
  notes: string[];
}

function bindingFreshnessReason(
  comment: ReviewComment,
  currentHashes: ReadonlyMap<string, string>,
): string | null {
  // Комментарий без хэша — legacy-решение без привязки к версии, всегда учитывается.
  if (!comment.docHash) return null;
  if (comment.targetPath) {
    const key = normalizeReviewPath(comment.targetPath);
    const current = currentHashes.get(key);
    if (!current) {
      return `файл ${comment.targetPath} недоступен (удалён или переименован) после решения`;
    }
    if (current !== comment.docHash) {
      return `документ ${comment.targetPath} изменён после решения (docHash не совпал)`;
    }
    return null;
  }
  // Хэш без пути: считаем свежим, если он совпадает с любым текущим документом.
  for (const hash of currentHashes.values()) {
    if (hash === comment.docHash) return null;
  }
  return 'привязанный хэш не найден среди текущих документов';
}

/**
 * F-76.1: сверка approval с текущими хэшами документов. Устаревшие решения
 * (правка после approve) исключаются из статусной машины; если одобрение было
 * единственным — статус честно становится `pending` с пометкой «одобрена другая версия».
 */
export function evaluateApprovalFreshness(
  comments: ReviewComment[],
  currentHashes: ReadonlyMap<string, string>,
  requiredApprovals = 1,
): ApprovalFreshness {
  const effective = effectiveReviewComments(comments);
  const fresh: ReviewComment[] = [];
  const stale: StaleReviewComment[] = [];
  const notes: string[] = [];
  for (const comment of effective) {
    const reason = bindingFreshnessReason(comment, currentHashes);
    if (reason === null) {
      fresh.push(comment);
      continue;
    }
    stale.push({ ...comment, reason });
    const who = `@${comment.reviewer}`;
    const where = comment.targetPath ? ` для ${comment.targetPath}` : '';
    if (comment.decision === 'approve') {
      notes.push(
        `Одобрение ${who}${where}: одобрена другая версия документа — ${reason}; решение не учитывается, approval переведён в pending до повторного review.`,
      );
    } else {
      notes.push(
        `Решение ${who} (${comment.decision})${where} относится к другой версии документа (${reason}) и не учитывается.`,
      );
    }
  }
  const approval = computeApprovalState(fresh, requiredApprovals);
  return { approval, effective, fresh, stale, notes };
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
