import { cliTranslate } from '../../src/cli/i18n.js';

describe('F-19.2: EN-каталог CLI-строк', () => {
  const samples = [
    'Проверить требования структурно (+ опционально семантически)',
    'файлы, каталоги или glob-паттерны (по умолчанию — include из конфига)',
    'учитывать markdown тест-кейсы (TC-разделы) как источники трасс',
    'Импортировать требования: openapi|doorstop|strictdoc|sphinx-needs|reqif|docx|xlsx|pdf|html|rst|org|typ|rtf|odt|obsidian (формат определяется по --format или расширению)',
    'каталог назначения (по умолчанию spec, для --target — по фреймворку)',
    'sa-kit: --fix изменил файлов: 3',
    'sa-kit: предупреждение: файл превышает лимит 512000 байт и пропущен: big.md',
    'Неизвестный формат "x": ожидается text|json|sarif|html|badge|csv',
    'обратная связь покрытия: сверить XLSX/ReqIF трассировки с текущим отчётом (F-35.2)',
    'Отчёт пробелов NFR по атрибутам качества и структурированной схеме (text|json)',
    'Неизвестный формат "x": ожидается text|json',
    'метка версии для записи истории (тренды по версиям)',
    'путь к sa-kit.config.json (для сводки реестров)',
    'Проверить JSON-отчёт по декларативной политике гейта (F-37.2)',
    'Гейт НЕ пройден: нарушений 2',
    'Файл уже существует: a.md (используйте --force)',
    'Кэши',
    'parse=0 regex=0 idPatterns=0 domainProfiles=0 (кап 256)',
    'пробелы покрытия: без тестов, AC без TC, orphan-тесты, циклы связей (F-30.3)',
    'транзитивный impact изменения узла графа (F-30.3)',
    'матрица требование×тест (F-30.3)',
    'Неизвестный формат "x": ожидается html|json',
    'Неизвестный формат "x": ожидается text|json|csv|html|xlsx|reqif',
    'doctor: конфиг невалиден',
    // P2-98/P2-102/P2-103
    'sa-kit: Файл bad.reqif не похож на ReqIF: отсутствует корневой элемент REQ-IF',
    'sa-kit: Файл t.reqif: не разобран ни один SPEC-OBJECT — вероятно, битый или оборванный XML',
    'sa-kit: Файл bad.sdoc не похож на StrictDoc: нет блоков [DOCUMENT]/[REQUIREMENT] (или файл пуст)',
    'sa-kit: Файл needs.json не похож на sphinx-needs: ожидается объект с полями versions/needs (needs.json)',
    'sa-kit: Doorstop: в C:\\tmp\\docs не найдено YAML-файлов документов',
    'sa-kit: Неизвестный домен "x": ожидается bank, insurance',
    'sa-kit: ZIP: запись word/document.xml превысила лимит распакованных данных ZIP (max 33554432)',
    // P2-106
    '(default: "Новое правило")',
    '(default: "Нарушение правила: {match}")',
    '--preset <name>      пресет конвенций (zooticket|speckit|openspec|gost)',
    // F-61.1 / P2-115
    'Локальный репорт FP/FN в очередь разметки корпуса (без сети)',
    'FP/FN-кейс FPFN-20261229-001 записан локально в queue.jsonl: fp (ложных: 1, пропущенных: 0)',
    '% текста декодировано WinAnsi без ToUnicode или с промахами CMap (возможен mojibake); проверьте результат импорта',
    // F-83
    'Показать справку по правилу (описание, примеры, конфиг-ключ)',
    'sa-kit: Неизвестное правило "SA-STR-999": используйте sa-kit rules',
    // F-84.1
    'проверить только изменённые относительно merge-base файлы (по умолчанию main; F-84.1)',
    'sa-kit: --changed несовместим с явными путями файлов',
    'sa-kit: --changed требует git-репозиторий: текущий каталог не входит в git-работшее дерево',
    'sa-kit: изменений в файлах требований нет',
    // F-84.2
    'следить за изменениями файлов и перепроверять инкрементально (debounce, мс; по умолчанию 300; F-84.2)',
    'sa-kit: watch включён (debounce 200 мс, файлов: 3); Ctrl+C — выход',
  ];
  it('переводит команды/опции/ошибки без кириллицы, в том числе после переноса строки', () => {
    for (const s of samples) {
      const wrapped = s.replace(' ', '\n                            ');
      expect(cliTranslate(wrapped, 'en')).not.toMatch(/[А-Яа-яЁё]/);
    }
  });

  it('локаль ru не меняет текст', () => {
    expect(cliTranslate('Список правил', 'ru')).toBe('Список правил');
  });

  // P2-127.2: предкомпилированные regex переиспользуются между вызовами,
  // поэтому g-флаг не должен «залипать» в lastIndex и ломать повторный перевод.
  it('P2-127.2: повторные вызовы cliTranslate стабильны', () => {
    const input =
      'Неизвестный формат "x": ожидается text|json; ' +
      'Неизвестный формат "y": ожидается html|json';
    const once = cliTranslate(input, 'en');
    const twice = cliTranslate(input, 'en');
    expect(once).toBe(twice);
    expect(once).not.toMatch(/[А-Яа-яЁё]/);
    expect(once).toContain('Unknown format "x"');
    expect(once).toContain('Unknown format "y"');
    expect(cliTranslate(input, 'en')).toBe(once);
  });

  // P2-127.2: уже локализованный EN-вывод не прогоняется через 450 regex.
  it('P2-127.2: текст без кириллицы возвращается без изменений', () => {
    const en = 'spec/FR-001.md [FR-001] — score 73\n  warn SA-STR-006 Vague word';
    expect(cliTranslate(en, 'en')).toBe(en);
  });

  // P2-134.1: одиночный alternation-regex сохраняет whitespace-независимость,
  // хвостовой пробел фразы и порядок нескольких замен в одной строке.
  it('P2-134.1: объединённый matcher переводит несколько фраз и переносы', () => {
    expect(cliTranslate('Создан 2026-12-30', 'en')).toBe('Created 2026-12-30');
    expect(cliTranslate('Файл\n  a.md существует', 'en')).toContain('File a.md');
    expect(
      cliTranslate(
        'Неизвестный формат "x": ожидается text|json; Неизвестный формат "y": ожидается html|json',
        'en',
      ),
    ).toBe('Unknown format "x": expected text|json; Unknown format "y": expected html|json');
  });
});
