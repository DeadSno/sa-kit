import { fingerprintDiagnostic } from '../baseline/index.js';
import type { SaKitConfig } from '../config/index.js';
import { csvCell } from '../csv/index.js';
import { listRuleDefinitions } from '../rules/index.js';
import { SEMANTIC_RULES } from '../semantic/index.js';
import { CORE_VERSION, type Report, RULES_DOC_BASE, type Severity } from '../types/index.js';
import { formatCiReport } from './ci-formats.js';

export type ReportFormat =
  | 'text'
  | 'json'
  | 'sarif'
  | 'html'
  | 'badge'
  | 'csv'
  | 'gitlab-codequality'
  | 'codeclimate'
  | 'sonar';

/** Фразовые замены RU→EN для локализованного вывода (F-19.2); при locale=en переводятся все форматы (text/json/sarif/html/csv). */
const EN_PHRASES: [string, string][] = [
  [
    'Нет идентификатора: заполните поле "id" во frontmatter',
    'Missing identifier: fill the "id" frontmatter field',
  ],
  ['не соответствует формату для типа', 'does not match the format for type'],
  ['Дубликат ID', 'Duplicate ID'],
  ['Не заполнено обязательное поле frontmatter', 'Required frontmatter field is missing'],
  ['Не найдена часть триады истории', 'Missing user-story triad part'],
  ['Слово-туман', 'Vague word'],
  ['замените измеримым критерием', 'replace with a measurable criterion'],
  [
    'Нет заголовка критериев приёмки (например "Критерии приёмки")',
    'Missing acceptance criteria heading (e.g. "Acceptance Criteria")',
  ],
  [
    'В критериях приёмки нет пунктов списка: добавьте проверяемые пункты AC1, AC2, …',
    'Acceptance criteria have no list items: add verifiable AC1, AC2, … items',
  ],
  [
    'Не описан негативный сценарий: что происходит при ошибке или недопустимом вводе',
    'Negative scenario is not described: what happens on error or invalid input',
  ],
  ['Ссылка на отсутствующее требование', 'Reference to a missing requirement'],
  ['Тип связи', 'Relation type'],
  ['не соответствует для', 'is invalid for'],
  ['Локальный файл по ссылке не найден', 'Local file for link not found'],
  ['Незавершённая часть документа: маркер', 'Unfinished document part: marker'],
  [
    'Конструкция «и/или» двусмысленна: разведите случаи или укажите точное условие',
    'The "and/or" wording is ambiguous: split the cases or state the exact condition',
  ],
  ['Местоимение', 'Pronoun'],
  ['в начале предложения: назовите сущность явно', 'at sentence start: name the entity explicitly'],
  ['в середине предложения: назовите сущность явно', 'mid-sentence: name the entity explicitly'],
  ['Пассивная конструкция', 'Passive construction'],
  [
    'укажите деятеля и действие («Система должна …»)',
    'name the actor and action ("The system shall …")',
  ],
  [
    'Отсылка без конкретной цели: укажите раздел, документ или требование',
    'Reference without a target: point to a section, document or requirement',
  ],
  [
    'AC без измеримого критерия (нужны число с единицей или пороговое сравнение)',
    'AC without a measurable criterion (a number with a unit or a threshold comparison is needed)',
  ],
  ['Слабая модальность', 'Weak modality'],
  [
    'в нормативном тексте: для требований нужен «должен/must» (RFC 2119)',
    'in normative text: requirements need "must" (RFC 2119)',
  ],
  ['Неизвестный статус', 'Unknown status'],
  [
    'Статус superseded без поля supersedes: укажите заменяющий документ',
    'Status superseded without a supersedes field: name the replacing document',
  ],
  [
    'Поле supersedes ссылается на отсутствующее требование',
    'The supersedes field references a missing requirement',
  ],
  ['AC без TC: требование', 'AC without TC: requirement'],
  ['Не заполнено обязательное поле frontmatter', 'Required frontmatter field is missing'],
  ['«Как …, я хочу …»', '"As …, I want …"'],
  ['«чтобы …» (ценность)', '"so that …" (value)'],
  ['например', 'e.g.'],
  ['ожидается', 'expected'],
  ['исчерпан бюджет времени', 'time budget exhausted'],
  ['исчерпан бюджет вызовов', 'call budget exhausted'],
  ['позитивной ветки', 'positive branch'],
  ['негативной ветки', 'negative branch'],
  // P2-91: лейблы аспектов SA-STR-051 (список в сообщении остаются русским без этого).
  ['без названия', 'untitled'],
  ['границы', 'boundaries'],
  ['авторизация', 'authorization'],
  ['конкурентность', 'concurrency'],
  ['предусловия', 'preconditions'],
  ['постусловия', 'postconditions'],
];

