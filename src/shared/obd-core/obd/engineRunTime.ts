/** Lifetime engine run time, from Mode 01 PID 7F or Mode 09 InfoType 0x16. Each time is a uint32
 *  big-endian count of seconds; `FFFFFFFF` = not available. See docs/obd2-reference.md.
 *
 *  PID 7F (13 data bytes after `41 7F`): A = support bits (bit0 total, bit1 idle, bit2 PTO),
 *  B–E total run time, F–I idle, J–M PTO.
 *
 *  InfoType 0x16 "Vehicle Operation Data – Engine Run/Idle Time" (`0916`, VCDS "Type 16"):
 *  `49 16`, NODI (`01`), then eight uint32 as Recent/Lifetime pairs — ignition counter, fuelled
 *  ignition cycle counter, engine run time (s), idle engine run time (s). Layout from the SAE
 *  J1979-DA (2017-02) Annex G InfoType table, ITID 0x16 rows (transcribed in
 *  github.com/ctrlfrmb/opensource, `doc/develop/SAE J1979协议合集/J1979DA_201702_Annex G -
 *  InfoType IDs.xlsx`). The same table's ITID 0x17 rows match a raw + decoded `0917` capture
 *  (2020 Ford E-350, github.com/Anush-aj/obfcm), and its 0x16 field order matches VCDS "Type 16"
 *  readouts (forums.ross-tech.com thread 36805). No raw `0916` capture has been seen yet, so the
 *  values are experimental. */

import { readUint32BE } from '../../lib/bytes';

export interface EngineRunTime {
  totalS: number;
  idleS: number | null;
  /** Where the figure came from: Mode 09 (experimental) or Mode 01 PID 7F. */
  source: 'mode09' | 'pid7f';
}

const NOT_AVAILABLE = 0xffffffff;
const PID_7F_BYTES = 13;

/** Decode PID 7F data bytes; null when truncated, when total run time is not supported, or when it
 *  reads not available or 0 (a zero lifetime run time is not a reading). */
export function decodePid7F(data: number[]): EngineRunTime | null {
  if (data.length < PID_7F_BYTES) return null;
  const support = data[0];
  if ((support & 0x01) === 0) return null;
  const totalS = readUint32BE(data, 1);
  if (totalS === NOT_AVAILABLE || totalS === 0) return null;
  const idleS = support & 0x02 ? readUint32BE(data, 5) : NOT_AVAILABLE;
  return { totalS, idleS: idleS === NOT_AVAILABLE ? null : idleS, source: 'pid7f' };
}

/** `0916` is decoded and read (the layout comes from the SAE J1979-DA InfoType table). */
export const MODE09_RUN_IDLE_ENABLED = true;

/** `49 16` + NODI byte. */
const MODE09_HEADER_BYTES = 3;
const MODE09_DATA_BYTES = 32;
/** Byte offsets (after the header) of the Lifetime fields. */
const ENGINE_RUN_LIFETIME = 20;
const IDLE_RUN_LIFETIME = 28;

/** Decode the full reassembled `0916` response into the Lifetime run and idle times; null when it
 *  is not `49 16`, has fewer than 32 data bytes, or the lifetime run time is not available or 0
 *  (so the session falls through to PID 7F). */
export function decodeMode09RunIdle(bytes: number[]): EngineRunTime | null {
  if (bytes[0] !== 0x49 || bytes[1] !== 0x16) return null;
  if (bytes.length < MODE09_HEADER_BYTES + MODE09_DATA_BYTES) return null;
  const totalS = readUint32BE(bytes, MODE09_HEADER_BYTES + ENGINE_RUN_LIFETIME);
  if (totalS === NOT_AVAILABLE || totalS === 0) return null;
  const idleS = readUint32BE(bytes, MODE09_HEADER_BYTES + IDLE_RUN_LIFETIME);
  return { totalS, idleS: idleS === NOT_AVAILABLE ? null : idleS, source: 'mode09' };
}
