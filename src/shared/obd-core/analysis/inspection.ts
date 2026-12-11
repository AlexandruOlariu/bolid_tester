/** Pure "used-car inspection" assessment. Given a one-shot diagnostic snapshot (readiness monitors,
 *  DTCs by kind, freeze frame, VIN validity, distance since codes cleared) it produces a verdict with
 *  per-check detail. All standard OBD2 — no manufacturer access. See docs/features/used-car-inspection.md.
 *
 *  The headline check is the "recently-cleared" heuristic: a seller can clear fault codes right before
 *  a viewing, but that also resets the emissions readiness monitors, which then take a full drive cycle
 *  to re-complete. Many not-ready monitors + no stored codes + a tiny distance-since-clear is a classic
 *  tell that codes were wiped to hide a fault.
 *
 *  The lifetime average speed (plan 37, `assessLifetimeUsage`) adds an `info` check on how the car
 *  was driven, plus `warn` checks for an odometer rollback and a very low dashboard-km average. */

import type { MonitorStatus } from '../obd/readiness';
import type { Dtc } from '../obd/dtc';
import { IuprReport } from '../obd/iupr';
import type { LifetimeUsage, MissingLifetimeInput, UsageBand } from './lifetimeUsage';

export interface InspectionInput {
  vinValid: boolean | null;
  readiness: MonitorStatus | null;
  stored: Dtc[];
  pending: Dtc[];
  permanent: Dtc[];
  freezeFramePresent?: boolean | null;
  /** Mode 01 PID 31 — distance travelled since DTCs were cleared (km), if available. */
  distanceSinceClearKm?: number | null;
  /** In-use performance ratios (Mode 09 08/0B), if the ECU answers. */
  iupr?: IuprReport | null;
  /** Lifetime average-speed assessment (`assessLifetimeUsage`); omitted → no avg-speed check. */
  lifetime?: LifetimeUsage | null;
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info';

export interface InspectionCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
}

export type Verdict = 'pass' | 'caution' | 'fail';

export interface InspectionReport {
  verdict: Verdict;
  score: number; // 0–100
  checks: InspectionCheck[];
  /** The lifetime average-speed assessment the checks were built from, if one was given. */
  lifetime: LifetimeUsage | null;
}

const PENALTY: Record<CheckStatus, number> = { pass: 0, info: 0, warn: 12, fail: 30 };

function notReadyCount(r: MonitorStatus): { notReady: number; supported: number } {
  const supported = r.monitors.filter((m) => m.supported);
  return { notReady: supported.filter((m) => !m.complete).length, supported: supported.length };
}

const BAND_TEXT: Record<UsageBand, string> = {
  city: 'mostly city driving',
  mixed: 'mixed driving',
  highway: 'mostly long-distance driving',
};

const DISTANCE_SOURCE_TEXT = {
  obfcm: 'lifetime distance (OBFCM)',
  'odometer-pid': 'odometer (PID A6)',
  dashboard: 'dashboard km you entered',
} as const;

const RUN_TIME_SOURCE_TEXT = { mode09: 'Mode 09', pid7f: 'PID 7F' } as const;

const MISSING_TEXT: Record<MissingLifetimeInput, string> = {
  distance: 'this car does not report a lifetime distance',
  runTime: 'this car does not report lifetime engine hours',
};

/** Why there is no lifetime figure, e.g. "Not available — this car does not report …". The
 *  dashboard km is asked for only when the engine hours are there: without them it cannot help. */
function notAvailable(missing: MissingLifetimeInput[]): string {
  const hint = missing.includes('runTime')
    ? ''
    : ' — enter the dashboard km to get the lifetime average';
  return `Not available — ${missing.map((m) => MISSING_TEXT[m]).join('; ')}${hint}`;
}

/** A whole number with thousands separators, e.g. "224,680". */
function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Whole km with thousands separators, e.g. "224,680 km". */
function km(n: number): string {
  return `${grouped(n)} km`;
}

/** Engine hours for a check row: one decimal below 10 h, whole hours with separators above,
 *  never "0" — e.g. "5,480", "2.0", "<0.1". */
function hours(h: number): string {
  if (h >= 9.95) return grouped(h);
  return h < 0.05 ? '<0.1' : h.toFixed(1);
}

const EXPERIMENTAL_NOTE = 'Experimental — decoded from Mode 09 data.';

