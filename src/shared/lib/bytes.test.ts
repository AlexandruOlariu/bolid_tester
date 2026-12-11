import { readUint32BE } from './bytes';

describe('readUint32BE', () => {
  it('reads a big-endian uint32 at the offset', () => {
    expect(readUint32BE([0xaa, 0x00, 0x00, 0x9a, 0xb1], 1)).toBe(39601);
  });

  it('stays positive when the high byte is ≥ 0x80', () => {
    expect(readUint32BE([0x80, 0x00, 0x00, 0x01], 0)).toBe(2147483649);
    expect(readUint32BE([0xff, 0xff, 0xff, 0xff], 0)).toBe(4294967295);
  });
});
