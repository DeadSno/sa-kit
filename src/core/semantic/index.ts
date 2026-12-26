import { spawn } from 'node:child_process';
import { z } from 'zod';
import { type FileCache, semanticCacheKey } from '../cache/index.js';
import { positionAtSourceIndex } from '../parser/index.js';
import type { Diagnostic, SemanticFinding, Severity } from '../types/index.js';
import { buildSemanticPrompt, PROMPTS_VERSION } from './prompts.js';

export {
  BATCH_FINDINGS_JSON_SCHEMA,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  FINDINGS_JSON_SCHEMA,
  PROMPTS_VERSION,
  SEMANTIC_RULES,
} from './prompts.js';

const FindingSchema = z.object({
  ruleId: z.string().regex(/^SA-SEM-\d{3}$/),
  severity: z.enum(['error', 'warn', 'info']),
  message: z.string().min(1),
  evidenceQuote: z.string().min(1),
  replacement: z.string().optional(),
});

export interface ValidateResult {
  findings: SemanticFinding[];
  dropped: number;
}

/**
 * Валидирует находки от LLM (любой моды): схема Zod, цитата обязана встречаться
 * в документе, severity по умолчанию ограничивается warn (ADR-8).
 */
export function validateFindings(
  raw: unknown,
  sourceText: string,
  opts: { allowErrorSeverity?: boolean } = {},
): ValidateResult {
  const arr: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { findings?: unknown }).findings)
      ? (raw as { findings: unknown[] }).findings
      : [];
  const findings: SemanticFinding[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const item of arr) {
    const parsed = FindingSchema.safeParse(item);
    if (!parsed.success) {
      dropped++;
      continue;
    }
    const f = parsed.data;
    if (!sourceText.includes(f.evidenceQuote)) {
      dropped++;
      continue;
    }
    const key = `${f.ruleId}|${f.evidenceQuote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const severity: Severity =
      f.severity === 'error' && !opts.allowErrorSeverity ? 'warn' : f.severity;
    findings.push({
      ruleId: f.ruleId,
      severity,
      message: f.message,
      evidenceQuote: f.evidenceQuote,
      ...(f.replacement ? { replacement: f.replacement } : {}),
    });
  }
  return { findings, dropped };
}

export function diagnosticsFromFindings(
  findings: SemanticFinding[],
  sourceText: string,
): Diagnostic[] {
  return findings.map((f) => {
    const idx = sourceText.indexOf(f.evidenceQuote);
    const pos = idx >= 0 ? positionAtSourceIndex(sourceText, idx) : { line: 1, column: 1 };
    const endPos = idx >= 0 ? positionAtSourceIndex(sourceText, idx + f.evidenceQuote.length) : pos;
    return {
      ruleId: f.ruleId,
      severity: f.severity,
      message: f.message,
      range: { start: pos, end: endPos },
      source: 'semantic' as const,
      ...(f.replacement ? { suggestion: f.replacement } : {}),
    };
  });
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // не падаем: ищем fenced-блок или первый {..} / [..]
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]) as unknown;
    } catch {
      /* fallthrough */
    }
  }
  const start = Math.min(...[trimmed.indexOf('{'), trimmed.indexOf('[')].filter((i) => i >= 0));
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (start >= 0 && end > start) {
    return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
  }
  throw new Error('Не удалось извлечь JSON из ответа модели');
}

export interface SemanticProvider {
  name: string;
  model: string;
  assessRaw: (prompt: string) => Promise<unknown>;
}

export interface DirectOptions {
  provider: 'openai-compatible' | 'anthropic';
  baseUrl?: string;
  model: string;
  apiKey?: string;
  timeoutMs: number;
  privacy: 'local-only' | 'standard';
}

/** Разрешённые loopback-хосты при privacy=local-only (userinfo/произвольные 127.x не допускаются). */
const LOCAL_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export function assertEgressAllowed(baseUrl: string, privacy: string): void {
  if (privacy !== 'local-only') return;
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`Некорректный baseUrl: ${baseUrl}`);
  }
  if (url.username || url.password) {
    throw new Error('privacy=local-only запрещает userinfo в baseUrl');
  }
  const host = url.hostname;
  if (!LOCAL_LOOPBACK_HOSTS.has(host)) {
    throw new Error(
      `privacy=local-only запрещает внешний провайдер ${host}. Используйте локальную модель (Ollama), режим host через MCP или privacy=standard.`,
    );
  }
}

async function fetchJson(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  privacy: 'local-only' | 'standard',
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // local-only: не допускаем редиректы на внешний host (fetch по умолчанию идёт за 3xx).
    const res = await fetch(url, {
      ...init,
      redirect: privacy === 'local-only' ? 'error' : 'follow',
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`Провайдер вернул ${res.status}: ${text.slice(0, 500)}`);
    return JSON.parse(text) as unknown;
  } finally {
    clearTimeout(timer);
  }
}

/** OpenAI-совместимые API: OpenAI, DeepSeek, OpenRouter, Azure, Ollama (localhost). */
export function createOpenAiCompatibleProvider(opts: DirectOptions): SemanticProvider {
  const base = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  assertEgressAllowed(base, opts.privacy);
  return {
    name: `openai-compatible:${base}`,
    model: opts.model,
    async assessRaw(prompt: string): Promise<unknown> {
      const body = await fetchJson(
        `${base}/chat/completions`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}),
          },
          body: JSON.stringify({
            model: opts.model,
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [
              {
                role: 'system',
                content: 'Ты ревьюер требований. Отвечай только JSON по заданной схеме.',
              },
              { role: 'user', content: prompt },
            ],
          }),
        },
        opts.timeoutMs,
        opts.privacy,
      );
      const content = (body as { choices?: { message?: { content?: string } }[] }).choices?.[0]
        ?.message?.content;
      if (typeof content !== 'string') throw new Error('Провайдер не вернул content в ответе');
      return extractJson(content);
    },
  };
}

export function createAnthropicProvider(opts: DirectOptions): SemanticProvider {
  const base = (opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');
  assertEgressAllowed(base, opts.privacy);
  const apiKey = opts.apiKey;
  if (!apiKey) throw new Error('Для Anthropic нужен API-ключ (env SA_KIT_LLM_API_KEY)');
  return {
    name: `anthropic:${base}`,
    model: opts.model,
    async assessRaw(prompt: string): Promise<unknown> {
      const body = await fetchJson(
        `${base}/v1/messages`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model: opts.model,
            max_tokens: 4096,
            system: 'Ты ревьюер требований. Отвечай только JSON по заданной схеме.',
            messages: [{ role: 'user', content: prompt }],
          }),
        },
        opts.timeoutMs,
        opts.privacy,
      );
      const blocks = (body as { content?: { type?: string; text?: string }[] }).content ?? [];
      const text = blocks
        .filter((b) => b.type === 'text')
        .map((b) => b.text ?? '')
        .join('');
      if (!text) throw new Error('Anthropic не вернул текстовый блок');
      return extractJson(text);
    },
  };
}

export interface AgentOptions {
  command: string;
  args: string[];
  timeoutMs: number;
  cwd?: string;
}

/** CLI-агент (opencode run, claude -p и т.п.): промпт в stdin, JSON в stdout. */
export function createAgentProvider(opts: AgentOptions): SemanticProvider {
  return {
    name: `agent:${opts.command}`,
    model: opts.command,
    assessRaw: (prompt: string) =>
      new Promise<unknown>((resolvePromise, rejectPromise) => {
        const child = spawn(opts.command, opts.args, { cwd: opts.cwd, shell: false });
        let stdout = '';
        let stderr = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          rejectPromise(new Error(`Agent ${opts.command} превысил timeout ${opts.timeoutMs}ms`));
        }, opts.timeoutMs);
        child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
        child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
        child.on('error', (err) => {
          clearTimeout(timer);
          rejectPromise(err);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (code !== 0) {
            rejectPromise(
              new Error(
                `Agent ${opts.command} завершился с кодом ${code}: ${stderr.slice(0, 500)}`,
              ),
            );
            return;
          }
          try {
            resolvePromise(extractJson(stdout));
          } catch (err) {
            rejectPromise(err instanceof Error ? err : new Error(String(err)));
          }
        });
        child.stdin.on('error', (err) => {
          clearTimeout(timer);
          rejectPromise(
            new Error(
              `Agent ${opts.command}: ошибка записи в stdin (${err instanceof Error ? err.message : String(err)})`,
            ),
          );
        });
        child.stdin.write(prompt);
        child.stdin.end();
      }),
  };
}

export interface AssessOptions {
  cache?: FileCache;
  allowErrorSeverity?: boolean;
}

export async function assessDocument(
  provider: SemanticProvider,
  doc: { id?: string | null; path: string; source: string },
  opts: AssessOptions = {},
): Promise<ValidateResult> {
  const prompt = buildSemanticPrompt(doc);
  const cache = opts.cache;
  const key = cache
    ? semanticCacheKey({
        provider: provider.name,
        model: provider.model,
        promptVersion: PROMPTS_VERSION,
        content: doc.source,
      })
    : null;
  if (cache && key) {
    const hit = cache.get(key);
    if (hit) {
      try {
        return validateFindings(JSON.parse(hit) as unknown, doc.source, opts);
      } catch {
        // Битый файл кэша считаем промахом: ниже перезапишем валидным ответом.
      }
    }
  }
  const raw = await provider.assessRaw(prompt);
  if (cache && key) cache.set(key, JSON.stringify(raw));
  return validateFindings(raw, doc.source, opts);
}
