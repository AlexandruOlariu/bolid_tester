# Feature: used-car-inspection

A one-tap **pre-purchase check** for a used car. It runs a standard OBD2 snapshot and turns it into a
plain verdict — **pass / caution / fail** — with a per-check breakdown a non-expert can read while
standing next to the car.

> All **standard OBD2** — no manufacturer access needed, so it works on **any** OBD2 car (CAN or
> K-line). It is a screening aid, not a mechanical inspection: it sees the engine/emissions ECU, not
> body/structural condition.

## The headline check — "were the codes just cleared?"

A seller can clear fault codes minutes before a viewing so the dash looks clean. But clearing codes
also **resets the emissions readiness monitors**, which then take a full drive cycle to re-complete.
So **many not-ready monitors + no stored codes + a tiny "distance since codes cleared"** (Mode 01 PID 31) is a classic tell that something was wiped. The inspection surfaces this explicitly as a caution.

## What it checks

- **MIL** (check-engine light) on/off — from readiness (Mode 01 PID 01).
- **Stored** DTCs (Mode 03) → fail; **permanent** DTCs (Mode 0A) → fail (cannot be cleared by a tool
  or battery pull — a genuine current emissions fault); **pending** DTCs (Mode 07) → caution.
- **Readiness** monitors complete/total, plus the **recently-cleared** heuristic above.
- **Freeze frame** present → info (a fault was captured at some point).
- **VIN** readable (info) — older K-line ECUs may not report it.
- **Lifetime average speed** (info) — how the car was driven, plus the **odometer cross-check** and
  **very low average** cautions; see [below](#lifetime-average-speed).

## Lifetime average speed

How the previous owners drove the car — mostly city (short, slow trips: DPF / EGR / turbo / clutch
wear, especially on a diesel) or mostly long-distance — as **one number in km/h over the car's whole
life**: lifetime distance ÷ lifetime engine run time. Standard OBD2 has no such value, so the
inspection finds both inputs from what the car exposes and **never estimates**: every number shown is
a ratio of values the car reported, or of the dashboard km the user typed. Design:
[spec](../superpowers/specs/2026-12-11-lifetime-average-speed-design.md) · [plan 37](../plans/37-lifetime-average-speed.md).
It works mainly on newer cars (EU-registered 2021+, many diesels from ~2010); older cars get an
honest "not available".

**Sources, first available wins** (byte layouts in the
[OBD2 reference](../obd2-reference.md#mode-09-lifetime-counters)):

| Input    | 1st                                      | 2nd                         | 3rd                            |
| -------- | ---------------------------------------- | --------------------------- | ------------------------------ |
| Distance | OBFCM lifetime distance (Mode 09 `0917`) | Odometer, PID `01A6`        | Dashboard km typed by the user |
| Run time | Engine run time, Mode 09 `0916`          | Engine run time, PID `017F` | —                              |

- `0917`, `0916` and `01A6` are sent directly (a car that does not have them answers `NO DATA` →
  not available; the supported-PID discovery stops at `0160`, so `01A6` cannot be checked first).
  `014E` and `017F` are sent only when the car's supported-PID list includes them (or when the
  list is empty).
- A counter reading `FFFFFFFF` (not available), 0, or a truncated answer counts as not reported and
  falls through to the next source — never shown as a number (an all-zero `0916` falls through to
  `017F`; a `017F` answer that does not start `41 7F` is ignored).
- **Idle share** (% of run time at idle) when the run-time source gives idle time, and not when
  the idle time exceeds the run time; **lifetime L/100 km** only when OBFCM gives both lifetime
  fuel and lifetime distance, and only within **2–40 L/100 km**.
- **Experimental:** values decoded from Mode 09 (OBFCM distance, `0916` run time) are labelled
  experimental — the layouts come from the SAE J1979-DA table and published captures, not yet from
  a real EU car.

**Plausibility** (`LIFETIME_LIMITS` in `obd-core/analysis/lifetimeUsage.ts`, every threshold in
one place). The figure is refused — shown as "implausible" with its raw inputs, no average — when
the average is above **130 km/h**, the distance is below **100 km**, or the run time below **1 h**;
an average below **5 km/h** is refused **only when the distance came from the car** (OBFCM / A6).
A very low average with a dashboard-typed distance is not refused: it goes to the low-average flag.
(OBFCM counters are corrupt on some cars; a pre-mandate 2018 Tiguan yields ~378 km/h.)

**Bands:** below **30 km/h** mostly city · **30–60** mixed · above **60** mostly long-distance.
On a diesel (readiness says compression ignition) a mostly-city figure adds one line on DPF / EGR
wear.

**Checks** (the number itself never changes the score):

- `avg-speed` **Lifetime average speed** — always `info`: the figure, band, inputs and sources; or
  "values look implausible" with the raw inputs; or "Not available — …" saying what is missing (no
  lifetime distance → "enter the dashboard km"; no engine hours; or both — then without the
  dashboard-km hint, which cannot help without engine hours). Km have thousands separators; engine
  hours have one decimal below 10 h and never read "0" (`<0.1`). A figure — or a refused pair — fed
  by a Mode 09 value ends "Experimental — decoded from Mode 09 data".
- `odometer` **Odometer cross-check** — `warn` when the user typed the dashboard km and the car
  reports a distance (OBFCM or A6), and the dashboard is **lower** than the car's figure by more
  than **max(1,000 km, 2 %)**: "possible odometer rollback" — with "(OBFCM, experimental)" after the
  ECU km when that distance is the OBFCM one. Computed whether the average is shown, partial or not
  available — but **not when it is implausible**: the car's own distance fed the refused pair
  (e.g. a corrupt 378,000 km OBFCM count), so it is not trusted for the cross-check.
- `low-average` **Very low average for its engine hours** — `warn` when the average is below
  **15 km/h** and the distance is the dashboard km: extreme city use, or a rolled-back odometer.
  With a car-reported distance a low average is just "mostly city".

Tampering flags are `warn`, never `fail` (−12 each, verdict at most **caution**).

**Partial fallback.** Without a lifetime pair, when PIDs `0131` (distance since codes cleared) and
`014E` (run time since codes cleared) both answer, the check and card **also** show a partial figure,
always labelled "Partial — only since the fault codes were last cleared". It gets a band only when
its window is at least **1,000 km**; a partial figure above 130 km/h is not shown, nor one where
`0131` or `014E` reads **65,535** (km / min — the counters saturate there, so the ratio would be
garbage). Otherwise the result is "not available".

**Dashboard km.** An optional numeric field "Dashboard km (optional)" above **Run inspection**
(spaces, dots and commas read as thousands separators: `224.680`, `224 680` → 224,680; empty, 0 or
non-numeric = not entered). It stands in for a distance the car does not report and feeds the
odometer cross-check. Remembered **per car** (VIN when known) for the session, in memory only — an
old reading goes stale — and pre-filled when the car is selected again; the AI agent uses it too.

## UI

- **InspectionScreen** — the optional **Dashboard km** field, then a big **Run inspection** button;
  on completion a colored verdict header with a 0–100 score, the **LifetimeUsageCard**, and a list
  of checks (pass/caution/fail/info) each with a one-line detail. A short disclaimer that it screens
  the emissions ECU only.
- **LifetimeUsageCard** — above the checks: "Lifetime average speed" with the km/h figure, the
  inputs (`224,680 km · 5,480 engine h · idle 23 % · 6.0 L/100 km lifetime`), the band and a source
  line (e.g. "Source: OBFCM distance (Mode 09) + engine run time (Mode 09)"); an **Experimental**
  tag when a Mode 09 value fed the figure (also on an implausible one). Partial: the figure, its
  inputs, the partial label and what is missing; implausible: the inputs and "no average shown";
  not available: what is missing.
  The odometer / low-average warnings are check rows, not repeated on the card. Strings in `en`
  and `ro` (`inspection:lifetime.*`, `inspection:dashboardKm*`).

## hooks

- `useInspection()` — calls `runInspection(session, info?.vin ?? null, dashboardKm)`, stores the
  report, exposes `{ run, report, running, connected, dashboardKm, setDashboardKm }`; the km is the
  one remembered for the active car (`historyVehicleKey(activeCarStamp())`).

## api (core)

- Pure logic in [`obd-core/analysis/inspection`](../architecture.md) — `assessInspection(input)` →
  `{ verdict, score, checks[], lifetime }`. No I/O; unit-tested, incl. the recently-cleared
  heuristic and the lifetime checks.
- `obd-core/analysis/lifetimeUsage.ts` — `assessLifetimeUsage(input)` → a `LifetimeUsage`
  (`lifetime` | `implausible` | `partial` | `unavailable`; every kind carries `rollback` —
  `{ ecuKm, ecuSource: 'obfcm' | 'odometer-pid', dashboardKm }`, always null on `implausible` —
  the first two `experimental`, the last two `missing: ('distance' | 'runTime')[]`) and
  `LIFETIME_LIMITS`. Decoders `decodeObfcm`
  (`obd/obfcm.ts`), `decodeMode09RunIdle` / `decodePid7F` (`obd/engineRunTime.ts`); session reads
  `readObfcm()` and `readEngineRunTime()` (`0916`, then `017F`), both on the read-only facade.
- `api/runInspection.ts` — `runInspection(ro, knownVin, dashboardKm = null)`: the reads
  (`readReadiness`, `readDtcs('03'|'07'|'0A')`, `readFreezeFrame`, `readValue('0131')`, `readIupr`,
  `readVin` only when `knownVin` is null, then `readValue('014E')` when supported,
  `readValue('01A6')`, `readObfcm`, `readEngineRunTime`) built into an `InspectionInput` (with
  `lifetime: assessLifetimeUsage(...)`) and assessed by `assessInspection`. It needs only
  standard-OBD2 reads, so the screen passes the `DiagnosticSession` and the AI agent passes its
  read-only facade.

## AI agent

- AI agent: `read_inspection` — `agent/agentTools.ts` contributes the tool (through `runInspection`
  on the read-only facade with the run's VIN and the dashboard km — the optional `dashboard_km`
  argument, else the km typed on the Inspection screen for the active car; digest
  `Verdict: <verdict> (score N/100)`, then
  `Lifetime: <avg> km/h (<band>) over <km> km / <h> h [<distance src> + <run-time src>, experimental]`
  (the `, experimental` suffix only when a Mode 09 value fed it; or `partial` / `unavailable` with
  what is missing, or `implausible (<km> km / <h> h[, experimental])`), then one
  `<status>: <label> — <detail>` line per check, clamped with `… (N more)`; one finding
  `inspection:agent.finding.<verdict>` — pass `ok`, caution `info`, fail `warn` — with the score),
  the `used_car_check` procedure and the `used_car_check` skill to the
  [AI agent](./ai-diagnose.md#agent). Always offered (standard OBD2, CAN or K-line).

## model

- `inspectionStore` (Zustand): `report: InspectionReport | null`, `running`, `ranAt`,
  `ranFor` (the car the report was produced for, stamped by `set` with a report; the
  [vehicle report](./report.md) only uses a report stamped for its car), `dashboardKm` (per car
  key) with `setDashboardKm(carKey, km | null)`. Not persisted — but a completed run can be saved
  to [`history`](./history.md) like an AI diagnose. A report saved before plan 37 has no
  `lifetime`; the screen reads `report.lifetime ?? null`.
- `model/parseKm.ts` — `parseKm(text)`: the dashboard-km field to whole km or null.

## Behavior

- Fully testable in the **simulator**: injecting DTCs / toggling readiness in Settings drives each
  verdict. Works on CAN and K-line (it only uses standard modes). The built-in profiles report no
  lifetime counters (lifetime "not available"); Settings → Developer & simulator → **Lifetime
  counters (2021+ EU car)** serves OBFCM + `0916` + `014E` on the next simulator connect
  ([simulator](../simulator.md#lifetime-counters-plan-37)).
- Honest about scope: it never claims a clean result means a sound car.

## Acceptance

- A clean simulated car → **pass**, score 100.
- Injected stored DTC or simulated MIL → **fail**.
- Readiness reset with a short distance-since-clear and no codes → **caution** with the
  "possible recent code clear" check present.
- A car that answers none of the lifetime reads (K-line, or every new read `NO DATA`) → the same
  report as before plus one `info` "Lifetime average speed — Not available" check; score unchanged.
- Simulator with **Lifetime counters (2021+ EU car)** on → the card shows ≈ **41 km/h**, mixed use,
  224,680 km · 5,480 engine h · idle 23 % · 6.0 L/100 km, tagged **Experimental**.
- Same, with a dashboard km of 180,000 → an `odometer` "possible odometer rollback" `warn` (−12;
  on an otherwise clean car **caution**, score 88).
- OBFCM lifetime distance `FFFFFFFF` → falls through to the next distance source, never shown as
  429,496,729 km; a run time or distance pair outside the plausibility limits → "implausible", no
  average.
- No lifetime run time, `0131` + `014E` answering → the partial figure, labelled partial; no band
  under 1,000 km.
