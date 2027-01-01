import { spawn, spawnSync } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import { type FileCache, semanticCacheKey } from '../cache/index.js';
import { positionAtSourceIndex } from '../parser/index.js';
import type { Diagnostic, SemanticFinding, Severity } from '../types/index.js';
import { buildSemanticPrompt, PROMPTS_VERSION, SEMANTIC_RULES } from './prompts.js';

export {
  buildSemanticCalibration,
  type CalibrationBucket,
  type CalibrationCase,
  type CalibrationMiss,
  formatCalibrationText,
  type SemanticCalibration,
} from './calibrate.js';
export {
  buildSemanticContext,
  DEFAULT_CONTEXT_CHARS,
  DEFAULT_MAX_NEIGHBORS,
  type GlossaryTermLike,
  type SemanticContextOptions,
  semanticContextForDoc,
} from './context.js';
export {
  BATCH_FINDINGS_JSON_SCHEMA,
  buildFixPrompt,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  FINDINGS_JSON_SCHEMA,
  PROMPTS_VERSION,
  SEMANTIC_RULES,
} from './prompts.js';

/** P2-42: находки с неизвестным SA-SEM ID (вне каталога правил) отбрасываются в dropped. */
const KNOWN_SEMANTIC_RULE_IDS = new Set<string>(SEMANTIC_RULES.map((r) => r.id));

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
export interface QuoteOccurrence {
  start: number;
  end: number;
}

function normalizeWithMap(text: string): { text: string; spans: QuoteOccurrence[] } {
  let out = '';
  const spans: QuoteOccurrence[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? '';
    if (/\s/.test(ch)) {
      let j = i;
      while (j < text.length && /\s/.test(text[j] ?? '')) j++;
      out += ' ';
      spans.push({ start: i, end: j });
      i = j;
    } else {
      out += ch;
      spans.push({ start: i, end: i + 1 });
      i++;
    }
  }
  return { text: out, spans };
}

/**
 * P2-118: кэш нормализованного источника (не более 2 документов LRU) —
 * validateFindings и diagnosticsFromFindings вызывают поиск по одному и тому же
 * тексту на каждую находку, а spans занимают ~1 объект на символ.
 */
const NORMALIZED_SOURCE_CACHE_MAX = 2;
const normalizedSourceCache = new Map<string, { text: string; spans: QuoteOccurrence[] }>();

function normalizedSource(sourceText: string): { text: string; spans: QuoteOccurrence[] } {
  const hit = normalizedSourceCache.get(sourceText);
  if (hit) {
    normalizedSourceCache.delete(sourceText);
    normalizedSourceCache.set(sourceText, hit);
    return hit;
  }
  const normalized = normalizeWithMap(sourceText);
  normalizedSourceCache.set(sourceText, normalized);
  while (normalizedSourceCache.size > NORMALIZED_SOURCE_CACHE_MAX) {
    const oldest = normalizedSourceCache.keys().next().value;
    if (oldest === undefined) break;
    normalizedSourceCache.delete(oldest);
  }
  return normalized;
}

/**
 * Все вхождения цитаты в источнике: сначала точные, затем с нормализацией
 * пробелов (переносы/табы/схлопнутые пробелы) с маппингом обратно на оригинал.
 */
