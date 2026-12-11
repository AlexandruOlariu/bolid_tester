# Lifetime average speed — design (2026-12-11)

Status: approved by the owner 2026-12-11. Extends the [used-car inspection](../../features/used-car-inspection.md).

## Intent

When buying a used car — **especially a diesel** — the owner wants to know how the previous owners
drove it: mostly **city** (short, slow trips: DPF/EGR/turbo/clutch wear) or mostly **long-distance**.
The owner wants this as **one number in km/h: the average speed over the car's whole life**, not over
a recent window.

Average speed over the whole life = **lifetime distance ÷ lifetime engine run time**. Standard OBD2
has no single "lifetime average speed" value, so the feature finds both inputs from whatever the car
exposes, in a fixed order, and **never invents a number** when the car does not expose them.

Expectation set with the owner: this works mainly on **newer cars** (EU-registered 2021+, and many
diesels from ~2010+). On the owner's own Golf Plus 2009 it will most likely report "not available".

## Goals

- A **lifetime average speed (km/h)** in the used-car inspection, with the inputs it was computed
  from shown next to it (distance, engine hours, source) so the buyer can judge it.
- When the car exposes them, also: **idle share** (% of engine time at idle) and **lifetime average
  consumption** (L/100 km).
- An interpretation line: mostly city / mixed / mostly long-distance.
- **Odometer-tampering signals** as a by-product (see Assessment).
- Same data available to the **AI agent** (`read_inspection`) and the **vehicle report**, which already
  consume the inspection report.
- Fully exercisable in the **simulator**.

## Non-goals

- Manufacturer-specific sources (VAG "Betriebszeit" in individual modules, BMW F/G, cluster long-term
  trip memory, TP2.0 measuring blocks). Needs per-car discovery with the Bus Sniffer; a later plan.
- Recording our own driving statistics going forward (does not tell us about previous owners).
- Indirect proxies turned into a km/h figure (IUPR ratios, DPF regen spacing). Possibly a later
  "usage profile" feature, but never presented as km/h.

## Anti-goals (failure even if it "works")

- **A fabricated or estimated km/h** presented as measured. Every number shown must be a direct
  ratio of two values the car reported (or one the user typed from the dashboard).
- **Showing garbage counters as truth.** OBFCM counters are known to be corrupt on ~12% of cars and
  nonsensical on some pre-mandate cars (a 2018 Tiguan yields ~378 km/h). Implausible results are
  refused and shown as such.
- **Unverified data changing the verdict to fail.** At most a `warn` (caution), never `fail`.

## Data sources (researched 2026-12-11)

| Input                                | Source                                                                     | Request                                                                                        | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------ | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lifetime distance                    | EU **OBFCM** counters                                                      | Mode 09 InfoType **0x17** (`0917`; VCDS "Type 17" is hex — the OBD-on-UDS alias is DID `F817`) | Mandatory for EU registrations from 2021-01-01 (Reg. 2018/1832 Annex XXII). Response `49 17 01` + 16 bytes: four big-endian uint32 — recent distance (÷10 km), **lifetime distance (÷10 km)**, recent fuel (÷100 L), **lifetime fuel (÷100 L)**. `FFFFFFFF` = not available. OBD-on-UDS fallback DID `22F817` (per one source — verify). Layout from community captures (github.com/Anush-aj/obfcm, forums.ross-tech.com thread 36805), later confirmed by the SAE J1979-DA Annex G ITID 0x17 rows; not yet confirmed on a real EU car. Resettable on ECU replacement / battery disconnect. |
| Lifetime engine run time + idle time | Mode 09 InfoType **0x16** (`0916`, VCDS "Type 16", "Engine Run-Idle Time") | `0916`                                                                                         | Seen in VCDS on VAG cars, alongside OBFCM. Response `49 16 01` + 32 bytes: eight big-endian uint32 as Recent/Lifetime pairs — ignition counter, fuelled ignition cycles, **engine run time (s)**, **idle run time (s)** — per the SAE J1979-DA (2017-02) Annex G InfoType table (established while building, plan 37 Task 3). `FFFFFFFF` = not available. Lifetime values reset only on loss of KAM/NVRAM or ECU reprogramming.                                                                                                                                                             |
| Lifetime engine run time + idle time | Mode 01 PID **0x7F** (`017F`)                                              | `017F`                                                                                         | 13 bytes: A = support bits, B–E total run time (s), F–I idle run time (s), J–M PTO run time (s). Mandated by CARB for diesels MY2010+; optional elsewhere.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Odometer                             | Mode 01 PID **0xA6** (`01A6`)                                              | `01A6`                                                                                         | 4 bytes, ÷10 km. Only very recent cars.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Odometer                             | **User input** — dashboard km                                              | —                                                                                              | Optional field on the inspection screen.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Partial window (fallback only)       | PID **0x31** ÷ PID **0x4E**                                                | `0131`, `014E`                                                                                 | Distance and engine time since DTCs were cleared. **Not lifetime** — see Fallback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Support detection, as built: `014E` and `017F` are sent only when the Mode 01 supported-PID
discovery lists them (or the list is empty); `0917`, `0916` and `01A6` are sent directly — no
`0900` Mode 09 bitmap is read, and the Mode 01 discovery stops at `0160` — and a `NO DATA` answer
means not available.