/** The `info` avg-speed check plus any tampering `warn`s for a lifetime assessment. */
function lifetimeChecks(u: LifetimeUsage, diesel: boolean): InspectionCheck[] {
  const checks: InspectionCheck[] = [];
  const label = 'Lifetime average speed';
  const h = (n: number) => `${hours(n)} engine hours`;
  if (u.kind === 'lifetime') {
    const parts = [
      `${Math.round(u.avgSpeedKmh)} km/h — ${BAND_TEXT[u.band]} (${km(u.distanceKm)} from the ${
        DISTANCE_SOURCE_TEXT[u.distanceSource]
      } over ${h(u.runTimeH)} from ${RUN_TIME_SOURCE_TEXT[u.runTimeSource]}).`,
    ];
    if (u.idleSharePct !== null) parts.push(`${Math.round(u.idleSharePct)}% of it idling.`);
    if (u.lifetimeL100km !== null)
      parts.push(`Lifetime consumption ${u.lifetimeL100km.toFixed(1)} L/100 km.`);
    if (u.band === 'city' && diesel)
      parts.push(
        'Mostly-city use on a diesel wears the DPF and EGR — check the DPF soot load and regeneration history.',
      );
    if (u.experimental) parts.push(EXPERIMENTAL_NOTE);
    checks.push({ id: 'avg-speed', label, status: 'info', detail: parts.join(' ') });
  } else if (u.kind === 'implausible') {
    checks.push({
      id: 'avg-speed',
      label,
      status: 'info',
      detail: [
        `Values look implausible (${km(u.distanceKm)} over ${h(u.runTimeH)}) — no average shown.`,
        ...(u.experimental ? [EXPERIMENTAL_NOTE] : []),
      ].join(' '),
    });
  } else if (u.kind === 'partial') {
    const band = u.band ? `, ${BAND_TEXT[u.band]}` : '';
    checks.push({
      id: 'avg-speed',
      label,
      status: 'info',
      detail: `${notAvailable(u.missing)}; partial — only since codes were last cleared (${km(
        u.distanceKm,
      )} / ${hours(u.runTimeH)} h): ${Math.round(u.avgSpeedKmh)} km/h${band}.`,
    });
  } else {
    checks.push({
      id: 'avg-speed',
      label,
      status: 'info',
      detail: `${notAvailable(u.missing)}.`,
    });
  }

  if (u.rollback) {
    const ecuNote = u.rollback.ecuSource === 'obfcm' ? ' (OBFCM, experimental)' : '';
    checks.push({
      id: 'odometer',
      label: 'Odometer cross-check',
      status: 'warn',
      detail: `Dashboard ${km(u.rollback.dashboardKm)} is lower than the engine ECU's ${km(
        u.rollback.ecuKm,
      )}${ecuNote} — possible odometer rollback.`,
    });
  }
  if (u.kind === 'lifetime' && u.lowAverage) {
    checks.push({
      id: 'low-average',
      label: 'Very low average for its engine hours',
      status: 'warn',
      detail: `${Math.round(u.avgSpeedKmh)} km/h from the dashboard km over ${h(
        u.runTimeH,
      )} — extreme city use, or the odometer may have been rolled back.`,
    });
  }
  return checks;
}

