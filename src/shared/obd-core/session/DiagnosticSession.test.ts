import { DiagnosticSession } from './DiagnosticSession';
import { MockTransport, type SimScenario } from '../transport/MockTransport';
import { buildScenario } from '../transport/scenarios';
import { getVehicleProfile } from '../../vehicles';
import { ProtocolId } from '../obd/protocols';
import { codeModule, serviceReset } from '../coding/udsCoding';
import { Transport, TransportStatus } from '../transport/Transport';
import { bytesToString, stringToBytes } from '../../lib/bytes';
import { Elm327ClosedError } from '../elm327/Elm327Client';

/** A transport that behaves like an ELM327 with no car attached: AT setup commands are answered by
 *  the chip, but the `0100` probe to the vehicle returns "UNABLE TO CONNECT" (ignition off / not
 *  plugged into a car). Used to assert connect() fails with an actionable message. */
class NoVehicleTransport implements Transport {
  status: TransportStatus = 'disconnected';
  private listeners = new Set<(b: Uint8Array) => void>();
  async connect(): Promise<void> {
    this.status = 'connected';
  }
  async disconnect(): Promise<void> {
    this.status = 'disconnected';
  }
  onData(listener: (b: Uint8Array) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  onStatusChange(): () => void {
    return () => undefined;
  }
  async write(bytes: Uint8Array): Promise<void> {
    const cmd = bytesToString(bytes)
      .replace(/[\r\n]+$/g, '')
      .trim()
      .toUpperCase();
    const body = cmd.startsWith('AT') ? 'OK' : 'UNABLE TO CONNECT';
    const out = stringToBytes(body + '\r\r>');
    for (const l of [...this.listeners]) l(out);
  }
}

interface Case {
  id: string;
  protocol: ProtocolId;
  vin: boolean;
}

const CASES: Case[] = [
  { id: 'generic', protocol: 'ISO_15765_4_CAN_11_500', vin: true },
  { id: 'golf-plus-2009-20tdi', protocol: 'ISO_15765_4_CAN_11_500', vin: true },
  { id: 'fiat-punto-2008-12', protocol: 'ISO_15765_4_CAN_11_500', vin: true },
  { id: 'passat-b55-19tdi', protocol: 'ISO_9141_2', vin: true },
];

describe('DiagnosticSession (integration via simulator)', () => {
  for (const c of CASES) {
    it(`${c.id}: connects, identifies, polls, reads & clears DTCs`, async () => {
      const profile = getVehicleProfile(c.id);
      const scenario = buildScenario(c.id, { storedDtcs: ['P0299', 'P0401'] });
      const session = new DiagnosticSession(new MockTransport(scenario), {
        commandTimeoutMs: 1000,
        firstCommandTimeoutMs: 1000,
      });

      const info = await session.connect();
      expect(info.protocol).toBe(c.protocol);

      expect([...session.effectivePids(profile.supportedPids)].sort()).toEqual(
        [...profile.supportedPids].sort(),
      );

      if (c.vin) expect(info.vin).toHaveLength(17);
      else expect(info.vin).toBeNull();

      const rpm = await session.readValue('010C');
      expect(rpm?.value).toBeCloseTo(820, 0);

      const stored = await session.readDtcs('03');
      expect(stored.map((d) => d.code).sort()).toEqual(['P0299', 'P0401']);
      expect(await session.clearDtcs()).toBe(true);
      expect(await session.readDtcs('03')).toHaveLength(0);
    });
  }

  it('fails with an actionable message when the adapter connects but the vehicle does not respond', async () => {
    const session = new DiagnosticSession(new NoVehicleTransport(), {
      commandTimeoutMs: 1000,
      firstCommandTimeoutMs: 1000,
    });
    await expect(session.connect()).rejects.toThrow(/vehicle isn’t responding/);
  });

  it('reads readiness monitors and a freeze frame after a DTC is set', async () => {
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi', { storedDtcs: ['P0299'] })),
      { commandTimeoutMs: 1000 },
    );
    await session.connect();

    const readiness = await session.readReadiness();
    expect(readiness?.milOn).toBe(true);
    expect(readiness?.dtcCount).toBe(1);
    expect(readiness?.monitors.find((m) => m.id === 'misfire')?.complete).toBe(true);

    const ff = await session.readFreezeFrame(['010C', '0105']);
    expect(ff.triggerDtc).toBe('P0299');
    expect(ff.values.find((v) => v.pid === '010C')?.value).toBeCloseTo(820, 0);
  });

  it('seeds the Golf simulator with the car’s known real faults by default', async () => {
    const profile = getVehicleProfile('golf-plus-2009-20tdi');
    expect(profile.knownFaults?.length).toBeGreaterThan(0);
    // No DTC override -> the scenario should expose the profile's real, persistent engine faults.
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      {
        commandTimeoutMs: 1000,
      },
    );
    await session.connect();
    const stored = (await session.readDtcs('03')).map((d) => d.code);
    expect(stored).toEqual(expect.arrayContaining(['P2183', 'P2015']));
    // And a generic profile stays clean.
    const generic = new DiagnosticSession(new MockTransport(buildScenario('generic')), {
      commandTimeoutMs: 1000,
    });
    await generic.connect();
    expect(await generic.readDtcs('03')).toHaveLength(0);
  });

