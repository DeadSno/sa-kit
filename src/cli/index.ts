import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { Command } from 'commander';
import fg from 'fast-glob';
import {
  applySaKitPreset,
  assessDocument,
  buildWorkspaceIndex,
  CORE_VERSION,
  createAgentProvider,
  createAnthropicProvider,
  createOpenAiCompatibleProvider,
  diagnosticsFromFindings,
  FileCache,
  formatReport,
  isTemplateType,
  listRuleDefinitions,
  loadConfig,
  mergeDiagnostics,
  parseDocument,
  type ReportFormat,
  runStructural,
  type SaKitConfig,
  SEMANTIC_RULES,
  type SemanticProvider,
  TEMPLATES,
  traceRequirements,
} from '../core/index.js';

function fail(message: string): void {
  console.error(`sa-kit: ${message}`);
  process.exitCode = 2;
}

function collectFiles(args: string[], config: SaKitConfig, cwd: string): string[] {
  const found = new Set<string>();
  const addGlob = (pattern: string, globCwd: string): void => {
    for (const f of fg.sync(pattern, {
      cwd: globCwd,
      ignore: config.exclude,
      absolute: true,
      onlyFiles: true,
    })) {
      found.add(f);
    }
  };
  for (const arg of args) {
    if (existsSync(arg)) {
      const st = statSync(arg);
      if (st.isFile()) {
        found.add(resolve(arg));
        continue;
      }
      addGlob('**/*.md', resolve(arg));
      continue;
    }
    addGlob(arg, cwd);
  }
  if (args.length === 0) for (const pattern of config.include) addGlob(pattern, cwd);
  return [...found].sort();
}

function readInputs(paths: string[], cwd: string): { path: string; source: string }[] {
  return paths.map((p) => ({
    path: relative(cwd, p) || p,
    source: readFileSync(p, 'utf8'),
  }));
}

function parseFailUnder(v: string): number {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n) || n < 0 || n > 100)
    throw new Error('--fail-under должен быть числом 0..100');
  return n;
}

function parseFormat(v: string): ReportFormat {
  if (v === 'text' || v === 'json' || v === 'sarif') return v;
  throw new Error(`Неизвестный формат "${v}": ожидается text|json|sarif`);
}

async function resolveSemanticProvider(
  mode: string,
  config: SaKitConfig,
  opts: { model?: string; baseUrl?: string; command?: string; agentArgs?: string[] },
): Promise<SemanticProvider | null> {
  if (mode === 'off') return null;
  if (mode === 'host') {
    throw new Error(
      'Семантика хоста (host) в CLI недоступна: используйте MCP-инструменты sa_semantic_start/submit в Cursor/OpenCode/вашем клиенте',
    );
  }
  if (mode === 'agent') {
    const command = opts.command ?? config.semantic.command;
    if (!command)
      throw new Error('Для --semantic agent укажите --agent-command <команда>, например opencode');
    return createAgentProvider({
      command,
      args: opts.agentArgs ?? config.semantic.args,
      timeoutMs: config.semantic.timeoutMs,
    });
  }
  if (mode === 'direct') {
    const model = opts.model ?? config.semantic.model ?? process.env.SA_KIT_LLM_MODEL;
    if (!model)
      throw new Error('Для --semantic direct укажите --model <модель> или env SA_KIT_LLM_MODEL');
    const apiKey = process.env[config.semantic.apiKeyEnv];
    const direct = {
      provider: config.semantic.provider,
      baseUrl: opts.baseUrl ?? config.semantic.baseUrl ?? process.env.SA_KIT_LLM_BASE_URL,
      model,
      apiKey,
      timeoutMs: config.semantic.timeoutMs,
      privacy: config.privacy,
    };
    return config.semantic.provider === 'anthropic'
      ? createAnthropicProvider(direct)
      : createOpenAiCompatibleProvider(direct);
  }
  throw new Error(
    `Неизвестный режим семантики "${mode}": ожидается off|direct|agent (host — только через MCP)`,
  );
}

const program = new Command();
program
  .name('sa-kit')
  .description('SA-Kit: System Analysis as Code — линтер требований')
  .version(CORE_VERSION);

