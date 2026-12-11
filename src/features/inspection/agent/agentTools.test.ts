/** The inspection agent tool (plan 34b, plan 37): `read_inspection` over the simulated car, with
 *  the dashboard km from its argument or remembered for the active car. The persist storage behind
 *  the active-car stores runs over a no-op file system. */
jest.mock('expo-file-system/legacy', () => ({
  documentDirectory: null,
  cacheDirectory: null,
  getInfoAsync: jest.fn(async () => ({ exists: false })),
  readAsStringAsync: jest.fn(async () => ''),
  writeAsStringAsync: jest.fn(async () => undefined),
  deleteAsync: jest.fn(async () => undefined),
}));

import { DiagnosticSession } from '@/shared/obd-core/session/DiagnosticSession';
import { MockTransport } from '@/shared/obd-core/transport/MockTransport';
import type { SimScenario } from '@/shared/obd-core/transport/MockTransport';
import { buildScenario } from '@/shared/obd-core/transport/scenarios';
import {
  MAX_DIGEST_CHARS,
  buildAgentRegistry,
  createReadOnlySession,
  parseSkillFile,
} from '@/shared/obd-core';
import type {
  AgentContribution,
  AgentTool,
  ProcedureContext,
  ToolContext,
} from '@/shared/obd-core';
import { bytesToString } from '@/shared/lib/bytes';
import { getVehicleProfile } from '@/shared/vehicles';
import { activeCarStamp } from '@/shared/state/activeProfile';
import { historyVehicleKey } from '@/shared/state/historyStore';
import type { VehicleProfile } from '@/shared/vehicles';
import en from '@/shared/i18n/locales/en/inspection.json';
import ro from '@/shared/i18n/locales/ro/inspection.json';
import { useInspectionStore } from '../model/inspectionStore';
import { agentTools as inspectionTools } from './agentTools';
import usedCarCheckSkill from './used_car_check.skill.json';

const golf = getVehicleProfile('golf-plus-2009-20tdi');

/** A tool context over the simulated car, plus every command sent after connect. */
async function ctxFor(
  scenario: Partial<SimScenario> = {},
  vin: string | null = null,
  profile: VehicleProfile = golf,
): Promise<{ ctx: ToolContext; sent: string[] }> {
  const mock = new MockTransport(buildScenario(profile.id, scenario));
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
  return {
    sent,
    ctx: {
      session: createReadOnlySession(session),
      profile,
      guideProfileId: profile.id,
      vehicle: { label: profile.name, make: profile.make },
      vin,
      now: () => 0,
      sleep: async () => undefined,
      signal: new AbortController().signal,
      askDriver: async () => ({ kind: 'done' }),
    },
  };
}

function toolOf(c: AgentContribution, name: string): AgentTool {
  const t = c.tools?.find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
}

const readInspection = toolOf(inspectionTools, 'read_inspection');
const NO_CODES: Partial<SimScenario> = { storedDtcs: [], pendingDtcs: [], permanentDtcs: [] };
const GOLF_PIDS = buildScenario(golf.id).supportedPids;
/** `0917` payload after `49 17`: recent counters not available, lifetime 224,680 km / 13,480 L. */
const OBFCM_224K = [
  0x01, 0xff, 0xff, 0xff, 0xff, 0x00, 0x22, 0x48, 0x90, 0xff, 0xff, 0xff, 0xff, 0x00, 0x14, 0x91,
  0xa0,
];
/** PID 7F data after `41 7F` with only total run time supported. */
const pid7f = (seconds: number) => [
  0x01,
  (seconds >>> 24) & 0xff,
  (seconds >>> 16) & 0xff,
  (seconds >>> 8) & 0xff,
  seconds & 0xff,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
];
/** A car reporting its OBFCM lifetime distance and its engine hours over PID 7F. */
const lifetimeCar = (obfcm: number[], runTimeS: number): Partial<SimScenario> => ({
  obfcm,
  supportedPids: [...GOLF_PIDS, '017F'],
  pidBytes: { '017f': pid7f(runTimeS) },
});
const CAR_224K = lifetimeCar(OBFCM_224K, 5480 * 3600);
const ODOMETER_WARN = /^warn: Odometer cross-check — /m;
const rememberKm = (km: number | null) =>
  useInspectionStore.getState().setDashboardKm(historyVehicleKey(activeCarStamp()), km);

afterEach(() => rememberKm(null));

