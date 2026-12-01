import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useRef } from 'react';
import { isCan } from '@/shared/obd-core';
import { useSessionStore } from '@/shared/state/sessionStore';
import { logError, asyncHandler } from '@/shared/state/errorLogStore';
import { securityDecisionForActiveCar } from '@/shared/security';
import type { GuidedRoutine } from '@/shared/vehicles';
import { useActiveProfile } from '@/shared/state/activeProfile';
import {
  checkInterlocks,
  checkInterlocksDuringRun,
  describeRoutineFailure,
  hasInterlocks,
  startRoutine,
  stopRoutine,
  keepAlive,
  readLiveValues,
} from '../api/routineService';
import { useRoutinesStore } from '../model/routinesStore';
import { translate } from '@/shared/i18n';

/** One periodic tick drives keep-alive, live values AND the interlock re-check, in that order —
 *  a single interval keeps the sequencing deterministic (no keep-alive racing an address switch). */
const TICK_MS = 1500;

/** Guided routines (output tests / basic settings): interlocks → start → tick (keep-alive + live
 *  values + interlock re-check, auto-stop on violation) → stop. One routine at a time; stop always
 *  restores default addressing. */
export function useRoutines() {
  const session = useSessionStore((s) => s.session);
  const profile = useActiveProfile();
  const { setActive, setInterlockFailures, setLiveValues, setMessage, unlocked } = useRoutinesStore(
    useShallow((st) => ({
      setActive: st.setActive,
      setInterlockFailures: st.setInterlockFailures,
      setLiveValues: st.setLiveValues,
      setMessage: st.setMessage,
      unlocked: st.unlocked,
    })),
  );
  const timersRef = useRef<{ tick?: ReturnType<typeof setInterval> }>({});
  const tickingRef = useRef(false);

  const routines = profile.routines ?? [];
  const available =
    !!session && routines.length > 0 && isCan(session?.currentProtocol ?? 'UNKNOWN');

  const clearTimers = () => {
    if (timersRef.current.tick) clearInterval(timersRef.current.tick);
    timersRef.current = {};
    tickingRef.current = false;
  };

  const stop = useCallback(
    async (routine: GuidedRoutine, finalPhase: 'done' | 'error' = 'done', message?: string) => {
      clearTimers();
      if (session) await stopRoutine(session, routine);
      setActive(null, finalPhase);
      setLiveValues([]);
      if (message) setMessage(message);
    },
    [session, setActive, setLiveValues, setMessage],
  );

  const start = useCallback(
    async (routine: GuidedRoutine) => {
      if (!session) return;
      if (!unlocked) {
        setMessage(translate('routines:msg.locked'));
        return;
      }
      setMessage(null);
      setActive(routine.id, 'checking');
      setInterlockFailures([]);
      try {
        const check = await checkInterlocks(session, routine);
        if (!check.ok) {
          setInterlockFailures(check.failures);
          setActive(null, 'blocked');
          return;
        }
        // SecurityAccess (plan 23): unlock with an installed plugin when there is one; without
        // one the routine is attempted unlocked and the module decides (NRC 0x33 is explained).
        const decision = await securityDecisionForActiveCar(routine.security, {
          reqHeader: routine.reqHeader,
        });
        await startRoutine(
          session,
          routine,
          decision.kind === 'unlock' ? { seedToKey: decision.security.seedToKey } : {},
        );
        setActive(routine.id, 'running');
        setMessage(
          routine.service === '2F'
            ? translate('routines:msg.outputRunning')
            : translate('routines:msg.started'),
        );
        timersRef.current.tick = setInterval(
          asyncHandler('routines', async () => {
            if (tickingRef.current) return; // previous tick still on the wire (slow BLE) — skip
            tickingRef.current = true;
            try {
              await keepAlive(session, routine).catch(() => undefined);
              const values = await readLiveValues(session, routine, profile.extendedPids ?? []);
              setLiveValues(values);
              // SAFETY: interlocks hold for the routine's whole life, not just its start — someone
              // starting the engine or moving off mid-test must stop it.
              if (hasInterlocks(routine)) {
                const check = await checkInterlocksDuringRun(session, routine);
                if (!check.ok) {
                  setInterlockFailures(check.failures);
                  await stop(
                    routine,
                    'error',
                    translate('routines:msg.interlockStop', { failure: check.failures[0] }),
                  );
                }
              }
            } catch {
              // transient read errors are tolerated; the next tick retries
            } finally {
              tickingRef.current = false;
            }
          }),
          TICK_MS,
        );
      } catch (e) {
        logError({
          source: 'routines',
          error: e,
          context: { routine: routine.name, id: routine.id },
        });
        await stop(routine, 'error', describeRoutineFailure(e, routine));
      }
    },
    [session, unlocked, profile, stop, setActive, setInterlockFailures, setLiveValues, setMessage],
  );

  // Safety: never leave a routine running when the screen unmounts.
  useEffect(() => {
    return () => {
      const active = useRoutinesStore.getState().activeId;
      if (active && session) {
        const routine = routines.find((r) => r.id === active);
        if (routine) void stopRoutine(session, routine);
      }
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- routines derives from the listed profile (memoised active profile, re-keyed when a garage car is edited); activeId is read via getState at unmount
  }, [session, profile]);

  return { available, routines, start, stop };
}
