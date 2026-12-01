/** Coding screen on the simulated Golf (plan 36 coverage): without a CAN session the screen says
 *  coding is unavailable; with one, the BCM editor asks for a read first, a flipped bit shows in the
 *  before → after preview, the write stays gated until **Unlock writing** is on, and a confirmed
 *  write is verified and leaves nothing left to write. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import { renderWithProviders } from '@test/renderWithProviders';
import { connectSimulator } from '@test/simulator';
import { useVehicleStore } from '@/shared/state/vehicleStore';
import { useCodingStore } from '../model/codingStore';
import { CodingScreen } from './CodingScreen';

/** waitFor bound for a step that reads or writes the simulated car. */
const WAIT = { timeout: 4000 };

/** True when the pressable a label sits in is disabled (walks up from the label text). */
type Node = ReturnType<typeof screen.getByText>;
/** The nearest ancestor of `node` that also contains `text` (scopes a query to one panel). */
const containerWith = (node: Node, text: string) => {
  let n: Node | null = node.parent;
  while (n && within(n).queryAllByText(text).length === 0) n = n.parent;
  if (!n) throw new Error(`no ancestor contains ${text}`);
  return n;
};
const isDisabled = (label: Node) => {
  let n: Node | null = label;
  while (n) {
    const props = n.props as { disabled?: boolean; accessibilityState?: { disabled?: boolean } };
    if (props.disabled || props.accessibilityState?.disabled) return true;
    n = n.parent;
  }
  return false;
};

describe('CodingScreen', () => {
  it('says coding is unavailable without a session', () => {
    renderWithProviders(<CodingScreen />);
    expect(screen.getByText(/Coding is unavailable for this car/)).toBeTruthy();
  });

  it('reads, previews a flipped bit, gates the write on unlock, and verifies it', async () => {
    useVehicleStore.setState({ selectedProfileId: 'golf-plus-2009-20tdi' });
    await connectSimulator({ vehicleId: 'golf-plus-2009-20tdi' });
    renderWithProviders(<CodingScreen />);

    // The editor's heading (the tweaks and backup panels name the module too).
    expect(screen.getAllByText('Central electrics (BCM)').length).toBeGreaterThan(0);
    expect(screen.getByText(/Read the module first/)).toBeTruthy();
    expect(isDisabled(screen.getByText('Unlock to write'))).toBe(true);

    fireEvent.press(screen.getByText('Read + backup'));
    await waitFor(() => expect(screen.getByText('Before → After')).toBeTruthy(), WAIT);
    expect(isDisabled(screen.getByText('Unlock to write'))).toBe(true);

    // Flip byte 1 bit 0 (needle sweep) in the raw editor: the preview marks the change.
    const bit = screen.getByRole('switch', { name: 'Byte 1 bit 0' });
    const before = bit.props.accessibilityState?.checked;
    fireEvent.press(bit);
    expect(
      screen.getByRole('switch', { name: 'Byte 1 bit 0' }).props.accessibilityState?.checked,
    ).toBe(!before);

    // Still locked: the change cannot be written yet.
    expect(isDisabled(screen.getByText('Unlock to write'))).toBe(true);
    fireEvent(screen.getByRole('switch', { name: 'Unlock writing' }), 'onCheckedChange', true);
    const write = screen.getByText('Write coding (experimental)');
    expect(isDisabled(write)).toBe(false);

    fireEvent.press(write);
    expect(screen.getByText(/Write the new coding to Central electrics \(BCM\)\?/)).toBeTruthy();
    fireEvent.press(screen.getByText('Confirm write'));

    await waitFor(() => expect(useCodingStore.getState().lastResult).toBe('Write verified.'), WAIT);
    expect(screen.getByText('Write verified.')).toBeTruthy();
    // The written coding becomes the new baseline once the write has released the adapter
    // (its `finally` resets the addressing after the result is shown): nothing left to write.
    await waitFor(() => expect(screen.getByText('No changes to write')).toBeTruthy(), WAIT);
    expect(isDisabled(screen.getByText('No changes to write'))).toBe(true);
  });

  it('cancelling the confirmation writes nothing', async () => {
    useVehicleStore.setState({ selectedProfileId: 'golf-plus-2009-20tdi' });
    await connectSimulator({ vehicleId: 'golf-plus-2009-20tdi' });
    renderWithProviders(<CodingScreen />);

    fireEvent.press(screen.getByText('Read + backup'));
    await waitFor(() => expect(screen.getByText('Before → After')).toBeTruthy(), WAIT);
    fireEvent.press(screen.getByRole('switch', { name: 'Byte 0 bit 1' }));
    fireEvent(screen.getByRole('switch', { name: 'Unlock writing' }), 'onCheckedChange', true);
    fireEvent.press(screen.getByText('Write coding (experimental)'));

    const confirm = containerWith(screen.getByText('Confirm write'), 'Cancel');
    fireEvent.press(within(confirm).getByText('Cancel'));
    expect(screen.queryByText('Confirm write')).toBeNull();
    expect(useCodingStore.getState().lastResult).toBeNull();
    expect(isDisabled(screen.getByText('Write coding (experimental)'))).toBe(false);
  });
});
