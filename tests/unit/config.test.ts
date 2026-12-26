import { DEFAULT_CONFIG, parseConfig } from '../../src/core/config/index.js';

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

  it('частичный конфиг дополняется дефолтами', () => {
    const cfg = parseConfig({ semantic: { mode: 'direct', model: 'deepseek-chat' } }, 'x.json');
    expect(cfg.semantic.mode).toBe('direct');
    expect(cfg.semantic.timeoutMs).toBe(60000);
  });
});
