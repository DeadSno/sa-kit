import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import fg from 'fast-glob';
import {
  BATCH_FINDINGS_JSON_SCHEMA,
  buildSemanticBatchPrompt,
  buildSemanticPrompt,
  buildWorkspaceIndex,
  CORE_VERSION,
  configToJsonSchema,
  diagnosticsFromFindings,
  FINDINGS_JSON_SCHEMA,
  isTemplateType,
  listRuleDefinitions,
  loadConfig,
  mergeDiagnostics,
  parseDocument,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  TEMPLATES,
  traceRequirements,
  validateFindings,
} from '../core/index.js';

const MAX_DOC_BYTES = 512_000;
const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-03-26'];

export interface McpDeps {
  rootDir?: string;
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

function isWithin(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

function resolveConfined(root: string, rel: string): string {
  const abs = resolve(root, rel);
  if (!isWithin(root, abs)) throw new Error(`Путь вне корня воркспейса запрещён: ${rel}`);
  return abs;
}

interface DocInput {
  path: string;
  source: string;
}

function resolveDoc(root: string, args: Record<string, unknown>): DocInput {
  if (typeof args.content === 'string') {
    if (args.content.length > MAX_DOC_BYTES) throw new Error('Документ превышает лимит 512KB');
    return { path: typeof args.path === 'string' ? args.path : '<mcp>', source: args.content };
  }
  if (typeof args.path === 'string') {
    const abs = resolveConfined(root, args.path);
    const st = statSync(abs);
    if (!st.isFile()) throw new Error(`Не файл: ${args.path}`);
    if (st.size > MAX_DOC_BYTES) throw new Error('Документ превышает лимит 512KB');
    return { path: args.path, source: readFileSync(abs, 'utf8') };
  }
  throw new Error('Укажите content или path');
}

const TOOLS = [
  {
    name: 'sa_lint_structural',
    description: 'Структурная проверка требования (детерминированно, без LLM): правила SA-STR-*',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Путь к .md внутри воркспейса' },
        content: { type: 'string', description: 'Текст документа вместо файла' },
      },
    },
  },
  {
    name: 'sa_semantic_start',
    description: 'Шаг 1 семантики хостом: вернуть промпт и JSON-схему для модели клиента',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
      },
    },
  },
  {
    name: 'sa_semantic_submit',
    description:
      'Шаг 2 семантики хостом: принять findings модели, провалидировать по тексту и смержить со структурным отчётом',
    inputSchema: {
      type: 'object',
      required: ['findings'],
      properties: {
        path: { type: 'string' },
        content: { type: 'string' },
        findings: {
          description: 'Массив {ruleId, severity, message, evidenceQuote} или {"findings":[...]}',
        },
        allowErrorSeverity: {
          type: 'boolean',
          description:
            'Разрешить severity=error из модели (по умолчанию findings понижаются до warn)',
        },
      },
    },
  },
  {
    name: 'sa_semantic_start_batch',
    description:
      'Шаг 1 пакетной семантики хостом: промпт сразу по нескольким документам (до 10) и batch-схема',
    inputSchema: {
      type: 'object',
      required: ['paths'],
      properties: {
        paths: {
          type: 'array',
          items: { type: 'string' },
          description: 'Пути документов внутри воркспейса (до 10)',
        },
      },
    },
  },
  {
    name: 'sa_semantic_submit_batch',
    description:
      'Шаг 2 пакетной семантики хостом: findings по каждому документу, валидация цитат и общий отчёт воркспейса',
    inputSchema: {
      type: 'object',
      required: ['documents'],
      properties: {
        documents: {
          type: 'array',
          description: 'Элементы {path, findings} или {content, findings}',
        },
        allowErrorSeverity: { type: 'boolean' },
      },
    },
  },
  {
    name: 'sa_list_rules',
    description: 'Список правил SA-STR-* и SA-SEM-*',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'sa_trace_requirements',
    description: 'Трассировка требование → тесты поиском ID в коде',
    inputSchema: {
      type: 'object',
      properties: {
        root: {
          type: 'string',
          description: 'Корень кодовой базы внутри воркспейса (по умолчанию корень)',
        },
      },
    },
  },
  {
    name: 'sa_init_template',
    description: 'Получить шаблон требования (читает, ничего не пишет)',
    inputSchema: {
      type: 'object',
      required: ['type'],
      properties: { type: { type: 'string', enum: ['user-story', 'use-case', 'prd'] } },
    },
  },
];

