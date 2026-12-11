import { useCallback } from 'react';
import { useSessionStore } from '@/shared/state/sessionStore';
import { logError } from '@/shared/state/errorLogStore';
import { activeCarStamp, useActiveProfile } from '@/shared/state/activeProfile';
import { historyVehicleKey } from '@/shared/state/historyStore';
import { useInspectionStore } from '../model/inspectionStore';
import { runInspection } from '../api/runInspection';

/** Run a standard-OBD2 used-car snapshot and assess it (`runInspection`). CAN or K-line — uses only
 *  standard modes. The dashboard km the user typed (plan 37) is remembered per car and passed in. */
export function useInspection() {
  const session = useSessionStore((s) => s.session);
  const info = useSessionStore((s) => s.info);
  const status = useSessionStore((s) => s.status);
  const report = useInspectionStore((s) => s.report);
  const running = useInspectionStore((s) => s.running);
  const set = useInspectionStore((s) => s.set);
  const storeDashboardKm = useInspectionStore((s) => s.setDashboardKm);
  // `activeCarStamp()` reads the selection non-reactively; subscribing to the active profile (and
  // the session info, above) re-renders when the car changes, so the key follows it.
  useActiveProfile();
  const carKey = historyVehicleKey(activeCarStamp());
  const dashboardKm = useInspectionStore((s) => s.dashboardKm[carKey] ?? null);

  const setDashboardKm = useCallback(
    (km: number | null) => storeDashboardKm(carKey, km),
    [storeDashboardKm, carKey],
  );

  const run = useCallback(async () => {
    if (!session) return;
    set({ running: true });
    try {
      const next = await runInspection(session, info?.vin ?? null, dashboardKm);
      set({ report: next, running: false, ranAt: Date.now() });
    } catch (e) {
      logError({ source: 'inspection', error: e, severity: 'warning' });
      set({ running: false });
    }
  }, [session, info, set, dashboardKm]);

  return {
    connected: status === 'connected',
    report,
    running,
    run,
    dashboardKm,
    setDashboardKm,
  };
}
