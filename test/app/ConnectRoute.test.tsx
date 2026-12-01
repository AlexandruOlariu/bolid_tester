/** The Connect tab route (`src/app/index.tsx`) composes the connection screen with the onboarding
 *  slice's first-run guide (plan 36): features never import each other, so the app layer hands the
 *  card in. Lives under test/ because expo-router would treat a `*.test.tsx` in src/app as a route. */
import { screen } from '@testing-library/react-native';
import { renderWithProviders } from '@test/renderWithProviders';
import { useSettingsStore } from '@/shared/state/settingsStore';
import ConnectRoute from '@/app/index';

describe('Connect route', () => {
  it('shows the connection screen with the first-run guide wired in', () => {
    useSettingsStore.setState({ adapterSource: 'mock' });
    renderWithProviders(<ConnectRoute />);
    expect(screen.getByText('Connect to simulator')).toBeTruthy();
    expect(screen.getByText('Getting started')).toBeTruthy();
  });
});
