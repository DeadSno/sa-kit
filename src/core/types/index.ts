import type { Root } from 'mdast';

export const CORE_VERSION = '0.0.5';

/** P2-126/F-83: базовый URL каталога правил (якоря `<id в нижнем регистре>`). */
export const RULES_DOC_BASE = 'https://github.com/DeadSno/sa-kit/blob/main/docs/RULES.md';

export type Severity = 'error' | 'warn' | 'info';
export type DiagnosticSource = 'structural' | 'semantic' | 'trace';
export type DocType = 'user-story' | 'use-case' | 'prd' | 'nfr';

export interface TextPosition {
  line: number;
  column: number;
}

export interface SourceRange {
  start: TextPosition;
  end: TextPosition;
}

export interface Diagnostic {
  ruleId: string;
  severity: Severity;
  message: string;
  range: SourceRange;
  source: DiagnosticSource;
  /** Предлагаемая замена проблемного фрагмента (от семантической модели). */
  suggestion?: string;
  /** F-68.1: доля голосов модели за находку при self-consistency (0..1), аддитивное поле. */
  confidence?: number;
}

export interface Frontmatter {
  id?: string;
  type?: string;
  title?: string;
  status?: string;
  priority?: string;
  version?: string | number;
  supersedes?: string;
  lint?: { disable?: string[] };
  [key: string]: unknown;
}

export interface HeadingRef {
  depth: number;
  text: string;
  range: SourceRange;
  line: number;
}

export interface TextSegment {
  text: string;
  range: SourceRange;
}

export interface LinkRef {
  url: string;
  range: SourceRange;
}

export interface ParsedDocument {
  path: string;
  source: string;
  frontmatter: Frontmatter | null;
  frontmatterError: string | null;
  tree: Root;
  headings: HeadingRef[];
  segments: TextSegment[];
  links: LinkRef[];
  /**
   * P2-63: ID-ссылки из inline-code (`` `FR-01` ``) отдельным потоком: их видят
   * SA-STR-010/граф/incremental, но не лексические правила по segments.
   */
  inlineRefs?: IdReference[];
  /** Виртуальный документ из коллекции (секция вида «### FR-01» внутри файла). */
  collectionSection?: boolean;
  /** Последняя строка виртуального документа коллекции (1-based, inclusive). */
  collectionEndLine?: number;
  /** P2-94: кастомные префиксы ID воркспейса (prefix → тип) для разбора ссылок/заголовков. */
  idPrefixes?: Record<string, string>;
}

export interface FileReport {
  path: string;
  id: string | null;
  score: number;
  diagnostics: Diagnostic[];
  /**
   * F-85.1: число требований/ID-секций, представленных файлом (для коллекций >1).
   * В режиме scoring.mode="per-requirement" штраф файла нормируется на это число.
   */
  requirementCount?: number;
}

/**
 * Метрики качества требований (F-05), шкала 0–100:
 * completeness — доля заполненных обязательных элементов с учётом типа документа
 * (P2-113.1: база id/type/title/status + триада US / акторы·цель·потоки UC /
 * поля схемы NFR);
 * clarity — 100 минус 2 балла за каждую диагностику семейства ясности
 * (P2-113.2: SA-STR-006/018/019/028/029/031/032/033), среднее по документам;
 * testability — доля измеримых пунктов AC среди всех пунктов AC (тот же предикат,
 * что SA-STR-021: число с единицей, пороговое сравнение или HTTP-код);
 * traceability — доля объявленных ID, покрытых тестами из tracer (F-37.1: считается,
 *   когда trace-контур задан, иначе null);
 * consistency — доля документов без ошибок;
 * ambiguityRate/duplicateRate — доли документов с диагностиками семейства ясности / SA-STR-025 (F-37.1, P2-113.2).
 */
