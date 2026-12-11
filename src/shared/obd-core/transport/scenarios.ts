/** Build a simulator scenario from a vehicle profile. Used by the in-app Settings simulator and by
 *  the tests. See docs/simulator.md. */

import { SimScenario } from './MockTransport';
import { getVehicleProfile, type VehicleProfile } from '../../vehicles';
import { isKLine, ProtocolId } from '../obd/protocols';
import { asciiToBytes } from '../../lib/bytes';

const SAMPLE_VINS: Record<string, string> = {
  generic: '1HGBH41JXMN109186',
  'golf-plus-2009-20tdi': 'WVWZZZ1KZ9W903398',
  'fiat-punto-2008-12': 'ZFA19900000438592', // real 199-body (Grande Punto) VIN
  'passat-b55-19tdi': 'WVWZZZ3BZ4E342958',
  'tiguan-2014-20tdi': 'WVGZZZ5NZEW000001', // synthetic serial
  'golf-6-2010-14tsi': 'WVWZZZ1KZAW000001', // synthetic serial
};

/** Secondary ECUs that answer FUNCTIONAL 0100 / Mode 03 on their OWN line, modelling a real
 *  multi-ECU car (see docs/simulator.md and the Phase 3 / F4 fix in
 *  docs/improvement-plan-2026-07.md). The Punto stands in for the engine+aux-module class that fix
 *  targets: a headers-off functional request returns one line per ECU, which the response parser
 *  must keep as separate frames instead of hex-parsing the concatenation into phantom DTCs/PIDs.
 *
 *  Kept here (not on the typed VehicleProfile) so it is purely a SIMULATOR construct — it does not
 *  claim the physical car has this module; it pins the parsing regression. The secondary's PID set
 *  is a subset of the Punto's, so the discovered UNION is unchanged; it carries no default DTCs, so
 *  it answers `43 00` and cannot perturb the default DTC set. Tests inject secondary DTCs via a
 *  `secondaryEcus` override to exercise the merge path. */
const SIM_SECONDARY_ECUS: Record<string, NonNullable<SimScenario['secondaryEcus']>> = {
  'fiat-punto-2008-12': [{ supportedPids: ['0104', '0105', '010C', '010D', '0111'] }],
};

/** Mode 09 PID 04 calibration identifiers. Passat value is the real one read from the car. */
const SAMPLE_CALIDS: Record<string, string> = {
  generic: 'GENERIC-CAL-01',
  'golf-plus-2009-20tdi': '03L906022LM',
  'fiat-punto-2008-12': '55230047AA',
  'passat-b55-19tdi': '038906019KC 4896',
  'tiguan-2014-20tdi': 'SIM-CFFD-01', // synthetic: the real ECU part number is unknown
  'golf-6-2010-14tsi': 'SIM-CAXA-01', // synthetic: the real ECU part number is unknown
};

/** Simulator-only KWP login placeholders (plan 22), per profile: ATSH header -> the code the
 *  SIMULATED module accepts, so the login sheet can be walked end to end in the in-app simulator.
 *  `12345` is a demo value, not a login code for any real module — the app ships no login codes
 *  (the code book holds only what the owner enters). A code the profile documents from the
 *  owner's VCDS logs (`loginCodes`) replaces it. */
const SIM_KWP_LOGINS: Record<string, NonNullable<SimScenario['kwpLogins']>> = {
  'passat-b55-19tdi': { '8101F1': { code: 12345 } },
};

const normAddress = (address: string) => address.trim().toUpperCase();

/** The login codes the simulated KWP modules accept, per ATSH header: the simulator-only
 *  placeholder for `profileId`, replaced on every KWP channel's header by a code the profile
 *  documents (`loginCodes`) for that channel's module address. Addresses match the way the app's
 *  code book resolves them (`loginCodeFor`: trimmed, case-insensitive), so a code the app would
 *  send is the code the simulator accepts. Empty when the profile has no KWP channel. */
