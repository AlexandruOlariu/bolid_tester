import { ConnectionScreen } from '@/features/connection';
import { FirstRunCard } from '@/features/onboarding';

/** The Connect tab composes the connection screen with the onboarding slice's first-run guide
 *  (plan 36): no feature imports another, so the app layer hands the card in. */
export default function ConnectRoute() {
  return <ConnectionScreen firstRun={<FirstRunCard />} />;
}
