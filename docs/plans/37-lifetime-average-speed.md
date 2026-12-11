# Plan 37 — Lifetime average speed (used-car inspection) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Size:** M (1–2 days) · **Depends on:** — · **Roadmap:** used-car inspection

**Goal:** The used-car inspection shows the car's **lifetime average speed (km/h)** — lifetime distance ÷ lifetime engine run time — with idle share, lifetime L/100 km and odometer-rollback flags, and an honest "not available" (plus a clearly-labelled partial figure) on cars that do not report lifetime counters.

**Architecture:** New pure decoders in `obd-core/obd/` (OBFCM Mode 09 `0917`, engine run time PID `017F` / Mode 09 `0916`) and Mode 01 PIDs `014E` / `01A6` in the registry; two new session reads exposed on the read-only facade; a pure `analysis/lifetimeUsage.ts` that picks sources in a fixed order and assesses the result; `assessInspection` turns it into checks and carries it on the report for a dedicated card. Simulator scenario fields + a developer toggle make it render without hardware.

**Tech Stack:** TypeScript, Jest (`core` + `ui` projects), React Native / Tamagui, zustand, i18next (`en` + `ro`).

**Spec:** [`docs/superpowers/specs/2026-12-11-lifetime-average-speed-design.md`](../superpowers/specs/2026-12-11-lifetime-average-speed-design.md)

## Read first

`CLAUDE.md`; the spec; `docs/features/used-car-inspection.md`; `src/shared/obd-core/analysis/inspection.ts`;
`src/features/inspection/{api/runInspection.ts,agent/agentTools.ts,model/inspectionStore.ts,hooks/useInspection.ts,ui/InspectionScreen.tsx}`;
`src/shared/obd-core/session/DiagnosticSession.ts` (`readIupr`, `readVin`, `readValue`);
`src/shared/obd-core/agent/readOnlySession.ts`; `src/shared/obd-core/transport/{MockTransport.ts,scenarios.ts}`;
the `simFault` path (`settingsStore.ts` → `connectionService.ts:360-461` → `DeveloperSettingsScreen.tsx` `SimFaultSection`).

## Global Constraints

- Metric only (km, h, L/100 km, km/h).
- Never fabricate: every number shown is a ratio of values the car reported, or of the dashboard km the user typed.
- Plausibility: refuse when avg > **130 km/h**, distance < **100 km**, run time < **1 h**; refuse avg < **5 km/h** **only** when distance came from the car (OBFCM / A6).
- Bands: `< 30` city · `30–60` mixed · `> 60` highway (km/h). Low-average flag: `< 15 km/h` with dashboard distance. Rollback tolerance: dashboard lower than ECU distance by more than `max(1000 km, 2 %)`.
- Tampering flags are `warn`, never `fail`. The avg-speed check itself is `info`.
- Partial (since-clear, `0131 ÷ 014E`) figure: always labelled partial; band wording only when its window is ≥ **1,000 km**.
- Mode 09 values are labelled **experimental**. `0916` is used only if a published layout is found (Task 3); otherwise run time comes from `017F` alone.
- Dashboard km: remembered per car in memory, not persisted.
- `features` import only `@/shared/*`; obd-core has no RN deps; all new UI strings in `en` and `ro`.
- Baseline/finish gate: `npm run ci` green; `npm run format:check` clean.

## Review Focus

1. **`FFFFFFFF` / absent OBFCM fields** (car answers `0917` but lifetime distance not available) → treated as missing, falls through to the next distance source, never shown as 429,496,729 km. → test in Task 2 and Task 5.
2. **Car answers `0917` with fewer than 16 data bytes** (truncated / non-standard) → decoder returns null, no throw. → Task 2.
3. **PID 7F with the total-run-time support bit clear** (only PTO/idle supported) → no run time, not `0 h` (division by zero). → Task 1.
4. **Dashboard km typed with spaces / dots / commas (`224.680`, `224 680`)** → parsed to 224680; empty or non-numeric → treated as not entered, no NaN anywhere. → Task 7.
5. **Inspection run on a K-line car / a car answering nothing new** (every new read NO DATA) → report is identical to today plus one `info` "not available" check; score unchanged. → Task 6.

---

### Task 1: Mode 01 PIDs `014E`, `01A6` and the PID 7F decoder

**Files:**

