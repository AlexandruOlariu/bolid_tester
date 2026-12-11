import { assessInspection } from './inspection';
import type { MonitorStatus, Monitor } from '../obd/readiness';
import type { Dtc } from '../obd/dtc';
import { assessLifetimeUsage, type LifetimeUsage } from './lifetimeUsage';

function dtc(code: string): Dtc {
  return { code, description: code };
}

function readiness(milOn: boolean, completeFlags: boolean[]): MonitorStatus {
  const monitors: Monitor[] = completeFlags.map((complete, i) => ({
    id: `m${i}`,
    name: `Monitor ${i}`,
    supported: true,
    complete,
  }));
  return { milOn, dtcCount: 0, ignition: 'compression', monitors };
}

describe('used-car inspection', () => {
  it('passes a clean car', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [true, true, true, true, true]),
      stored: [],
      pending: [],
      permanent: [],
    });
    expect(r.verdict).toBe('pass');
    expect(r.score).toBe(100);
  });

  it('fails when the MIL is on with stored codes', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(true, [true, true, true, true, true]),
      stored: [dtc('P0299')],
      pending: [],
      permanent: [],
    });
    expect(r.verdict).toBe('fail');
    expect(r.checks.find((c) => c.id === 'mil')?.status).toBe('fail');
  });

  it('fails on a permanent (uncleared) code', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [true, true, true, true, true]),
      stored: [],
      pending: [],
      permanent: [dtc('P0401')],
    });
    expect(r.verdict).toBe('fail');
  });

  it('cautions on the recently-cleared tell (many not-ready + short distance)', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [false, false, false, false, true]),
      stored: [],
      pending: [],
      permanent: [],
      distanceSinceClearKm: 12,
    });
    expect(r.verdict).toBe('caution');
    expect(r.checks.find((c) => c.id === 'recently-cleared')).toBeTruthy();
  });

  it('treats pending codes as a caution', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [true, true, true, true, true]),
      stored: [],
      pending: [dtc('P0133')],
      permanent: [],
    });
    expect(r.verdict).toBe('caution');
  });

  it('does NOT imply tampering when distance-since-clear is unknown (PID 31 unsupported)', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [false, false, false, false, true]),
      stored: [],
      pending: [],
      permanent: [],
      // distanceSinceClearKm omitted — no positive evidence of a recent clear
    });
    expect(r.checks.find((c) => c.id === 'recently-cleared')).toBeUndefined();
    expect(r.checks.find((c) => c.id === 'readiness')?.status).toBe('info');
    expect(r.verdict).toBe('pass'); // not-ready monitors alone carry no penalty
  });

  it('does NOT warn when many monitors are not ready but distance is long', () => {
    const r = assessInspection({
      vinValid: true,
      readiness: readiness(false, [false, false, false, false, true]),
      stored: [],
      pending: [],
      permanent: [],
      distanceSinceClearKm: 4200,
    });
    expect(r.checks.find((c) => c.id === 'recently-cleared')).toBeUndefined();
    expect(r.verdict).toBe('pass');
  });
});

describe('IUPR checks', () => {
  const baseInput = {
    vinValid: true,
    readiness: null,
    stored: [],
    pending: [],
    permanent: [],
  };
  const monitors = (ratio: number | null, conditions = 400) => [
    {
      name: 'PM filter',
      completions: ratio === null ? 0 : Math.round(ratio * conditions),
      conditions,
      ratio,
    },
  ];

  it('warns on near-zero counters (recently cleared memory)', () => {
    const r = assessInspection({
      ...baseInput,
      iupr: {
        variant: 'compression',
        obdConditions: 8,
        ignitionCycles: 12,
        monitors: monitors(0.5),
      },
    });
    const c = r.checks.find((c) => c.id === 'iupr');
    expect(c?.status).toBe('warn');
    expect(c?.detail).toMatch(/recently cleared/i);
  });

  it('passes with healthy counters and flags low ratios as info', () => {
    const pass = assessInspection({
      ...baseInput,
      iupr: {
        variant: 'compression',
        obdConditions: 1500,
        ignitionCycles: 1800,
        monitors: monitors(0.75),
      },
    });
    expect(pass.checks.find((c) => c.id === 'iupr')?.status).toBe('pass');

    const info = assessInspection({
      ...baseInput,
      iupr: { variant: 'spark', obdConditions: 800, ignitionCycles: 900, monitors: monitors(0.02) },
    });
    expect(info.checks.find((c) => c.id === 'iupr')?.status).toBe('info');
  });

  it('adds no IUPR check when the ECU does not answer', () => {
    const r = assessInspection({ ...baseInput, iupr: null });
    expect(r.checks.find((c) => c.id === 'iupr')).toBeUndefined();
  });
});

