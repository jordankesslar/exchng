import { Suspense } from 'react';
import { ExchangeView } from '@/components/trading/ExchangeView';

// useSearchParams needs a Suspense boundary so the rest of the shell can
// stream while the ?pair= deep link resolves.
export default function ExchangePage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-3 p-4">
          <div className="shimmer h-20 rounded-xl" />
          <div className="shimmer h-[420px] rounded-xl" />
        </div>
      }
    >
      <ExchangeView />
    </Suspense>
  );
}
