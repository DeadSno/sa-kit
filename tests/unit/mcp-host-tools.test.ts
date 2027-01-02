import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  callInterview,
  callSemanticReview,
  type McpHostBridge,
  samplingResultText,
} from '../../src/mcp/host-tools.js';

// F-69: MCP sampling (sa_semantic_review) и elicitation (sa_interview).

const DOC = `---
id: US-100
type: user-story
title: Вход
status: draft
---

# Вход

Система хорошо работала при входе пользователя.

## Критерии приёмки

- AC1: Вход за 2 секунды.

## Негативный сценарий

Ошибка пароля.
`;

const QUOTE = 'хорошо работала';
const bridge = (overrides: Partial<McpHostBridge> = {}): McpHostBridge => ({
  supportsSampling: false,
  requestSampling: async () => {
    throw new Error('sampling не разрешён');
  },
  supportsElicitation: false,
  elicitInput: async () => ({ action: 'decline' }),
  ...overrides,
});

describe('F-69.1: sa_semantic_review через sampling', () => {
  it('samplingResultText извлекает только текстовые блоки', () => {
    expect(
      samplingResultText({
        content: [
          { type: 'text', text: '{"findings": []}' },
          { type: 'image', data: 'x' },
          { type: 'text', text: 'ок' },
        ],
      }),
    ).toBe('{"findings": []}\nок');
    expect(samplingResultText(null)).toBe('');
  });

  it('без capability — честный ответ «используйте start/submit», контракт не ломается', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
    try {
      writeFileSync(join(root, 'a.md'), DOC, 'utf8');
      const res = await callSemanticReview(bridge(), { path: 'a.md' }, root);
      expect(res.supported).toBe(false);
      expect(String(res.fallback)).toContain('sa_semantic_start');
      expect(String(res.fallback)).toContain('sa_semantic_submit');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('с capability — один вызов sampling, валидация findings по тексту и слияние отчёта', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
    try {
      writeFileSync(join(root, 'a.md'), DOC, 'utf8');
      let calls = 0;
      const host = bridge({
        supportsSampling: true,
        requestSampling: async () => {
          calls++;
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  findings: [
                    {
                      ruleId: 'SA-SEM-003',
                      severity: 'warn',
                      message: '«хорошо работала» нельзя проверить',
                      evidenceQuote: QUOTE,
                    },
                    {
                      ruleId: 'SA-SEM-003',
                      severity: 'warn',
                      message: 'цитата отсутствует в документе',
                      evidenceQuote: 'нет такого текста',
                    },
                  ],
                }),
              },
            ],
          };
        },
      });
      const res = await callSemanticReview(host, { path: 'a.md' }, root);
      expect(calls).toBe(1);
      expect(res.supported).toBe(true);
      expect(res.semantic).toEqual({ accepted: 1, dropped: 1 });
      const report = res.report as { files: { diagnostics: { ruleId: string }[] }[] };
      expect(report.files[0]?.diagnostics.some((d) => d.ruleId === 'SA-SEM-003')).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('F-69.2: sa_interview через elicitation', () => {
  it('без capability — честный ответ про недоступность elicitation/create', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
    try {
      writeFileSync(join(root, 'a.md'), DOC, 'utf8');
      const res = await callInterview(bridge(), { path: 'a.md' }, root);
      expect(res.supported).toBe(false);
      expect(String(res.fallback)).toContain('elicitation/create');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('с capability — вопросы из диагностик → черновик по draft-контракту (без записи файлов)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
    try {
      writeFileSync(join(root, 'a.md'), DOC, 'utf8');
      let schema: unknown;
      const host = bridge({
        supportsElicitation: true,
        elicitInput: async (params) => {
          schema = params.requestedSchema;
          return {
            action: 'accept',
            content: { question: 1, answer: 'Зафиксировать измеримый критерий входа' },
          };
        },
      });
      const res = await callInterview(host, { path: 'a.md' }, root);
      expect(res.supported).toBe(true);
      expect(Array.isArray(res.questions)).toBe(true);
      expect((res.questions as unknown[]).length).toBeGreaterThan(0);
      expect((schema as { type?: string })?.type).toBe('object');
      expect(res.proposal).toMatchObject({
        text: 'Зафиксировать измеримый критерий входа',
      });
      expect(
        DOC.includes(String((res.proposal as { evidenceQuote?: string })?.evidenceQuote ?? '')),
      ).toBe(true);
      expect(readdirSync(root)).toEqual(['a.md']); // файлы не пишутся
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('decline/cancel — черновик не создаётся', async () => {
    const root = mkdtempSync(join(tmpdir(), 'sa-kit-f69-'));
    try {
      writeFileSync(join(root, 'a.md'), DOC, 'utf8');
      const res = await callInterview(
        bridge({ supportsElicitation: true, elicitInput: async () => ({ action: 'decline' }) }),
        { path: 'a.md' },
        root,
      );
      expect(res.supported).toBe(true);
      expect(res.action).toBe('decline');
      expect(res.proposal).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