describe('lifetime average speed checks (plan 37)', () => {
  const clean = {
    vinValid: true,
    readiness: readiness(false, [true, true, true, true, true]),
    stored: [],
    pending: [],
    permanent: [],
  };
  const lifetime = (over: Partial<Extract<LifetimeUsage, { kind: 'lifetime' }>> = {}) =>
    ({
      kind: 'lifetime',
      avgSpeedKmh: 42.4,
      band: 'mixed',
      distanceKm: 182000,
      distanceSource: 'odometer-pid',
      runTimeH: 4292.5,
      runTimeSource: 'pid7f',
      idleSharePct: null,
      lifetimeL100km: null,
      experimental: false,
      rollback: null,
      lowAverage: false,
      ...over,
    }) as LifetimeUsage;

  it('adds only an info check when the car reports nothing new (score unchanged)', () => {
    const r = assessInspection({
      ...clean,
      lifetime: { kind: 'unavailable', rollback: null, missing: ['runTime'] },
    });
    expect(r.verdict).toBe('pass');
    expect(r.score).toBe(100);
    expect(r.checks.find((c) => c.id === 'avg-speed')).toMatchObject({
      label: 'Lifetime average speed',
      status: 'info',
      detail: 'Not available — this car does not report lifetime engine hours.',
    });
    expect(r.checks.some((c) => c.id === 'odometer' || c.id === 'low-average')).toBe(false);
  });

  it('asks for the dashboard km when only the lifetime distance is missing', () => {
    const r = assessInspection({
      ...clean,
      lifetime: { kind: 'unavailable', rollback: null, missing: ['distance'] },
    });
    expect(r.checks.find((c) => c.id === 'avg-speed')?.detail).toBe(
      'Not available — this car does not report a lifetime distance — enter the dashboard km to get the lifetime average.',
    );
  });

  it('names both missing inputs without the dashboard-km hint when neither is reported', () => {
    const r = assessInspection({
      ...clean,
      lifetime: { kind: 'unavailable', rollback: null, missing: ['distance', 'runTime'] },
    });
    // Without engine hours the dashboard km cannot give an average, so it is not asked for.
    expect(r.checks.find((c) => c.id === 'avg-speed')?.detail).toBe(
      'Not available — this car does not report a lifetime distance; this car does not report lifetime engine hours.',
    );
    expect(r.score).toBe(100);
  });

  it('adds no avg-speed check when no lifetime assessment was given', () => {
    const r = assessInspection(clean);
    expect(r.checks.some((c) => c.id === 'avg-speed')).toBe(false);
    expect(r.lifetime).toBeNull();
  });

  it('carries the lifetime assessment on the report', () => {
    const usage = lifetime();
    expect(assessInspection({ ...clean, lifetime: usage }).lifetime).toBe(usage);
  });

  it('states the average, band and inputs for a lifetime figure', () => {
    const r = assessInspection({ ...clean, lifetime: lifetime() });
    const c = r.checks.find((c) => c.id === 'avg-speed');
    expect(c?.status).toBe('info');
    expect(c?.detail).toContain('42 km/h');
    expect(c?.detail).toContain('mixed');
    expect(c?.detail).toContain('182,000 km');
    expect(c?.detail).toContain('4,293 engine hours');
    expect(c?.detail).not.toMatch(/experimental/i);
    expect(r.score).toBe(100);
  });

  it('labels a Mode 09 figure experimental', () => {
    const r = assessInspection({
      ...clean,
      lifetime: lifetime({ distanceSource: 'obfcm', experimental: true }),
    });
    expect(r.checks.find((c) => c.id === 'avg-speed')?.detail).toMatch(/experimental/i);
  });

  it('adds the DPF/EGR wear note for a diesel used mostly in the city', () => {
    const r = assessInspection({
      ...clean,
      lifetime: lifetime({ avgSpeedKmh: 22, band: 'city' }),
    });
    expect(r.checks.find((c) => c.id === 'avg-speed')?.detail).toContain('DPF');
  });

  it('adds no DPF note for a petrol car used mostly in the city', () => {
    const r = assessInspection({
      ...clean,
      readiness: { ...clean.readiness, ignition: 'spark' },
      lifetime: lifetime({ avgSpeedKmh: 22, band: 'city' }),
    });
    expect(r.checks.find((c) => c.id === 'avg-speed')?.detail).not.toContain('DPF');
  });

  it('warns on a possible odometer rollback (score 88)', () => {
    const r = assessInspection({
      ...clean,
      lifetime: {
        kind: 'unavailable',
        rollback: { ecuKm: 245000, ecuSource: 'odometer-pid', dashboardKm: 150000 },
        missing: ['runTime'],
      },
    });
    expect(r.verdict).toBe('caution');
    expect(r.score).toBe(88);
    const c = r.checks.find((c) => c.id === 'odometer');
    expect(c).toMatchObject({ label: 'Odometer cross-check', status: 'warn' });
    expect(c?.detail).toBe(
      "Dashboard 150,000 km is lower than the engine ECU's 245,000 km — possible odometer rollback.",
    );
  });

  it('labels a rollback against the OBFCM distance experimental', () => {
    const r = assessInspection({
      ...clean,
      lifetime: {
        kind: 'unavailable',
        rollback: { ecuKm: 224680, ecuSource: 'obfcm', dashboardKm: 180000 },
        missing: ['runTime'],
      },
    });
    expect(r.checks.find((c) => c.id === 'odometer')?.detail).toBe(
      "Dashboard 180,000 km is lower than the engine ECU's 224,680 km (OBFCM, experimental) — possible odometer rollback.",
    );
  });

  it('raises no odometer warning when a corrupt OBFCM distance made the figure implausible', () => {
    const lifetime = assessLifetimeUsage({
      obfcm: {
        recentDistanceKm: null,
        lifetimeDistanceKm: 378000,
        recentFuelL: null,
        lifetimeFuelL: null,
      },
      runTime: { totalS: 1000 * 3600, idleS: null, source: 'pid7f' },
      odometerKm: null,
      dashboardKm: 120000,
      sinceClearKm: null,
      sinceClearMin: null,
    });
    const r = assessInspection({ ...clean, lifetime });
    expect(lifetime).toMatchObject({ kind: 'implausible', rollback: null });
    expect(r.checks.some((c) => c.id === 'odometer')).toBe(false);
    expect(r.verdict).toBe('pass');
  });

  it('warns on a very low average with a dashboard-typed distance', () => {
    const r = assessInspection({
      ...clean,
      lifetime: lifetime({
        avgSpeedKmh: 11,
        band: 'city',
        distanceSource: 'dashboard',
        lowAverage: true,
      }),
    });
    expect(r.verdict).toBe('caution');
    expect(r.checks.find((c) => c.id === 'low-average')).toMatchObject({
      label: 'Very low average for its engine hours',
      status: 'warn',
    });
    expect(r.checks.some((c) => c.id === 'odometer')).toBe(false);
  });

  it('says implausible instead of showing a number', () => {
    const r = assessInspection({
      ...clean,
      lifetime: {
        kind: 'implausible',
        distanceKm: 3969,
        runTimeH: 876.8,
        avgSpeedKmh: 4.5,
        experimental: false,
        rollback: null,
      },
    });
    const c = r.checks.find((c) => c.id === 'avg-speed');
    expect(c?.status).toBe('info');
    expect(c?.detail).toBe(
      'Values look implausible (3,969 km over 877 engine hours) — no average shown.',
    );
  });

  it('shows an implausible short run time to one decimal and labels Mode 09 inputs experimental', () => {
    const implausible = (runTimeH: number) =>
      assessInspection({
        ...clean,
        lifetime: {
          kind: 'implausible',
          distanceKm: 37800,
          runTimeH,
          avgSpeedKmh: null,
          experimental: true,
          rollback: null,
        },
      }).checks.find((c) => c.id === 'avg-speed')?.detail;
    expect(implausible(2)).toBe(
      'Values look implausible (37,800 km over 2.0 engine hours) — no average shown. Experimental — decoded from Mode 09 data.',
    );
    expect(implausible(0.01)).toContain('(37,800 km over <0.1 engine hours)');
  });

  it('labels a since-clear figure partial and bands it only with a long window', () => {
    const long = assessInspection({
      ...clean,
      lifetime: {
        kind: 'partial',
        avgSpeedKmh: 70,
        band: 'highway',
        distanceKm: 1400,
        runTimeH: 20,
        rollback: null,
        missing: ['runTime'],
      },
    });
    const longDetail = long.checks.find((c) => c.id === 'avg-speed')?.detail;
    expect(longDetail).toBe(
      'Not available — this car does not report lifetime engine hours; partial — only since codes ' +
        'were last cleared (1,400 km / 20 h): 70 km/h, mostly long-distance driving.',
    );

    const short = assessInspection({
      ...clean,
      lifetime: {
        kind: 'partial',
        avgSpeedKmh: 70,
        band: null,
        distanceKm: 140,
        runTimeH: 2,
        rollback: null,
        missing: ['distance'],
      },
    });
    const shortDetail = short.checks.find((c) => c.id === 'avg-speed')?.detail;
    expect(shortDetail).toContain('partial — only since codes were last cleared (140 km / 2.0 h)');
    expect(shortDetail).toContain('enter the dashboard km');
    expect(shortDetail).not.toMatch(/city|mixed|long-distance/);
    expect(short.score).toBe(100);
  });

  it('never shows a partial window as 0 h, nor the dashboard-km hint without engine hours', () => {
    const r = assessInspection({
      ...clean,
      lifetime: {
        kind: 'partial',
        avgSpeedKmh: 100,
        band: null,
        distanceKm: 1,
        runTimeH: 0.01,
        rollback: null,
        missing: ['distance', 'runTime'],
      },
    });
    const detail = r.checks.find((c) => c.id === 'avg-speed')?.detail;
    expect(detail).toContain('(1 km / <0.1 h)');
    expect(detail).not.toContain('enter the dashboard km');
  });
});