/** Динамические шаблоны сообщений правил (F-19.2a): покрывают все шаблоны SA-STR-*. */
const EN_PATTERNS: [RegExp, string][] = [
  [
    /^ID "(.+)" не соответствует формату для типа "(.+)": ожидается (.+)$/,
    'ID "$1" does not match the format for type "$2": expected $3',
  ],
  [/^Дубликат ID (.+) в воркспейсе$/, 'Duplicate ID $1 in workspace'],
  [
    /^Не заполнено обязательное поле frontmatter "(.+)"$/,
    'Required frontmatter field "$1" is missing',
  ],
  [
    /^Не найдена часть триады истории: «Как …, я хочу …» и «чтобы …» \(ценность\)$/,
    'Missing user-story triad part: "As …, I want …" and "so that …" (value)',
  ],
  [
    /^Не найдена часть триады истории: «Как …, я хочу …»$/,
    'Missing user-story triad part: "As …, I want …"',
  ],
  [
    /^Не найдена часть триады истории: «чтобы …» \(ценность\)$/,
    'Missing user-story triad part: "so that …" (value)',
  ],
  [/^Не найдена часть триады истории: (.+)$/, 'Missing user-story triad part: $1'],
  [
    /^Слово-туман "(.+)": замените измеримым критерием$/,
    'Vague word "$1": replace with a measurable criterion',
  ],
  [/^Ссылка на отсутствующее требование (.+)$/, 'Reference to a missing requirement $1'],
  [
    /^Тип связи (.+) не соответствует для (.+): (.+) → (.+) \(ожидается (.+)\)$/,
    'Relation type $1 is invalid for $2: $3 → $4 (expected $5)',
  ],
  [/^Локальный файл по ссылке не найден: (.+)$/, 'Local file for link not found: $1'],
  [/^Незавершённая часть документа: маркер (.+)$/, 'Unfinished document part: marker $1'],
  [
    /^Frontmatter: YAML frontmatter не парсится: ([\s\S]+)$/,
    'Frontmatter: YAML frontmatter cannot be parsed: $1',
  ],
  [
    /^Frontmatter: Поле frontmatter "(.+)" должно быть строкой$/,
    'Frontmatter: field "$1" must be a string',
  ],
  [
    /^Frontmatter: Frontmatter должен быть объектом YAML$/,
    'Frontmatter: frontmatter must be a YAML object',
  ],
  [/^Frontmatter: (.+)$/, 'Frontmatter: $1'],
  [/^Поле frontmatter "(.+)" должно быть строкой$/, 'Frontmatter field "$1" must be a string'],
  [/^Frontmatter должен быть объектом YAML$/, 'Frontmatter must be a YAML object'],
  [/^Неизвестный ID правила в lint\.disable: (.+)$/, 'Unknown rule ID in lint.disable: $1'],
  [/^Нет заголовка # уровня 1 с названием документа$/, 'No level-1 # heading with document title'],
  [
    /^Имя файла "(.+)" не соответствует ID: ожидается (.+)$/,
    'File name "$1" does not match ID: expected $2',
  ],
  [/^Неизвестный тип "(.+)": ожидается один из (.+)$/, 'Unknown type "$1": expected one of $2'],
  [
    /^Местоимение «(.+)» в начале предложения: назовите сущность явно$/,
    'Pronoun "$1" at sentence start: name the entity explicitly',
  ],
  [
    /^Местоимение «(.+)» в середине предложения: назовите сущность явно$/,
    'Pronoun "$1" mid-sentence: name the entity explicitly',
  ],
  [
    /^Пассивная конструкция «(.+)»: укажите деятеля и действие \(«Система должна …»\)$/,
    'Passive construction "$1": name the actor and action ("The system shall …")',
  ],
  [
    /^AC без измеримого критерия \(нужны число с единицей или пороговое сравнение\): «([\s\S]*?)»$/,
    'AC without a measurable criterion (a number with a unit or a threshold comparison is needed): "$1"',
  ],
  [
    /^Слабая модальность «(.+)» в нормативном тексте: для требований нужен «должен\/must» \(RFC 2119\)$/,
    'Weak modality "$1" in normative text: requirements need "must" (RFC 2119)',
  ],
  [
    /^Неизвестный статус "(.+)": ожидается один из (.+)$/,
    'Unknown status "$1": expected one of $2',
  ],
  [/^Цикл в цепочке supersedes: (.+)$/, 'Cycle in supersedes chain: $1'],
  [
    /^Нормативное предложение вне шаблона EARS: используйте «Когда\/Если … система должна …», «Пока …», «Там, где …» или безусловное «Система должна …»: «([\s\S]*?)»$/,
    'Normative sentence outside EARS template: use "When/If … the system shall …", "While …", "Where …" or ubiquitous "The system shall …": "$1"',
  ],
  [
    /^EARS: в одном предложении одновременно WHEN и IF — оставьте один шаблон: «([\s\S]*?)»$/,
    'EARS: WHEN and IF in one sentence — keep a single template: "$1"',
  ],
  [
    /^Нормативное предложение без модальности: укажите «должен\/shall\/must» — «([\s\S]*?)»$/,
    'Normative sentence without modality: specify "must/shall" — "$1"',
  ],
  [
    /^AC без TC: требование (.+) не покрыто тестами \(sa-kit trace\)$/,
    'AC without TC: requirement $1 is not covered by tests (sa-kit trace)',
  ],
  [
    /^Возможный дубликат требования (.+) \(сходство (\d+)%\): сведите в одно или разведите формулировки$/,
    'Possible duplicate of requirement $1 (similarity $2%): merge or differentiate the wording',
  ],
  [
    /^Возможные дубликаты требований: ещё (\d+) совпадений с сходством ≥85% \(показаны первые (\d+)\)$/,
    'Possible duplicate requirements: $1 more matches with similarity ≥85% (first $2 shown)',
  ],
  [
    /^Составное требование: несколько модальностей \(«должен\/shall\/must»\) в одном предложении — разделите на отдельные требования: «([\s\S]*?)»$/,
    'Compound requirement: multiple modalities ("must/shall") in one sentence — split into separate requirements: "$1"',
  ],
  [
    /^Термин «(.+?)» не из глоссария: используйте принятый термин «(.+?)»$/,
    'Term "$1" is not in the glossary: use the accepted term "$2"',
  ],
  [
    /^Значение с единицей без допуска или границы: укажите ±, диапазон или пороговое сравнение — «([\s\S]*?)»$/,
    'Value with a unit but no tolerance or bound: specify ±, a range or a threshold comparison — "$1"',
  ],
  [
    /^Лишний инфинитив «(.+?)»: замените прямым глаголом действия$/,
    'Superfluous infinitive "$1": replace with a direct action verb',
  ],
  [
    /^Отрицательная формулировка «(.+?)»: сформулируйте положительно с измеримой границей$/,
    'Negative statement "$1": formulate positively with a measurable bound',
  ],
  [
    /^Неопределённый временной срок «(.+?)»: укажите измеримый срок \(например «в течение 2 с»\)$/,
    'Indefinite temporal expression "$1": specify a measurable deadline (e.g. "within 2 s")',
  ],
  [
    /^NFR без измеримого порога: укажите метрику и границу \(например «не менее 99,9%»\) — «([\s\S]*?)»$/,
    'NFR without a measurable threshold: specify a metric and a bound (e.g. "at least 99.9%") — "$1"',
  ],
  [
    /^NFR: структурированная схема неполна — не заданы поля: (.+) \(metric, measurement, conditions, window\)$/,
    'NFR: structured schema is incomplete — missing fields: $1 (metric, measurement, conditions, window)',
  ],
  [
    /^NFR: неизвестный атрибут «(.+?)» \(ожидается (.+)\)$/,
    'NFR: unknown attribute "$1" (expected $2)',
  ],
  [
    /^Диаграмма состояний: состояние (.+) недостижимо \(нет пути от \[\*\]\)$/,
    'State diagram: state $1 is unreachable (no path from [*])',
  ],
  [
    /^Диаграмма состояний: тупиковое состояние (.+) \(нет исходящих переходов\)$/,
    'State diagram: dead-end state $1 (no outgoing transitions)',
  ],
  [
    /^Диаграмма состояний: livelock-цикл (.+?) без выхода в terminal$/,
    'State diagram: livelock cycle $1 has no exit to a terminal state',
  ],
  [
    /^Диаграмма состояний: terminal-состояние (.+?) без error-перехода \(diagrams\.requireErrorExit\)$/,
    'State diagram: terminal state $1 has no error transition (diagrams.requireErrorExit)',
  ],
  [
    /^Диаграмма состояний: состояние (.+?) достигается за (\d+) переходов \(>(\d+)\)$/,
    'State diagram: state $1 is reached in $2 transitions (>$3)',
  ],
  [/^BPMN: не найден элемент process$/, 'BPMN: process element is missing'],
  [/^BPMN: дублирующийся id «(.+?)»$/, 'BPMN: duplicate id "$1"'],
  [/^BPMN: (.+) без sourceRef$/, 'BPMN: $1 without sourceRef'],
  [/^BPMN: (.+) без targetRef$/, 'BPMN: $1 without targetRef'],
  [
    /^BPMN: (.+) ссылается на несуществующий sourceRef «(.+?)»$/,
    'BPMN: $1 references missing sourceRef "$2"',
  ],
  [
    /^BPMN: (.+) ссылается на несуществующий targetRef «(.+?)»$/,
    'BPMN: $1 references missing targetRef "$2"',
  ],
  [/^BPMN: в процессе нет startEvent$/, 'BPMN: process has no startEvent'],
  [/^BPMN: в процессе нет endEvent$/, 'BPMN: process has no endEvent'],
  [
    /^BPMN: элемент (.+) недостижим от startEvent$/,
    'BPMN: element $1 is unreachable from startEvent',
  ],
  [
    /^Требование без бизнес-цели\/источника: укажите businessGoal или source во frontmatter либо секцию «Бизнес-цель»$/,
    'Requirement without a business goal/source: add businessGoal or source in frontmatter or a "Business goal" section',
  ],
  [
    /^Реестр \((\w+)\): неизвестный статус «(.+)» \(допустимые: (.+)\)$/,
    'Registry ($1): unknown status "$2" (allowed: $3)',
  ],
  [
    /^Реестр \((\w+)\): недопустимый переход статуса (\S+) → (\S+) \(поле previousStatus\)$/,
    'Registry ($1): invalid status transition $2 → $3 (previousStatus field)',
  ],
  [
    /^Противоречие статуса с документом (\S+):(\d+): «(.+)» — (\S+) vs (\S+)$/,
    'Status contradiction with $1:$2: "$3" — $4 vs $5',
  ],
  [
    /^Противоречие интервалов с документом (\S+):(\d+): «(.+)»: (.+)$/,
    'Interval contradiction with $1:$2: "$3": $4',
  ],
  [
    /^Перцентили (.+?) > (.+?): порог верхнего перцентиля не может быть меньше нижнего \((.+)\)$/,
    'Percentiles $1 > $2: the upper percentile threshold cannot be lower than the lower one ($3)',
  ],
  [
    /^Среднее \((.+?)\) > (.+?): среднее не может превышать p95 \((.+)\)$/,
    'Mean $1 > $2: the mean cannot exceed p95 ($3)',
  ],
  [/^ER: дублируется объявление сущности (\S+)$/, 'ER: duplicate entity declaration $1'],
  [/^ER: дублируется атрибут (\S+)\.(\S+)$/, 'ER: duplicate attribute $1.$2'],
  [
    /^ER: сущность (\S+) в связи не объявлена \(нет блока \1 \{ … \} и записи в dataModel\.entities\)$/,
    'ER: entity $1 in a relationship is not declared (no "$1 { … }" block or dataModel.entities entry)',
  ],
  [/^ER: связь без подписи$/, 'ER: relationship without a label'],
  [/^ER: в блоке erDiagram нет сущностей$/, 'ER: no entities in the erDiagram block'],
  [/^ER: нераспознанная строка диаграммы «(.+)»$/, 'ER: unrecognized diagram line "$1"'],
  [/^Инварианты данных пусты: заполните invariants$/, 'Data invariants are empty: fill invariants'],
  [
    /^Инвариант данных пуст: укажите проверяемое условие$/,
    'Data invariant is empty: state a checkable condition',
  ],
  [/^DFD: дублируется узел «(.+)»$/, 'DFD: duplicate node "$1"'],
  [/^DFD: узел «(.+)» в потоке не объявлен$/, 'DFD: node "$1" in a flow is not declared'],
  [/^DFD: поток без подписи$/, 'DFD: flow without a label'],
  [/^DFD: узел «(.+)» изолирован \(нет потоков\)$/, 'DFD: node "$1" is isolated (no flows)'],
  [
    /^DFD: в блоке нет узлов \(EXTERNAL\/PROCESS\/STORE\)$/,
    'DFD: no nodes (EXTERNAL/PROCESS/STORE) in the block',
  ],
  [/^DFD: нераспознанная строка диаграммы «(.+)»$/, 'DFD: unrecognized diagram line "$1"'],
  [/^Таблица решений: нет строк данных$/, 'Decision table: no data rows'],
  [
    /^Таблица решений: нужны минимум колонка условий и колонка результата$/,
    'Decision table: at least a conditions column and an outcome column are required',
  ],
  [
    /^Таблица решений: нет колонки результата \(Результат\/Outcome\)$/,
    'Decision table: no outcome column (Результат/Outcome)',
  ],
  [/^Таблица решений: пустые ячейки в строке$/, 'Decision table: empty cells in a row'],
  [
    /^Таблица решений: одинаковые условия дают разный результат \(строки (\d+) и (\d+)\)$/,
    'Decision table: identical conditions give different outcomes (rows $1 and $2)',
  ],
  [/^Сценарий «(.+)» не покрывает аспекты: (.+)$/, 'Scenario "$1" does not cover aspects: $2'],
  [
    /^Сценарий без обязательной ветки: нет (.+) — назовите основной\/успешный и негативный\/альтернативный сценарии отдельными разделами$/,
    'Scenario without a required branch: missing $1 — name the main/success and negative/alternative scenarios as separate sections',
  ],
  [/^UML: дублируется участник «(.+)»$/, 'UML: duplicate participant "$1"'],
  [
    /^UML: участник «(.+)» в сообщении не объявлен$/,
    'UML: participant "$1" in a message is not declared',
  ],
  [/^UML: сообщение без подписи$/, 'UML: message without a label'],
  [
    /^UML: незакрытый блок \(loop\/alt\/opt\/par\/rect\/box без end\)$/,
    'UML: unclosed block (loop/alt/opt/par/rect/box without end)',
  ],
  [
    /^UML: нераспознанная строка sequenceDiagram «(.+)»$/,
    'UML: unrecognized sequenceDiagram line "$1"',
  ],
  [
    /^UML: deactivate участника «(.+)» без предшествующего activate$/,
    'UML: deactivate of participant "$1" without a preceding activate',
  ],
  [
    /^UML: участник «(.+)» уже уничтожен \(повторный destroy\)$/,
    'UML: participant "$1" is already destroyed (duplicate destroy)',
  ],
  [
    /^UML: сообщение уничтоженному участнику «(.+)» после destroy$/,
    'UML: message to destroyed participant "$1" after destroy',
  ],
  [
    /^UML: уничтоженный участник «(.+)» отправляет сообщение$/,
    'UML: destroyed participant "$1" sends a message',
  ],
  [
    /^UML: активация участника «(.+)» не закрыта \(нет deactivate\)$/,
    'UML: activation of participant "$1" is not closed (no deactivate)',
  ],
  [/^DFD: поток из узла «(.+)» в сам себя$/, 'DFD: flow from node "$1" to itself'],
  [/^DFD: дублирующийся поток «(.+)» -> «(.+)»$/, 'DFD: duplicate flow "$1" -> "$2"'],
  [
    /^Модель данных: диаграмма объявляет сущность «(.+)», которой нет в dataModel\.entities$/,
    'Data model: diagram declares entity "$1" that is absent from dataModel.entities',
  ],
  [
    /^Запрещённый термин «(.+)» использован в диаграмме \(предпочитается «(.+)»\)$/,
    'Forbidden term "$1" used in a diagram (preferred: "$2")',
  ],
  [/^UML class: дублируется член (\S+)\.(\S+)$/, 'UML class: duplicate member $1.$2'],
  [/^UML class: незакрытый блок класса (\S+)$/, 'UML class: unclosed class block $1'],
  [
    /^UML class: класс «(.+)» в связи не объявлен$/,
    'UML class: class "$1" in a relationship is not declared',
  ],
  [
    /^UML class: нераспознанная строка classDiagram «(.+)»$/,
    'UML class: unrecognized classDiagram line "$1"',
  ],
  [
    /^Доменный профиль «(\w+)» требует валидации организации: проверки не являются сертификацией$/,
    'Domain profile "$1" requires organization validation: these checks are not certification',
  ],
  // P2-133: перевод удалённого notice 'Проверка дубликатов SA-STR-025 отключена...' убран;
  // notice уровня прогона (доменный профиль и др.) переводится при locale=en (P2-40).
  [
    /^бюджет семантики: ([^()]+) \(вызовов: (\d+)\); пропущено без семантики: (\d+)$/,
    'Semantic budget: $1 (calls: $2); skipped without semantics: $3',
  ],
  // P2-92: notice о пропущенных по размеру файлах.
  [
    /^Пропущено файлов по лимиту размера (\d+) байт: (.+)$/,
    'Files skipped over the size limit ($1 bytes): $2',
  ],
  // P2-87: info-диагностика усечения по maxDiagnosticsPerRule и notice diagnostics-truncated.
  [
    /^Показаны первые (\d+) из (\d+) вхождений: остальные скрыты лимитом thresholds\.maxDiagnosticsPerRule$/,
    'Showing the first $1 of $2 occurrences: the rest are hidden by thresholds.maxDiagnosticsPerRule',
  ],
  // P2-91: шаблоны SA-STR-035/037/038/040/041/042, ранее полностью остававшиеся по-русски.
  [
    /^Реестр \((\w+)\): не указан владелец \(поле owner\)$/,
    'Registry ($1): owner is not specified (owner field)',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): не указан владелец$/,
    'Registry ($1, line $2): owner is not specified',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): в таблице нет колонки владельца$/,
    'Registry ($1, line $2): table has no owner column',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): строка без связи с требованиями$/,
    'Registry ($1, line $2): row without a link to requirements',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): запись без связи с требованиями$/,
    'Registry ($1, line $2): entry without a link to requirements',
  ],
  [
    /^Реестр \(stride\): угроза без связи с требованием или элементом DFD$/,
    'Registry (stride): threat is not linked to a requirement or a DFD element',
  ],
  [
    /^Реестр \(stride, строка (\d+)\): угроза без связи с требованием или элементом DFD$/,
    'Registry (stride, line $1): threat is not linked to a requirement or a DFD element',
  ],
  [
    /^Реестр \(fmea\): строка без связи с требованием\/NFR$/,
    'Registry (fmea): row is not linked to a requirement/NFR',
  ],
  [
    /^Реестр \(fmea, строка (\d+)\): строка без связи с требованием\/NFR$/,
    'Registry (fmea, line $1): row is not linked to a requirement/NFR',
  ],
  [
    /^Реестр \((\w+)\): due должен быть датой ГГГГ-ММ-ДД, получено «(.+)»$/,
    'Registry ($1): due must be a YYYY-MM-DD date, got "$2"',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): due должен быть датой ГГГГ-ММ-ДД, получено «(.+)»$/,
    'Registry ($1, line $2): due must be a YYYY-MM-DD date, got "$3"',
  ],
  [
    /^Реестр \((\w+)\): срок due=(.+) просрочен при незакрытом статусе$/,
    'Registry ($1): due=$2 is overdue with a non-terminal status',
  ],
  [
    /^Реестр \((\w+), строка (\d+)\): срок due=(.+) просрочен при незакрытом статусе$/,
    'Registry ($1, line $2): due=$3 is overdue with a non-terminal status',
  ],
  [
    /^Диаграмма Mermaid: первая строка не задаёт тип диаграммы$/,
    'Mermaid diagram: first line does not specify the diagram type',
  ],
  [
    /^Диаграмма Mermaid: небаланс «(.+?)…(.+?)» \((\d+) открывающих, (\d+) закрывающих\)$/,
    'Mermaid diagram: unbalanced "$1…$2" ($3 opening, $4 closing)',
  ],
  [/^Диаграмма Mermaid: непарная двойная кавычка$/, 'Mermaid diagram: unbalanced double quote'],
  [
    /^Диаграмма Mermaid: ID (\S+) не объявлен в воркспейсе$/,
    'Mermaid diagram: ID $1 is not declared in the workspace',
  ],
  [/^Термин-документ: не указано поле term$/, 'Term document: term field is not specified'],
  [
    /^Термин глоссария «(.+?)» не определён: добавьте документ registry: term с term: (.+)$/,
    'Glossary term "$1" is not defined: add a registry: term document with term: $2',
  ],
  [
    /^Термин «(.+?)»: не задано определение \(поле definition или текст\)$/,
    'Term "$1": definition is not specified (definition field or text)',
  ],
  [
    /^Термин «(.+?)»: определение конфликтует с документом (.+)$/,
    'Term "$1": definition conflicts with $2',
  ],
  [/^Термин «(.+?)»: синоним совпадает с термином$/, 'Term "$1": synonym matches the term itself'],
  [
    /^Термин «(.+?)»: синоним «(.+?)» совпадает с термином другого документа (.+)$/,
    'Term "$1": synonym "$2" matches a term of another document $3',
  ],
  [
    /^Термин «(.+?)»: синоним «(.+?)» уже объявлен у термина «(.+?)» \((.+)\)$/,
    'Term "$1": synonym "$2" is already declared for term "$3" ($4)',
  ],
  [
    /^Термин «(.+?)»: неизвестный тип связи «(.+?)» \(ожидается (.+)\)$/,
    'Term "$1": unknown relation type "$2" (expected $3)',
  ],
  [
    /^Термин «(.+?)»: связь (\S+) без целевого термина$/,
    'Term "$1": relation $2 without a target term',
  ],
  [
    /^Термин «(.+?)»: связь (\S+) ссылается на сам термин$/,
    'Term "$1": relation $2 references the term itself',
  ],
  [
    /^Термин «(.+?)»: связь (\S+) ссылается на неопределённый термин «(.+?)»$/,
    'Term "$1": relation $2 references undefined term "$3"',
  ],
  [
    /^Термин «(.+?)»: цикл отношений broader\/narrower\/part-of$/,
    'Term "$1": broader/narrower/part-of relation cycle',
  ],
  [
    /^Диаграмма PlantUML: непарные маркеры @start…\/@end… \((\d+) открывающих, (\d+) закрывающих\)$/,
    'PlantUML diagram: unpaired @start…/@end… markers ($1 opening, $2 closing)',
  ],
  [
    /^Диаграмма PlantUML: нет маркеров @startuml\/@enduml$/,
    'PlantUML diagram: no @startuml/@enduml markers',
  ],
  [
    /^Диаграмма Graphviz: первая строка должна объявлять digraph\/graph$/,
    'Graphviz diagram: first line must declare digraph/graph',
  ],
  [
    /^Диаграмма Graphviz: небаланс «(.+?)…(.+?)» \((\d+) открывающих, (\d+) закрывающих\)$/,
    'Graphviz diagram: unbalanced "$1…$2" ($3 opening, $4 closing)',
  ],
  [/^BPMN: не найден элемент process$/, 'BPMN: process element not found'],
  [/^BPMN: дублирующийся id «(.+?)»$/, 'BPMN: duplicate id "$1"'],
  [
    /^Сценарий «(.+?)» неполный: нет When\/Когда и Then\/Тогда$/,
    'Scenario "$1" is incomplete: missing When and Then',
  ],
  [/^Сценарий «(.+?)» неполный: нет When\/Когда$/, 'Scenario "$1" is incomplete: missing When'],
  [/^Сценарий «(.+?)» неполный: нет Then\/Тогда$/, 'Scenario "$1" is incomplete: missing Then'],
  [
    /^Use-case без альтернативного потока или исключений: опишите ветвления, ошибки и отказные сценарии$/,
    'Use-case without an alternative flow or exceptions: describe branches, errors and failure scenarios',
  ],
];

