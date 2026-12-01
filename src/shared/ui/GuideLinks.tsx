import { router } from 'expo-router';
import { XStack, Button } from 'tamagui';
import type { FaultGuide } from '@/shared/vehicles/faultGuides';
import { useTranslation } from '@/shared/i18n';
import { HIT_SLOP } from './SegmentedControl';

/** Deep-link buttons of a fault guide (Related data → Extended PIDs, Open routine → Routines).
 *  Shared by the Faults screen (inline guide and detail sheet) and the AI report (plan 36). Renders nothing without links. */
export function GuideLinks({ guide, onNavigate }: { guide: FaultGuide; onNavigate?: () => void }) {
  const { t } = useTranslation('faultCodes');
  const dids = guide.relatedDids ?? [];
  if (dids.length === 0 && !guide.routineId) return null;
  return (
    <XStack gap="$2" flexWrap="wrap">
      {dids.length > 0 ? (
        <Button
          size="$3"
          hitSlop={HIT_SLOP}
          theme="blue"
          onPress={() => {
            onNavigate?.();
            router.push(`/extended?dids=${encodeURIComponent(dids.join(','))}`);
          }}
        >
          {t('guide.relatedData')}
        </Button>
      ) : null}
      {guide.routineId ? (
        <Button
          size="$3"
          hitSlop={HIT_SLOP}
          theme="blue"
          onPress={() => {
            onNavigate?.();
            router.push('/routines');
          }}
        >
          {t('guide.openRoutine')}
        </Button>
      ) : null}
    </XStack>
  );
}
