import { YStack, XStack, Text, Paragraph } from 'tamagui';
import { ValueCard } from '@/shared/ui';
import type { FaultGuide } from '@/shared/vehicles/faultGuides';
import type { FreezeFrame } from '@/shared/obd-core/session/DiagnosticSession';
import { useTranslation } from '@/shared/i18n';

/** The freeze frame captured with this code, or a one-line note when the guide expects one but
 *  none was captured. Renders nothing when the guide does not care about the freeze frame. */
export function CodeFreezeFrame({
  code,
  guide,
  freezeFrames,
}: {
  code: string;
  guide: FaultGuide;
  freezeFrames: FreezeFrame[];
}) {
  const { t } = useTranslation('faultCodes');
  const ff = guide.freezeFrame ? freezeFrames.find((f) => f.triggerDtc === code) : undefined;
  if (ff)
    return (
      <YStack gap="$1">
        <Text fontWeight="700" fontSize="$2">
          {t('freezeFrame.title')}
        </Text>
        <XStack flexWrap="wrap" gap="$2">
          {ff.values.map((v) => (
            <ValueCard key={v.pid} name={v.name} value={v.value} unit={v.unit} />
          ))}
        </XStack>
      </YStack>
    );
  if (guide.freezeFrame)
    return (
      <Paragraph theme="alt2" fontSize="$2">
        {t('guide.noFreezeFrame')}
      </Paragraph>
    );
  return null;
}