/** Assess a used-car snapshot. */
export function assessInspection(i: InspectionInput): InspectionReport {
  const checks: InspectionCheck[] = [];

  // Malfunction indicator lamp.
  if (i.readiness) {
    checks.push(
      i.readiness.milOn
        ? {
            id: 'mil',
            label: 'Check-engine light',
            status: 'fail',
            detail: 'MIL is ON — an emissions fault is currently stored.',
          }
        : { id: 'mil', label: 'Check-engine light', status: 'pass', detail: 'MIL is off.' },
    );
  } else {
    checks.push({
      id: 'mil',
      label: 'Check-engine light',
      status: 'info',
      detail: 'Readiness not read.',
    });
  }

  // Stored / confirmed DTCs.
  checks.push(
    i.stored.length > 0
      ? {
          id: 'stored',
          label: 'Stored fault codes',
          status: 'fail',
          detail: `${i.stored.length} stored: ${i.stored.map((d) => d.code).join(', ')}`,
        }
      : { id: 'stored', label: 'Stored fault codes', status: 'pass', detail: 'None stored.' },
  );

  // Permanent DTCs — cannot be cleared by a tool/battery pull; a real, current emissions fault.
  if (i.permanent.length > 0) {
    checks.push({
      id: 'permanent',
      label: 'Permanent codes',
      status: 'fail',
      detail: `${i.permanent.length} permanent (uncleared): ${i.permanent.map((d) => d.code).join(', ')}`,
    });
  }

  // Pending DTCs — maturing/intermittent.
  if (i.pending.length > 0) {
    checks.push({
      id: 'pending',
      label: 'Pending codes',
      status: 'warn',
      detail: `${i.pending.length} pending (intermittent): ${i.pending.map((d) => d.code).join(', ')}`,
    });
  }

  // Readiness + the "recently cleared" heuristic. The strong warning requires POSITIVE evidence — a
  // short distance since codes were cleared (PID 31). Many not-ready monitors on their own are NOT
  // proof of tampering (a recent battery disconnect does the same), so without that evidence we only
  // surface a neutral "not ready" note rather than implying a fault was hidden.
  if (i.readiness) {
    const { notReady, supported } = notReadyCount(i.readiness);
    const shortDistance = i.distanceSinceClearKm != null && i.distanceSinceClearKm <= 80;
    if (notReady >= 3 && i.stored.length === 0 && shortDistance) {
      checks.push({
        id: 'recently-cleared',
        label: 'Possible recent code clear',
        status: 'warn',
        detail: `${notReady}/${supported} monitors not ready and only ${Math.round(
          i.distanceSinceClearKm as number,
        )} km since codes were cleared — codes may have been cleared shortly before viewing. Re-check after a drive cycle.`,
      });
    } else {
      checks.push({
        id: 'readiness',
        label: 'Emissions readiness',
        status: notReady === 0 ? 'pass' : 'info',
        detail:
          notReady === 0
            ? 'All supported monitors complete.'
            : `${notReady}/${supported} monitors not yet complete — could be a recent battery disconnect or cleared codes; re-check after a drive cycle.`,
      });
    }
  }

  // Freeze frame indicates a fault was captured at some point.
  if (i.freezeFramePresent) {
    checks.push({
      id: 'freeze',
      label: 'Freeze frame',
      status: 'info',
      detail: 'A freeze frame is present — a fault was recorded at some point.',
    });
  }

  // IUPR — in-use counters are hard to fake: near-zero general denominators on a used car mean
  // the OBD memory was recently cleared, even when readiness has been driven back to complete.
  if (i.iupr) {
    const fitted = i.iupr.monitors.filter((m) => m.conditions > 0);
    const lowRatios = fitted.filter((m) => m.ratio !== null && m.ratio < 0.1);
    if (i.iupr.obdConditions < 50) {
      checks.push({
        id: 'iupr',
        label: 'In-use counters (IUPR)',
        status: 'warn',
        detail: `Only ${i.iupr.obdConditions} OBD monitoring cycles counted (${i.iupr.ignitionCycles} ignition cycles) — the OBD memory looks recently cleared. On a genuinely driven car these counters are in the hundreds.`,
      });
    } else if (lowRatios.length) {
      checks.push({
        id: 'iupr',
        label: 'In-use counters (IUPR)',
        status: 'info',
        detail: `${lowRatios.length} monitor(s) with low completion ratios (${lowRatios.map((m) => m.name).join(', ')}) — worth a longer test drive and re-check.`,
      });
    } else {
      checks.push({
        id: 'iupr',
        label: 'In-use counters (IUPR)',
        status: 'pass',
        detail: `${i.iupr.obdConditions} monitoring cycles / ${i.iupr.ignitionCycles} ignition cycles — consistent with a driven car.`,
      });
    }
  }

  // Lifetime average speed and the odometer cross-checks (plan 37).
  if (i.lifetime) {
    checks.push(...lifetimeChecks(i.lifetime, i.readiness?.ignition === 'compression'));
  }

  // VIN read.
  if (i.vinValid === false) {
    checks.push({
      id: 'vin',
      label: 'VIN',
      status: 'info',
      detail: 'VIN not reported by the ECU (common on older cars).',
    });
  }

  const score = Math.max(0, 100 - checks.reduce((s, c) => s + PENALTY[c.status], 0));
  const verdict: Verdict = checks.some((c) => c.status === 'fail')
    ? 'fail'
    : checks.some((c) => c.status === 'warn')
      ? 'caution'
      : 'pass';

  return { verdict, score, checks, lifetime: i.lifetime ?? null };
}
