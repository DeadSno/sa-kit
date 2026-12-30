import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { startHttpServer, tokenMatches } from '../../src/mcp/http.js';
import { createServer } from '../../src/mcp/server.js';
import { callTool } from '../../src/mcp/tools.js';

const BAD_DOC = `---
id: US-777
type: user-story
title: Быстрый вход
status: draft
---

# Быстрый вход

Пользователь должен быстро входить.
`;

const DOC2 = `---
id: US-778
type: user-story
title: Вторая история
status: draft
---

# Вторая история

Как пользователь, я хочу быстрый доступ к отчётам, чтобы экономить время.
`;

function structured(result: unknown): Record<string, unknown> {
  return (result as { structuredContent: Record<string, unknown> }).structuredContent;
}

describe('MCP server (official SDK v2, in-memory transport)', () => {
  let client: Client;
  let server: ReturnType<typeof createServer>;

  beforeAll(async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    server = createServer({ rootDir: process.cwd() });
    await server.connect(serverTransport);
    client = new Client({ name: 'sa-kit-test', version: '0.0.1' });
    await client.connect(clientTransport);
  });

  afterAll(async () => {
    await client.close();
    await server.close();
  });

  it('tools/list содержит все инструменты', async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        'sa_lint_structural',
        'sa_semantic_start',
        'sa_semantic_submit',
        'sa_semantic_start_batch',
        'sa_semantic_submit_batch',
        'sa_list_rules',
        'sa_trace_requirements',
        'sa_trace_impact',
        'sa_trace_gaps',
        'sa_draft_start',
        'sa_draft_submit',
        'sa_trace_matrix',
        'sa_init_template',
      ]),
    );
  });

  it('sa_lint_structural по content находит проблемы плохого документа', async () => {
    const result = await client.callTool({
      name: 'sa_lint_structural',
      arguments: { content: BAD_DOC },
    });
    expect(structured(result).exitCode).toBe(1);
  });

  it('P2-100/P1-69: лимит content-режима в байтах UTF-8; .md сверх лимита режется, .txt — ошибка', async () => {
    // 400 000 кириллических символов = 800 000 байт > 512 000: раньше проходил по .length.
    // P1-69: .txt не режется — лимит остаётся ошибкой (для .md теперь нарезка на #chunk-N).
    const oversized = await client.callTool({
      name: 'sa_lint_structural',
      arguments: { content: 'Ж'.repeat(400_000), path: 'probe.txt' },
    });
    expect(oversized.isError).toBe(true);
    const errText = (oversized.content?.[0] as { text?: string } | undefined)?.text ?? '';
    expect(errText).toContain('512KB');
    // Ровно 512 000 байт (256 000 символов «Ж») — принимается (ошибка не про размер).
    const atLimit = await client.callTool({
      name: 'sa_lint_structural',
      arguments: { content: 'Ж'.repeat(256_000), path: 'ok.md' },
    });
    expect(atLimit.isError).toBeFalsy();
    // P1-69: .md сверх лимита в content-режиме режется на части, а не отклоняется.
    const splitMd = await client.callTool({
      name: 'sa_lint_structural',
      arguments: {
        content: `${'# T\n\n'}\n${'x'.repeat(520_000)}`,
        path: 'big-content.md',
      },
    });
    expect(splitMd.isError).toBeFalsy();
    const splitPayload = structured(splitMd) as { files: { path: string }[] };
    expect(splitPayload.files.length).toBeGreaterThan(0);
    expect(splitPayload.files.every((f) => f.path.startsWith('big-content.md#chunk-'))).toBe(true);
  });

  it('host-flow: start → submit валидирует цитаты, replacement становится suggestion', async () => {
    const start = await client.callTool({
      name: 'sa_semantic_start',
      arguments: { content: BAD_DOC },
    });
    const startPayload = structured(start);
    expect(String(startPayload.prompt)).toContain('SA-SEM-003');
    expect(String(startPayload.docHash)).toHaveLength(64);

    const submit = await client.callTool({
      name: 'sa_semantic_submit',
      arguments: {
        content: BAD_DOC,
        findings: [
          {
            ruleId: 'SA-SEM-003',
            severity: 'error',
            message: '«быстро» неизмеримо',
            evidenceQuote: 'должен быстро входить',
            replacement: 'входит не более чем за 2 секунды',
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
    const payload = structured(submit) as unknown as {
      semantic: { accepted: number; dropped: number };
      report: {
        files: { diagnostics: { ruleId: string; severity: string; suggestion?: string }[] }[];
      };
    };
    expect(payload.semantic).toEqual({ accepted: 1, dropped: 1 });
    const sem = payload.report.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-SEM-003');
    expect(sem?.severity).toBe('warn');
    expect(sem?.suggestion).toBe('входит не более чем за 2 секунды');
  });

  it('batch: пустой paths отклоняется валидацией SDK, submit работает по документам', async () => {
    const badStart = await client.callTool({
      name: 'sa_semantic_start_batch',
      arguments: { paths: [] },
    });
    expect(badStart.isError).toBe(true);

    const submit = await client.callTool({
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
    const payload = structured(submit);
    expect(payload.perDocument).toEqual([
      { path: 'a.md', requirementId: 'US-777', accepted: 1, dropped: 0 },
      { path: 'b.md', requirementId: 'US-778', accepted: 0, dropped: 1 },
    ]);
  });

  it('resources/list + read, prompts/get', async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain('sa-kit://rules');

    const read = await client.readResource({ uri: 'sa-kit://rules' });
    const first = read.contents[0] as { text?: string };
    const parsed = JSON.parse(first.text ?? '{}') as { structural: unknown[] };
    expect(parsed.structural.length).toBeGreaterThan(10);

    const prompt = await client.getPrompt({
      name: 'review-requirement',
      arguments: { content: BAD_DOC },
    });
    const firstMessage = prompt.messages[0] as { content: { text?: string } };
    expect(firstMessage.content.text).toContain('SA-SEM-003');

    // F-36.3: интервьюер аналитика — детерминированные вопросы по диагностикам.
    const interview = await client.getPrompt({
      name: 'analyst-interview',
      arguments: { content: BAD_DOC },
    });
    const interviewText =
      (interview.messages[0] as { content: { text?: string } }).content.text ?? '';
    expect(interviewText).toContain('интервьюер');
    expect(interviewText).toMatch(/1\. \[SA-STR-/);
    expect(interviewText).toContain('после явного подтверждения человеком');

    // F-36.3: вопросы по непокрытым AC (trace) и реестровым реквизитам.
    // ID собираем динамически: иначе сам тест-файл становится покрытием в trace.
    const interviewId = ['US', '881'].join('-');
    const interviewDoc = `---\nid: ${interviewId}\ntype: user-story\ntitle: T\nstatus: draft\nregistry: question\n---\n\n# T\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
    const interview2 = await client.getPrompt({
      name: 'analyst-interview',
      arguments: { content: interviewDoc },
    });
    const interviewText2 =
      (interview2.messages[0] as { content: { text?: string } }).content.text ?? '';
    expect(interviewText2).toContain(`[TRACE] ${interviewId}.AC1 не покрыт тестом`);
    expect(interviewText2).toContain('[REGISTRY] Кто владелец записи (question)');
    expect(interviewText2).toContain('[REGISTRY] Какой срок пересмотра/ответа');
  });

  // F-62.1: библиотека доменных промптов (7 профилей × 3 сценария) и ресурсы доменов.
  it('F-62.1: 21 доменный промпт и ресурсы sa-kit://domains переиспользуют DOMAIN_PROFILES', async () => {
    const prompts = await client.listPrompts();
    const names = prompts.prompts.map((p) => p.name);
    for (const domain of [
      'bank',
      'insurance',
      'telecom',
      'aspice',
      'iec62304',
      'gost',
      'ecommerce',
    ]) {
      for (const kind of ['elicitation', 'review', 'interview']) {
        expect(names, `${domain}-${kind}`).toContain(`${domain}-${kind}`);
      }
    }
    const bankReview = await client.getPrompt({
      name: 'bank-review',
      arguments: { content: BAD_DOC },
    });
    const text = (bankReview.messages[0] as { content: { text?: string } }).content.text ?? '';
    expect(text).toContain('SA-CUS-912');
    expect(text).toContain('идемпотентность');
    expect(text).toContain('не сертификация');
    const bankElicitation = await client.getPrompt({ name: 'bank-elicitation' });
    const elicitationText =
      (bankElicitation.messages[0] as { content: { text?: string } }).content.text ?? '';
    expect(elicitationText).toContain('115-ФЗ');

    const list = await client.readResource({ uri: 'sa-kit://domains' });
    const parsed = JSON.parse((list.contents[0] as { text?: string }).text ?? '{}') as unknown[];
    expect(parsed).toHaveLength(7);
    const bank = await client.readResource({ uri: 'sa-kit://domains/bank' });
    const bankJson = JSON.parse((bank.contents[0] as { text?: string }).text ?? '{}') as {
      name: string;
      customRules: unknown[];
    };
    expect(bankJson.name).toBe('bank');
    expect(bankJson.customRules.length).toBeGreaterThan(0);
  });

  // F-47: sa_graph_query поверх графа воркспейса (корень — репозиторий в тесте).
  it('F-47: sa_graph_query hotspots/whatIf работают через MCP', async () => {
    const hotspots = await client.callTool({
      name: 'sa_graph_query',
      arguments: { hotspots: 3 },
    });
    const payload = structured(hotspots) as { hotspots: { id: string; degree: number }[] };
    expect(Array.isArray(payload.hotspots)).toBe(true);
    expect(payload.hotspots.length).toBeGreaterThan(0);
    expect(payload.hotspots[0]?.degree).toBeGreaterThanOrEqual(payload.hotspots[1]?.degree ?? 0);
    const whatIf = await client.callTool({
      name: 'sa_graph_query',
      arguments: { whatIf: 'US-001' },
    });
    const wi = structured(whatIf) as { removed: string; orphaned: string[] };
    expect(wi.removed).toBe('US-001');
    expect(Array.isArray(wi.orphaned)).toBe(true);
  });

  it('P0-1: sa_lint_structural строит индекс по воркспейсу (нет ложного SA-STR-010, дубликат → SA-STR-003)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-mcp-ws-'));
    try {
      const usSource = `---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
      const refSource = usSource
        .replace('id: US-001', 'id: US-002')
        .replace('Как пользователь', 'См. US-001. Как пользователь');
      writeFileSync(join(root, 'us.md'), usSource, 'utf8');
      writeFileSync(join(root, 'ref.md'), refSource, 'utf8');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      const [cTransport, sTransport] = InMemoryTransport.createLinkedPair();
      const srv = createServer({ rootDir: root });
      await srv.connect(sTransport);
      const cli = new Client({ name: 'sa-kit-ws-test', version: '0.0.1' });
      await cli.connect(cTransport);
      try {
        const linked = await cli.callTool({
          name: 'sa_lint_structural',
          arguments: { path: 'ref.md' },
        });
        if (linked.isError)
          throw new Error(`sa_lint_structural: ${JSON.stringify(linked.content?.[0])}`);
        const linkedIds =
          (
            structured(linked) as unknown as { files: { diagnostics: { ruleId: string }[] }[] }
          ).files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
        expect(linkedIds).not.toContain('SA-STR-010');

        const dup = await cli.callTool({
          name: 'sa_lint_structural',
          arguments: { path: 'ref.md', content: usSource },
        });
        if (dup.isError) throw new Error(`sa_lint_structural: ${String(dup.content?.[0])}`);
        const dupIds =
          (
            structured(dup) as unknown as { files: { diagnostics: { ruleId: string }[] }[] }
          ).files[0]?.diagnostics.map((d) => d.ruleId) ?? [];
        expect(dupIds).toContain('SA-STR-003');

        // P1-11.3: TOCTOU — документ изменился после sa_semantic_start → submit отклоняется
        const start = await cli.callTool({
          name: 'sa_semantic_start',
          arguments: { path: 'ref.md' },
        });
        const docHash = String(structured(start).docHash);
        const stale = await cli.callTool({
          name: 'sa_semantic_submit',
          arguments: {
            path: 'ref.md',
            content: `${refSource}\n\nИзменено после ревью.\n`,
            docHash,
            findings: [],
          },
        });
        expect(stale.isError).toBe(true);
        expect(JSON.stringify(stale.content?.[0])).toContain('docHash');
      } finally {
        await cli.close();
        await srv.close();
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P0-18: submit_batch в path-режиме без дублей файлов и фантомных SA-STR-003/025', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-mcp-batch-'));
    try {
      const docA = `---\nid: US-101\ntype: user-story\ntitle: A\nstatus: draft\n---\n\n# A\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Проверяемо.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
      const docB = docA
        .replace('id: US-101', 'id: US-102')
        .replaceAll('# A', '# B')
        .replace('title: A', 'title: B')
        .replace(
          'Как пользователь, я хочу действие, чтобы была польза.',
          'Система формирует квартальный отчёт по продажам, сверяет суммы с бухгалтерией и отправляет итог ответственному сотруднику в рабочем чате.',
        );
      writeFileSync(join(root, 'a.md'), docA, 'utf8');
      writeFileSync(join(root, 'b.md'), docB, 'utf8');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      const payload = (await callTool(
        'sa_semantic_submit_batch',
        {
          documents: [
            {
              path: 'a.md',
              findings: [
                {
                  ruleId: 'SA-SEM-001',
                  severity: 'warn',
                  message: 'замечание по A',
                  evidenceQuote: 'Проверяемо',
                },
              ],
            },
            {
              path: 'b.md',
              findings: [
                {
                  ruleId: 'SA-SEM-001',
                  severity: 'warn',
                  message: 'замечание по B',
                  evidenceQuote: 'Проверяемо',
                },
              ],
            },
          ],
        },
        root,
      )) as {
        perDocument: { path: string; accepted: number }[];
        report: {
          files: {
            path: string;
            diagnostics: { ruleId: string; severity: string }[];
          }[];
          summary: { errors: number; warnings: number; infos: number };
        };
      };
      const paths = payload.report.files.map((f) => f.path);
      expect([...paths].sort()).toEqual(['a.md', 'b.md']);
      expect(new Set(paths).size).toBe(paths.length);
      const allRuleIds = payload.report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId));
      expect(allRuleIds).not.toContain('SA-STR-003');
      expect(allRuleIds).not.toContain('SA-STR-025');
      const sum = payload.report.files.reduce(
        (acc, f) => ({
          errors: acc.errors + f.diagnostics.filter((d) => d.severity === 'error').length,
          warnings: acc.warnings + f.diagnostics.filter((d) => d.severity === 'warn').length,
          infos: acc.infos + f.diagnostics.filter((d) => d.severity === 'info').length,
        }),
        { errors: 0, warnings: 0, infos: 0 },
      );
      expect(payload.report.summary).toMatchObject(sum);
      expect(payload.perDocument).toEqual([
        { path: 'a.md', requirementId: 'US-101', accepted: 1, dropped: 0 },
        { path: 'b.md', requirementId: 'US-102', accepted: 1, dropped: 0 },
      ]);
      // Семантические диагностики слиты ровно по одной на файл
      const semCount = payload.report.files.reduce(
        (n, f) => n + f.diagnostics.filter((d) => d.ruleId === 'SA-SEM-001').length,
        0,
      );
      expect(semCount).toBe(2);

      // Дубль пути в одном батче: файл один, идентичная находка не дублируется
      const dupFinding = {
        ruleId: 'SA-SEM-001',
        severity: 'warn',
        message: 'замечание по A',
        evidenceQuote: 'Проверяемо',
      };
      const dupPayload = (await callTool(
        'sa_semantic_submit_batch',
        {
          documents: [
            { path: 'a.md', findings: [dupFinding] },
            { path: 'a.md', findings: [dupFinding] },
          ],
        },
        root,
      )) as typeof payload;
      expect(dupPayload.report.files.map((f) => f.path).sort()).toEqual(['a.md', 'b.md']);
      expect(
        dupPayload.report.files
          .find((f) => f.path === 'a.md')
          ?.diagnostics.filter((d) => d.ruleId === 'SA-SEM-001'),
      ).toHaveLength(1);
      expect(dupPayload.perDocument).toEqual([
        { path: 'a.md', requirementId: 'US-101', accepted: 1, dropped: 0 },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-32: HTTP MCP на не-loopback хосте без токена не стартует, на loopback — стартует', async () => {
    await expect(startHttpServer({ port: 0, host: '0.0.0.0' })).rejects.toThrow(
      /без токена запрещён/,
    );
    await expect(startHttpServer({ port: 0, host: '192.0.2.1' })).rejects.toThrow(
      /SA_KIT_MCP_TOKEN/,
    );
    const loopback = await startHttpServer({ port: 0, host: '127.0.0.1' });
    try {
      expect(loopback.port).toBeGreaterThan(0);
    } finally {
      await loopback.close();
    }
  });

  it('P2-29: allowedHosts пропускает доверенный Host с токеном и отклоняет чужой', async () => {
    const running = await startHttpServer({
      port: 0,
      host: '0.0.0.0',
      token: 'secret',
      allowedHosts: ['192.0.2.10'],
    });
    try {
      const probe = (hostHeader: string): Promise<number> =>
        new Promise((resolve) => {
          const req = request(
            {
              hostname: '127.0.0.1',
              port: running.port,
              path: '/mcp',
              method: 'POST',
              headers: {
                'content-type': 'application/json',
                accept: 'application/json, text/event-stream',
                authorization: 'Bearer secret',
                host: hostHeader,
              },
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve(res.statusCode ?? 0));
            },
          );
          req.on('error', () => resolve(0));
          req.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: {
                protocolVersion: '2025-03-26',
                capabilities: {},
                clientInfo: { name: 't', version: '0' },
              },
            }),
          );
        });
      expect(await probe(`192.0.2.10:${running.port}`)).toBe(200);
      expect(await probe('example.com')).toBe(403);
    } finally {
      await running.close();
    }
  });

  it('P1-15: timing-safe сравнение токена', () => {
    expect(tokenMatches('secret', 'secret')).toBe(true);
    expect(tokenMatches('secrex', 'secret')).toBe(false);
    expect(tokenMatches('short', 'secret')).toBe(false);
    expect(tokenMatches('secret!', 'secret')).toBe(false);
    expect(tokenMatches(undefined, 'secret')).toBe(false);
  });

  it('P1-15: content+path с ../, абсолютный путь и symlink наружу отклоняются', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-confine-'));
    const outside = mkdtempSync(join(tmpdir(), 'sa-kit-outside-'));
    try {
      writeFileSync(join(outside, 'secret.md'), '# Секретно\n', 'utf8');
      symlinkSync(outside, join(root, 'escape'), 'junction');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      await expect(
        callTool('sa_lint_structural', { content: '# T\n', path: '../outside/a.md' }, root),
      ).rejects.toThrow(/вне корня/);
      await expect(
        callTool('sa_lint_structural', { content: '# T\n', path: outside }, root),
      ).rejects.toThrow(/Абсолютный путь/);
      await expect(
        callTool('sa_lint_structural', { path: 'escape/secret.md' }, root),
      ).rejects.toThrow(/Симлинк вне корня/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('P1-37: path с ./ и sub/../ не дублирует файл в индексе (нет ложного SA-STR-003)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-mcp-pathnorm-'));
    try {
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      const good =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n';
      writeFileSync(join(root, 'doc.md'), good, 'utf8');
      for (const p of ['doc.md', './doc.md', 'sub/../doc.md']) {
        const report = (await callTool('sa_lint_structural', { path: p }, root)) as {
          files: { path: string; diagnostics: { ruleId: string }[] }[];
          exitCode: number;
        };
        expect(
          report.files.map((f) => f.path),
          p,
        ).toEqual(['doc.md']);
        expect(
          report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId)),
          p,
        ).not.toContain('SA-STR-003');
        expect(report.exitCode, p).toBe(0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-44/P1-69: sa_trace_requirements берёт входы через WorkspaceContext; .md >512 КБ режется, .txt пропускается', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-cap-'));
    try {
      const doc = (id: string): string =>
        `---\nid: ${id}\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md', '*.txt'] }),
        'utf8',
      );
      writeFileSync(join(root, 'small.md'), doc('US-001'), 'utf8');
      writeFileSync(join(root, 'big.md'), `${doc('US-002')}\n${'x'.repeat(520_000)}`, 'utf8');
      writeFileSync(join(root, 'big.txt'), 'x'.repeat(520_000), 'utf8');
      const result = (await callTool('sa_trace_requirements', {}, root)) as {
        requirements: { id: string }[];
        skippedLarge?: { path: string }[];
      };
      // P1-69: .md > капа нарезается и его требование US-002 находится; .txt пропущен.
      expect(result.requirements.map((r) => r.id)).toEqual(['US-001', 'US-002']);
      expect(result.skippedLarge?.map((s) => s.path)).toEqual(['big.txt']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-38: несуществующий файл под junction наружу отклоняется, а не зависает', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-confine-new-'));
    const outside = mkdtempSync(join(tmpdir(), 'sa-kit-outside-new-'));
    try {
      symlinkSync(outside, join(root, 'escape'), 'junction');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      await expect(callTool('sa_lint_structural', { path: 'escape/new.md' }, root)).rejects.toThrow(
        /Симлинк вне корня/,
      );
      await expect(
        callTool('sa_lint_structural', { content: '# T\n', path: 'escape/new.md' }, root),
      ).rejects.toThrow(/Симлинк вне корня/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it('P1-18: пример конфига самодостаточен в чистом каталоге', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-example-'));
    try {
      const { loadConfig } = await import('../../src/core/index.js');
      const example = JSON.parse(
        (await import('node:fs')).readFileSync('sa-kit.config.example.json', 'utf8'),
      ) as unknown;
      const { config } = loadConfig(root, join(process.cwd(), 'sa-kit.config.example.json'));
      expect(config.packs).toEqual([]);
      expect(config.customRules.length).toBeGreaterThan(0);
      expect(JSON.stringify(example)).not.toContain('spec/packs/example.json');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-10: sa_plan_fixes/sa_apply_fix/sa_baseline/sa_init_template target', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-parity-'));
    try {
      const { readFileSync } = await import('node:fs');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(join(root, 'doc.md'), '# Без fm\n\nТекст.\n', 'utf8');
      const planned = (await callTool('sa_plan_fixes', { path: 'doc.md' }, root)) as {
        files: { changed: boolean; source: string }[];
      };
      expect(planned.files[0]?.changed).toBe(true);
      expect(planned.files[0]?.source).toContain('id: US-001');

      const created = (await callTool('sa_baseline', { action: 'create' }, root)) as {
        entries: number;
        report: { summary: { errors: number } };
      };
      expect(created.entries).toBeGreaterThan(0);
      const appliedBaseline = (await callTool('sa_baseline', { action: 'apply' }, root)) as {
        suppressed: number;
      };
      expect(appliedBaseline.suppressed).toBe(created.entries);

      const applied = (await callTool('sa_apply_fix', { path: 'doc.md' }, root)) as {
        changed: boolean;
      };
      expect(applied.changed).toBe(true);
      expect(readFileSync(join(root, 'doc.md'), 'utf8')).toContain('id: US-001');

      const tpl = (await callTool('sa_init_template', { target: 'gost' }, root)) as {
        template: string;
      };
      expect(tpl.template).toContain('FR-01');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-13: кэш конфига MCP инвалидируется по mtime', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-cfg-cache-'));
    try {
      const { utimesSync } = await import('node:fs');
      const cfgPath = join(root, 'sa-kit.config.json');
      const doc =
        '---\nid: US-500\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nСистема должна быстро работать.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n';
      writeFileSync(join(root, 'doc.md'), doc, 'utf8');
      writeFileSync(
        cfgPath,
        JSON.stringify({ include: ['*.md'], rules: { 'SA-STR-006': 'off' } }),
        'utf8',
      );
      const first = (await callTool('sa_lint_structural', { path: 'doc.md' }, root)) as {
        files: { diagnostics: { ruleId: string }[] }[];
      };
      expect(first.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-006');
      writeFileSync(cfgPath, JSON.stringify({ include: ['*.md'] }), 'utf8');
      const future = new Date(Date.now() + 5000);
      utimesSync(cfgPath, future, future);
      const second = (await callTool('sa_lint_structural', { path: 'doc.md' }, root)) as {
        files: { diagnostics: { ruleId: string }[] }[];
      };
      expect(second.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-006');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-36: sa_draft_start/submit — промпт, валидация цитат, файл не изменяется', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-draft-'));
    try {
      const docPath = join(root, 'a.md');
      const source =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n';
      writeFileSync(docPath, source, 'utf8');
      const started = (await callTool(
        'sa_draft_start',
        { kind: 'tc-from-ac', path: 'a.md' },
        root,
      )) as {
        prompt: string;
        docHash: string;
        deterministicDraft: { text: string; evidenceQuote: string }[];
      };
      expect(started.prompt).toContain('evidenceQuote');
      expect(started.deterministicDraft).toHaveLength(1);
      expect(started.deterministicDraft[0]?.evidenceQuote).toContain('Отвечает за 2 секунды');

      const submitted = (await callTool(
        'sa_draft_submit',
        {
          path: 'a.md',
          docHash: started.docHash,
          proposal: {
            items: [
              { text: 'Хороший кандидат', evidenceQuote: 'Как пользователь, я хочу действие' },
              { text: 'Выдуманный', evidenceQuote: 'такого текста нет' },
            ],
          },
        },
        root,
      )) as { proposals: unknown[]; dropped: string[]; applied: boolean };
      expect(submitted.proposals).toHaveLength(1);
      expect(submitted.applied).toBe(false);
      expect(readFileSync(docPath, 'utf8')).toBe(source);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-30.3: sa_trace_impact и sa_trace_gaps по локальному воркспейсу', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-tools-'));
    try {
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['spec/**/*.md'] }),
        'utf8',
      );
      mkdirSync(join(root, 'spec'), { recursive: true });
      mkdirSync(join(root, 'tests'), { recursive: true });
      const doc = (id: string, type: string, body: string): string =>
        `---\nid: ${id}\ntype: ${type}\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n`;
      writeFileSync(
        join(root, 'spec', 'us.md'),
        doc('US-001', 'user-story', 'Реализует FR-01.'),
        'utf8',
      );
      writeFileSync(join(root, 'spec', 'fr.md'), doc('FR-01', 'prd', 'Текст.'), 'utf8');
      writeFileSync(join(root, 'tests', 'a.test.ts'), '// US-001\n');

      const impact = (await callTool('sa_trace_impact', { id: 'FR-01' }, root)) as {
        id: string;
        impact: { id: string; distance: number }[];
      };
      expect(impact.id).toBe('FR-01');
      expect(impact.impact).toEqual([{ id: 'US-001', distance: 1 }]);
      await expect(callTool('sa_trace_impact', { id: 'XX-999' }, root)).rejects.toThrow(
        /Неизвестный узел/,
      );

      const gapsRes = (await callTool('sa_trace_gaps', {}, root)) as {
        gaps: { uncovered: string[]; acWithoutTc: string[] };
        coverage: { covered: number; total: number };
      };
      expect(gapsRes.coverage).toMatchObject({ covered: 1, total: 2 });
      expect(gapsRes.gaps.uncovered).toEqual(['FR-01']);
      expect(gapsRes.gaps.acWithoutTc).toEqual(['FR-01']);

      const matrixRes = (await callTool('sa_trace_matrix', {}, root)) as {
        requirements: { id: string; covered: boolean; tests: string[] }[];
        ac: { id: string; ac: string; covered: boolean }[];
      };
      expect(matrixRes.requirements.find((r) => r.id === 'US-001')?.covered).toBe(true);
      expect(matrixRes.requirements.find((r) => r.id === 'FR-01')?.covered).toBe(false);
      expect(matrixRes.ac.some((a) => a.id === 'US-001' && a.ac === 'AC1' && !a.covered)).toBe(
        true,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-57: sa_lint_structural path-режим видит SA-STR-025 на обоих документах пары', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-dup025-'));
    try {
      const dup = (id: string): string =>
        `---\nid: ${id}\ntype: user-story\ntitle: Выбор слота\nstatus: draft\n---\n\n# Выбор слота\n\nКак пользователь, я хочу выбирать свободный временной слот онлайн, чтобы планировать день без очереди.\n\n## Критерии приёмки\n\n- AC1: Показываются только свободные слоты.\n\n## Негативный сценарий\n\nОшибка ввода.\n`;
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(join(root, 'a.md'), dup('US-001'), 'utf8');
      writeFileSync(join(root, 'b.md'), dup('US-002'), 'utf8');
      for (const [path, other] of [
        ['a.md', 'US-002'],
        ['b.md', 'US-001'],
      ] as const) {
        const report = (await callTool('sa_lint_structural', { path }, root)) as {
          files: { diagnostics: { ruleId: string; message: string }[] }[];
        };
        const hits = report.files
          .flatMap((f) => f.diagnostics)
          .filter((d) => d.ruleId === 'SA-STR-025');
        expect(hits).toHaveLength(1);
        expect(hits[0]?.message).toContain(other);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-13.2: sa_sync_jira push/pull на локальном Jira-стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; body: string }[] = [];
    const jira = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({ method: req.method, body });
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        if (req.url?.startsWith('/rest/api/3/search')) {
          res.end(
            JSON.stringify({
              issues: [
                {
                  key: 'PROJ-7',
                  fields: {
                    summary: 'Импортированная задача',
                    description: 'Описание из Jira',
                    issuetype: { name: 'Story' },
                    status: { name: 'To Do' },
                  },
                },
              ],
            }),
          );
        } else {
          res.end(JSON.stringify({ key: 'PROJ-100' }));
        }
      });
    });
    await new Promise<void>((r) => jira.listen(0, '127.0.0.1', r));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-jira-'));
    const saved = { ...process.env };
    try {
      const port = (jira.address() as { port: number }).port;
      process.env.JIRA_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.JIRA_EMAIL = 'agent@example.com';
      process.env.JIRA_API_TOKEN = 'secret-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pushed = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'push' },
        root,
      )) as {
        pushed: number;
      };
      expect(pushed.pushed).toBe(1);
      const pulled = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'pull' },
        root,
      )) as {
        pulled: number;
        documents: { path: string; content: string }[];
      };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('PROJ-7.md');
      expect(pulled.documents[0]?.content).toContain('Импортированная задача');
      expect(seen.some((s) => s.method === 'POST' && s.body.includes('PROJ'))).toBe(true);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      jira.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P1-54: Jira v3 ADF — pull разворачивает ADF в текст, push отправляет ADF-объект, чужой формат предупреждает', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; body: string }[] = [];
    const adf = {
      type: 'doc',
      version: 1,
      content: [
        {
          type: 'paragraph',
          content: [{ type: 'text', text: 'Описание из ADF про заказы.' }],
        },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'paragraph', content: [{ type: 'text', text: 'первый пункт' }] }],
            },
          ],
        },
      ],
    };
    const jira = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({ method: req.method, body });
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        if (req.url?.startsWith('/rest/api/3/search')) {
          res.end(
            JSON.stringify({
              issues: [
                {
                  key: 'PROJ-7',
                  fields: {
                    summary: 'ADF задача',
                    description: adf,
                    issuetype: { name: 'Story' },
                    status: { name: 'To Do' },
                  },
                },
                {
                  key: 'PROJ-8',
                  fields: {
                    summary: 'Странное описание',
                    description: 42,
                    issuetype: { name: 'Task' },
                    status: { name: 'To Do' },
                  },
                },
              ],
            }),
          );
        } else {
          res.end(JSON.stringify({ key: 'PROJ-100' }));
        }
      });
    });
    await new Promise<void>((r) => jira.listen(0, '127.0.0.1', r));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-jira-adf-'));
    const saved = { ...process.env };
    try {
      const port = (jira.address() as { port: number }).port;
      process.env.JIRA_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.JIRA_EMAIL = 'agent@example.com';
      process.env.JIRA_API_TOKEN = 'secret-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'pull' },
        root,
      )) as {
        documents: { path: string; content: string }[];
        warnings?: string[];
      };
      const doc7 = pulled.documents.find((d) => d.path === 'PROJ-7.md');
      expect(doc7?.content).toContain('Описание из ADF про заказы.');
      expect(doc7?.content).toContain('- первый пункт');
      expect(pulled.warnings?.some((w) => w.includes('PROJ-8'))).toBe(true);

      const pushed = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'push' },
        root,
      )) as { pushed: number };
      expect(pushed.pushed).toBe(1);
      const post = seen.find((s) => s.method === 'POST');
      const sentBody = JSON.parse(post?.body ?? '{}') as {
        fields?: { description?: { type?: string; content?: unknown } };
      };
      expect(sentBody.fields?.description?.type).toBe('doc');
      expect(JSON.stringify(sentBody.fields?.description)).toContain('пользователь');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      jira.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira tracker=gitlab — pull/push и dryRun на локальном стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; url?: string; body: string }[] = [];
    const gl = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, body });
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        if (req.method === 'GET' && req.url?.includes('/issues')) {
          res.end(
            JSON.stringify([
              { iid: 1, title: 'История', description: 'Описание из GitLab', state: 'opened' },
            ]),
          );
        } else {
          res.end(JSON.stringify({ iid: 2, title: 'История' }));
        }
      });
    });
    await new Promise<void>((r) => gl.listen(0, '127.0.0.1', r));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-gitlab-'));
    const saved = { ...process.env };
    try {
      const port = (gl.address() as { port: number }).port;
      process.env.GITLAB_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.GITLAB_TOKEN = 'gl-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'pull' },
        root,
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('GL-group_proj-1.md');
      expect(pulled.documents[0]?.content).toContain('Описание из GitLab');

      const writesBefore = seen.filter((s) => s.method !== 'GET').length;
      const dry = (await callTool(
        'sa_sync_jira',
        { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'push', dryRun: true },
        root,
      )) as { dryRun: boolean; pushed: number; audit: string[] };
      expect(dry.dryRun).toBe(true);
      expect(dry.pushed).toBe(1);
      expect(dry.audit.length).toBe(1);
      // dryRun не пишет в трекер.
      expect(seen.filter((s) => s.method !== 'GET').length).toBe(writesBefore);

      const pushed = (await callTool(
        'sa_sync_jira',
        { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'push' },
        root,
      )) as { pushed: number; updated: number; created: number };
      expect(pushed.pushed).toBe(1);
      expect(pushed.updated).toBe(1);
      expect(seen.some((s) => s.method === 'PUT' && s.url?.includes('/issues/1'))).toBe(true);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      gl.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira tracker=ado — WIQL pull, JSON Patch push и dryRun на локальном стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; url?: string; body: string }[] = [];
    const ado = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, body });
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/_apis/wit/wiql')) {
          res.end(JSON.stringify({ workItems: [{ id: 42, url: 'http://ado/42' }] }));
        } else if (req.url?.includes('/_apis/wit/workitems?ids=')) {
          res.end(
            JSON.stringify({
              value: [
                {
                  id: 42,
                  fields: {
                    'System.Id': 42,
                    'System.Title': 'История',
                    'System.Description': '<p>Описание из ADO</p>',
                    'System.State': 'New',
                    'System.WorkItemType': 'User Story',
                  },
                },
              ],
            }),
          );
        } else {
          res.end(JSON.stringify({ id: 43 }));
        }
      });
    });
    await new Promise<void>((r) => ado.listen(0, '127.0.0.1', () => r()));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-ado-'));
    const saved = { ...process.env };
    try {
      const port = (ado.address() as { port: number }).port;
      process.env.AZURE_DEVOPS_BASE_URL = `http://127.0.0.1:${port}/my-org`;
      process.env.AZURE_DEVOPS_TOKEN = 'ado-pat';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { tracker: 'ado', projectKey: 'MyProj', syncMode: 'pull' },
        root,
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('ADO-MyProj-42.md');
      expect(pulled.documents[0]?.content).toContain('Описание из ADO');
      expect(seen.some((s) => s.url?.includes('/MyProj/_apis/wit/wiql'))).toBe(true);
      const writesBefore = seen.filter((s) => s.method === 'PATCH' || s.method === 'POST').length;
      const dry = (await callTool(
        'sa_sync_jira',
        { tracker: 'azure-devops', projectKey: 'MyProj', syncMode: 'push', dryRun: true },
        root,
      )) as { dryRun: boolean; pushed: number };
      expect(dry.dryRun).toBe(true);
      expect(dry.pushed).toBe(1);
      expect(seen.filter((s) => s.method === 'PATCH' || s.method === 'POST').length).toBe(
        writesBefore + 1, // только WIQL POST
      );
      const pushed = (await callTool(
        'sa_sync_jira',
        { tracker: 'ado', projectKey: 'MyProj', syncMode: 'push' },
        root,
      )) as { pushed: number; updated: number; created: number };
      expect(pushed.updated).toBe(1);
      expect(seen.some((s) => s.method === 'PATCH' && s.url?.includes('/workitems/42'))).toBe(true);
      const patch = seen.find((s) => s.method === 'PATCH');
      expect(patch?.body).toContain('/fields/System.Title');
      expect(patch?.body).toContain('replace');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      ado.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira tracker=confluence — pull pages, versioned PUT push и dryRun на локальном стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; url?: string; body: string; auth?: string }[] = [];
    const cf = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({ method: req.method, url: req.url, body, auth: req.headers.authorization });
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.method === 'GET') {
          res.end(
            JSON.stringify({
              results: [
                {
                  id: '777',
                  title: 'История',
                  version: { number: 3 },
                  body: { storage: { value: '<p>Описание из Confluence</p>' } },
                },
              ],
            }),
          );
        } else {
          res.end(JSON.stringify({ id: '778' }));
        }
      });
    });
    await new Promise<void>((r) => cf.listen(0, '127.0.0.1', () => r()));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-confluence-'));
    const saved = { ...process.env };
    try {
      const port = (cf.address() as { port: number }).port;
      process.env.CONFLUENCE_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.CONFLUENCE_TOKEN = 'cf-pat';
      delete process.env.CONFLUENCE_EMAIL;
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { tracker: 'confluence', projectKey: 'DEV', syncMode: 'pull' },
        root,
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('CF-DEV-777.md');
      expect(pulled.documents[0]?.content).toContain('Описание из Confluence');
      expect(seen[0]?.auth).toBe('Bearer cf-pat');
      const writesBefore = seen.filter((s) => s.method !== 'GET').length;
      const dry = (await callTool(
        'sa_sync_jira',
        { tracker: 'confluence', projectKey: 'DEV', syncMode: 'push', dryRun: true },
        root,
      )) as { dryRun: boolean; pushed: number };
      expect(dry.dryRun).toBe(true);
      expect(dry.pushed).toBe(1);
      expect(seen.filter((s) => s.method !== 'GET').length).toBe(writesBefore);
      const pushed = (await callTool(
        'sa_sync_jira',
        { tracker: 'confluence', projectKey: 'DEV', syncMode: 'push' },
        root,
      )) as { pushed: number; updated: number; created: number };
      expect(pushed.updated).toBe(1);
      expect(seen.some((s) => s.method === 'PUT' && s.url?.includes('/content/777'))).toBe(true);
      expect(seen.find((s) => s.method === 'PUT')?.body).toContain('"number":4');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      cf.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira tracker=notion — database query pull, PATCH push и dryRun на локальном стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: { method?: string; url?: string; body: string; version?: string | string[] }[] = [];
    const notion = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push({
          method: req.method,
          url: req.url,
          body,
          version: req.headers['notion-version'],
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/query')) {
          res.end(
            JSON.stringify({
              results: [
                {
                  id: 'page-42',
                  properties: {
                    Name: { type: 'title', title: [{ plain_text: 'История' }] },
                    Описание: {
                      type: 'rich_text',
                      rich_text: [{ plain_text: 'Описание из Notion' }],
                    },
                    Статус: { type: 'select', select: { name: 'Новая' } },
                  },
                },
              ],
              has_more: false,
            }),
          );
        } else {
          res.end(JSON.stringify({ id: 'page-43' }));
        }
      });
    });
    await new Promise<void>((r) => notion.listen(0, '127.0.0.1', () => r()));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-notion-'));
    const saved = { ...process.env };
    try {
      const port = (notion.address() as { port: number }).port;
      process.env.NOTION_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.NOTION_TOKEN = 'secret_notion';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { tracker: 'notion', projectKey: 'db-123', syncMode: 'pull' },
        root,
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('NOTION-page-42.md');
      expect(pulled.documents[0]?.content).toContain('Описание из Notion');
      expect(seen[0]?.version).toBe('2022-06-28');
      const writesBefore = seen.filter((s) => s.method === 'PATCH').length;
      const dry = (await callTool(
        'sa_sync_jira',
        { tracker: 'notion', projectKey: 'db-123', syncMode: 'push', dryRun: true },
        root,
      )) as { dryRun: boolean; pushed: number };
      expect(dry.dryRun).toBe(true);
      expect(dry.pushed).toBe(1);
      expect(seen.filter((s) => s.method === 'PATCH').length).toBe(writesBefore);
      const pushed = (await callTool(
        'sa_sync_jira',
        { tracker: 'notion', projectKey: 'db-123', syncMode: 'push' },
        root,
      )) as { pushed: number; updated: number; created: number };
      expect(pushed.updated).toBe(1);
      expect(seen.some((s) => s.method === 'PATCH' && s.url?.includes('/v1/pages/page-42'))).toBe(
        true,
      );
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      notion.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira конфликт статусов — report/skip/sourceOfTruth=local', async () => {
    const { createServer: createHttp } = await import('node:http');
    const gl = createHttp((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            iid: 1,
            title: 'История',
            description: 'Описание из трекера',
            state: 'closed',
          },
          {
            iid: 2,
            title: 'Другая',
            description: 'Описание без конфликта',
            state: 'opened',
          },
        ]),
      );
    });
    await new Promise<void>((r) => gl.listen(0, '127.0.0.1', () => r()));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-conflict-'));
    const saved = { ...process.env };
    try {
      const port = (gl.address() as { port: number }).port;
      process.env.GITLAB_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.GITLAB_TOKEN = 'gl-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'local.md'),
        '---\nid: FR-001\ntype: prd\ntitle: История\nstatus: approved\n---\n\n# История\n\nЛокальное описание.\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n',
        'utf8',
      );
      const report = (await callTool(
        'sa_sync_jira',
        { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'pull' },
        root,
      )) as {
        conflicts: {
          path: string;
          trackerStatus: string;
          localStatus: string;
          resolution: string;
        }[];
        documents: { status: string }[];
      };
      expect(report.conflicts).toHaveLength(1);
      expect(report.conflicts[0]).toMatchObject({
        trackerStatus: 'closed',
        localStatus: 'approved',
      });
      expect(report.documents).toHaveLength(2);
      const skip = (await callTool(
        'sa_sync_jira',
        {
          tracker: 'gitlab',
          projectKey: 'group/proj',
          syncMode: 'pull',
          conflictPolicy: 'skip',
        },
        root,
      )) as { conflicts: unknown[]; pulled: number };
      expect(skip.pulled).toBe(1);
      expect(skip.conflicts).toHaveLength(1);
      const localWins = (await callTool(
        'sa_sync_jira',
        {
          tracker: 'gitlab',
          projectKey: 'group/proj',
          syncMode: 'pull',
          conflictPolicy: 'source-wins',
          sourceOfTruth: 'local',
        },
        root,
      )) as { documents: { status: string }[]; conflicts: { resolution: string }[] };
      expect(localWins.documents.find((d) => d.status === 'approved')).toBeDefined();
      expect(localWins.conflicts[0]?.resolution).toContain('локальный статус');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      gl.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.1: sa_sync_jira gitlab только с OIDC client_credentials (без GITLAB_TOKEN)', async () => {
    const { createServer: createHttp } = await import('node:http');
    let tokenHits = 0;
    let seenPrivateToken: string | undefined;
    const server = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/oauth/token')) {
          tokenHits++;
          expect(body).toContain('grant_type=client_credentials');
          res.end(JSON.stringify({ access_token: 'oidc-gitlab-token', expires_in: 3600 }));
          return;
        }
        seenPrivateToken = req.headers['private-token'] as string | undefined;
        res.end(
          JSON.stringify([
            { iid: 7, title: 'OIDC задача', description: 'Описание', state: 'opened' },
          ]),
        );
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-oidc-'));
    const saved = { ...process.env };
    try {
      const port = (server.address() as { port: number }).port;
      delete process.env.GITLAB_TOKEN;
      process.env.GITLAB_BASE_URL = `http://127.0.0.1:${port}`;
      delete process.env.SA_KIT_OIDC_TOKEN;
      process.env.SA_KIT_OIDC_TOKEN_URL = `http://127.0.0.1:${port}/oauth/token`;
      process.env.SA_KIT_OIDC_CLIENT_ID = 'sa-kit';
      process.env.SA_KIT_OIDC_CLIENT_SECRET = 's3cret';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { tracker: 'gitlab', projectKey: 'group/proj', syncMode: 'pull' },
        root,
      )) as { pulled: number };
      expect(pulled.pulled).toBe(1);
      expect(tokenHits).toBe(1);
      expect(seenPrivateToken).toBe('oidc-gitlab-token');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      server.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-01.3: эквивалентность MCP и core-runStructural для одного документа', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-equiv-'));
    try {
      const { runStructural, loadConfig } = await import('../../src/core/index.js');
      const { readFileSync: rf } = await import('node:fs');
      const us =
        '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n';
      const ref = us
        .replace('id: US-001', 'id: US-002')
        .replace('Как пользователь', 'См. US-001 и US-999. Как пользователь');
      writeFileSync(join(root, 'us.md'), us, 'utf8');
      writeFileSync(join(root, 'ref.md'), ref, 'utf8');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      const viaMcp = (await callTool('sa_lint_structural', { path: 'ref.md' }, root)) as {
        files: {
          diagnostics: { ruleId: string; severity: string; message: string; range: unknown }[];
        }[];
      };
      const cfg = loadConfig(root).config;
      const expected = runStructural(
        [
          { path: 'us.md', source: rf(join(root, 'us.md'), 'utf8') },
          { path: 'ref.md', source: rf(join(root, 'ref.md'), 'utf8') },
        ],
        cfg,
      ).files.find((f) => f.path === 'ref.md');
      expect(viaMcp.files[0]?.diagnostics).toEqual(expected?.diagnostics);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-35.3: sa_sync_jira без кредов называет отсутствующие env для всех коннекторов', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-noenv-'));
    const saved = { ...process.env };
    try {
      for (const key of [
        'JIRA_BASE_URL',
        'JIRA_EMAIL',
        'JIRA_API_TOKEN',
        'YOUTRACK_BASE_URL',
        'YOUTRACK_TOKEN',
        'GITLAB_BASE_URL',
        'GITLAB_TOKEN',
        'AZURE_DEVOPS_BASE_URL',
        'AZURE_DEVOPS_TOKEN',
        'CONFLUENCE_BASE_URL',
        'CONFLUENCE_TOKEN',
        'NOTION_TOKEN',
      ]) {
        delete process.env[key];
      }
      await expect(
        callTool('sa_sync_jira', { projectKey: 'PROJ', tracker: 'jira' }, root),
      ).rejects.toThrow(/JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN/);
      await expect(
        callTool('sa_sync_jira', { projectKey: 'PROJ', tracker: 'youtrack' }, root),
      ).rejects.toThrow(/YOUTRACK_BASE_URL, YOUTRACK_TOKEN/);
      await expect(
        callTool('sa_sync_jira', { projectKey: 'group/proj', tracker: 'gitlab' }, root),
      ).rejects.toThrow(/GITLAB_BASE_URL, GITLAB_TOKEN/);
      await expect(
        callTool('sa_sync_jira', { projectKey: 'MyProj', tracker: 'ado' }, root),
      ).rejects.toThrow(/AZURE_DEVOPS_BASE_URL, AZURE_DEVOPS_TOKEN/);
      await expect(
        callTool('sa_sync_jira', { projectKey: 'DEV', tracker: 'confluence' }, root),
      ).rejects.toThrow(/CONFLUENCE_BASE_URL, CONFLUENCE_TOKEN/);
      await expect(
        callTool('sa_sync_jira', { projectKey: 'db-123', tracker: 'notion' }, root),
      ).rejects.toThrow(/NOTION_TOKEN/);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('F-13.2: sa_sync_jira с tracker=youtrack на локальном стабе', async () => {
    const { createServer: createHttp } = await import('node:http');
    const seen: string[] = [];
    const yt = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        seen.push(`${req.method} ${req.url}`);
        res.writeHead(req.method === 'POST' ? 201 : 200, { 'content-type': 'application/json' });
        if (req.url?.startsWith('/api/issues') && req.method === 'GET') {
          res.end(
            JSON.stringify([
              { idReadable: 'PROJ-3', summary: 'Задача YouTrack', description: 'Описание' },
            ]),
          );
        } else {
          res.end(JSON.stringify({ id: '1-1', idReadable: 'PROJ-100' }));
        }
      });
    });
    await new Promise<void>((r) => yt.listen(0, '127.0.0.1', r));
    const saved = { ...process.env };
    try {
      const port = (yt.address() as { port: number }).port;
      process.env.YOUTRACK_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.YOUTRACK_TOKEN = 'yt-token';
      const pulled = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'pull', tracker: 'youtrack' },
        mkdtempSync(join(tmpdir(), 'sa-kit-yt-')),
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(1);
      expect(pulled.documents[0]?.path).toBe('PROJ-3.md');
      expect(pulled.documents[0]?.content).toContain('Задача YouTrack');
      expect(seen.some((s) => s.startsWith('GET /api/issues'))).toBe(true);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      yt.close();
    }
  });

  it('P0-16: sa_sync_jira уважает privacy, валидирует projectKey и идемпотентен', async () => {
    const { createServer: createHttp } = await import('node:http');
    const issues: { key: string; fields: Record<string, unknown> }[] = [];
    let postCount = 0;
    let putCount = 0;
    const jira = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url?.startsWith('/rest/api/3/search') && req.method === 'GET') {
          res.end(JSON.stringify({ issues }));
          return;
        }
        if (req.url?.startsWith('/rest/api/3/issue/') && req.method === 'PUT') {
          putCount++;
          const key = decodeURIComponent(req.url.split('/').pop() ?? '');
          const parsed = JSON.parse(body) as { fields: Record<string, unknown> };
          const hit = issues.find((i) => i.key === key);
          if (hit) hit.fields = { ...hit.fields, ...parsed.fields };
          res.statusCode = 204;
          res.end();
          return;
        }
        if (req.url === '/rest/api/3/issue' && req.method === 'POST') {
          postCount++;
          const parsed = JSON.parse(body) as { fields: Record<string, unknown> };
          const key = `PROJ-${100 + issues.length}`;
          issues.push({
            key,
            fields: { ...parsed.fields, summary: parsed.fields.summary, status: { name: 'To Do' } },
          });
          res.statusCode = 201;
          res.end(JSON.stringify({ key }));
          return;
        }
        res.end('{}');
      });
    });
    await new Promise<void>((r) => jira.listen(0, '127.0.0.1', r));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-jira-idem-'));
    const saved = { ...process.env };
    try {
      const port = (jira.address() as { port: number }).port;
      process.env.JIRA_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.JIRA_EMAIL = 'agent@example.com';
      process.env.JIRA_API_TOKEN = 'secret-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'us.md'),
        '---\nid: US-001\ntype: user-story\ntitle: История\nstatus: draft\n---\n\n# История\n\nКак пользователь, я хочу действие, чтобы была польза.\n\n## Критерии приёмки\n\n- AC1: done\n\n## Негативный сценарий\n\nОшибка ввода.\n',
        'utf8',
      );
      const first = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'push' },
        root,
      )) as { created: number; updated: number; pushed: number };
      expect(first).toMatchObject({ created: 1, updated: 0, pushed: 1 });
      const second = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'push' },
        root,
      )) as { created: number; updated: number; pushed: number };
      expect(second).toMatchObject({ created: 0, updated: 1, pushed: 1 });
      expect(postCount).toBe(1);
      expect(putCount).toBe(1);

      await expect(
        callTool('sa_sync_jira', { projectKey: 'PROJ OR 1=1', syncMode: 'pull' }, root),
      ).rejects.toThrow(/projectKey/);

      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'], privacy: 'local-only' }),
        'utf8',
      );
      process.env.JIRA_BASE_URL = 'http://example.invalid';
      await expect(
        callTool('sa_sync_jira', { projectKey: 'PROJ', syncMode: 'pull' }, root),
      ).rejects.toThrow(/privacy=local-only/);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      jira.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-43: пагинация Jira >100, враждебный key, --- в описании и split коллекций', async () => {
    const { createServer: createHttp } = await import('node:http');
    const allIssues = Array.from({ length: 125 }, (_, i) => ({
      key: i === 0 ? 'x/../evil\nstatus: hacked' : `PROJ-${i}`,
      fields: {
        summary: `Задача ${i}`,
        description: 'Первая строка\n---\nВторая строка\n---\nКонец\n',
        issuetype: { name: 'Story' },
        status: { name: 'To Do' },
      },
    }));
    const searchCalls: string[] = [];
    const pushedBodies: string[] = [];
    const jira = createHttp((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c.toString('utf8')));
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        if (req.url?.startsWith('/rest/api/3/search')) {
          searchCalls.push(req.url);
          const startAt = Number(new URL(`http://x${req.url}`).searchParams.get('startAt') ?? 0);
          res.end(
            JSON.stringify({
              total: allIssues.length,
              issues: allIssues.slice(startAt, startAt + 100),
            }),
          );
          return;
        }
        if (req.url === '/rest/api/3/issue' && req.method === 'POST') {
          pushedBodies.push(body);
          res.statusCode = 201;
          res.end(JSON.stringify({ key: 'PROJ-NEW' }));
          return;
        }
        res.statusCode = 204;
        res.end();
      });
    });
    await new Promise<void>((r) => jira.listen(0, '127.0.0.1', r));
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-jira-p2-43-'));
    const saved = { ...process.env };
    try {
      const port = (jira.address() as { port: number }).port;
      process.env.JIRA_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.JIRA_EMAIL = 'agent@example.com';
      process.env.JIRA_API_TOKEN = 'secret-token';
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'], collections: { enabled: true } }),
        'utf8',
      );
      writeFileSync(
        join(root, 'requirements.md'),
        '# Требования\n\n### FR-01 — Первое\n\nСистема показывает слоты.\n\n### FR-02 — Второе\n\nСистема считает сумму.\n',
        'utf8',
      );
      const pulled = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'pull' },
        root,
      )) as {
        pulled: number;
        documents: { path: string; content: string }[];
      };
      expect(pulled.pulled).toBe(125);
      expect(searchCalls.length).toBe(2);
      const hostile = pulled.documents[0];
      expect(hostile?.path).toBe('x___evil_status__hacked.md');
      expect(hostile?.content).toContain('id: "x___evil_status__hacked"');
      expect(hostile?.content).toContain('\n--- \nВторая строка\n--- \nКонец');
      // ровно две строки `---` — границы frontmatter; в теле.description они нейтрализованы.
      expect(hostile?.content.match(/^---$/gm)).toHaveLength(2);

      const pushed = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'push' },
        root,
      )) as { created: number };
      expect(pushed.created).toBe(2);
      expect(pushedBodies.some((b) => b.includes('FR-01'))).toBe(true);
      expect(pushedBodies.some((b) => b.includes('FR-02'))).toBe(true);
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      jira.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-43: пагинация YouTrack $skip/$top >100 и санитизация ключа', async () => {
    const { createServer: createHttp } = await import('node:http');
    const all = Array.from({ length: 105 }, (_, i) => ({
      idReadable: i === 0 ? 'evil/../key:1' : `PROJ-${i}`,
      summary: `Задача ${i}`,
      description: 'Описание',
    }));
    const skips: string[] = [];
    const yt = createHttp((req, res) => {
      skips.push(req.url ?? '');
      const url = new URL(`http://x${req.url}`);
      const skip = Number(url.searchParams.get('$skip') ?? 0);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(all.slice(skip, skip + 100)));
    });
    await new Promise<void>((r) => yt.listen(0, '127.0.0.1', r));
    const saved = { ...process.env };
    try {
      const port = (yt.address() as { port: number }).port;
      process.env.YOUTRACK_BASE_URL = `http://127.0.0.1:${port}`;
      process.env.YOUTRACK_TOKEN = 'yt-token';
      const pulled = (await callTool(
        'sa_sync_jira',
        { projectKey: 'PROJ', syncMode: 'pull', tracker: 'youtrack' },
        mkdtempSync(join(tmpdir(), 'sa-kit-yt-p2-43-')),
      )) as { pulled: number; documents: { path: string; content: string }[] };
      expect(pulled.pulled).toBe(105);
      expect(skips.length).toBe(2);
      expect(pulled.documents[0]?.path).toBe('evil___key_1.md');
      expect(pulled.documents[0]?.content).toContain('id: "evil___key_1"');
    } finally {
      Object.keys(process.env).forEach((k) => {
        if (!(k in saved)) delete process.env[k];
      });
      Object.assign(process.env, saved);
      yt.close();
    }
  });

  it('P1-23: sa_apply_fix проверяет docHash и не затирает изменённый файл', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-toctou-'));
    try {
      const file = join(root, 'a.md');
      const original = '---\ntitle: T\n---\n\n# T\n\nТекст.\n';
      writeFileSync(file, original, 'utf8');
      const plan = (await callTool('sa_plan_fixes', { path: 'a.md' }, root)) as {
        docHash: string;
      };
      expect(plan.docHash).toMatch(/^[0-9a-f]{64}$/);
      const edited = `${original}\nПравка пользователя.\n`;
      writeFileSync(file, edited, 'utf8');
      await expect(
        callTool('sa_apply_fix', { path: 'a.md', docHash: plan.docHash }, root),
      ).rejects.toThrow(/docHash/);
      expect(readFileSync(file, 'utf8')).toBe(edited);
      const applied = (await callTool(
        'sa_apply_fix',
        { path: 'a.md', docHash: createHash('sha256').update(edited).digest('hex') },
        root,
      )) as { changed: boolean };
      expect(applied.changed).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P0-17: sa_apply_fix не ломает документ-коллекцию', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-coll-'));
    try {
      const file = join(root, 'collection.md');
      const source =
        '# Спецификация\n\n### FR-01\n\nСистема должна показывать отчёт.\n\n### FR-02\n\nСистема должна сохранять отчёт.\n';
      writeFileSync(file, source, 'utf8');
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ include: ['*.md'], privacy: 'local-only' }),
        'utf8',
      );
      const res = (await callTool('sa_apply_fix', { path: 'collection.md' }, root)) as {
        changed: boolean;
        skippedReason?: string;
      };
      expect(res.changed).toBe(false);
      expect(res.skippedReason).toContain('коллекция');
      expect(readFileSync(file, 'utf8')).toBe(source);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('неизвестный инструмент отклоняется', async () => {
    await expect(client.callTool({ name: 'sa_nope', arguments: {} })).rejects.toThrow();
  });
});
