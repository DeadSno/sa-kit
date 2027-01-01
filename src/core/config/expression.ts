import type { Frontmatter, ParsedDocument } from '../types/index.js';

/**
 * F-80.1: безопасный mini-expression язык для кастомных правил паков:
 *   `priority >= 3 and due < today() + 30d`
 *   `status == "approved" or (version >= 2 and not expired)`
 * Без циклов, рекурсии пользовательских функций и IO; лимиты длины/узлов/глубины
 * по образцу pattern-guard.ts. Операнды — скалярные поля frontmatter, числа,
 * строки в кавычках, ISO-даты и `today()` с опциональным смещением `±Nd`.
 */

export const MAX_EXPRESSION_CHARS = 300;
export const MAX_EXPRESSION_NODES = 32;
export const MAX_EXPRESSION_DEPTH = 6;
export const MAX_EXPRESSION_TOKENS = 64;

export type ComparisonOp = '>=' | '<=' | '>' | '<' | '==' | '!=';

export type ExpressionNode =
  | { kind: 'and'; left: ExpressionNode; right: ExpressionNode }
  | { kind: 'or'; left: ExpressionNode; right: ExpressionNode }
  | { kind: 'not'; operand: ExpressionNode }
  | { kind: 'cmp'; op: ComparisonOp; left: ExpressionAtom; right: ExpressionAtom };

export interface ExpressionAtom {
  /** Имя поля frontmatter (`priority`), число/строка/дата или today(+/-Nd). */
  kind: 'field' | 'number' | 'string' | 'today';
  value: string | number;
  /** Смещение дней для today() (+30d / -7d). */
  offsetDays?: number;
}

type Token =
  | { kind: 'and' | 'or' | 'not' | 'lparen' | 'rparen' | 'op'; value: string }
  | { kind: 'atom'; atom: ExpressionAtom };

const TOKEN_RE =
  /\s*(?:(\band\b|\bor\b|\bnot\b)|([()])|(>=|<=|==|!=|>|<)|(today\(\)\s*(?:[+-]\s*\d+\s*d)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(-?\d+(?:[.,]\d+)?)|([A-Za-z_][\w.-]*))/giu;

function tokenize(expr: string): Token[] {
  const out: Token[] = [];
  let pos = 0;
  while (pos < expr.length) {
    if (/^\s+$/.test(expr.slice(pos))) break;
    TOKEN_RE.lastIndex = pos;
    const m = TOKEN_RE.exec(expr);
    if (!m || m.index !== pos) {
      throw new Error(`Выражение: нераспознанный фрагмент «${expr.slice(pos, pos + 24)}»`);
    }
    pos = TOKEN_RE.lastIndex;
    if (out.length >= MAX_EXPRESSION_TOKENS) {
      throw new Error(`Выражение: превышен лимит токенов (${MAX_EXPRESSION_TOKENS})`);
    }
    if (m[1]) {
      out.push({ kind: m[1].toLowerCase() as 'and' | 'or' | 'not', value: m[1] });
    } else if (m[2]) {
      out.push({ kind: m[2] === '(' ? 'lparen' : 'rparen', value: m[2] });
    } else if (m[3]) {
      out.push({ kind: 'op', value: m[3] });
    } else if (m[4]) {
      const offsetMatch = /([+-])\s*(\d+)\s*d$/i.exec(m[4]);
      const offsetDays = offsetMatch
        ? (offsetMatch[1] === '-' ? -1 : 1) * Number(offsetMatch[2])
        : 0;
      out.push({ kind: 'atom', atom: { kind: 'today', value: 'today', offsetDays } });
    } else if (m[5]) {
      const raw = m[5] as string;
      out.push({ kind: 'atom', atom: { kind: 'string', value: raw.slice(1, -1) } });
    } else if (m[6]) {
      out.push({ kind: 'atom', atom: { kind: 'number', value: Number(m[6].replace(',', '.')) } });
    } else if (m[7]) {
      out.push({ kind: 'atom', atom: { kind: 'field', value: m[7] as string } });
    }
  }
  if (out.length === 0) throw new Error('Выражение пустое');
  return out;
}

class ExpressionParser {
  private pos = 0;
  private nodes = 0;
  constructor(private readonly tokens: Token[]) {}

  private countNode(): void {
    this.nodes++;
    if (this.nodes > MAX_EXPRESSION_NODES) {
      throw new Error(`Выражение: превышен лимит узлов (${MAX_EXPRESSION_NODES})`);
    }
  }
  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }
  private take(): Token {
    const t = this.tokens[this.pos++];
    if (!t) throw new Error('Выражение оборвано');
    return t;
  }

  parse(depth = 0): ExpressionNode {
    const node = this.parseOr(depth);
    if (this.peek() !== undefined) {
      throw new Error(`Выражение: лишний токен «${JSON.stringify(this.peek())}»`);
    }
    return node;
  }

  private parseOr(depth: number): ExpressionNode {
    if (depth > MAX_EXPRESSION_DEPTH) {
      throw new Error(`Выражение: превышена глубина вложенности (${MAX_EXPRESSION_DEPTH})`);
    }
    let left = this.parseAnd(depth);
    while (this.peek()?.kind === 'or') {
      this.take();
      this.countNode();
      left = { kind: 'or', left, right: this.parseAnd(depth) };
    }
    return left;
  }

  private parseAnd(depth: number): ExpressionNode {
    let left = this.parseUnary(depth);
    while (this.peek()?.kind === 'and') {
      this.take();
      this.countNode();
      left = { kind: 'and', left, right: this.parseUnary(depth) };
    }
    return left;
  }

  private parseUnary(depth: number): ExpressionNode {
    if (this.peek()?.kind === 'not') {
      this.take();
      this.countNode();
      return { kind: 'not', operand: this.parseUnary(depth + 1) };
    }
    if (this.peek()?.kind === 'lparen') {
      this.take();
      const node = this.parseOr(depth + 1);
      const close = this.take();
      if (close.kind !== 'rparen') throw new Error('Выражение: ожидалась закрывающая скобка «)»');
      return node;
    }
    return this.parseCmp();
  }

  private parseCmp(): ExpressionNode {
    const left = this.take();
    if (left.kind !== 'atom') throw new Error('Выражение: ожидался операнд слева от сравнения');
    const op = this.take();
    if (op.kind !== 'op') throw new Error('Выражение: ожидался оператор сравнения');
    const right = this.take();
    if (right.kind !== 'atom') throw new Error('Выражение: ожидался операнд справа от сравнения');
    this.countNode();
    return { kind: 'cmp', op: op.value as ComparisonOp, left: left.atom, right: right.atom };
  }
}

