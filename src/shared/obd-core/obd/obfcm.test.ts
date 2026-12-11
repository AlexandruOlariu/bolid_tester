import { decodeObfcm } from './obfcm';

describe('decodeObfcm', () => {
  it('decodes the Ross-Tech Golf 8 capture', () => {
    const c = decodeObfcm([
      0x49, 0x17, 0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d, 0x28,
    ]);
    expect(c).not.toBeNull();
    expect(c!.recentDistanceKm).toBeCloseTo(3960.1);
    expect(c!.lifetimeDistanceKm).toBeCloseTo(3969.3);
    expect(c!.recentFuelL).toBeCloseTo(358.33);
    expect(c!.lifetimeFuelL).toBeCloseTo(361.36);
  });

  it('decodes the Ford capture', () => {
    const c = decodeObfcm([
      0x49, 0x17, 0x01, 0, 0, 0x30, 0xe0, 0, 0, 0x30, 0xeb, 0, 0, 0x72, 0x4a, 0, 0, 0x72, 0x7e,
    ]);
    expect(c).not.toBeNull();
    expect(c!.recentDistanceKm).toBeCloseTo(1251.2);
    expect(c!.lifetimeDistanceKm).toBeCloseTo(1252.3);
    expect(c!.recentFuelL).toBeCloseTo(292.58);
    expect(c!.lifetimeFuelL).toBeCloseTo(293.1);
  });

  it('treats an FFFFFFFF field as not available, decoding the others', () => {
    const c = decodeObfcm([
      0x49, 0x17, 0x01, 0, 0, 0x9a, 0xb1, 0xff, 0xff, 0xff, 0xff, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d,
      0x28,
    ]);
    expect(c).not.toBeNull();
    expect(c!.lifetimeDistanceKm).toBeNull();
    expect(c!.recentDistanceKm).toBeCloseTo(3960.1);
    expect(c!.recentFuelL).toBeCloseTo(358.33);
    expect(c!.lifetimeFuelL).toBeCloseTo(361.36);
  });

  it('returns null when every field is FFFFFFFF', () => {
    expect(decodeObfcm([0x49, 0x17, 0x01, ...Array<number>(16).fill(0xff)])).toBeNull();
  });

  it('returns null for fewer than 16 data bytes', () => {
    expect(
      decodeObfcm([
        0x49, 0x17, 0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d,
      ]),
    ).toBeNull();
  });

  it('returns null for a different Mode 09 InfoType', () => {
    expect(
      decodeObfcm([
        0x49, 0x02, 0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d, 0x28,
      ]),
    ).toBeNull();
  });
});
