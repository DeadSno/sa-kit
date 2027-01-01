import { parseIsoDate, validityExclusion, validityWindowOf } from '../../src/core/index.js';

// F-76.3: effective dating — окно validFrom/validTo во frontmatter и срез на дату.

describe('F-76.3: parseIsoDate', () => {
  it('принимает корректные ГГГГ-ММ-ДД и отклоняет битые/несуществующие даты', () => {
    expect(parseIsoDate('2026-06-15')).toBe('2026-06-15');
    expect(parseIsoDate(' 2026-01-01 ')).toBe('2026-01-01');
    expect(parseIsoDate('2026-02-31')).toBeNull();
    expect(parseIsoDate('2025-02-29')).toBeNull();
    expect(parseIsoDate('2024-02-29')).toBe('2024-02-29'); // високосный
    expect(parseIsoDate('2026-6-15')).toBeNull();
    expect(parseIsoDate('15.06.2026')).toBeNull();
    expect(parseIsoDate('')).toBeNull();
    expect(parseIsoDate(20260615)).toBeNull();
  });
});

describe('F-76.3: validityExclusion', () => {
  it('документ без границ действителен на любую дату', () => {
    expect(validityWindowOf({})).toEqual({});
    expect(validityExclusion({}, '2026-06-15')).toBeNull();
    expect(validityExclusion(null, '2026-06-15')).toBeNull();
  });

  it('validFrom и validTo включительны; вне окна — not-yet-valid / expired', () => {
    const fm = { validFrom: '2026-01-01', validTo: '2026-12-31' };
    expect(validityExclusion(fm, '2025-12-31')).toBe('not-yet-valid');
    expect(validityExclusion(fm, '2026-01-01')).toBeNull();
    expect(validityExclusion(fm, '2026-06-15')).toBeNull();
    expect(validityExclusion(fm, '2026-12-31')).toBeNull();
    expect(validityExclusion(fm, '2027-01-01')).toBe('expired');
  });

  it('одна граница и битые значения (граница игнорируется)', () => {
    expect(validityExclusion({ validTo: '2020-01-01' }, '2026-06-15')).toBe('expired');
    expect(validityExclusion({ validFrom: '2030-01-01' }, '2026-06-15')).toBe('not-yet-valid');
    expect(validityWindowOf({ validFrom: '2026-02-31', validTo: 'bad' })).toEqual({});
    expect(validityExclusion({ validFrom: '2026-02-31', validTo: 'bad' }, '2026-06-15')).toBeNull();
  });
});