export function findQuoteOccurrences(sourceText: string, quote: string): QuoteOccurrence[] {
  if (!quote) return [];
  // Промпт экранирует <<< нулевой шириной символом (P1-16): цитата модели
  // может прийти в экранированном виде — приводим её к исходному тексту.
  quote = quote.replaceAll('<\u200B<<', '<<<');
  const exact: QuoteOccurrence[] = [];
  let from = 0;
  for (;;) {
    const idx = sourceText.indexOf(quote, from);
    if (idx < 0) break;
    exact.push({ start: idx, end: idx + quote.length });
    from = idx + 1;
  }
  if (exact.length > 0) return exact;
  const normalizedQuote = normalizeWithMap(quote).text.trim();
  if (!normalizedQuote) return [];
  const normalized = normalizedSource(sourceText);
  const occurrences: QuoteOccurrence[] = [];
  let pos = 0;
  for (;;) {
    const idx = normalized.text.indexOf(normalizedQuote, pos);
    if (idx < 0) break;
    const first = normalized.spans[idx];
    const last = normalized.spans[idx + normalizedQuote.length - 1];
    if (first && last) occurrences.push({ start: first.start, end: last.end });
    pos = idx + 1;
  }
  return occurrences;
}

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
    if (!KNOWN_SEMANTIC_RULE_IDS.has(f.ruleId)) {
      dropped++;
      continue;
    }
    if (findQuoteOccurrences(sourceText, f.evidenceQuote).length === 0) {
      dropped++;
      continue;
    }
    const severity: Severity =
      f.severity === 'error' && !opts.allowErrorSeverity ? 'warn' : f.severity;
    // P2-28: точные дубли (тот же текст/severity/replacement) схлопываются и
    // учитываются в dropped; разные формулировки по той же цитате сохраняются.
    const key = `${f.ruleId}|${f.evidenceQuote}|${severity}|${f.message}|${f.replacement ?? ''}`;
    if (seen.has(key)) {
      dropped++;
      continue;
    }
    seen.add(key);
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
  const claimed = new Set<string>();
  return findings.map((f) => {
    const occurrences = findQuoteOccurrences(sourceText, f.evidenceQuote);
    const occ = occurrences.find((o) => !claimed.has(`${o.start}:${o.end}`)) ?? occurrences[0];
    if (occ) claimed.add(`${occ.start}:${occ.end}`);
    const pos = occ ? positionAtSourceIndex(sourceText, occ.start) : { line: 1, column: 1 };
    const endPos = occ ? positionAtSourceIndex(sourceText, occ.end) : pos;
    return {
      ruleId: f.ruleId,
      severity: f.severity,
      message: f.message,
      range: { start: pos, end: endPos },
      source: 'semantic' as const,
      ...(f.replacement ? { suggestion: f.replacement } : {}),
      ...(f.confidence !== undefined ? { confidence: f.confidence } : {}),
    };
  });
}

/**
 * P2-119: сбалансированные срезы от каждой открывающей скобки с учётом строк
 * и экранирования. Ограничение числа стартов защищает от квадратичного перебора
 * на «болтливом» ответе модели со множеством одиночных скобок.
 */
function balancedJsonSlices(
  text: string,
  open: '{' | '[',
  close: '}' | ']',
  maxStarts = 128,
): { index: number; slice: string }[] {
  const out: { index: number; slice: string }[] = [];
  let starts = 0;
  for (let start = 0; start < text.length && starts < maxStarts; start++) {
    if (text[start] !== open) continue;
    starts++;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i] ?? '';
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
      } else if (ch === open) {
        depth++;
      } else if (ch === close) {
        depth--;
        if (depth === 0) {
          out.push({ index: start, slice: text.slice(start, i + 1) });
          break;
        }
        if (depth < 0) break;
      }
    }
  }
  return out;
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    // не падаем: ищем fenced-блок или первый валидный сбалансированный JSON
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence?.[1]) {
    try {
      return JSON.parse(fence[1]) as unknown;
    } catch {
      /* fallthrough */
    }
  }
  const candidates = [
    ...balancedJsonSlices(trimmed, '{', '}'),
    ...balancedJsonSlices(trimmed, '[', ']'),
  ].sort((a, b) => a.index - b.index || b.slice.length - a.slice.length);
  let lastErr: unknown;
  for (const { slice } of candidates) {
    try {
      return JSON.parse(slice) as unknown;
    } catch (err) {
      lastErr = err;
    }
  }
  // fallback на прежний срез для совместимости с нестандартными ответами
  const start = Math.min(...[trimmed.indexOf('{'), trimmed.indexOf('[')].filter((i) => i >= 0));
  const end = Math.max(trimmed.lastIndexOf('}'), trimmed.lastIndexOf(']'));
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(trimmed.slice(start, end + 1)) as unknown;
    } catch (err) {
      lastErr = err;
    }
  }
  throw new Error(
    `Не удалось извлечь JSON из ответа модели: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`,
  );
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

/** Loopback-хост по тому же allowlist, что и egress-контур (P1-32: HTTP MCP). */
export function isLoopbackHost(host: string): boolean {
  return LOCAL_LOOPBACK_HOSTS.has(host.toLowerCase());
}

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

/**
 * Единый egress-контур для внешних HTTP-вызовов (семантика и трекеры, P0-16):
 * privacy=local-only допускает только loopback, редиректы запрещены,
 * ответ ограничен по размеру и времени.
 */
