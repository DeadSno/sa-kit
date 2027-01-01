import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CommunityPackIndexSchema,
  indexEntryCompatibilityError,
} from '../../src/cli/commands/packs.js';
import { loadPackCases } from '../../src/cli/pack-test.js';

// F-81.2: метаданные corpus/minCoreVersion community-index и корпуса встроенных паков.

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('F-81.2: community-index метаданные', () => {
  it('CommunityPackIndexSchema принимает corpus/minCoreVersion и проверяет формат версии', () => {
    const parsed = CommunityPackIndexSchema.safeParse({
      schemaVersion: 1,
      packs: [
        {
          name: 'technical',
          version: '1.0.0',
          coreVersion: '>=0.0.1',
          minCoreVersion: '0.0.1',
          corpus: 'technical.labeled.jsonl',
          path: 'technical.json',
        },
      ],
    });
    expect(parsed.success).toBe(true);
    // minCoreVersion — точная X.Y.Z, а не диапазон.
    expect(
      CommunityPackIndexSchema.safeParse({
        schemaVersion: 1,
        packs: [
          {
            name: 'bad',
            version: '1.0.0',
            minCoreVersion: '>=0.0.1',
            path: 'bad.json',
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('indexEntryCompatibilityError учитывает и coreVersion, и minCoreVersion', () => {
    expect(indexEntryCompatibilityError({}, '0.0.5')).toBeNull();
    expect(
      indexEntryCompatibilityError({ coreVersion: '>=0.0.1', minCoreVersion: '0.0.1' }, '0.0.5'),
    ).toBeNull();
    expect(indexEntryCompatibilityError({ minCoreVersion: '0.1.0' }, '0.0.5')).toMatch(/0\.1\.0/);
    expect(
      indexEntryCompatibilityError({ coreVersion: '>=0.9.0', minCoreVersion: '0.0.1' }, '0.0.5'),
    ).toMatch(/0\.9\.0/);
  });

  it('встроенный community-index валиден, и у всех паков есть непустой корпус', () => {
    const indexDir = join(repoRoot, 'spec', 'packs');
    const raw = JSON.parse(readFileSync(join(indexDir, 'community-index.json'), 'utf8')) as unknown;
    const parsed = CommunityPackIndexSchema.parse(raw);
    expect(parsed.packs.length).toBeGreaterThanOrEqual(3);
    for (const entry of parsed.packs) {
      expect(entry.minCoreVersion).toMatch(/^\d+\.\d+\.\d+$/);
      expect(indexEntryCompatibilityError(entry, '0.0.5')).toBeNull();
      expect(entry.corpus).toBeDefined();
      const cases = loadPackCases(join(indexDir, entry.corpus ?? ''));
      expect(cases.length).toBeGreaterThan(0);
      expect(cases.some((c) => c.expect === null)).toBe(true);
      expect(cases.some((c) => c.expect !== null && c.expect !== undefined)).toBe(true);
    }
  });
});
