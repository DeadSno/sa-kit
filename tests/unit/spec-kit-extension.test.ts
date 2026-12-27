import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';

describe('F-24.1: Spec Kit extension package (schema 1.0)', () => {
  const dir = join(process.cwd(), 'spec-kit-extension');
  const manifest = parseYaml(readFileSync(join(dir, 'extension.yml'), 'utf8')) as {
    schema_version: string;
    extension: { id: string; name: string; version: string; description: string };
    requires: { speckit_version: string };
    provides: { commands: { name: string; file: string }[]; config?: { template: string }[] };
    hooks: Record<string, { command: string; optional?: boolean; prompt?: string }>;
  };

  it('манифест соответствует формату extension.yml v1.0', () => {
    expect(manifest.schema_version).toBe('1.0');
    expect(manifest.extension.id).toMatch(/^[a-z0-9-]+$/);
    expect(manifest.extension.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(manifest.requires.speckit_version).toMatch(/^>=\s*\d+\.\d+\.\d+$/);
    expect(manifest.provides.commands.length).toBeGreaterThan(0);
    for (const cmd of manifest.provides.commands) {
      expect(cmd.name).toMatch(/^speckit\.[a-z0-9-]+\.[a-z0-9-]+$/);
      expect(cmd.name.startsWith(`speckit.${manifest.extension.id}.`)).toBe(true);
      expect(existsSync(join(dir, cmd.file))).toBe(true);
      const content = readFileSync(join(dir, cmd.file), 'utf8');
      expect(content.startsWith('---')).toBe(true);
      expect(content).toContain('$ARGUMENTS');
    }
  });

  it('hooks ссылаются на объявленную команду; шаблоны конфигурации существуют', () => {
    const commandNames = new Set(manifest.provides.commands.map((c) => c.name));
    for (const hook of Object.values(manifest.hooks)) {
      expect(commandNames.has(hook.command)).toBe(true);
    }
    for (const cfg of manifest.provides.config ?? []) {
      expect(existsSync(join(dir, cfg.template))).toBe(true);
    }
  });
});
