import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * F-35.3: реестр секретов и защита от случайного коммита токенов в шаблоны CI,
 * composite-action, конфиг-пример и workflow. Сканируются только репозиторные
 * артефакты конфигурации/поставки (не docs/tests/fixtures).
 */
describe('F-35.3: реестр секретов и отсутствие токенов в шаблонах поставки', () => {
  const root = process.cwd();
  const files: string[] = [];
  const add = (rel: string): void => {
    files.push(rel);
  };
  add('action.yml');
  add('action/action.yml');
  add('ci/gitlab-ci.example.yml');
  add('ci/azure-pipelines.example.yml');
  add('sa-kit.config.example.json');
  for (const f of readdirSync(join(root, '.github', 'workflows'))) {
    if (f.endsWith('.yml') || f.endsWith('.yaml')) add(join('.github', 'workflows', f));
  }

  const secretPatterns: { name: string; re: RegExp }[] = [
    { name: 'Anthropic/OpenAI key', re: /sk-(?:ant-)?[A-Za-z0-9_-]{20,}/ },
    { name: 'GitHub PAT', re: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
    { name: 'GitLab PAT', re: /\bglpat-[A-Za-z0-9_-]{10,}\b/ },
    { name: 'Slack token', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
    { name: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/ },
    { name: 'Private key', re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  ];

  it('в шаблонах CI/action/конфиг-примере/workflow нет литеральных токенов', () => {
    for (const rel of files) {
      const text = readFileSync(join(root, rel), 'utf8');
      for (const { name, re } of secretPatterns) {
        expect(text, `${rel}: найден похожий на секрет литерал (${name})`).not.toMatch(re);
      }
    }
  });

  it('docs/INTEGRATION.md содержит реестр всех переменных-секретов коннекторов и семантики', () => {
    const doc = readFileSync(join(root, 'docs', 'INTEGRATION.md'), 'utf8');
    for (const env of [
      'JIRA_BASE_URL',
      'JIRA_EMAIL',
      'JIRA_API_TOKEN',
      'YOUTRACK_BASE_URL',
      'YOUTRACK_TOKEN',
      'GITLAB_BASE_URL',
      'GITLAB_TOKEN',
      'AZURE_DEVOPS_BASE_URL',
      'AZURE_DEVOPS_TOKEN',
      'CONFLUENCE_BASE_URL',
      'CONFLUENCE_TOKEN',
      'CONFLUENCE_EMAIL',
      'NOTION_TOKEN',
      'SA_KIT_OIDC_TOKEN',
      'SA_KIT_OIDC_TOKEN_URL',
      'SA_KIT_OIDC_CLIENT_ID',
      'SA_KIT_OIDC_CLIENT_SECRET',
      'SA_KIT_LLM_API_KEY',
      'SA_KIT_MCP_TOKEN',
      'VSCE_PAT',
      'OVSX_TOKEN',
    ]) {
      expect(doc, `в реестре секретов нет ${env}`).toContain(env);
    }
  });
});
