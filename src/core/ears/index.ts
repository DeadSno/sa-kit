import { baseId } from '../ids/index.js';

/**
 * F-43.1: EARS-компилятор — формулировка → таблица решений/автомат и генерация TC.
 * Поддерживает RU/EN шаблоны: ubiquitous, event-driven (WHEN/Когда),
 * state-driven (WHILE/Пока), unwanted (IF…THEN… system shall not),
 * optional (WHERE/Там, где). Детерминированный regex-разбор без внешних зависимостей.
 */

export type EarsType = 'ubiquitous' | 'event-driven' | 'state-driven' | 'unwanted' | 'optional';

export interface EarsStatement {
  id?: string;
  type: EarsType;
  trigger?: string;
  condition?: string;
  subject: string;
  action: string;
  negated: boolean;
  source: string;
}

export interface EarsDecisionRow {
  conditions: Record<string, boolean>;
  outcome: string;
  statementId?: string;
}

export interface EarsDecisionTable {
  conditionLabels: string[];
  rows: EarsDecisionRow[];
  missingCombinations: Record<string, boolean>[];
}

export interface EarsTestCase {
  id: string;
  statementId?: string;
  title: string;
  given: string;
  when: string;
  /** Затем (используется имя, отличное от thenable-then). */
  outcome: string;
}

const MODAL_SRC = 'должен|должна|должно|должны|shall|must|should';
const NEG_RE =
  /(?<![A-Za-zА-Яа-яЁё])(?:не\s+(?:должен|должна|должно|должны)|shall\s+not|must\s+not|should\s+not)(?![A-Za-zА-Яа-яЁё])/i;

/** Разобрать одно EARS-предложение. Возвращает null, если шаблон не распознан. */
export function compileEarsStatement(source: string, id?: string): EarsStatement | null {
  const text = source.trim().replace(/\s+/g, ' ');
  const negated = NEG_RE.test(text);
  const modal = new RegExp(`(?<![A-Za-zА-Яа-яЁё])(?:${MODAL_SRC})(?![A-Za-zА-Яа-яЁё])`, 'i');
  const m = modal.exec(text);
  if (!m || m.index === undefined) return null;
  const prefix = text.slice(0, m.index).trim();
  const body = text.slice(m.index + m[0].length).trim();
  const subjectMatch =
    /^(система|сервис|приложение|the\s+system|the\s+service|the\s+application)(?![A-Za-zА-Яа-яЁё])\s*/i.exec(
      body,
    );
  const subject = subjectMatch?.[1] ?? 'система';
  const action = body
    .slice(subjectMatch?.[0].length ?? 0)
    .replace(/[.!?…]+$/, '')
    .trim();
  if (!action) return null;

  const SUBJECT_SRC =
    '(?:система|сервис|приложение|the\\s+system|the\\s+service|the\\s+application)';
  const eventRe = new RegExp(
    `^(?:когда|when|в\\s+случае|при)\\s+([\\s\\S]+?)[,;]?\\s+${SUBJECT_SRC}`,
    'i',
  );
  const unwantedRe = new RegExp(`^(?:если|if)\\s+([\\s\\S]+?)[,;]?\\s+${SUBJECT_SRC}`, 'i');
  const stateRe = new RegExp(`^(?:пока|while)\\s+([\\s\\S]+?)[,;]?\\s+${SUBJECT_SRC}`, 'i');
  const optionalRe = new RegExp(
    `^(?:там\\s*,?\\s*где|где|where)\\s+([\\s\\S]+?)[,;]?\\s+${SUBJECT_SRC}`,
    'i',
  );

  for (const [re, type] of [
    [unwantedRe, 'unwanted'],
    [eventRe, 'event-driven'],
    [stateRe, 'state-driven'],
    [optionalRe, 'optional'],
  ] as const) {
    const hit = re.exec(prefix);
    if (hit?.[1]) {
      return {
        ...(id ? { id: baseId(id) } : {}),
        type: negated && type === 'unwanted' ? 'unwanted' : type,
        trigger: type === 'event-driven' || type === 'unwanted' ? hit[1].trim() : undefined,
        condition: type === 'state-driven' || type === 'optional' ? hit[1].trim() : undefined,
        subject,
        action,
        negated,
        source,
      };
    }
  }
  if (/^(?:система|сервис|приложение|the\s+system|the\s+service|the\s+application)/i.test(prefix)) {
    return {
      ...(id ? { id: baseId(id) } : {}),
      type: 'ubiquitous',
      subject,
      action,
      negated,
      source,
    };
  }
  return null;
}

