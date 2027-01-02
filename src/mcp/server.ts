import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { CORE_VERSION } from '../core/index.js';
import {
  DOMAIN_PROFILE_NAMES,
  type DomainPromptKind,
  domainResourceContent,
  getDomainPromptMessages,
} from './domain-prompts.js';
import { callInterview, callSemanticReview, type McpHostBridge } from './host-tools.js';
import { callTool, getInterviewMessages, getPromptMessages, readResourceContent } from './tools.js';

export interface McpDeps {
  rootDir?: string;
}

async function runTool(name: string, args: unknown, root: string) {
  const record = (args ?? {}) as Record<string, unknown>;
  try {
    const payload = (await callTool(name, record, root)) as Record<string, unknown>;
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  } catch (err) {
    return {
      content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }],
      isError: true as const,
    };
  }
}

async function runHostTool(fn: () => Promise<Record<string, unknown>>): Promise<{
  content: { type: 'text'; text: string }[];
  structuredContent: Record<string, unknown>;
  isError?: true;
}> {
  try {
    const payload = await fn();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
      structuredContent: payload,
    };
  } catch (err) {
    return {
      content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }],
      structuredContent: { error: err instanceof Error ? err.message : String(err) },
      isError: true as const,
    };
  }
}

export function createServer(deps: McpDeps = {}): McpServer {
  const root = resolve(deps.rootDir ?? process.cwd());
  const server = new McpServer({ name: 'sa-kit', version: CORE_VERSION });

  server.registerTool(
    'sa_lint_structural',
    {
      description: 'Структурная проверка требования (детерминированно, без LLM): правила SA-STR-*',
      inputSchema: z.object({
        path: z.string().optional().describe('Путь к .md внутри воркспейса'),
        content: z.string().optional().describe('Текст документа вместо файла'),
      }),
    },
    async (args) => runTool('sa_lint_structural', args, root),
  );

  server.registerTool(
    'sa_semantic_start',
    {
      description: 'Шаг 1 семантики хостом: вернуть промпт и JSON-схему для модели клиента',
      inputSchema: z.object({
        path: z.string().optional(),
        content: z.string().optional(),
      }),
    },
    async (args) => runTool('sa_semantic_start', args, root),
  );

  server.registerTool(
    'sa_semantic_submit',
    {
      description:
        'Шаг 2 семантики хостом: принять findings модели, провалидировать по тексту и смержить со структурным отчётом',
      inputSchema: z.object({
        path: z.string().optional(),
        content: z.string().optional(),
        findings: z
          .unknown()
          .describe('Массив {ruleId, severity, message, evidenceQuote} или {"findings":[...]}'),
        docHash: z
          .string()
          .optional()
          .describe('Хеш из sa_semantic_start; при несовпадении submit отклоняется (TOCTOU)'),
        allowErrorSeverity: z.boolean().optional(),
      }),
    },
    async (args) => runTool('sa_semantic_submit', args, root),
  );

  server.registerTool(
    'sa_semantic_start_batch',
    {
      description: 'Шаг 1 пакетной семантики хостом: промпт сразу по нескольким документам (до 10)',
      inputSchema: z.object({
        paths: z.array(z.string()).min(1).max(10).describe('Пути документов внутри воркспейса'),
      }),
    },
    async (args) => runTool('sa_semantic_start_batch', args, root),
  );

  server.registerTool(
    'sa_semantic_submit_batch',
    {
      description:
        'Шаг 2 пакетной семантики хостом: findings по каждому документу, валидация цитат и общий отчёт',
      inputSchema: z.object({
        documents: z
          .array(
            z.object({
              path: z.string().optional(),
              content: z.string().optional(),
              docHash: z.string().optional(),
              findings: z.unknown(),
            }),
          )
          .min(1)
          .max(10),
        allowErrorSeverity: z.boolean().optional(),
      }),
    },
    async (args) => runTool('sa_semantic_submit_batch', args, root),
  );

  server.registerTool(
    'sa_semantic_review',
    {
      description:
        'F-69.1: семантическое ревью в один вызов через host sampling (sampling/createMessage); без capability — честный ответ про start/submit',
      inputSchema: z.object({
        path: z.string().optional(),
        content: z.string().optional(),
      }),
    },
    async (args, ctx) => {
      // В stateful stdio / современном HTTP capability берётся из initialize;
      // в stateless legacy HTTP её нет — честно возвращаем fallback без server→client запроса.
      const caps = server.server.getClientCapabilities();
      const bridge: McpHostBridge = {
        supportsSampling: Boolean(
          caps?.sampling && typeof ctx.mcpReq?.requestSampling === 'function',
        ),
        requestSampling: (params) =>
          ctx.mcpReq.requestSampling(params as Parameters<typeof ctx.mcpReq.requestSampling>[0]),
        supportsElicitation: Boolean(
          caps?.elicitation && typeof ctx.mcpReq?.elicitInput === 'function',
        ),
        elicitInput: (params) =>
          ctx.mcpReq.elicitInput(params as Parameters<typeof ctx.mcpReq.elicitInput>[0]),
      };
      return runHostTool(() => callSemanticReview(bridge, args, root));
    },
  );

  server.registerTool(
    'sa_interview',
    {
      description:
        'F-69.2: интервью в один вызов через host elicitation (elicitation/create): вопросы из диагностик → черновик по draft-контракту',
      inputSchema: z.object({
        path: z.string().optional(),
        content: z.string().optional(),
      }),
    },
    async (args, ctx) => {
      // В stateful stdio / современном HTTP capability берётся из initialize;
      // в stateless legacy HTTP её нет — честно возвращаем fallback без server→client запроса.
      const caps = server.server.getClientCapabilities();
      const bridge: McpHostBridge = {
        supportsSampling: Boolean(
          caps?.sampling && typeof ctx.mcpReq?.requestSampling === 'function',
        ),
        requestSampling: (params) =>
          ctx.mcpReq.requestSampling(params as Parameters<typeof ctx.mcpReq.requestSampling>[0]),
        supportsElicitation: Boolean(
          caps?.elicitation && typeof ctx.mcpReq?.elicitInput === 'function',
        ),
        elicitInput: (params) =>
          ctx.mcpReq.elicitInput(params as Parameters<typeof ctx.mcpReq.elicitInput>[0]),
      };
      return runHostTool(() => callInterview(bridge, args, root));
    },
  );

  server.registerTool(
    'sa_draft_start',
    {
      description:
        'Шаг 1 черновиков хостом (F-36): промпт и JSON-схема для модели клиента; файлы не пишутся',
      inputSchema: z.object({
        kind: z
          .enum(['ac-from-story', 'tc-from-ac', 'gap-questions', 'meeting-summary'])
          .describe('Вид черновика'),
        path: z.string().optional(),
        content: z.string().optional(),
      }),
    },
    async (args) => runTool('sa_draft_start', args, root),
  );

  server.registerTool(
    'sa_draft_submit',
    {
      description:
        'Шаг 2 черновиков хостом (F-36): валидация evidenceQuote по источнику; возвращает только проверенные кандидаты, файлы не пишутся',
      inputSchema: z.object({
        kind: z
          .enum(['ac-from-story', 'tc-from-ac', 'gap-questions', 'meeting-summary'])
          .optional(),
        path: z.string().optional(),
        content: z.string().optional(),
        proposal: z
          .unknown()
          .describe('{"items":[{text, evidenceQuote}]} или массив пунктов от модели'),
        docHash: z
          .string()
          .optional()
          .describe('Хеш из sa_draft_start; при несовпадении submit отклоняется (TOCTOU)'),
      }),
    },
    async (args) => runTool('sa_draft_submit', args, root),
  );

  server.registerTool(
    'sa_list_rules',
    {
      description: 'Список правил SA-STR-* и SA-SEM-*',
      inputSchema: z.object({}),
    },
    async (args) => runTool('sa_list_rules', args, root),
  );

  server.registerTool(
    'sa_trace_requirements',
    {
      description: 'Трассировка требование → тесты поиском ID в коде',
      inputSchema: z.object({
        root: z
          .string()
          .optional()
          .describe('Корень кодовой базы внутри воркспейса (по умолчанию корень)'),
        includeDocs: z
          .boolean()
          .optional()
          .describe('Учитывать markdown тест-кейсы (TC-разделы) как источники трасс'),
        junitFiles: z
          .array(z.string())
          .optional()
          .describe('Пути JUnit XML отчётов реальных прогонов внутри воркспейса'),
      }),
    },
    async (args) => runTool('sa_trace_requirements', args, root),
  );

  server.registerTool(
    'sa_trace_impact',
    {
      description: 'Транзитивный impact изменения узла графа требований (F-30.3)',
      inputSchema: z.object({
        id: z.string().describe('ID узла графа (например, FR-01)'),
      }),
    },
    async (args) => runTool('sa_trace_impact', args, root),
  );

  server.registerTool(
    'sa_trace_gaps',
    {
      description: 'Пробелы покрытия: без тестов, AC без TC, orphan-тесты, циклы связей (F-30.3)',
      inputSchema: z.object({
        root: z.string().optional(),
        includeDocs: z.boolean().optional(),
        junitFiles: z.array(z.string()).optional(),
      }),
    },
    async (args) => runTool('sa_trace_gaps', args, root),
  );

  server.registerTool(
    'sa_trace_matrix',
    {
      description: 'Матрица требование×тест и AC×TC по трейсеру (F-32.3 QA-контур)',
      inputSchema: z.object({
        root: z.string().optional(),
        includeDocs: z.boolean().optional(),
        junitFiles: z.array(z.string()).optional(),
      }),
    },
    async (args) => runTool('sa_trace_matrix', args, root),
  );

  server.registerTool(
    'sa_plan_fixes',
    {
      description:
        'План детерминированных авто-фиксов (--fix-аналоги): ничего не пишет, возвращает новый источник',
      inputSchema: z.object({
        path: z.string().optional(),
        content: z.string().optional(),
        onlyRule: z
          .string()
          .optional()
          .describe('Применять только фикс одного правила, например SA-STR-001'),
      }),
    },
    async (args) => runTool('sa_plan_fixes', args, root),
  );

  server.registerTool(
    'sa_apply_fix',
    {
      description: 'Применить авто-фиксы к файлу внутри воркспейса и записать результат',
      inputSchema: z.object({
        path: z.string(),
        onlyRule: z.string().optional(),
        docHash: z.string().optional(),
      }),
    },
    async (args) => runTool('sa_apply_fix', args, root),
  );

  server.registerTool(
    'sa_baseline',
    {
      description:
        'Baseline нарушений: create — записать текущий отчёт, apply — подавить известные нарушения',
      inputSchema: z.object({
        action: z.enum(['create', 'apply']).optional(),
        path: z.string().optional().describe('Путь baseline (по умолчанию .sa-kit-baseline.json)'),
      }),
    },
    async (args) => runTool('sa_baseline', args, root),
  );

  server.registerTool(
    'sa_sync_jira',
    {
      description:
        'СЕТЕВОЙ инструмент: синхронизация требований с Jira/YouTrack/GitLab/Azure DevOps/Confluence/Notion (push/pull/bidirectional, dryRun). Требует privacy=standard и креды из env; при privacy=local-only доступен только loopback-стаб.',
      inputSchema: z.object({
        projectKey: z.string(),
        syncMode: z.enum(['push', 'pull', 'bidirectional']).optional(),
        tracker: z
          .enum([
            'jira',
            'youtrack',
            'gitlab',
            'ado',
            'azure-devops',
            'confluence',
            'notion',
            'yandex',
            'yandex-tracker',
            'kaiten',
          ])
          .optional(),
        dryRun: z.boolean().optional(),
        /** F-35.1: политика конфликтов статусов и источник истины. */
        conflictPolicy: z.enum(['report', 'skip', 'source-wins']).optional(),
        sourceOfTruth: z.enum(['tracker', 'local']).optional(),
      }),
    },
    async (args) => runTool('sa_sync_jira', args, root),
  );

  server.registerTool(
    'sa_graph_query',
    {
      description:
        'Запросы к графу требований (F-47): GQL-lite query (impact/deps/without/cycles/orphans/hotspots), whatIf — последствия удаления, selectTests — выбор тестов по impact, hotspots — риск-узлы',
      inputSchema: z.object({
        query: z
          .string()
          .optional()
          .describe(
            'impact <ID> | deps <ID> | without <PATTERN> <RELATION|any> <PATTERN> | cycles [RELATION] | orphans | hotspots [N]',
          ),
        whatIf: z.string().optional().describe('ID узла для what-if удаления'),
        selectTests: z.string().optional().describe('ID узла для выбора тестов по impact'),
        hotspots: z
          .union([z.boolean(), z.number()])
          .optional()
          .describe('true или N — топ узлов по степени'),
      }),
    },
    async (args) => runTool('sa_graph_query', args, root),
  );

  server.registerTool(
    'sa_init_template',
    {
      description: 'Получить шаблон требования (читает, ничего не пишет)',
      inputSchema: z.object({
        type: z.enum(['user-story', 'use-case', 'prd']).optional(),
        target: z.enum(['speckit', 'openspec', 'gost', 'ears']).optional(),
      }),
    },
    async (args) => runTool('sa_init_template', args, root),
  );

  server.registerPrompt(
    'review-requirement',
    {
      description: 'Промпт семантического ревью требования для модели хоста',
      argsSchema: z.object({
        path: z.string().optional().describe('Путь к .md в воркспейсе'),
        content: z.string().optional().describe('Текст документа'),
      }),
    },
    async (args) => getPromptMessages(args as unknown as Record<string, unknown>, root),
  );

  server.registerPrompt(
    'analyst-interview',
    {
      description:
        'Вопросы интервьюера аналитика по диагностикам документа (F-36.3); ответы — только после подтверждения человеком',
      argsSchema: z.object({
        path: z.string().optional().describe('Путь к .md в воркспейсе'),
        content: z.string().optional().describe('Текст документа'),
      }),
    },
    async (args) => getInterviewMessages(args as unknown as Record<string, unknown>, root),
  );

  // F-62.1: 7 доменных профилей × 3 сценария (elicitation/review/interview).
  for (const domain of DOMAIN_PROFILE_NAMES) {
    for (const kind of ['elicitation', 'review', 'interview'] as const) {
      server.registerPrompt(
        `${domain}-${kind}`,
        {
          description: `Доменный промпт «${domain}»: ${kind} (профиль — не сертификация; ничего не пишет)`,
          argsSchema: z.object({
            path: z.string().optional().describe('Путь к .md в воркспейсе'),
            content: z.string().optional().describe('Текст документа'),
          }),
        },
        async (args) =>
          getDomainPromptMessages(
            domain,
            kind as DomainPromptKind,
            args as unknown as Record<string, unknown>,
            root,
          ),
      );
    }
  }

  const registerStatic = (name: string, uri: string, mimeType: string, title: string): void => {
    server.registerResource(name, uri, { title, mimeType }, async (u) => ({
      contents: [readResourceContent(u.href)],
    }));
  };
  registerStatic('rules', 'sa-kit://rules', 'application/json', 'SA-Kit rules');
  registerStatic(
    'template:user-story',
    'sa-kit://templates/user-story',
    'text/markdown',
    'User story template',
  );
  registerStatic(
    'template:use-case',
    'sa-kit://templates/use-case',
    'text/markdown',
    'Use case template',
  );
  registerStatic('template:prd', 'sa-kit://templates/prd', 'text/markdown', 'PRD template');
  registerStatic(
    'config-schema',
    'sa-kit://config/schema',
    'application/json',
    'SA-Kit config JSON schema',
  );
  registerStatic('domains', 'sa-kit://domains', 'application/json', 'SA-Kit domain profiles');
  server.registerResource(
    'domain-profile',
    new ResourceTemplate('sa-kit://domains/{name}', { list: undefined }),
    { title: 'SA-Kit domain profile', mimeType: 'application/json' },
    async (u) => {
      const content = domainResourceContent(u.href);
      if (!content) throw new Error(`Ресурс не найден: ${u.href}`);
      return { contents: [content] };
    },
  );

  return server;
}