export function kwpLoginSeeds(
  profileId: string,
  profile: Pick<VehicleProfile, 'adaptations' | 'loginCodes'>,
): NonNullable<SimScenario['kwpLogins']> {
  const kwpChannels = (profile.adaptations ?? []).filter((a) => a.transport === 'kwp');
  if (!kwpChannels.length) return {};
  const seeds: NonNullable<SimScenario['kwpLogins']> = { ...(SIM_KWP_LOGINS[profileId] ?? {}) };
  for (const entry of profile.loginCodes ?? []) {
    const address = normAddress(entry.address);
    for (const ch of kwpChannels) {
      if (!ch.address || normAddress(ch.address) !== address) continue;
      seeds[ch.reqHeader] = {
        code: entry.code,
        ...(entry.wsc !== undefined ? { wsc: entry.wsc } : {}),
      };
    }
  }
  return seeds;
}

/** Per-profile `ATMA` streams (played cyclically, one line per 30 ms). The Golf Plus (PQ35) OBD
 *  port sits behind the gateway, so a sniff there sees diagnostic traffic, not the powertrain bus:
 *  a VW TP2.0 channel setup to the engine (`200` -> `201`) and a tester session on `7E0` -> `7E8`
 *  (Mode 01 reads + tester-present). ~30 frames across 4 ids, so a saved capture in the simulator
 *  has real content to analyse (plan 03). Illustrative, not a recording. */
const SIM_MONITOR_FRAMES: Record<string, string[]> = {
  'golf-plus-2009-20tdi': [
    '200 01 C0 00 10 00 03 01',
    '201 00 D0 00 03 40 07 01',
    '7E0 02 10 03',
    '7E8 06 50 03 00 32 01 F4',
    '7E0 02 01 0C',
    '7E8 04 41 0C 0C D0',
    '7E0 02 01 0D',
    '7E8 03 41 0D 00',
    '7E0 02 01 05',
    '7E8 03 41 05 7B',
    '7E0 02 3E 80',
    '7E0 02 01 0C',
    '7E8 04 41 0C 0C E4',
    '7E0 02 01 0B',
    '7E8 03 41 0B 64',
    '7E0 02 01 10',
    '7E8 04 41 10 01 2C',
    '7E0 02 01 0C',
    '7E8 04 41 0C 0C C8',
    '7E0 02 01 0D',
    '7E8 03 41 0D 00',
    '7E0 02 3E 80',
    '7E0 02 01 05',
    '7E8 03 41 05 7C',
    '7E0 02 01 0C',
    '7E8 04 41 0C 0C DA',
    '7E0 02 01 11',
    '7E8 03 41 11 26',
    '200 01 C0 00 10 00 03 01',
    '201 00 D0 00 03 40 07 01',
  ],
};

