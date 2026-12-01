# Plan 36 — Code practices: enforced formatting, stricter lint, layering

**Size:** M (1 day) · **Depends on:** — · **Roadmap:** engineering health (no roadmap item)

## Goal

The conventions the docs already state are checked by tooling instead of by memory: formatting runs
in CI and agrees on every OS, lint catches unhandled promises and React Compiler violations, and the
"features import only `@/shared/*`" rule holds with no exceptions outside the composition points.

## Why

A best-practices review on 2026-12-01 found the code itself disciplined (strict TypeScript, no
`any` casts, no `@ts-ignore`, no empty catches, the core free of React Native) and CI green, but:

1. **Formatting was not enforced.** 39 files did not match Prettier and CI never ran it. A Windows
   checkout (`core.autocrlf=true`, no `.gitattributes`) read as ~580 unformatted files, which is why
   `npm run format` rewrote line endings there.
2. **A raw NUL byte** in `src/shared/state/errorLogStore.ts` (the dedup key separator) made git treat
   the file as binary, so its diffs never showed in review.
3. **Lint was weaker than the toolchain allows.** ESLint 8 (unsupported) without type information,
   so unhandled promises went unnoticed: 60 async functions passed where React or a timer expects a
   void callback, and `installGlobalErrorHandlers` only sees unhandled rejections on the web. The
   React Compiler rules shipped with `eslint-plugin-react-hooks` 7 were off.
4. **Layering drift.** 19 slices imported another feature and `src/shared/ui/AppSplash.tsx`
   imported two, against [architecture → UI: feature-sliced](../architecture.md#ui-feature-sliced).
5. **Smaller items:** 8 whole-store zustand subscriptions, an unexplained `exhaustive-deps`
   suppression in `DpfScreen`, a component (`Picker`) defined inside another, committed probe files
   and a tracked build artefact (`.tamagui/tamagui.config.json`), and an untested `CodingScreen`.

## What changed

- **Formatting.** `.gitattributes` (`* text=auto eol=lf`); `npm run format:check` in `npm run ci` and
  in `.github/workflows/ci.yml`; the 39 files formatted. Hand-aligned data tables keep their layout
  with `// prettier-ignore` (VIN transliteration, WMI tables, Mode 06 / IUPR byte fixtures).
- **ESLint 10, flat config** (`eslint.config.mjs`, replaces `.eslintrc.cjs`): `typescript-eslint`
  with type information (`tsconfig.eslint.json` covers every linted file — about a hundred
  `*.test.ts` files were in neither tsconfig), `@eslint-react` (replaces the unmaintained
  `eslint-plugin-react`), `eslint-plugin-react-hooks` 7 recommended (React Compiler rules), and as
  errors `no-floating-promises`, `no-misused-promises`, `switch-exhaustiveness-check`.
  `npm run lint` fails on any warning. `no-array-index-key` is off (the lists it flags are static
  notes); test mocks may keep hook names.
- **Unhandled promises.** `asyncHandler(source, fn)` in `errorLogStore.ts` adapts an async function
  to a void callback and records a rejection in the error log; every async `onPress` / timer
  callback uses it, or `void` where the function catches everything itself. The BLE scan's
  `startDeviceScan` / `stopDeviceScan` promises are caught.
- **React rules.** Stable instances via lazy `useState` instead of `useRef(x).current`; latest-value
  refs synced in a layout effect; state that follows a prop is adjusted during render (scan compare,
  history / trip car filter, feedback reset on blur, measuring log on disconnect, guide deep link);
  hydration read with `useSyncExternalStore` (`useLanguageSync`, `AppSplash`); React 19 context
  syntax. Four effects that load from an external system keep a documented suppression.
- **Layering**, now lint-enforced (`no-restricted-imports` on `@/features/*`): the vehicle-select
  re-exports were deleted; promoted to shared: `moduleScanStore`, `adaptationsStore`,
  `adaptationService` (`src/shared/adaptations/`), the connection service with `reconnect`,
  `flapGuard`, `diagnoseFailure` (`src/shared/connection/`), `GuideLinks` and `HintCard`
  (`src/shared/ui/`); the Connect route composes `FirstRunCard` into `ConnectionScreen`; the root
  layout hands `AppSplash` the maintenance store.
- **Zustand.** Whole-store subscriptions became `useShallow` selectors; in the adaptations,
  module-scan and routines hooks the actions are now listed as dependencies, which removed eight
  "store methods are stable" suppressions.
- **Tests.** `CodingScreen.test.tsx` (11 % → 91 % lines), `errorLogStore.test.ts` (`asyncHandler`),
  `test/app/ConnectRoute.test.tsx`.

## Acceptance

`npm run typecheck`, `npm run typecheck:app`, `npm run lint` (0 warnings), `npm run format:check`
and `npm test` all pass.
