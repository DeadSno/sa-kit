import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import {
  ARTIFACT_TEMPLATE_DOCS,
  ARTIFACT_TEMPLATES,
  isArtifactTemplate,
  parseDocument,
} from '../../src/core/index.js';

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

  it('P2-50: шаблон конфигурации информационный (без мёртвых ключей preset/paths/extra_args)', () => {
    const templatePath = manifest.provides.config?.[0]?.template;
    expect(templatePath).toBeTruthy();
    const template = readFileSync(join(dir, templatePath as string), 'utf8');
    expect(template).not.toMatch(/^\s*(preset|paths|extra_args):/m);
    expect(parseYaml(template)).toBeFalsy();
    const lintCmd = readFileSync(join(dir, 'commands/lint.md'), 'utf8');
    expect(lintCmd).not.toContain('extra_args');
    expect(lintCmd).not.toContain('Step 0');
    expect(lintCmd).toContain('--preset speckit $ARGUMENTS');
    const cfgDesc = (manifest.provides.config?.[0] as { description?: string } | undefined)
      ?.description;
    expect(cfgDesc ?? '').not.toContain('preset/paths');
  });

  it('F-32.1: шаблоны артефактов этапов — валидные документы с id/title/Criteria', () => {
    expect(ARTIFACT_TEMPLATES).toEqual(
      expect.arrayContaining([
        'adr',
        'test-plan',
        'acceptance-checklist',
        'elicitation-brief',
        'brd',
        'frd',
        'nfr',
      ]),
    );
    expect(isArtifactTemplate('adr')).toBe(true);
    expect(isArtifactTemplate('brd')).toBe(true);
    expect(isArtifactTemplate('nope')).toBe(false);
    for (const name of ARTIFACT_TEMPLATES) {
      const doc = parseDocument(`${name}.md`, ARTIFACT_TEMPLATE_DOCS[name]);
      expect(doc.frontmatter?.id, name).toBeTruthy();
      expect(doc.frontmatter?.title, name).toBeTruthy();
      expect(doc.frontmatterError, name).toBeNull();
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