const CYRILLIC_RE = /[А-Яа-яЁё]/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * P2-134.1: фразовый слой одним проходом вместо 44 `replaceAll` на каждое сообщение.
 * Длинные фразы первыми; единственное вложение («например» внутри длинной фразы)
 * не конфликтует, так как в переводе длинной фразы уже есть «e.g.».
 */
const EN_PHRASE_MAP = new Map<string, string>();
for (const [ru, en] of EN_PHRASES) {
  if (!EN_PHRASE_MAP.has(ru)) EN_PHRASE_MAP.set(ru, en);
}
const EN_PHRASE_RE = new RegExp(
  [...EN_PHRASE_MAP.keys()]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join('|'),
  'g',
);

interface IndexedPattern {
  re: RegExp;
  repl: string;
  index: number;
}

/** Первое слово литерального префикса anchored-regex после `^`; null — шаблон начинается с метасимвола. */
function leadingLiteralWord(source: string): string | null {
  if (source[0] !== '^') return null;
  let literal = '';
  for (let i = 1; i < source.length; i++) {
    const ch = source[i] ?? '';
    if (ch === '\\') {
      const next = source[i + 1] ?? '';
      if (/[dDsSwWbBux]/.test(next)) break;
      literal += next;
      i++;
      continue;
    }
    if ('.*+?()[]{}|$^'.includes(ch)) break;
    literal += ch;
  }
  const word = literal.trim().split(/\s+/)[0] ?? '';
  return word === '' ? null : word;
}

