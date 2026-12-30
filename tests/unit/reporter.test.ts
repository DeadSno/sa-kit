import {
  DEFAULT_CONFIG,
  formatCsv,
  formatHtml,
  formatReport,
  formatSarif,
  formatText,
  RULES_DOC_BASE,
  runStructural,
  translateMessage,
} from '../../src/core/index.js';
import type { Report } from '../../src/core/types/index.js';

describe('formatSarif', () => {
  it('включает fixes из suggestion семантической диагностики', () => {
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: 'US-001',
          score: 97,
          diagnostics: [
            {
              ruleId: 'SA-SEM-003',
              severity: 'warn',
              message: 'Неизмеримо',
              range: { start: { line: 3, column: 10 }, end: { line: 3, column: 25 } },
              source: 'semantic',
              suggestion: 'отвечать за p95 < 300 мс',
            },
          ],
        },
      ],
      summary: { errors: 0, warnings: 1, infos: 0, score: 97 },
      exitCode: 0,
    };
    const sarif = formatSarif(report) as {
      runs: { results: Record<string, unknown>[] }[];
    };
    const result = sarif.runs[0]?.results[0] ?? {};
    const fixes = result.fixes as {
      artifactChanges: { replacements: { insertedContent: { text: string } }[] }[];
    }[];
    expect(fixes?.[0]?.artifactChanges[0]?.replacements[0]?.insertedContent.text).toBe(
      'отвечать за p95 < 300 мс',
    );
  });

  it('P1-8: полный реестр правил, чистый URI без фрагмента и partialFingerprints', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-001',
        title: 'Запрет',
        kind: 'pattern',
        pattern: 'TODO',
        message: 'Нельзя',
        severity: 'warn',
      },
    ];
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'fr.md#FR-01',
          id: 'FR-01',
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-006',
              severity: 'warn',
              message: 'Слово-туман «быстро»',
              range: { start: { line: 3, column: 1 }, end: { line: 3, column: 10 } },
              source: 'structural',
            },
            {
              ruleId: 'SA-CUS-001',
              severity: 'warn',
              message: 'Нельзя',
              range: { start: { line: 4, column: 1 }, end: { line: 4, column: 10 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 0, warnings: 2, infos: 0, score: 90 },
      exitCode: 0,
    };
    const sarif = formatSarif(report, config) as {
      runs: {
        tool: { driver: { rules: { id: string }[] } };
        results: { partialFingerprints: Record<string, string>; locations: unknown[] }[];
      }[];
    };
    const ruleIds = sarif.runs[0]?.tool.driver.rules.map((r) => r.id) ?? [];
    expect(ruleIds).toContain('SA-STR-006');
    expect(ruleIds).toContain('SA-SEM-003');
    expect(ruleIds).toContain('SA-CUS-001');
    const results = sarif.runs[0]?.results ?? [];
    expect(results[0]?.partialFingerprints['sa-kit/v2']).toHaveLength(64);
    expect(results[0]?.partialFingerprints['sa-kit/v2']).not.toBe(
      results[1]?.partialFingerprints['sa-kit/v2'],
    );
    const loc = results[0]?.locations[0] as {
      physicalLocation: { artifactLocation: { uri: string } };
    };
    expect(loc.physicalLocation.artifactLocation.uri).toBe('fr.md');
  });

  it('F-19.2/19.3: locale en переводит сообщения, ru по умолчанию не меняется', () => {
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: null,
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-001',
              severity: 'error',
              message: 'Нет идентификатора: заполните поле "id" во frontmatter, например US-042',
              range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 1, warnings: 0, infos: 0, score: 90 },
      exitCode: 1,
    };
    const en = formatText(report, 'en');
    const ru = formatText(report, 'ru');
    expect(en).toContain('Missing identifier');
    expect(en).toContain('Total:');
    expect(ru).toContain('Нет идентификатора');
    expect(ru).toContain('Итого:');
  });
});