  it('reads Mode 06 monitors on the Golf', async () => {
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      {
        commandTimeoutMs: 1000,
      },
    );
    await session.connect();
    const results = await session.readMode06('01');
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].mid).toBe(0x01);
    expect(typeof results[0].pass).toBe('boolean');
  });

  it('reads an experimental ABS module sensor on the Golf via custom addressing', async () => {
    const profile = getVehicleProfile('golf-plus-2009-20tdi');
    const sensor = profile.moduleSensors![0];
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      {
        commandTimeoutMs: 1000,
      },
    );
    await session.connect();
    await session.setHeader(sensor.reqHeader);
    await session.setRxFilter(sensor.rxFilter);
    const data = await session.readExtended(sensor.did);
    expect(data).not.toBeNull();
    expect(typeof sensor.decode(data as number[])).toBe('number');
  });

  it('codes a module on the Golf simulator: backup -> write -> verify', async () => {
    const profile = getVehicleProfile('golf-plus-2009-20tdi');
    const mod = profile.codingModules![0];
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      {
        commandTimeoutMs: 1000,
      },
    );
    await session.connect();
    await session.setHeader(mod.reqHeader);
    await session.setRxFilter(mod.rxFilter);

    const before = await session.readExtended(mod.codingDid);
    expect(before).toEqual(mod.sampleCoding);

    const newData = mod.sampleCoding.slice();
    newData[0] ^= 0x02;
    const res = await codeModule((cmd) => session.send(cmd), { did: mod.codingDid, newData });
    expect(res.backup).toEqual(mod.sampleCoding);
    expect(res.verified).toBe(true);

    const after = await session.readExtended(mod.codingDid);
    expect(after).toEqual(newData);
  });

  it('resets the service interval on the Golf simulator (routine)', async () => {
    const profile = getVehicleProfile('golf-plus-2009-20tdi');
    const sr = profile.serviceReset!;
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      {
        commandTimeoutMs: 1000,
      },
    );
    await session.connect();
    await session.setHeader(sr.reqHeader);
    await session.setRxFilter(sr.rxFilter);
    const res = await serviceReset((cmd) => session.send(cmd), {
      method: sr.method,
      routineId: sr.routineId,
    });
    expect(res.ok).toBe(true);
    expect(res.method).toBe('routine');
  });

  it('resets the service interval on the Passat simulator (KWP routine)', async () => {
    const profile = getVehicleProfile('passat-b55-19tdi');
    const sr = profile.serviceReset!;
    expect(sr.transport).toBe('kwp');
    const session = new DiagnosticSession(new MockTransport(buildScenario('passat-b55-19tdi')), {
      commandTimeoutMs: 1000,
    });
    await session.connect();
    await session.setHeader(sr.reqHeader);
    const res = await serviceReset((cmd) => session.send(cmd), {
      transport: sr.transport,
      session: sr.session,
      method: sr.method,
      routineId: sr.routineId,
    });
    expect(res.ok).toBe(true);
  });

  it('reads VIN and Calibration ID (Mode 09 PID 02/04) on the Passat', async () => {
    const session = new DiagnosticSession(new MockTransport(buildScenario('passat-b55-19tdi')), {
      commandTimeoutMs: 1000,
    });
    const info = await session.connect();
    expect(info.vin).toBe('WVWZZZ3BZ4E342958');
    expect(info.calibrationId).toBe('038906019KC 4896');
  });

  it('reads the experimental extended PID on the Golf, not on the Passat', async () => {
    const golf = new DiagnosticSession(new MockTransport(buildScenario('golf-plus-2009-20tdi')), {
      commandTimeoutMs: 1000,
    });
    await golf.connect();
    // 1701 = DPF soot mass in the Golf's diesel pack (see vehicles/golf-plus-2009-20tdi.ts).
    expect(await golf.readExtended('1701')).toEqual([0x04, 0xb0]);

    const passat = new DiagnosticSession(new MockTransport(buildScenario('passat-b55-19tdi')), {
      commandTimeoutMs: 1000,
    });
    await passat.connect();
    expect(await passat.readExtended('1701')).toBeNull();
  });

  it('disconnect() fails the reads still queued at once, and a reconnect works again (plan W2)', async () => {
    // A screen's mount reads (e.g. the DPF screen's Mode 22 refresh) can outlive the session: they
    // must fail at disconnect, not write to the closed link and time out seconds later.
    const session = new DiagnosticSession(
      new MockTransport(buildScenario('golf-plus-2009-20tdi')),
      { commandTimeoutMs: 60_000, firstCommandTimeoutMs: 60_000 },
    );
    await session.connect();
    const reads = ['1701', '1702', '1703'].map((did) =>
      session.readExtended(did).catch((e: unknown) => e),
    );
    const started = Date.now();
    await session.disconnect();
    for (const r of await Promise.all(reads)) expect(r).toBeInstanceOf(Elm327ClosedError);
    expect(Date.now() - started).toBeLessThan(1000);
    await expect(session.readExtended('1701')).rejects.toBeInstanceOf(Elm327ClosedError);

    await session.connect();
    expect(await session.readExtended('1701')).toEqual([0x04, 0xb0]);
    await session.disconnect();
  });

  // Multi-ECU (functional, headers off): a real adapter returns one line per responding ECU. The
  // Punto profile is seeded as a multi-ECU car (transport/scenarios.ts). These pin the Phase 3 / F4
  // fix — the second ECU's `43`/bitmap must never fold into the first ECU's data.
  describe('multi-ECU functional responses', () => {
    it('reads Mode 03 across two ECUs: exactly the injected set, no phantom codes', async () => {
      const scenario = buildScenario('fiat-punto-2008-12', {
        storedDtcs: ['P0301'],
        secondaryEcus: [{ supportedPids: ['0104', '010C'], storedDtcs: ['U0100'] }],
      });
      const session = new DiagnosticSession(new MockTransport(scenario), {
        commandTimeoutMs: 1000,
      });
      await session.connect();
      const stored = (await session.readDtcs('03')).map((d) => d.code).sort();
      expect(stored).toEqual(['P0301', 'U0100']);
    });

    it('merges and dedupes a code both ECUs report', async () => {
      const scenario = buildScenario('fiat-punto-2008-12', {
        storedDtcs: ['U0100', 'P0401'],
        secondaryEcus: [{ supportedPids: ['0104'], storedDtcs: ['U0100'] }],
      });
      const session = new DiagnosticSession(new MockTransport(scenario), {
        commandTimeoutMs: 1000,
      });
      await session.connect();
      const stored = (await session.readDtcs('03')).map((d) => d.code).sort();
      expect(stored).toEqual(['P0401', 'U0100']); // U0100 reported twice, surfaced once
    });

    it('a secondary ECU with no faults (43 00) contributes no phantom codes', async () => {
      // The default Punto scenario already carries a no-fault secondary ECU.
      const session = new DiagnosticSession(
        new MockTransport(buildScenario('fiat-punto-2008-12', { storedDtcs: ['P0420'] })),
        { commandTimeoutMs: 1000 },
      );
      await session.connect();
      expect((await session.readDtcs('03')).map((d) => d.code)).toEqual(['P0420']);
    });

    it('unions the supported-PID bitmap across ECUs on 0100', async () => {
      // The secondary ECU supports 0131, a PID the primary Punto set lacks — it must appear, and
      // every primary PID must still be present.
      const scenario = buildScenario('fiat-punto-2008-12', {
        secondaryEcus: [{ supportedPids: ['0104', '0131'] }],
      });
      const session = new DiagnosticSession(new MockTransport(scenario), {
        commandTimeoutMs: 1000,
      });
      const info = await session.connect();
      expect(info.supportedPids).toContain('0131');
      for (const p of getVehicleProfile('fiat-punto-2008-12').supportedPids) {
        expect(info.supportedPids).toContain(p);
      }
    });

    it('leaves single-ECU cars unchanged', async () => {
      const session = new DiagnosticSession(
        new MockTransport(buildScenario('generic', { storedDtcs: ['P0420'] })),
        { commandTimeoutMs: 1000 },
      );
      const info = await session.connect();
      expect((await session.readDtcs('03')).map((d) => d.code)).toEqual(['P0420']);
      expect(info.supportedPids.length).toBeGreaterThan(0);
    });
  });
});

