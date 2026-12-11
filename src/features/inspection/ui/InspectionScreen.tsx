import { useState } from 'react';
import { YStack, XStack, Paragraph, H2, H4, Button, Card, Text, Input } from 'tamagui';
import { Screen } from '@/shared/ui';
import { useSessionStore } from '@/shared/state/sessionStore';
import { useInspection } from '../hooks/useInspection';
import { parseKm } from '../model/parseKm';
import { LifetimeUsageCard } from './LifetimeUsageCard';
import { useTranslation } from '@/shared/i18n';
import { asyncHandler } from '@/shared/state/errorLogStore';

/** Verdict colours; the labels are `inspection:verdict.<verdict>` (plan 11). */
const VERDICT: Record<string, { color: string }> = {
  pass: { color: '$statusOk' },
  caution: { color: '$statusWarn' },
  fail: { color: '$statusError' },
};

const CHECK_COLOR: Record<string, string> = {
  pass: '$statusOk',
  warn: '$statusWarn',
  fail: '$statusError',
  info: '$muted',
};

export function InspectionScreen() {
  const { t } = useTranslation('inspection');
  const status = useSessionStore((s) => s.status);
  const { report, running, run, dashboardKm, setDashboardKm } = useInspection();
  // What the user typed, kept while it still means the stored km (so `224.680` is not rewritten
  // as `224680`); when the stored km changes under it — another car selected — the field shows
  // that car's km instead.
  const [kmText, setKmText] = useState<string | null>(null);
  const kmShown =
    kmText !== null && parseKm(kmText) === dashboardKm
      ? kmText
      : dashboardKm === null
        ? ''
        : String(dashboardKm);
  const onKmChange = (text: string) => {
    setKmText(text);
    setDashboardKm(parseKm(text));
  };
  const lifetime = report?.lifetime ?? null;

  if (status !== 'connected') {
    return (
      <Screen title={t('title')}>
        <Paragraph theme="alt2">{t('notConnected')}</Paragraph>
      </Screen>
    );
  }

  return (
    <Screen title={t('title')} subtitle={t('subtitle')}>
      <YStack gap="$1">
        <Paragraph theme="alt2" size="$2">
          {t('dashboardKm')}
        </Paragraph>
        <Input
          value={kmShown}
          onChangeText={onKmChange}
          keyboardType="numeric"
          placeholder="224 680"
          accessibilityLabel={t('dashboardKm')}
          accessibilityHint={t('dashboardKmHint')}
        />
        <Paragraph theme="alt2" size="$1">
          {t('dashboardKmHint')}
        </Paragraph>
      </YStack>
      <Button theme="blue" onPress={asyncHandler('inspection', run)} disabled={running}>
        {running ? t('running') : t('run')}
      </Button>

      {report ? (
        <YStack gap="$3">
          <Card bordered padding="$3" backgroundColor="$color2">
            <XStack justifyContent="space-between" alignItems="center">
              <H2 color={VERDICT[report.verdict].color}>{t(`verdict.${report.verdict}`)}</H2>
              <Text fontSize="$8" fontWeight="800">
                {report.score}
              </Text>
            </XStack>
          </Card>
          {lifetime ? <LifetimeUsageCard usage={lifetime} /> : null}
          <YStack gap="$2">
            {report.checks.map((c) => (
              <XStack key={c.id} gap="$3" alignItems="flex-start">
                <Text color={CHECK_COLOR[c.status]} fontWeight="800">
                  ●
                </Text>
                <YStack flex={1}>
                  <H4>{c.label}</H4>
                  <Paragraph theme="alt2" size="$2">
                    {c.detail}
                  </Paragraph>
                </YStack>
              </XStack>
            ))}
          </YStack>
        </YStack>
      ) : null}
    </Screen>
  );
}
