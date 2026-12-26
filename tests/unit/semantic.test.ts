import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileCache, semanticCacheKey } from '../../src/core/cache/index.js';
import {
  assertEgressAllowed,
  assessDocument,
  createAgentProvider,
  createOpenAiCompatibleProvider,
  diagnosticsFromFindings,
  extractJson,
  PROMPTS_VERSION,
  validateFindings,
} from '../../src/core/semantic/index.js';

const SOURCE = '# T\n\nСистема должна работать быстро и надёжно.\n';

describe('validateFindings', () => {
  it('принимает находку с реальной цитатой, отбрасывает выдуманную', () => {
    const result = validateFindings(
      [
        {
          ruleId: 'SA-SEM-003',
          severity: 'warn',
          message: 'Неизмеримо',
          evidenceQuote: 'работать быстро',
        },
        {
          ruleId: 'SA-SEM-001',
          severity: 'warn',
          message: 'Выдумка',
          evidenceQuote: 'такого текста нет',
        },
      ],
      SOURCE,
    );
    expect(result.findings).toHaveLength(1);
    expect(result.dropped).toBe(1);
  });

  it('понижает error модели до warn (ADR-8)', () => {
    const result = validateFindings(
      [{ ruleId: 'SA-SEM-001', severity: 'error', message: 'm', evidenceQuote: 'работать быстро' }],
      SOURCE,
    );
    expect(result.findings[0]?.severity).toBe('warn');
  });

  it('replacement пробрасывается в findings и в suggestion диагностики', () => {
    const result = validateFindings(
      [
        {
          ruleId: 'SA-SEM-003',
          severity: 'warn',
          message: 'Неизмеримо',
          evidenceQuote: 'работать быстро',
          replacement: 'отвечать за p95 < 300 мс',
        },
      ],
      SOURCE,
    );
    expect(result.findings[0]?.replacement).toBe('отвечать за p95 < 300 мс');
    const diags = diagnosticsFromFindings(result.findings, SOURCE);
    expect(diags[0]?.suggestion).toBe('отвечать за p95 < 300 мс');
  });

  it('принимает обёртку {findings: [...]} и режет битые записи', () => {
    const result = validateFindings(
      {
        findings: [
          { ruleId: 'XX', severity: 'warn', message: 'm', evidenceQuote: 'работать быстро' },
        ],
      },
      SOURCE,
    );
    expect(result.findings).toHaveLength(0);
    expect(result.dropped).toBe(1);
  });
});

describe('diagnosticsFromFindings', () => {
  it('ставит позицию по цитате', () => {
    const diags = diagnosticsFromFindings(
      [{ ruleId: 'SA-SEM-003', severity: 'warn', message: 'm', evidenceQuote: 'работать быстро' }],
      SOURCE,
    );
    expect(diags[0]?.range.start.line).toBe(3);
    expect(diags[0]?.source).toBe('semantic');
  });
});

describe('assessDocument + FileCache', () => {
  it('P0-11: битый файл кэша — промах, перезаписывается валидным ответом', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'sa-kit-cache-'));
    mkdirSync(dir, { recursive: true });
    const doc = { id: 'US-001', path: 'doc.md', source: SOURCE };
    const key = semanticCacheKey({
      provider: 'stub',
      model: 'stub-model',
      promptVersion: PROMPTS_VERSION,
      content: SOURCE,
    });
    writeFileSync(join(dir, `${key}.json`), '{"findings": [обрезано', 'utf8');
    let calls = 0;
    const provider = {
      name: 'stub',
      model: 'stub-model',
      assessRaw: async () => {
        calls++;
        return {
          findings: [
            {
              ruleId: 'SA-SEM-003',
              severity: 'warn',
              message: 'Неизмеримо',
              evidenceQuote: 'работать быстро',
            },
          ],
        };
      },
    };
    const cache = new FileCache({ enabled: true, dir });
    const first = await assessDocument(provider, doc, { cache });
    expect(first.findings).toHaveLength(1);
    expect(calls).toBe(1);
    // Кэш перезаписан валидным JSON: второй вызов — из кэша, провайдер не дёргается.
    expect(() => JSON.parse(readFileSync(join(dir, `${key}.json`), 'utf8'))).not.toThrow();
    const second = await assessDocument(provider, doc, { cache });
    expect(second.findings).toHaveLength(1);
    expect(calls).toBe(1);
  });
});

describe('createAgentProvider', () => {
  it('P0-10: несуществующая команда — reject с сообщением, без uncaught exception', async () => {
    const provider = createAgentProvider({
      command: 'definitely-not-exists-sa-kit-agent',
      args: [],
      timeoutMs: 5000,
    });
    await expect(provider.assessRaw('prompt')).rejects.toThrow(/definitely-not-exists/);
  });
});

describe('privacy=local-only (P0-14)', () => {
  it('запрещает userinfo и не-loopback хосты, разрешает localhost/127.0.0.1/::1', () => {
    expect(() => assertEgressAllowed('http://127.0.0.2:8080/v1', 'local-only')).toThrow(
      /запрещает внешний/,
    );
    expect(() => assertEgressAllowed('http://user@127.0.0.1:8080/v1', 'local-only')).toThrow(
      /userinfo/,
    );
    expect(() => assertEgressAllowed('http://localhost:8080/v1', 'local-only')).not.toThrow();
    expect(() => assertEgressAllowed('http://[::1]:8080/v1', 'local-only')).not.toThrow();
  });

  it('307 на внешний хост отклоняется без перехода по редиректу', async () => {
    let hit = 0;
    const server = createHttpServer((_req, res) => {
      hit++;
      res.writeHead(307, { location: 'http://nonexistent.invalid/v1/chat/completions' });
      res.end();
    });
    await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
    try {
      const port = (server.address() as { port: number }).port;
      const provider = createOpenAiCompatibleProvider({
        provider: 'openai-compatible',
        baseUrl: `http://127.0.0.1:${port}/v1`,
        model: 'stub',
        timeoutMs: 5000,
        privacy: 'local-only',
      });
      await expect(provider.assessRaw('prompt')).rejects.toThrow(/redirect|fetch failed/i);
      expect(hit).toBe(1);
    } finally {
      server.close();
    }
  });
});

describe('extractJson', () => {
  it('парсит fenced JSON', () => {
    expect(extractJson('текст ```json\n{"findings": []}\n``` ещё')).toEqual({ findings: [] });
  });
});
