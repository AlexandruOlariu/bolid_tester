import { DiagnosticSession } from '@/shared/obd-core/session/DiagnosticSession';
import { MockTransport } from '@/shared/obd-core/transport/MockTransport';
import type { SimScenario } from '@/shared/obd-core/transport/MockTransport';
import { buildScenario, withLifetimeCounters } from '@/shared/obd-core/transport/scenarios';
import { createReadOnlySession } from '@/shared/obd-core';
import { bytesToString } from '@/shared/lib/bytes';
import { runInspection } from './runInspection';

const GOLF = 'golf-plus-2009-20tdi';
const GOLF_PIDS = buildScenario(GOLF).supportedPids;
/** `0917` payload after `49 17` from the Ross-Tech Golf 8 capture (lifetime 3969.3 km, 361.36 L). */
const GOLF8_OBFCM = [0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d, 0x28];
/** PID 7F data after `41 7F`: only total run time supported, 360000 s (100 h). */
const PID_7F_100H = [0x01, 0x00, 0x05, 0x7e, 0x40, 0, 0, 0, 0, 0, 0, 0, 0];

/** A connected simulated session, plus every command sent after connect. */
async function sessionFor(
  scenario: Partial<SimScenario> = {},
): Promise<{ session: DiagnosticSession; sent: string[] }> {
  const mock = new MockTransport(buildScenario(GOLF, scenario));
  const sent: string[] = [];
  const write = mock.write.bind(mock);
  mock.write = async (bytes: Uint8Array) => {
    sent.push(bytesToString(bytes).trim());
    return write(bytes);
  };
  const session = new DiagnosticSession(mock, {
    commandTimeoutMs: 1000,
    firstCommandTimeoutMs: 1000,
  });
  await session.connect();
  sent.splice(0);
  return { session, sent };
}

