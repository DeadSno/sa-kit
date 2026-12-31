import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAllDocuments } from 'yaml';

/** F-58.1: нативные CI-артефакты согласованы с SARIF/JSON-контрактом sa-kit. */
describe('F-58.1: GitLab component, Azure task, reviewdog/Danger', () => {
  const ci = (rel: string): string => readFileSync(join(process.cwd(), 'ci', rel), 'utf8');

  it('GitLab component: spec.inputs и job с SARIF+JSON гейтом', () => {
    const docs = parseAllDocuments(ci('gitlab-component/template.yml'));
    expect(docs).toHaveLength(2);
    const spec = docs[0]?.toJS() as { spec: { inputs: Record<string, unknown> } };
    const job = docs[1]?.toJS() as Record<
      string,
      { script: string[]; artifacts: { paths: string[] } }
    >;
    expect(Object.keys(spec.spec.inputs)).toEqual(
      expect.arrayContaining(['paths', 'fail-under', 'privacy', 'image', 'version']),
    );
    const lint = job['sa-kit:lint'];
    expect(lint?.script.join(' ')).toContain('--format sarif');
    expect(lint?.script.join(' ')).toContain('--fail-under');
    expect(lint?.artifacts.paths).toEqual(['sa-kit.sarif', 'sa-kit-report.json']);
    expect(existsSync(join(process.cwd(), 'ci/gitlab-component/README.md'))).toBe(true);
  });

  it('Azure task.json deserialize и вызывает index.js; reviewdog/Danger используют SARIF', () => {
    const task = JSON.parse(ci('azure-task/task.json')) as {
      name: string;
      inputs: { name: string }[];
      execution: { Node: { target: string } };
      version: { Major: number };
    };
    expect(task.name).toBe('SA-KitLint');
    expect(task.inputs.map((i) => i.name)).toEqual(['paths', 'failUnder', 'privacy']);
    expect(task.execution.Node.target).toBe('index.cjs');
    expect(ci('azure-task/index.cjs')).toContain('sa-kit.sarif');
    expect(ci('reviewdog.example.yml')).toContain('reviewdog -f=sarif');
    expect(ci('dangerfile.sa-kit.cjs')).toContain('sarif.runs');
    const reviewdogDocs = parseAllDocuments(ci('reviewdog.example.yml'));
    expect(reviewdogDocs[0]?.toJS()).toBeTruthy();
  });

  it('все workflow в .github/workflows валидны как YAML (регрессия кавычек в name)', () => {
    const dir = join(process.cwd(), '.github', 'workflows');
    const files = readdirSync(dir).filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const docs = parseAllDocuments(readFileSync(join(dir, f), 'utf8'));
      expect(
        docs.some((d) => d.errors.length > 0),
        f,
      ).toBe(false);
    }
  });
});
