import { create } from 'zustand';
import type { InspectionReport } from '@/shared/obd-core';
import { activeCarStamp } from '@/shared/state/activeProfile';
import type { HistoryVehicle } from '@/shared/state/historyStore';

interface InspectionState {
  report: InspectionReport | null;
  running: boolean;
  ranAt: number | null;
  /** The car `report` was produced for (`activeCarStamp()` when it was set), or null with no
   *  report — the unified vehicle report (plan 15) only uses a report stamped for its car. */
  ranFor: HistoryVehicle | null;
  /** Dashboard km the user typed (plan 37), per car — keyed by
   *  `historyVehicleKey(activeCarStamp())`, so two cars on one profile keep their own reading.
   *  In memory only, like the rest of this store. */
  dashboardKm: Record<string, number>;
  set: (patch: Partial<Pick<InspectionState, 'report' | 'running' | 'ranAt'>>) => void;
  /** Remember `km` for `carKey`; null forgets it. */
  setDashboardKm: (carKey: string, km: number | null) => void;
}

export const useInspectionStore = create<InspectionState>((set) => ({
  report: null,
  running: false,
  ranAt: null,
  ranFor: null,
  dashboardKm: {},
  set: (patch) =>
    set('report' in patch ? { ...patch, ranFor: patch.report ? activeCarStamp() : null } : patch),
  setDashboardKm: (carKey, km) =>
    set((s) => {
      const next = { ...s.dashboardKm };
      if (km === null) delete next[carKey];
      else next[carKey] = km;
      return { dashboardKm: next };
    }),
}));