describe('P2-126.2: per-rule helpUri в SARIF', () => {
  it('встроенные правила ведут на якорь docs/RULES.md, кастомные — на README', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.customRules = [
      {
        id: 'SA-CUS-001',
        title: 'Запрет',
        kind: 'pattern',
        pattern: 'TODO',
        message: 'Нельзя',
        severity: 'warn',
      },
    ];
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: 'US-001',
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-021',
              severity: 'warn',
              message: 'AC без измеримого критерия',
              range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
              source: 'structural',
            },
            {
              ruleId: 'SA-CUS-001',
              severity: 'warn',
              message: 'Нельзя',
              range: { start: { line: 2, column: 1 }, end: { line: 2, column: 1 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 0, warnings: 2, infos: 0, score: 90 },
      exitCode: 0,
    };
    const sarif = formatSarif(report, config) as {
      runs: { tool: { driver: { rules: { id: string; helpUri: string }[] } } }[];
    };
    const rules = sarif.runs[0]?.tool.driver.rules ?? [];
    expect(rules.length).toBeGreaterThan(50);
    for (const r of rules) {
      expect(r.helpUri, r.id).toBe(
        r.id.startsWith('SA-CUS-')
          ? 'https://github.com/DeadSno/sa-kit#readme'
          : `${RULES_DOC_BASE}#${r.id.toLowerCase()}`,
      );
    }
  });
});

