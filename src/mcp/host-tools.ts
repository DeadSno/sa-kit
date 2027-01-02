import {
  buildDocumentInterviewQuestions,
  buildSemanticPrompt,
  type DraftProposal,
  diagnosticsFromFindings,
  docsOfInputs,
  extractJson,
  findQuoteOccurrences,
  mergeDiagnostics,
  parseDocument,
  runStructural,
  semanticContextForDoc,
  validateDraftProposal,
  validateFindings,
  workspaceFor,
} from '../core/index.js';
import { lintAgainstWorkspace, loadConfigCached, resolveDoc } from './tools.js';

/**
 * F-69: одношаговые host-инструменты через MCP sampling (`sampling/createMessage`)
 * и elicitation (`elicitation/create`). Транспорт инжектируется мостом `McpHostBridge`,
 * поэтому контракт проверяется юнитами с фейковым клиентом и физически через HTTP MCP.
 */

export interface SamplingParams {
  messages: { role: 'user' | 'assistant'; content: { type: 'text'; text: string } }[];
  maxTokens?: number;
}

export interface ElicitationParams {
  mode: 'form';
  message: string;
  requestedSchema: {
    type: 'object';
    properties: Record<string, { type: 'string' | 'number' | 'boolean'; title?: string }>;
    required?: string[];
  };
}

export interface McpHostBridge {
  supportsSampling: boolean;
  requestSampling: (params: SamplingParams) => Promise<unknown>;
  supportsElicitation: boolean;
  elicitInput: (params: ElicitationParams) => Promise<unknown>;
}

const SAMPLING_FALLBACK =
  'Host sampling (sampling/createMessage) недоступен: используйте двухшаговый контракт sa_semantic_start → sa_semantic_submit';
const ELICITATION_FALLBACK =
  'Host elicitation (elicitation/create) недоступен: сформулируйте ответ на вопросы из sa_lint_structural вручную';

/** Отказ клиента из-за отсутствия capability (а не ошибка самой модели/пользователя). */
function isCapabilityUnavailable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /CAPABILITY_NOT_SUPPORTED|does not support|Method not found|-32601|not supported/i.test(
    msg,
  );
}

/** Извлечь текст из CreateMessageResult.content (блоки type=text). */
export function samplingResultText(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const rawContent = (result as { content?: unknown }).content;
  const content = Array.isArray(rawContent)
    ? rawContent
    : rawContent && typeof rawContent === 'object'
      ? [rawContent]
      : [];
  return content
    .filter(
      (b): b is { type?: string; text?: string } =>
        Boolean(b) && typeof b === 'object' && (b as { type?: string }).type === 'text',
    )
    .map((b) => String(b.text ?? ''))
    .join('\n');
}

/** F-69.1: `sa_semantic_review` — один вызов через sampling + та же валидация findings. */
export async function callSemanticReview(
  host: McpHostBridge,
  args: Record<string, unknown>,
  root: string,
): Promise<Record<string, unknown>> {
  if (!host.supportsSampling) {
    return { supported: false, fallback: SAMPLING_FALLBACK };
  }
  const config = loadConfigCached(root);
  const doc = resolveDoc(root, args);
  const parsed = parseDocument(doc.path, doc.source, {
    fieldMap: config.frontmatterFieldMap,
    prefixes: config.ids.prefixes,
  });
  const wsDocs = docsOfInputs(workspaceFor(root).listInputs(), config);
  const allDocs = wsDocs.some((d) => d.path === parsed.path) ? wsDocs : [...wsDocs, parsed];
  const context = semanticContextForDoc(parsed, allDocs, config.glossary.terms);
  const prompt = buildSemanticPrompt(
    { id: parsed.frontmatter?.id ?? null, path: doc.path, source: doc.source },
    ...(context ? [{ context }] : []),
  );
  let raw: unknown;
  try {
    raw = await host.requestSampling({
      messages: [{ role: 'user', content: { type: 'text', text: prompt } }],
      maxTokens: 2000,
    });
  } catch (err) {
    if (isCapabilityUnavailable(err)) {
      return { supported: false, fallback: SAMPLING_FALLBACK };
    }
    throw err;
  }
  const validated = validateFindings(extractJson(samplingResultText(raw)), doc.source);
  const diags = diagnosticsFromFindings(validated.findings, doc.source);
  const structural = lintAgainstWorkspace(root, doc);
  const report = mergeDiagnostics(structural, doc.path, diags, config);
  return {
    supported: true,
    report,
    semantic: { accepted: validated.findings.length, dropped: validated.dropped },
    requirementId: parsed.frontmatter?.id ?? null,
  };
}

/** F-69.2: `sa_interview` — вопросы из диагностик → черновик через draft-контракт. */
export async function callInterview(
  host: McpHostBridge,
  args: Record<string, unknown>,
  root: string,
): Promise<Record<string, unknown>> {
  if (!host.supportsElicitation) {
    return { supported: false, fallback: ELICITATION_FALLBACK };
  }
  const config = loadConfigCached(root);
  const doc = resolveDoc(root, args);
  const parsed = parseDocument(doc.path, doc.source, {
    fieldMap: config.frontmatterFieldMap,
    prefixes: config.ids.prefixes,
  });
  const report = runStructural([{ path: doc.path, source: doc.source }], config);
  const questions = buildDocumentInterviewQuestions(parsed, report.files[0]?.diagnostics ?? []);
  if (questions.length === 0) {
    return {
      supported: true,
      questions: [],
      proposal: null,
      message: 'Вопросов по диагностикам нет',
    };
  }
  let accepted: unknown;
  try {
    accepted = await host.elicitInput({
      mode: 'form',
      message: `Выберите номер вопроса (1..${questions.length}) и дайте ответ для черновика`,
      requestedSchema: {
        type: 'object',
        properties: {
          question: { type: 'number', title: 'Номер вопроса' },
          answer: { type: 'string', title: 'Ответ/формулировка' },
        },
        required: ['question', 'answer'],
      },
    });
  } catch (err) {
    if (isCapabilityUnavailable(err)) {
      return { supported: false, fallback: ELICITATION_FALLBACK };
    }
    throw err;
  }
  const action =
    accepted && typeof accepted === 'object' ? (accepted as { action?: string }).action : undefined;
  if (action !== 'accept') {
    return { supported: true, questions, action: action ?? 'cancel', proposal: null };
  }
  const content =
    accepted && typeof accepted === 'object'
      ? ((accepted as { content?: Record<string, unknown> }).content ?? {})
      : {};
  const idx = Math.max(0, Math.min(questions.length - 1, Number(content.question) - 1));
  const chosen = questions[idx] ?? questions[0];
  const answer = String(content.answer ?? '').trim();
  // Для draft-контракта нужна дословная цитата из источника: ищем якорь вопроса или первую строку прозы.
  const sourceLines = doc.source.split(/\r?\n/);
  const lineQuote = chosen?.line ? (sourceLines[chosen.line - 1] ?? '').trim() : '';
  const candidates = [lineQuote, ...sourceLines.map((l) => l.trim())];
  const evidenceQuote = candidates.find(
    (c) => c && c.length >= 3 && findQuoteOccurrences(doc.source, c).length > 0,
  );
  const { proposals, dropped } = validateDraftProposal(
    { items: [{ text: answer, evidenceQuote: evidenceQuote ?? '' }] },
    doc.source,
  );
  return {
    supported: true,
    questions,
    proposal: (proposals[0] as DraftProposal | undefined) ?? null,
    dropped,
  };
}
