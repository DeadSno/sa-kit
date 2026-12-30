import { createHash } from 'node:crypto';
import { lintText, RULES, version } from '../../src/browser/index.js';
import {
  createHash as browserCreateHash,
  clearVirtualFiles,
  dirname,
  existsSync,
  inflateSync,
  join,
  randomUUID,
  readFileSync,
  registerVirtualFiles,
  relative,
  resolve,
} from '../../src/browser/shims.js';
import { DEFAULT_CONFIG } from '../../src/core/config/index.js';
import { runStructural } from '../../src/core/validator/index.js';

describe('F-57.1: браузерное ядро и шиммы node:*', () => {
  it('SHA-256 шимма совпадает с node:crypto на UTF-8 и пустой строке', () => {
    for (const text of ['', 'привет SA-Kit', 'a'.repeat(1000), 'эмодзи 🚀']) {
      const expected = createHash('sha256').update(text, 'utf8').digest('hex');
      expect(browserCreateHash('sha256').update(text).digest('hex')).toBe(expected);
    }
    const digest = browserCreateHash('sha256').update('test').digest();
    expect(typeof digest === 'object' && digest && 'readUInt32BE' in digest).toBe(true);
    if (typeof digest === 'object' && digest && 'readUInt32BE' in digest) {
      expect(digest.readUInt32BE(0)).toBe(
        createHash('sha256').update('test').digest().readUInt32BE(0),
      );
    }
  });

  it('виртуальная FS и posix-пути работают без node:fs/node:path', () => {
    clearVirtualFiles();
    registerVirtualFiles({ 'spec/US-001.md': 'Текст требования' });
    expect(existsSync('spec/US-001.md')).toBe(true);
    expect(readFileSync('spec/US-001.md', 'utf8')).toBe('Текст требования');
    expect(resolve('/workspace', 'spec/US-001.md')).toBe('/workspace/spec/US-001.md');
    expect(dirname('/workspace/spec/US-001.md')).toBe('/workspace/spec');
    expect(join('/workspace', 'spec', 'US-001.md')).toBe('/workspace/spec/US-001.md');
    expect(relative('/workspace/spec', '/workspace/other/a.md')).toBe('../other/a.md');
    expect(randomUUID()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(() => inflateSync()).toThrow(/Браузерная сборка/);
    clearVirtualFiles();
  });

  it('lintText даёт те же диагностики, что runStructural на Node', () => {
    const source = 'Система должна работать хорошо и быстро.';
    const browser = lintText(source, { fileName: 'bad.md' });
    const node = runStructural([{ path: 'bad.md', source }], DEFAULT_CONFIG);
    expect(browser.summary.score).toBe(node.summary.score);
    expect(browser.files[0]?.diagnostics.map((d) => d.ruleId)).toEqual(
      node.files[0]?.diagnostics.map((d) => d.ruleId),
    );
    expect(RULES).toHaveLength(56);
    expect(version).toBe('0.0.5');
  });
});
