import { Suspense } from 'react';
import { WalletView } from '@/components/wallet/WalletView';

export default function WalletPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1200px] space-y-4 px-4 py-6">
          <div className="shimmer h-10 w-40 rounded-lg" />
          <div className="shimmer h-24 rounded-2xl" />
        </div>
      }
    >
      <WalletView />
    </Suspense>
  );
}
