import { DEFAULT_CONFIG, parseDocument, runStructural } from '../../src/core/index.js';

// P2-83: SA-STR-015 при ids.pathConvention принимает расширение исходного файла
// (.md/.adoc); в сообщении об ошибке — ожидаемое имя с тем же расширением.

function config() {
  const c = structuredClone(DEFAULT_CONFIG);
  c.ids.pathConvention = true;
  return c;
}

const ADOC = `---
id: US-001
type: user-story
title: Выбор слота
status: draft
---

= Выбор слота

Как пользователь, я хочу выбирать слот, чтобы планировать день.

== Критерии приёмки

- AC1: Слот виден.

== Негативный сценарий

Ошибка ввода.
`;

const MD = `---
id: FR-001
type: prd
title: Требование
status: draft
---

# Требование

Система должна работать за 2 секунды.

## Критерии приёмки

- AC1: Работает за 2 секунды.

## Негативный сценарий

Ошибка ввода.
`;

function pathConventionDiags(path: string, source: string): string[] {
  const report = runStructural([{ path, source }], config());
  return (report.files[0]?.diagnostics ?? [])
    .filter((d) => d.ruleId === 'SA-STR-015')
    .map((d) => d.message);
}

describe('SA-STR-015 pathConvention и расширения (P2-83)', () => {
  it('US-001.adoc и FR-001.md проходят без SA-STR-015', () => {
    expect(parseDocument('US-001.adoc', ADOC).frontmatter?.id).toBe('US-001');
    expect(pathConventionDiags('US-001.adoc', ADOC)).toEqual([]);
    expect(pathConventionDiags('FR-001.md', MD)).toEqual([]);
  });

  it('неверное имя/расширение — error с ожидаемым именем того же расширения', () => {
    const adocWrongId = pathConventionDiags('US-002.adoc', ADOC);
    expect(adocWrongId).toHaveLength(1);
    expect(adocWrongId[0]).toContain('US-001.adoc');

    const wrongExt = pathConventionDiags('FR-001.txt', MD);
    expect(wrongExt).toHaveLength(1);
    expect(wrongExt[0]).toContain('FR-001.md');
  });
});
