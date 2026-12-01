import { useState } from 'react';
import { YStack, XStack, Paragraph, H4, Button } from 'tamagui';
import { Screen, UnlockBadge, HIT_SLOP, AccessibleSwitch } from '@/shared/ui';
import { useUnlockStatus } from '@/shared/security';
import { buildCodingView, type CodingByteView } from '@/shared/obd-core';
import type { CodingModule } from '@/shared/vehicles';
import { useCodingStore } from '../model/codingStore';
import { useCoding } from '../hooks/useCoding';
import { CodingTweaks } from './CodingTweaks';
import { CodingBackup } from './CodingBackup';
import { useTranslation } from '@/shared/i18n';
import { asyncHandler } from '@/shared/state/errorLogStore';

const hex2 = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();
const lowestBit = (mask: number) => mask & -mask;

/** Raw bit editor geometry (plan 20): 36 dp square bits 8 dp apart, each with a 4 dp hit slop, so
 *  every bit is a 44 dp target and neighbouring slops meet without overlapping — a tap near an edge
 *  never flips the next bit (React Native hit-tests the later sibling first). */
const BIT_SIZE = 36;
const BIT_GAP = 8;
const BIT_SLOP = BIT_GAP / 2;

/** Old→new coding preview: each byte in hex, changed bytes highlighted. */
function CodingPreview({ view }: { view: CodingByteView[] }) {
  return (
    <XStack flexWrap="wrap" gap="$1.5">
      {view.map((b) => (
        <Paragraph
          key={b.index}
          fontFamily="$mono"
          size="$3"
          color={b.changed ? '$statusWarn' : undefined}
          theme={b.changed ? undefined : 'alt2'}
        >
          {b.hex}
        </Paragraph>
      ))}
    </XStack>
  );
}

/** One byte: named fields as friendly controls (Switch / stepper) + a raw 8-bit editor. */
function ByteCard({
  byteView,
  onToggleBit,
  onSetField,
}: {
  byteView: CodingByteView;
  onToggleBit: (byte: number, bit: number) => void;
  onSetField: (byte: number, mask: number, value: number) => void;
}) {
  const { t } = useTranslation('coding');
  return (
    <YStack
      gap="$2"
      backgroundColor="$color1"
      borderRadius="$3"
      padding="$2"
      borderLeftWidth={byteView.changed ? 3 : 0}
      borderLeftColor="$statusWarn"
    >
      <XStack alignItems="center" gap="$2">
        <Paragraph fontFamily="$mono" theme="alt2" size="$2">
          {t('byte', { n: byteView.index })}
        </Paragraph>
        <Paragraph fontFamily="$mono">0x{byteView.hex}</Paragraph>
      </XStack>

      {byteView.fields.map((f) =>
        f.bit !== undefined ? (
          <XStack key={f.name} justifyContent="space-between" alignItems="center">
            <Paragraph flex={1} size="$2">
              {f.name}
              <Paragraph theme="alt2" size="$1">
                {'  '}
                {t('bit', { n: f.bit })}
              </Paragraph>
            </Paragraph>
            <AccessibleSwitch
              checked={f.value === 1}
              onCheckedChange={() => onToggleBit(byteView.index, f.bit!)}
              accessibilityLabel={`${f.name} (${t('bit', { n: f.bit })})`}
            />
          </XStack>
        ) : f.mask !== undefined ? (
          <XStack key={f.name} justifyContent="space-between" alignItems="center" gap="$2">
            <Paragraph flex={1} size="$2">
              {f.name}
              <Paragraph theme="alt2" size="$1">
                {'  '}mask 0x{hex2(f.mask)}
              </Paragraph>
            </Paragraph>
            <XStack alignItems="center" gap="$2">
              <Button
                size="$3"
                hitSlop={HIT_SLOP}
                circular
                accessibilityLabel={t('decrease', { name: f.name })}
                disabled={f.value <= 0}
                onPress={() =>
                  onSetField(byteView.index, f.mask!, Math.max(0, f.value - lowestBit(f.mask!)))
                }
              >
                −
              </Button>
              <Paragraph
                fontFamily="$mono"
                minWidth={28}
                textAlign="center"
                accessibilityLabel={`${f.name}: ${f.value / lowestBit(f.mask)}`}
              >
                {f.value / lowestBit(f.mask)}
              </Paragraph>
              <Button
                size="$3"
                hitSlop={HIT_SLOP}
                circular
                accessibilityLabel={t('increase', { name: f.name })}
                disabled={f.value >= f.mask}
                onPress={() =>
                  onSetField(
                    byteView.index,
                    f.mask!,
                    Math.min(f.mask!, f.value + lowestBit(f.mask!)),
                  )
                }
              >
                +
              </Button>
            </XStack>
          </XStack>
        ) : null,
      )}

      {/* Raw bit editor — flip any bit (incl. undocumented ones), msb first. Each bit is a named
          switch with its on / off state. */}
      <XStack gap={BIT_GAP} flexWrap="wrap">
        {byteView.bits.map((b) => (
          <Button
            key={b.bit}
            size="$3"
            hitSlop={BIT_SLOP}
            width={BIT_SIZE}
            paddingHorizontal={0}
            theme={b.value ? 'green' : undefined}
            role="switch"
            accessibilityRole="switch"
            accessibilityLabel={t('bitA11y', { byte: byteView.index, bit: b.bit })}
            accessibilityState={{ checked: b.value === 1 }}
            onPress={() => onToggleBit(byteView.index, b.bit)}
          >
            {b.value}
          </Button>
        ))}
      </XStack>
    </YStack>
  );
}

