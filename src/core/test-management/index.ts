import { baseId } from '../ids/index.js';
import type { ParsedDocument } from '../types/index.js';

/**
 * F-54.2: экспорт тест-кейсов в системы управления тестированием
 * (TestIT и Allure TestOps) в их REST-форматах без сети —
 * полезную нагрузку формирует вызывающий конвейер с секретами из env.
 */

export type TestManagementTarget = 'testit' | 'allure-testops';

export interface TestManagementOptions {
  target: TestManagementTarget;
  projectId?: string;
  suiteId?: string;
}

const AC_ITEM_RE = /^\s*(?:[-*]|\d+\.)\s+AC\w*\s*:\s*(.+)$/i;

function acItemsOf(doc: ParsedDocument): { id: string; text: string }[] {
  const id = doc.frontmatter?.id ? baseId(String(doc.frontmatter.id)) : 'REQ';
  const title = typeof doc.frontmatter?.title === 'string' ? doc.frontmatter.title : id;
  const lines = doc.source.split('\n');
  const out: { id: string; text: string }[] = [];
  let n = 0;
  for (const raw of lines) {
    const m = AC_ITEM_RE.exec(raw);
    if (m?.[1]) {
      n++;
      out.push({
        id: `${id}.AC${n}`,
        text: `${title}: ${m[1].trim().replace(/\s+/g, ' ')}`,
      });
    }
  }
  return out;
}

/** Экспорт всех AC как тест-кейсов в формате TestIT (POST /api/v2/testcases). */
export function buildTestItExport(
  docs: ParsedDocument[],
  opts: { projectId?: string } = {},
): { projectId?: string; testcases: { name: string; description: string; externalId?: string }[] } {
  const testcases: { name: string; description: string; externalId?: string }[] = [];
  for (const doc of docs) {
    for (const ac of acItemsOf(doc)) {
      testcases.push({ name: ac.text.slice(0, 200), description: ac.id, externalId: ac.id });
    }
  }
  return { ...(opts.projectId ? { projectId: opts.projectId } : {}), testcases };
}

/** Экспорт всех AC как тест-кейсов Allure TestOps (POST /testcasemanagement/api/testcase). */
export function buildAllureTestOpsExport(
  docs: ParsedDocument[],
  opts: { projectId?: string; suiteId?: string } = {},
): {
  projectId?: string;
  suiteId?: string;
  testcases: { name: string; description?: string; externalId?: string }[];
} {
  const testcases: { name: string; description?: string; externalId?: string }[] = [];
  for (const doc of docs) {
    for (const ac of acItemsOf(doc)) {
      testcases.push({ name: ac.text.slice(0, 200), description: ac.id, externalId: ac.id });
    }
  }
  return {
    ...(opts.projectId ? { projectId: opts.projectId } : {}),
    ...(opts.suiteId ? { suiteId: opts.suiteId } : {}),
    testcases,
  };
}

/** Единая точка сборки экспорта по целевому трекеру тестов. */
export function buildTestManagementExport(
  docs: ParsedDocument[],
  opts: TestManagementOptions,
): string {
  if (opts.target === 'testit') return JSON.stringify(buildTestItExport(docs, opts), null, 2);
  return JSON.stringify(buildAllureTestOpsExport(docs, opts), null, 2);
}
