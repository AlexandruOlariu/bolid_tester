/** The used-car inspection's contribution to the AI diagnostic agent (plan 34b): the
 *  `read_inspection` tool (the standard-OBD2 snapshot through `runInspection` on the read-only
 *  facade: MIL, stored / pending / permanent codes, readiness and the recently-cleared heuristic,
 *  freeze frame, in-use counters, VIN, plus the lifetime average speed of plan 37 — cross-checked
 *  against the dashboard km from the tool's `dashboard_km` argument, else the km the user typed on
 *  the Inspection screen for the active car), the `used_car_check` procedure and the
 *  `used_car_check` capability skill. Composed by the app layer (`src/app/ai-diagnose.tsx`). See
 *  docs/features/used-car-inspection.md. */

import { clampDigest, parseSkillFileOrThrow } from '@/shared/obd-core';
import type {
  AgentContribution,
  AgentTool,
  DiagSeverity,
  LifetimeUsage,
  SkillProcedure,
  ToolContext,
  ToolResult,
  Verdict,
} from '@/shared/obd-core';
import { activeCarStamp } from '@/shared/state/activeProfile';
import { historyVehicleKey } from '@/shared/state/historyStore';
import { runInspection } from '../api/runInspection';
import { useInspectionStore } from '../model/inspectionStore';
import usedCarCheckSkill from './used_car_check.skill.json';

/** How serious each verdict is for the report. */
const SEVERITY: Record<Verdict, DiagSeverity> = { pass: 'ok', caution: 'info', fail: 'warn' };

/** The `dashboard_km` argument as a whole km, or null when it is not a finite number of at least
 *  1 km — a bad value is ignored as if not given, never thrown on. */
function dashboardKmArg(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const km = Math.round(v);
  return km > 0 ? km : null;
}

/** The dashboard km to use: the argument, else the one remembered for the active car, else null. */
function dashboardKmFor(args: Record<string, unknown>): number | null {
  const remembered = useInspectionStore.getState().dashboardKm[historyVehicleKey(activeCarStamp())];
  return dashboardKmArg(args.dashboard_km) ?? remembered ?? null;
}

/** A whole number with thousands separators, e.g. "224,680". */
function grouped(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Engine hours: one decimal below 10 h, whole hours (with separators) above; never "0 h". */
function hoursText(h: number): string {
  if (h >= 9.95) return `${grouped(h)} h`;
  return h < 0.05 ? '<0.1 h' : `${h.toFixed(1)} h`;
}

/** The digest's one-line lifetime summary, e.g. "Lifetime: 41 km/h (mixed) over 224,680 km /
 *  5,480 h [obfcm + pid7f, experimental]". */
function lifetimeLine(u: LifetimeUsage): string {
  switch (u.kind) {
    case 'lifetime': {
      const source = `${u.distanceSource} + ${u.runTimeSource}${u.experimental ? ', experimental' : ''}`;
      return `Lifetime: ${Math.round(u.avgSpeedKmh)} km/h (${u.band}) over ${grouped(
        u.distanceKm,
      )} km / ${hoursText(u.runTimeH)} [${source}]`;
    }
    case 'implausible':
      return `Lifetime: implausible (${grouped(u.distanceKm)} km / ${hoursText(u.runTimeH)}${
        u.experimental ? ', experimental' : ''
      })`;
    case 'partial': {
      const band = u.band ? ` (${u.band})` : '';
      return `Lifetime: partial ${Math.round(u.avgSpeedKmh)} km/h${band} over ${grouped(
        u.distanceKm,
      )} km / ${hoursText(u.runTimeH)} since codes were cleared (missing: ${u.missing.join(', ')})`;
    }
    case 'unavailable':
      return `Lifetime: unavailable (missing: ${u.missing.join(', ')})`;
  }
}

async function runReadInspection(
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const report = await runInspection(ctx.session, ctx.vin, dashboardKmFor(args));
  const lines = [
    `Verdict: ${report.verdict} (score ${report.score}/100)`,
    ...(report.lifetime ? [lifetimeLine(report.lifetime)] : []),
    ...report.checks.map((c) => `${c.status}: ${c.label} — ${c.detail}`),
  ];
  return {
    digest: clampDigest(lines.join('\n'), undefined, { countMore: true }),
    summary: `Used-car check: ${report.verdict}, score ${report.score}/100`,
    findings: [
      {
        key: `inspection:agent.finding.${report.verdict}`,
        severity: SEVERITY[report.verdict],
        values: { score: report.score },
      },
    ],
  };
}

const readInspectionTool: AgentTool = {
  name: 'read_inspection',
  description:
    'Run the standard-OBD2 used-car check: MIL, stored / pending / permanent codes, readiness ' +
    '(with the recently-cleared heuristic), freeze frame, in-use counters and VIN, with a ' +
    'pass / caution / fail verdict and a 0-100 score; plus the lifetime average speed (lifetime ' +
    'km ÷ engine hours: city / mixed / highway use). Pass the km on the dashboard as dashboard_km ' +
    'when the user gives it: it stands in for a distance the car does not report and is ' +
    'cross-checked against the one it does (possible odometer rollback).',
  labelKey: 'inspection:agent.tool.read_inspection',
  args: {
    type: 'object',
    properties: {
      dashboard_km: {
        type: 'number',
        minimum: 1,
        description:
          'The odometer reading on the dashboard, in whole kilometres, no thousands separators ' +
          '(e.g. 224680), as the user told you. Omit it to use the km the user typed on the ' +
          'Inspection screen for this car, if any.',
      },
    },
  },
  costMs: 6000,
  available: () => true,
  run: runReadInspection,
};

const usedCarCheckProcedure: SkillProcedure = {
  id: 'used_car_check',
  costMs: readInspectionTool.costMs,
  run: (ctx) => ctx.callTool('read_inspection', {}),
};

export const agentTools: AgentContribution = {
  tools: [readInspectionTool],
  procedures: [usedCarCheckProcedure],
  skills: [parseSkillFileOrThrow(usedCarCheckSkill, 'used_car_check')],
};