export function assertTrackerUrl(baseUrl: string, privacy: string): void {
  assertEgressAllowed(baseUrl, privacy);
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new Error(`Некорректный baseUrl: ${baseUrl}`);
  }
  if (url.username || url.password) throw new Error('baseUrl не должен содержать userinfo');
  // P0-19: API-ключ уходит заголовком — внешний хост только по https, http только loopback;
  // прочие схемы (ftp:, ws: и т.п.) отклоняем даже для loopback.
  const isLoopback = LOCAL_LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol === 'https:') return;
  if (url.protocol === 'http:' && isLoopback) return;
  throw new Error(
    isLoopback
      ? `Неподдерживаемая схема baseUrl (разрешены https и http для loopback): ${baseUrl}`
      : `Внешний baseUrl разрешён только по https: ${baseUrl}`,
  );
}

export interface GuardedRetryOptions {
  /** Максимум повторов при 429/5xx для безопасных методов (по умолчанию 2). */
  maxRetries?: number;
  /** База экспоненциальной задержки при отсутствии Retry-After (по умолчанию 500 мс). */
  retryBaseMs?: number;
}

/**
 * F-35.1: rate-limit/retry-политика для трекеров: повторяем только безопасные
 * методы (GET/HEAD) при 429 и 5xx, соблюдая Retry-After (кап 10 с); мутирующие
 * запросы (POST/PUT/PATCH/DELETE) не повторяем, чтобы не дублировать записи.
 */
export function shouldRetryTracker(
  status: number,
  method: string | undefined,
  attempt: number,
  maxRetries = MAX_RETRIES,
): boolean {
  const safe = (method ?? 'GET').toUpperCase();
  if (safe !== 'GET' && safe !== 'HEAD') return false;
  if (attempt >= maxRetries) return false;
  return status === 429 || status >= 500;
}

interface OidcTokenCache {
  token: string;
  expiresAt: number;
  url: string;
}
let oidcCache: OidcTokenCache | undefined;

/**
 * F-35.1: OIDC client_credentials через тот же egress-контур (privacy, https/loopback,
 * без редиректов, таймаут, лимит размера). Кэш до истечения expires_in (минус 30 с).
 * Переменные: SA_KIT_OIDC_TOKEN_URL, SA_KIT_OIDC_CLIENT_ID, SA_KIT_OIDC_CLIENT_SECRET,
 * опционально SA_KIT_OIDC_SCOPE; готовый токен — SA_KIT_OIDC_TOKEN.
 */
export function oidcConfigured(): boolean {
  return Boolean(
    process.env.SA_KIT_OIDC_TOKEN ||
      (process.env.SA_KIT_OIDC_TOKEN_URL &&
        process.env.SA_KIT_OIDC_CLIENT_ID &&
        process.env.SA_KIT_OIDC_CLIENT_SECRET),
  );
}

export function clearOidcTokenCache(): void {
  oidcCache = undefined;
}