/** Проверить и разобрать выражение; при ошибке — понятное сообщение с причиной. */
export function parseExpression(expr: string): ExpressionNode {
  const trimmed = expr.trim();
  if (!trimmed) throw new Error('Выражение пустое');
  if (trimmed.length > MAX_EXPRESSION_CHARS) {
    throw new Error(`Выражение: превышен лимит длины (${MAX_EXPRESSION_CHARS} символов)`);
  }
  return new ExpressionParser(tokenize(trimmed)).parse();
}

/** Поле frontmatter может быть числом или ISO-датой; today() даёт ISO-дату. */
function resolveAtom(
  atom: ExpressionAtom,
  fm: Frontmatter,
  now: Date,
): { kind: 'number' | 'string'; value: number | string } | undefined {
  if (atom.kind === 'number' || atom.kind === 'string') {
    return { kind: atom.kind, value: atom.value };
  }
  if (atom.kind === 'today') {
    const d = new Date(now.getTime());
    d.setUTCDate(d.getUTCDate() + (atom.offsetDays ?? 0));
    return { kind: 'string', value: d.toISOString().slice(0, 10) };
  }
  const raw = fm[atom.value];
  if (raw === undefined || raw === null || raw === '') return undefined;
  if (typeof raw === 'number' || typeof raw === 'boolean') {
    return { kind: 'number', value: typeof raw === 'boolean' ? (raw ? 1 : 0) : raw };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (/^-?\d+(?:[.,]\d+)?$/.test(trimmed)) {
      return { kind: 'number', value: Number(trimmed.replace(',', '.')) };
    }
    return { kind: 'string', value: trimmed };
  }
  return undefined;
}

function compare(
  op: ComparisonOp,
  left: ReturnType<typeof resolveAtom>,
  right: ReturnType<typeof resolveAtom>,
): boolean {
  // Неизвестное поле не должно создавать ложных находок: сравнение не выполняется.
  if (!left || !right) return false;
  let a: number | string = left.value;
  let b: number | string = right.value;
  // ISO-дата справа и слева сравнивается лексикографически; число с числом — численно.
  if (left.kind === 'string' && right.kind === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(b))) {
    // Если слева не ISO-дата, сравнение дат не имеет смысла.
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a))) return false;
  } else if (left.kind !== right.kind) {
    // Строка слева и число справа: номерные значения (например priority: "3") сравниваем как числа.
    if (
      left.kind === 'string' &&
      right.kind === 'number' &&
      /^-?\d+(?:[.,]\d+)?$/.test(String(a))
    ) {
      a = Number(String(a).replace(',', '.'));
    } else if (
      right.kind === 'string' &&
      left.kind === 'number' &&
      /^-?\d+(?:[.,]\d+)?$/.test(String(b))
    ) {
      b = Number(String(b).replace(',', '.'));
    } else {
      return false;
    }
  }
  switch (op) {
    case '>=':
      return a >= b;
    case '<=':
      return a <= b;
    case '>':
      return a > b;
    case '<':
      return a < b;
    case '==':
      return a === b;
    case '!=':
      return a !== b;
  }
}

function evalNode(node: ExpressionNode, fm: Frontmatter, now: Date): boolean {
  switch (node.kind) {
    case 'and':
      return evalNode(node.left, fm, now) && evalNode(node.right, fm, now);
    case 'or':
      return evalNode(node.left, fm, now) || evalNode(node.right, fm, now);
    case 'not':
      return !evalNode(node.operand, fm, now);
    case 'cmp':
      return compare(node.op, resolveAtom(node.left, fm, now), resolveAtom(node.right, fm, now));
  }
}

/** Вычислить выражение на frontmatter документа (без побочных эффектов, детерминированно). */
export function evaluateExpression(expr: string, fm: Frontmatter, now = new Date()): boolean {
  return evalNode(parseExpression(expr), fm, now);
}

/** Удобная обёртка для кастомного правила (kind=expression). */
export function expressionRuleMatches(
  doc: ParsedDocument,
  expr: string,
  now = new Date(),
): boolean {
  return evaluateExpression(expr, doc.frontmatter ?? {}, now);
}
