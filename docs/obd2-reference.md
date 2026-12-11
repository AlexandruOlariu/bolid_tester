# OBD2 / ELM327 Reference

This is the technical reference the code in `src/shared/obd-core` implements. It is intentionally
concise; it documents exactly what the app uses.

## Transport protocols (ELM327 `ATSPn`)

| n   | Protocol                          | Notes                                      |
| --- | --------------------------------- | ------------------------------------------ |
| 0   | Auto                              | Let the ELM327 detect. **Default we use.** |
| 1   | SAE J1850 PWM                     | Ford (not in our cars).                    |
| 2   | SAE J1850 VPW                     | GM (not in our cars).                      |
| 3   | ISO 9141-2                        | K-line, 5-baud init. Older EU cars.        |
| 4   | ISO 14230-4 KWP2000, 5-baud init  | K-line.                                    |
| 5   | ISO 14230-4 KWP2000, fast init    | K-line. **Common on VW B5.5-era.**         |
| 6   | ISO 15765-4 CAN, 11-bit, 500 kbps | **Most 2008+ cars (e.g. Golf Plus 2009).** |
| 7   | ISO 15765-4 CAN, 29-bit, 500 kbps |                                            |
| 8   | ISO 15765-4 CAN, 11-bit, 250 kbps |                                            |
| 9   | ISO 15765-4 CAN, 29-bit, 250 kbps |                                            |
| A   | SAE J1939 (CAN)                   | Heavy vehicles.                            |

We default to **auto (`ATSP0`)**; the negotiated protocol is read back with `ATDPN` and stored on the
session and (when it matches) compared to the vehicle profile's `expectedProtocol`.

## ELM327 AT commands we use

