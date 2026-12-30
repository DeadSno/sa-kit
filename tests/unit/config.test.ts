import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  applyDomainProfile,
  applyEnvOverrides,
  applyLifecycleGate,
  applyRoleProfile,
  configToJsonSchema,
  DEFAULT_CONFIG,
  DOMAIN_PROFILES,
  DomainProfileManifestSchema,
  detectPresets,
  domainTemplateDoc,
  domainTemplateSuite,
  loadConfig,
  parseConfig,
} from '../../src/core/config/index.js';
import * as core from '../../src/core/index.js';
import { runStructural } from '../../src/core/index.js';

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

  it('P2-27: некорректные SA_KIT_SEMANTIC_MODE / SA_KIT_PRIVACY — явная ошибка', () => {
    const prevMode = process.env.SA_KIT_SEMANTIC_MODE;
    const prevPrivacy = process.env.SA_KIT_PRIVACY;
    try {
      process.env.SA_KIT_SEMANTIC_MODE = 'directt';
      delete process.env.SA_KIT_PRIVACY;
      expect(() => applyEnvOverrides(structuredClone(DEFAULT_CONFIG))).toThrow(
        /SA_KIT_SEMANTIC_MODE="directt"/,
      );
      delete process.env.SA_KIT_SEMANTIC_MODE;
      process.env.SA_KIT_PRIVACY = 'private';
      expect(() => applyEnvOverrides(structuredClone(DEFAULT_CONFIG))).toThrow(
        /SA_KIT_PRIVACY="private"/,
      );
      process.env.SA_KIT_PRIVACY = 'local-only';
      expect(applyEnvOverrides(structuredClone(DEFAULT_CONFIG)).privacy).toBe('local-only');
    } finally {
      if (prevMode === undefined) delete process.env.SA_KIT_SEMANTIC_MODE;
      else process.env.SA_KIT_SEMANTIC_MODE = prevMode;
      if (prevPrivacy === undefined) delete process.env.SA_KIT_PRIVACY;
      else process.env.SA_KIT_PRIVACY = prevPrivacy;
    }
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

  it('P2-81: extends — потомок переопределяет кастомное правило родителя по id', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-extends-cus-'));
    const rule = (severity: string, message: string) => ({
      id: 'SA-CUS-001',
      title: 't',
      kind: 'pattern',
      pattern: 'TODOX',
      message,
      severity,
    });
    const other = {
      id: 'SA-CUS-002',
      title: 't2',
      kind: 'pattern',
      pattern: 'TODOY',
      message: 'keep',
      severity: 'warn',
    };
    writeFileSync(
      join(root, 'base.json'),
      JSON.stringify({ customRules: [rule('warn', 'base'), other] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./base.json'], customRules: [rule('error', 'child')] }),
      'utf8',
    );
    const { config } = loadConfig(root);
    expect(config.customRules).toHaveLength(2);
    expect(config.customRules.find((r) => r.id === 'SA-CUS-001')).toMatchObject({
      severity: 'error',
      message: 'child',
    });
    expect(config.customRules.find((r) => r.id === 'SA-CUS-002')?.message).toBe('keep');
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

  it('P2-19.1: ромбовидный extends не цикл; packs родителя резолвятся от его каталога', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-diamond-'));
    mkdirSync(join(root, 'shared'), { recursive: true });
    mkdirSync(join(root, 'base'), { recursive: true });
    writeFileSync(
      join(root, 'shared', 'd.json'),
      JSON.stringify({ thresholds: { failUnder: 40 }, include: ['d/**/*.md'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'base', 'b.json'),
      JSON.stringify({ extends: ['../shared/d.json'], include: ['b/**/*.md'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'base', 'c.json'),
      JSON.stringify({ extends: ['../shared/d.json'], include: ['c/**/*.md'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'base', 'pack.json'),
      JSON.stringify({
        rules: [
          {
            id: 'SA-CUS-001',
            title: 'T',
            kind: 'pattern',
            pattern: 'ZZZ',
            message: 'm',
            severity: 'warn',
          },
        ],
      }),
      'utf8',
    );
    writeFileSync(
      join(root, 'base', 'p.json'),
      JSON.stringify({ extends: ['./d.json'], packs: ['./pack.json'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./base/b.json', './base/c.json'], include: ['spec/**/*.md'] }),
      'utf8',
    );
    const loaded = loadConfig(root);
    expect(loaded.config.thresholds.failUnder).toBe(40);
    expect(loaded.config.include).toEqual(
      expect.arrayContaining(['base/b/**/*.md', 'base/c/**/*.md', 'spec/**/*.md']),
    );
    // packs родителя перебазированы и реально загружаются, даже если родитель во вложенном каталоге
    writeFileSync(
      join(root, 'base', 'd.json'),
      JSON.stringify({ packs: ['./pack.json'], thresholds: { failUnder: 44 } }),
      'utf8',
    );
    writeFileSync(
      join(root, 'base', 'parent.json'),
      JSON.stringify({ extends: ['./d.json'] }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./base/parent.json'] }),
      'utf8',
    );
    const withPacks = loadConfig(root);
    expect(withPacks.config.customRules.map((r) => r.id)).toContain('SA-CUS-001');
    expect(withPacks.dependencies.some((d) => d.endsWith('pack.json'))).toBe(true);
  });

  it('P2-19.2: строгая схема, неизвестный ID правила и lint.disable — ошибка с путём', () => {
    expect(() => parseConfig({ threshold: { failUnder: 70 } }, 'x.json')).toThrow(/threshold/);
    expect(() => parseConfig({ rules: { 'SA-STR-999': 'off' } }, 'x.json')).toThrow(/SA-STR-999/);
    const config = structuredClone(DEFAULT_CONFIG);
    const { runStructural } = require_core();
    const report = runStructural(
      [
        {
          path: 'a.md',
          source:
            '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\nlint:\n  disable: [SA-STR-999]\n---\n\n# T\n\nТекст.\n',
        },
      ],
      config,
    );
    const diag = report.files[0]?.diagnostics.find((d) => d.ruleId === 'SA-STR-013');
    expect(diag?.message).toContain('SA-STR-999');
  });

  it('P2-19.3: небезопасный паттерн ids.patterns отклоняется как ReDoS', () => {
    expect(() => parseConfig({ ids: { patterns: { prd: '^(a+)+$' } } }, 'x.json')).toThrow(
      /небезопасный паттерн/,
    );
  });

  it('P1-31: кастомный префикс в ids.patterns — ошибка конфига, встроенные проходят', () => {
    expect(() => parseConfig({ ids: { patterns: { prd: '^REQ-\\d{3}$' } } }, 'x.json')).toThrow(
      /встроенные префиксы/,
    );
    expect(() => parseConfig({ ids: { patterns: { prd: '\\d{3}' } } }, 'x.json')).toThrow(
      /кастомный префикс/,
    );
    expect(
      parseConfig(
        {
          ids: {
            patterns: {
              'user-story': '^US-\\d{3}$',
              prd: '^FR-\\d{2}$',
              'use-case': '^UC(?:-[A-Z]{2,4})?-\\d{2}$',
            },
          },
        },
        'x.json',
      ).ids.patterns.prd,
    ).toBe('^FR-\\d{2}$');
  });

  it('P1-51: структурная проверка префикса — QQ и смешанные альтернации отклоняются, встроенные группы проходят', () => {
    const bad = [
      '^QQ-\\d{3}$',
      '^(US|QQ)-\\d+$',
      '^(?:US|QQ)-\\d+$',
      '^[A-Z]{2}-\\d+$',
      '^(?:US)?-\\d+$',
    ];
    for (const pattern of bad) {
      expect(() => parseConfig({ ids: { patterns: { prd: pattern } } }, 'x.json'), pattern).toThrow(
        /встроенн/,
      );
    }
    const good = [
      '^US-\\d{3}$',
      '^UC(?:-[A-Z]{2,4})?-\\d{2}$',
      '^(?:US|UC)-\\d{2,4}$',
      '^(US|FR)-\\d+$',
      '^NFR-\\d{2}$',
    ];
    for (const pattern of good) {
      expect(
        parseConfig({ ids: { patterns: { 'user-story': pattern } } }, 'x.json').ids.patterns[
          'user-story'
        ],
        pattern,
      ).toBe(pattern);
    }
  });

  it('F-32.1: ролевой профиль накладывает severity, явные правила конфига сильнее, неизвестная роль — ошибка', () => {
    const base = parseConfig({}, 'x.json');
    const qa = applyRoleProfile(base, 'qa');
    expect(qa.rules['SA-STR-021']).toBe('error');
    expect(qa.rules['SA-STR-024']).toBe('error');
    const explicit = parseConfig({ rules: { 'SA-STR-021': 'off' } }, 'x.json');
    expect(applyRoleProfile(explicit, 'qa').rules['SA-STR-021']).toBe('off');
    const pm = applyRoleProfile(base, 'pm');
    expect(pm.thresholds.failUnder).toBeGreaterThanOrEqual(85);
    expect(() => applyRoleProfile(base, 'ceo')).toThrow(/Неизвестная роль/);
  });

  it('F-31.1: доменный профиль bank — реквизит, глоссарий и failUnder; неизвестный домен — ошибка', () => {
    const base = parseConfig({}, 'x.json');
    const bank = applyDomainProfile(base, 'bank');
    expect(bank.customRules.some((r) => r.id === 'SA-CUS-910' && r.kind === 'required-field')).toBe(
      true,
    );
    expect(bank.glossary.terms.some((t) => t.preferred === 'комиссия')).toBe(true);
    expect(bank.thresholds.failUnder).toBeGreaterThanOrEqual(80);
    expect(bank.rules['SA-STR-021']).toBe('error');
    expect(() => applyDomainProfile(base, 'space')).toThrow(/Неизвестный домен/);
    // loadConfig применяет поле domain из файла конфига.
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-domain-'));
    writeFileSync(join(root, 'sa-kit.config.json'), JSON.stringify({ domain: 'bank' }), 'utf8');
    const loaded = loadConfig(root);
    expect(loaded.config.customRules.some((r) => r.id === 'SA-CUS-910')).toBe(true);
  });

  it('F-31.1: внешний манифест доменного профиля применяется через loadConfig и --domain-совместимый applyDomainProfile', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-domain-ext-'));
    writeFileSync(
      join(root, 'retail.json'),
      JSON.stringify({
        name: 'retailx',
        description: 'Розница (тестовый внешний профиль)',
        dictionariesExtra: ['быстренько'],
        glossaryTerms: [{ preferred: 'покупатель', forbidden: ['клиент магазина'] }],
        rules: { 'SA-STR-021': 'error' },
        customRules: [
          {
            id: 'SA-CUS-990',
            title: 'Код розницы',
            kind: 'required-field',
            field: 'retailCode',
            pattern: '',
            message: 'Нет кода розницы (retailCode)',
            severity: 'error',
            types: ['prd'],
          },
        ],
        failUnder: 75,
      }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ domainProfiles: ['retail.json'], domain: 'retailx' }),
      'utf8',
    );
    const loaded = loadConfig(root);
    expect(loaded.config.domain).toBe('retailx');
    expect(loaded.config.customRules.some((r) => r.id === 'SA-CUS-990')).toBe(true);
    expect(loaded.config.dictionaries.extra).toContain('быстренько');
    expect(loaded.config.glossary.terms.some((t) => t.preferred === 'покупатель')).toBe(true);
    expect(loaded.dependencies).toContain(resolve(root, 'retail.json'));
    // Манифест со встроенным именем отклоняется при загрузке.
    const root2 = mkdtempSync(join(tmpdir(), 'sa-kit-domain-dup-'));
    writeFileSync(join(root2, 'dup.json'), JSON.stringify({ name: 'bank' }), 'utf8');
    writeFileSync(
      join(root2, 'sa-kit.config.json'),
      JSON.stringify({ domainProfiles: ['dup.json'] }),
      'utf8',
    );
    expect(() => loadConfig(root2)).toThrow(/уже занято встроенным профилем/);
  });

  // P2-117.1: встроенные профили — версионируемые JSON-манифесты, проходящие DomainProfileManifestSchema.
  it('P2-117.1: domain manifests версионированы и валидны по DomainProfileManifestSchema', () => {
    const dir = join(process.cwd(), 'src', 'core', 'config', 'domains');
    expect(Object.keys(DOMAIN_PROFILES)).toHaveLength(7);
    for (const name of Object.keys(DOMAIN_PROFILES)) {
      const raw = JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as unknown;
      const parsed = DomainProfileManifestSchema.safeParse(raw);
      expect(parsed.success, name).toBe(true);
      expect(parsed.success ? parsed.data.name : null).toBe(name);
      expect(parsed.success ? parsed.data.version : null).toMatch(/^1\.\d+\.\d+$/);
      expect(parsed.success ? parsed.data.schemaVersion : null).toBe(1);
    }
    const money = JSON.parse(
      readFileSync(
        join(process.cwd(), 'src', 'core', 'rules', 'data', 'money-currencies.json'),
        'utf8',
      ),
    ) as { version: string; currencyCodes: string[] };
    expect(money.version).toBe('1.0.0');
    expect(money.currencyCodes).toEqual(expect.arrayContaining(['RUB', 'USD', 'GBP', 'KZT']));
  });

  it('F-31.1: domainTemplateDoc генерирует скелет из профиля (реквизит + разделы)', () => {
    const bank = domainTemplateDoc('bank');
    expect(bank).toContain('regulatoryBasis: <указать значение>');
    expect(bank).toContain('## Аудит операций');
    expect(bank).toContain('## Критерии приёмки');
    expect(bank).toContain('id: FR-001');
    expect(() => domainTemplateDoc('space')).toThrow(/Неизвестный домен/);
  });

  it('F-49.4: domainTemplateSuite даёт связный комплект BRD→SRS→UC→TC с доменными реквизитами', () => {
    const suite = domainTemplateSuite('bank');
    expect(suite.map((d) => d.file)).toEqual(['brd.md', 'srs.md', 'uc.md', 'tc.md']);
    expect(suite[0]?.content).toContain('id: FR-001');
    expect(suite[1]?.content).toContain('derives: FR-001');
    expect(suite[2]?.content).toContain('refines: FR-002');
    expect(suite[3]?.content).toContain('verifies: FR-002');
    expect(suite[3]?.content).toContain('type: test-case');
    for (const d of suite) {
      expect(d.content, d.file).toContain('regulatoryBasis: <указать значение>');
      expect(d.content, d.file).toContain('## Аудит операций');
    }
  });

  it('F-31.2/F-31.3: доменные профили содержат проверки обязательных разделов', () => {
    const base = parseConfig({}, 'x.json');
    for (const [domain, ruleId] of [
      ['bank', 'SA-CUS-911'],
      ['insurance', 'SA-CUS-921'],
      ['telecom', 'SA-CUS-931'],
      ['aspice', 'SA-CUS-941'],
      ['iec62304', 'SA-CUS-951'],
      ['gost', 'SA-CUS-961'],
      ['ecommerce', 'SA-CUS-971'],
    ] as const) {
      const cfg = applyDomainProfile(base, domain);
      const rule = cfg.customRules.find((r) => r.id === ruleId);
      expect(rule?.kind, domain).toBe('required-section');
    }
  });

  it('F-32.2: lifecycle-гейты acceptance/test накладывают severity; неизвестный гейт — ошибка', () => {
    const base = parseConfig({}, 'x.json');
    expect(applyLifecycleGate(base, 'acceptance').rules['SA-STR-036']).toBe('error');
    expect(applyLifecycleGate(base, 'test').rules['SA-STR-036']).toBe('warn');
    expect(applyLifecycleGate(base, 'maintenance').thresholds.failUnder).toBeGreaterThanOrEqual(80);
    expect(applyLifecycleGate(base, 'discovery').rules['SA-STR-035']).toBe('error');
    expect(applyLifecycleGate(base, 'review').rules['SA-STR-039']).toBe('error');
    expect(applyLifecycleGate(base, 'maintenance').rules['SA-STR-039']).toBe('warn');
    expect(() => applyLifecycleGate(base, 'release')).toThrow(/Неизвестный гейт/);
  });

  it('P2-19.4: изменение extends-файла инвалидирует кэш конфига в WorkspaceContext', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-cfgcache-'));
    writeFileSync(
      join(root, 'base.json'),
      JSON.stringify({ thresholds: { failUnder: 50 } }),
      'utf8',
    );
    writeFileSync(
      join(root, 'sa-kit.config.json'),
      JSON.stringify({ extends: ['./base.json'] }),
      'utf8',
    );
    const { WorkspaceContext } = require_core();
    const ctx = new WorkspaceContext(root);
    expect(ctx.getConfig().thresholds.failUnder).toBe(50);
    writeFileSync(
      join(root, 'base.json'),
      JSON.stringify({ thresholds: { failUnder: 61 } }),
      'utf8',
    );
    expect(ctx.getConfig().thresholds.failUnder).toBe(61);
  });
});

function require_core(): typeof import('../../src/core/index.js') {
  // Динамический импорт недоступен в синхронном it — тянем статически ниже.
  return core;
}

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

  it('P2-133: thresholds.dedupMaxDocs помечен deprecated в схеме и принимается для совместимости', () => {
    const schema = configToJsonSchema() as {
      properties: {
        thresholds: {
          properties: { dedupMaxDocs: { deprecated?: boolean; description?: string } };
        };
      };
    };
    const prop = schema.properties.thresholds.properties.dedupMaxDocs;
    expect(prop.deprecated).toBe(true);
    expect(prop.description).toContain('Устарело');
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-deprecated-'));
    try {
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ thresholds: { dedupMaxDocs: 1 } }),
        'utf8',
      );
      const loaded = loadConfig(root);
      expect(loaded.config.thresholds.dedupMaxDocs).toBe(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('committed schema равна сгенерированной из Zod', () => {
    const committed = JSON.parse(
      readFileSync(join(process.cwd(), 'schemas', 'sa-kit.schema.json'), 'utf8'),
    ) as unknown;
    expect(committed).toEqual(configToJsonSchema());
  });
});

describe('P2-96: профиль проекта', () => {
  it('загружает роль/гейт/паки из профиля; явные поля конфига побеждают, зависимости отслеживаются', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-profile-'));
    try {
      mkdirSync(join(root, 'packs'), { recursive: true });
      writeFileSync(
        join(root, 'profiles.json'),
        JSON.stringify({
          role: 'pm',
          gate: 'acceptance',
          thresholds: { failUnder: 75 },
          packs: ['packs/team.json'],
        }),
        'utf8',
      );
      writeFileSync(
        join(root, 'packs', 'team.json'),
        JSON.stringify({
          rules: [
            {
              id: 'SA-CUS-100',
              title: 'T',
              kind: 'pattern',
              pattern: 'FORBIDDEN',
              message: 'Hit',
              severity: 'warn',
            },
          ],
        }),
        'utf8',
      );
      // profile path и pack внутри профиля разрешаются относительно конфига
      writeFileSync(
        join(root, 'sa-kit.config.json'),
        JSON.stringify({ profile: 'profiles.json', thresholds: { failUnder: 90 } }),
        'utf8',
      );
      const loaded = loadConfig(root);
      expect(loaded.config.thresholds.failUnder).toBe(90);
      expect(loaded.config.customRules.map((r) => r.id)).toEqual(['SA-CUS-100']);
      // роль pm поднимает failUnder >= 85, gate test поднимает 036 до error
      expect(loaded.config.thresholds.failUnder).toBeGreaterThanOrEqual(85);
      expect(loaded.config.rules['SA-STR-036']).toBe('error');
      expect(loaded.dependencies.some((d) => d.endsWith('profiles.json'))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('P2-94: frontmatterFieldMap настраивает ключи шапки-таблицы, дефолт не ломается', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.frontmatterFieldMap = {
      id: 'Код',
      status: 'Состояние',
      title: 'Наименование',
      type: 'Вид',
    };
    const source =
      '# Требование\n\n| Поле | Значение |\n| --- | --- |\n| Код | US-001 |\n| Состояние | draft |\n| Наименование | Вход |\n| Вид | user-story |\n\n## Критерии приёмки\n\n- AC1: за 2 с.\n\n## Негативный сценарий\n\nОшибка.\n';
    const mapped = runStructural([{ path: 'a.md', source }], config);
    expect(mapped.files[0]?.id).toBe('US-001');
    expect(mapped.files[0]?.diagnostics.map((d) => d.ruleId)).not.toContain('SA-STR-013');
    const fallback = runStructural([{ path: 'a.md', source }], structuredClone(DEFAULT_CONFIG));
    expect(fallback.files[0]?.diagnostics.map((d) => d.ruleId)).toContain('SA-STR-001');
  });

  it('битый/несуществующий профиль — ошибка с путём', () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-profile-bad-'));
    try {
      writeFileSync(join(root, 'sa-kit.config.json'), '{"profile":"no.json"}', 'utf8');
      expect(() => loadConfig(root)).toThrow(/профиль проекта .*no\.json/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