- Modify: `src/shared/obd-core/obd/pids.ts` (registry)
- Create: `src/shared/obd-core/obd/engineRunTime.ts`, `src/shared/obd-core/obd/engineRunTime.test.ts`
- Modify: `src/shared/obd-core/index.ts` (export), `docs/obd2-reference.md` (Mode 01 table)

**Interfaces:**

- Produces:
  - Registry: `'014E'` "Time since DTCs cleared", `'min'`, 2 bytes, `A*256+B`; `'01A6'` "Odometer", `'km'`, 4 bytes, `(A·2²⁴+B·2¹⁶+C·2⁸+D)/10`.
  - `export interface EngineRunTime { totalS: number; idleS: number | null; source: 'mode09' | 'pid7f' }`
  - `export function decodePid7F(data: number[]): EngineRunTime | null` — `data` = the 13 bytes after `41 7F`. A = support bits (bit0 total, bit1 idle, bit2 PTO); B–E total s, F–I idle s (uint32 BE).

- [ ] **Step 1: Write failing tests** in `engineRunTime.test.ts`:
  - `decodePid7F([0x03, 0,0x30,0x2A,0x80, 0,0x0B,0x3B,0x00, 0,0,0,0])` → `{ totalS: 3156608, idleS: 736000, source: 'pid7f' }`.
  - support byte `0x01` → `idleS: null`.
  - support byte `0x02` (total not supported) → `null`.
  - 12 bytes → `null`.
  - and in the existing pids test (or new cases): `decodePid('014E',[0x01,0x86])` → `390`; `decodePid('01A6',[0x00,0x22,0x48,0x90])` → `224680`.
- [ ] **Step 2:** `npx jest src/shared/obd-core/obd/engineRunTime.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement the registry entries and `decodePid7F`; add the three PIDs to the Mode 01 table in `docs/obd2-reference.md`.
- [ ] **Step 4:** Re-run → PASS. `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(obd): PIDs 4E, A6 and the PID 7F engine run-time decoder`

### Task 2: OBFCM decoder (Mode 09 `0917`)

**Files:**

- Create: `src/shared/obd-core/obd/obfcm.ts`, `src/shared/obd-core/obd/obfcm.test.ts`
- Modify: `src/shared/obd-core/index.ts`, `docs/obd2-reference.md` (new "Mode 09 lifetime counters" section citing the spec's sources and the "unverified layout" note)

**Interfaces:**

- Produces:
  - `export interface ObfcmCounters { recentDistanceKm: number | null; lifetimeDistanceKm: number | null; recentFuelL: number | null; lifetimeFuelL: number | null }`
  - `export function decodeObfcm(bytes: number[]): ObfcmCounters | null` — `bytes` = full reassembled response starting `0x49 0x17`, then item index `0x01`, then 16 bytes: four uint32 BE — recent dist ÷10, lifetime dist ÷10, recent fuel ÷100, lifetime fuel ÷100. `0xFFFFFFFF` → `null` for that field. Returns `null` if header wrong or < 16 data bytes, or if all four fields are null.

- [ ] **Step 1: Failing tests** (`obfcm.test.ts`):
  - Ross-Tech Golf 8 capture `[0x49,0x17,0x01, 0,0,0x9a,0xb1, 0,0,0x9b,0x0d, 0,0,0x8b,0xf9, 0,0,0x8d,0x28]` → `{ recentDistanceKm: 3960.1, lifetimeDistanceKm: 3969.3, recentFuelL: 358.33, lifetimeFuelL: 361.36 }` (use `toBeCloseTo`).
  - Ford capture `… 00 00 30 E0 00 00 30 EB 00 00 72 4A 00 00 72 7E` → `1251.2 / 1252.3 / 292.58 / 293.10`.
  - lifetime distance `FF FF FF FF` → `lifetimeDistanceKm: null`, others decoded.
  - 15 data bytes → `null`; first byte `0x49`, second `0x02` → `null`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement `decodeObfcm`; doc section.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(obd): OBFCM lifetime distance/fuel decoder (Mode 09 0917)`

### Task 3: Mode 09 `0916` run/idle time — find the layout, or leave it switched off

**Files:**

- Modify: `src/shared/obd-core/obd/engineRunTime.ts` (+ test)
- Modify: `docs/obd2-reference.md`

**Interfaces:**

