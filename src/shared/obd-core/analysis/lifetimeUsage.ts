/** Pure lifetime average-speed assessment for the used-car inspection. Lifetime distance ÷ lifetime
 *  engine run time says how the car was driven (city / mixed / highway), and cross-checked against
 *  the dashboard km the user typed it can hint at an odometer rollback. See
 *  docs/superpowers/specs/2026-12-11-lifetime-average-speed-design.md.
 *
 *  Sources, first available wins — distance: OBFCM lifetime (Mode 09 `0917`) → PID A6 odometer →
 *  dashboard km typed by the user; run time: the caller's single `EngineRunTime` (Mode 09 `0916` or
 *  PID 7F). Every number is a ratio of values the car reported or the user typed — nothing is
 *  estimated. Without a lifetime pair it falls back to the partial since-codes-cleared figure
 *  (PID 31 ÷ PID 4E), which is always labelled partial. */

import type { ObfcmCounters } from '../obd/obfcm';
import type { EngineRunTime } from '../obd/engineRunTime';

export type UsageBand = 'city' | 'mixed' | 'highway';
export type DistanceSource = 'obfcm' | 'odometer-pid' | 'dashboard';

export interface LifetimeUsageInput {
  obfcm: ObfcmCounters | null;
  runTime: EngineRunTime | null;
  /** Mode 01 PID A6 odometer (km). */
  odometerKm: number | null;
  /** Dashboard km typed by the user. */
  dashboardKm: number | null;
  /** Mode 01 PID 31 — distance since DTCs were cleared (km). */
  sinceClearKm: number | null;
  /** Mode 01 PID 4E — engine run time since DTCs were cleared (min). */
  sinceClearMin: number | null;
}

/** The lifetime inputs that were not available, distance first. */
export type MissingLifetimeInput = 'distance' | 'runTime';

/** Where the car's own distance came from (the dashboard km never counts as the car's). */
export type CarDistanceSource = Exclude<DistanceSource, 'dashboard'>;

/** Dashboard km lower than the car's own distance by more than the tolerance. */
export type OdometerRollback = {
  ecuKm: number;
  /** OBFCM (Mode 09, experimental) or the PID A6 odometer. */
  ecuSource: CarDistanceSource;
  dashboardKm: number;
} | null;

export type LifetimeUsage =
  | {
      kind: 'lifetime';
      avgSpeedKmh: number;
      band: UsageBand;
      distanceKm: number;
      distanceSource: DistanceSource;
      runTimeH: number;
      runTimeSource: EngineRunTime['source'];
      idleSharePct: number | null;
      lifetimeL100km: number | null;
      /** A Mode 09 value (OBFCM distance or `0916` run time) fed the figure. */
      experimental: boolean;
      rollback: OdometerRollback;
      /** Very low average with a dashboard-typed distance. */
      lowAverage: boolean;
    }
  | {
      kind: 'implausible';
      distanceKm: number;
      runTimeH: number;
      avgSpeedKmh: number | null;
      /** A Mode 09 value (OBFCM distance or `0916` run time) fed the refused figure. */
      experimental: boolean;
      /** Always null: the distance was the car's own, and an implausible pair discredits it, so it
       *  is not cross-checked against the dashboard km. */
      rollback: null;
    }
  | {
      kind: 'partial';
      avgSpeedKmh: number;
      /** Null when the since-clear window is too short to characterise usage. */
      band: UsageBand | null;
      distanceKm: number;
      runTimeH: number;
      rollback: OdometerRollback;
      /** Why there is no lifetime figure. */
      missing: MissingLifetimeInput[];
    }
  | { kind: 'unavailable'; rollback: OdometerRollback; missing: MissingLifetimeInput[] };

/** Every threshold of the assessment, in one place. */
export const LIFETIME_LIMITS = {
  /** Refuse an average above this (km/h). */
  maxKmh: 130,
  /** Refuse an average below this (km/h) — only when the distance came from the car. */
  minKmh: 5,
  /** Refuse a distance below this (km). */
  minKm: 100,
  /** Refuse a run time below this (h). */
  minH: 1,
  /** Average below this (km/h) is mostly city. */
  cityBelow: 30,
  /** Average above this (km/h) is mostly highway. */
  highwayAbove: 60,
  /** Dashboard-distance average below this (km/h) is flagged. */
  lowAverageBelow: 15,
  /** Rollback tolerance: at least this many km … */
  rollbackMinKm: 1000,
  /** … or this percentage of the ECU distance, whichever is larger. */
  rollbackPct: 2,
  /** A partial figure gets a band only when its window is at least this long (km). */
  partialBandMinKm: 1000,
  /** A partial figure needs a window of at least this long (km). */
  partialMinKm: 1,
  /** PIDs 31 (km) and 4E (min) saturate at this value: a counter at or above it is not a reading. */
  sinceClearMax: 0xffff,
  /** Lifetime consumption outside this range (L/100 km) is not shown. */
  minL100km: 2,
  maxL100km: 40,
} as const;