| Command          | Effect                                                                |
| ---------------- | --------------------------------------------------------------------- |
| `ATZ`            | Reset (returns the version banner).                                   |
| `ATI`            | Print version id.                                                     |
| `ATE0`           | Echo off (we parse cleaner output).                                   |
| `ATL0`           | Linefeeds off.                                                        |
| `ATS0`           | Spaces off (compact hex).                                             |
| `ATH1` / `ATH0`  | Headers on / off.                                                     |
| `ATSP0`          | Set protocol = auto.                                                  |
| `ATSPn`          | Force protocol n (used to retry a profile's expected protocol).       |
| `ATDP` / `ATDPN` | Describe current protocol (name / number).                            |
| `ATAT1`          | Adaptive timing on.                                                   |
| `ATST hh`        | Set response timeout (×4 ms).                                         |
| `ATRV`           | Read battery voltage (e.g. `12.3V`).                                  |
| `ATCRA hhh`      | Set CAN RX filter (for extended/manufacturer PIDs on a specific ECU). |
| `ATCAF1/0`       | CAN auto-formatting on/off.                                           |

Commands are terminated with `\r`. A complete response ends with the prompt character `>`.
A bare `\r` (an empty command) makes the ELM327 **repeat the previous command**.

### Low power / auto-sleep

ELM327 chips (and most clones, the Vgate included) drop into a low-power mode after a period with no
activity — typically tens of seconds, or when the car's bus goes quiet. The first byte received
wakes the chip, and the command that byte belonged to is **lost** (no reply, so it times out). The
client therefore sends a short wake-up before a command that follows a long silence
(`Elm327Options.wakeAfterIdleMs`, 20 s by default for BLE): a bare `\r` when repeating the last
command is harmless, otherwise `ATI`; it waits up to 600 ms for the prompt and discards the reply.
See [connection](./features/connection.md#adapter-sleep--wake). The real delay of the Vgate is
still to be measured on the car (plan 12, deferred).

## OBD2 modes (services)

| Mode | Meaning                                                 | Response prefix |
| ---- | ------------------------------------------------------- | --------------- |
| 01   | Current live data                                       | `41`            |
| 02   | Freeze-frame data                                       | `42`            |
| 03   | Stored DTCs                                             | `43`            |
| 04   | Clear DTCs / MIL                                        | `44`            |
| 06   | On-board monitor test results                           | `46`            |
| 07   | Pending DTCs                                            | `47`            |
| 09   | Vehicle info (VIN, etc.)                                | `49`            |
| 0A   | Permanent DTCs                                          | `4A`            |
| 22   | Manufacturer-specific data (UDS `readDataByIdentifier`) | `62`            |

Request format: mode + PID as hex, e.g. `010C` (Mode 01, PID 0C = RPM). The reply echoes mode+0x40,
then the PID, then the data bytes, e.g. `41 0C 1A F8`.

### Multi-ECU (functional) responses

Most requests are **functional** (broadcast to all ECUs). With headers off (`ATH0`) on a car where
more than one ECU answers — e.g. Mode 03 stored DTCs, or `0100` supported-PID bitmaps on an
engine+transmission car — a real adapter prints **one plain hex line per responding ECU**:

```
43 01 03 01      ← engine: one DTC (P0301)
43 01 C1 00      ← transmission: one DTC (U0100)
```

These lines must be parsed **per line** — never concatenated, or a second ECU's `43` service byte
folds into the first ECU's DTC stream and fabricates phantom codes. `responseParser` exposes them as
`ParsedResponse.frames` (one entry per line; `bytes` stays the first frame for single-ECU
back-compat). `readDtcs` strips each frame's own service byte and merges/dedupes; `discoverSupportedPids`
ORs the per-ECU bitmaps (the supported-PID set is the union across ECUs). A single ECU's response
longer than 7 bytes is a different thing — one ISO-TP multi-frame message (`N:`-prefixed segment
lines), reassembled into a single frame.

## Mode 01 PIDs we decode

`A`, `B`, `C`, `D` are the successive data bytes (decimal).

| PID                 | Name                              | Formula                                                | Unit |
| ------------------- | --------------------------------- | ------------------------------------------------------ | ---- |
| 0100/0120/0140/0160 | Supported PIDs (bitmap)           | bit set ⇒ supported                                    | —    |
| 0101                | Monitor status since DTCs cleared | A bit7 = MIL on; A&0x7F = DTC count; B/C/D = readiness | —    |
| 0103                | Fuel system status                | bitmask                                                | —    |
| 0104                | Calculated engine load            | A·100/255                                              | %    |
| 0105                | Engine coolant temp               | A−40                                                   | °C   |
| 0106                | Short-term fuel trim (B1)         | (A−128)·100/128                                        | %    |
| 0107                | Long-term fuel trim (B1)          | (A−128)·100/128                                        | %    |
| 010A                | Fuel pressure                     | A·3                                                    | kPa  |
| 010B                | Intake manifold abs. pressure     | A                                                      | kPa  |
| 010C                | Engine RPM                        | (256A+B)/4                                             | rpm  |
| 010D                | Vehicle speed                     | A                                                      | km/h |
| 010E                | Timing advance                    | A/2−64                                                 | °    |
| 010F                | Intake air temp                   | A−40                                                   | °C   |
| 0110                | MAF air flow                      | (256A+B)/100                                           | g/s  |
| 0111                | Throttle position                 | A·100/255                                              | %    |
| 011F                | Run time since engine start       | 256A+B                                                 | s    |
| 0121                | Distance with MIL on              | 256A+B                                                 | km   |
| 012F                | Fuel tank level                   | A·100/255                                              | %    |
| 0133                | Barometric pressure               | A                                                      | kPa  |
| 0142                | Control module voltage            | (256A+B)/1000                                          | V    |
| 0146                | Ambient air temp                  | A−40                                                   | °C   |
| 014E                | Time since DTCs cleared           | 256A+B                                                 | min  |
| 015C                | Engine oil temp                   | A−40                                                   | °C   |
| 015E                | Engine fuel rate                  | (256A+B)/20                                            | L/h  |
| 017F                | Engine run time (lifetime)        | A bit0/1 = total/idle supported; B–E total, F–I idle   | s    |
| 01A6                | Odometer                          | (A·2²⁴+B·2¹⁶+C·2⁸+D)/10                                | km   |

`017F` is 13 data bytes: each run time is a uint32 big-endian (J–M = PTO). It is decoded by
`decodePid7F` (`obd/engineRunTime.ts`), not the live-data registry; total unsupported (bit0 clear)
or reading `FFFFFFFF` (not available) or 0 ⇒ no run time; idle unsupported or `FFFFFFFF` ⇒ no idle
time. The session decodes a `017F` answer only when it starts `41 7F`.

Diesels typically expose fewer PIDs (often no MAF/lambda the same way; coolant, RPM, speed, IAT,
MAP, load, run-time, voltage are usually present). The app **only** shows PIDs the ECU reports as
supported (from the bitmap) — see [`features/live-data.md`](./features/live-data.md).

## DTC encoding

Each DTC is **2 bytes**. The top 2 bits of the first byte select the letter; the next 2 bits are the
first digit; the remaining nibble is the second digit; the second byte gives the 3rd and 4th digits.

```
First byte bits 7..6 → letter:  00=P (powertrain) 01=C (chassis) 10=B (body) 11=U (network)
First byte bits 5..4 → digit 1 (0–3)
First byte bits 3..0 → digit 2 (hex)
Second byte         → digits 3 & 4 (two hex nibbles)
```

Example: bytes `01 33` → `00` ⇒ `P`, `00` ⇒ `0`, `1` ⇒ `1`, `33` ⇒ `33` → **`P0133`**.

- **Mode 03** response `43` is followed by DTC byte-pairs (`00 00` padding means "no code").
- **Mode 07** (`47`) = pending; **Mode 0A** (`4A`) = permanent.
- **Mode 04** clears DTCs and turns off the MIL; success reply is `44`.

Descriptions come from the DTC database in `src/shared/obd-core/obd/dtcDatabase/` — the SAE J2012
generic set (P0, P2, P34xx, B0, C0, U0) plus VAG / Fiat manufacturer packs, with a system,
subsystem and severity hint per code. See
[`features/fault-codes.md`](./features/fault-codes.md#dtc-database) for the API, the sourcing rule
and the severity rules. Code ranges per J2012 (the database's `DTC_RANGES`):

| Range                     | Owner        | Subsystem                                                                                                                                                                                 |
| ------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `P0xxx`                   | SAE          | by the third character: 0 fuel & air + aux emission · 1–2 fuel & air · 3 ignition / misfire · 4 auxiliary emission · 5 speed & idle · 6 computer & output · 7–9 transmission · A–C hybrid |
| `P1xxx`                   | Manufacturer | same grouping as P0                                                                                                                                                                       |
| `P2xxx`                   | SAE          | 20–22 fuel & air + aux emission · 23 misfire · 24 aux emission · 25 aux inputs · 26 computer · 27–28 transmission · 29–2A fuel & air                                                      |
| `P3000–P33FF`             | Manufacturer | —                                                                                                                                                                                         |
| `P3400–P34FF`             | SAE          | cylinder deactivation / valve control (P35xx–P3FFF reserved)                                                                                                                              |
| `B0`, `C0`, `U0`          | SAE          | body · chassis · network (U00 bus, U01–U02 lost communication, U03 software, U04 invalid data)                                                                                            |
| `B1/B2`, `C1/C2`, `U1/U2` | Manufacturer | —                                                                                                                                                                                         |

A code with no entry is shown as `<System> — <subsystem> fault (<code>)`.

## VIN (Mode 09 PID 02)

Request `0902`. On CAN the response is a multi-frame (ISO-TP) message; on K-line it arrives as
several lines. The app strips the `49 02` headers and a leading frame/count byte, concatenates the
remaining bytes, and decodes ASCII to the 17-character VIN.

## Mode 09 lifetime counters

**OBFCM** (on-board fuel consumption monitoring) — Mode 09 InfoType `0x17`, request `0917` (VCDS
"Type 17" is hex; the OBD-on-UDS alias is DID `F817`). Mandatory for EU registrations from
2021-01-01 (Reg. (EU) 2018/1832, Annex XXII). Response `49 17 01` + 16 bytes, four uint32
big-endian:

| Bytes | Counter                | Scale  |
| ----- | ---------------------- | ------ |
| 0–3   | Recent distance        | ÷10 km |
| 4–7   | Lifetime distance      | ÷10 km |
| 8–11  | Recent fuel consumed   | ÷100 L |
| 12–15 | Lifetime fuel consumed | ÷100 L |

`FFFFFFFF` = not available for that counter. Decoded by `decodeObfcm` (`obd/obfcm.ts`): a field
reading `FFFFFFFF` is `null`; a response that is not `49 17`, has fewer than 16 data bytes, or has
every counter unavailable decodes to `null`. Example (Golf 8):
`49 17 01 00 00 9A B1 00 00 9B 0D 00 00 8B F9 00 00 8D 28` → 3960.1 km / 3969.3 km / 358.33 L /
361.36 L.

**Source of the layout:** community captures with raw and decoded values (github.com/Anush-aj/obfcm;
forums.ross-tech.com thread 36805), confirmed by the SAE J1979-DA (2017-02) Annex G InfoType
table's ITID `0x17` rows (see the `0916` source below). Not yet confirmed on a real EU car, so the
app labels these values **experimental**. The counters can reset on ECU replacement or battery
disconnect.

**Engine run/idle time** — Mode 09 InfoType `0x16`, request `0916` (VCDS "Type 16 Engine Run-Idle
Time"; OBD-on-UDS DID `F816`). Response `49 16 01` + 32 bytes, eight uint32 big-endian as
Recent/Lifetime pairs:

| Bytes | Counter                                   | Scale |
| ----- | ----------------------------------------- | ----- |
| 0–3   | Ignition counter (Recent)                 | count |
| 4–7   | Ignition counter (Lifetime)               | count |
| 8–11  | Fuelled engine ignition cycles (Recent)   | count |
| 12–15 | Fuelled engine ignition cycles (Lifetime) | count |
| 16–19 | Total engine run time (Recent)            | s     |
| 20–23 | Total engine run time (Lifetime)          | s     |
| 24–27 | Total idle engine run time (Recent)       | s     |
| 28–31 | Total idle engine run time (Lifetime)     | s     |

Decoded by `decodeMode09RunIdle` (`obd/engineRunTime.ts`) into the **Lifetime** run and idle
times; switched on by `MODE09_RUN_IDLE_ENABLED`. A response that is not `49 16`, has fewer than 32
data bytes, or reads `FFFFFFFF` or 0 for lifetime run time decodes to `null` (so the session falls
through to `017F`); lifetime idle reading
`FFFFFFFF` ⇒ no idle time. "Recent" values reset with Service $04 or after 50 h of propulsion
time; "Lifetime" values reset only on loss of KAM/NVRAM (keep-alive / non-volatile memory) or ECU
reprogramming.

**Source of the layout:** SAE J1979-DA (2017-02) Annex G InfoType table, ITID `0x16` rows (field
order, 4-byte widths, 1 s/bit; Note G: NODI = 1), as transcribed in github.com/ctrlfrmb/opensource
(`doc/develop/SAE J1979协议合集/J1979DA_201702_Annex G - InfoType IDs.xlsx`). The same table's
`0x17` rows match a raw + decoded `0917` capture (2020 Ford E-350, CarDAQ-Plus 3), and
its `0x16` field order matches the VCDS Type 16 readouts in forums.ross-tech.com thread 36805
(Golf 8: run time 178024 s / 181545 s, idle 18618 s / 20231 s, Recent / Lifetime). No raw `0916`
capture has been published, so these values are **experimental** too; the unit test encodes the
Golf 8 VCDS values per the table.

## Error/notice strings from the ELM327

`NO DATA`, `SEARCHING...`, `UNABLE TO CONNECT`, `BUS INIT: ...`, `STOPPED`, `BUFFER FULL`, `?`
(unknown command), `CAN ERROR`. The client recognizes these and maps them to typed results rather
than treating them as hex.

## References

- ELM327 datasheet (Elm Electronics) — AT command set and protocols.
- Wikipedia: OBD-II PIDs — PID formulas (cross-checked).
- ISO 15765-4 (CAN), ISO 14230-4 (KWP2000), ISO 9141-2.
