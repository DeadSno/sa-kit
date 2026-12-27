import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyEnvOverrides,
  configToJsonSchema,
  DEFAULT_CONFIG,
  detectPresets,
  loadConfig,
  parseConfig,
} from '../../src/core/config/index.js';

describe('config', () => {
  it('дефолты: failUnder 70, privacy local-only, semantic off', () => {
    expect(DEFAULT_CONFIG.thresholds.failUnder).toBe(70);
    expect(DEFAULT_CONFIG.privacy).toBe('local-only');
    expect(DEFAULT_CONFIG.semantic.mode).toBe('off');
    expect(DEFAULT_CONFIG.dictionaries.languages).toEqual(['ru', 'en']);
  });

  it('невалидный конфиг бросает с именем поля', () => {
    expect(() => parseConfig({ thresholds: { failUnder: 500 } }, 'x.json')).toThrow(/failUnder/);
  });

  it('P1-5: битая регулярка в ids.patterns — ошибка конфига, а не fallback', () => {
    expect(() => parseConfig({ ids: { patterns: { prd: '^FR-([' } } }, 'x.json')).toThrow(
      /ids\.patterns/,
    );
  });

  it('P0-15: SA_KIT_PRIVACY=standard снимает local-only для внешних провайдеров', () => {
    const prev = process.env.SA_KIT_PRIVACY;
    process.env.SA_KIT_PRIVACY = 'standard';
    try {
      const cfg = applyEnvOverrides(structuredClone(DEFAULT_CONFIG));
      expect(cfg.privacy).toBe('standard');
    } finally {
      if (prev === undefined) delete process.env.SA_KIT_PRIVACY;
      else process.env.SA_KIT_PRIVACY = prev;
    }
  });

  it('F-18: extends наследует и мёржит базовый конфиг, цикл отклоняется', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-extends-'));
    writeFileSync(
      join(root, 'base.json'),
      JSON.stringify({
        include: ['base/**/*.md'],
        rules: { 'SA-STR-006': 'off' },
        thresholds: { failUnder: 55 },
      }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./base.json'], include: ['spec/**/*.md'] }),
      'utf8',
    );
    const { config } = loadConfig(root);
    expect(config.include).toEqual(['base/**/*.md', 'spec/**/*.md']);
    expect(config.rules['SA-STR-006']).toBe('off');
    expect(config.thresholds.failUnder).toBe(55);

    writeFileSync(
      join(root, 'cycle.json'),
      JSON.stringify({ extends: ['./sa-kit.config.json'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./cycle.json'] }),
      'utf8',
    );
    expect(() => loadConfig(root)).toThrow(/Цикл extends/);
  });

  it('F-18.3: пакет без конфига наследует корневой в monorepo', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-mono-'));
    mkdirSync(join(root, 'packages', 'api'), { recursive: true });
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ thresholds: { failUnder: 42 } }),
      'utf8',
    );
    const { config, path } = loadConfig(join(root, 'packages', 'api'));
    expect(path).toBe(join(root, 'sa-kit.config.json'));
    expect(config.thresholds.failUnder).toBe(42);
  });

  it('частичный конфиг дополняется дефолтами', () => {
    const cfg = parseConfig({ semantic: { mode: 'direct', model: 'deepseek-chat' } }, 'x.json');
    expect(cfg.semantic.mode).toBe('direct');
    expect(cfg.semantic.timeoutMs).toBe(60000);
  });
});

describe('auto-detect presets + schema', () => {
  it('detectPresets распознаёт .specify, openspec/ и zooticket-раскладку', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-detect-'));
    expect(detectPresets(root)).toEqual([]);
    mkdirSync(join(root, '.specify'), { recursive: true });
    mkdirSync(join(root, 'openspec'), { recursive: true });
    mkdirSync(join(root, 'zooticket', 'docs', '01-requirements'), { recursive: true });
    expect(detectPresets(root)).toEqual(['speckit', 'openspec', 'zooticket']);
  });

  it('loadConfig применяет авто-детект при пустых presets', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-detect2-'));
    mkdirSync(join(root, 'openspec'), { recursive: true });
    writeFileSync(join(root, 'sa-kit.config.json'), '{}', 'utf8');
    const loaded = loadConfig(root);
    expect(loaded.detectedPresets).toEqual(['openspec']);
    expect(loaded.config.collections.enabled).toBe(true);
    expect(loaded.config.rules['SA-STR-001']).toBe('off');
  });

  it('committed schema равна сгенерированной из Zod', () => {
    const committed = JSON.parse(
      readFileSync(join(process.cwd(), 'schemas', 'sa-kit.schema.json'), 'utf8'),
    ) as unknown;
    expect(committed).toEqual(configToJsonSchema());
  });
});