export async function fetchOidcAccessToken(privacy: string, timeoutMs = 15_000): Promise<string> {
  const staticToken = process.env.SA_KIT_OIDC_TOKEN?.trim();
  if (staticToken) return staticToken;
  const tokenUrl = process.env.SA_KIT_OIDC_TOKEN_URL?.trim() ?? '';
  const clientId = process.env.SA_KIT_OIDC_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.SA_KIT_OIDC_CLIENT_SECRET?.trim() ?? '';
  if (!tokenUrl || !clientId || !clientSecret) {
    throw new Error(
      'OIDC требует SA_KIT_OIDC_TOKEN_URL, SA_KIT_OIDC_CLIENT_ID, SA_KIT_OIDC_CLIENT_SECRET',
    );
  }
  assertTrackerUrl(tokenUrl, privacy);
  const now = Date.now();
  if (oidcCache && oidcCache.url === tokenUrl && oidcCache.expiresAt > now) {
    return oidcCache.token;
  }
  const body = new URLSearchParams({ grant_type: 'client_credentials' });
  if (process.env.SA_KIT_OIDC_SCOPE?.trim())
    body.set('scope', process.env.SA_KIT_OIDC_SCOPE.trim());
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'content-type': 'application/x-www-form-urlencoded',
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: body.toString(),
    });
    const text = await readTextWithLimit(res, MAX_RESPONSE_BYTES);
    if (!res.ok) {
      throw new Error(`OIDC token endpoint: ${res.status} ${text.slice(0, 200)}`);
    }
    const parsed = JSON.parse(text) as { access_token?: string; expires_in?: number };
    if (typeof parsed.access_token !== 'string' || !parsed.access_token.trim()) {
      throw new Error('OIDC token endpoint не вернул access_token');
    }
    const expiresIn = typeof parsed.expires_in === 'number' ? parsed.expires_in : 3600;
    oidcCache = {
      token: parsed.access_token,
      url: tokenUrl,
      expiresAt: now + Math.max(60, expiresIn - 30) * 1000,
    };
    return parsed.access_token;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJsonGuarded(
  baseUrl: string,
  path: string,
  init: RequestInit,
  privacy: string,
  timeoutMs = 15_000,
  retryOpts: GuardedRetryOptions = {},
): Promise<unknown> {
  assertTrackerUrl(baseUrl, privacy);
  const maxRetries = retryOpts.maxRetries ?? MAX_RETRIES;
  const baseDelay = retryOpts.retryBaseMs ?? 500;
  let attempt = 0;
  for (;;) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let retryAfter: string | null = null;
    let status = 0;
    let bodyText = '';
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
      status = res.status;
      retryAfter = res.headers.get('retry-after');
      bodyText = await readTextWithLimit(res, MAX_RESPONSE_BYTES);
      if (res.ok) {
        return bodyText ? (JSON.parse(bodyText) as unknown) : null;
      }
    } finally {
      clearTimeout(timer);
    }
    if (!shouldRetryTracker(status, init.method, attempt, maxRetries)) {
      throw new Error(
        `Трекер ${init.method ?? 'GET'} ${path}: ${status} ${bodyText.slice(0, 200)}`,
      );
    }
    const delay =
      retryAfter !== null && retryAfter.trim() !== ''
        ? retryDelayMs(retryAfter, attempt)
        : Math.min(baseDelay * 2 ** attempt, 4000);
    await sleep(delay);
    attempt++;
  }
}

const MAX_RESPONSE_BYTES = 2_000_000;
const MAX_RETRIES = 2;

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

/** P2-14.3: пустой/пробельный Retry-After — как отсутствие заголовка (backoff по умолчанию). */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  if (retryAfter !== null && retryAfter.trim() !== '') {
    const trimmed = retryAfter.trim();
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000);
    const date = Date.parse(trimmed);
    if (!Number.isNaN(date)) return Math.min(Math.max(0, date - Date.now()), 10_000);
  }
  return Math.min(500 * 2 ** attempt, 4000);
}

