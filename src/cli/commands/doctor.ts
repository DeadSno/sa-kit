import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Command } from 'commander';
import {
  CORE_VERSION,
  externalDomainProfileCount,
  findConfigFile,
  idPatternCacheSize,
  listRuleDefinitions,
  parseCacheSize,
  regexCacheSize,
  type SaKitConfig,
  SEMANTIC_RULES,
  workspaceFor,
} from '../../core/index.js';
import type { DocCollector } from '../collect.js';
import type { CliIo } from '../io.js';

/** P2-70.3: команда `doctor` вынесена из cli/index.ts. */
export function registerDoctorCommand(program: Command, io: CliIo, collector: DocCollector): void {
  program
    .command('doctor')
    .description('Проверка окружения: Node, конфиг, паки, файлы, MCP-handshake')
    .option('--config <path>', 'путь к sa-kit.config.json')
    .action(async (opts) => {
      const results: { name: string; ok: boolean; detail: string }[] = [];
      const check = (name: string, ok: boolean, detail: string): void => {
        results.push({ name, ok, detail });
      };

      const [majRaw, minRaw] = process.versions.node.split('.');
      const maj = Number(majRaw ?? 0);
      const min = Number(minRaw ?? 0);
      check(
        'Node >= 22.12',
        maj > 22 || (maj === 22 && min >= 12),
        `node ${process.versions.node}`,
      );

      const cwd = process.cwd();
      let config: SaKitConfig;
      try {
        // Конфиг — через WorkspaceContext (P2-15.1), как у остальных команд.
        const explicit = opts.config as string | undefined;
        config = workspaceFor(cwd, explicit).getConfig();
        const foundPath = explicit ?? findConfigFile(cwd);
        check(
          'Конфиг',
          true,
          `${foundPath ?? 'defaults (файл не найден)'}${config.presets.length > 0 ? ` · пресеты: ${config.presets.join(', ')}` : ''}`,
        );
        check(
          'Rule-паки и кастомные правила',
          true,
          `packs=${config.packs.length} customRules=${config.customRules.length}`,
        );
        check(
          'Правила',
          true,
          `structural=${listRuleDefinitions().length} semantic=${SEMANTIC_RULES.length} custom=${config.customRules.length}`,
        );
        check(
          'Файлы требований',
          true,
          `найдено=${collector.collectFiles([], config, cwd).length}`,
        );
        // P2-82/P2-98: размеры долгоживущих кэшей и реестра доменных профилей (кап 256 у каждого).
        check(
          'Кэши',
          true,
          `parse=${parseCacheSize()} regex=${regexCacheSize()} idPatterns=${idPatternCacheSize()} domainProfiles=${externalDomainProfileCount()} (кап 256)`,
        );
      } catch (err) {
        check('Конфиг', false, err instanceof Error ? err.message : String(err));
        for (const r of results) io.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
        io.fail('doctor: конфиг невалиден');
        return;
      }

      const mcp = await new Promise<{ ok: boolean; detail: string }>((resolvePromise) => {
        const serverPath = fileURLToPath(new URL('../mcp/server.js', import.meta.url));
        const child = spawn(process.execPath, [serverPath], { stdio: ['pipe', 'pipe', 'pipe'] });
        let out = '';
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolvePromise({ ok: false, detail: 'timeout 5s' });
        }, 5000);
        child.stdout.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8');
          try {
            const lines = out
              .trim()
              .split('\n')
              .filter(Boolean)
              .map((l) => JSON.parse(l) as { id?: number; result?: { tools?: unknown[] } });
            const toolsMsg = lines.find((m) => m.id === 2);
            if (toolsMsg) {
              clearTimeout(timer);
              child.kill();
              resolvePromise({ ok: true, detail: `tools=${toolsMsg.result?.tools?.length ?? 0}` });
            }
          } catch {
            // частичный вывод — ждём дальше
          }
        });
        child.on('error', (err) => {
          clearTimeout(timer);
          resolvePromise({ ok: false, detail: String(err) });
        });
        child.stdin.on('error', (err) => {
          clearTimeout(timer);
          resolvePromise({ ok: false, detail: `stdin: ${String(err)}` });
        });
        child.stdin.write(
          `${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'sa-kit-doctor', version: CORE_VERSION } } })}\n`,
        );
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
      });
      check('MCP handshake', mcp.ok, mcp.detail);

      let failed = false;
      for (const r of results) {
        io.log(`[${r.ok ? 'PASS' : 'FAIL'}] ${r.name} — ${r.detail}`);
        if (!r.ok) failed = true;
      }
      if (failed) process.exitCode = 1;
    });
}
