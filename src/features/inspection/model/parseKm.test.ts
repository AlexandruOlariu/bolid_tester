import { parseKm } from './parseKm';

describe('parseKm', () => {
  it('reads thousands separators typed as dots, spaces or commas', () => {
    expect(parseKm('224.680')).toBe(224680);
    expect(parseKm('224 680')).toBe(224680);
    expect(parseKm('224,680')).toBe(224680);
    expect(parseKm(' 224680 ')).toBe(224680);
  });

  it('treats empty, non-numeric and zero as not entered', () => {
    expect(parseKm('')).toBeNull();
    expect(parseKm('   ')).toBeNull();
    expect(parseKm('abc')).toBeNull();
    expect(parseKm('12a')).toBeNull();
    expect(parseKm('-5')).toBeNull();
    expect(parseKm('0')).toBeNull();
    expect(parseKm('0.000')).toBeNull();
  });
});
