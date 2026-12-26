import { BASE_ID_RE, HEADING_ID_RE, ID_TOKEN_REGEX } from '../../src/core/ids/index.js';

describe('единые ID-регулярки (P2-7)', () => {
  it('BASE_ID_RE: полные ID требований и TC, отклонения отклоняются', () => {
    expect(BASE_ID_RE.test('US-001')).toBe(true);
    expect(BASE_ID_RE.test('UC-OP-01')).toBe(true);
    expect(BASE_ID_RE.test('NFR-02')).toBe(true);
    expect(BASE_ID_RE.test('TC-001')).toBe(true);
    expect(BASE_ID_RE.test('US-1')).toBe(false);
    expect(BASE_ID_RE.test('XX-001')).toBe(false);
    expect(BASE_ID_RE.test('US-001.AC1')).toBe(false);
  });

  it('HEADING_ID_RE: заголовки требований без TC (политика P2-7.2)', () => {
    expect(HEADING_ID_RE.test('FR-01 — Слоты')).toBe(true);
    expect(HEADING_ID_RE.test('US-001: Title')).toBe(true);
    expect(HEADING_ID_RE.test('TC-001 — Тест')).toBe(false);
    expect(HEADING_ID_RE.test('Просто заголовок')).toBe(false);
  });

  it('ID_TOKEN_REGEX находит токены с TC и .AC-суффиксом в тексте', () => {
    const text = 'См. TC-001 и US-001.AC2';
    const found = [...text.matchAll(ID_TOKEN_REGEX)].map((m) => m[0]);
    expect(found).toEqual(['TC-001', 'US-001.AC2']);
  });
});
