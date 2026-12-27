import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { applySaKitPreset, DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';
import { TARGET_TEMPLATES, TEMPLATES } from '../../src/core/templates/index.js';

describe('шаблоны (P1-17)', () => {
  it('templates/*.md побайтово синхронны с TEMPLATES в TS', () => {
    for (const [name, content] of Object.entries(TEMPLATES)) {
      const file = readFileSync(join(process.cwd(), 'templates', `${name}.md`), 'utf8');
      expect(file, `templates/${name}.md расходится с TS`).toBe(content);
    }
  });
});

describe('F-28: целевые шаблоны проходят свой пресет/режим без ошибок', () => {
  const errorsOf = (source: string, preset?: string, earsEnabled = false): string[] => {
    let cfg = structuredClone(DEFAULT_CONFIG);
    if (preset) cfg = applySaKitPreset(cfg, preset);
    if (earsEnabled) cfg.ears = { enabled: true };
    const report = runStructural([{ path: 'spec.md', source }], cfg);
    return (report.files[0]?.diagnostics ?? [])
      .filter((d) => d.severity === 'error')
      .map((d) => d.ruleId);
  };

  it('gost-шаблон с пресетом gost — без ошибок', () => {
    expect(errorsOf(TARGET_TEMPLATES.gost, 'gost')).toEqual([]);
  });

  it('ears-шаблон с ears.enabled — вообще без диагностик', () => {
    const report = runStructural(
      [{ path: 'spec.md', source: TARGET_TEMPLATES.ears }],
      (() => {
        const cfg = structuredClone(DEFAULT_CONFIG);
        cfg.ears = { enabled: true };
        return cfg;
      })(),
    );
    expect(report.files[0]?.diagnostics ?? []).toEqual([]);
    expect(errorsOf(TARGET_TEMPLATES.ears, undefined, true)).toEqual([]);
  });

  it('speckit/openspec шаблоны с их пресетами — без ошибок', () => {
    expect(errorsOf(TARGET_TEMPLATES.speckit, 'speckit')).toEqual([]);
    expect(errorsOf(TARGET_TEMPLATES.openspec, 'openspec')).toEqual([]);
  });

  it('Kiro-стиль requirements.md: пресет speckit + ears.enabled — без ошибок и без 026/028', () => {
    const kiro = [
      '# Requirements Document',
      '',
      '## Requirements',
      '',
      '### Requirement 1: View listings',
      '',
      '**User Story:** As a user, I want to view listings, so that I can find a car.',
      '',
      '#### Acceptance Criteria',
      '',
      '1. WHEN a signed-in user requests listings THE SYSTEM SHALL display listings within 2 seconds',
      '',
    ].join('\n');
    expect(errorsOf(kiro, 'speckit', true)).toEqual([]);
    const cfg = applySaKitPreset(structuredClone(DEFAULT_CONFIG), 'speckit');
    cfg.ears = { enabled: true };
    const report = runStructural([{ path: 'requirements.md', source: kiro }], cfg);
    const ids = (report.files[0]?.diagnostics ?? []).map((d) => d.ruleId);
    expect(ids).not.toContain('SA-STR-026');
    expect(ids).not.toContain('SA-STR-028');
  });
});