describe('runInspection', () => {
  it('runInspection flags recently cleared codes on a fresh Golf', async () => {
    // A Golf whose codes were just cleared: no codes, every supported monitor back to "not ready",
    // and 12 km since the clear. The simulator always reports complete monitors and 1234 km on
    // 0131, so those two reads are overridden on top of the real read-only facade.
    const { session: golfSession } = await sessionFor({
      storedDtcs: [],
      pendingDtcs: [],
      permanentDtcs: [],
    });
    const ro = createReadOnlySession(golfSession);
    const fresh = {
      ...ro,
      readReadiness: async () => {
        const r = await ro.readReadiness();
        return r && { ...r, monitors: r.monitors.map((m) => ({ ...m, complete: !m.supported })) };
      },
      readValue: async (pid: string) => {
        const v = await ro.readValue(pid);
        return pid === '0131'
          ? { pid, name: 'Distance since codes cleared', unit: 'km', value: 12, ts: v?.ts ?? 0 }
          : v;
      },
    };
    const report = await runInspection(fresh, null);
    expect(report.verdict).toBe('caution');
    expect(report.checks.find((c) => c.id === 'recently-cleared')).toMatchObject({
      status: 'warn',
      detail: expect.stringContaining('12 km since codes were cleared'),
    });
    expect(report.checks.some((c) => c.id === 'readiness')).toBe(false);
  });

  it('fails the simulated Golf on its stored codes, through the read-only facade', async () => {
    const { session, sent } = await sessionFor();
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.verdict).toBe('fail');
    expect(report.checks.find((c) => c.id === 'stored')).toMatchObject({ status: 'fail' });
    expect(sent).toEqual(expect.arrayContaining(['03', '07', '0A', '0131', '0902']));
    expect(sent.filter((c) => /^(04|14|2E|2F|31|3B|27)/i.test(c))).toEqual([]);
  });

  it('passes a car without codes', async () => {
    const { session } = await sessionFor({ storedDtcs: [], pendingDtcs: [], permanentDtcs: [] });
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.checks.find((c) => c.id === 'stored')).toMatchObject({ status: 'pass' });
    expect(report.checks.some((c) => c.id === 'pending' || c.id === 'permanent')).toBe(false);
  });

  it('uses the VIN read at connect time instead of reading it again', async () => {
    const { session, sent } = await sessionFor();
    await runInspection(createReadOnlySession(session), 'WVWZZZ1KZ9W903398');
    expect(sent).not.toContain('0902');
  });

  it('notes a VIN the ECU does not report', async () => {
    const { session } = await sessionFor({ vinSupported: false });
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.checks.find((c) => c.id === 'vin')).toMatchObject({ status: 'info' });
  });

  it('reads the lifetime counters into a lifetime average speed', async () => {
    const { session, sent } = await sessionFor({
      obfcm: GOLF8_OBFCM,
      supportedPids: [...GOLF_PIDS, '017F'],
      pidBytes: { '017f': PID_7F_100H },
    });
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.lifetime).toMatchObject({
      kind: 'lifetime',
      distanceSource: 'obfcm',
      runTimeSource: 'pid7f',
      experimental: true,
    });
    expect(report.lifetime?.kind === 'lifetime' && report.lifetime.avgSpeedKmh).toBeCloseTo(39.693);
    expect(report.checks.find((c) => c.id === 'avg-speed')).toMatchObject({ status: 'info' });
    expect(sent).toEqual(expect.arrayContaining(['0917', '017F', '01A6']));
    // PID 4E is not in the Golf's supported set, so it is not asked for.
    expect(sent).not.toContain('014E');
  });

  it('flags a dashboard km well below the distance the car reports', async () => {
    const { session } = await sessionFor({ obfcm: GOLF8_OBFCM });
    const report = await runInspection(createReadOnlySession(session), null, 1500);
    expect(report.lifetime?.rollback).toEqual({
      ecuKm: expect.closeTo(3969.3),
      ecuSource: 'obfcm',
      dashboardKm: 1500,
    });
    expect(report.checks.find((c) => c.id === 'odometer')).toMatchObject({ status: 'warn' });
  });

  it('reads PID 4E when supported, for the partial since-clear figure', async () => {
    const { session, sent } = await sessionFor({
      supportedPids: [...GOLF_PIDS, '014E'],
      pidBytes: { '014e': [0x05, 0xdc] },
    });
    const report = await runInspection(createReadOnlySession(session), null);
    expect(sent).toContain('014E');
    // 1234 km (the simulator's PID 31) over 1500 min.
    expect(report.lifetime).toMatchObject({
      kind: 'partial',
      distanceKm: 1234,
      runTimeH: 25,
      band: 'mixed',
    });
    expect(report.checks.find((c) => c.id === 'avg-speed')?.detail).toContain(
      'partial — only since codes were last cleared (1,234 km / 25 h): 49 km/h, mixed driving',
    );
  });

  it('leaves every pre-existing check of the default Golf unchanged', async () => {
    const { session } = await sessionFor();
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.lifetime).toEqual({
      kind: 'unavailable',
      rollback: null,
      missing: ['distance', 'runTime'],
    });
    expect(report.verdict).toBe('fail');
    expect(report.score).toBe(40);
    expect(report.checks.map((c) => [c.id, c.status])).toEqual([
      ['mil', 'fail'],
      ['stored', 'fail'],
      ['readiness', 'pass'],
      ['freeze', 'info'],
      ['iupr', 'pass'],
      ['avg-speed', 'info'],
    ]);
  });
});

describe('the simulator lifetime-counter preset (plan 37)', () => {
  it('the default Golf scenario has no lifetime counters', async () => {
    const { session } = await sessionFor();
    expect(await session.readObfcm()).toBeNull();
    expect(await session.readEngineRunTime()).toBeNull();
  });

  it('answers 0917 and 0916 like a 2021+ EU car', async () => {
    const { session } = await sessionFor(withLifetimeCounters(buildScenario(GOLF)));
    const obfcm = await session.readObfcm();
    expect(obfcm?.lifetimeDistanceKm).toBeCloseTo(224680);
    expect(obfcm?.lifetimeFuelL).toBeCloseTo(13480.8);
    expect(await session.readEngineRunTime()).toEqual({
      totalS: 19_728_000,
      idleS: 4_536_000,
      source: 'mode09',
    });
  });

  it('gives the inspection a lifetime average of about 41 km/h, mixed driving', async () => {
    const { session, sent } = await sessionFor(withLifetimeCounters(buildScenario(GOLF)));
    const report = await runInspection(createReadOnlySession(session), null);
    expect(report.lifetime).toMatchObject({
      kind: 'lifetime',
      band: 'mixed',
      distanceSource: 'obfcm',
      runTimeSource: 'mode09',
      experimental: true,
    });
    if (report.lifetime?.kind !== 'lifetime') throw new Error('expected a lifetime figure');
    expect(report.lifetime.avgSpeedKmh).toBeCloseTo(41, 0);
    expect(report.lifetime.idleSharePct).toBeCloseTo(23, 0);
    // PID 4E is supported by the preset, so it is read too.
    expect(sent).toContain('014E');
  });
});
