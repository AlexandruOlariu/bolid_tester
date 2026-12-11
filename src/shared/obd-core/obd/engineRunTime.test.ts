import { decodeMode09RunIdle, decodePid7F, MODE09_RUN_IDLE_ENABLED } from './engineRunTime';

const NA = [0xff, 0xff, 0xff, 0xff];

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

  it('returns null when total run time reads FFFFFFFF (not available)', () => {
    expect(decodePid7F([0x03, ...NA, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0])).toBeNull();
  });

  it('returns null when total run time reads 0 (never a 0 h figure)', () => {
    expect(decodePid7F([0x03, 0, 0, 0, 0, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0])).toBeNull();
  });

  it('reports idle as null when it reads FFFFFFFF (not available)', () => {
    expect(decodePid7F([0x03, 0, 0x30, 0x2a, 0x80, ...NA, 0, 0, 0, 0])).toEqual({
      totalS: 3156608,
      idleS: null,
      source: 'pid7f',
    });
  });
});

describe('decodeMode09RunIdle', () => {
  // `49 16 01` + eight uint32 BE (SAE J1979-DA ITID 0x16), Recent/Lifetime pairs:
  // ignition counter, fuelled ignition cycles, engine run time s, idle run time s.
  // Values: VCDS "Type 16" readout of a Golf 8 (forums.ross-tech.com thread 36805) —
  // 119/155, 119/155, 178024/181545 s, 18618/20231 s — encoded per that table.
  const ign = [0, 0, 0, 0x77, 0, 0, 0, 0x9b];
  const fueled = [0, 0, 0, 0x77, 0, 0, 0, 0x9b];
  const runRecent = [0x00, 0x02, 0xb7, 0x68];
  const runLifetime = [0x00, 0x02, 0xc5, 0x29];
  const idleRecent = [0x00, 0x00, 0x48, 0xba];
  const idleLifetime = [0x00, 0x00, 0x4f, 0x07];
  const header = [0x49, 0x16, 0x01];
  const golf8 = [
    ...header,
    ...ign,
    ...fueled,
    ...runRecent,
    ...runLifetime,
    ...idleRecent,
    ...idleLifetime,
  ];

  it('is switched on (layout from the SAE J1979-DA InfoType table)', () => {
    expect(MODE09_RUN_IDLE_ENABLED).toBe(true);
  });

  it('decodes the lifetime engine run time and idle time (seconds)', () => {
    expect(decodeMode09RunIdle(golf8)).toEqual({
      totalS: 181545,
      idleS: 20231,
      source: 'mode09',
    });
  });

  it('returns null when the lifetime run time reads FFFFFFFF (not available)', () => {
    const bytes = [
      ...header,
      ...ign,
      ...fueled,
      ...runRecent,
      ...NA,
      ...idleRecent,
      ...idleLifetime,
    ];
    expect(decodeMode09RunIdle(bytes)).toBeNull();
  });

  it('returns null when the lifetime run time reads 0', () => {
    const bytes = [
      ...header,
      ...ign,
      ...fueled,
      ...runRecent,
      0,
      0,
      0,
      0,
      ...idleRecent,
      ...idleLifetime,
    ];
    expect(decodeMode09RunIdle(bytes)).toBeNull();
  });

  it('reports idle as null when the lifetime idle time reads FFFFFFFF', () => {
    const bytes = [
      ...header,
      ...ign,
      ...fueled,
      ...runRecent,
      ...runLifetime,
      ...idleRecent,
      ...NA,
    ];
    expect(decodeMode09RunIdle(bytes)).toEqual({ totalS: 181545, idleS: null, source: 'mode09' });
  });

  it('returns null for a truncated response (fewer than 32 data bytes)', () => {
    expect(decodeMode09RunIdle(golf8.slice(0, -1))).toBeNull();
  });

  it('returns null when the response is not 49 16', () => {
    expect(decodeMode09RunIdle([0x49, 0x17, ...golf8.slice(2)])).toBeNull();
    expect(decodeMode09RunIdle([])).toBeNull();
  });
});