/**
 * Таблица решений по условным EARS-предложениям: каждое уникальное условие
 * становится булевой колонкой; строки — формулировки из корпуса. Незаполненные
 * комбинации перечисляются в missingCombinations (детерминированный гейт полноты).
 */
export function buildEarsDecisionTable(statements: EarsStatement[]): EarsDecisionTable {
  const conditions = new Map<string, boolean[]>();
  const rows: EarsDecisionRow[] = [];
  for (const st of statements) {
    const clause = st.trigger ?? st.condition;
    if (!clause) continue;
    const key = clause.toLowerCase().replace(/\s+/g, ' ').trim();
    const values = conditions.get(key) ?? [];
    values.push(true);
    conditions.set(key, values);
    rows.push({
      conditions: { [key]: true },
      outcome: `${st.negated ? 'НЕ ' : ''}${st.action}`,
      ...(st.id ? { statementId: st.id } : {}),
    });
  }
  const labels = [...conditions.keys()].sort();
  if (labels.length === 0 || labels.length > 6) {
    return { conditionLabels: labels, rows, missingCombinations: [] };
  }
  const covered = new Set(
    rows.map((r) => labels.map((l) => (r.conditions[l] ? '1' : '0')).join('')),
  );
  const missingCombinations: Record<string, boolean>[] = [];
  const total = 2 ** labels.length;
  for (let mask = 0; mask < total; mask++) {
    const bits = labels.map((_, i) => Boolean((mask >> i) & 1));
    const key = bits.map((b) => (b ? '1' : '0')).join('');
    if (!covered.has(key)) {
      missingCombinations.push(Object.fromEntries(labels.map((l, i) => [l, bits[i] ?? false])));
    }
  }
  return { conditionLabels: labels, rows, missingCombinations };
}

/** Генерация TC из EARS-формулировок: Given/When/Then + негативная ветка для IF/WHEN. */
export function generateEarsTestCases(statements: EarsStatement[]): EarsTestCase[] {
  const out: EarsTestCase[] = [];
  statements.forEach((st, idx) => {
    const num = String(out.length + 1).padStart(3, '0');
    const base = {
      ...(st.id ? { statementId: st.id } : {}),
      given: st.condition ? `Условие: ${st.condition}` : 'Система в рабочем состоянии',
    };
    if (st.type === 'unwanted' || st.negated) {
      out.push({
        ...base,
        id: `TC-EARS-${num}`,
        title: `Запрет при ${st.trigger ?? 'недопустимом вводе'} (${st.id ?? `EARS-${idx + 1}`})`,
        when: `Событие: ${st.trigger ?? 'недопустимое действие'}`,
        outcome: `${st.subject} не выполняет: ${st.action}`,
      });
    } else if (st.trigger) {
      out.push({
        ...base,
        id: `TC-EARS-${num}`,
        title: `Реакция на ${st.trigger} (${st.id ?? `EARS-${idx + 1}`})`,
        when: `Событие: ${st.trigger}`,
        outcome: `${st.subject} ${st.action}`,
      });
    } else {
      out.push({
        ...base,
        id: `TC-EARS-${num}`,
        title: `Базовое поведение (${st.id ?? `EARS-${idx + 1}`})`,
        when: 'Выполняется штатная операция',
        outcome: `${st.subject} ${st.action}`,
      });
    }
  });
  return out;
}
