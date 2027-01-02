import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

/** F-59.1: конвенции для BMAD/Agent OS/Claude Code/Continue/Aider согласованы с гейтом. */
describe('F-59.1: spec-driven конвенции', () => {
  const root = join(process.cwd(), 'spec-driven');
  const manifest = parseYaml(readFileSync(join(root, 'manifest.yml'), 'utf8')) as {
    schema_version: string;
    conventions: {
      id: string;
      folder: string;
      command_file: string;
      hook_file: string;
      default_targets: string;
    }[];
  };

  it('манифест описывает 11 конвенций, все файлы существуют (F-59.1/F-93.1)', () => {
    expect(manifest.schema_version).toBe('1.0');
    expect(manifest.conventions.map((c) => c.id)).toEqual([
      'bmad',
      'agent-os',
      'claude-code',
      'continue',
      'aider',
      'agents-md',
      'cursor',
      'copilot',
      'windsurf',
      'cline',
      'gemini-cli',
    ]);
    for (const c of manifest.conventions) {
      expect(existsSync(join(root, c.folder, c.command_file)), c.command_file).toBe(true);
      expect(existsSync(join(root, c.folder, c.hook_file)), c.hook_file).toBe(true);
    }
    expect(existsSync(join(root, 'README.md'))).toBe(true);
  });

  it('каждая конвенция вызывает sa-kit lint, описывает exit 0/1/2 и актуальный диапазон', () => {
    for (const c of manifest.conventions) {
      const text = [
        readFileSync(join(root, c.folder, c.command_file), 'utf8'),
        readFileSync(join(root, c.folder, c.hook_file), 'utf8'),
      ].join('\n');
      expect(text, c.id).toContain('sa-kit lint');
      expect(text, c.id).toMatch(/exit\s*[`']?[012]/i);
      if (c.id !== 'continue') {
        expect(text, c.id).toContain('SA-STR-001…059');
      }
    }
    const continueCmd = JSON.parse(readFileSync(join(root, 'continue/commands.json'), 'utf8')) as {
      commands: { prompt: string }[];
    };
    expect(continueCmd.commands[0]?.prompt).toContain('sa-kit lint specs');
    const claudeSkill = readFileSync(join(root, 'claude-code/skills/sa-kit-lint/SKILL.md'), 'utf8');
    expect(claudeSkill).toContain('name: sa-kit-lint');
    const claudeHook = JSON.parse(
      readFileSync(join(root, 'claude-code/hooks/settings.example.json'), 'utf8'),
    ) as { hooks: Record<string, unknown> };
    expect(claudeHook.hooks.PostToolUse).toBeDefined();
    const aiderConf = parseYaml(readFileSync(join(root, 'aider/.aider.conf.yml'), 'utf8')) as {
      'lint-cmd': string;
    };
    expect(aiderConf['lint-cmd']).toContain('sa-kit lint specs');
  });
});