- Produces: `export const MODE09_RUN_IDLE_ENABLED: boolean` and `export function decodeMode09RunIdle(bytes: number[]): EngineRunTime | null` (`bytes` from `0x49 0x16`; `source: 'mode09'`).

- [ ] **Step 1: Research (time-box 1 h).** Look for the byte layout of Mode 09 InfoType `0x16` with raw bytes: SAE J1979-DA tables, `forums.ross-tech.com/index.php?threads/36805/` and links from it, github.com/Anush-aj/obfcm (`obfcm/layouts.py`, `captures/`), python-OBD / other open-source decoders. Accept only a source that shows **raw response bytes with their decoded values**.
- [ ] **Step 2a (layout found):** write a failing test from that capture's bytes → expected seconds; implement `decodeMode09RunIdle`; set `MODE09_RUN_IDLE_ENABLED = true`; cite the source in the docstring and in `obd2-reference.md`. Run → PASS.
- [ ] **Step 2b (not found):** export `MODE09_RUN_IDLE_ENABLED = false` and a `decodeMode09RunIdle` that returns `null`, with a docstring saying why; record "0916 layout unknown — capture needed" in this plan's _Deferred_ section and the reference doc.
- [ ] **Step 3: Commit** `feat(obd): Mode 09 0916 run/idle time` (or `chore(obd): 0916 left off — no published layout`)

### Task 4: Session reads + read-only facade + simulator scenario fields

**Files:**

- Modify: `src/shared/obd-core/session/DiagnosticSession.ts`, `src/shared/obd-core/agent/readOnlySession.ts`, `src/shared/obd-core/transport/MockTransport.ts`
- Test: `src/shared/obd-core/session/DiagnosticSession.test.ts` (or the existing session test file), `src/shared/obd-core/agent/readOnlySession.test.ts`

**Interfaces:**

- Consumes: `decodeObfcm`, `decodePid7F`, `decodeMode09RunIdle`, `MODE09_RUN_IDLE_ENABLED`.
- Produces:
  - `DiagnosticSession.readObfcm(): Promise<ObfcmCounters | null>` — `0917`; notice / short → null. (No `22F817` fallback in this plan.)
  - `DiagnosticSession.readEngineRunTime(): Promise<EngineRunTime | null>` — `0916` when `MODE09_RUN_IDLE_ENABLED`, else / then `017F` (`r.bytes.slice(2)` into `decodePid7F`).
  - Both on `ReadOnlySession` (interface + `readOnly(session)` wiring).
  - `SimScenario.obfcm?: number[]` (payload after `49 17`, served as `'4917' + toHex(obfcm)`), `SimScenario.runIdle?: number[]` (after `49 16`), `SimScenario.pidBytes?: Record<string, number[]>` (lower-case pid → bytes; consulted first in `livePidBytes`; the PID must still be in `supportedPids` to answer — 7F answers its 13 bytes through the existing single-PID path).

- [ ] **Step 1: Failing tests** with `MockTransport` scenarios:
  - scenario with `obfcm` = Golf 8 payload → `readObfcm()` → `lifetimeDistanceKm ≈ 3969.3`; without → `null`.
  - scenario with `supportedPids` incl. `'017F'` and `pidBytes: { '017f': [0x03, …] }` → `readEngineRunTime()` → `{ totalS: 3156608, idleS: 736000, source: 'pid7f' }`; without → `null`.
  - `readOnly(session).readObfcm` / `.readEngineRunTime` return the same values.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement reads, facade entries, scenario fields.
- [ ] **Step 4:** run → PASS; `npm run test:core`.
- [ ] **Step 5: Commit** `feat(session): lifetime counter reads (0917, 017F/0916) + simulator fields`

### Task 5: Pure lifetime-usage analysis

**Files:**

- Create: `src/shared/obd-core/analysis/lifetimeUsage.ts`, `src/shared/obd-core/analysis/lifetimeUsage.test.ts`
- Modify: `src/shared/obd-core/index.ts`

**Interfaces:**

- Consumes: `ObfcmCounters`, `EngineRunTime`.
- Produces:

```ts
export type UsageBand = 'city' | 'mixed' | 'highway';
export type DistanceSource = 'obfcm' | 'odometer-pid' | 'dashboard';
export interface LifetimeUsageInput {
  obfcm: ObfcmCounters | null;
  runTime: EngineRunTime | null;
  odometerKm: number | null; // 01A6
  dashboardKm: number | null; // typed by the user
  sinceClearKm: number | null; // 0131
  sinceClearMin: number | null; // 014E
}
export type LifetimeUsage =
  | {
      kind: 'lifetime';
      avgSpeedKmh: number;
      band: UsageBand;
      distanceKm: number;
      distanceSource: DistanceSource;
      runTimeH: number;
      runTimeSource: 'mode09' | 'pid7f';
      idleSharePct: number | null;
      lifetimeL100km: number | null;
      experimental: boolean;
      rollback: { ecuKm: number; dashboardKm: number } | null;
      lowAverage: boolean;
    }
  | { kind: 'implausible'; distanceKm: number; runTimeH: number; avgSpeedKmh: number | null }
  | {
      kind: 'partial';
      avgSpeedKmh: number;
      band: UsageBand | null;
      distanceKm: number;
      runTimeH: number;
    }
  | { kind: 'unavailable' };
export const LIFETIME_LIMITS: {
  maxKmh: 130;
  minKmh: 5;
  minKm: 100;
  minH: 1;
  cityBelow: 30;
  highwayAbove: 60;
  lowAverageBelow: 15;
  rollbackMinKm: 1000;
  rollbackPct: 2;
  partialBandMinKm: 1000;
};
export function assessLifetimeUsage(i: LifetimeUsageInput): LifetimeUsage;
```

Order: distance = OBFCM lifetime → `odometerKm` → `dashboardKm`; run time = `runTime`. `experimental` = OBFCM distance or `mode09` run time used. `lifetimeL100km` only when OBFCM gives both lifetime fuel and distance. `rollback` computed whenever `dashboardKm` and a car distance (OBFCM or A6) both exist, independent of which feeds the average. No lifetime pair → partial when `sinceClearKm` and `sinceClearMin > 0` exist, else `unavailable`.

- [ ] **Step 1: Failing tests** (one `it` each):
  - OBFCM 224,680 km + pid7f 5,480 h (19,728,000 s, idle 4,537,440 s) → `lifetime`, avg ≈ 41.0, band `mixed`, idle ≈ 23 %, `experimental: true`, source `obfcm`.
  - lifetime fuel 13,480.8 L with 224,680 km → `lifetimeL100km ≈ 6.0`.
  - band edges: 29.9 → `city`, 30 → `mixed`, 60 → `mixed`, 60.1 → `highway`.
  - OBFCM lifetime distance `null` + A6 200,000 km → source `odometer-pid`.
  - only dashboard 224,680 + pid7f → source `dashboard`, `experimental: false`.
  - **Tiguan-like garbage**: distance 37,800 km, run time 100 h (378 km/h) → `implausible`.
  - car distance 400 km over 100 h (4 km/h) → `implausible`; **same with dashboard distance** → `lifetime` with `lowAverage: true` (not refused).
  - distance 90 km → `implausible`; run time 0.5 h → `implausible`; run time 0 → no division (`implausible` or `unavailable`, never `Infinity`).
  - rollback (threshold `max(1000, 2 % of ECU km)`): ECU 224,680 vs dashboard 180,000 → set; 224,680 vs 224,000 (diff 680) → `null`; 100,000 vs 97,500 (diff 2,500 > 2,000) → set; 60,000 vs 59,100 (diff 900 < 1,200) → `null`; dashboard **higher** than ECU → `null`.
  - no run time, `sinceClearKm` 18,300 + `sinceClearMin` 23,400 → `partial`, avg ≈ 46.9, band `mixed`; `sinceClearKm` 600 → `partial` with `band: null`.
  - nothing → `unavailable`.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** run → PASS.
- [ ] **Step 5: Commit** `feat(analysis): lifetime average speed assessment`

### Task 6: Inspection integration (core assessment + runner)

**Files:**

- Modify: `src/shared/obd-core/analysis/inspection.ts` (+ its test), `src/features/inspection/api/runInspection.ts` (+ `runInspection.test.ts`)

**Interfaces:**

