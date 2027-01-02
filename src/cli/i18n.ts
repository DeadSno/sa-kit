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
    'срез корпуса на дату ГГГГ-ММ-ДД: исключить документы вне окна validFrom/validTo (F-76.3)',
    'corpus snapshot at YYYY-MM-DD: exclude documents outside the validFrom/validTo window (F-76.3)',
  ],
  ['--as-of должен быть датой ГГГГ-ММ-ДД, получено', '--as-of must be a YYYY-MM-DD date, got'],
  ['в срезе', 'in the snapshot'],
  ['вне окна validFrom/validTo', 'outside the validFrom/validTo window'],
  [
    'исключено документов вне окна действия validFrom/validTo:',
    'documents excluded outside the validFrom/validTo window:',
  ],
  ['истёк', 'expired'],
  ['ещё не действителен', 'not yet valid'],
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
    'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (формат определяется по --format или расширению)',
    'Import requirements: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (format detected by --format or extension)',
  ],
  ['path к файлу/каталогу источника', 'path to the source file/directory'],
  [
    'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (по умолчанию — автоопределение)',
    'openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (default — auto-detect)',
  ],
  ['каталог вывода', 'output directory'],
  [
    'перезаписывать существующие импортированные документы',
    'overwrite existing imported documents',
  ],
  [
    'Экспорт требований: reqif|jira|docx (csv — через lint --format csv)',
    'Export requirements: reqif|jira|docx (csv — via lint --format csv)',
  ],
  ['записать в файл вместо stdout', 'write to a file instead of stdout'],
  [
    'записать в файл вместо stdout (для docx — файл .docx, по умолчанию requirements.docx)',
    'write to a file instead of stdout (for docx — a .docx file, default requirements.docx)',
  ],
  ['(docx, документов:', '(docx, documents:'],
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
    'kind правила для --pack-init (pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation|cross-doc|graph-policy)',
    'rule kind for --pack-init (pattern|required-heading|required-field|required-section|section-order|money-consistency|field-pattern|value-range|required-relation|cross-doc|graph-policy)',
  ],
  [
    'для cross-doc: регулярка ID целевой стороны (F-41)',
    'for cross-doc: target-side ID regex (F-41)',
  ],
  [
    'для cross-doc/graph-policy: тип связи (F-41)',
    'for cross-doc/graph-policy: relation type (F-41)',
  ],
  [
    'для cross-doc/graph-policy: outgoing|incoming (F-41)',
    'for cross-doc/graph-policy: outgoing|incoming (F-41)',
  ],
  [
    'для cross-doc/graph-policy: минимум связей на узел (F-41)',
    'for cross-doc/graph-policy: minimum links per node (F-41)',
  ],
  [
    'для cross-doc/graph-policy: максимум связей на узел (F-41)',
    'for cross-doc/graph-policy: maximum links per node (F-41)',
  ],
  [
    'для graph-policy: запрещать циклы связей (F-41)',
    'for graph-policy: forbid relation cycles (F-41)',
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
  ['единица измерения для value-range (P1-63)', 'measurement unit for value-range (P1-63)'],
  [
    'для required-relation: засчитывать упоминания ID в тексте (P1-62)',
    'for required-relation: count ID mentions in text (P1-62)',
  ],
  ['--write используется только с --pack-init', '--write is only allowed with --pack-init'],
  // F-55.3: OpenAPI drift.
  [
    'Проверить расхождение OpenAPI-спецификации и требований (F-55.3)',
    'Check drift between an OpenAPI spec and requirements (F-55.3)',
  ],
  ['путь к OpenAPI 3.x YAML/JSON', 'path to OpenAPI 3.x YAML/JSON'],
  ['exit 1, если найдено расхождение', 'exit 1 when drift is detected'],
  ['Операций OpenAPI:', 'OpenAPI operations:'],
  ['Операции без актуального требования:', 'Operations without an up-to-date requirement:'],
  ['нет требования/упоминания', 'no requirement or mention'],
  ['в требовании не описаны коды', 'requirement does not document status codes'],
  [
    'Требования на отсутствующие в спецификации операции:',
    'Requirements for operations absent from the spec:',
  ],
  ['(нет)', '(none)'],
  ['Не читается OpenAPI', 'Cannot read OpenAPI'],
  ['OpenAPI-спецификация не найдена:', 'OpenAPI spec not found:'],

  // P2-115.3: OCR-хук для PDF.
  [
    'внешняя команда OCR для скан-PDF (opt-in; {file} — путь к временному файлу, stdout — текст)',
    'external OCR command for scanned PDFs (opt-in; {file} is the temp file path, stdout is text)',
  ],

  // F-54.1/F-54.2: RU-трекеры и экспорт TC.
  [
    'Экспорт тест-кейсов (AC) в TestIT или Allure TestOps (F-54.2)',
    'Export test cases (AC) to TestIT or Allure TestOps (F-54.2)',
  ],
  ['projectId целевого проекта', 'target projectId'],
  ['suiteId (только Allure TestOps)', 'suiteId (Allure TestOps only)'],
  ['записать JSON в файл', 'write JSON to a file'],
  ['Неизвестный target', 'Unknown target'],
  ['экспорт тест-кейсов записан:', 'test case export written:'],

  // F-58.2: уведомления о ревью.
  [
    'Тело уведомления о ревью для Telegram/GitHub PR по отчёту lint или SARIF (F-58.2)',
    'Review notification body for Telegram/GitHub PR from a lint report or SARIF (F-58.2)',
  ],
  [
    'пути требований (если не задан --report/--sarif)',
    'requirement paths (unless --report/--sarif is set)',
  ],
  ['готовый JSON-отчёт lint', 'existing lint JSON report'],
  ['готовый SARIF-отчёт (для --target sarif)', 'existing SARIF report (for --target sarif)'],
  ['заголовок уведомления Telegram', 'Telegram notification title'],
  ['URL репозитория для Telegram', 'repository URL for Telegram'],
  ['максимум диагностик в уведомлении', 'maximum diagnostics in the notification'],
  ['Уведомление записано:', 'Notification written:'],
  ['Неизвестный target', 'Unknown target'],
  ['--target sarif требует --sarif <path>', '--target sarif requires --sarif <path>'],
  ['SARIF-отчёт не найден:', 'SARIF report not found:'],
  ['--max-items должен быть целым числом ≥ 1', '--max-items must be an integer ≥ 1'],

  // F-51.2: review workflow / DoR-DoD.
  [
    'Статус approval по комментариям ревьюеров и гейты DoR/DoD (F-51.2)',
    'Approval status from reviewer comments and DoR/DoD gates (F-51.2)',
  ],
  [
    'пути требований для lint (по умолчанию — include из конфига)',
    'requirement paths to lint (default: include from config)',
  ],
  [
    'Markdown-файл с комментариями ревью (- [APPROVE] @name: …)',
    'Markdown file with review comments (- [APPROVE] @name: …)',
  ],
  ['сколько уникальных approval нужно', 'number of unique approvals required'],
  [
    'JSON-файл gate-политики (minApprovals/requireReady/requireDone)',
    'gate policy JSON file (minApprovals/requireReady/requireDone)',
  ],
  [
    'exit 1, если approval не подтверждён или DoR/DoD не пройдены',
    'exit 1 when approval or DoR/DoD is not satisfied',
  ],
  ['--reviewers должен быть целым числом ≥ 0', '--reviewers must be an integer ≥ 0'],
  ['Файл ревью не найден:', 'Review file not found:'],
  ['Политика гейта не найдена:', 'Gate policy not found:'],
  ['Ревью:', 'Review:'],
  ['approvals:', 'approvals:'],
  ['changes:', 'changes:'],
  ['blocks:', 'blocks:'],
  ['(нет)', '(none)'],
  ['DoR: готово', 'DoR: ready'],
  ['DoR: не готово', 'DoR: not ready'],
  ['DoD: готово', 'DoD: ready'],
  ['DoD: не готово', 'DoD: not ready'],
  ['Политика гейта:', 'Gate policy:'],
  ['пройдена', 'passed'],
  ['нарушений', 'violations'],

  // F-76.1: approval, привязанный к docHash (review-approve / review-status).
  [
    'Записать approval/changes/block ревью с привязкой к docHash версии требования (F-76.1)',
    'Record a review approval/changes/block bound to the requirement version docHash (F-76.1)',
  ],
  ['Markdown-файл ревью с комментариями ревьюеров', 'Markdown review file with reviewer comments'],
  ['Файл требования, версия которого одобряется', 'Requirement file whose version is approved'],
  ['имя ревьюера (как в @login)', 'reviewer name (as in @login)'],
  ['текст комментария (в одну строку)', 'comment text (single line)'],
  [
    '--reviewer обязателен: укажите имя ревьюера, например --reviewer alice',
    '--reviewer is required: provide a reviewer name, e.g. --reviewer alice',
  ],
  ['Неверный --reviewer', 'Invalid --reviewer'],
  [
    ': допустимы латинские буквы, цифры и символы . _ -',
    ': allowed characters are latin letters, digits and . _ -',
  ],
  ['Неизвестное решение', 'Unknown decision'],
  ['ожидается approve|changes|block', 'expected approve|changes|block'],
  ['Файл требования не найден или это не файл:', 'Requirement file not found or not a file:'],
  ['review-approve: добавлено', 'review-approve: added'],
  ['одобрена другая версия документа', 'a different document version was approved'],
  ['Внимание:', 'Note:'],

  // F-74.1: release-notes по семантическим снапшотам.
  [
    'Release notes по семантическим снапшотам: added/removed/superseded/AC-changed (F-74.1)',
    'Release notes from semantic snapshots: added/removed/superseded/AC-changed (F-74.1)',
  ],
  ['git-реф или коммит, с которого строится сравнение', 'git ref or commit to compare against'],
  [
    '--since обязателен: укажите git-реф или коммит, например --since HEAD~1',
    '--since is required: provide a git ref or commit, e.g. --since HEAD~1',
  ],
  ['Не удалось разрешить git-реф', 'Cannot resolve git ref'],
  [
    'Mutation score требований: killed/survived/equivalent по TC/AC-ассертам (F-66.2)',
    'Requirement mutation score: killed/survived/equivalent against TC/AC assertions (F-66.2)',
  ],
  ['сид детерминированного мутатора', 'seed for the deterministic mutator'],
  ['Mutation score:', 'Mutation score:'],
  [
    'Статичный портал корпуса: страницы требований, trace-матрица, граф, поиск (F-88)',
    'Static corpus portal: requirement pages, trace matrix, graph, search (F-88)',
  ],
  ['каталог выхода портала', 'portal output directory'],
  ['site: записан портал в', 'site: portal written to'],
  ['требований:', 'requirements:'],
  ['файлов:', 'files:'],
  ['Выжившие мутации:', 'Survived mutations:'],
  ['не git-репозиторий', 'not a git repository'],

  // F-74.2/F-74.3: breaking-эвристики и BOM «спецификация релиза».
  [
    'BOM «спецификация релиза»: требования, версии, статусы и покрытие (F-74.3)',
    'Release BOM: requirements, versions, statuses and coverage (F-74.3)',
  ],
  ['release-bom: записан', 'release-bom: written'],
  ['ожидается json|md', 'expected json|md'],

  // F-68.2: калибровка confidence по FP/FN-очереди.
  [
    'Калибровка confidence семантики по FP/FN-очереди: бакеты vs фактические FP/FN (F-68.2)',
    'Semantic confidence calibration against the FP/FN queue: buckets vs actual FP/FN (F-68.2)',
  ],
  ['файл FP/FN-очереди JSONL', 'FP/FN queue JSONL file'],
  [
    'direct|agent (по умолчанию — semantic.mode из конфига)',
    'direct|agent (default — semantic.mode from config)',
  ],
  [
    'семантика только по изменённым относительно <ref> документам; остальные — из кэша без вызовов провайдера (F-70.2)',
    'semantic review only for documents changed since <ref>; the rest — from cache without provider calls (F-70.2)',
  ],
  [
    'Compliance evidence bundle: трассировка, approvals, baseline, DoR/DoD, provenance, SHA256 (F-75)',
    'Compliance evidence bundle: traceability, approvals, baseline, DoR/DoD, provenance, SHA256 (F-75)',
  ],
  ['доменный профиль: gost|aspice|iec62304', 'domain profile: gost|aspice|iec62304'],
  ['метка среза/ревизии для manifest', 'snapshot/revision label for the manifest'],
  ['путь к ZIP-пакету', 'path to the ZIP bundle'],
  ['файл baseline для сравнения', 'baseline file to compare against'],
  [
    'Markdown-файл с комментариями ревью (approval)',
    'Markdown file with review comments (approval)',
  ],
  [
    'размеченный корпус labeled.jsonl для provenance правил',
    'labeled corpus labeled.jsonl for rule provenance',
  ],
  ['Baseline не найден:', 'Baseline not found:'],
  ['Файл ревью не найден:', 'Review file not found:'],
  ['Неизвестный домен', 'Unknown domain'],
  ['evidence: записан', 'evidence: written'],
  ['артефактов', 'artifacts'],
  [
    'Risk Radar: churn × центральность × пробелы покрытия × семантика (F-73.2)',
    'Risk Radar: churn × centrality × coverage gaps × semantics (F-73.2)',
  ],
  [
    'git-реф для семантического флага изменений и метки среза',
    'git ref for semantic change flag and snapshot label',
  ],
  ['сколько требований показать в тексте/HTML', 'how many requirements to show in text/HTML'],
  ['Не удалось разрешить --since', 'Cannot resolve --since'],
  [
    'JSON-отчёт sa-kit risk --format json для секции Risk Radar (F-73.2)',
    'JSON report from sa-kit risk --format json for the Risk Radar section (F-73.2)',
  ],
  ['семантика по изменённым документам', 'semantic review for changed documents'],
  ['остальные из кэша без вызовов провайдера', 'the rest from cache without provider calls'],
  ['Очередь FP/FN не найдена:', 'FP/FN queue not found:'],
  ['(создайте через fp-fn-report)', '(create it with fp-fn-report)'],
  ['Очередь FP/FN пуста:', 'FP/FN queue is empty:'],
  [
    'Для semantic-calibrate нужен провайдер: укажите --semantic direct|agent или semantic.mode в конфиге',
    'semantic-calibrate needs a provider: pass --semantic direct|agent or set semantic.mode in config',
  ],
  [
    ': нет поля document (и нет text для сборки)',
    ': missing document field (and no text to build it from)',
  ],

  // F-55.2: импорт диаграмм.
  [
    'импорт диаграммы (BPMN/draw.io/Structurizr/IDEF) как узлов графа, повторяемая (F-55.2)',
    'import a diagram (BPMN/draw.io/Structurizr/IDEF) as graph nodes, repeatable (F-55.2)',
  ],

  // F-43.1: EARS-компилятор.
  [
    'пути требований (по умолчанию — include из конфига)',
    'requirement paths (default: include from config)',
  ],
  [
    'Скомпилировать EARS-формулировки в таблицу решений и тест-кейсы (F-43.1)',
    'Compile EARS statements into a decision table and test cases (F-43.1)',
  ],
  [
    'записать сгенерированные TC в каталог (атомарно)',
    'write generated TCs to a directory (atomically)',
  ],
  [
    'exit 1, если есть незаполненные комбинации условий',
    'exit 1 when condition combinations are missing',
  ],
  ['EARS-формулировок:', 'EARS statements:'],
  ['Таблица решений:', 'Decision table:'],
  ['Незаполненных комбинаций:', 'Missing combinations:'],
  ['Тест-кейсы:', 'Test cases:'],
  ['сгенерировано TC:', 'generated TCs:'],

  // F-51.1: elicitation kits.
  [
    'Elicitation kit по домену: воркшоп, интервью, RACI или журнал конфликтов (F-51.1)',
    'Domain elicitation kit: workshop, interview, RACI or conflict log (F-51.1)',
  ],
  ['доменный профиль', 'domain profile'],
  ['сценарий: workshop|interview|raci|conflict', 'stage: workshop|interview|raci|conflict'],
  ['Неизвестный сценарий', 'Unknown stage'],
  ['Elicitation kit:', 'Elicitation kit:'],
  ['Шаги:', 'Steps:'],
  ['Вопросы:', 'Questions:'],
  ['Доменные правила sa-kit:', 'sa-kit domain rules:'],

  // F-54.3: витрина публикации.
  [
    'файлы/каталоги для линта (или --report <report.json>)',
    'files/directories to lint (or --report <report.json>)',
  ],
  [
    'Сформировать страницу Confluence/Notion или SVG-бейдж с score (F-54.3)',
    'Build a Confluence/Notion page or score badge SVG (F-54.3)',
  ],
  [
    'готовый JSON-отчёт lint вместо повторного прогона',
    'existing lint JSON report instead of re-running lint',
  ],
  ['заголовок страницы', 'page title'],
  ['внешний URL SVG-бейджа для Notion', 'external badge SVG URL for Notion'],
  ['записать результат в файл', 'write output to a file'],
  ['Витрина записана:', 'Showcase written:'],
  ['Отчёт не найден:', 'Report not found:'],
  ['Некорректный JSON-отчёт:', 'Invalid JSON report:'],
  ['Неизвестный target', 'Unknown target'],

  // F-48: volatility/defects.
  [
    'Volatility/churn требований из git и дефекты на требование (F-48)',
    'Requirement volatility/churn from git and defects per requirement (F-48)',
  ],
  ['показывать коммиты не старше даты YYYY-MM-DD', 'only show commits since YYYY-MM-DD'],
  ['сколько самых нестабильных требований показать', 'how many most volatile requirements to show'],
  ['--top должен быть целым числом ≥1', '--top must be an integer ≥1'],
  ['git log не выполнен для', 'git log failed for'],
  ['(нужен git-репозиторий):', '(a git repository is required):'],
  ['Коммитов по файлам корпуса:', 'Commits across corpus files:'],
  ['Самые нестабильные требования:', 'Most volatile requirements:'],
  [', последний', ', last'],
  ['Дефекты на требование (по убыванию):', 'Defects per requirement (descending):'],
  ['(нет дефектных связей в графе)', '(no defect edges in the graph)'],
  ['коммитов', 'commits'],

  // F-47: запросы графа/what-if/выбор тестов.
  [
    'GQL-lite запрос: impact <ID>|deps <ID>|without <PATTERN> <RELATION|any> <PATTERN>|cycles [RELATION]|orphans|hotspots [N] (F-47.1)',
    'GQL-lite query: impact <ID>|deps <ID>|without <PATTERN> <RELATION|any> <PATTERN>|cycles [RELATION]|orphans|hotspots [N] (F-47.1)',
  ],
  [
    'what-if: последствия удаления узла (F-47.2)',
    'what-if: consequences of removing a node (F-47.2)',
  ],
  [
    'risk hotspots: топ-N узлов по степени (F-47.2)',
    'risk hotspots: top-N nodes by degree (F-47.2)',
  ],
  [
    'выбор тестов по impact узла: pytest/jest команды (F-47.3)',
    'test selection by node impact: pytest/jest commands (F-47.3)',
  ],
  ['осиротевшие:', 'orphaned:'],
  ['зависимые (', 'dependents ('],
  ['зависимости (', 'dependencies ('],
  ['what-if remove', 'what-if remove'],
  ['Тесты для', 'Tests for'],
  ['степень', 'degree'],
  ['Некорректное значение --hotspots', 'Invalid --hotspots value'],

  // F-49.4: init --domain-template --full.
  [
    'с --domain-template: связный комплект BRD→SRS→UC→TC (F-49.4)',
    'with --domain-template: linked BRD→SRS→UC→TC suite (F-49.4)',
  ],
  [
    '--full используется только с --domain-template <name>',
    '--full is only used with --domain-template <name>',
  ],
  [
    '--name несовместим с --domain-template --full (имена файлов фиксированы)',
    '--name is incompatible with --domain-template --full (file names are fixed)',
  ],

  // F-50.2: каталог community-паков.
  [
    'Показать каталог community-паков из index-манифеста (F-50.2)',
    'List the community pack catalog from an index manifest (F-50.2)',
  ],
  ['путь к index-манифесту', 'path to the index manifest'],
  [
    'index-манифест каталога community-паков (F-50.2)',
    'community pack catalog index manifest (F-50.2)',
  ],
  ['Каталог паков (ядро sa-kit', 'Pack catalog (sa-kit core'],
  ['совместим', 'compatible'],
  ['несовместим', 'incompatible'],
  ['Не читается индекс паков', 'Cannot read pack index'],
  ['Некорректный индекс паков', 'Invalid pack index'],
  ['Пак «', 'Pack "'],
  ['» не найден в индексе', '" not found in index'],
  ['несовместим с ядром sa-kit', 'is incompatible with sa-kit core'],

  // F-53: тренажёр требований.
  [
    'Тренажёр требований: испорченные документы для поиска нарушений',
    'Requirements kata: mutated documents for finding violations',
  ],
  ['уровень 1|2|3 (число мутаций в упражнении)', 'level 1|2|3 (mutations per exercise)'],
  ['число упражнений', 'number of exercises'],
  ['индекс упражнения для --self-check', 'exercise index for --self-check'],
  ['показать ожидаемые правила и подсказки', 'show expected rules and hints'],
  [
    'пролинтовать упражнение ядром и показать обратную связь',
    'lint the exercise with the core and show feedback',
  ],
  ['сид генератора (воспроизводимость)', 'generator seed (reproducibility)'],
  ['--level должен быть целым числом 1..3', '--level must be an integer 1..3'],
  ['--count должен быть целым числом 1..20', '--count must be an integer 1..20'],
  ['--seed должен быть целым числом', '--seed must be an integer'],
  ['--index вне диапазона', '--index out of range'],
  ['все ожидаемые нарушения найдены', 'all expected violations found'],
  ['Упражнение', 'Exercise'],
  ['пропущены нарушения:', 'missed violations:'],
  ['(подсказки:', '(hints:'],
  [
    'Найдите нарушения: sa-kit lint <файл> покажет диагностики; --reveal покажет ответ.',
    'Find the violations: sa-kit lint <file> shows diagnostics; --reveal shows the answer.',
  ],
  ['Ожидаемые нарушения:', 'Expected violations:'],
  ['Подсказки:', 'Hints:'],

  // F-50.1: packs install.
  ['Управление rule-паками (F-50)', 'Manage rule packs (F-50)'],
  [
    'Установить rule-пак из локального файла или реестра (--from)',
    'Install a rule pack from a local file or registry (--from)',
  ],
  [
    'путь к .json пака либо имя[@version] из реестра --from',
    'path to a pack .json file or name[@version] from the --from registry',
  ],
  [
    'каталог локального реестра с файлами <name>.json',
    'local registry directory with <name>.json files',
  ],
  ['каталог установки (по умолчанию packs/)', 'install directory (default packs/)'],
  ['перезаписать уже установленный пак', 'overwrite an already installed pack'],
  [
    'Для установки по имени укажите --from <каталог-реестр> с файлом <name>.json',
    'To install by name, specify --from <registry-dir> with a <name>.json file',
  ],
  ['Некорректное имя пака', 'Invalid pack name'],
  [': строчные буквы, цифры, дефис', ': lowercase letters, digits, hyphen'],
  ['Файл пака не найден:', 'Pack file not found:'],
  ['Не читается rule-pack', 'Cannot read rule pack'],
  ['Некорректный rule-pack', 'Invalid rule pack'],
  ['не объявляет version — запрошена версия', 'does not declare a version — requested version'],
  ['Версия пака', 'Pack version'],
  ['не совпадает с запрошенной', 'does not match the requested'],
  ['несовместим с ядром sa-kit', 'is incompatible with sa-kit core'],
  ['Пак уже установлен:', 'Pack already installed:'],
  ['(используйте --force для перезаписи)', '(use --force to overwrite)'],
  ['Пак установлен:', 'Pack installed:'],
  ['(правил:', '(rules:'],
  [', версия пака', ', pack version'],

  // F-52: семантический diff.
  [
    'Семантический diff: снимок (--save) или сравнение с ним (--against)',
    'Semantic diff: snapshot (--save) or compare against it (--against)',
  ],
  [
    'записать снимок текущего воркспейса (атомарно) и выйти',
    'write a snapshot of the current workspace (atomically) and exit',
  ],
  [
    'снимок для сравнения с текущим воркспейсом',
    'snapshot to compare the current workspace against',
  ],
  ['exit 1, если семантический diff непуст', 'exit 1 when the semantic diff is non-empty'],
  [
    '--save и --against взаимоисключающие: выберите один режим',
    '--save and --against are mutually exclusive: pick one mode',
  ],
  [
    'Укажите --save <snapshot.json> или --against <snapshot.json>',
    'Specify --save <snapshot.json> or --against <snapshot.json>',
  ],
  ['семантический снимок записан (', 'semantic snapshot written ('],
  ['Семантический снимок не найден:', 'Semantic snapshot not found:'],
  ['(создайте через --save)', '(create it with --save)'],
  ['Документы добавлены:', 'Documents added:'],
  ['Документы удалены:', 'Documents removed:'],
  ['AC добавлены:', 'AC added:'],
  ['AC удалены:', 'AC removed:'],
  ['Пороги добавлены:', 'Thresholds added:'],
  ['Пороги удалены:', 'Thresholds removed:'],
  ['NFR-цели изменены:', 'NFR targets changed:'],
  ['Переписанные формулировки (сходство):', 'Rewritten formulations (similarity):'],
  ['Семантических изменений нет', 'No semantic changes'],
  [
    'Scope creep: новые документы без бизнес-цели',
    'Scope creep: new documents without a business goal',
  ],

  // F-61.1: локальный FP/FN-репорт.
  [
    'Локальный репорт FP/FN в очередь разметки корпуса (без сети)',
    'Local FP/FN report to the corpus annotation queue (no network)',
  ],
  [
    'Markdown-файл с требованием (или документом целиком)',
    'Markdown file with a requirement (or a full document)',
  ],
  [
    'ожидаемые ruleId через запятую либо "none" (для FP-кейса без нарушений)',
    'expected rule IDs comma-separated or "none" (for an FP case with no violations)',
  ],
  ['файл очереди JSONL', 'JSONL queue file'],
  ['ID кейса (по умолчанию FPFN-YYYYMMDD-NNN)', 'Case ID (default FPFN-YYYYMMDD-NNN)'],
  ['напечатать шаблон строки JSONL и выйти', 'print a JSONL line template and exit'],
  ['--input обязателен (или используйте --template)', '--input is required (or use --template)'],
  ['Файл требования не найден:', 'Requirement file not found:'],
  [
    'Файл требования превышает лимит 512000 байт:',
    'Requirement file exceeds the 512000-byte limit:',
  ],
  ['FP/FN-кейс', 'FP/FN case'],
  ['записан локально в', 'written locally to'],
  ['(ложных:', '(false positives:'],
  ['пропущенных:', 'missed:'],
  [
    '% текста декодировано WinAnsi без ToUnicode или с промахами CMap (возможен mojibake); проверьте результат импорта',
    '% of text decoded via WinAnsi without ToUnicode or CMap misses (possible mojibake); check the import result',
  ],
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
  [
    'ожидается text|json|sarif|html|badge|csv|gitlab-codequality|codeclimate|sonar',
    'expected text|json|sarif|html|badge|csv|gitlab-codequality|codeclimate|sonar',
  ],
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
    'ожидается openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian',
    'expected openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian',
  ],
  ['ожидается reqif|jira|docx', 'expected reqif|jira|docx'],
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
  [
    'P1-68: покрытие только по явным связям (@covers, verifies:, JUnit)',
    'P1-68: coverage from explicit links only (@covers, verifies:, JUnit)',
  ],
  ['исчерпан бюджет времени', 'time budget exhausted'],
  // F-83: команда explain
  [
    'Показать справку по правилу (описание, примеры, конфиг-ключ)',
    'Show rule reference (description, examples, config key)',
  ],
  ['Неизвестное правило', 'Unknown rule'],
  ['используйте sa-kit rules', 'use sa-kit rules'],
  // F-84.1: lint --changed
  [
    'проверить только изменённые относительно merge-base файлы (по умолчанию main; F-84.1)',
    'check only files changed relative to the merge-base (default main; F-84.1)',
  ],
  [
    '--changed несовместим с явными путями файлов',
    '--changed cannot be combined with explicit file paths',
  ],
  ['--changed требует git-репозиторий', '--changed requires a git repository'],
  [
    'текущий каталог не входит в git-работшее дерево',
    'the current directory is not inside a git working tree',
  ],
  ['не найден базовый ref', 'no base ref found'],
  ['не удалось найти merge-base', 'could not find merge-base'],
  ['изменений в файлах требований нет', 'no changes in requirement files'],
  // F-84.2: lint --watch
  [
    'следить за изменениями файлов и перепроверять инкрементально (debounce, мс; по умолчанию 300; F-84.2)',
    'watch file changes and re-check incrementally (debounce, ms; default 300; F-84.2)',
  ],
  ['watch включён', 'watch enabled'],
  ['мс, файлов:', 'ms, files:'],
  ['Ctrl+C — выход', 'Ctrl+C to exit'],
  // F-81: packs test / packs new
  [
    'Проверить правила пака на golden/anti-кейсах (labeled.jsonl рядом с паком)',
    'Test pack rules against golden/anti cases (labeled.jsonl next to the pack)',
  ],
  ['путь к .json файлу пака', 'path to the pack .json file'],
  ['путь к новому .json файлу пака', 'path to the new pack .json file'],
  [
    'Создать rule-пак и минимальный корпус кейсов рядом с ним',
    'Create a rule pack with a minimal case corpus next to it',
  ],
  [
    'путь к JSONL-корпусу (по умолчанию <пак>.labeled.jsonl)',
    'path to the JSONL corpus (default: <pack>.labeled.jsonl)',
  ],
  ['минимальная precision, 0..1 (по умолчанию 1)', 'minimum precision, 0..1 (default 1)'],
  ['минимальный recall, 0..1 (по умолчанию 1)', 'minimum recall, 0..1 (default 1)'],
  [
    'перезаписать существующий пак (корпус перезаписывается только с --force)',
    'overwrite an existing pack (the corpus is overwritten only with --force)',
  ],
  ['Корпус кейсов не найден', 'Case corpus not found'],
  ['создайте через packs new или укажите --corpus', 'create it via packs new or pass --corpus'],
  ['Корпус кейсов пуст', 'Case corpus is empty'],
  ['Пак уже существует:', 'Pack already exists:'],
  ['Пак создан:', 'Pack created:'],
  ['Корпус кейсов:', 'Case corpus:'],
  ['Проверьте пак:', 'Test the pack:'],
  ['ожидалось', 'expected'],
  ['предсказано', 'predicted'],
  ['не найдено:', 'missing:'],
  ['лишние:', 'unexpected:'],
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Пробельные серии в фразе (включая хвостовые) становятся `\s+` — переносы справки допустимы. */
function phrasePatternSource(phrase: string): string {
  return phrase
    .split(/(\s+)/)
    .filter((part) => part !== '')
    .map((part) => (/^\s+$/.test(part) ? '\\s+' : escapeRegExp(part)))
    .join('');
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ');
}

