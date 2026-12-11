/** EU OBFCM (on-board fuel consumption monitoring) lifetime counters — Mode 09 InfoType 0x17
 *  (`0917`). Response `49 17`, a data-item count byte (`01`), then four uint32 big-endian:
 *  recent distance (÷10 km), lifetime distance (÷10 km), recent fuel (÷100 L), lifetime fuel
 *  (÷100 L). `FFFFFFFF` = not available. Layout per the SAE J1979-DA (2017-02) Annex G InfoType
 *  table (ITID 0x17 rows), matching published raw + decoded captures; not yet confirmed on a real EU
 *  car, so the values are experimental — see docs/obd2-reference.md. */

import { readUint32BE } from '../../lib/bytes';

export interface ObfcmCounters {
  recentDistanceKm: number | null;
  lifetimeDistanceKm: number | null;
  recentFuelL: number | null;
  lifetimeFuelL: number | null;
}

/** `49 17` + data-item count byte. */
const HEADER_BYTES = 3;
const DATA_BYTES = 16;
const NOT_AVAILABLE = 0xffffffff;

/** Decode the full reassembled `0917` response; null when it is not `49 17`, truncated, or every
 *  counter is not available. */
export function decodeObfcm(bytes: number[]): ObfcmCounters | null {
  if (bytes[0] !== 0x49 || bytes[1] !== 0x17) return null;
  if (bytes.length < HEADER_BYTES + DATA_BYTES) return null;
  const field = (i: number, divisor: number): number | null => {
    const raw = readUint32BE(bytes, HEADER_BYTES + i * 4);
    return raw === NOT_AVAILABLE ? null : raw / divisor;
  };
  const counters: ObfcmCounters = {
    recentDistanceKm: field(0, 10),
    lifetimeDistanceKm: field(1, 10),
    recentFuelL: field(2, 100),
    lifetimeFuelL: field(3, 100),
  };
  return Object.values(counters).every((v) => v === null) ? null : counters;
}
