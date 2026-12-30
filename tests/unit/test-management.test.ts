import {
  buildAllureTestOpsExport,
  buildTestItExport,
  buildTestManagementExport,
  parseDocument,
} from '../../src/core/index.js';

describe('F-54.2: экспорт тест-кейсов в TestIT и Allure TestOps', () => {
  const docs = [
    parseDocument(
      'us.md',
      `---\nid: US-001\ntype: user-story\ntitle: Вход\nstatus: draft\n---\n\n# Вход\n\nКак пользователь, я хочу вход, чтобы видеть заказы.\n\n## Критерии приёмки\n\n- AC1: Отвечает за 2 с.\n- AC2: Блокирует после 3 попыток.\n\n## Негативный сценарий\n\nОшибка.\n`,
    ),
  ];

  it('TestIT: projectId и testcases с externalId по AC', () => {
    const out = buildTestItExport(docs, { projectId: 'PRJ' });
    expect(out.projectId).toBe('PRJ');
    expect(out.testcases).toHaveLength(2);
    expect(out.testcases[0]).toMatchObject({ externalId: 'US-001.AC1' });
    expect(
      JSON.parse(buildTestManagementExport(docs, { target: 'testit' })).testcases,
    ).toHaveLength(2);
  });

  it('Allure TestOps: projectId/suiteId и testcases', () => {
    const out = buildAllureTestOpsExport(docs, { projectId: 'P1', suiteId: 'S1' });
    expect(out.projectId).toBe('P1');
    expect(out.suiteId).toBe('S1');
    expect(out.testcases).toHaveLength(2);
    expect(out.testcases[1]?.externalId).toBe('US-001.AC2');
  });
});