export async function startStdio(deps: McpDeps = {}): Promise<void> {
  console.error('sa-kit-mcp: listening on stdio');
  await serveStdio(() => createServer(deps));
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  if (process.argv.includes('--http')) {
    const { startHttpServer } = await import('./http.js');
    const port = Number(process.env.SA_KIT_MCP_PORT ?? '3000');
    const host = process.env.SA_KIT_MCP_HOST ?? '127.0.0.1';
    const allowedHosts = (process.env.SA_KIT_MCP_ALLOWED_HOSTS ?? '')
      .split(',')
      .map((h) => h.trim())
      .filter(Boolean);
    let running: Awaited<ReturnType<typeof startHttpServer>>;
    try {
      running = await startHttpServer({
        port,
        host,
        token: process.env.SA_KIT_MCP_TOKEN,
        allowedHosts,
        // P2-71: корень воркспейса можно задать явно, когда cwd процесса — не проект.
        rootDir: process.env.SA_KIT_ROOT_DIR || undefined,
      });
    } catch (err) {
      console.error(
        `sa-kit-mcp: не удалось поднять HTTP-сервер: ${err instanceof Error ? err.message : String(err)}`,
      );
      process.exit(1);
    }
    console.error(
      `sa-kit-mcp: http listening on http://${running.host}:${running.port}/mcp${
        process.env.SA_KIT_MCP_TOKEN
          ? ''
          : ' ВНИМАНИЕ: auth-токен не задан (SA_KIT_MCP_TOKEN) — инструменты MCP доступны без аутентификации; допустимо только на loopback'
      }`,
    );
  } else {
    await startStdio({ rootDir: process.env.SA_KIT_ROOT_DIR || undefined });
  }
}