- Consumes: `assessLifetimeUsage`, `readObfcm`, `readEngineRunTime`.
- Produces:
  - `InspectionInput.lifetime?: LifetimeUsage | null`; `InspectionReport.lifetime: LifetimeUsage | null`.
  - Checks (English labels, like the existing ones): `avg-speed` "Lifetime average speed" — `info` for every kind (detail states the number + inputs, or "implausible", or "partial — only since codes were last cleared", or "this car does not report lifetime engine hours"); for `lifetime` with band `city` and `readiness.ignition === 'compression'` the detail adds the DPF/EGR wear sentence. `odometer` "Odometer cross-check" — `warn` when `rollback` set; `warn` "Very low average for its engine hours" when `lowAverage`.
  - `InspectionSession` adds `'readObfcm' | 'readEngineRunTime'`; `runInspection(ro, knownVin, dashboardKm: number | null = null)` also reads `0131` (already), `014E`, `01A6`, `readObfcm`, `readEngineRunTime`.

- [ ] **Step 1: Failing tests:**
  - `assessInspection` with a clean input + `lifetime: { kind: 'unavailable' }` → verdict `pass`, score 100, has `avg-speed` `info` (Review Focus 5).
  - with `rollback` set → verdict `caution`, `odometer` check `warn`, score 88.
  - diesel city lifetime → `avg-speed` detail contains "DPF".
  - `report.lifetime` equals the input's `lifetime`.
  - `runInspection` against a MockTransport scenario with OBFCM + 7F → `report.lifetime.kind === 'lifetime'`; against the default Golf scenario → `unavailable` or `partial`, and every pre-existing check unchanged.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement. **Step 4:** run → PASS (`npm run test:core`, then `npx jest src/features/inspection`).
- [ ] **Step 5: Commit** `feat(inspection): lifetime average speed and odometer checks`

### Task 7: Screen, store, i18n

**Files:**

- Modify: `src/features/inspection/model/inspectionStore.ts`, `hooks/useInspection.ts`, `ui/InspectionScreen.tsx`
- Create: `src/features/inspection/ui/LifetimeUsageCard.tsx`, `src/features/inspection/model/parseKm.ts` (+ `parseKm.test.ts`)
- Modify: `src/shared/i18n/locales/{en,ro}/inspection.json`

**Interfaces:**

- Produces:
  - `parseKm(text: string): number | null` — strips spaces, `.`, `,`; digits only; `null` for empty / non-numeric / 0.
  - Store: `dashboardKm: Record<string, number>` keyed by `historyVehicleKey(activeCarStamp())` (VIN when known, so two cars on one profile do not share a km), `setDashboardKm(carKey: string, km: number | null)`; not persisted (store already in-memory).
  - `useInspection()` returns also `dashboardKm: number | null`, `setDashboardKm(km: number | null)`, and passes it to `runInspection`.
  - `LifetimeUsageCard({ usage }: { usage: LifetimeUsage })` — layout per the spec's card sketch; "experimental" tag when `usage.experimental`; partial and unavailable/implausible variants.
  - i18n keys under `inspection.lifetime.*`: `title`, `dashboardKm`, `dashboardKmHint`, `inputs` (`{{km}} km · {{h}} engine h`), `idle`, `l100km`, `band.city|mixed|highway`, `source.obfcm|odometer-pid|dashboard`, `runSource.mode09|pid7f`, `experimental`, `partial`, `implausible`, `unavailable`. Romanian e.g. `band.city` "Preponderent oraș", `mixed` "Utilizare mixtă", `highway` "Preponderent drum lung", `unavailable` "Mașina nu raportează orele de funcționare ale motorului".

- [ ] **Step 1: Failing tests:** `parseKm('224.680')` → 224680; `'224 680'` → 224680; `'224,680'` → 224680; `''` → null; `'abc'` → null; `'0'` → null. A UI test (`ui` project) rendering `LifetimeUsageCard` with a `lifetime` usage shows "41 km/h" and the band text; with `unavailable` shows the unavailable text.
- [ ] **Step 2:** run → FAIL. **Step 3:** implement (numeric input above _Run inspection_, card above the checks list). **Step 4:** `npm run test:ui` → PASS.
- [ ] **Step 5: Commit** `feat(inspection): lifetime average speed card and dashboard km input`

### Task 8: AI agent

**Files:**

- Modify: `src/features/inspection/agent/agentTools.ts` (+ test), `agent/used_car_check.skill.json`

**Interfaces:**