describe('inspection agent tools', () => {
  it('reports the verdict, the score and every check as "status: label — detail"', async () => {
    const { ctx, sent } = await ctxFor();
    const r = await readInspection.run({}, ctx);
    expect(r.digest.split('\n')).toEqual([
      'Verdict: fail (score 40/100)',
      'Lifetime: unavailable (missing: distance, runTime)',
      'fail: Check-engine light — MIL is ON — an emissions fault is currently stored.',
      'fail: Stored fault codes — 3 stored: P2183, P2015, P0121',
      'pass: Emissions readiness — All supported monitors complete.',
      'info: Freeze frame — A freeze frame is present — a fault was recorded at some point.',
      'pass: In-use counters (IUPR) — 1500 monitoring cycles / 1800 ignition cycles — consistent with a driven car.',
      'info: Lifetime average speed — Not available — this car does not report a lifetime distance; this car does not report lifetime engine hours.',
    ]);
    expect(r.summary).toBe('Used-car check: fail, score 40/100');
    expect(r.findings).toEqual([
      { key: 'inspection:agent.finding.fail', severity: 'warn', values: { score: 40 } },
    ]);
    expect(r.digest.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS);
    expect(sent.filter((c) => /^(04|14|2E|2F|31|3B|27)/i.test(c))).toEqual([]);
  });

  it('maps a pass verdict to an ok finding and a caution verdict to info', async () => {
    const pass = await readInspection.run({}, (await ctxFor(NO_CODES)).ctx);
    expect(pass.digest.split('\n')[0]).toMatch(/^Verdict: pass /);
    expect(pass.findings?.[0]).toMatchObject({
      key: 'inspection:agent.finding.pass',
      severity: 'ok',
    });

    const caution = await readInspection.run(
      {},
      (await ctxFor({ ...NO_CODES, pendingDtcs: ['P0401'] })).ctx,
    );
    expect(caution.digest).toContain('warn: Pending codes — 1 pending (intermittent): P0401');
    expect(caution.findings?.[0]).toMatchObject({
      key: 'inspection:agent.finding.caution',
      severity: 'info',
    });
  });

  it('clamps a digest with many codes and counts the lines left out', async () => {
    const many = Array.from({ length: 150 }, (_, i) => `P${String(1000 + i)}`);
    const r = await readInspection.run(
      {},
      (await ctxFor({ storedDtcs: many, pendingDtcs: many, permanentDtcs: many })).ctx,
    );
    expect(r.digest.length).toBeLessThanOrEqual(MAX_DIGEST_CHARS);
    expect(r.digest.split('\n')[0]).toMatch(/^Verdict: fail /);
    expect(r.digest).toMatch(/\n… \(\d+ more\)$/);
  });

  it('uses the VIN the run already knows', async () => {
    const { ctx, sent } = await ctxFor({}, 'WVWZZZ1KZ9W903398');
    await readInspection.run({}, ctx);
    expect(sent).not.toContain('0902');
  });

  it('reports the lifetime average speed and cross-checks the dashboard km it is given', async () => {
    const r = await readInspection.run({ dashboard_km: 180000 }, (await ctxFor(CAR_224K)).ctx);
    expect(r.digest.split('\n')[1]).toBe(
      'Lifetime: 41 km/h (mixed) over 224,680 km / 5,480 h [obfcm + pid7f, experimental]',
    );
    expect(r.digest).toMatch(ODOMETER_WARN);
    expect(r.digest).toContain(
      "Dashboard 180,000 km is lower than the engine ECU's 224,680 km (OBFCM, experimental)",
    );
  });

  it('has no odometer cross-check without a dashboard km', async () => {
    const r = await readInspection.run({}, (await ctxFor(CAR_224K)).ctx);
    expect(r.digest).toContain('Lifetime: 41 km/h (mixed)');
    expect(r.digest).not.toMatch(ODOMETER_WARN);
  });

  it('falls back to the dashboard km remembered for the active car', async () => {
    rememberKm(180000);
    const r = await readInspection.run({}, (await ctxFor(CAR_224K)).ctx);
    expect(r.digest).toMatch(ODOMETER_WARN);
  });

  it('prefers the dashboard_km argument over the remembered km', async () => {
    rememberKm(180000);
    const r = await readInspection.run({ dashboard_km: 224000.4 }, (await ctxFor(CAR_224K)).ctx);
    expect(r.digest).not.toMatch(ODOMETER_WARN);
  });

  it.each([['180000'], [-180000], [0], [Number.NaN], [Infinity], [0.4], [null]])(
    'ignores a dashboard_km of %p as if it were not given',
    async (km) => {
      const none = await readInspection.run({ dashboard_km: km }, (await ctxFor(CAR_224K)).ctx);
      expect(none.digest).not.toMatch(ODOMETER_WARN);
      rememberKm(180000);
      const stored = await readInspection.run({ dashboard_km: km }, (await ctxFor(CAR_224K)).ctx);
      expect(stored.digest).toMatch(ODOMETER_WARN);
    },
  );

  it('uses a dashboard km as the distance when the car reports only engine hours', async () => {
    const car = { supportedPids: [...GOLF_PIDS, '017F'], pidBytes: { '017f': pid7f(5480 * 3600) } };
    const r = await readInspection.run({ dashboard_km: 224680 }, (await ctxFor(car)).ctx);
    expect(r.digest.split('\n')[1]).toBe(
      'Lifetime: 41 km/h (mixed) over 224,680 km / 5,480 h [dashboard + pid7f]',
    );
  });

  it('reports an implausible lifetime pair with sub-10 h to one decimal', async () => {
    const golf8 = [0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d, 0x28];
    const r = await readInspection.run({}, (await ctxFor(lifetimeCar(golf8, 7200))).ctx);
    // The distance is the OBFCM one (Mode 09), so the refused pair is experimental too.
    expect(r.digest.split('\n')[1]).toBe('Lifetime: implausible (3,969 km / 2.0 h, experimental)');
  });

  it('labels the since-clear figure partial and says what is missing', async () => {
    const car = { supportedPids: [...GOLF_PIDS, '014E'], pidBytes: { '014e': [0x05, 0xdc] } };
    const r = await readInspection.run({}, (await ctxFor(car)).ctx);
    expect(r.digest.split('\n')[1]).toBe(
      'Lifetime: partial 49 km/h (mixed) over 1,234 km / 25 h since codes were cleared ' +
        '(missing: distance, runTime)',
    );
  });

  it('is always offered and declares its label, cost and the dashboard_km argument', () => {
    expect(
      readInspection.available({
        profile: getVehicleProfile('passat-b55-19tdi'),
        protocol: 'ISO_14230_4_KWP_FAST',
        supportedPids: [],
        canMonitor: false,
      }),
    ).toBe(true);
    expect(readInspection.labelKey).toBe('inspection:agent.tool.read_inspection');
    expect(readInspection.costMs).toBe(6000);
    expect(readInspection.args.properties).toEqual({
      dashboard_km: expect.objectContaining({ type: 'number', minimum: 1 }),
    });
    expect(readInspection.args.required).toBeUndefined();
    expect(readInspection.description).toMatch(/lifetime average speed/);
    expect(readInspection.description).toMatch(/dashboard_km/);
    const props = readInspection.args.properties as Record<string, { description: string }>;
    expect(props.dashboard_km.description).toMatch(
      /whole kilometres, no thousands separators \(e\.g\. 224680\)/,
    );
  });

  it('the used_car_check procedure runs read_inspection with no arguments', async () => {
    const proc = inspectionTools.procedures?.find((p) => p.id === 'used_car_check');
    expect(proc?.costMs).toBe(6000);
    const callTool = jest.fn().mockResolvedValue({ digest: 'd', summary: 's' });
    const ctx = {
      ...(await ctxFor()).ctx,
      callTool,
      runProcedure: jest.fn(),
      hasTool: () => false,
      hasSkill: () => false,
    } as ProcedureContext;
    await expect(proc!.run(ctx)).resolves.toEqual({ digest: 'd', summary: 's' });
    expect(callTool).toHaveBeenCalledWith('read_inspection', {});
  });

  it('bundles a used_car_check skill that parses and registers', () => {
    expect(parseSkillFile(usedCarCheckSkill).ok).toBe(true);
    const skill = inspectionTools.skills?.find((s) => s.name === 'used_car_check');
    expect(skill).toMatchObject({
      kind: 'capability',
      tools: ['read_inspection'],
      procedure: 'used_car_check',
    });
    expect(skill?.requires).toBeUndefined();
    expect(() => buildAgentRegistry([inspectionTools])).not.toThrow();
  });

  it('the tool label and every verdict finding have en and ro text', () => {
    for (const locale of [en, ro]) {
      expect(locale.agent.tool.read_inspection).toBeTruthy();
      for (const verdict of ['pass', 'caution', 'fail'] as const) {
        expect(locale.agent.finding[verdict].title).toBeTruthy();
        expect(locale.agent.finding[verdict].detail).toBeTruthy();
      }
    }
  });

  it('the caution finding also covers the odometer cross-check and a very low average', () => {
    expect(en.agent.finding.caution.detail).toMatch(/dashboard km below the ECU's count/);
    expect(en.agent.finding.caution.detail).toMatch(/implausibly low average/);
    expect(ro.agent.finding.caution.detail).toMatch(/km de pe bord sub cei numărați de ECU/);
    expect(ro.agent.finding.caution.detail).toMatch(/medie neplauzibil de mică/);
  });
});
