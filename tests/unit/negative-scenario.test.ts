import { DEFAULT_CONFIG, runStructural } from '../../src/core/index.js';

// P2-84: SA-STR-009 — гранично-осведомлённый матч стемов и минимальный
// сценарный контекст (заголовок или предложение с условием/обработкой).

function has009(body: string): boolean {
  const source = `---\nid: FR-001\ntype: prd\ntitle: T\nstatus: draft\n---\n\n# T\n\n${body}\n\n## Критерии приёмки\n\n- AC1: Работает за 2 секунды.\n`;
  const report = runStructural([{ path: 't.md', source }], structuredClone(DEFAULT_CONFIG));
  return (report.files[0]?.diagnostics ?? []).some((d) => d.ruleId === 'SA-STR-009');
}

describe('SA-STR-009 негативный сценарий (P2-84)', () => {
  it('подстрока terror/inner не засчитывается как error', () => {
    expect(has009('Территория terror описана в прозе.')).toBe(true);
    expect(has009('The terror of failure is a theme.')).toBe(true);
  });

  it('сбор/сборка не засчитываются как сбой', () => {
    expect(has009('Сбор данных выполняется автоматически.')).toBe(true);
    expect(has009('Сборка проекта запускается по расписанию.')).toBe(true);
  });

  it('заголовок о негативном сценарии или ошибках засчитывается', () => {
    expect(has009('## Негативный сценарий\n\nОшибка ввода.')).toBe(false);
    expect(has009('## Error handling\n\nText.')).toBe(false);
  });

  it('предложение об обработке при ошибке без заголовка засчитывается', () => {
    expect(has009('При пустом пароле система показывает ошибку и не отправляет запрос.')).toBe(
      false,
    );
    expect(has009('Returns HTTP 400 error when input is invalid.')).toBe(false);
    expect(has009('При сбое система перезапускается автоматически.')).toBe(false);
  });

  it('случайное упоминание без сценарного контекста не засчитывается', () => {
    expect(has009('Слово «ошибка» встречается в этом абзаце без описания поведения.')).toBe(true);
    expect(has009('The word error appears in this sentence for no scenario reason.')).toBe(true);
  });
});
