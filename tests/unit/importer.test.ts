import {
  DEFAULT_CONFIG,
  detectImportFormat,
  formatReqif,
  importDoorstop,
  importOpenApi,
  importReqif,
  importSphinxNeeds,
  importStrictDoc,
  parseDocument,
  parseReqif,
  runStructural,
} from '../../src/core/index.js';

const lintErrors = (docs: { file: string; content: string }[]): string[] => {
  const report = runStructural(
    docs.map((d) => ({ path: d.file, source: d.content })),
    structuredClone(DEFAULT_CONFIG),
  );
  return report.files.flatMap((f) =>
    f.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => `${f.path}:${d.ruleId}:${d.message}`),
  );
};

describe('F-22: импорт Doorstop / StrictDoc / sphinx-needs', () => {
  it('Doorstop: items YAML → markdown с UID, связями и без ошибок линта', () => {
    const docs = importDoorstop([
      {
        path: 'reqs/REQ-001.yml',
        content: [
          'active: true',
          'derived: false',
          'header: Авторизация пользователя',
          'uid: REQ-001',
          'type: requirement',
          'links:',
          '  - REQ-002',
          'text: |',
          '  Система должна проверять пароль пользователя за 2 секунды.',
        ].join('\n'),
      },
      {
        path: 'reqs/REQ-002.yml',
        content: [
          'active: true',
          'uid: REQ-002',
          'type: requirement',
          'text: |',
          '  Журнал входов должен храниться 30 дней.',
        ].join('\n'),
      },
    ]);
    expect(docs.map((d) => d.file)).toEqual(['FR-001.md', 'FR-002.md']);
    expect(docs[0]?.content).toContain('Исходный UID: REQ-001');
    expect(docs[0]?.content).toContain('Связанные требования: FR-002');
    expect(docs[0]?.content).toContain('id: FR-001');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('StrictDoc: [REQUIREMENT] с STATEMENT/RATIONALE/FREEFORM_TEXT', () => {
    const sdoc = [
      '[DOCUMENT]',
      'TITLE: Требования',
      '',
      '[REQUIREMENT]',
      'UID: SD-77',
      'TITLE: Проверка пароля',
      'STATEMENT: |',
      '  Система должна проверять пароль за 2 секунды.',
      'RATIONALE: |',
      '  Безопасность учётной записи.',
      'FREEFORM_TEXT: |',
      '  Дополнительный контекст.',
      '',
      '[REQUIREMENT]',
      'UID: US-042',
      'TITLE: История',
      'STATEMENT: |',
      '  Как пользователь, я хочу видеть отчёты, чтобы планировать работу.',
    ].join('\n');
    const docs = importStrictDoc(sdoc);
    expect(docs).toHaveLength(2);
    expect(docs[0]?.file).toBe('FR-077.md');
    expect(docs[0]?.content).toContain('Обоснование: Безопасность учётной записи.');
    expect(docs[1]?.file).toBe('US-042.md');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('sphinx-needs: needs.json с id/type/status/links', () => {
    const json = {
      current_version: '1.0',
      versions: {
        '1.0': {
          needs: {
            'REQ-A': {
              id: 'REQ-A',
              title: 'Вход по паролю',
              description: 'Система должна проверять пароль за 2 секунды.',
              type: 'requirement',
              status: 'approved',
            },
            'US-10': {
              id: 'US-10',
              title: 'Отчёт',
              description: 'Как пользователь, я хочу видеть отчёт, чтобы планировать работу.',
              type: 'story',
              links: ['REQ-A'],
            },
          },
        },
      },
    };
    const docs = importSphinxNeeds(json);
    expect(docs).toHaveLength(2);
    expect(docs[1]?.content).toContain('Связанные требования: FR-001');
    expect(docs[0]?.content).toContain('status: approved');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('F-22.3: минимальные фикстуры форматов импортируются и проходят lint без ошибок', async () => {
    const { readFileSync, readdirSync } = await import('node:fs');
    const { join } = await import('node:path');
    const dir = join(process.cwd(), 'tests', 'fixtures', 'import');
    const doorFiles = readdirSync(join(dir, 'doorstop'))
      .filter((f) => f.endsWith('.yml') && f !== 'doorstop.yml')
      .map((f) => ({ path: f, content: readFileSync(join(dir, 'doorstop', f), 'utf8') }));
    const doorDocs = importDoorstop(doorFiles);
    const sdocDocs = importStrictDoc(readFileSync(join(dir, 'requirement.sdoc'), 'utf8'));
    const needsDocs = importSphinxNeeds(JSON.parse(readFileSync(join(dir, 'needs.json'), 'utf8')));
    expect(doorDocs.length).toBeGreaterThan(0);
    expect(sdocDocs.length).toBeGreaterThan(0);
    expect(needsDocs.length).toBeGreaterThan(0);
    expect(lintErrors([...doorDocs, ...sdocDocs, ...needsDocs])).toEqual([]);
  });

  it('F-29: ReqIF → markdown с нормализацией ID, сохранением UID и без ошибок линта', () => {
    const docs = importReqif([
      {
        id: 'EXT-001',
        title: 'Заголовок из DOORS',
        type: '',
        status: 'Принято',
        description: 'Чужое описание & детали',
      },
      {
        id: 'US-042',
        title: 'История входа',
        type: 'user-story',
        status: 'approved',
        description: 'Как пользователь, я хочу вход, чтобы видеть заказы.',
      },
    ]);
    expect(docs).toHaveLength(2);
    expect(docs[0]?.file).toBe('FR-001.md');
    expect(docs[0]?.content).toContain('Исходный UID: EXT-001');
    expect(docs[0]?.content).toContain('status: draft');
    expect(docs[1]?.file).toBe('US-042.md');
    expect(docs[1]?.content).toContain('status: approved');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('F-29: round-trip formatReqif → parseReqif → importReqif сохраняет ID', () => {
    const doc = parseDocument(
      'fr.md',
      '---\nid: FR-01\ntype: prd\ntitle: Отчёт\nstatus: approved\n---\n\n# Отчёт\n\nСистема должна показывать отчёт.\n\n## Критерии приёмки\n\n- AC1: за 2 секунды\n',
    );
    const back = importReqif(parseReqif(formatReqif([doc])));
    expect(back).toHaveLength(1);
    expect(back[0]?.file).toBe('FR-01.md');
    expect(back[0]?.content).toContain('title: "Отчёт"');
    expect(lintErrors(back)).toEqual([]);
  });

  it('detectImportFormat: автоопределение по расширению и имени', () => {
    expect(detectImportFormat('spec')).toBe('openapi');
    expect(detectImportFormat('reqs', true)).toBe('doorstop');
    expect(detectImportFormat('docs/req.sdoc')).toBe('strictdoc');
    expect(detectImportFormat('build/needs.json')).toBe('sphinx-needs');
    expect(detectImportFormat('.doorstop.yml')).toBe('doorstop');
    expect(detectImportFormat('openapi.yaml')).toBe('openapi');
    expect(detectImportFormat('requirements.reqif')).toBe('reqif');
    expect(detectImportFormat('export.xml')).toBe('reqif');
  });

  it('P2-52.1: OpenAPI summary true/[x]/null/123/двоеточие/решётка — строковый YAML title', () => {
    const summaries = [
      'true',
      '[Create] user',
      'null',
      '123',
      'a: b',
      'with # hash',
      'Обычный заголовок',
    ];
    const paths: Record<string, unknown> = {};
    summaries.forEach((summary, i) => {
      paths[`/items${i}`] = {
        post: {
          summary,
          responses: { '201': { description: 'Создан' }, '400': { description: 'Ошибка' } },
        },
      };
    });
    const docs = importOpenApi({ openapi: '3.0.0', paths });
    expect(docs).toHaveLength(summaries.length);
    docs.forEach((doc, i) => {
      const parsed = parseDocument(doc.file, doc.content);
      expect(parsed.frontmatter?.title, doc.file).toBe(summaries[i]);
    });
    expect(docs[0]?.content).toContain('title: "true"');
    expect(docs[3]?.content).toContain('title: "123"');
    expect(lintErrors(docs)).toEqual([]);
  });

  it('P2-52.2: статусы Doorstop/Sphinx/StrictDoc нормализуются, неизвестный — draft с provenance', () => {
    const door = importDoorstop([
      {
        path: 'reqs/REQ-009.yml',
        content: [
          'uid: REQ-009',
          'type: requirement',
          'status: implemented',
          'text: Система должна работать.',
        ].join('\n'),
      },
    ]);
    expect(door[0]?.content).toContain('status: approved');
    expect(door[0]?.content).toContain('Исходный статус: implemented');

    const sphinx = importSphinxNeeds({
      needs: {
        'REQ-B': {
          id: 'REQ-B',
          title: 'Вход',
          description: 'Система должна проверять пароль.',
          type: 'requirement',
          status: 'In Progress',
        },
      },
    });
    expect(sphinx[0]?.content).toContain('status: in-review');

    const strict = importStrictDoc(
      [
        '[REQUIREMENT]',
        'UID: SD-9',
        'TITLE: Проверка',
        'STATUS: Implemented',
        'STATEMENT: Система должна проверять пароль.',
      ].join('\n'),
    );
    expect(strict[0]?.content).toContain('status: approved');

    const unknown = importSphinxNeeds({
      needs: {
        'REQ-C': {
          id: 'REQ-C',
          title: 'Странный',
          description: 'Система должна что-то делать.',
          type: 'requirement',
          status: 'weird-sphinx-status',
        },
      },
    });
    expect(unknown[0]?.content).toContain('status: draft');
    expect(unknown[0]?.content).toContain('Исходный статус: weird-sphinx-status');

    for (const docs of [door, sphinx, strict, unknown]) {
      const report = runStructural(
        docs.map((d) => ({ path: d.file, source: d.content })),
        structuredClone(DEFAULT_CONFIG),
      );
      const s023 = report.files
        .flatMap((f) => f.diagnostics)
        .filter((d) => d.ruleId === 'SA-STR-023');
      expect(s023).toEqual([]);
    }
  });
});
