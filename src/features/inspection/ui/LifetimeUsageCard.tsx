import { Card, Paragraph, Stack, Text, XStack } from 'tamagui';
import { useTranslation } from '@/shared/i18n';
import type { TFunction } from '@/shared/i18n';
import { formatNumber } from '@/shared/lib/format';
import type { LifetimeUsage, MissingLifetimeInput } from '@/shared/obd-core';

/** Lifetime average speed (plan 37), the headline of the used-car inspection's usage reads: the
 *  figure, the km / engine hours it is the ratio of, the usage band and where the inputs came from.
 *  The odometer / low-average warnings are rows of the checks list, not repeated here. See
 *  docs/superpowers/specs/2026-12-11-lifetime-average-speed-design.md ("UI (Inspection screen)"). */
export function LifetimeUsageCard({ usage }: { usage: LifetimeUsage }) {
  const { t } = useTranslation('inspection');

  const header = (value: string | null, experimental: boolean) => (
    <XStack justifyContent="space-between" alignItems="center" gap="$3">
      <XStack flex={1} gap="$2" alignItems="center" flexWrap="wrap">
        <Paragraph fontWeight="700">{t('lifetime.title')}</Paragraph>
        {experimental ? <ExperimentalTag label={t('lifetime.experimental')} /> : null}
      </XStack>
      {value ? (
        <Text fontSize="$7" fontWeight="800">
          {value}
        </Text>
      ) : null}
    </XStack>
  );

  return (
    <Card bordered padding="$3" gap="$1" backgroundColor="$color2">
      {usage.kind === 'lifetime' ? (
        <>
          {header(kmh(usage.avgSpeedKmh), usage.experimental)}
          <Paragraph size="$2">
            {[
              inputs(t, usage.distanceKm, usage.runTimeH),
              usage.idleSharePct === null
                ? null
                : t('lifetime.idle', { pct: formatNumber(usage.idleSharePct, 0) }),
              usage.lifetimeL100km === null
                ? null
                : t('lifetime.l100km', {
                    value: formatNumber(usage.lifetimeL100km, 1, { minFractionDigits: 1 }),
                  }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </Paragraph>
          <Paragraph fontWeight="700">{t(`lifetime.band.${usage.band}`)}</Paragraph>
          <Paragraph theme="alt2" size="$2">
            {t('lifetime.sourceLine', {
              distance: t(`lifetime.source.${usage.distanceSource}`),
              runTime: t(`lifetime.runSource.${usage.runTimeSource}`),
            })}
          </Paragraph>
        </>
      ) : usage.kind === 'partial' ? (
        <>
          {header(kmh(usage.avgSpeedKmh), false)}
          <Paragraph size="$2">{inputs(t, usage.distanceKm, usage.runTimeH)}</Paragraph>
          {usage.band ? (
            <Paragraph fontWeight="700">{t(`lifetime.band.${usage.band}`)}</Paragraph>
          ) : null}
          <Paragraph theme="alt2" size="$2">
            {t('lifetime.partial')}
          </Paragraph>
          <Paragraph theme="alt2" size="$2">
            {missingText(t, usage.missing)}
          </Paragraph>
        </>
      ) : usage.kind === 'implausible' ? (
        <>
          {header(null, usage.experimental)}
          <Paragraph size="$2">{inputs(t, usage.distanceKm, usage.runTimeH)}</Paragraph>
          <Paragraph theme="alt2" size="$2">
            {t('lifetime.implausible')}
          </Paragraph>
        </>
      ) : (
        <>
          {header(null, false)}
          <Paragraph theme="alt2" size="$2">
            {missingText(t, usage.missing)}
          </Paragraph>
        </>
      )}
    </Card>
  );
}

/** Amber pill with `$onFill` text — the VerificationBadge pattern (contrast-checked pair). */
function ExperimentalTag({ label }: { label: string }) {
  return (
    <Stack
      backgroundColor="$statusWarn"
      borderRadius="$10"
      paddingHorizontal="$2"
      paddingVertical={2}
      alignSelf="center"
    >
      <Text fontSize="$1" color="$onFill" fontWeight="700">
        {label}
      </Text>
    </Stack>
  );
}

/** Average speed as a whole number; units are never translated. */
function kmh(avg: number): string {
  return `${formatNumber(avg, 0)} km/h`;
}

/** Engine hours: one decimal below 10 h, whole hours above; never "0". */
function hours(h: number): string {
  if (h >= 10) return formatNumber(h, 0, { grouping: true });
  const rounded = Math.round(h * 10) / 10;
  return rounded > 0
    ? formatNumber(rounded, 1, { minFractionDigits: 1 })
    : `< ${formatNumber(0.1, 1)}`;
}

function inputs(t: TFunction, km: number, h: number): string {
  return t('lifetime.inputs', { km: formatNumber(km, 0, { grouping: true }), h: hours(h) });
}

/** Why there is no lifetime figure. Without run time the dashboard km cannot help, so that
 *  sentence wins when both are missing. */
function missingText(t: TFunction, missing: MissingLifetimeInput[]): string {
  if (missing.includes('runTime')) return t('lifetime.missing.runTime');
  if (missing.includes('distance')) return t('lifetime.missing.distance');
  return t('lifetime.unavailable');
}