describe('F-19.2a: каталог EN-сообщений без кириллицы', () => {
  it('все шаблоны сообщений правил переводятся без русских фрагментов', () => {
    const messages = [
      'Нет идентификатора: заполните поле "id" во frontmatter, например US-042',
      'ID "US-1" не соответствует формату для типа "prd": ожидается ^FR-\\d+$',
      'Дубликат ID US-001 в воркспейсе',
      'Не заполнено обязательное поле frontmatter "title"',
      'Не найдена часть триады истории: «Как …, я хочу …» и «чтобы …» (ценность)',
      'Слово-туман "fast": замените измеримым критерием',
      'Нет заголовка критериев приёмки (например "Критерии приёмки")',
      'В критериях приёмки нет пунктов списка: добавьте проверяемые пункты AC1, AC2, …',
      'Не описан негативный сценарий: что происходит при ошибке или недопустимом вводе',
      'Ссылка на отсутствующее требование US-999',
      'Тип связи implements не соответствует для US-001: FR → US (ожидается FR|UC)',
      'Локальный файл по ссылке не найден: missing.md',
      'Незавершённая часть документа: маркер TODO',
      'Frontmatter: YAML frontmatter не парсится: bad yaml',
      'Frontmatter: Поле frontmatter "id" должно быть строкой',
      'Неизвестный ID правила в lint.disable: SA-STR-999',
      'Нет заголовка # уровня 1 с названием документа',
      'Имя файла "a.md" не соответствует ID: ожидается US-001.md',
      'Неизвестный тип "foo": ожидается один из user-story, use-case, prd, nfr',
      'Конструкция «и/или» двусмысленна: разведите случаи или укажите точное условие',
      'Местоимение «It» в начале предложения: назовите сущность явно',
      'Пассивная конструкция «will be provided»: укажите деятеля и действие («Система должна …»)',
      'Отсылка без конкретной цели: укажите раздел, документ или требование',
      'AC без измеримого критерия (нужны число с единицей или пороговое сравнение): «- AC1: quick»',
      'Слабая модальность «may» в нормативном тексте: для требований нужен «должен/must» (RFC 2119)',
      'Неизвестный статус "weird": ожидается один из draft, approved',
      'Статус superseded без поля supersedes: укажите заменяющий документ',
      'Поле supersedes ссылается на отсутствующее требование US-999',
      'Цикл в цепочке supersedes: US-001 → US-001',
      'Нормативное предложение вне шаблона EARS: используйте «Когда/Если … система должна …», «Пока …», «Там, где …» или безусловное «Система должна …»: «The user should log in»',
      'EARS: в одном предложении одновременно WHEN и IF — оставьте один шаблон: «When X and if Y»',
      'Нормативное предложение без модальности: укажите «должен/shall/must» — «The system stores data»',
      'AC без TC: требование US-001 не покрыто тестами (sa-kit trace)',
      'Возможный дубликат требования US-002 (сходство 93%): сведите в одно или разведите формулировки',
      'Возможные дубликаты требований: ещё 3 совпадений с сходством ≥85% (показаны первые 5)',
      // P2-91: шаблоны, ранее полностью остававшиеся по-русски при locale=en.
      'Реестр (risk): не указан владелец (поле owner)',
      'Реестр (risk, строка 4): не указан владелец',
      'Реестр (risk, строка 4): в таблице нет колонки владельца',
      'Реестр (risk): срок due=2020-01-01 просрочен при незакрытом статусе',
      'Реестр (risk, строка 7): due должен быть датой ГГГГ-ММ-ДД, получено «tomorrow»',
      'Реестр (adr, строка 9): строка без связи с требованиями',
      'Диаграмма Mermaid: первая строка не задаёт тип диаграммы',
      'Диаграмма Mermaid: небаланс «[…]» (2 открывающих, 1 закрывающих)',
      'Диаграмма Mermaid: непарная двойная кавычка',
      'Диаграмма Mermaid: ID FR-99 не объявлен в воркспейсе',
      'Термин-документ: не указано поле term',
      'Термин «Payment»: не задано определение (поле definition или текст)',
      'Термин «Payment»: связь broader ссылается на неопределённый термин «Order»',
      'Термин «Payment»: цикл отношений broader/narrower/part-of',
      'Диаграмма PlantUML: непарные маркеры @start…/@end… (2 открывающих, 1 закрывающих)',
      'Диаграмма Graphviz: первая строка должна объявлять digraph/graph',
      'BPMN: не найден элемент process',
      'BPMN: дублирующийся id «flow1»',
      'Сценарий «Login» неполный: нет When/Когда и Then/Тогда',
      'Сценарий «без названия» неполный: нет When/Когда и Then/Тогда',
      'Сценарий «Payment» не покрывает аспекты: границы, авторизация, конкурентность',
      'Use-case без альтернативного потока или исключений: опишите ветвления, ошибки и отказные сценарии',
    ];
    for (const m of messages) {
      const en = translateMessage(m, 'en');
      expect(en, `не переведено: ${m}`).not.toMatch(/[А-Яа-яЁё]/);
    }
  });

  // P2-134.1: шаблоны разложены по корзинам первого слова — каждая группа должна находить свой шаблон.
  it('P2-134.1: корзины по первому слову находят шаблоны всех групп', () => {
    const messages = [
      'Frontmatter должен быть объектом YAML',
      'Frontmatter: Frontmatter должен быть объектом YAML',
      'Поле frontmatter "id" должно быть строкой',
      'Диаграмма состояний: состояние S1 недостижимо (нет пути от [*])',
      'Диаграмма Mermaid: первая строка не задаёт тип диаграммы',
      'Диаграмма PlantUML: нет маркеров @startuml/@enduml',
      'Диаграмма Graphviz: первая строка должна объявлять digraph/graph',
      'BPMN: в процессе нет endEvent',
      'ER: дублируется объявление сущности User',
      'DFD: поток без подписи',
      'UML: сообщение без подписи',
      'UML class: незакрытый блок класса User',
      'NFR: неизвестный атрибут «foo» (ожидается metric, measurement)',
      'Таблица решений: нет строк данных',
      'Модель данных: диаграмма объявляет сущность «X», которой нет в dataModel.entities',
      'Доменный профиль «bank» требует валидации организации: проверки не являются сертификацией',
      'бюджет семантики: исчерпан бюджет времени (вызовов: 3); пропущено без семантики: 2',
      'Пропущено файлов по лимиту размера 10 байт: big.md',
      'Показаны первые 1 из 2 вхождений: остальные скрыты лимитом thresholds.maxDiagnosticsPerRule',
      'Инварианты данных пусты: заполните invariants',
      'Инвариант данных пуст: укажите проверяемое условие',
      'Запрещённый термин «x» использован в диаграмме (предпочитается «y»)',
      'Составное требование: несколько модальностей («должен/shall/must») в одном предложении — разделите на отдельные требования: «The system must do X»',
      'Термин-документ: не указано поле term',
      'Значение с единицей без допуска или границы: укажите ±, диапазон или пороговое сравнение — «5 s»',
      'Лишний инфинитив «to be»: замените прямым глаголом действия',
      'Отрицательная формулировка «shall not»: сформулируйте положительно с измеримой границей',
      'Неопределённый временной срок «ASAP»: укажите измеримый срок (например «в течение 2 с»)',
      'Противоречие статуса с документом US-001:3: «approved» — approved vs draft',
      'Сценарий без обязательной ветки: нет негативной ветки — назовите основной/успешный и негативный/альтернативный сценарии отдельными разделами',
    ];
    for (const m of messages) {
      const en = translateMessage(m, 'en');
      expect(en, `не переведено: ${m}`).not.toMatch(/[А-Яа-яЁё]/);
      expect(en, `должно отличаться: ${m}`).not.toBe(m);
    }
  });

  // P2-134.1: сообщения без кириллицы идут по быстрому пути; единичное вложение фраз сохранено.
  it('P2-134.1: быстрый путь без кириллицы и вложенные фразы', () => {
    const latin = 'Frontmatter: plain latin message';
    expect(translateMessage(latin, 'en')).toBe(latin);
    expect(translateMessage('Уже по-английски', 'ru')).toBe('Уже по-английски');
    expect(
      translateMessage('Нет заголовка критериев приёмки (например "Критерии приёмки")', 'en'),
    ).toBe('Missing acceptance criteria heading (e.g. "Acceptance Criteria")');
    expect(translateMessage('Дубликат ID US-001 в воркспейсе', 'en')).toBe(
      'Duplicate ID US-001 in workspace',
    );
  });

  it('locale en переводит сообщения и в JSON- и SARIF-выводах', () => {
    const config = structuredClone(DEFAULT_CONFIG);
    config.locale = 'en';
    const report: Report = {
      schemaVersion: 1,
      files: [
        {
          path: 'a.md',
          id: null,
          score: 90,
          diagnostics: [
            {
              ruleId: 'SA-STR-001',
              severity: 'error',
              message: 'Нет идентификатора: заполните поле "id" во frontmatter, например US-042',
              range: { start: { line: 1, column: 1 }, end: { line: 1, column: 1 } },
              source: 'structural',
            },
          ],
        },
      ],
      summary: { errors: 1, warnings: 0, infos: 0, score: 90 },
      exitCode: 1,
    };
    const json = formatReport(report, 'json', config);
    expect(json).not.toMatch(/[А-Яа-яЁё]/);
    const sarif = formatReport(report, 'sarif', config);
    expect(sarif).not.toMatch(/[А-Яа-яЁё]/);
  });
});

