/** Lifetime engine run time. Mode 01 PID 7F layout (13 data bytes after `41 7F`):
 *  A = support bits (bit0 total, bit1 idle, bit2 PTO), B–E total run time s, F–I idle s,
 *  J–M PTO s (each uint32 big-endian). See docs/obd2-reference.md. */

import { readUint32BE } from '../../lib/bytes';

export interface EngineRunTime {
  totalS: number;
  idleS: number | null;
  /** Where the figure came from: Mode 09 (experimental) or Mode 01 PID 7F. */
  source: 'mode09' | 'pid7f';
}

const PID_7F_BYTES = 13;

/** Decode PID 7F data bytes; null when truncated or when total run time is not supported. */
export function decodePid7F(data: number[]): EngineRunTime | null {
  if (data.length < PID_7F_BYTES) return null;
  const support = data[0];
  if ((support & 0x01) === 0) return null;
  return {
    totalS: readUint32BE(data, 1),
    idleS: support & 0x02 ? readUint32BE(data, 5) : null,
    source: 'pid7f',
  };
}