const EN_PATTERN_BUCKETS = new Map<string, IndexedPattern[]>();
const EN_PATTERN_FALLBACK: IndexedPattern[] = [];
for (const [index, [re, repl]] of EN_PATTERNS.entries()) {
  const word = leadingLiteralWord(re.source);
  const entry: IndexedPattern = { re, repl, index };
  if (word === null) {
    EN_PATTERN_FALLBACK.push(entry);
  } else {
    const bucket = EN_PATTERN_BUCKETS.get(word);
    if (bucket) bucket.push(entry);
    else EN_PATTERN_BUCKETS.set(word, [entry]);
  }
}

/** Первый токен сообщения до пробельного символа — ключ индекса EN-шаблонов. */
function firstWordOf(message: string): string {
  let i = 0;
  while (i < message.length && message.charCodeAt(i) > 32) i++;
  return message.slice(0, i);
}

/** P2-134.1: применяет первый подходящий шаблон из корзины по первому слову (порядок EN_PATTERNS сохранён). */
function translateByPatterns(message: string): string {
  let best: IndexedPattern | undefined;
  for (const entry of EN_PATTERN_BUCKETS.get(firstWordOf(message)) ?? []) {
    if (entry.re.test(message)) {
      best = entry;
      break;
    }
  }
  if (EN_PATTERN_FALLBACK.length > 0) {
    for (const entry of EN_PATTERN_FALLBACK) {
      if (best && entry.index > best.index) break;
      if (entry.re.test(message)) {
        best = entry;
        break;
      }
    }
  }
  return best ? message.replace(best.re, best.repl) : message;
}