async function readTextWithLimit(res: Response, maxBytes: number): Promise<string> {
  const len = Number(res.headers.get('content-length'));
  if (Number.isFinite(len) && len > maxBytes) {
    throw new Error(`Ответ провайдера превысил лимит ${maxBytes} байт`);
  }
  const reader = res.body?.getReader();
  if (!reader) return res.text();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value?.byteLength ?? 0;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Ответ провайдера превысил лимит ${maxBytes} байт`);
      }
      if (value) chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new TextDecoder('utf-8').decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
}

async function fetchJson(url: string, init: RequestInit, timeoutMs: number): Promise<unknown> {
  let lastError: Error | undefined;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      // P2-42: редиректы не следуем ни в одном режиме privacy — fetch по умолчанию
      // идёт за 3xx и мог унести заголовки с API-ключом на чужой хост.
      const res = await fetch(url, {
        ...init,
        redirect: 'error',
        signal: controller.signal,
      });
      const text = await readTextWithLimit(res, MAX_RESPONSE_BYTES);
      if (!res.ok) {
        const error = new Error(`Провайдер вернул ${res.status}: ${text.slice(0, 500)}`);
        if ((res.status === 429 || res.status >= 500) && attempt < MAX_RETRIES) {
          lastError = error;
          await sleep(retryDelayMs(res.headers.get('retry-after'), attempt));
          continue;
        }
        throw error;
      }
      return JSON.parse(text) as unknown;
    } catch (err) {
      if (err instanceof Error && err.message.includes('превысил лимит')) throw err;
      if (attempt < MAX_RETRIES && err instanceof Error && err.name === 'AbortError') {
        lastError = err;
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError ?? new Error('Провайдер не ответил после повторов');
}

/** OpenAI-совместимые API: OpenAI, DeepSeek, OpenRouter, Azure, Ollama (localhost). */
export function createOpenAiCompatibleProvider(opts: DirectOptions): SemanticProvider {
  const base = (opts.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  assertTrackerUrl(base, opts.privacy);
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
  assertTrackerUrl(base, opts.privacy);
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
  /** Сколько байт хвоста stderr хранить для сообщения об ошибке (P2-14.4). */
  stderrLimitBytes?: number;
}

const AGENT_STDERR_LIMIT = 16_000;

/** Убийство процесса агента и всего его дерева (P2-14.4): на Windows — taskkill /T /F. */
function killProcessTree(child: {
  pid?: number;
  kill: (signal?: NodeJS.Signals) => boolean;
}): void {
  if (process.platform === 'win32' && typeof child.pid === 'number') {
    try {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // taskkill недоступен — пробуем обычный kill ниже
    }
  }
  try {
    child.kill('SIGKILL');
  } catch {
    // процесс уже завершился
  }
}

/** CLI-агент (opencode run, claude -p и т.п.): промпт в stdin, JSON в stdout. */
export function createAgentProvider(opts: AgentOptions): SemanticProvider {
  const stderrLimit = opts.stderrLimitBytes ?? AGENT_STDERR_LIMIT;
  return {
    // Ключ кэша включает аргументы команды (P2-14.4): смена --agent-arg не отдаёт чужие находки.
    name: `agent:${opts.command} ${opts.args.join(' ')}`.trim(),
    model: `${opts.command} ${opts.args.join(' ')}`.trim(),
    assessRaw: (prompt: string) =>
      new Promise<unknown>((resolvePromise, rejectPromise) => {
        const child = spawn(opts.command, opts.args, { cwd: opts.cwd, shell: false });
        // P2-42: декодируем потоково — chunk.toString('utf8') по частям ломал
        // многобайтные символы (кириллица) на границах чанков.
        const stdoutDecoder = new StringDecoder('utf8');
        const stderrDecoder = new StringDecoder('utf8');
        let stdout = '';
        let stderrTail = '';
        let stdoutBytes = 0;
        let settled = false;
        const fail = (err: Error): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          rejectPromise(err);
        };
        const timer = setTimeout(() => {
          killProcessTree(child);
          fail(new Error(`Agent ${opts.command} превысил timeout ${opts.timeoutMs}ms`));
        }, opts.timeoutMs);
        child.stdout.on('data', (chunk: Buffer) => {
          stdoutBytes += chunk.byteLength;
          if (stdoutBytes > MAX_RESPONSE_BYTES) {
            killProcessTree(child);
            fail(
              new Error(`Agent ${opts.command}: stdout превысил лимит ${MAX_RESPONSE_BYTES} байт`),
            );
            return;
          }
          stdout += stdoutDecoder.write(chunk);
        });
        child.stderr.on('data', (chunk: Buffer) => {
          stderrTail += stderrDecoder.write(chunk);
          if (stderrTail.length > stderrLimit) stderrTail = stderrTail.slice(-stderrLimit);
        });
        child.on('error', (err) => {
          fail(err);
        });
        child.on('close', (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          stdout += stdoutDecoder.end();
          stderrTail += stderrDecoder.end();
          if (code !== 0) {
            fail(
              new Error(
                `Agent ${opts.command} завершился с кодом ${code}: ${stderrTail.slice(-500)}`,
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
          fail(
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

/**
 * Цепочка «редактор → хост-модель → диагностики» (F-08.3): промпт строится ядром,
 * транспорт (VS Code LM, MCP-хост) передаётся вызывающим кодом.
 */
export async function reviewWithHostModel(
  doc: { id?: string | null; path: string; source: string },
  sendPrompt: (prompt: string) => Promise<string>,
  opts: { context?: string } = {},
): Promise<{ diagnostics: Diagnostic[]; accepted: number; dropped: number }> {
  const prompt = buildSemanticPrompt(doc, opts.context ? { context: opts.context } : {});
  const text = await sendPrompt(prompt);
  const validated = validateFindings(extractJson(text), doc.source);
  return {
    diagnostics: diagnosticsFromFindings(validated.findings, doc.source),
    accepted: validated.findings.length,
    dropped: validated.dropped,
  };
}

export interface AssessOptions {
  cache?: FileCache;
  allowErrorSeverity?: boolean;
  /** F-68.1: opt-in число независимых прогонов (2|3); при 1 поведение прежнее. */
  samples?: 1 | 2 | 3;
  /** F-70.1: справочный контекст (глоссарий/соседи/NFR) — включается в промпт и ключ кэша. */
  context?: string;
  /**
   * F-70.2: diff-aware семантика — для неизменённых документов результат берётся
   * только из кэша; при промахе кэша провайдер НЕ вызывается (пустой результат).
   */
  cacheOnly?: boolean;
}

export interface MergeOptions {
  allowErrorSeverity?: boolean;
  /** Минимум голосов за находку (по умолчанию 2). */
  minVotes?: number;
}

/**
 * F-68.1: self-consistency — детерминированное слияние независимых ответов модели.
 * Каждый прогон проходит обычный `validateFindings`; находка принимается при
 * ≥`minVotes` голосах (по умолчанию 2), порядок — по первому появлению в прогонах,
 * `confidence` = votes / число прогонов (округлённо до 2 знаков).
 */
export function mergeSampleFindings(
  rawSamples: unknown[],
  sourceText: string,
  opts: MergeOptions = {},
): ValidateResult {
  const minVotes = opts.minVotes ?? 2;
  const votes = new Map<string, { finding: SemanticFinding; count: number }>();
  let dropped = 0;
  for (const raw of rawSamples) {
    const validated = validateFindings(raw, sourceText, opts);
    dropped += validated.dropped;
    for (const f of validated.findings) {
      const key = `${f.ruleId}|${f.evidenceQuote}|${f.message}|${f.replacement ?? ''}`;
      const existing = votes.get(key);
      if (existing) existing.count++;
      else votes.set(key, { finding: f, count: 1 });
    }
  }
  const findings: SemanticFinding[] = [];
  for (const { finding, count } of votes.values()) {
    if (count < minVotes) {
      dropped++;
      continue;
    }
    findings.push({
      ...finding,
      confidence: Math.round((count / Math.max(1, rawSamples.length)) * 100) / 100,
    });
  }
  return { findings, dropped };
}

export async function assessDocument(
  provider: SemanticProvider,
  doc: { id?: string | null; path: string; source: string },
  opts: AssessOptions = {},
): Promise<ValidateResult> {
  const contextText = opts.context?.trim() ? opts.context.trim() : undefined;
  const prompt = buildSemanticPrompt(doc, contextText ? { context: contextText } : {});
  const samples = opts.samples ?? 1;
  const cache = opts.cache;
  const key = cache
    ? semanticCacheKey({
        provider: provider.name,
        model: provider.model,
        promptVersion: PROMPTS_VERSION,
        content: contextText ? `${doc.source}\n@@context@@\n${contextText}` : doc.source,
        ...(samples > 1 ? { samples } : {}),
      })
    : null;
  if (cache && key) {
    const hit = cache.get(key);
    if (hit) {
      try {
        const parsed = JSON.parse(hit) as unknown;
        if (samples > 1) {
          if (Array.isArray(parsed)) return mergeSampleFindings(parsed, doc.source, opts);
        } else {
          return validateFindings(parsed, doc.source, opts);
        }
      } catch {
        // Битый файл кэша считаем промахом: ниже перезапишем валидным ответом.
      }
    }
  }
  if (opts.cacheOnly) {
    // F-70.2: неизменённый документ без записи кэша — без вызовов провайдера.
    return { findings: [], dropped: 0 };
  }
  if (samples > 1) {
    // Каждый вызов идёт через тот же provider (бюджет maxCalls/budgetMs считает все прогоны).
    const rawSamples: unknown[] = [];
    for (let i = 0; i < samples; i++) {
      rawSamples.push(await provider.assessRaw(prompt));
    }
    if (cache && key) cache.set(key, JSON.stringify(rawSamples));
    return mergeSampleFindings(rawSamples, doc.source, opts);
  }
  const raw = await provider.assessRaw(prompt);
  if (cache && key) cache.set(key, JSON.stringify(raw));
  return validateFindings(raw, doc.source, opts);
}