program
  .command('lint')
  .description('Проверить требования структурно (+ опционально семантически)')
  .argument('[paths...]', 'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json|sarif', 'text')
  .option('--semantic <mode>', 'off|direct|agent (host доступен через MCP)', 'off')
  .option('--model <model>', 'модель для --semantic direct')
  .option('--base-url <url>', 'base URL OpenAI-совместимого провайдера')
  .option('--agent-command <cmd>', 'команда CLI-агента для --semantic agent')
  .option(
    '--agent-arg <arg>',
    'аргумент CLI-агента (повторяемая)',
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .option('--fail-under <n>', 'порог score для exit 1', parseFailUnder)
  .option('--no-cache', 'не использовать кэш семантики')
  .option('--collections', 'режим коллекций: несколько требований в одном файле (### FR-01 …)')
  .option(
    '--preset <name>',
    'пресет конвенций (zooticket), повторяемая',
    (v: string, prev: string[]) => [...prev, v],
    [] as string[],
  )
  .action(async (paths: string[], opts) => {
    try {
      const cwd = process.cwd();
      let config = loadConfig(cwd, opts.config as string | undefined).config;
      for (const preset of (opts.preset as string[]) ?? [])
        config = applySaKitPreset(config, preset);
      if (opts.collections) config.collections.enabled = true;
      if (typeof opts.failUnder === 'number') config.thresholds.failUnder = opts.failUnder;
      const files = collectFiles(paths, config, cwd);
      if (files.length === 0) {
        fail(
          'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
        );
        return;
      }
      const inputs = readInputs(files, cwd);
      let report = runStructural(inputs, config);

      const provider = await resolveSemanticProvider(opts.semantic as string, config, {
        model: opts.model as string | undefined,
        baseUrl: opts.baseUrl as string | undefined,
        command: opts.agentCommand as string | undefined,
        agentArgs: opts.agentArg as string[] | undefined,
      });
      if (provider) {
        const cache = new FileCache({
          enabled: config.cache.enabled && opts.cache !== false,
          dir: resolve(cwd, config.cache.dir),
        });
        const byPath = new Map(inputs.map((i) => [i.path, i]));
        for (const fileReport of report.files) {
          const input = byPath.get(fileReport.path);
          if (!input) continue;
          const result = await assessDocument(
            provider,
            { id: fileReport.id, path: fileReport.path, source: input.source },
            { cache },
          );
          if (result.findings.length > 0) {
            report = mergeDiagnostics(
              report,
              fileReport.path,
              diagnosticsFromFindings(result.findings, input.source),
              config,
            );
          }
        }
      }
      console.log(formatReport(report, parseFormat(opts.format as string)));
      process.exitCode = report.exitCode;
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('trace')
  .description('Матрица трассировки требование → тесты (поиск ID в коде)')
  .argument('[root]', 'корень кодовой базы', '.')
  .option('--config <path>', 'путь к sa-kit.config.json')
  .option('--format <format>', 'text|json', 'text')
  .action(async (root: string, opts) => {
    try {
      const cwd = process.cwd();
      const { config } = loadConfig(cwd, opts.config as string | undefined);
      const reqFiles = collectFiles([], config, cwd);
      const parsedDocs = readInputs(reqFiles, cwd).map((f) => parseDocument(f.path, f.source));
      const ids = [...buildWorkspaceIndex(parsedDocs).keys()];
      const report = await traceRequirements({ rootDir: resolve(cwd, root), requirementIds: ids });
      if (opts.format === 'json') {
        console.log(JSON.stringify(report, null, 2));
      } else {
        for (const r of report.requirements) {
          const refs = r.refs.map((x) => `${x.file}:${x.line}`).join(', ');
          console.log(`${r.id}: ${refs || '— НЕ ПОКРЫТО —'}`);
        }
        for (const o of report.orphans) {
          console.log(`ORPHAN ${o.id}: ${o.refs.map((x) => `${x.file}:${x.line}`).join(', ')}`);
        }
        if (report.requirements.some((r) => r.refs.length === 0)) process.exitCode = 1;
      }
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('init')
  .description('Создать шаблон требования')
  .option('--type <type>', 'user-story|use-case|prd', 'user-story')
  .option('--dir <dir>', 'каталог назначения', 'spec')
  .option('--name <file>', 'имя файла (по умолчанию <type>.md)')
  .option('--force', 'перезаписать существующий файл')
  .action((opts) => {
    try {
      const type = opts.type as string;
      if (!isTemplateType(type)) {
        fail(`Неизвестный тип "${type}": ожидается user-story|use-case|prd`);
        return;
      }
      const dir = resolve(process.cwd(), opts.dir as string);
      mkdirSync(dir, { recursive: true });
      const target = join(dir, (opts.name as string | undefined) ?? `${type}.md`);
      if (existsSync(target) && !opts.force) {
        fail(`Файл уже существует: ${target} (используйте --force)`);
        return;
      }
      writeFileSync(target, TEMPLATES[type], 'utf8');
      console.log(`Создан ${target}`);
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err));
    }
  });

program
  .command('rules')
  .description('Список правил')
  .option('--format <format>', 'text|json', 'text')
  .action((opts) => {
    const all = [
      ...listRuleDefinitions().map((r) => ({ ...r, layer: 'structural' })),
      ...SEMANTIC_RULES.map((r) => ({
        id: r.id,
        title: r.title,
        defaultSeverity: 'warn',
        layer: 'semantic',
      })),
    ];
    if (opts.format === 'json') {
      console.log(JSON.stringify(all, null, 2));
    } else {
      for (const r of all) console.log(`${r.id} [${r.layer}] (${r.defaultSeverity}) ${r.title}`);
    }
  });

await program.parseAsync(process.argv);
