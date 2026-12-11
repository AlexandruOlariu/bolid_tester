/** Inspection screen, lifetime average speed (plan 37): the dashboard km typed with separators is
 *  remembered per car and fed to the run, and the lifetime card says what the car could not report
 *  (the simulated Golf 2009 has no run-time counter). */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { renderWithProviders } from '@test/renderWithProviders';
import { connectSimulator } from '@test/simulator';
import { activeCarStamp } from '@/shared/state/activeProfile';
import { historyVehicleKey } from '@/shared/state/historyStore';
import { runInspection } from '../api/runInspection';
import { useInspectionStore } from '../model/inspectionStore';
import { InspectionScreen } from './InspectionScreen';

jest.mock('../api/runInspection', () => {
  const actual = jest.requireActual('../api/runInspection');
  return { ...actual, runInspection: jest.fn(actual.runInspection) };
});

describe('InspectionScreen — lifetime usage', () => {
  it('remembers the dashboard km for the car and shows the lifetime card after a run', async () => {
    await connectSimulator();
    renderWithProviders(<InspectionScreen />);

    const input = screen.getByLabelText('Dashboard km (optional)');
    fireEvent.changeText(input, '224.680');
    expect(screen.getByDisplayValue('224.680')).toBeTruthy();
    const key = historyVehicleKey(activeCarStamp());
    expect(useInspectionStore.getState().dashboardKm[key]).toBe(224680);

    fireEvent.changeText(input, 'abc');
    expect(useInspectionStore.getState().dashboardKm[key]).toBeUndefined();
    fireEvent.changeText(input, '224 680');

    await act(async () => {
      fireEvent.press(screen.getByText('Run inspection'));
    });
    // The card (its sentence) plus the `avg-speed` row of the checks list share the title.
    expect(
      await screen.findByText('The car does not report engine run time', {}, { timeout: 10000 }),
    ).toBeTruthy();
    expect(screen.getAllByText('Lifetime average speed')).toHaveLength(2);
    expect(runInspection).toHaveBeenCalledWith(expect.anything(), expect.anything(), 224680);
  });
});
