import { Plugin, Notice, TFile, MarkdownView } from 'obsidian';

/**
 * F-56.2: Obsidian-плагин SA-Kit — lint требований прямо в vault аналитика.
 * Запускает `sa-kit lint <vault>` (dist/cli) или MCP через существующий CLI;
 * рекомендации и статус — как notice, файлы не перезаписываются.
 */

interface SaKitSettings {
  cliPath: string;
  args: string;
  failUnder: number;
}

const DEFAULT_SETTINGS: SaKitSettings = {
  cliPath: '',
  args: 'lint',
  failUnder: 70,
};

export default class SaKitPlugin extends Plugin {
  async onload(): Promise<void> {
    this.addCommand({
      id: 'sa-kit-lint-current',
      name: 'SA-Kit: проверить текущую заметку',
      callback: () => void this.lintCurrent(),
    });
    this.addCommand({
      id: 'sa-kit-lint-vault',
      name: 'SA-Kit: проверить весь vault',
      callback: () => void this.lintVault(),
    });
    this.addCommand({
      id: 'sa-kit-semantic-review',
      name: 'SA-Kit: semantic review (через LSP executeCommand sa-kit.semanticReview)',
      callback: () =>
        new Notice(
          'sa-kit: semantic review доступен через MCP sa_semantic_start/submit или LSP для открытого файла',
        ),
    });
  }

  private async lintCurrent(): Promise<void> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file;
    if (!file) {
      new Notice('sa-kit: откройте Markdown-заметку с требованиями');
      return;
    }
    await this.runLint([file.path]);
  }

  private async lintVault(): Promise<void> {
    await this.runLint(['spec/**/*.md']);
  }

  private async runLint(targets: string[]): Promise<void> {
    const settings = (await this.loadData()) as Partial<SaKitSettings> | null;
    const cfg: SaKitSettings = { ...DEFAULT_SETTINGS, ...(settings ?? {}), };
    const cli = cfg.cliPath || 'npx';
    const args = cfg.cliPath
      ? [cfg.cliPath, cfg.args, ...targets, '--fail-under', String(cfg.failUnder)]
      : ['-y', 'sa-kit@0.0.5', cfg.args, ...targets, '--fail-under', String(cfg.failUnder)];
    try {
      const { spawn } = await import('node:child_process');
      const child = spawn(cli, args, { cwd: this.app.vault.adapter.basePath });
      let out = '';
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('close', (code: number | null) => {
        new Notice(
          code === 0
            ? 'sa-kit: гейт пройден'
            : `sa-kit: нарушения (exit ${code ?? '?'}) — подробности в консоли разработчика`,
        );
        // eslint-disable-next-line no-console
        console.log(out);
      });
    } catch (err) {
      new Notice(`sa-kit: не удалось запустить линтер: ${String(err)}`);
    }
  }

  /** Связка с заметкой vault (TFile) для будущих LSP-запросов. */
  getActiveFilePath(): string | null {
    const f: TFile | null = this.app.workspace.getActiveFile();
    return f ? f.path : null;
  }
}