/** EN-названия правил для SARIF/CLI при locale=en (F-19.2a). */
const RULE_TITLE_EN: Record<string, string> = {
  'SA-STR-001': 'Identifier is required (id field in frontmatter)',
  'SA-STR-002': 'Identifier does not match the document type format',
  'SA-STR-003': 'Duplicate identifier in the workspace',
  'SA-STR-004': 'Required frontmatter fields: type, title, status; priority/RICE field formats',
  'SA-STR-005': 'User-story triad "role → want → value" (RU/EN/DE/FR)',
  'SA-STR-006': 'Vague words (unverifiable wording, RU/EN/DE/FR dictionaries)',
  'SA-STR-007': 'Acceptance criteria section is missing',
  'SA-STR-008': 'Acceptance criteria have no list items',
  'SA-STR-009': 'Negative scenario / error handling is missing',
  'SA-STR-010': 'Reference to a missing requirement or invalid relation type',
  'SA-STR-011': 'Broken local link in Markdown',
  'SA-STR-012': 'Placeholders TODO/TBD/XXX/FIXME',
  'SA-STR-013': 'Invalid frontmatter',
  'SA-STR-014': 'No level-1 heading',
  'SA-STR-015': 'File name does not follow <ID>.md/<ID>.adoc convention (ids.pathConvention)',
  'SA-STR-016': 'Unknown type field value',
  'SA-STR-017': 'Ambiguous "and/or" wording',
  'SA-STR-018': 'Sentence-initial pronoun without a clear antecedent (normative sections)',
  'SA-STR-019': 'Passive/bureaucratic constructions without an actor',
  'SA-STR-020': 'Targetless reference ("see below", "details below")',
  'SA-STR-021': 'Acceptance criteria measurability (number with unit or threshold comparison)',
  'SA-STR-022': 'RFC-2119 modality: weak "may" in normative sections',
  'SA-STR-023': 'Document status and supersedes chains (allowed statuses, missing targets, cycles)',
  'SA-STR-024': 'AC without TC: requirement is not covered by tests (with trace only)',
  'SA-STR-025': 'Semantic duplicate requirement in the workspace',
  'SA-STR-026': 'EARS: normative sentence outside the EARS template (only with ears.enabled)',
  'SA-STR-027': 'Normative sentence without modality "must/shall" (only with ears.enabled)',
  'SA-STR-028': 'Compound requirement: multiple imperatives in one sentence',
  'SA-STR-029': 'Glossary conformance: non-preferred term instead of the accepted term',
  'SA-STR-030': 'Value with a unit but no tolerance or bound (no ±, range or threshold)',
  'SA-STR-031': 'Superfluous infinitive ("be able to / try to") instead of a direct action verb',
  'SA-STR-032':
    'Negative requirement statement ("shall not") instead of a positive measurable bound',
  'SA-STR-033':
    'Indefinite temporal expression without a numeric bound (e.g. "as soon as possible")',
  'SA-STR-034': 'NFR without a measurable threshold (no number with unit, threshold or percent)',
  'SA-STR-035': 'Registry entry: missing owner, overdue due date, or ADR without requirement links',
  'SA-STR-036': 'Acceptance-criteria item without test coverage (only with tracing)',
  'SA-STR-037': 'Mermaid diagram: missing diagram type, unbalanced brackets, or dangling ID',
  'SA-STR-038': 'Glossary term: missing definition or conflicting definitions',
  'SA-STR-039': 'Cross-document contradiction: "must" and "must not" on the same predicate',
  'SA-STR-040': 'PlantUML/Graphviz diagram: unclosed block or unbalanced brackets',
  'SA-STR-041': 'Gherkin scenario without When/Then (incomplete scenario structure)',
  'SA-STR-042': 'Use case without alternative flow or exceptions',
  'SA-STR-043': 'Contradiction between documents: different numeric values for the same parameter',
  'SA-STR-044': 'NFR: incomplete structured schema (metric/measurement/conditions/window)',
  'SA-STR-045': 'State diagram: unreachable or dead-end state',
  'SA-STR-046':
    'BPMN diagram: missing process/startEvent/endEvent, duplicate IDs or dangling sequenceFlow',
  'SA-STR-047': 'Requirement without a business goal or source',
  'SA-STR-048':
    'ER data model: undeclared entity in a relationship, duplicate entity/attribute, or empty invariant',
  'SA-STR-049': 'DFD diagram: dangling flow, duplicate node, isolated node, or self-flow',
  'SA-STR-050':
    'Decision table: empty cells, contradictory rows, or incomplete condition combinations',
  'SA-STR-051':
    'Scenario aspects missing: boundaries, authorization, concurrency, pre/postconditions',
  'SA-STR-052':
    'UML sequence diagram: dangling participant, duplicate participant, unclosed block, or lifecycle',
  'SA-STR-053':
    'UML class diagram: dangling class in a relationship, duplicate member, or unclosed class block',
  'SA-STR-054': 'Scenario without a positive or negative branch',
  'SA-STR-055': 'Solution masquerading as a requirement: named technology instead of behaviour',
  'SA-STR-056': 'Boundary AC without a negative branch or incomplete given/when/then triplet',
  'SA-STR-057': 'Contradictory numeric intervals for the same parameter across documents',
  'SA-STR-058': 'Inconsistent percentile thresholds (p50≤p90≤p95≤p99, mean≤p95)',
  'SA-STR-059': 'Degenerate or dimensionally mismatched compound NFR unit',
  'SA-SEM-001': 'Ambiguous wording with multiple interpretations',
  'SA-SEM-002': 'Contradiction within the document or with acceptance criteria',
  'SA-SEM-003': 'Unmeasurable criterion (cannot be verified yes/no)',
  'SA-SEM-004': 'Incompleteness: boundary conditions and error behaviour are not described',
  'SA-SEM-005': 'Infeasible or undefined in terms of timeline/resources',
  'SA-SEM-006': 'Contradiction between documents (different constraints for one entity)',
  'SA-SEM-007':
    'Solution/technology masquerading as a requirement, or a requirement without an actor',
};