- `read_inspection` args: `{ dashboard_km?: number }`; uses it, else the store's remembered km for the active car, else null. Digest gains a line `Lifetime: <avg> km/h (<band>) over <km> km / <h> h [<source>]` (or `partial` / `implausible` / `unavailable`) before the checks. Tool description mentions the lifetime average speed and that the user's dashboard km can be passed. Skill text: ask for the dashboard km when the car reports engine hours and none was given.

- [ ] **Step 1: Failing test:** the tool run with `{ dashboard_km: 180000 }` on an OBFCM+7F scenario → digest contains `Lifetime:` and an `odometer` warn line; without the arg and no stored value → no `odometer` line.
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(inspection): agent read_inspection reports lifetime average speed`

### Task 9: Simulator preset + developer toggle

**Files:**

- Modify: `src/shared/obd-core/transport/scenarios.ts`, `src/shared/state/settingsStore.ts`, `src/shared/connection/connectionService.ts`, `src/features/settings/ui/DeveloperSettingsScreen.tsx`, `src/shared/i18n/locales/{en,ro}/settings.json`, `docs/simulator.md`

**Interfaces:**

- `export function lifetimeCountersPreset(): Pick<SimScenario, 'obfcm' | 'pidBytes'> & { extraSupportedPids: string[] }` — OBFCM 224,680 km / 13,480.8 L, `017F` 5,480 h total / 1,260 h idle, `014E` 23,400 min (`0131` from SIM_PID_BYTES as today); `extraSupportedPids: ['014E', '017F']` (no `01A6` — an EU 2021 car is not required to report it).
- Settings: `simLifetimeCounters: boolean`, `setSimLifetimeCounters(b)` — runtime only, like `simFault`. `connectionService` merges the preset (and appends `extraSupportedPids`) when true.
- Developer screen: a switch "Lifetime counters (2021+ EU car)" under the scripted-fault section, help text "Applied on the next simulator connect".

- [ ] **Step 1: Failing test:** `buildScenario(<golf id>, lifetimeCountersPreset-merged)` → a session's `readObfcm()` and `readEngineRunTime()` return values and `runInspection` yields `lifetime` ≈ 41 km/h. Default `buildScenario` → both null (existing profiles unchanged).
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** PASS; `npm run test`.
- [ ] **Step 5: Commit** `feat(simulator): lifetime-counter preset and developer toggle`

### Task 10: Docs, graph, finish gate

**Files:**

- Modify: `docs/features/used-car-inspection.md` (new section "Lifetime average speed": sources in order, plausibility, bands, flags, partial fallback, experimental label; Acceptance lines), `docs/plans/README.md` (index row for plan 37), `.claude/skills/bolid-context/graph/curated.json` **and** `.agents/skills/bolid-context/graph/curated.json` (concept `lifetime-average-speed` linking `core:analysis/lifetimeUsage`, `core:obd/obfcm`, `core:obd/engineRunTime`, `feature:inspection`).

- [ ] **Step 1:** write the docs.
- [ ] **Step 2:** `npm run format` then `npm run ci` → green; `npm run format:check` → clean.
- [ ] **Step 3: Commit** `docs: plan 37 lifetime average speed`

## Deferred until an on-car session

- **Confirm `0917` / `017F` / `0916` on a real 2021+ EU car** (any VAG with VCDS): connect the app, run the inspection, and in parallel read VCDS `[33-OBD] Mode 9 Type 16/17`; compare numbers. Save the raw response bytes as fixtures in `obfcm.test.ts` / `engineRunTime.test.ts` and drop the experimental / not-confirmed-on-a-real-car caveat.
- ~~**`0916` layout** if Task 3 ended in 2b: capture the raw response with the Bus Sniffer while VCDS reads Type 16, then implement `decodeMode09RunIdle` and flip `MODE09_RUN_IDLE_ENABLED`.~~ **Resolved without the car:** Task 3 ended in 2a — the layout comes from the SAE J1979-DA (2017-02) Annex G InfoType table (ITID 0x16 rows), so `decodeMode09RunIdle` is implemented and `MODE09_RUN_IDLE_ENABLED` is `true` ([OBD2 reference](../obd2-reference.md#mode-09-lifetime-counters)). Confirming it on a real car stays in the first item.
- **Owner's Golf Plus 2009:** check in _Vehicle info_ whether `014E` / `017F` appear in the supported-PID list; record the result in `docs/vehicles/golf-plus-2009-20tdi.md`.