const L = LIFETIME_LIMITS;

/** A positive, finite reported value; anything else counts as not reported. */
function positive(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function bandOf(kmh: number): UsageBand {
  if (kmh < L.cityBelow) return 'city';
  if (kmh > L.highwayAbove) return 'highway';
  return 'mixed';
}

/** Distance the car itself reports: OBFCM lifetime, else PID A6. */
function carDistance(i: LifetimeUsageInput): { km: number; source: CarDistanceSource } | null {
  const obfcmKm = i.obfcm?.lifetimeDistanceKm;
  if (positive(obfcmKm)) return { km: obfcmKm, source: 'obfcm' };
  if (positive(i.odometerKm)) return { km: i.odometerKm, source: 'odometer-pid' };
  return null;
}

function rollbackOf(
  car: { km: number; source: CarDistanceSource } | null,
  dashboardKm: number | null,
): OdometerRollback {
  if (!car || !positive(dashboardKm)) return null;
  const tolerance = Math.max(L.rollbackMinKm, (car.km * L.rollbackPct) / 100);
  return car.km - dashboardKm > tolerance
    ? { ecuKm: car.km, ecuSource: car.source, dashboardKm }
    : null;
}

function partialOrUnavailable(
  i: LifetimeUsageInput,
  rollback: OdometerRollback,
  missing: MissingLifetimeInput[],
): LifetimeUsage {
  const km = i.sinceClearKm;
  const min = i.sinceClearMin;
  if (
    positive(km) &&
    km >= L.partialMinKm &&
    km < L.sinceClearMax &&
    positive(min) &&
    min < L.sinceClearMax
  ) {
    const runTimeH = min / 60;
    const avgSpeedKmh = km / runTimeH;
    if (avgSpeedKmh <= L.maxKmh) {
      const band = km >= L.partialBandMinKm ? bandOf(avgSpeedKmh) : null;
      return { kind: 'partial', avgSpeedKmh, band, distanceKm: km, runTimeH, rollback, missing };
    }
  }
  return { kind: 'unavailable', rollback, missing };
}

/** Assess lifetime usage from whatever distance / run-time sources the car (and user) gave. */
export function assessLifetimeUsage(i: LifetimeUsageInput): LifetimeUsage {
  const car = carDistance(i);
  const rollback = rollbackOf(car, i.dashboardKm);
  const distance =
    car ?? (positive(i.dashboardKm) ? { km: i.dashboardKm, source: 'dashboard' as const } : null);
  const runTime = i.runTime && positive(i.runTime.totalS) ? i.runTime : null;
  if (!distance || !runTime) {
    const missing: MissingLifetimeInput[] = [];
    if (!distance) missing.push('distance');
    if (!runTime) missing.push('runTime');
    return partialOrUnavailable(i, rollback, missing);
  }

  const distanceKm = distance.km;
  const runTimeH = runTime.totalS / 3600;
  const avgSpeedKmh = distanceKm / runTimeH;
  const fromCar = distance.source !== 'dashboard';
  const experimental = distance.source === 'obfcm' || runTime.source === 'mode09';
  if (
    distanceKm < L.minKm ||
    runTimeH < L.minH ||
    avgSpeedKmh > L.maxKmh ||
    (fromCar && avgSpeedKmh < L.minKmh)
  ) {
    return { kind: 'implausible', distanceKm, runTimeH, avgSpeedKmh, experimental, rollback: null };
  }

  const lifetimeFuelL = i.obfcm?.lifetimeFuelL;
  const l100km =
    distance.source === 'obfcm' && positive(lifetimeFuelL)
      ? (lifetimeFuelL / distanceKm) * 100
      : null;
  const idleS = runTime.idleS;
  return {
    kind: 'lifetime',
    avgSpeedKmh,
    band: bandOf(avgSpeedKmh),
    distanceKm,
    distanceSource: distance.source,
    runTimeH,
    runTimeSource: runTime.source,
    idleSharePct: idleS === null || idleS > runTime.totalS ? null : (idleS / runTime.totalS) * 100,
    lifetimeL100km:
      l100km !== null && l100km >= L.minL100km && l100km <= L.maxL100km ? l100km : null,
    experimental,
    rollback,
    lowAverage: distance.source === 'dashboard' && avgSpeedKmh < L.lowAverageBelow,
  };
}