export interface QualityMetrics {
  completeness: number;
  clarity: number;
  /** null — AC-пунктов нет (P2-69.2), как traceability. */
  testability: number | null;
  traceability: number | null;
  consistency: number;
  /** F-37.1/P2-113.2: доля документов с хотя бы одной диагностикой семейства ясности, %. */
  ambiguityRate: number;
  /** F-37.1: доля документов с хотя бы одной диагностикой SA-STR-025, %. */
  duplicateRate: number;
  /** F-37.1: доля NFR-документов с полной схемой (metric/measurement/conditions/window); null, если NFR нет. */
  nfrCompleteness: number | null;
  /**
   * P2-114.2: сырой штраф (error=10/warn=3/info=1 по показанным диагностикам) на документ;
   * опционально в типе для совместимости ручных отчётов, ядро всегда вычисляет.
   */
  penaltyPerRequirement?: number;
  /** P2-114.2: сырой штраф на 1000 слов сегментов; null, если слов нет. */
  penaltyPerThousandWords?: number | null;
}

/** P2-69.3: структурированное уведомление уровня прогона (аддитивно к строковому notice). */
export interface ReportNotice {
  // P2-133: dedup-disabled удалён — notice об отключении SA-STR-025 недостижим (P2-112).
  code: 'diagnostics-truncated' | 'notice';
  message: string;
  ruleId?: string;
}

export interface Report {
  schemaVersion: 1;
  /** Предупреждение уровня прогона (например, оговорка доменного профиля F-31.4). */
  notice?: string;
  /** P2-69.3: те же уведомления с кодами причин (JSON-потребители не парсят строку notice). */
  notices?: ReportNotice[];
  /** P2-92: файлы, пропущенные сбором по лимиту размера (как в trace-отчёте). */
  skippedLarge?: { path: string; size: number }[];
  files: FileReport[];
  summary: {
    errors: number;
    warnings: number;
    infos: number;
    score: number;
    /** P2-69.1: минимальный score по файлам — среднее скрывает отдельные плохие файлы. */
    minScore?: number;
    /** F-85.1: режим скоринга, использованный при расчёте score/exitCode. */
    scoringMode?: 'file' | 'per-requirement';
    metrics?: QualityMetrics;
    /**
     * Декомпозиция штрафа score по правилам (F-27.2, аддитивно в schemaVersion 1):
     * сырые очки по фактическим severity диагностик — до floor на файле и усреднения score.
     */
    scoreBreakdown?: {
      byRule: {
        ruleId: string;
        penalty: number;
        errors: number;
        warnings: number;
        infos: number;
      }[];
    };
  };
  exitCode: 0 | 1;
}

export interface IdReference {
  id: string;
  range: SourceRange;
}

export interface SemanticFinding {
  ruleId: string;
  severity: Severity;
  message: string;
  evidenceQuote: string;
  /** Предлагаемая замена для evidenceQuote (необязательно). */
  replacement?: string;
  /** F-68.1: доля голосов модели за находку при self-consistency (0..1). */
  confidence?: number;
}

/** P2-54: статус тест-кейса по JUnit-прогону; у ссылок сканирования кода статуса нет. */
export type TraceRefStatus = 'passed' | 'failed' | 'skipped' | 'error' | 'unknown';

export interface TraceRef {
  file: string;
  line: number;
  /** Имя теста (функция/framework или TC-id из документа), если удалось определить. */
  testName?: string;
  /** Статус по JUnit XML (только для ссылок из junitFiles). */
  status?: TraceRefStatus;
  /**
   * F-30.5: `covers` — тест/тест-контекст (покрытие); `mention` — упоминание вне
   * тест-контекста (комментарий/продакшн-код/шапка тест-документа): не покрытие.
   */
  kind?: 'covers' | 'mention';
  /** F-30.5: суффикс критерия приёмки из токена (`.AC2` → `AC2`), если был. */
  ac?: string;
}

export interface TraceReport {
  requirements: { id: string; refs: TraceRef[]; mentions: TraceRef[] }[];
  orphans: { id: string; refs: TraceRef[]; mentions: TraceRef[] }[];
  coverage: {
    /** Есть ссылка, кроме junit-skipped (тест не запускался — не покрытие). */
    covered: number;
    /** Есть «зелёная» ссылка: junit passed или ссылка из сканирования кода. */
    passed: number;
    total: number;
    percent: number;
  };
  /** P2-58: кодовые/тестовые файлы, пропущенные по лимиту размера (1 МБ), — не молча. */
  skippedLarge?: { path: string; size: number }[];
  /** Обратная матрица: тест → требования. */
  tests: { name: string; requirements: string[] }[];
}