export function translateRuleTitle(ruleId: string, title: string, locale: 'ru' | 'en'): string {
  if (locale !== 'en') return title;
  return RULE_TITLE_EN[ruleId] ?? title;
}

export function translateMessage(message: string, locale: 'ru' | 'en'): string {
  if (locale !== 'en') return message;
  // P2-134.1: сообщения без кириллицы не меняются (единственный шаблон без кириллицы — identity).
  if (!CYRILLIC_RE.test(message)) return message;
  const out = translateByPatterns(message);
  return out.replace(EN_PHRASE_RE, (m) => EN_PHRASE_MAP.get(m) ?? m);
}

const ANSI: Record<Severity, string> = { error: '31', warn: '33', info: '36' };

function useColor(): boolean {
  return Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
}

function paint(sev: Severity, s: string): string {
  return useColor() ? `\u001b[${ANSI[sev]}m${s}\u001b[0m` : s;
}

/** P2-92: локализованные run-level notices для не-JSON форматов (JSON несёт их сам). */
function localizedNotices(
  report: Report,
  locale: 'ru' | 'en',
): { code: string; ruleId?: string; message: string }[] {
  if (report.notices?.length) {
    return report.notices.map((n) => ({
      code: n.code,
      ruleId: n.ruleId,
      message: translateMessage(n.message, locale),
    }));
  }
  return report.notice
    ? [{ code: 'notice', message: translateMessage(report.notice, locale) }]
    : [];
}

