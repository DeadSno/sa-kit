import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { traceRequirements } from '../../src/core/tracer/index.js';

describe('traceRequirements', () => {
  it('находит ID в коде, непокрытые требования и orphan-ID', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-trace-'));
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'auth.ts'), '// covers US-001\n// see also US-999\n', 'utf8');
    writeFileSync(join(root, 'notes.txt'), 'US-002 в текстовом файле не считается\n', 'utf8');

    const report = await traceRequirements({ rootDir: root, requirementIds: ['US-001', 'US-002'] });

    expect(report.requirements.find((r) => r.id === 'US-001')?.refs).toHaveLength(1);
    expect(report.requirements.find((r) => r.id === 'US-002')?.refs).toHaveLength(0);
    expect(report.orphans.map((o) => o.id)).toEqual(['US-999']);
    expect(report.coverage).toEqual({ covered: 1, total: 2, percent: 50 });
  });
});
