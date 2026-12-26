import type { SaKitConfig } from '../config/index.js';
import { TYPE_PREFIX } from '../ids/index.js';
import { parseDocument } from '../parser/index.js';
import type { Diagnostic, Frontmatter, ParsedDocument, SemanticFinding } from '../types/index.js';
import type { InputFile } from '../validator/index.js';

export interface FixResult {
  path: string;
  source: string;
  changed: boolean;
  appliedRules: string[];
}

function yamlScalar(value: string): string {
  return /[:#[\]{}>|*&!%@`]/.test(value) || value.trim() !== value ? JSON.stringify(value) : value;
}

function nextIdForType(type: string, used: Set<string>): string {
  const prefix = TYPE_PREFIX[type] ?? 'US';
  const re = new RegExp(`^${prefix}-(\\d+)$`);
  let max = 0;
  for (const id of used) {
    const m = id.match(re);
    if (m?.[1]) max = Math.max(max, Number.parseInt(m[1], 10));
  }
  const next = max + 1;
  const id = `${prefix}-${String(next).padStart(3, '0')}`;
  used.add(id);
  return id;
}

function titleFromDoc(doc: ParsedDocument): string {
  const h1 = doc.headings.find((h) => h.depth === 1);
  if (!h1) return 'Новое требование';
  const stripped = h1.text
    .replace(/^(US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\s*[—–-]?\s*/, '')
    .trim();
  return stripped || h1.text;
}

function fixFrontmatter(
  file: InputFile,
  usedIds: Set<string>,
): { source: string; changed: boolean } {
  const doc = parseDocument(file.path, file.source);
  if (doc.frontmatterError) return { source: file.source, changed: false };
  const fm: Frontmatter = doc.frontmatter ?? {};
  const missing: [string, string][] = [];
  if (!fm.title) missing.push(['title', titleFromDoc(doc)]);
  if (!fm.type) missing.push(['type', 'user-story']);
  if (!fm.status) missing.push(['status', 'draft']);
  if (!fm.id) {
    const type = fm.type ?? 'user-story';
    missing.push(['id', nextIdForType(type, usedIds)]);
  }
  if (missing.length === 0) return { source: file.source, changed: false };

  const linesToInsert = missing.map(([k, v]) => `${k}: ${yamlScalar(v)}`);
  const lines = file.source.split('\n');
  const hasYamlBlock = lines[0]?.trim() === '---';
  if (hasYamlBlock) {
    const closeIdx = lines.findIndex((l, i) => i > 0 && l.trim() === '---');
    if (closeIdx > 0) {
      lines.splice(closeIdx, 0, ...linesToInsert);
      return { source: lines.join('\n'), changed: true };
    }
  }
  const block = ['---', ...linesToInsert, '---', ''].join('\n');
  return { source: `${block}\n${file.source}`, changed: true };
}

function insertAfterH1(source: string, skeleton: string): string {
  const lines = source.split('\n');
  const h1Idx = lines.findIndex((l) => /^#\s+/.test(l));
  if (h1Idx >= 0) {
    lines.splice(h1Idx + 1, 0, '', skeleton);
    return lines.join('\n');
  }
  return `${source.replace(/\n*$/, '\n')}\n${skeleton}\n`;
}

function appendSection(source: string, heading: string, body: string): string {
  const sep = source.endsWith('\n') ? '\n' : '\n\n';
  return `${source}${sep}${heading}\n\n${body}\n`;
}

/**
 * Детерминированные авто-фиксы (--fix): недостающие поля frontmatter (с генерацией
 * следующего свободного ID), скелет триады истории, разделы критериев и негативного сценария.
 */
export interface PlanFixesOptions {
  /** Применять только фикс одного правила (для editor quick-fix). */
  onlyRule?: string;
}

export function planFixes(
  files: InputFile[],
  config: SaKitConfig,
  opts: PlanFixesOptions = {},
): FixResult[] {
  const only = opts.onlyRule;
  const stepEnabled = (rules: string[]): boolean => !only || rules.includes(only);
  const off = (ruleId: string): boolean => config.rules[ruleId] === 'off';
  const usedIds = new Set<string>();
  for (const f of files) {
    const doc = parseDocument(f.path, f.source);
    if (doc.frontmatter?.id) usedIds.add(doc.frontmatter.id);
    for (const h of doc.headings) {
      const m = h.text.match(/^(US|UC|FR|NFR)(?:-[A-Z]{2,4})?-\d{2,6}\b/);
      if (m?.[0]) usedIds.add(m[0]);
    }
  }

  return files.map((file) => {
    const applied: string[] = [];
    let source = file.source;

    const fmFix =
      (off('SA-STR-001') && off('SA-STR-004')) || !stepEnabled(['SA-STR-001', 'SA-STR-004'])
        ? { source, changed: false }
        : fixFrontmatter({ path: file.path, source }, usedIds);
    if (fmFix.changed) {
      source = fmFix.source;
      applied.push('SA-STR-001', 'SA-STR-004');
    }

    let doc = parseDocument(file.path, source);
    const text = doc.segments.map((s) => s.text).join(' ');
    const isUserStory = doc.frontmatter?.type === 'user-story';
    const hasTriad =
      /(как|as)\s+[^.]{0,120}?(хочу|want)/iu.test(text) && /(чтобы|so that)/iu.test(text);
    if (isUserStory && !hasTriad && !off('SA-STR-005') && stepEnabled(['SA-STR-005'])) {
      source = insertAfterH1(source, 'Как пользователь, я хочу <действие>, чтобы <ценность>.');
      applied.push('SA-STR-005');
      doc = parseDocument(file.path, source);
    }

    const hasAc = doc.headings.some((h) =>
      /(критер|acceptance|постуслов|postcondition)/i.test(h.text),
    );
    if (!hasAc && !off('SA-STR-007') && stepEnabled(['SA-STR-007', 'SA-STR-008'])) {
      source = appendSection(source, '## Критерии приёмки', '- AC1:');
      applied.push('SA-STR-007', 'SA-STR-008');
      doc = parseDocument(file.path, source);
    }

    const haystack = `${doc.headings.map((h) => h.text).join(' ')} ${doc.segments.map((s) => s.text).join(' ')}`;
    const hasNegative =
      /(негативн|ошибк|исключ|сбо|недопустим|не допускает|превышен|отсутств|недостаточ|error|exception|negative|failure)/i.test(
        haystack,
      );
    if (!hasNegative && !off('SA-STR-009') && stepEnabled(['SA-STR-009'])) {
      source = appendSection(
        source,
        '## Негативный сценарий',
        'Опишите поведение при недопустимом вводе или ошибке.',
      );
      applied.push('SA-STR-009');
    }

    return { path: file.path, source, changed: source !== file.source, appliedRules: applied };
  });
}

export interface QuickFixPlan {
  ruleId: string;
  title: string;
  newSource: string;
}

const QUICKFIX_TITLES: Record<string, string> = {
  'SA-STR-001': 'SA-Kit: добавить недостающие поля frontmatter',
  'SA-STR-004': 'SA-Kit: добавить недостающие поля frontmatter',
  'SA-STR-005': 'SA-Kit: вставить скелет триады истории',
  'SA-STR-007': 'SA-Kit: добавить раздел критериев приёмки',
  'SA-STR-008': 'SA-Kit: добавить раздел критериев приёмки',
  'SA-STR-009': 'SA-Kit: добавить раздел негативного сценария',
};

function replaceRangeText(source: string, range: Diagnostic['range'], replacement: string): string {
  const lines = source.split('\n');
  const offsetOf = (line: number, column: number): number => {
    let offset = 0;
    for (let i = 0; i < Math.min(line - 1, lines.length); i++) {
      offset += (lines[i]?.length ?? 0) + 1;
    }
    return offset + Math.max(0, column - 1);
  };
  const start = offsetOf(range.start.line, range.start.column);
  const end = offsetOf(range.end.line, range.end.column);
  return source.slice(0, start) + replacement + source.slice(end);
}

/**
 * План быстрого исправления одной диагностики для редакторов:
 * suggestion семантики применяется точечно, структурные правила — через planFixes(onlyRule).
 */
export function planQuickFixForDiagnostic(
  file: InputFile,
  config: SaKitConfig,
  diagnostic: Diagnostic,
): QuickFixPlan | null {
  if (diagnostic.suggestion) {
    return {
      ruleId: diagnostic.ruleId,
      title: 'SA-Kit: применить предложенную замену',
      newSource: replaceRangeText(file.source, diagnostic.range, diagnostic.suggestion),
    };
  }
  const [fixed] = planFixes([file], config, { onlyRule: diagnostic.ruleId });
  if (!fixed?.changed) return null;
  const relevant =
    diagnostic.ruleId === 'SA-STR-001' || diagnostic.ruleId === 'SA-STR-004'
      ? fixed.appliedRules.some((r) => r === 'SA-STR-001' || r === 'SA-STR-004')
      : fixed.appliedRules.includes(diagnostic.ruleId);
  if (!relevant) return null;
  return {
    ruleId: diagnostic.ruleId,
    title: QUICKFIX_TITLES[diagnostic.ruleId] ?? 'SA-Kit: исправить',
    newSource: fixed.source,
  };
}

/** Применяет replacement из semantic findings к тексту (первое вхождение каждой цитаты, от конца документа). */
export function applySemanticReplacements(source: string, findings: SemanticFinding[]): string {
  const reps = findings
    .filter((f) => f.replacement)
    .map((f) => ({
      quote: f.evidenceQuote,
      replacement: f.replacement as string,
      index: source.indexOf(f.evidenceQuote),
    }))
    .filter((r) => r.index >= 0)
    .sort((a, b) => b.index - a.index);
  let out = source;
  for (const r of reps) {
    out = out.slice(0, r.index) + r.replacement + out.slice(r.index + r.quote.length);
  }
  return out;
}