export function formatText(report: Report, locale: 'ru' | 'en' = 'ru'): string {
  const lines: string[] = [];
  for (const file of report.files) {
    const header = `${file.path}${file.id ? ` [${file.id}]` : ''} — score ${file.score}`;
    lines.push(header);
    for (const d of file.diagnostics) {
      lines.push(
        `  ${file.path}:${d.range.start.line}:${d.range.start.column} ${paint(d.severity, d.severity)} ${d.ruleId} ${translateMessage(d.message, locale)}`,
      );
    }
  }
  const s = report.summary;
  if (s.minScore !== undefined && report.files.length > 1) {
    const label = locale === 'en' ? 'Min score' : 'Минимальный score';
    lines.push(`${label}: ${s.minScore}`);
  }
  if (s.metrics) {
    const m = s.metrics;
    const label = locale === 'en' ? 'Metrics' : 'Метрики';
    lines.push(
      `${label}: completeness=${m.completeness} clarity=${m.clarity} testability=${m.testability ?? 'n/a'} traceability=${m.traceability ?? 'n/a'} consistency=${m.consistency}`,
    );
  }
  if (s.scoreBreakdown && s.scoreBreakdown.byRule.length > 0) {
    const label = locale === 'en' ? 'Penalty by rule' : 'Штраф по правилам';
    lines.push(
      `${label}: ${s.scoreBreakdown.byRule.map((r) => `${r.ruleId}=${r.penalty}`).join(', ')}`,
    );
  }
  const notices = localizedNotices(report, locale);
  if (notices.length > 0) {
    const label = locale === 'en' ? 'Notices' : 'Уведомления';
    lines.push(`${label}: ${notices.map((n) => `[${n.code}] ${n.message}`).join('; ')}`);
  }
  const totalLabel = locale === 'en' ? 'Total' : 'Итого';
  // F-85.1: режим скоринга виден в text-выводе (в JSON он в summary.scoringMode).
  const scoringSuffix = s.scoringMode === 'per-requirement' ? ' scoring=per-requirement' : '';
  lines.push(
    `\n${totalLabel}: errors=${s.errors} warnings=${s.warnings} infos=${s.infos} score=${s.score} exit=${report.exitCode}${scoringSuffix}`,
  );
  return lines.join('\n');
}

/** P2-126.2/F-83: базовый URL каталога правил для `helpUri` в SARIF и `explain`. */
export { RULES_DOC_BASE };

export function formatSarif(report: Report, config?: SaKitConfig): unknown {
  const allRules = [
    ...listRuleDefinitions(),
    ...SEMANTIC_RULES.map((r) => ({
      id: r.id,
      title: r.title,
      defaultSeverity: 'warn' as const,
    })),
    ...(config?.customRules.map((r) => ({
      id: r.id,
      title: r.title,
      defaultSeverity: r.severity,
    })) ?? []),
  ];
  const ruleIds = new Set(report.files.flatMap((f) => f.diagnostics.map((d) => d.ruleId)));
  const sarifRules = allRules
    .filter((r) => ruleIds.has(r.id) || r.id.startsWith('SA-STR-') || r.id.startsWith('SA-SEM-'))
    .map((r) => ({
      id: r.id,
      name: r.id.replace(/[^A-Za-z0-9_]/g, '_'),
      shortDescription: { text: translateRuleTitle(r.id, r.title, config?.locale ?? 'ru') },
      fullDescription: { text: translateRuleTitle(r.id, r.title, config?.locale ?? 'ru') },
      defaultConfiguration: { level: r.defaultSeverity === 'error' ? 'error' : 'warning' },
      // P2-126.2: встроенные правила ведут в каталог по якорю, кастомные — на корень README.
      helpUri: r.id.startsWith('SA-CUS-')
        ? 'https://github.com/DeadSno/sa-kit#readme'
        : `${RULES_DOC_BASE}#${r.id.toLowerCase()}`,
    }));
  // SARIF artifactLocation.uri не допускает фрагмент (#FR-01); диапазон строки
  // сохраняется через region/partialFingerprints.
  const uriOf = (path: string): string => (path.split('#')[0] ?? path).replace(/\\/g, '/');
  const ordinals = new Map<string, number>();
  const fingerprintOf = (path: string, ruleId: string, message: string): string => {
    const key = `${ruleId}|${path}|${message.replace(/\s+/g, ' ').trim()}`;
    const ordinal = ordinals.get(key) ?? 0;
    ordinals.set(key, ordinal + 1);
    return fingerprintDiagnostic(
      path,
      { ruleId, message } as Report['files'][number]['diagnostics'][number],
      ordinal,
    );
  };
  const locale = config?.locale ?? 'ru';
  const results = report.files.flatMap((f) =>
    f.diagnostics.map((d) => {
      const uri = uriOf(f.path);
      return {
        ruleId: d.ruleId,
        level: d.severity === 'error' ? 'error' : d.severity === 'warn' ? 'warning' : 'note',
        message: { text: translateMessage(d.message, locale) },
        partialFingerprints: { 'sa-kit/v2': fingerprintOf(f.path, d.ruleId, d.message) },
        // F-68.1: аддитивное свойство confidence при self-consistency (≥2 голоса).
        ...(d.confidence !== undefined
          ? { properties: { 'sa-kit/confidence': d.confidence } }
          : {}),
        ...(d.suggestion
          ? {
              fixes: [
                {
                  artifactChanges: [
                    {
                      artifactLocation: { uri },
                      replacements: [
                        {
                          deletedRegion: {
                            startLine: d.range.start.line,
                            startColumn: d.range.start.column,
                            endLine: d.range.end.line,
                            endColumn: d.range.end.column,
                          },
                          insertedContent: { text: d.suggestion },
                        },
                      ],
                    },
                  ],
                },
              ],
            }
          : {}),
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri },
              region: {
                startLine: d.range.start.line,
                startColumn: d.range.start.column,
                endLine: d.range.end.line,
                endColumn: d.range.end.column,
              },
            },
          },
        ],
      };
    }),
  );
  const notices = localizedNotices(report, locale);
  return {
    $schema:
      'https://raw.githubusercontent.com/oasis-tcs/sarif-spec/master/Schemata/sarif-schema-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'sa-kit',
            version: CORE_VERSION,
            informationUri: 'https://github.com/DeadSno/sa-kit',
            rules: sarifRules,
          },
        },
        results,
        // P2-92: run-level notices (отключённая проверка, домен, пропуски) — не только stderr.
        ...(notices.length > 0 ? { properties: { notices } } : {}),
      },
    ],
  };
}