export function buildScenario(
  profileId: string,
  overrides: Partial<SimScenario> = {},
): SimScenario {
  const profile = getVehicleProfile(profileId);
  const protocol: ProtocolId =
    profile.expectedProtocol === 'AUTO' ? 'ISO_15765_4_CAN_11_500' : profile.expectedProtocol;
  const kline = isKLine(protocol);
  // Every profile DID from its sampleResponse, plus the engine ECU's part number (`22 F187`, ASCII,
  // from the engine module's sampleIdent) on the default header, so the label pack — and its
  // measuring groups — resolve in the simulator (plan 14). Only for profiles that declare DIDs.
  const engineIdent = (profile.modules ?? []).find(
    (m) => m.transport === 'uds' && (m.address === '01' || m.reqHeader === '7E0'),
  )?.sampleIdent;
  const extendedDids = profile.extendedPids?.length
    ? {
        ...(engineIdent?.F187 ? { F187: asciiToBytes(engineIdent.F187) } : {}),
        ...Object.fromEntries(profile.extendedPids.map((e) => [e.did, e.sampleResponse])),
      }
    : undefined;
  const mode06 = profile.mode06Tests?.length
    ? Object.fromEntries(profile.mode06Tests.map((m) => [m.mid, m.sampleResponse]))
    : undefined;
  const moduleDids = profile.moduleSensors?.length
    ? profile.moduleSensors.reduce<Record<string, Record<string, number[]>>>((acc, s) => {
        (acc[s.reqHeader] ??= {})[s.did] = s.sampleResponse;
        return acc;
      }, {})
    : undefined;
  const udsChannels = (profile.adaptations ?? []).filter((a) => (a.transport ?? 'uds') === 'uds');
  const adaptationSeeds = udsChannels.length
    ? udsChannels.reduce<Record<string, Record<string, number[]>>>((acc, a) => {
        (acc[a.reqHeader] ??= {})[a.did] = a.sampleValue.slice();
        return acc;
      }, {})
    : undefined;
  // KWP adaptation channels (plan 22): local identifiers per header, the login-gated lids, and the
  // login codes the simulated module accepts: the simulator-only placeholder, replaced by any code
  // the PROFILE documents (none ship). Tests pass `kwpLogins` explicitly to pin their own.
  const kwpChannels = (profile.adaptations ?? []).filter((a) => a.transport === 'kwp');
  const kwpLocals = kwpChannels.length
    ? kwpChannels.reduce<Record<string, Record<string, number[]>>>((acc, a) => {
        (acc[a.reqHeader] ??= {})[a.did] = a.sampleValue.slice();
        return acc;
      }, {})
    : undefined;
  const kwpLoginRequired = kwpChannels.filter((a) => a.login).map((a) => a.did);
  const kwpLogins = kwpLoginSeeds(profileId, profile);
  const udsModules = (profile.modules ?? []).filter((m) => m.transport === 'uds' && m.reqHeader);
  const moduleDtcs = udsModules.length
    ? udsModules.reduce<NonNullable<SimScenario['moduleDtcs']>>((acc, m) => {
        acc[m.reqHeader as string] = (m.sampleDtcs ?? []).map((d) => ({
          bytes: [...d.bytes] as [number, number, number],
          status: d.status,
        }));
        return acc;
      }, {})
    : undefined;
  const moduleIdent = udsModules.length
    ? udsModules.reduce<NonNullable<SimScenario['moduleIdent']>>((acc, m) => {
        if (m.sampleIdent) acc[m.reqHeader as string] = { ...m.sampleIdent };
        return acc;
      }, {})
    : undefined;

  const coding = profile.codingModules?.length
    ? profile.codingModules.reduce<Record<string, Record<string, number[]>>>((acc, m) => {
        (acc[m.reqHeader] ??= {})[m.codingDid] = m.sampleCoding.slice();
        return acc;
      }, {})
    : undefined;

  // Seed the car's real, known faults (from its diagnostic history) so the default scenario is
  // realistic. Callers — the tests and the in-app DTC injector — can still override any DTC store.
  const known = profile.knownFaults ?? [];
  const faultCodes = (kind: 'stored' | 'pending' | 'permanent') =>
    known.filter((f) => (f.kind ?? 'stored') === kind).map((f) => f.code);

  // IUPR seeds (CAN cars): plausible driven-car counters; diesel -> 090B, petrol -> 0908.
  const item = (n: number) => [Math.floor(n / 256), n % 256];
  const iuprCompression =
    !kline && profile.fuel === 'diesel'
      ? [
          0x10,
          ...item(1500),
          ...item(1800),
          ...item(300),
          ...item(400),
          ...item(250),
          ...item(400),
          ...item(0),
          ...item(0),
          ...item(120),
          ...item(140),
          ...item(400),
          ...item(410),
          ...item(390),
          ...item(400),
          ...item(380),
          ...item(400),
        ]
      : undefined;
  const iuprSpark =
    !kline && profile.fuel !== 'diesel'
      ? [
          0x10,
          ...item(900),
          ...item(1000),
          ...item(400),
          ...item(500),
          ...item(0),
          ...item(0),
          ...item(420),
          ...item(500),
          ...item(0),
          ...item(0),
          ...item(380),
          ...item(500),
          ...item(0),
          ...item(0),
          ...item(200),
          ...item(500),
        ]
      : undefined;

  const monitorFrames = kline
    ? ['48 6B 10 41 0C 0C D0 5A']
    : (SIM_MONITOR_FRAMES[profileId] ?? [
        '7E8 04 41 0C 0C D0',
        '1A0 08 12 34 56 78 9A BC DE F0',
        '2C3 04 00 11 22 33',
        '7E8 03 41 0D 00',
        '5D0 05 AA BB CC DD EE',
      ]);

  const base: SimScenario = {
    protocol,
    supportedPids: profile.supportedPids,
    vin: SAMPLE_VINS[profileId] ?? SAMPLE_VINS.generic,
    // The B5.5's ECU does answer Mode 09 (VIN + Calibration ID) — confirmed on the real car.
    vinSupported: true,
    calibrationId: SAMPLE_CALIDS[profileId],
    storedDtcs: faultCodes('stored'),
    pendingDtcs: faultCodes('pending'),
    permanentDtcs: faultCodes('permanent'),
    extendedDids,
    mode06,
    moduleDids,
    coding: mergeCoding(coding, adaptationSeeds),
    moduleDtcs,
    moduleIdent,
    iuprSpark,
    iuprCompression,
    ignition: profile.fuel === 'diesel' ? 'compression' : 'spark',
    monitorFrames,
    secondaryEcus: SIM_SECONDARY_ECUS[profileId],
    kwpLocals,
    kwpLogins: Object.keys(kwpLogins).length ? kwpLogins : undefined,
    kwpLoginRequired: kwpLoginRequired.length ? kwpLoginRequired : undefined,
    latencyMs: kline ? 5 : 0,
    emitSearching: kline,
  };
  return { ...base, ...overrides };
}

