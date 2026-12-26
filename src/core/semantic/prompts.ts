export const PROMPT_VERSION = '0.0.2';
export const PROMPTS_VERSION = PROMPT_VERSION;

export const SEMANTIC_RULES = [
  { id: 'SA-SEM-001', title: 'Двусмысленная формулировка, допускающая несколько толкований' },
  { id: 'SA-SEM-002', title: 'Противоречие внутри документа или с критериями приёмки' },
  { id: 'SA-SEM-003', title: 'Неизмеримый критерий (нельзя проверить "да/нет")' },
  { id: 'SA-SEM-004', title: 'Неполнота: не описаны граничные условия и поведение при ошибках' },
  { id: 'SA-SEM-005', title: 'Невыполнимо или неопределённо по срокам/ресурсам' },
  { id: 'SA-SEM-006', title: 'Противоречие между документами (разные ограничения одной сущности)' },
] as const;

export const FINDINGS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['ruleId', 'severity', 'message', 'evidenceQuote'],
        properties: {
          ruleId: { type: 'string', enum: SEMANTIC_RULES.map((r) => r.id) },
          severity: { type: 'string', enum: ['warn', 'info'] },
          message: { type: 'string' },
          evidenceQuote: {
            type: 'string',
            description:
              'Точная подстрока документа, подтверждающая находку. Без неё находка будет отброшена.',
          },
          replacement: {
            type: 'string',
            description: 'Необязательно: предлагаемая замена для evidenceQuote.',
          },
        },
      },
    },
  },
  required: ['findings'],
} as const;

export const BATCH_FINDINGS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    documents: {
      type: 'array',
      items: {
        type: 'object',
        required: ['path', 'findings'],
        properties: {
          path: { type: 'string', description: 'Путь документа ровно как в промпте' },
          findings: FINDINGS_JSON_SCHEMA.properties.findings,
        },
      },
    },
  },
  required: ['documents'],
} as const;

export function buildSemanticBatchPrompt(
  docs: { id?: string | null; path: string; source: string }[],
): string {
  const rules = SEMANTIC_RULES.map((r) => `- ${r.id}: ${r.title}`).join('\n');
  const parts = docs.map(
    (d) => `<<<DOCUMENT path="${d.path}" id="${d.id ?? ''}">>>\n${d.source}\n<<<END DOCUMENT>>>`,
  );
  return [
    'Ты — ревьюер требований. Проверь КАЖДЫЙ документ ниже по правилам.',
    'Проверяй также противоречия МЕЖДУ документами (SA-SEM-006): evidenceQuote бери из того документа, в чьи findings помещаешь находку.',
    'Верни строго JSON: {"documents": [{"path": "...", "findings": [...]}]} — путь ровно как в разделителе документа.',
    'Для каждой находки укажи evidenceQuote — дословную подстроку именно этого документа; при возможности replacement — предлагаемую замену.',
    'Не выдумывай факты. Если в документе замечаний нет, верни для него пустой findings.',
    '',
    'Правила:',
    rules,
    '',
    ...parts,
  ].join('\n');
}

export function buildSemanticPrompt(doc: {
  id?: string | null;
  path: string;
  source: string;
}): string {
  const rules = SEMANTIC_RULES.map((r) => `- ${r.id}: ${r.title}`).join('\n');
  return [
    'Ты — ревьюер требований. Проверь документ только по правилам ниже.',
    'Верни строго JSON по схеме, без пояснений вне JSON.',
    'Для каждой находки укажи evidenceQuote — дословную подстроку документа.',
    'Не выдумывай факты, которых нет в документе. Если замечаний нет, верни {"findings": []}.',
    '',
    'Правила:',
    rules,
    '',
    `Документ (${doc.id ?? doc.path}):`,
    '<<<DOCUMENT>>>',
    doc.source,
    '<<<END DOCUMENT>>>',
  ].join('\n');
}
