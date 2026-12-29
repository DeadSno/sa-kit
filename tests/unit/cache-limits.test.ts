import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyDomainProfile,
  cachedRegExp,
  EXTERNAL_DOMAIN_PROFILES_MAX,
  externalDomainProfileCount,
  idPatternCacheSize,
  loadConfig,
  patternForType,
  regexCacheSize,
  registerDomainProfile,
} from '../../src/core/index.js';

// P2-82: капы долгоживущих кэшей и изоляция доменных профилей по конфигам.

describe('cache limits (P2-82)', () => {
  it('REGEX_CACHE ограничен LRU-капом 256', () => {
    const first = cachedRegExp('a0', 'g');
    for (let i = 1; i < 300; i++) cachedRegExp(`a${i}`, 'g');
    expect(regexCacheSize()).toBeLessThanOrEqual(256);
    // Старейшая запись вытеснена: повторная компиляция даёт новый экземпляр.
    expect(cachedRegExp('a0', 'g')).not.toBe(first);
  });

  it('PATTERN_CACHE ограничен LRU-капом 256', () => {
    for (let i = 0; i < 300; i++) {
      patternForType('prd', { prd: `^FR-${i}$` });
    }
    expect(idPatternCacheSize()).toBeLessThanOrEqual(256);
  });

  it('доменные профили изолированы по конфигам в одном процессе; перезагрузка редактированного не падает', () => {
    const mkWorkspace = (marker: string) => {
      const root = mkdtempSync(join(tmpdir(), 'sa-kit-ws-'));
      writeFileSync(
        join(root, 'prof.json'),
        JSON.stringify({ name: 'wsx', dictionariesExtra: [marker], rules: {}, customRules: [] }),
        'utf8',
      );
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ domainProfiles: ['prof.json'], domain: 'wsx' }),
        'utf8',
      );
      return root;
    };
    const rootA = mkWorkspace('alphaW');
    const rootB = mkWorkspace('betaW');
    const a = loadConfig(rootA).config;
    expect(a.dictionaries.extra).toContain('alphaW');
    const b = loadConfig(rootB).config;
    expect(b.dictionaries.extra).toContain('betaW');
    // A не «протёк» в B и обратно: повторное применение к конфигу A даёт его манифест,
    // хотя глобальный реестр уже перезаписан манифестом B.
    const a2 = applyDomainProfile(structuredClone(a), 'wsx');
    expect(a2.dictionaries.extra).toContain('alphaW');
    expect(a2.dictionaries.extra).not.toContain('betaW');

    // Редактирование манифеста на диске (LSP-перезагрузка того же воркспейса) — без ошибки.
    writeFileSync(
      join(rootA, 'prof.json'),
      JSON.stringify({ name: 'wsx', dictionariesExtra: ['gammaW'], rules: {}, customRules: [] }),
      'utf8',
    );
    const a3 = loadConfig(rootA).config;
    expect(a3.dictionaries.extra).toContain('gammaW');
  });

  it('P2-98.1: профиль из другого воркспейса не применяется к конфигу без domainProfiles', () => {
    const rootB = mkdtempSync(join(tmpdir(), 'sa-kit-wsb-'));
    writeFileSync(
      join(rootB, 'secret.json'),
      JSON.stringify({
        name: 'secret-domain',
        dictionariesExtra: ['LEAKEDTERM'],
        rules: {},
        customRules: [],
      }),
      'utf8',
    );
    writeFileSync(
      join(rootB, 'sa-kit.config.json'),
      JSON.stringify({ domainProfiles: ['secret.json'] }),
      'utf8',
    );
    const rootA = mkdtempSync(join(tmpdir(), 'sa-kit-wsa-'));
    writeFileSync(join(rootA, 'sa-kit.config.json'), '{}', 'utf8');

    const cfgB = loadConfig(rootB).config;
    expect(cfgB.externalDomainProfiles?.map((m) => m.name)).toContain('secret-domain');
    const cfgA = loadConfig(rootA).config;
    expect(() => applyDomainProfile(cfgA, 'secret-domain')).toThrow(/Неизвестный домен/);
  });

  it('P2-98.3: глобальный реестр.domainProfiles ограничен LRU-капом 256', () => {
    for (let i = 0; i < EXTERNAL_DOMAIN_PROFILES_MAX + 20; i++) {
      registerDomainProfile({
        name: `cap-dom-${i}`,
        description: '',
        dictionariesExtra: [],
        glossaryTerms: [],
        rules: {},
        customRules: [],
      });
    }
    expect(externalDomainProfileCount()).toBeLessThanOrEqual(EXTERNAL_DOMAIN_PROFILES_MAX);
  });
});
