/** The root tab layout (`src/app/_layout.tsx`). Lives under test/ because expo-router would treat a
 *  `*.test.tsx` inside src/app as a route. `Tabs` is the stand-in from test/mocks/router.ts; the
 *  headless EngineHost (poll loop, alerts) and the animated splash are not under test here. */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen, within } from '@testing-library/react-native';
import RootLayout from '@/app/_layout';
import { lastTabsScreenOptions } from '@test/mocks/router';
import { setMockWindow, TABLET_WINDOW } from '@test/mocks/window';
import { renderWithProviders } from '@test/renderWithProviders';
import { act } from '@testing-library/react-native';
import { i18n } from '@/shared/i18n';
import { useMaintenanceStore } from '@/features/maintenance/model/maintenanceStore';

jest.mock('@/features/engine-host', () => ({ EngineHost: () => null }));
// The splash renders nothing here; its props are recorded so the language gate's wiring is checked.
const mockSplash = jest.fn((_props: { ready?: boolean }) => null);
jest.mock('@/shared/ui/AppSplash', () => ({
  AppSplash: (props: { ready?: boolean }) => mockSplash(props),
}));
// The language sync (plan 11) has its own test (src/shared/i18n/useLanguageSync.test.tsx); here it
// only reports whether the first language is applied.
let mockLanguageReady = true;
jest.mock('@/shared/i18n/useLanguageSync', () => ({ useLanguageSync: () => mockLanguageReady }));

/** The seven bottom tabs, in order: route file → tab title. */
const TABS: [string, string][] = [
  ['index', 'Connect'],
  ['vehicle', 'Vehicle'],
  ['dashboard', 'Live'],
  ['faults', 'Faults'],
  ['info', 'Info'],
  ['settings', 'Settings'],
  ['more', 'More'],
];

const APP_DIR = path.join(__dirname, '..', '..', 'src', 'app');

describe('RootLayout', () => {
  afterEach(() => {
    mockLanguageReady = true;
  });

  it('keeps the splash up until the UI language is applied (plan 11)', () => {
    mockLanguageReady = false;
    const view = render(<RootLayout />);
    // The layout also hands the splash the feature stores to wait for (plan 36).
    const extraStores = [useMaintenanceStore];
    expect(mockSplash).toHaveBeenLastCalledWith({ ready: false, extraStores });
    mockLanguageReady = true;
    view.rerender(<RootLayout />);
    expect(mockSplash).toHaveBeenLastCalledWith({ ready: true, extraStores });
  });

  it('shows the seven tabs with their titles, in order', () => {
    render(<RootLayout />);

    const bar = screen.getByTestId('tabs-root');
    const visible = within(bar)
      .queryAllByTestId(/^tab-/)
      .map((el) => [String(el.props.testID).slice(4), el.props.children]);
    expect(visible).toEqual(TABS);
  });

  it('shows the tab titles in Romanian when the language is Romanian (plan 11)', async () => {
    await act(async () => {
      await i18n.changeLanguage('ro');
    });
    render(<RootLayout />);

    const bar = screen.getByTestId('tabs-root');
    const titles = within(bar)
      .queryAllByTestId(/^tab-/)
      .map((el) => el.props.children);
    expect(titles).toEqual([
      'Conectare',
      'Vehicul',
      'Live',
      'Erori',
      'Info',
      'Setări',
      'Mai multe',
    ]);
  });

  it('registers every route file, hiding everything but the seven tabs', () => {
    render(<RootLayout />);

    const routes = fs
      .readdirSync(APP_DIR)
      .filter((f) => f.endsWith('.tsx') && !f.startsWith('_'))
      .map((f) => f.replace(/\.tsx$/, ''));
    const tabRoutes = new Set(TABS.map(([route]) => route));
    for (const route of routes) {
      const id = tabRoutes.has(route) ? `tab-${route}` : `hidden-${route}`;
      expect({ route, registered: screen.queryByTestId(id) !== null }).toEqual({
        route,
        registered: true,
      });
    }
  });

  it('keeps the bottom tab bar on a portrait phone (plan 21)', () => {
    render(<RootLayout />);

    expect(lastTabsScreenOptions).toMatchObject({
      tabBarPosition: 'bottom',
      tabBarVariant: 'uikit',
    });
    expect(lastTabsScreenOptions.tabBarLabelPosition).toBeUndefined();
  });

  it('moves the tabs to a left side rail on a tablet', () => {
    setMockWindow(TABLET_WINDOW);
    render(<RootLayout />);

    expect(lastTabsScreenOptions).toMatchObject({
      tabBarPosition: 'left',
      tabBarVariant: 'material',
      tabBarLabelPosition: 'below-icon',
    });
  });

  it('uses the side rail on a medium window in landscape that is tall enough', () => {
    setMockWindow({ width: 800, height: 600 });
    render(<RootLayout />);
    expect(lastTabsScreenOptions.tabBarPosition).toBe('left');
  });

  it('keeps the bottom bar on a phone in landscape (too short for the non-scrolling rail)', () => {
    setMockWindow({ width: 760, height: 360 });
    render(<RootLayout />);
    expect(lastTabsScreenOptions.tabBarPosition).toBe('bottom');
    setMockWindow({ width: 915, height: 412 }); // Pixel 7: expanded by width
    render(<RootLayout />);
    expect(lastTabsScreenOptions.tabBarPosition).toBe('bottom');
  });

  it('keeps the bottom bar on a medium window in portrait', () => {
    setMockWindow({ width: 760, height: 1100 });
    render(<RootLayout />);
    expect(lastTabsScreenOptions.tabBarPosition).toBe('bottom');
  });
  // Plan 20: the custom label (for the 1.5× font-scale cap) replaces React Navigation's styled one,
  // so it must bring the spacing from the icon itself when the label sits beside it.
  it('the tab label scales up to 1.5× and keeps its gap from the icon when beside it', () => {
    render(<RootLayout />);
    type LabelFn = (p: {
      children: string;
      color: string;
      position: string;
      focused: boolean;
    }) => React.ReactElement;
    const label = lastTabsScreenOptions.tabBarLabel as LabelFn;
    const styleOf = (position: string) => {
      const view = renderWithProviders(
        label({ children: 'Live', color: 'black', position, focused: true }),
      );
      const text = view.getByText('Live');
      const style = Object.assign({}, ...[text.props.style].flat(Infinity)) as Record<
        string,
        unknown
      >;
      expect(text.props.maxFontSizeMultiplier).toBe(1.5);
      view.unmount();
      return style;
    };
    expect(styleOf('beside-icon')).toMatchObject({ marginStart: 5 });
    expect(styleOf('below-icon').marginStart).toBeUndefined();
  });
});