describe('DiagnosticSession.exclusive', () => {
  const session = new DiagnosticSession(new MockTransport(buildScenario('generic')));

  it('runs blocks one at a time, in call order, and returns each result', async () => {
    const log: string[] = [];
    let releaseFirst!: () => void;
    const first = session.exclusive(async () => {
      log.push('first:start');
      await new Promise<void>((r) => (releaseFirst = r));
      log.push('first:end');
      return 1;
    });
    const second = session.exclusive(async () => {
      log.push('second');
      return 2;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(log).toEqual(['first:start']);
    releaseFirst();
    expect(await Promise.all([first, second])).toEqual([1, 2]);
    expect(log).toEqual(['first:start', 'first:end', 'second']);
  });

  it('a block that rejects (or throws synchronously) releases the lock for the next one', async () => {
    const failing = session.exclusive(async () => {
      throw new Error('boom');
    });
    const throwing = session.exclusive(() => {
      throw new Error('sync');
    });
    const next = session.exclusive(async () => 'ok');
    await expect(failing).rejects.toThrow('boom');
    await expect(throwing).rejects.toThrow('sync');
    await expect(next).resolves.toBe('ok');
  });
});

describe('DiagnosticSession lifetime counter reads (plan 37)', () => {
  /** `0917` payload after `49 17` from the Ross-Tech Golf 8 capture (lifetime 3969.3 km). */
  const GOLF8_OBFCM = [
    0x01, 0, 0, 0x9a, 0xb1, 0, 0, 0x9b, 0x0d, 0, 0, 0x8b, 0xf9, 0, 0, 0x8d, 0x28,
  ];
  /** PID 7F data after `41 7F`: total + idle supported, 3156608 s total, 736000 s idle. */
  const PID_7F = [0x03, 0, 0x30, 0x2a, 0x80, 0, 0x0b, 0x3b, 0x00, 0, 0, 0, 0];
  /** `0916` payload after `49 16` (SAE J1979-DA ITID 0x16): lifetime run 181545 s, idle 20231 s. */
  const RUN_IDLE = [
    0x01, 0, 0, 0, 0x77, 0, 0, 0, 0x9b, 0, 0, 0, 0x77, 0, 0, 0, 0x9b, 0x00, 0x02, 0xb7, 0x68, 0x00,
    0x02, 0xc5, 0x29, 0x00, 0x00, 0x48, 0xba, 0x00, 0x00, 0x4f, 0x07,
  ];
  const GOLF_PIDS = buildScenario('golf-plus-2009-20tdi').supportedPids;

  /** A connected session on the Golf simulator with `overrides`, logging every command sent. */
  async function golf(overrides: Partial<SimScenario> = {}) {
    const mock = new MockTransport(buildScenario('golf-plus-2009-20tdi', overrides));
    const sent: string[] = [];
    const write = mock.write.bind(mock);
    mock.write = (b: Uint8Array) => {
      sent.push(bytesToString(b).trim());
      return write(b);
    };
    const session = new DiagnosticSession(mock, {
      commandTimeoutMs: 1000,
      firstCommandTimeoutMs: 1000,
    });
    await session.connect();
    return { session, sent };
  }

  it('readObfcm decodes the lifetime counters from 0917', async () => {
    const { session } = await golf({ obfcm: GOLF8_OBFCM });
    const c = await session.readObfcm();
    expect(c?.lifetimeDistanceKm).toBeCloseTo(3969.3);
    expect(c?.lifetimeFuelL).toBeCloseTo(361.36);
  });

  it('readObfcm returns null when the car does not answer 0917', async () => {
    const { session } = await golf();
    expect(await session.readObfcm()).toBeNull();
  });

  it('readEngineRunTime reads PID 7F when 0916 gets no answer', async () => {
    const { session } = await golf({
      supportedPids: [...GOLF_PIDS, '017F'],
      pidBytes: { '017f': PID_7F },
    });
    expect(session.supportedPids).toContain('017F');
    expect(await session.readEngineRunTime()).toEqual({
      totalS: 3156608,
      idleS: 736000,
      source: 'pid7f',
    });
  });

  it('readEngineRunTime prefers the Mode 09 0916 lifetime run/idle time', async () => {
    const { session, sent } = await golf({
      runIdle: RUN_IDLE,
      supportedPids: [...GOLF_PIDS, '017F'],
      pidBytes: { '017f': PID_7F },
    });
    expect(await session.readEngineRunTime()).toEqual({
      totalS: 181545,
      idleS: 20231,
      source: 'mode09',
    });
    expect(sent).not.toContain('017F');
  });

  it('readEngineRunTime falls through to PID 7F when 0916 reads all zeros', async () => {
    const zeros = [0x01, ...new Array<number>(32).fill(0)];
    const { session, sent } = await golf({
      runIdle: zeros,
      supportedPids: [...GOLF_PIDS, '017F'],
      pidBytes: { '017f': PID_7F },
    });
    expect(await session.readEngineRunTime()).toEqual({
      totalS: 3156608,
      idleS: 736000,
      source: 'pid7f',
    });
    expect(sent).toEqual(expect.arrayContaining(['0916', '017F']));
  });

  it('readEngineRunTime ignores a 017F answer that is not 41 7F', async () => {
    const { session, sent } = await golf({ supportedPids: [...GOLF_PIDS, '017F'] });
    // The ECU answers 017F with an unrelated 20-byte frame (here the VIN's `49 02 01 …`), whose
    // bytes after the first two would otherwise decode as a PID 7F run time.
    const client = (session as unknown as { client: { command(cmd: string): Promise<unknown> } })
      .client;
    const command = client.command.bind(client);
    client.command = (cmd: string) => command(cmd === '017F' ? '0902' : cmd);
    expect(await session.readEngineRunTime()).toBeNull();
    expect(sent).toContain('0902');
  });

  it('readEngineRunTime returns null when neither 0916 nor PID 7F answers', async () => {
    const { session } = await golf({ supportedPids: [...GOLF_PIDS, '017F'] });
    expect(await session.readEngineRunTime()).toBeNull();
  });

  it('readEngineRunTime does not send 017F when the discovered PIDs exclude it', async () => {
    const { session, sent } = await golf({ pidBytes: { '017f': PID_7F } });
    expect(session.supportedPids.length).toBeGreaterThan(0);
    expect(await session.readEngineRunTime()).toBeNull();
    expect(sent).toContain('0916');
    expect(sent).not.toContain('017F');
  });
});