function escapeHtml(s: string): string {
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatHtml(report: Report, locale: 'ru' | 'en' = 'ru'): string {
  const s = report.summary;
  const en = locale === 'en';
  const metricLabels =
    locale === 'en'
      ? ['completeness', 'clarity', 'testability', 'traceability', 'consistency']
      : ['Полнота', 'Понятность', 'Тестируемость', 'Трассируемость', 'Согласованность'];
  const metricValues = s.metrics
    ? [
        s.metrics.completeness,
        s.metrics.clarity,
        s.metrics.testability ?? 'n/a',
        s.metrics.traceability ?? 'n/a',
        s.metrics.consistency,
      ]
    : [];
  const metrics = s.metrics
    ? metricLabels
        .map((label, i) => `<tr><td>${label}</td><td>${metricValues[i]}</td></tr>`)
        .join('')
    : '';
  const notices = localizedNotices(report, locale);
  const noticesHtml =
    notices.length > 0
      ? `<h2>${en ? 'Notices' : 'Уведомления'}</h2><ul>${notices.map((n) => `<li>[${escapeHtml(n.code)}] ${escapeHtml(n.message)}</li>`).join('')}</ul>`
      : '';
  const files = report.files
    .map((f) => {
      const rows = f.diagnostics
        .map(
          (d) =>
            `<tr><td>${d.range.start.line}:${d.range.start.column}</td><td>${escapeHtml(d.severity)}</td><td>${escapeHtml(d.ruleId)}</td><td>${escapeHtml(translateMessage(d.message, locale))}</td></tr>`,
        )
        .join('\n');
      return `<h2>${escapeHtml(f.path)}${f.id ? ` [${escapeHtml(f.id)}]` : ''} — score ${f.score}</h2><table><thead><tr><th>${en ? 'Pos.' : 'Поз.'}</th><th>Severity</th><th>${en ? 'Rule' : 'Правило'}</th><th>${en ? 'Message' : 'Сообщение'}</th></tr></thead><tbody>${rows}</tbody></table>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><title>SA-Kit ${en ? 'report' : 'отчёт'}</title><style>body{font-family:system-ui,sans-serif;margin:2rem}table{border-collapse:collapse;margin-bottom:1.5rem}td,th{border:1px solid #ccc;padding:.3rem .6rem;text-align:left}h2{font-size:1rem}</style></head>
<body><h1>SA-Kit — ${en ? 'report' : 'отчёт'}</h1>
<p>errors=${s.errors} warnings=${s.warnings} infos=${s.infos} score=${s.score} exit=${report.exitCode}</p>
${metrics ? `<table>${metrics}</table>` : ''}
${noticesHtml}
${files}
</body></html>`;
}

/** Компактный SVG-бейдж с процентом score (F-14.2). */
export function formatBadge(report: Report): string {
  const score = report.summary.score;
  const color =
    score >= 90 ? '#4c1' : score >= 70 ? '#dfb317' : score >= 50 ? '#fe7d37' : '#e05d44';
  const label = 'sa-kit score';
  const value = String(score);
  const labelW = label.length * 6 + 10;
  const valueW = value.length * 6 + 10;
  const total = labelW + valueW;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${total}" height="20" role="img" aria-label="${label}: ${value}"><rect width="${labelW}" height="20" fill="#555"/><rect x="${labelW}" width="${valueW}" height="20" fill="${color}"/><text x="${labelW / 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">${label}</text><text x="${labelW + valueW / 2}" y="14" fill="#fff" font-family="Verdana,sans-serif" font-size="11" text-anchor="middle">${value}</text></svg>`;
}

// csvCell вынесен в core/csv (P2-101): единый эскейпинг reporter и tracer.

/** CSV-диагностики для spreadsheet-обработки (F-13.1). */
export function formatCsv(report: Report, locale: 'ru' | 'en' = 'ru'): string {
  const lines = ['path,line,column,severity,ruleId,message'];
  for (const f of report.files) {
    for (const d of f.diagnostics) {
      lines.push(
        [
          csvCell(f.path),
          d.range.start.line,
          d.range.start.column,
          d.severity,
          d.ruleId,
          csvCell(translateMessage(d.message, locale)),
        ].join(','),
      );
    }
  }
  // P2-92: notices — строки с пустым путём (info), чтобы spreadsheet-потребитель их видел.
  for (const n of localizedNotices(report, locale)) {
    lines.push(['', '', '', 'info', csvCell(n.ruleId ?? n.code), csvCell(n.message)].join(','));
  }
  return lines.join('\n');
}

export function formatReport(report: Report, format: ReportFormat, config?: SaKitConfig): string {
  switch (format) {
    case 'json': {
      // F-19.2: при locale=en сообщения переведены и в JSON-выводе.
      if ((config?.locale ?? 'ru') !== 'en') return JSON.stringify(report, null, 2);
      const localized = {
        ...report,
        notice: report.notice ? translateMessage(report.notice, 'en') : undefined,
        ...(report.notices
          ? {
              notices: report.notices.map((n) => ({
                ...n,
                message: translateMessage(n.message, 'en'),
              })),
            }
          : {}),
        files: report.files.map((f) => ({
          ...f,
          diagnostics: f.diagnostics.map((d) => ({
            ...d,
            message: translateMessage(d.message, 'en'),
          })),
        })),
      };
      return JSON.stringify(localized, null, 2);
    }
    case 'sarif':
      return JSON.stringify(formatSarif(report, config), null, 2);
    case 'html':
      return formatHtml(report, config?.locale ?? 'ru');
    case 'badge':
      return formatBadge(report);
    case 'csv':
      return formatCsv(report, config?.locale ?? 'ru');
    case 'gitlab-codequality':
    case 'codeclimate':
    case 'sonar': {
      const locale = config?.locale ?? 'ru';
      return formatCiReport(report, format, (m) => translateMessage(m, locale));
    }
    default:
      return formatText(report, config?.locale ?? 'ru');
  }
}
