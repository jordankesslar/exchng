import { TrendingUp } from 'lucide-react';
import { MarketTable } from '@/components/market/MarketTable';

export default function MarketPage() {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-6">
      <header className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Markets</h1>
        <p className="text-sm text-muted-foreground">
          Every listed pair, priced live. Tap a row to trade it.
        </p>
      </header>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <TrendingUp size={14} className="text-muted-foreground" />
          <span className="text-sm font-semibold text-foreground">All markets</span>
        </div>
        <MarketTable searchable />
      </div>
    </div>
  );
}