async function callTool(
  name: string,
  args: Record<string, unknown>,
  root: string,
): Promise<unknown> {
  const config: SaKitConfig = loadConfig(root).config;
  switch (name) {
    case 'sa_lint_structural': {
      const doc = resolveDoc(root, args);
      return runStructural([{ path: doc.path, source: doc.source }], config);
    }
    case 'sa_semantic_start': {
      const doc = resolveDoc(root, args);
      const parsed = parseDocument(doc.path, doc.source);
      return {
        docHash: createHash('sha256').update(doc.source).digest('hex'),
        prompt: buildSemanticPrompt({
          id: parsed.frontmatter?.id ?? null,
          path: doc.path,
          source: doc.source,
        }),
        outputSchema: FINDINGS_JSON_SCHEMA,
        privacyNote:
          'sa-kit не отправляет документ в сеть в этом режиме; решает модель вашего MCP-клиента.',
      };
    }
    case 'sa_semantic_submit': {
      const doc = resolveDoc(root, args);
      const parsed = parseDocument(doc.path, doc.source);
      const validated = validateFindings(args.findings, doc.source, {
        allowErrorSeverity: args.allowErrorSeverity === true,
      });
      const structural = runStructural([{ path: doc.path, source: doc.source }], config);
      const diags = diagnosticsFromFindings(validated.findings, doc.source);
      const report = mergeDiagnostics(structural, doc.path, diags, config);
      return {
        report,
        semantic: { accepted: validated.findings.length, dropped: validated.dropped },
        requirementId: parsed.frontmatter?.id ?? null,
      };
    }
    case 'sa_semantic_start_batch': {
      const paths = args.paths;
      if (
        !Array.isArray(paths) ||
        paths.length === 0 ||
        paths.length > 10 ||
        paths.some((p) => typeof p !== 'string')
      ) {
        throw new Error('paths: массив из 1..10 строковых путей');
      }
      const docs = paths.map((p) => resolveDoc(root, { path: p as string }));
      if (docs.reduce((sum, d) => sum + d.source.length, 0) > 1_000_000) {
        throw new Error('Суммарный размер документов превышает лимит 1MB');
      }
      return {
        documents: docs.map((d) => ({
          path: d.path,
          docHash: createHash('sha256').update(d.source).digest('hex'),
        })),
        prompt: buildSemanticBatchPrompt(
          docs.map((d) => ({
            id: parseDocument(d.path, d.source).frontmatter?.id ?? null,
            path: d.path,
            source: d.source,
          })),
        ),
        outputSchema: BATCH_FINDINGS_JSON_SCHEMA,
        privacyNote:
          'sa-kit не отправляет документы в сеть в этом режиме; решает модель вашего MCP-клиента.',
      };
    }
    case 'sa_semantic_submit_batch': {
      const entries = args.documents;
      if (!Array.isArray(entries) || entries.length === 0 || entries.length > 10) {
        throw new Error('documents: массив из 1..10 элементов {path|content, findings}');
      }
      const items = entries.map((e) => {
        if (!e || typeof e !== 'object') throw new Error('Элемент documents должен быть объектом');
        const entry = e as Record<string, unknown>;
        return { entry, doc: resolveDoc(root, entry) };
      });
      if (items.reduce((sum, i) => sum + i.doc.source.length, 0) > 1_000_000) {
        throw new Error('Суммарный размер документов превышает лимит 1MB');
      }
      let report = runStructural(
        items.map((i) => ({ path: i.doc.path, source: i.doc.source })),
        config,
      );
      const perDocument: {
        path: string;
        requirementId: string | null;
        accepted: number;
        dropped: number;
      }[] = [];
      for (const { entry, doc } of items) {
        const validated = validateFindings(entry.findings, doc.source, {
          allowErrorSeverity: args.allowErrorSeverity === true,
        });
        report = mergeDiagnostics(
          report,
          doc.path,
          diagnosticsFromFindings(validated.findings, doc.source),
          config,
        );
        perDocument.push({
          path: doc.path,
          requirementId: parseDocument(doc.path, doc.source).frontmatter?.id ?? null,
          accepted: validated.findings.length,
          dropped: validated.dropped,
        });
      }
      return { report, perDocument };
    }
    case 'sa_list_rules':
      return {
        structural: listRuleDefinitions(),
        semantic: SEMANTIC_RULES.map((r) => ({
          id: r.id,
          title: r.title,
          defaultSeverity: 'warn',
        })),
      };
    case 'sa_trace_requirements': {
      const codeRoot = typeof args.root === 'string' ? resolveConfined(root, args.root) : root;
      const mdFiles = fg.sync(config.include, {
        cwd: root,
        ignore: config.exclude,
        absolute: true,
        onlyFiles: true,
      });
      const ids = [
        ...buildWorkspaceIndex(
          mdFiles.map((p) => parseDocument(p, readFileSync(p, 'utf8'))),
        ).keys(),
      ];
      return traceRequirements({ rootDir: codeRoot, requirementIds: ids, exclude: config.exclude });
    }
    case 'sa_init_template': {
      const type = typeof args.type === 'string' ? args.type : '';
      if (!isTemplateType(type)) throw new Error(`Неизвестный тип "${type}"`);
      return { type, template: TEMPLATES[type] };
    }
    default:
      throw new Error(`Неизвестный инструмент: ${name}`);
  }
}