describe('formatCsv / formatHtml (P2-22)', () => {
  const reportWith = (message: string): Report => ({
    schemaVersion: 1,
    files: [
      {
        path: 'a.md',
        id: 'US-001',
        score: 97,
        diagnostics: [
          {
            ruleId: 'SA-CUS-001',
            severity: 'warn',
            message,
            range: { start: { line: 1, column: 1 }, end: { line: 1, column: 4 } },
            source: 'structural',
          },
        ],
      },
    ],
    summary: {
      errors: 0,
      warnings: 1,
      infos: 0,
      score: 97,
      metrics: {
        completeness: 100,
        clarity: 98,
        testability: 50,
        traceability: null,
        consistency: 100,
        ambiguityRate: 0,
        duplicateRate: 0,
        nfrCompleteness: null,
      },
    },
    exitCode: 0,
  });

  it('CSV: формульные ячейки нейтрализуются префиксом, \\r — в кавычках', () => {
    for (const dangerous of ['=2+5', '+cmd', '-cmd', '@SUM(A1)', '  =cmd', '\t=cmd']) {
      const csv = formatCsv(reportWith(dangerous));
      expect(csv).toContain(`,'${dangerous}`);
    }
    const withCr = formatCsv(reportWith('a\rb'));
    expect(withCr).toContain('"a\rb"');
    expect(formatCsv(reportWith('обычное сообщение'))).toContain(',обычное сообщение');
  });

  it('P2-40/P2-133: notice уровня прогона переводится при locale=en, удалённый dedup-notice — нет', () => {
    const dedupNotice =
      'Проверка дубликатов SA-STR-025 отключена: в индексе 501 документов, лимит thresholds.dedupMaxDocs=500';
    const report: Report = {
      schemaVersion: 1,
      notice:
        'Доменный профиль «bank» требует валидации организации: проверки не являются сертификацией',
      files: [],
      summary: { errors: 0, warnings: 0, infos: 0, score: 100 },
      exitCode: 0,
    };
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.locale = 'en';
    const json = formatReport(report, 'json', cfg);
    expect((JSON.parse(json) as Report).notice).toBe(
      'Domain profile "bank" requires organization validation: these checks are not certification',
    );
    expect(json).not.toMatch(/[А-Яа-яЁё]/);
    expect(
      translateMessage(
        'бюджет семантики: исчерпан бюджет времени (вызовов: 3); пропущено без семантики: 2',
        'en',
      ),
    ).toBe('Semantic budget: time budget exhausted (calls: 3); skipped without semantics: 2');
    // P2-133: мёртвый перевод удалённого notice об отключении SA-STR-025 больше не применяется.
    expect(translateMessage(dedupNotice, 'en')).toBe(dedupNotice);
  });

  it('P2-92: notices и skippedLarge видны во всех форматах, а не только в JSON/stderr', () => {
    const domainNotice =
      'Доменный профиль «bank» требует валидации организации: проверки не являются сертификацией';
    const report: Report = {
      schemaVersion: 1,
      notice: domainNotice,
      notices: [
        { code: 'notice', message: domainNotice },
        {
          code: 'notice',
          message: 'Пропущено файлов по лимиту размера 512000 байт: big.md',
        },
      ],
      skippedLarge: [{ path: 'big.md', size: 600_000 }],
      files: [],
      summary: { errors: 0, warnings: 0, infos: 0, score: 100 },
      exitCode: 0,
    };
    expect(formatText(report, 'ru')).toContain('Уведомления:');
    expect(formatText(report, 'ru')).toContain('Доменный профиль «bank»');
    expect(formatText(report, 'ru')).toContain('Пропущено файлов по лимиту размера 512000 байт');
    expect(formatText(report, 'en')).toContain('Notices:');
    expect(formatText(report, 'en')).toContain('Domain profile "bank"');
    expect(formatText(report, 'en')).toContain('Files skipped over the size limit (512000 bytes)');
    expect(formatHtml(report, 'ru')).toContain('Доменный профиль «bank»');
    const sarif = JSON.stringify(formatSarif(report));
    expect(sarif).toContain('"notices"');
    expect(sarif).toContain('Доменный профиль «bank»');
    const csv = formatCsv(report, 'ru');
    expect(csv).toContain(',,,info,notice,');
    expect(csv).toContain('Пропущено файлов по лимиту размера 512000 байт');
    const json = JSON.parse(formatReport(report, 'json')) as Report;
    expect(json.skippedLarge).toEqual([{ path: 'big.md', size: 600_000 }]);
    expect(json.notices).toHaveLength(2);
  });

  it('P2-87: cap-диагностика и notice diagnostics-truncated переводятся при locale=en во всех форматах', () => {
    const cfg = structuredClone(DEFAULT_CONFIG);
    cfg.locale = 'en';
    cfg.thresholds.maxDiagnosticsPerRule = 2;
    cfg.customRules = [
      {
        id: 'SA-CUS-001',
        title: 'TODO marker',
        kind: 'pattern',
        pattern: 'TODO',
        message: 'Hit',
        severity: 'warn',
      },
    ];
    const doc = `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\nTODO один.\n\nTODO два.\n\nTODO три.\n\nTODO четыре.\n\n## Критерии приёмки\n\n- AC1: Обработка занимает не более 2 секунд.\n\n## Негативный сценарий\n\nПри ошибке система возвращает код 400.\n`;
    const report = runStructural([{ path: 'a.md', source: doc }], cfg);
    const cap = report.files[0]?.diagnostics.find(
      (d) => d.ruleId === 'SA-CUS-001' && d.severity === 'info',
    );
    expect(cap?.message).toContain('Показаны первые 2 из 4 вхождений');
    expect(report.notices?.some((n) => n.code === 'diagnostics-truncated')).toBe(true);

    const enText = formatText(report, 'en');
    expect(enText).toContain('Showing the first 2 of 4 occurrences');
    expect(enText).not.toContain('Показаны первые');

    const json = JSON.parse(formatReport(report, 'json', cfg)) as {
      files: { diagnostics: { ruleId: string; severity: string; message: string }[] }[];
      notices?: { code: string; message: string }[];
    };
    const jsonCap = json.files[0]?.diagnostics.find(
      (d) => d.ruleId === 'SA-CUS-001' && d.severity === 'info',
    );
    expect(jsonCap?.message).toBe(
      'Showing the first 2 of 4 occurrences: the rest are hidden by thresholds.maxDiagnosticsPerRule',
    );
    expect(json.notices?.every((n) => !/[А-Яа-яЁё]/.test(n.message))).toBe(true);
    expect(json.notices?.some((n) => n.message.startsWith('Showing the first 2 of 4'))).toBe(true);

    const sarif = formatReport(report, 'sarif', cfg);
    expect(sarif).toContain('Showing the first 2 of 4 occurrences');
    expect(sarif).not.toContain('Показаны первые');

    const html = formatReport(report, 'html', cfg);
    expect(html).toContain('Showing the first 2 of 4 occurrences');
    expect(html).not.toContain('Показаны первые');

    const csv = formatReport(report, 'csv', cfg);
    expect(csv).toContain('Showing the first 2 of 4 occurrences');
    expect(csv).not.toContain('Показаны первые');
  });

  it('F-27.2: scoreBreakdown считается по правилам и печатается в text-отчёте', () => {
    const doc =
      '---\nid: US-001\ntype: user-story\ntitle: T\nstatus: draft\n---\n\n# T\n\nКак пользователь, я хочу действие, чтобы была польза.\n\nСистема работает быстро и удобно.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 секунды.\n\n## Негативный сценарий\n\nОшибка ввода.\n';
    const report = runStructural([{ path: 'a.md', source: doc }], structuredClone(DEFAULT_CONFIG));
    expect(report.summary.scoreBreakdown?.byRule).toEqual([
      { ruleId: 'SA-STR-006', penalty: 6, errors: 0, warnings: 2, infos: 0 },
    ]);
    expect(formatText(report, 'ru')).toContain('Штраф по правилам: SA-STR-006=6');
    expect(formatText(report, 'en')).toContain('Penalty by rule: SA-STR-006=6');
  });

  it('HTML: lang, заголовок и шапка по локали отчёта', () => {
    const en = formatHtml(reportWith('x'), 'en');
    expect(en).toContain('<html lang="en">');
    expect(en).toContain('<title>SA-Kit report</title>');
    expect(en).toContain('<th>Pos.</th>');
    expect(en).toContain('<th>Rule</th>');
    expect(en).toContain('<th>Message</th>');
    expect(en).toContain('<td>completeness</td>');
    expect(en).not.toContain('Поз.');
    expect(en).not.toContain('SA-Kit отчёт');

    const ru = formatHtml(reportWith('x'), 'ru');
    expect(ru).toContain('<html lang="ru">');
    expect(ru).toContain('<th>Поз.</th>');
    expect(ru).toContain('<th>Правило</th>');
    expect(ru).toContain('<td>Полнота</td>');
  });
});