interface CompiledPhrase {
  /** Нормализованная RU-фраза (пробельные серии → один пробел) для дешёвой проверки `includes`. */
  key: string;
  /** Исходник regex с `\s+` вместо пробельных серий (хвостовые пробелы фразы сохраняются). */
  source: string;
  en: string;
  /** Компилируется лениво — только для фразы, реально найденной в тексте. */
  re?: RegExp;
}

let compiledPhrases: readonly CompiledPhrase[] | undefined;

/**
 * P2-127.2/P2-134.1: фразовый fallback сортируется один раз на модуль (лениво — при
 * первом EN-переводе), длинные фразы первыми. Вместо 451 `replace` подряд текст
 * нормализуется и проверяется дешёвым `includes`; regex компилируется и применяется
 * только для реально найденных фраз. Один общий alternation-regex давал холодную
 * компиляцию ~50 мс на процесс и был медленнее на 180 строках с кириллицей.
 */
function getCompiledPhrases(): readonly CompiledPhrase[] {
  if (!compiledPhrases) {
    compiledPhrases = [...CLI_EN_PHRASES]
      .sort((a, b) => b[0].length - a[0].length)
      .map(([ru, en]) => ({
        key: normalizeWhitespace(ru),
        source: phrasePatternSource(ru),
        en,
      }));
  }
  return compiledPhrases;
}

const CYRILLIC_RE = /[А-Яа-яЁё]/;

export function cliTranslate(text: string, locale: CliLocale): string {
  if (locale !== 'en') return text;
  // Быстрый путь: в уже локализованном EN-выводе фразовому слою нечего менять.
  if (!CYRILLIC_RE.test(text)) return text;
  const normalized = normalizeWhitespace(text);
  let out = text;
  for (const phrase of getCompiledPhrases()) {
    if (!normalized.includes(phrase.key)) continue;
    if (!phrase.re) phrase.re = new RegExp(phrase.source, 'g');
    // Callback-замена трактует возвращённую строку буквально (включая `$`).
    out = out.replace(phrase.re, () => phrase.en);
  }
  return out;
}
