/** The lifetime average-speed card (plan 37): the headline figure, its inputs and source, and the
 *  partial / implausible / unavailable variants. */
import { screen } from '@testing-library/react-native';
import { renderWithProviders } from '@test/renderWithProviders';
import type { LifetimeUsage } from '@/shared/obd-core';
import { LifetimeUsageCard } from './LifetimeUsageCard';

const lifetime: LifetimeUsage = {
  kind: 'lifetime',
  avgSpeedKmh: 41.2,
  band: 'mixed',
  distanceKm: 224680,
  distanceSource: 'obfcm',
  runTimeH: 5480,
  runTimeSource: 'mode09',
  idleSharePct: 23.4,
  lifetimeL100km: null,
  experimental: true,
  rollback: null,
  lowAverage: false,
};

it('shows the lifetime average, its inputs, band and source', () => {
  renderWithProviders(<LifetimeUsageCard usage={lifetime} />);
  expect(screen.getByText('Lifetime average speed')).toBeTruthy();
  expect(screen.getByText('41 km/h')).toBeTruthy();
  expect(screen.getByText('224,680 km · 5,480 engine h · idle 23 %')).toBeTruthy();
  expect(screen.getByText('Mixed use')).toBeTruthy();
  expect(
    screen.getByText('Source: OBFCM distance (Mode 09) + engine run time (Mode 09)'),
  ).toBeTruthy();
  expect(screen.getByText('Experimental')).toBeTruthy();
});

it('shows a short run time with one decimal and no experimental tag for PID sources', () => {
  renderWithProviders(
    <LifetimeUsageCard
      usage={{
        ...lifetime,
        distanceKm: 300,
        distanceSource: 'dashboard',
        runTimeH: 7.25,
        runTimeSource: 'pid7f',
        avgSpeedKmh: 300 / 7.25,
        idleSharePct: null,
        experimental: false,
      }}
    />,
  );
  expect(screen.getByText('300 km · 7.3 engine h')).toBeTruthy();
  expect(screen.queryByText('Experimental')).toBeNull();
});

it('says which input is missing when the car reports no run time', () => {
  renderWithProviders(
    <LifetimeUsageCard usage={{ kind: 'unavailable', rollback: null, missing: ['runTime'] }} />,
  );
  expect(screen.getByText('The car does not report engine run time')).toBeTruthy();
});

it('shows only the run-time sentence when both inputs are missing', () => {
  renderWithProviders(
    <LifetimeUsageCard
      usage={{ kind: 'unavailable', rollback: null, missing: ['distance', 'runTime'] }}
    />,
  );
  expect(screen.getByText('The car does not report engine run time')).toBeTruthy();
  expect(screen.queryByText(/enter the dashboard km/)).toBeNull();
});

it('labels a since-clear figure partial and asks for the dashboard km when distance is missing', () => {
  renderWithProviders(
    <LifetimeUsageCard
      usage={{
        kind: 'partial',
        avgSpeedKmh: 35.6,
        band: null,
        distanceKm: 420,
        runTimeH: 0.01,
        rollback: null,
        missing: ['distance'],
      }}
    />,
  );
  expect(screen.getByText('36 km/h')).toBeTruthy();
  expect(screen.getByText(/^Partial/)).toBeTruthy();
  expect(screen.getByText('420 km · < 0.1 engine h')).toBeTruthy();
  expect(
    screen.getByText('The car does not report its lifetime distance — enter the dashboard km'),
  ).toBeTruthy();
  expect(screen.queryByText('Mixed use')).toBeNull();
});

it('refuses an implausible figure instead of showing it', () => {
  renderWithProviders(
    <LifetimeUsageCard
      usage={{
        kind: 'implausible',
        distanceKm: 224680,
        runTimeH: 900,
        avgSpeedKmh: 249.6,
        experimental: false,
        rollback: null,
      }}
    />,
  );
  expect(screen.getByText(/implausible/)).toBeTruthy();
  expect(screen.queryByText('250 km/h')).toBeNull();
  expect(screen.queryByText('Experimental')).toBeNull();
});

it('tags an implausible figure fed by Mode 09 values experimental', () => {
  renderWithProviders(
    <LifetimeUsageCard
      usage={{
        kind: 'implausible',
        distanceKm: 378000,
        runTimeH: 2,
        avgSpeedKmh: 189000,
        experimental: true,
        rollback: null,
      }}
    />,
  );
  expect(screen.getByText(/implausible/)).toBeTruthy();
  expect(screen.getByText('Experimental')).toBeTruthy();
  expect(screen.getByText('378,000 km · 2.0 engine h')).toBeTruthy();
});

it('shows the lifetime L/100 km when the car reports it', () => {
  renderWithProviders(<LifetimeUsageCard usage={{ ...lifetime, lifetimeL100km: 6.04 }} />);
  expect(
    screen.getByText('224,680 km · 5,480 engine h · idle 23 % · 6.0 L/100 km lifetime'),
  ).toBeTruthy();
});
