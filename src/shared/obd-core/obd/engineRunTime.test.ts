import { decodePid7F } from './engineRunTime';

describe('decodePid7F', () => {
  it('decodes total and idle run time (uint32 BE seconds)', () => {
    expect(decodePid7F([0x03, 0, 0x30, 0x2a, 0x80, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0])).toEqual({
      totalS: 3156608,
      idleS: 736000,
      source: 'pid7f',
    });
  });

  it('reports idle as null when its support bit is clear', () => {
    expect(decodePid7F([0x01, 0, 0x30, 0x2a, 0x80, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0])).toEqual({
      totalS: 3156608,
      idleS: null,
      source: 'pid7f',
    });
  });

  it('returns null when total run time is not supported', () => {
    expect(decodePid7F([0x02, 0, 0x30, 0x2a, 0x80, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0])).toBeNull();
  });

  it('returns null for a truncated response', () => {
    expect(decodePid7F([0x03, 0, 0x30, 0x2a, 0x80, 0, 0x0b, 0x3b, 0x00, 0, 0, 0])).toBeNull();
  });
});
