import { createMcpHandler } from '../../src/mcp/server.js';

interface RpcResponse {
  jsonrpc: string;
  id?: number | string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

const BAD_DOC = `---
id: US-777
type: user-story
title: Быстрый вход
status: draft
---

# Быстрый вход

Пользователь должен быстро входить.
`;

describe('MCP handler', () => {
  const handler = createMcpHandler({ rootDir: process.cwd() });
  const call = async (method: string, params?: Record<string, unknown>): Promise<RpcResponse> =>
    (await handler.handleMessage({ jsonrpc: '2.0', id: 1, method, params })) as RpcResponse;

  it('initialize отвечает протоколом и serverInfo', async () => {
    const res = await call('initialize', { protocolVersion: '2025-03-26' });
    expect(res.result?.protocolVersion).toBe('2025-03-26');
    expect(((res.result?.serverInfo ?? {}) as { name: string }).name).toBe('sa-kit');
  });

  it('tools/list содержит все инструменты', async () => {
    const res = await call('tools/list');
    const names = ((res.result?.tools ?? []) as { name: string }[]).map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'sa_lint_structural',
        'sa_semantic_start',
        'sa_semantic_submit',
        'sa_list_rules',
        'sa_trace_requirements',
        'sa_init_template',
      ]),
    );
  });

  it('sa_lint_structural по content находит проблемы плохого документа', async () => {
    const res = await call('tools/call', {
      name: 'sa_lint_structural',
      arguments: { content: BAD_DOC },
    });
    const structured = res.result?.structuredContent as {
      exitCode: number;
      summary: { errors: number };
    };
    expect(structured.exitCode).toBe(1);
  });

  it('host-flow: start → submit валидирует цитаты и мержит отчёт', async () => {
    const start = await call('tools/call', {
      name: 'sa_semantic_start',
      arguments: { content: BAD_DOC },
    });
    const startPayload = start.result?.structuredContent as { prompt: string; docHash: string };
    expect(startPayload.prompt).toContain('SA-SEM-003');
    expect(startPayload.docHash).toHaveLength(64);

    const submit = await call('tools/call', {
      name: 'sa_semantic_submit',
      arguments: {
        content: BAD_DOC,
        findings: [
          {
            ruleId: 'SA-SEM-003',
            severity: 'error',
            message: '«быстро» неизмеримо',
            evidenceQuote: 'должен быстро входить',
          },
          {
            ruleId: 'SA-SEM-001',
            severity: 'warn',
            message: 'фейк',
            evidenceQuote: 'этого нет в тексте',
          },
        ],
      },
    });
    const payload = submit.result?.structuredContent as {
      semantic: { accepted: number; dropped: number };
      report: { files: { diagnostics: { ruleId: string; severity: string }[] }[] };
    };
    expect(payload.semantic).toEqual({ accepted: 1, dropped: 1 });
    const sem = payload.report.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-SEM-003');
    expect(sem?.severity).toBe('warn');
  });

  it('batch host-flow: start/submit по нескольким документам, replacement сохраняется', async () => {
    const DOC2 = `---
id: US-778
type: user-story
title: Вторая история
status: draft
---

# Вторая история

Как пользователь, я хочу быстрый доступ к отчётам, чтобы экономить время.
`;
    const start = await call('tools/call', {
      name: 'sa_semantic_start_batch',
      arguments: { paths: [] },
    });
    expect(start.result?.isError).toBe(true);

    const submit = await call('tools/call', {
      name: 'sa_semantic_submit_batch',
      arguments: {
        documents: [
          {
            path: 'a.md',
            content: BAD_DOC,
            findings: [
              {
                ruleId: 'SA-SEM-003',
                severity: 'warn',
                message: 'Неизмеримо быстро',
                evidenceQuote: 'должен быстро входить',
                replacement: 'входит не более чем за 2 секунды',
              },
            ],
          },
          {
            path: 'b.md',
            content: DOC2,
            findings: [
              {
                ruleId: 'SA-SEM-001',
                severity: 'warn',
                message: 'фейк',
                evidenceQuote: 'такого нет',
              },
            ],
          },
        ],
      },
    });
    const payload = submit.result?.structuredContent as {
      perDocument: { path: string; accepted: number; dropped: number }[];
      report: { files: { path: string; diagnostics: { ruleId: string; suggestion?: string }[] }[] };
    };
    expect(payload.perDocument).toEqual([
      { path: 'a.md', requirementId: 'US-777', accepted: 1, dropped: 0 },
      { path: 'b.md', requirementId: 'US-778', accepted: 0, dropped: 1 },
    ]);
    const sem = payload.report.files
      .find((f) => f.path === 'a.md')
      ?.diagnostics.find((d) => d.ruleId === 'SA-SEM-003');
    expect(sem?.suggestion).toBe('входит не более чем за 2 секунды');
  });

  it('неизвестный метод → -32601', async () => {
    const res = await call('nope/method');
    expect(res.error?.code).toBe(-32601);
  });
});