## Approaches considered

1. **Layered lifetime sources, in the inspection** _(chosen by the owner, 2026-12-11)_ — try
   OBFCM + Mode 09 run-time, then PID 7F + odometer, else honest "not available". Works on any car
   that exposes the counters; zero guessing.
2. **Estimate when lifetime counters are missing** (IUPR / trip length → km/h) — rejected: a guessed
   number dressed as a measurement, which is exactly what a buyer must not rely on.
3. **Manufacturer-specific counters** (VAG modules, cluster trip memory via TP2.0) — deferred: needs
   per-car address discovery on real hardware; cluster trip memory also resets (~100 h / ~10,000 km).

## Design

### Source resolution (pure, `obd-core/analysis/lifetimeUsage.ts`)

Distance, first available wins: OBFCM lifetime distance → PID A6 odometer → user-entered km.
Run time, first available wins: Mode 09 0x16 → PID 7F.

`avgSpeedKmh = distanceKm / (runTimeS / 3600)`, computed only when both exist and run time > 0.
`idleSharePct` when idle time is known. `lifetimeL100km` only from OBFCM (both lifetime fuel and
lifetime distance from the same record).

The result records **which source** fed each input, so the UI and agent can say it.

### Assessment

- **Plausibility gate** — refuse (show raw inputs + "values look implausible") when the average is
  above **130 km/h**, distance < 100 km, or run time < 1 h. The **lower limit (5 km/h) applies only
  when the distance came from the car** (OBFCM / A6); a very low average with a **dashboard-typed**
  distance is not refused but goes to the low-average flag below — the stronger the rollback, the
  stronger the signal must be. A refused result is an `info` check, never a number.
- **Interpretation bands** — `< 30 km/h` mostly city · `30–60` mixed · `> 60` mostly long-distance.
  Constants in one place, tunable.
- **Odometer cross-check** — when the user typed the dashboard km and the car also reports a distance
  (OBFCM or A6): dashboard **lower** than the ECU figure by more than max(1,000 km, 2 %) → `warn`
  "dashboard km lower than the engine ECU's — possible odometer rollback".
- **Low-average flag** — average **< 15 km/h** when the distance came from the user's dashboard
  entry → `warn` "very low for its engine hours: extreme city use, or the odometer may have been
  rolled back". (With OBFCM distance this is just "mostly city".)
- Diesel note: when the profile / fuel type is diesel and the band is "mostly city", the detail adds
  one line on DPF/EGR wear risk.

### Fallback (no lifetime source)

The check says plainly "this car does not report lifetime engine hours". If PIDs 31 and 4E are
supported it **also** shows the partial figure, labelled unmistakably: "Partial — only since fault
codes were last cleared (X km / Y h)". It never uses the mostly-city/long-distance wording for the
partial figure unless the window is ≥ 1,000 km. _(Confirmed by the owner, 2026-12-11.)_

