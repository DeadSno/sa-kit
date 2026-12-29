/**
 * EN-каталог пользовательских текстов CLI (F-19.2).
 * Фразы применяются как подстроки (длинные раньше коротких), поэтому покрывают
 * и справку commander, и сообщения об ошибках/прогрессе, и вывод doctor.
 */
export type CliLocale = 'ru' | 'en';

export const CLI_EN_PHRASES: [string, string][] = [
  // Справка и описания команд/опций
  [
    'SA-Kit: System Analysis as Code — линтер требований',
    'SA-Kit: System Analysis as Code — requirements linter',
  ],
  [
    'Проверить требования структурно (+ опционально семантически)',
    'Check requirements structurally (+ optionally semantically)',
  ],
  [
    'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)',
    'files, directories or glob patterns (default — include from config)',
  ],
  ['путь к sa-kit.config.json (для locale)', 'path to sa-kit.config.json (for locale)'],
  ['путь к sa-kit.config.json', 'path to sa-kit.config.json'],
  [
    'off|direct|agent (host доступен через MCP; без флага — semantic.mode из конфига)',
    'off|direct|agent (host is available via MCP; default — semantic.mode from config)',
  ],
  ['модель для --semantic direct', 'model for --semantic direct'],
  ['base URL OpenAI-совместимого провайдера', 'base URL of an OpenAI-compatible provider'],
  ['команда CLI-агента для --semantic agent', 'CLI agent command for --semantic agent'],
  [
    'параллельных семантических запросов (без флага — semantic.concurrency из конфига)',
    'parallel semantic requests (default — semantic.concurrency from config)',
  ],
  ['суммарный бюджет времени семантики, мс', 'total semantic time budget, ms'],
  ['суммарный бюджет вызовов провайдера семантики', 'total semantic provider call budget'],
  [
    'аргумент CLI-агента (повторяемая; без флага — semantic.args из конфига)',
    'CLI agent argument (repeatable; default — semantic.args from config)',
  ],
  ['порог score для exit 1', 'score threshold for exit 1'],
  [
    'ролевой профиль (ba|sa|architect|qa|pm), F-32.1',
    'role profile (ba|sa|architect|qa|pm), F-32.1',
  ],
  [
    'доменный профиль (bank|insurance|telecom|aspice|iec62304|gost|ecommerce), F-31.1',
    'domain profile (bank|insurance|telecom|aspice|iec62304|gost|ecommerce), F-31.1',
  ],
  [
    'lifecycle-гейт (discovery|review|design|test|acceptance|maintenance), F-32.2',
    'lifecycle gate (discovery|review|design|test|acceptance|maintenance), F-32.2',
  ],
  [
    'impact для требований, изменённых с git-рефа (F-30.3)',
    'impact for requirements changed since a git ref (F-30.3)',
  ],
  // P2-91: опции trace без EN-перевода оставались кириллицей в --help.
  [
    'пробелы покрытия: без тестов, AC без TC, orphan-тесты, циклы связей (F-30.3)',
    'coverage gaps: requirements without tests, AC without TC, orphan tests, relation cycles (F-30.3)',
  ],
  [
    'транзитивный impact изменения узла графа (F-30.3)',
    'transitive impact of a graph-node change (F-30.3)',
  ],
  ['матрица требование×тест (F-30.3)', 'requirement×test matrix (F-30.3)'],
  [
    'Перенести inline-связи во frontmatter relations (F-30.4; по умолчанию dry-run)',
    'Move inline relations into frontmatter relations (F-30.4; dry-run by default)',
  ],
  [
    'только показать предложения, файлы не менять (по умолчанию)',
    'show proposals only, do not modify files (default)',
  ],
  [
    'записать предложенные связи во frontmatter relations (атомарно)',
    'write proposed relations into frontmatter relations (atomic)',
  ],
  ['вывести предложения в JSON', 'output proposals as JSON'],
  [
    'Применить подтверждённые черновики в документ (diff, запись только с --yes; F-36.2)',
    'Apply approved draft proposals to a document (diff, writes only with --yes; F-36.2)',
  ],
  ['документ .md внутри проекта', '.md document inside the project'],
  [
    'JSON-файл черновиков: {"items":[{text, evidenceQuote}]} или массив',
    'draft proposals JSON file: {"items":[{text, evidenceQuote}]} or an array',
  ],
  [
    'sha256 исходного текста документа (защита TOCTOU)',
    'sha256 of the original document (TOCTOU guard)',
  ],
  [
    'записать изменения атомарно (без флага — только показать diff)',
    'write changes atomically (without flag — show diff only)',
  ],
  ['вывести результат в JSON', 'output result as JSON'],
  ['не использовать кэш семантики', 'do not use the semantic cache'],
  [
    'режим коллекций: несколько требований в одном файле (### FR-01 …)',
    'collections mode: multiple requirements in one file (### FR-01 …)',
  ],
  [
    'учитывать покрытие тестами (SA-STR-024 «AC без TC»)',
    'account for test coverage (SA-STR-024 "AC without TC")',
  ],
  [
    'пресет конвенций (zooticket|speckit|openspec|gost), повторяемая',
    'convention preset (zooticket|speckit|openspec|gost), repeatable',
  ],
  [
    'подавить нарушения из baseline (без пути — .sa-kit-baseline.json)',
    'suppress issues from baseline (default — .sa-kit-baseline.json)',
  ],
  [
    'файл состояния для инкрементального прогона (F-02.2)',
    'state file for incremental run (F-02.2)',
  ],
  [
    'JSONL-история score/metrics для тренда (F-14)',
    'JSONL history of score/metrics for trend (F-14)',
  ],
  [
    'записать baseline текущих нарушений и подавить их',
    'write baseline of current issues and suppress them',
  ],
  [
    'автоматически добавить скелеты frontmatter/критериев/негативного сценария',
    'automatically add frontmatter/acceptance criteria/negative scenario skeletons',
  ],
  [
    'применять replacement из семантических findings в файлы (нужен --semantic direct|agent)',
    'apply replacements from semantic findings to files (needs --semantic direct|agent)',
  ],
  [
    'для --fix-semantic: только показать план замен, не писать файлы',
    'for --fix-semantic: show the replacement plan only, do not write files',
  ],
  [
    'показать AI-кандидатов правок диагностик (diff в stderr, без записи; нужен --semantic direct|agent)',
    'show AI fix candidates for diagnostics (diff to stderr, no writes; needs --semantic direct|agent)',
  ],
  [
    'применить AI-правки после показа diff (--fix-ai подразумевает --semantic)',
    'apply AI fixes after showing the diff (--fix-ai implies --semantic)',
  ],
  [
    'Матрица трассировки требование → тесты (поиск ID в коде)',
    'Traceability matrix requirement → tests (ID search in code)',
  ],
  ['корень кодовой базы', 'codebase root'],
  [
    'артефакт этапа: adr|test-plan|acceptance-checklist|elicitation-brief|brd|frd|nfr (F-32.1)',
    'stage artifact: adr|test-plan|acceptance-checklist|elicitation-brief|brd|frd|nfr (F-32.1)',
  ],
  [
    'минимальный процент покрытых требований (0..100)',
    'minimum covered requirements percentage (0..100)',
  ],
  ['text|json|csv|html|xlsx|reqif', 'text|json|csv|html|xlsx|reqif'],
  [
    'файл вывода для --format xlsx|reqif (для xlsx по умолчанию trace.xlsx)',
    'output file for --format xlsx|reqif (xlsx defaults to trace.xlsx)',
  ],
  [
    'обратная связь покрытия: сверить XLSX/ReqIF трассировки с текущим отчётом (F-35.2)',
    'coverage feedback: compare XLSX/ReqIF traceability against the current report (F-35.2)',
  ],
  ['Трассировка записана:', 'Traceability written to:'],
  ['Обратная связь покрытия: подтверждено требований', 'Coverage feedback: confirmed requirements'],
  [
    'JSON-политика гейта (minScore, maxErrors, maxWarnings, minMetrics, maxMetrics, maxNewDiagnostics, maxOverdueRegistries, maxScoreDrop, maxScoreDropFromBest)',
    'Gate policy JSON (minScore, maxErrors, maxWarnings, minMetrics, maxMetrics, maxNewDiagnostics, maxOverdueRegistries, maxScoreDrop, maxScoreDropFromBest)',
  ],
  [
    'JSONL-история lint --history для maxScoreDrop / maxScoreDropFromBest (F-32.2)',
    'JSONL history from lint --history for maxScoreDrop / maxScoreDropFromBest (F-32.2)',
  ],
  [
    'gate: политика maxScoreDrop/maxScoreDropFromBest требует --history <path>',
    'gate policy maxScoreDrop/maxScoreDropFromBest requires --history <path>',
  ],
  ['Итого: подтверждено=', 'Totals: confirmed='],
  ['статус-изменился=', 'status-changed='],
  ['нет-связи=', 'missing='],
  ['неизвестных-требований=', 'unknown-requirements='],
  ['неподтверждено=', 'not-confirmed='],
  ['подтверждено', 'confirmed'],
  ['статус изменился (в отчёте:', 'status changed (in report:'],
  ['нет такой связи в отчёте', 'no such link in the report'],
  ['неизвестное требование', 'unknown requirement'],
  ['Не читается файл обратной связи покрытия', 'Cannot read coverage feedback file'],
  ['Неизвестное расширение файла обратной связи', 'Unknown coverage feedback file extension'],
  ['ожидается .xlsx или .reqif', 'expected .xlsx or .reqif'],
  [
    'учитывать markdown тест-кейсы (TC-разделы) как источники трасс',
    'treat markdown test cases (TC sections) as trace sources',
  ],
  [
    'JUnit XML отчёт реального прогона тестов (повторяемая)',
    'JUnit XML report of a real test run (repeatable)',
  ],
  [
    'Граф зависимостей требований (mermaid|dot|json)',
    'Requirement dependency graph (mermaid|dot|json)',
  ],
  [
    'HTML/JSON-дашборд качества из истории lint --history (F-37.2)',
    'HTML/JSON quality dashboard from lint --history (F-37.2)',
  ],
  ['JSONL-история прогонов', 'JSONL run history'],
  [
    'куда писать HTML (по умолчанию dashboard.html)',
    'where to write HTML (default dashboard.html)',
  ],
  [
    'JSON-отчёт lint --format json для блока худших файлов',
    'lint --format json report for the worst-files block',
  ],
  [
    'baseline для отчёта baseline↔current (с --report)',
    'baseline for baseline↔current report (with --report)',
  ],
  [
    'режим коллекций: виртуальные документы по секциям с ID',
    'collections mode: virtual documents by sections with IDs',
  ],
  [
    'включить AC-узлы ID.ACn (рёбра derives) в граф (F-30.1)',
    'include AC nodes ID.ACn (derives edges) in the graph (F-30.1)',
  ],
  [
    'Сгенерировать шаблоны тест-кейсов из критериев приёмки',
    'Generate test case templates from acceptance criteria',
  ],
  ['каталог вывода сгенерированных файлов', 'output directory for generated files'],
  ['перезаписывать существующие сгенерированные файлы', 'overwrite existing generated files'],
  [
    'Отчёт пробелов NFR по атрибутам качества и структурированной схеме (text|json)',
    'NFR gap report by quality attributes and structured schema (text|json)',
  ],
  [
    'Вопросы интервьюера аналитика по диагностикам, покрытию AC и реестрам (text|json)',
    'Analyst interview questions by diagnostics, AC coverage and registries (text|json)',
  ],
  [
    'exit 1, если есть вопросы (гейт готовности к интервью)',
    'exit 1 if there are questions (interview readiness gate)',
  ],
  // F-39: единый review-прогон аналитика.
  [
    'Единый review аналитика: диагностики, вопросы, кандидаты правок и пробелы покрытия',
    'Unified analyst review: diagnostics, questions, fix candidates and coverage gaps',
  ],
  [
    'exit 1, если есть вопросы или непокрытые требования',
    'exit 1 if there are questions or uncovered requirements',
  ],
  ['Вопросы аналитика:', 'Analyst questions:'],
  ['Кандидаты правок (dry-run):', 'Fix candidates (dry-run):'],
  ['Непокрытые требования:', 'Uncovered requirements:'],
  [
    'метка версии для записи истории (тренды по версиям)',
    'version label for history entry (version trends)',
  ],
  [
    'метка команды для записи истории (тренды по командам)',
    'team label for history entry (team trends)',
  ],
  [
    'пометить запись истории как утверждение (тренд time-to-approve, F-37.1)',
    'mark the history record as approval (time-to-approve trend, F-37.1)',
  ],
  [
    'путь к sa-kit.config.json (для сводки реестров)',
    'path to sa-kit.config.json (for registry summary)',
  ],
  [
    'Проверить JSON-отчёт по декларативной политике гейта (F-37.2)',
    'Check a JSON report against a declarative gate policy (F-37.2)',
  ],
  ['JSON-отчёт lint --format json', 'JSON report from lint --format json'],
  [
    'JSON-политика гейта (minScore, maxErrors, maxWarnings, minMetrics, maxMetrics, maxNewDiagnostics, maxOverdueRegistries)',
    'gate policy JSON (minScore, maxErrors, maxWarnings, minMetrics, maxMetrics, maxNewDiagnostics, maxOverdueRegistries)',
  ],
  ['baseline для maxNewDiagnostics', 'baseline for maxNewDiagnostics'],
  [
    'путь к sa-kit.config.json (для maxOverdueRegistries)',
    'path to sa-kit.config.json (for maxOverdueRegistries)',
  ],
  [
    'gate: укажите --report <path> (JSON-отчёт lint --format json)',
    'gate: provide --report <path> (JSON report from lint --format json)',
  ],
  ['Не найдены данные гейта:', 'Gate data not found:'],
  ['Не найдена политика гейта:', 'Gate policy not found:'],
  [
    'gate: политика maxNewDiagnostics требует --baseline <path>',
    'gate: policy maxNewDiagnostics requires --baseline <path>',
  ],
  ['Гейт пройден', 'Gate passed'],
  ['Гейт НЕ пройден: нарушений', 'Gate FAILED: violations'],
  ['превышают лимит', 'exceed the limit'],
  ['вопросов нет: структурных пробелов не обнаружено', 'no questions: no structural gaps found'],
  ['Всего вопросов:', 'Total questions:'],
  ['ожидается text|json', 'expected text|json'],
  [
    'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (формат определяется по --format или расширению)',
    'Import requirements: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (format detected by --format or extension)',
  ],
  ['path к файлу/каталогу источника', 'path to the source file/directory'],
  [
    'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (по умолчанию — автоопределение)',
    'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf (default — auto-detect)',
  ],
  ['каталог вывода', 'output directory'],
  [
    'перезаписывать существующие импортированные документы',
    'overwrite existing imported documents',
  ],
  [
    'Экспорт требований: reqif|jira (csv — через lint --format csv)',
    'Export requirements: reqif|jira (csv — via lint --format csv)',
  ],
  ['записать в файл вместо stdout', 'write to a file instead of stdout'],
  ['Создать шаблон требования', 'Create a requirement template'],
  [
    'каталог назначения (по умолчанию spec, для --target — по фреймворку)',
    'destination directory (default spec; by framework for --target)',
  ],
  [
    'имя файла (по умолчанию <type>.md или spec.md для --target)',
    'file name (default <type>.md or spec.md for --target)',
  ],
  ['перезаписать существующий файл', 'overwrite an existing file'],
  [
    'speckit|openspec|gost|ears: шаблон под фреймворк/стиль',
    'speckit|openspec|gost|ears: template for framework/style',
  ],
  [
    'Проверка окружения: Node, конфиг, паки, файлы, MCP-handshake',
    'Environment check: Node, config, packs, files, MCP handshake',
  ],
  ['Список правил', 'List of rules'],
  [
    'доменный шаблон документа по профилю domain/domainProfiles (F-31.1)',
    'domain document template from a domain/domainProfiles profile (F-31.1)',
  ],
  [
    '--domain-template несовместим с --artifact',
    '--domain-template is incompatible with --artifact',
  ],
  [
    'показать метрики точности доменных профилей (по умолчанию spec/corpus/domain-labeled.jsonl; F-31.4)',
    'show domain profile accuracy metrics (default spec/corpus/domain-labeled.jsonl; F-31.4)',
  ],
  ['Доменный корпус метрик не найден:', 'Domain metrics corpus not found:'],
  [
    'показать происхождение валидации по корпусу (по умолчанию spec/corpus/labeled.jsonl; P2-36.3)',
    'show validation provenance from the corpus (default spec/corpus/labeled.jsonl; P2-36.3)',
  ],
  ['Корпус provenance не найден:', 'Provenance corpus not found:'],
  [
    'вместе с --provenance: precision и нижняя граница recall на внешних/живых кейсах (P2-36.3)',
    'with --provenance: precision and recall lower bound on external/live cases (P2-36.3)',
  ],
  // P2-95.2: генератор rule-пака.
  [
    'сгенерировать rule-пак из одного правила (dry-run, без --write)',
    'generate a rule pack from one rule (dry-run unless --write)',
  ],
  ['с --pack-init: записать JSON-файл на диск', 'with --pack-init: write the JSON file to disk'],
  ['id правила для --pack-init', 'rule id for --pack-init'],
  ['title правила для --pack-init', 'rule title for --pack-init'],
  [
    'kind правила для --pack-init (pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation)',
    'rule kind for --pack-init (pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation)',
  ],
  ['pattern правила для --pack-init', 'rule pattern for --pack-init'],
  ['сообщение правила для --pack-init', 'rule message for --pack-init'],
  [
    'severity правила для --pack-init (error|warn|info)',
    'rule severity for --pack-init (error|warn|info)',
  ],
  [
    'поле frontmatter для required-field/field-pattern',
    'frontmatter field for required-field/field-pattern',
  ],
  ['--write используется только с --pack-init', '--write is only allowed with --pack-init'],
  ['rule-pack записан:', 'rule pack written:'],
  ['Внешних/живых кейсов:', 'External/live cases:'],
  [
    'Примечание: precision/recall на внешних/живых кейсах',
    'Note: precision/recall on external/live cases',
  ],
  // Ошибки и сообщения CLI
  ['--fail-under должен быть целым числом 0..100', '--fail-under must be an integer 0..100'],
  ['должен быть целым числом >= 1', 'must be an integer >= 1'],
  ['исчерпан бюджет времени', 'time budget exhausted'],
  ['исчерпан бюджет вызовов', 'call budget exhausted'],
  ['Неизвестный формат', 'Unknown format'],
  ['ожидается text|json|sarif|html|badge|csv', 'expected text|json|sarif|html|badge|csv'],
  [
    'Семантика хоста (host) в CLI недоступна: используйте MCP-инструменты sa_semantic_start/submit в Cursor/OpenCode/вашем клиенте',
    'Host semantics (host) is unavailable in CLI: use MCP tools sa_semantic_start/submit in Cursor/OpenCode/your client',
  ],
  [
    'Для --semantic agent укажите --agent-command <команда>, например opencode',
    'For --semantic agent specify --agent-command <command>, e.g. opencode',
  ],
  [
    'Для --semantic direct укажите --model <модель> или env SA_KIT_LLM_MODEL',
    'For --semantic direct specify --model <model> or env SA_KIT_LLM_MODEL',
  ],
  ['Неизвестный режим семантики', 'Unknown semantic mode'],
  [
    'ожидается off|direct|agent (host — только через MCP)',
    'expected off|direct|agent (host is only via MCP)',
  ],
  ['Не найдено файлов по указанным путям:', 'No files found for the specified paths:'],
  [
    'Не найдено файлов требований: укажите пути или настройте "include" в sa-kit.config.json',
    'No requirement files found: specify paths or configure "include" in sa-kit.config.json',
  ],
  ['sa-kit: предупреждение: по пути', 'sa-kit: warning: no files found for path'],
  ['ничего не найдено', '(nothing found)'],
  ['sa-kit: предупреждение: файл превышает лимит', 'sa-kit: warning: file exceeds limit'],
  ['байт и пропущен:', 'bytes and was skipped:'],
  ['sa-kit: --fix пропущен', 'sa-kit: --fix skipped'],
  ['sa-kit: --fix изменил файлов:', 'sa-kit: --fix changed files:'],
  [
    'sa-kit: incremental-state: конфиг изменился — состояние сброшено, полный пересчёт',
    'sa-kit: incremental-state: config changed — state reset, full run',
  ],
  [
    'sa-kit: предупреждение: не удалось прочитать incremental-state',
    'sa-kit: warning: failed to read incremental-state',
  ],
  ['— состояние считается пустым', '— treating state as empty'],
  ['sa-kit: предупреждение:', 'sa-kit: warning:'],
  // P2-40: notice из report.notice в stderr CLI при locale=en.
  [
    'Проверка дубликатов SA-STR-025 отключена: в индексе',
    'Duplicate check SA-STR-025 disabled: index has',
  ],
  ['документов, лимит thresholds.dedupMaxDocs=', 'documents, limit thresholds.dedupMaxDocs='],
  ['не удалось записать incremental-state', 'failed to write incremental-state'],
  [
    '--fix-semantic требует --semantic direct|agent или semantic.mode direct|agent в конфиге: без семантического провайдера замены применять не к чему',
    '--fix-semantic requires --semantic direct|agent or semantic.mode direct|agent in config: there is no semantic provider to apply replacements from',
  ],
  [
    '--fix-ai требует --semantic direct|agent или semantic.mode direct|agent в конфиге: без семантического провайдера кандидатов правок не получить',
    '--fix-ai requires --semantic direct|agent or semantic.mode direct|agent in config: there is no semantic provider to get fix candidates from',
  ],
  [
    'sa-kit: --dry-run без --fix-semantic игнорируется',
    'sa-kit: --dry-run without --fix-semantic is ignored',
  ],
  ['бюджет исчерпан', 'budget exhausted'],
  ['бюджет семантики:', 'semantic budget:'],
  ['(вызовов:', '(calls:'],
  ['); пропущено без семантики:', '); skipped without semantics:'],
  [
    'sa-kit: --semantic: входной файл не найден для отчёта',
    'sa-kit: --semantic: input file not found for report',
  ],
  ['документ(ов) пропущено', 'document(s) skipped'],
  ['sa-kit: --fix-semantic обновил', 'sa-kit: --fix-semantic updated'],
  ['sa-kit: --fix-ai: провайдер не ответил для', 'sa-kit: --fix-ai: provider did not respond for'],
  ['sa-kit: --fix-ai применил правки в', 'sa-kit: --fix-ai applied fixes in'],
  ['sa-kit: baseline записан', 'sa-kit: baseline written'],
  ['записей', 'entries'],
  ['sa-kit: baseline подавил нарушений:', 'sa-kit: baseline suppressed issues:'],
  ['sa-kit: baseline не найден:', 'sa-kit: baseline not found:'],
  ['(создайте через --baseline-update)', '(create it via --baseline-update)'],
  ['sa-kit: предупреждение: baseline', 'sa-kit: warning: baseline'],
  ['— отчёт продолжается без baseline', '— report continues without baseline'],
  [
    'baseline-граф (graph --format json) для diff узлов/рёбер/циклов (F-30.2)',
    'baseline graph (graph --format json) for node/edge/cycle diff (F-30.2)',
  ],
  [
    'записать текущий граф как baseline для будущих diff (F-30.2)',
    'write the current graph as baseline for future diffs (F-30.2)',
  ],
  ['sa-kit: baseline-граф записан', 'sa-kit: baseline graph written'],
  ['Diff baseline графа:', 'Graph baseline diff:'],
  ['Добавлено узлов:', 'Added nodes:'],
  ['Удалено узлов:', 'Removed nodes:'],
  ['Добавлено рёбер:', 'Added edges:'],
  ['Удалено рёбер:', 'Removed edges:'],
  ['Изменено рёбер:', 'Changed edges:'],
  ['Новые циклы:', 'New cycles:'],
  ['Устранённые циклы:', 'Resolved cycles:'],
  ['Не читается baseline-граф', 'Cannot read baseline graph'],
  ['не удалось записать историю', 'failed to write history'],
  ['Покрытие:', 'Coverage:'],
  ['— НЕ ПОКРЫТО —', '— NOT COVERED —'],
  ['Тесты:', 'Tests:'],
  ['Неизвестный формат', 'Unknown format'],
  ['ожидается mermaid|dot|json', 'expected mermaid|dot|json'],
  ['ожидается html|json', 'expected html|json'],
  ['ожидается text|json|csv|html|xlsx|reqif', 'expected text|json|csv|html|xlsx|reqif'],
  ['Неизвестный framework', 'Unknown framework'],
  ['ожидается pytest|jest', 'expected pytest|jest'],
  ['Создан ', 'Created '],
  [
    'Пропущен (уже существует; перезапись — с --force):',
    'Skipped (already exists; overwrite with --force):',
  ],
  ['generate-tests: сгенерировано файлов:', 'generate-tests: files generated:'],
  ['пропущено:', 'skipped:'],
  ['пропущено битых строк доменного корпуса', 'malformed domain-corpus lines skipped'],
  ['пропущено битых строк корпуса', 'malformed corpus lines skipped'],
  // P2-98/P2-102/P2-103: новые сообщения об ошибках импорта, доменов и распаковки ZIP.
  [
    'не похож на ReqIF: отсутствует корневой элемент REQ-IF',
    'does not look like ReqIF: missing REQ-IF root element',
  ],
  [
    'не разобран ни один SPEC-OBJECT — вероятно, битый или оборванный XML',
    'no SPEC-OBJECT parsed — likely broken or truncated XML',
  ],
  [
    'не похож на StrictDoc: нет блоков [DOCUMENT]/[REQUIREMENT] (или файл пуст)',
    'does not look like StrictDoc: no [DOCUMENT]/[REQUIREMENT] blocks (or the file is empty)',
  ],
  [
    'не похож на sphinx-needs: ожидается объект с полями versions/needs (needs.json)',
    'does not look like sphinx-needs: expected an object with versions/needs fields (needs.json)',
  ],
  ['не найдено YAML-файлов документов', 'no YAML document files found'],
  ['документы не найдены в', 'no documents found in'],
  ['(YAML есть, но ни один не разобран как документ)', '(YAML exists, but no document was parsed)'],
  // P2-106: дефолты rules --pack-init и описание --preset в review --help.
  ['Новое правило', 'New rule'],
  ['Нарушение правила: {match}', 'Rule violation: {match}'],
  ['пресет конвенций', 'convention preset'],
  ['Неизвестный домен', 'Unknown domain'],
  ['ZIP: запись ', 'ZIP: entry '],
  ['превысила лимит распакованных данных ZIP', 'exceeded ZIP unpacked data limit'],
  ['Doorstop: в ', 'Doorstop: in '],
  ['Файл ', 'File '],
  [': ожидается ', ': expected '],
  ['Не читается StrictDoc', 'Cannot read StrictDoc'],
  ['Не читается needs.json', 'Cannot read needs.json'],
  ['Не читается OpenAPI', 'Cannot read OpenAPI'],
  ['Не читается ReqIF', 'Cannot read ReqIF'],
  ['import: сгенерировано документов:', 'import: documents generated:'],
  [
    'ожидается openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf',
    'expected openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf',
  ],
  ['ожидается reqif|jira', 'expected reqif|jira'],
  ['export: записан', 'export: written'],
  ['Неизвестный target', 'Unknown target'],
  ['ожидается speckit|openspec|gost|ears', 'expected speckit|openspec|gost|ears'],
  ['Неизвестный тип', 'Unknown type'],
  ['ожидается user-story|use-case|prd', 'expected user-story|use-case|prd'],
  ['Файл уже существует:', 'File already exists:'],
  ['(используйте --force)', '(use --force)'],
  ['Конфиг', 'Config'],
  ['Rule-паки и кастомные правила', 'Rule packs and custom rules'],
  ['Правила', 'Rules'],
  ['Файлы требований', 'Requirement files'],
  ['Кэши', 'Caches'],
  ['кап 256', 'cap 256'],
  ['defaults (файл не найден)', 'defaults (file not found)'],
  ['· пресеты:', '· presets:'],
  ['найдено=', 'found='],
  ['doctor: конфиг невалиден', 'doctor: config is invalid'],
  ['исчерпан бюджет времени', 'time budget exhausted'],
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function cliTranslate(text: string, locale: CliLocale): string {
  if (locale !== 'en') return text;
  let out = text;
  // Длинные фразы первыми; пробелы/переносы строки в справке commander
  // трактуем как разделитель, чтобы фраза находилась и после переноса.
  const sorted = [...CLI_EN_PHRASES].sort((a, b) => b[0].length - a[0].length);
  for (const [ru, en] of sorted) {
    const pattern = ru
      .split(/\s+/)
      .map((part) => escapeRegExp(part))
      .join('\\s+');
    const re = new RegExp(pattern, 'g');
    if (re.test(out)) out = out.replace(re, en);
  }
  return out;
}
