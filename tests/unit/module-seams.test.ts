import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as core from '../../src/core/index.js';
import * as mcpTools from '../../src/mcp/tools.js';

/** P2-117.2: разрезание монолитов не меняет публичный API и уменьшает швы. */
describe('P2-117.2: швы config и MCP-инструментов', () => {
  it('публичный API config сохранён реэкспортами', () => {
    for (const name of [
      'RuleSeverityOverride',
      'SemanticMode',
      'CustomRuleSchema',
      'PackFileSchema',
      'DomainProfileManifestSchema',
      'assertSafePattern',
      'validateCustomRules',
      'packCompatibilityError',
      'DOMAIN_PROFILES',
      'SA_KIT_DOMAINS',
      'EXTERNAL_DOMAIN_PROFILES',
      'applyDomainProfile',
      'domainTemplateDoc',
      'domainTemplateSuite',
      'loadDomainProfileManifests',
      'DEFAULT_CONFIG',
      'loadConfig',
      'configToJsonSchema',
    ]) {
      expect(core, name).toHaveProperty(name);
    }
    expect(mcpTools).toHaveProperty('callTool');
    expect(mcpTools).toHaveProperty('adfToText');
    expect(mcpTools).toHaveProperty('textToAdf');
  });

  it('монолиты разрезаны по швам, а не выросли', () => {
    const lines = (rel: string): number =>
      readFileSync(join(process.cwd(), rel), 'utf8').split('\n').length;
    expect(lines('src/core/config/index.ts')).toBeLessThan(1200);
    expect(lines('src/mcp/tools.ts')).toBeLessThan(1000);
    for (const rel of [
      'src/core/config/schemas.ts',
      'src/core/config/pattern-guard.ts',
      'src/core/config/domains.ts',
      'src/mcp/tool-groups/sync.ts',
    ]) {
      expect(existsSync(join(process.cwd(), rel)), rel).toBe(true);
    }
  });
});
