'use client';

import { usePathname } from 'next/navigation';
import { useSession } from '@/lib/session';
import { SupportChat } from './SupportChat';

/**
 * The floating support bubble, present on every page except /support itself —
 * there the full thread is already on screen, so a bubble over it would just
 * be a second copy of the same conversation.
 */
export function SupportLauncher() {
  const pathname = usePathname();
  const { me, brand } = useSession();

  if (!me || pathname === '/support') return null;

  return <SupportChat userId={me.id} supportEmail={brand?.supportEmail} />;
}