export function createMcpHandler(deps: McpDeps = {}) {
  const root = resolve(deps.rootDir ?? process.cwd());

  async function handleMessage(msg: unknown): Promise<unknown> {
    const req = (msg ?? {}) as JsonRpcRequest;
    const hasId = req.id !== undefined;
    const ok = (result: unknown): unknown => ({ jsonrpc: '2.0', id: req.id, result });
    const err = (code: number, message: string): unknown => ({
      jsonrpc: '2.0',
      id: req.id ?? null,
      error: { code, message },
    });
    try {
      switch (req.method) {
        case 'initialize': {
          const requested = (req.params?.protocolVersion as string | undefined) ?? '';
          const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
            ? requested
            : '2025-03-26';
          return ok({
            protocolVersion,
            capabilities: {
              tools: { listChanged: false },
              prompts: { listChanged: false },
              resources: { listChanged: false },
            },
            serverInfo: { name: 'sa-kit', version: CORE_VERSION },
          });
        }
        case 'ping':
          return ok({});
        case 'notifications/initialized':
        case 'notifications/cancelled':
          return null;
        case 'tools/list':
          return ok({ tools: TOOLS });
        case 'tools/call': {
          const name = String(req.params?.name ?? '');
          const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
          try {
            const payload = await callTool(name, args, root);
            return ok({
              content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
              structuredContent: payload,
              isError: false,
            });
          } catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            return ok({
              content: [{ type: 'text', text: message }],
              structuredContent: { error: message },
              isError: true,
            });
          }
        }
        case 'prompts/list':
          return ok({
            prompts: [
              {
                name: 'review-requirement',
                description: 'Промпт семантического ревью требования для модели хоста',
                arguments: [
                  { name: 'path', description: 'Путь к .md в воркспейсе', required: false },
                  { name: 'content', description: 'Текст документа', required: false },
                ],
              },
            ],
          });
        case 'prompts/get': {
          const args = (req.params?.arguments ?? {}) as Record<string, string>;
          const doc = resolveDoc(root, args as Record<string, unknown>);
          const parsed = parseDocument(doc.path, doc.source);
          return ok({
            description: 'Semantic review prompt',
            messages: [
              {
                role: 'user',
                content: {
                  type: 'text',
                  text: buildSemanticPrompt({
                    id: parsed.frontmatter?.id ?? null,
                    path: doc.path,
                    source: doc.source,
                  }),
                },
              },
            ],
          });
        }
        case 'resources/list':
          return ok({
            resources: [
              { uri: 'sa-kit://rules', name: 'rules', mimeType: 'application/json' },
              {
                uri: 'sa-kit://templates/user-story',
                name: 'template:user-story',
                mimeType: 'text/markdown',
              },
              {
                uri: 'sa-kit://templates/use-case',
                name: 'template:use-case',
                mimeType: 'text/markdown',
              },
              { uri: 'sa-kit://templates/prd', name: 'template:prd', mimeType: 'text/markdown' },
              {
                uri: 'sa-kit://config/schema',
                name: 'config-schema',
                mimeType: 'application/json',
              },
            ],
          });
        case 'resources/read': {
          const uri = String(req.params?.uri ?? '');
          const read = (mimeType: string, text: string): unknown =>
            ok({ contents: [{ uri, mimeType, text }] });
          if (uri === 'sa-kit://rules') {
            return read(
              'application/json',
              JSON.stringify(
                { structural: listRuleDefinitions(), semantic: SEMANTIC_RULES },
                null,
                2,
              ),
            );
          }
          if (uri === 'sa-kit://config/schema') {
            return read('application/json', JSON.stringify(configToJsonSchema(), null, 2));
          }
          const m = uri.match(/^sa-kit:\/\/templates\/(user-story|use-case|prd)$/);
          if (m?.[1] && isTemplateType(m[1])) return read('text/markdown', TEMPLATES[m[1]]);
          return err(-32002, `Ресурс не найден: ${uri}`);
        }
        default:
          return hasId ? err(-32601, `Метод не поддерживается: ${String(req.method)}`) : null;
      }
    } catch (e) {
      return hasId ? err(-32603, e instanceof Error ? e.message : String(e)) : null;
    }
  }

  return { handleMessage };
}

export async function startStdio(deps: McpDeps = {}): Promise<void> {
  const { handleMessage } = createMcpHandler(deps);
  console.error('sa-kit-mcp: listening on stdio');
  const rl = createInterface({ input: process.stdin, terminal: false });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let msg: unknown;
    try {
      msg = JSON.parse(trimmed) as unknown;
    } catch {
      const parseError = {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      };
      process.stdout.write(`${JSON.stringify(parseError)}\n`);
      continue;
    }
    const response = await handleMessage(msg);
    if (response !== null && response !== undefined) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  await startStdio();
}