### Trust in the decoded layouts

When this was written, both Mode 09 layouts (0x17 OBFCM, 0x16 run/idle time) were known only from
community captures, not the SAE text — superseded by the _Outcome_ note below. Following the project's existing convention for experimental data (Mode 22 DIDs, DPF):
values decoded from them **are shown, labelled "experimental"**, and always pass the plausibility
gate first. 0x17 has a published layout and worked examples, so it ships on. **0x16 ships only if
the builder finds a published layout or capture** (SAE J1979-DA table, Ross-Tech / community
capture with raw bytes); if none is found, its decoder stays behind a code switch, off by default,
and run time comes from PID 7F only. Real-hardware confirmation is not required to ship (the
owner's cars likely cannot answer these requests); fixtures from the published captures are.

_Outcome (plan 37, Task 3):_ the SAE J1979-DA (2017-02) Annex G InfoType table was found. Its 0x16
rows give the `0916` layout in the table above and its 0x17 rows confirm the OBFCM layout, so 0x16
ships on (`MODE09_RUN_IDLE_ENABLED = true`). Both stay labelled experimental until confirmed on a
real EU car.

### Reads (`DiagnosticSession` + read-only facade)

- New `readMode09Info(infoType)` returning raw bytes (multi-frame on CAN, reusing the VIN read path),
  plus decoders in `obd-core/obd/`: `obfcm.ts` (0x17), `engineRunTime.ts` (0x16 and PID 7F).
- Add `017F`, `014E`, `01A6` to the PID registry where single-value; 7F needs its own decoder
  (multi-field).
- Expose the new reads on `ReadOnlySession` (all are Service 01/09 reads, already on the allowlist).
- `runInspection(ro, knownVin, dashboardKm?)` gains the reads and an optional dashboard km.
- **Dashboard km reaches every consumer:** `inspectionStore` remembers the last km entered for the
  current car (in memory, not persisted — an old reading goes stale), the screen pre-fills it, and
  the agent's `read_inspection` tool gains an optional `dashboard_km` argument (falling back to the
  remembered value), so the agent can ask the user for it.

### UI (Inspection screen)

- Optional numeric input "Dashboard km (optional)" above **Run inspection**.
- In the report, a dedicated card above the checks list:

```
Lifetime average speed            41 km/h
224,680 km · 5,480 engine h · idle 23 %
Mostly mixed, leaning city
Source: OBFCM distance + engine run time (Mode 09)
```

- Plus a check row `avg-speed` (status `info`, or `warn` for the tampering flags) so the verdict,
  score, agent digest and vehicle report pick it up with no extra wiring.
- All new strings in `en` and `ro` locales (`inspection` namespace).

### Simulator

MockTransport scenario fields for `0916`, `0917`, `017F`, `014E`, `01A6` (default absent, so existing
profiles keep behaving as today — the Golf 2009 realistically has none). A settings/scenario toggle
to serve a "2021+ EU car" set so the full card renders without hardware.

### Docs

Update `docs/features/used-car-inspection.md`, the OBD2 reference for the new PIDs / InfoTypes, a
curated concept node in `graph/curated.json`, and the plan in `docs/plans/`.

## Calls made by Claude (owner to check)

- Lives **inside the used-car inspection** (not a separate screen).
- Plausibility range 5–130 km/h; bands 30 / 60 km/h; low-average flag 15 km/h; rollback tolerance
  max(1,000 km, 2 %).
- Tampering flags are `warn`, never `fail`; the number itself never changes the score.
- Mode 09 layouts shown as "experimental" (project convention); 0x16 enabled only with a published
  layout, otherwise switched off in code (see Trust in the decoded layouts).
- The 5 km/h lower limit does not apply to dashboard-typed distances (they feed the rollback flag).
- Dashboard km remembered per car for the session and passed to the agent tool.

## Left to the builder

File/module names, test structure, exact copy wording, card styling within the existing design
system, how the scenario toggle is surfaced in simulator settings.