/** A uint32 as 4 big-endian bytes. */
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

/** The answers of a 2021+ EU car with lifetime counters (plan 37), for any simulated profile: OBFCM
 *  `0917` (lifetime 224,680 km / 13,480.8 L), `0916` (lifetime 5,480 h run, 1,260 h idle) and PID
 *  `4E` (23,400 min since codes were cleared). No `017F` and no `01A6`: an EU 2021 car is not
 *  required to report them. Lifetime average 224,680 km / 5,480 h ≈ 41 km/h, idle ≈ 23 %. Opt-in
 *  (Settings → Developer, `withLifetimeCounters`); default scenarios carry none of it. See
 *  docs/simulator.md. */
export function lifetimeCountersPreset(): Pick<SimScenario, 'obfcm' | 'runIdle' | 'pidBytes'> & {
  extraSupportedPids: string[];
} {
  return {
    // Item count, then recent distance (÷10 km), lifetime distance, recent fuel (÷100 L), lifetime fuel.
    obfcm: [0x01, ...u32(12_500), ...u32(2_246_800), ...u32(7_500), ...u32(1_348_080)],
    // Item count, then Recent/Lifetime pairs: ignition cycles, fuelled ignition cycles, engine run
    // time (s), idle run time (s).
    runIdle: [
      0x01,
      ...[60, 9_800].flatMap(u32),
      ...[58, 9_640].flatMap(u32),
      ...[109_800, 19_728_000].flatMap(u32),
      ...[25_200, 4_536_000].flatMap(u32),
    ],
    // 23,400 min = 0x5B68.
    pidBytes: { '014e': [0x5b, 0x68] },
    extraSupportedPids: ['014E'],
  };
}

/** `scenario` answering like a 2021+ EU car with lifetime counters: the preset's answers on top
 *  (its PID bytes merged with the scenario's) and its extra PIDs added to the supported set. */
export function withLifetimeCounters(scenario: SimScenario): SimScenario {
  const { extraSupportedPids, pidBytes, ...answers } = lifetimeCountersPreset();
  return {
    ...scenario,
    ...answers,
    pidBytes: { ...scenario.pidBytes, ...pidBytes },
    supportedPids: [...new Set([...scenario.supportedPids, ...extraSupportedPids])],
  };
}

function mergeCoding(
  a?: Record<string, Record<string, number[]>>,
  b?: Record<string, Record<string, number[]>>,
): Record<string, Record<string, number[]>> | undefined {
  if (!a) return b;
  if (!b) return a;
  const out: Record<string, Record<string, number[]>> = {};
  for (const src of [a, b]) {
    for (const [header, dids] of Object.entries(src)) {
      out[header] = { ...(out[header] ?? {}), ...dids };
    }
  }
  return out;
}
