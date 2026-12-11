import { assessLifetimeUsage, LIFETIME_LIMITS, type LifetimeUsageInput } from './lifetimeUsage';
import type { ObfcmCounters } from '../obd/obfcm';
import type { EngineRunTime } from '../obd/engineRunTime';

const NONE: LifetimeUsageInput = {
  obfcm: null,
  runTime: null,
  odometerKm: null,
  dashboardKm: null,
  sinceClearKm: null,
  sinceClearMin: null,
};

function obfcm(
  lifetimeDistanceKm: number | null,
  lifetimeFuelL: number | null = null,
): ObfcmCounters {
  return { recentDistanceKm: null, lifetimeDistanceKm, recentFuelL: null, lifetimeFuelL };
}

function hours(h: number, source: EngineRunTime['source'] = 'pid7f', idleS: number | null = null) {
  return { totalS: h * 3600, idleS, source };
}

function lifetime(input: Partial<LifetimeUsageInput>) {
  const r = assessLifetimeUsage({ ...NONE, ...input });
  if (r.kind !== 'lifetime') throw new Error(`expected lifetime, got ${r.kind}`);
  return r;
}

describe('lifetime usage', () => {
  it('computes the lifetime average from OBFCM distance and PID 7F run time', () => {
    const r = lifetime({
      obfcm: obfcm(224680),
      runTime: { totalS: 19728000, idleS: 4537440, source: 'pid7f' },
    });
    expect(r.avgSpeedKmh).toBeCloseTo(41.0, 1);
    expect(r.band).toBe('mixed');
    expect(r.idleSharePct).toBeCloseTo(23, 1);
    expect(r.experimental).toBe(true);
    expect(r.distanceSource).toBe('obfcm');
    expect(r.runTimeSource).toBe('pid7f');
    expect(r.distanceKm).toBe(224680);
    expect(r.runTimeH).toBeCloseTo(5480, 6);
    expect(r.rollback).toBeNull();
    expect(r.lowAverage).toBe(false);
  });

  it('derives lifetime L/100 km from OBFCM lifetime fuel and distance', () => {
    const r = lifetime({ obfcm: obfcm(224680, 13480.8), runTime: hours(5480) });
    expect(r.lifetimeL100km).toBeCloseTo(6.0, 3);
  });

  it('gives no L/100 km without OBFCM lifetime fuel', () => {
    expect(lifetime({ obfcm: obfcm(224680), runTime: hours(5480) }).lifetimeL100km).toBeNull();
    expect(lifetime({ odometerKm: 224680, runTime: hours(5480) }).lifetimeL100km).toBeNull();
  });

  it('bands at the 30 and 60 km/h edges', () => {
    const band = (kmh: number) => lifetime({ odometerKm: kmh * 1000, runTime: hours(1000) }).band;
    expect(band(29.9)).toBe('city');
    expect(band(30)).toBe('mixed');
    expect(band(60)).toBe('mixed');
    expect(band(60.1)).toBe('highway');
  });

  it('falls back to the PID A6 odometer when OBFCM lifetime distance is not available', () => {
    const r = lifetime({ obfcm: obfcm(null), odometerKm: 200000, runTime: hours(5000) });
    expect(r.distanceSource).toBe('odometer-pid');
    expect(r.distanceKm).toBe(200000);
    expect(r.experimental).toBe(false);
  });

  it('falls back to the dashboard km when the car reports no distance', () => {
    const r = lifetime({ dashboardKm: 224680, runTime: hours(5480) });
    expect(r.distanceSource).toBe('dashboard');
    expect(r.experimental).toBe(false);
    expect(r.rollback).toBeNull();
  });

  it('marks a Mode 09 run time as experimental', () => {
    const r = lifetime({ odometerKm: 200000, runTime: hours(5000, 'mode09') });
    expect(r.runTimeSource).toBe('mode09');
    expect(r.experimental).toBe(true);
  });

  it('reports no idle share without idle time', () => {
    expect(lifetime({ odometerKm: 200000, runTime: hours(5000) }).idleSharePct).toBeNull();
  });

  it('reports no idle share when the idle time exceeds the run time', () => {
    const runTime = { totalS: 5000 * 3600, idleS: 5001 * 3600, source: 'pid7f' as const };
    expect(lifetime({ odometerKm: 200000, runTime }).idleSharePct).toBeNull();
    const equal = { totalS: 5000 * 3600, idleS: 5000 * 3600, source: 'pid7f' as const };
    expect(lifetime({ odometerKm: 200000, runTime: equal }).idleSharePct).toBe(100);
  });

  it('gives no L/100 km outside 2-40 L/100 km', () => {
    const l100 = (fuelL: number) =>
      lifetime({ obfcm: obfcm(100000, fuelL), runTime: hours(2500) }).lifetimeL100km;
    expect(l100(1999)).toBeNull();
    expect(l100(2000)).toBeCloseTo(2, 6);
    expect(l100(40000)).toBeCloseTo(40, 6);
    expect(l100(40001)).toBeNull();
  });

  it('refuses Tiguan-like garbage (378 km/h)', () => {
    const r = assessLifetimeUsage({ ...NONE, odometerKm: 37800, runTime: hours(100) });
    expect(r).toMatchObject({
      kind: 'implausible',
      distanceKm: 37800,
      runTimeH: 100,
      experimental: false,
    });
    if (r.kind === 'implausible') expect(r.avgSpeedKmh).toBeCloseTo(378, 6);
  });

  it('marks an implausible figure experimental when a Mode 09 value fed it', () => {
    const fromObfcm = assessLifetimeUsage({ ...NONE, obfcm: obfcm(37800), runTime: hours(100) });
    expect(fromObfcm).toMatchObject({ kind: 'implausible', experimental: true });
    const fromMode09 = assessLifetimeUsage({
      ...NONE,
      odometerKm: 37800,
      runTime: hours(100, 'mode09'),
    });
    expect(fromMode09).toMatchObject({ kind: 'implausible', experimental: true });
  });

  it('refuses a car-reported average below 5 km/h', () => {
    expect(assessLifetimeUsage({ ...NONE, odometerKm: 400, runTime: hours(100) }).kind).toBe(
      'implausible',
    );
    expect(assessLifetimeUsage({ ...NONE, obfcm: obfcm(400), runTime: hours(100) }).kind).toBe(
      'implausible',
    );
  });

  it('does not refuse a dashboard average below 5 km/h but flags it as low', () => {
    const r = lifetime({ dashboardKm: 400, runTime: hours(100) });
    expect(r.avgSpeedKmh).toBeCloseTo(4, 6);
    expect(r.lowAverage).toBe(true);
    expect(r.band).toBe('city');
  });

  it('flags a dashboard average below 15 km/h only', () => {
    expect(lifetime({ dashboardKm: 14900, runTime: hours(1000) }).lowAverage).toBe(true);
    expect(lifetime({ dashboardKm: 15000, runTime: hours(1000) }).lowAverage).toBe(false);
    expect(lifetime({ odometerKm: 10000, runTime: hours(1000) }).lowAverage).toBe(false);
  });

  it('refuses a distance under 100 km', () => {
    expect(assessLifetimeUsage({ ...NONE, odometerKm: 90, runTime: hours(2) }).kind).toBe(
      'implausible',
    );
  });

  it('refuses a run time under 1 h', () => {
    // 100 km / 0.9 h ≈ 111 km/h: within every other limit, refused only by the 1 h gate.
    expect(assessLifetimeUsage({ ...NONE, odometerKm: 100, runTime: hours(0.9) }).kind).toBe(
      'implausible',
    );
    expect(assessLifetimeUsage({ ...NONE, odometerKm: 100, runTime: hours(1) }).kind).toBe(
      'lifetime',
    );
  });

  it('treats a zero run time as no run time, never dividing by zero', () => {
    const r = assessLifetimeUsage({ ...NONE, odometerKm: 200000, runTime: hours(0) });
    expect(r).toEqual({ kind: 'unavailable', rollback: null, missing: ['runTime'] });
  });

  describe('odometer rollback cross-check', () => {
    const rollback = (ecuKm: number, dashboardKm: number) =>
      lifetime({ odometerKm: ecuKm, dashboardKm, runTime: hours(5000) }).rollback;

    it('flags a dashboard well below the ECU distance', () => {
      expect(rollback(224680, 180000)).toEqual({
        ecuKm: 224680,
        ecuSource: 'odometer-pid',
        dashboardKm: 180000,
      });
    });

    it('tolerates a gap under 1,000 km', () => {
      expect(rollback(224680, 224000)).toBeNull();
    });

    it('flags a gap above 2 % of the ECU distance', () => {
      expect(rollback(100000, 97500)).toEqual({
        ecuKm: 100000,
        ecuSource: 'odometer-pid',
        dashboardKm: 97500,
      });
    });

    it('tolerates a gap under 2 % of the ECU distance', () => {
      expect(rollback(60000, 59100)).toBeNull();
    });

    it('ignores a dashboard higher than the ECU distance', () => {
      expect(rollback(100000, 150000)).toBeNull();
    });

    it('cross-checks against OBFCM distance while OBFCM feeds the average', () => {
      const r = lifetime({ obfcm: obfcm(224680), dashboardKm: 180000, runTime: hours(5480) });
      expect(r.distanceSource).toBe('obfcm');
      expect(r.rollback).toEqual({ ecuKm: 224680, ecuSource: 'obfcm', dashboardKm: 180000 });
    });

    it('cross-checks even without a run time', () => {
      const r = assessLifetimeUsage({ ...NONE, obfcm: obfcm(224680), dashboardKm: 180000 });
      expect(r).toEqual({
        kind: 'unavailable',
        rollback: { ecuKm: 224680, ecuSource: 'obfcm', dashboardKm: 180000 },
        missing: ['runTime'],
      });
    });

    it('does not cross-check against a car distance that made the result implausible', () => {
      // Corrupt OBFCM: 378,000 km over 1,000 h = 378 km/h.
      const r = assessLifetimeUsage({
        ...NONE,
        obfcm: obfcm(378000),
        dashboardKm: 120000,
        runTime: hours(1000),
      });
      expect(r).toMatchObject({ kind: 'implausible', distanceKm: 378000, rollback: null });
      const fromA6 = assessLifetimeUsage({
        ...NONE,
        odometerKm: 37800,
        dashboardKm: 20000,
        runTime: hours(100),
      });
      expect(fromA6).toMatchObject({ kind: 'implausible', rollback: null });
    });
  });

  describe('partial (since codes cleared) fallback', () => {
    it('uses PIDs 31 and 4E when there is no lifetime run time', () => {
      const r = assessLifetimeUsage({ ...NONE, sinceClearKm: 18300, sinceClearMin: 23400 });
      expect(r.kind).toBe('partial');
      if (r.kind !== 'partial') return;
      expect(r.avgSpeedKmh).toBeCloseTo(46.9, 1);
      expect(r.band).toBe('mixed');
      expect(r.distanceKm).toBe(18300);
      expect(r.runTimeH).toBeCloseTo(390, 6);
      expect(r.rollback).toBeNull();
    });

    it('gives no band for a window under 1,000 km', () => {
      const r = assessLifetimeUsage({ ...NONE, sinceClearKm: 600, sinceClearMin: 900 });
      expect(r).toMatchObject({ kind: 'partial', band: null, distanceKm: 600 });
    });

    it('is unavailable above 130 km/h', () => {
      const r = assessLifetimeUsage({ ...NONE, sinceClearKm: 600, sinceClearMin: 60 });
      expect(r.kind).toBe('unavailable');
    });

    it('is unavailable when PID 31 or PID 4E is saturated at 65,535', () => {
      const saturatedKm = assessLifetimeUsage({
        ...NONE,
        sinceClearKm: 65535,
        sinceClearMin: 65520,
      });
      expect(saturatedKm).toEqual({
        kind: 'unavailable',
        rollback: null,
        missing: ['distance', 'runTime'],
      });
      const saturatedMin = assessLifetimeUsage({
        ...NONE,
        sinceClearKm: 60000,
        sinceClearMin: 65535,
      });
      expect(saturatedMin.kind).toBe('unavailable');
      const below = assessLifetimeUsage({ ...NONE, sinceClearKm: 65534, sinceClearMin: 65534 });
      expect(below.kind).toBe('partial');
    });

    it('is unavailable under 1 km', () => {
      const r = assessLifetimeUsage({ ...NONE, sinceClearKm: 0.5, sinceClearMin: 30 });
      expect(r.kind).toBe('unavailable');
    });

    it('is unavailable without time since clear', () => {
      expect(assessLifetimeUsage({ ...NONE, sinceClearKm: 600, sinceClearMin: 0 }).kind).toBe(
        'unavailable',
      );
      expect(assessLifetimeUsage({ ...NONE, sinceClearKm: 600 }).kind).toBe('unavailable');
    });

    it('is used when there is a run time but no distance', () => {
      const r = assessLifetimeUsage({
        ...NONE,
        runTime: hours(5000),
        sinceClearKm: 18300,
        sinceClearMin: 23400,
      });
      expect(r).toMatchObject({ kind: 'partial', missing: ['distance'] });
    });

    it('records what was missing on a partial result', () => {
      const r = assessLifetimeUsage({ ...NONE, sinceClearKm: 18300, sinceClearMin: 23400 });
      expect(r).toMatchObject({ kind: 'partial', missing: ['distance', 'runTime'] });
    });
  });

  it('is unavailable with nothing', () => {
    expect(assessLifetimeUsage(NONE)).toEqual({
      kind: 'unavailable',
      rollback: null,
      missing: ['distance', 'runTime'],
    });
  });

  describe('what was missing', () => {
    it('is the distance when only PID 7F run time is reported', () => {
      expect(assessLifetimeUsage({ ...NONE, runTime: hours(5000) })).toEqual({
        kind: 'unavailable',
        rollback: null,
        missing: ['distance'],
      });
    });

    it('is the run time when only the OBFCM distance is reported', () => {
      expect(assessLifetimeUsage({ ...NONE, obfcm: obfcm(224680) })).toEqual({
        kind: 'unavailable',
        rollback: null,
        missing: ['runTime'],
      });
    });

    it('is the run time when the dashboard km stands in for the distance', () => {
      expect(assessLifetimeUsage({ ...NONE, dashboardKm: 150000 })).toMatchObject({
        kind: 'unavailable',
        missing: ['runTime'],
      });
    });
  });

  it('keeps every threshold in LIFETIME_LIMITS', () => {
    expect(LIFETIME_LIMITS).toEqual({
      maxKmh: 130,
      minKmh: 5,
      minKm: 100,
      minH: 1,
      cityBelow: 30,
      highwayAbove: 60,
      lowAverageBelow: 15,
      rollbackMinKm: 1000,
      rollbackPct: 2,
      partialBandMinKm: 1000,
      partialMinKm: 1,
      sinceClearMax: 0xffff,
      minL100km: 2,
      maxL100km: 40,
    });
  });
});