function ModuleEditor({ mod }: { mod: CodingModule }) {
  const { t } = useTranslation('coding');
  const { read, write, toggleBit, setField, fieldsFor, currentFor, partNumberFor } = useCoding();
  const unlocked = useCodingStore((s) => s.unlocked);
  const current = currentFor(mod);
  const [original, setOriginal] = useState<number[] | null>(null);
  const [confirming, setConfirming] = useState(false);

  const fields = fieldsFor(mod);
  const view = buildCodingView(current, fields, original ?? undefined);
  const dirty = !!original && view.some((b) => b.changed);
  // Plugin matching uses the scanned part number, as the write does (plan 23).
  const unlock = useUnlockStatus(mod.security, {
    reqHeader: mod.reqHeader,
    partNumber: partNumberFor(mod),
  });

  return (
    <YStack gap="$2" backgroundColor="$color2" padding="$3" borderRadius="$4">
      <XStack alignItems="center" gap="$2">
        <YStack flex={1}>
          <H4>{mod.module}</H4>
          <Paragraph theme="alt2" size="$2">
            DID {mod.codingDid}
            {mod.partNumber ? ` · ${mod.partNumber}` : ''}
          </Paragraph>
        </YStack>
        <Button
          size="$3"
          hitSlop={HIT_SLOP}
          onPress={asyncHandler('coding', async () => setOriginal((await read(mod)) ?? current))}
        >
          {t('readBackup')}
        </Button>
      </XStack>
      <UnlockBadge status={unlock} testID={`unlock-coding-${mod.reqHeader}`} />

      {original ? (
        <YStack gap="$1">
          <Paragraph theme="alt2" size="$2">
            {t('beforeAfter')}
          </Paragraph>
          <XStack gap="$2" alignItems="center">
            <CodingPreview view={buildCodingView(original, fields)} />
            <Paragraph theme="alt2">→</Paragraph>
            <CodingPreview view={view} />
          </XStack>
        </YStack>
      ) : (
        <Paragraph theme="alt2" size="$2">
          {t('readFirst')}
        </Paragraph>
      )}

      {view.map((b) => (
        <ByteCard
          key={b.index}
          byteView={b}
          onToggleBit={(byte, bit) => toggleBit(mod, current, byte, bit)}
          onSetField={(byte, mask, value) => setField(mod, current, byte, mask, value)}
        />
      ))}

      {!confirming ? (
        <Button
          theme="red"
          disabled={!unlocked || !original || !dirty}
          onPress={() => setConfirming(true)}
        >
          {!unlocked ? t('unlockToWrite') : !dirty ? t('noChanges') : t('write')}
        </Button>
      ) : (
        <YStack gap="$2" backgroundColor="$color1" padding="$2" borderRadius="$3">
          <Paragraph size="$2">{t('confirmText', { module: mod.module })}</Paragraph>
          <XStack gap="$2">
            <Button
              flex={1}
              size="$3"
              hitSlop={HIT_SLOP}
              theme="red"
              onPress={asyncHandler('coding', async () => {
                setConfirming(false);
                const ok = await write(mod, current);
                if (ok) setOriginal(current);
              })}
            >
              {t('confirmWrite')}
            </Button>
            <Button flex={1} size="$3" hitSlop={HIT_SLOP} onPress={() => setConfirming(false)}>
              {t('common:actions.cancel')}
            </Button>
          </XStack>
        </YStack>
      )}
    </YStack>
  );
}

export function CodingScreen() {
  const { t } = useTranslation('coding');
  const { available, modules } = useCoding();
  const unlocked = useCodingStore((s) => s.unlocked);
  const setUnlocked = useCodingStore((s) => s.setUnlocked);
  const lastResult = useCodingStore((s) => s.lastResult);

  if (!available) {
    return (
      <Screen title={t('title')}>
        <Paragraph theme="alt2">{t('unavailable')}</Paragraph>
      </Screen>
    );
  }

  return (
    <Screen title={t('title')} subtitle={t('subtitle')}>
      <XStack justifyContent="space-between" alignItems="center">
        <Paragraph flex={1}>{t('unlock')}</Paragraph>
        <AccessibleSwitch
          checked={unlocked}
          onCheckedChange={setUnlocked}
          accessibilityLabel={t('unlock')}
        />
      </XStack>
      {lastResult ? <Paragraph theme="alt2">{lastResult}</Paragraph> : null}

      <CodingTweaks />

      {modules.map((m) => (
        <ModuleEditor key={m.module} mod={m} />
      ))}

      <CodingBackup />
    </Screen>
  );
}
