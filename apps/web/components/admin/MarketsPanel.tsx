'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, Zap } from 'lucide-react';
import { adminApi } from '@/lib/adminApi';
import { ApiError } from '@/lib/api';
import { fmtAmount } from '@/lib/format';
import { Modal } from './Modal';
import {
  Field,
  Num,
  Pills,
  Section,
  Spinner,
  Status,
  Text,
  Toggle,
  card,
  ghostBtn,
  inputCls,
  primaryBtn,
} from './ui';

/* ------------------------------------------------------------------ *
 * Listings: the coins the venue supports, the pairs built from them,
 * and the deposit addresses traders are shown. All three are live
 * /admin endpoints, so a change here takes effect immediately.
 * ------------------------------------------------------------------ */

interface Coin {
  id: string;
  symbol: string;
  name: string;
  coingeckoId: string;
  decimals: number;
  logoUrl: string | null;
  depositEnabled: boolean;
  withdrawEnabled: boolean;
  maintenance: boolean;
  enabled: boolean;
  minDeposit: string;
  minWithdraw: string;
  withdrawFee: string;
  withdrawFeeBps: number;
  maxWithdraw: string;
  networks?: { id: string; name: string; chain: string; enabled: boolean }[];
}

interface Pair {
  id: string;
  symbol: string;
  baseCoinId: string;
  quoteCoinId: string;
  priceDecimals: number;
  qtyDecimals: number;
  minQty: string;
  maxQty: string;
  maxLeverage: number;
  spreadBps: number;
  enabled: boolean;
  spotEnabled: boolean;
  perpEnabled: boolean;
  durationEnabled: boolean;
  maintenance: boolean;
  baseCoin?: { symbol: string };
  quoteCoin?: { symbol: string };
}

interface Address {
  id: string;
  address: string;
  memo: string | null;
  label: string | null;
  enabled: boolean;
  coin?: { symbol: string };
  network?: { name: string };
}

type Tab = 'pairs' | 'coins' | 'addresses';

function fail(err: unknown, what: string): string {
  return `Failed to ${what}: ${err instanceof ApiError ? err.code : 'unknown'}`;
}

export function MarketsPanel() {
  const [tab, setTab] = useState<Tab>('pairs');
  const [coins, setCoins] = useState<Coin[]>([]);
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');

  const [editPair, setEditPair] = useState<Pair | null>(null);
  const [editCoin, setEditCoin] = useState<Coin | null>(null);
  const [injectFor, setInjectFor] = useState<Pair | null>(null);
  const [newAddress, setNewAddress] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const [c, p, a] = await Promise.allSettled([
      adminApi.get<Coin[]>('/admin/coins'),
      adminApi.get<Pair[]>('/admin/pairs'),
      adminApi.get<Address[]>('/admin/deposit-addresses'),
    ]);
    if (c.status === 'fulfilled') setCoins(Array.isArray(c.value) ? c.value : []);
    if (p.status === 'fulfilled') setPairs(Array.isArray(p.value) ? p.value : []);
    if (a.status === 'fulfilled') setAddresses(Array.isArray(a.value) ? a.value : []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const bySymbol = useMemo(() => new Map(coins.map((c) => [c.id, c.symbol])), [coins]);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full bg-muted p-1">
          {(
            [
              ['pairs', `Pairs · ${pairs.length}`],
              ['coins', `Coins · ${coins.length}`],
              ['addresses', `Deposit addresses · ${addresses.length}`],
            ] as const
          ).map(([id, text]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-colors ${
                tab === id
                  ? 'bg-card text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {text}
            </button>
          ))}
        </div>
        <Status message={msg} />
      </div>

      {tab === 'pairs' && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[820px] text-left">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Pair</th>
                <th className="px-4 py-2.5 text-right font-medium">Spread</th>
                <th className="px-4 py-2.5 text-right font-medium">Max lev.</th>
                <th className="px-4 py-2.5 font-medium">Products</th>
                <th className="px-4 py-2.5 font-medium">State</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {pairs.map((p) => (
                <tr key={p.id} className="transition-colors hover:bg-muted/40">
                  <td className="px-4 py-2.5 text-sm font-medium text-foreground">{p.symbol}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {p.spreadBps} bps
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {p.maxLeverage}×
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="flex flex-wrap gap-1">
                      {[
                        ['Spot', p.spotEnabled],
                        ['Perp', p.perpEnabled],
                        ['Duration', p.durationEnabled],
                      ].map(([text, on]) => (
                        <span
                          key={String(text)}
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            on ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {text}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        p.maintenance
                          ? 'bg-warning/15 text-warning'
                          : p.enabled
                            ? 'bg-success/15 text-success'
                            : 'bg-danger/15 text-danger'
                      }`}
                    >
                      {p.maintenance ? 'Maintenance' : p.enabled ? 'Live' : 'Disabled'}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="flex justify-end gap-1.5">
                      <button onClick={() => setInjectFor(p)} className={ghostBtn}>
                        <Zap size={11} className="mr-1 inline" />
                        Inject price
                      </button>
                      <button onClick={() => setEditPair(p)} className={ghostBtn}>
                        Edit
                      </button>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pairs.length === 0 && (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">No pairs listed.</p>
          )}
        </div>
      )}

      {tab === 'coins' && (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[820px] text-left">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-4 py-2.5 font-medium">Coin</th>
                <th className="px-4 py-2.5 font-medium">Networks</th>
                <th className="px-4 py-2.5 text-right font-medium">Min withdraw</th>
                <th className="px-4 py-2.5 text-right font-medium">Fee</th>
                <th className="px-4 py-2.5 font-medium">Transfers</th>
                <th className="px-4 py-2.5" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {coins.map((c) => (
                <tr key={c.id} className="transition-colors hover:bg-muted/40">
                  <td className="px-4 py-2.5">
                    <span className="block text-sm font-medium text-foreground">{c.symbol}</span>
                    <span className="block text-[11px] text-muted-foreground">{c.name}</span>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-muted-foreground">
                    {(c.networks ?? []).map((n) => n.name).join(', ') || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {fmtAmount(c.minWithdraw, 8)}
                  </td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {fmtAmount(c.withdrawFee, 8)}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="flex flex-wrap gap-1">
                      {[
                        ['Deposit', c.depositEnabled],
                        ['Withdraw', c.withdrawEnabled],
                      ].map(([text, on]) => (
                        <span
                          key={String(text)}
                          className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                            on ? 'bg-success/15 text-success' : 'bg-danger/15 text-danger'
                          }`}
                        >
                          {text}
                        </span>
                      ))}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button onClick={() => setEditCoin(c)} className={ghostBtn}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {coins.length === 0 && (
            <p className="px-4 py-8 text-center text-xs text-muted-foreground">No coins listed.</p>
          )}
        </div>
      )}

      {tab === 'addresses' && (
        <Section
          title="Deposit addresses"
          hint="What a trader is shown on the deposit screen. Disabling one stops it being handed out; it is never deleted."
          actions={
            <button onClick={() => setNewAddress(true)} className={primaryBtn}>
              <Plus size={14} /> Add address
            </button>
          }
        >
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[640px] text-left">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                  <th className="px-3 py-2 font-medium">Coin</th>
                  <th className="px-3 py-2 font-medium">Network</th>
                  <th className="px-3 py-2 font-medium">Address</th>
                  <th className="px-3 py-2 font-medium">State</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {addresses.map((a) => (
                  <tr key={a.id}>
                    <td className="px-3 py-2 text-xs font-medium text-foreground">
                      {a.coin?.symbol ?? '—'}
                    </td>
                    <td className="px-3 py-2 text-xs text-muted-foreground">
                      {a.network?.name ?? '—'}
                    </td>
                    <td className="max-w-[240px] truncate px-3 py-2 font-mono text-[11px] text-muted-foreground">
                      {a.address}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          a.enabled ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {a.enabled ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {a.enabled && (
                        <button
                          className={ghostBtn}
                          onClick={async () => {
                            setMsg('');
                            try {
                              await adminApi.del(`/admin/deposit-addresses/${a.id}`);
                              setMsg('Address disabled');
                              await load();
                            } catch (err) {
                              setMsg(fail(err, 'disable the address'));
                            }
                          }}
                        >
                          Disable
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {addresses.length === 0 && (
              <p className="px-3 py-8 text-center text-xs text-muted-foreground">
                No deposit addresses yet — traders cannot deposit until one exists.
              </p>
            )}
          </div>
        </Section>
      )}

      {editPair && (
        <PairModal
          pair={editPair}
          onClose={() => setEditPair(null)}
          onSaved={async (m) => {
            setMsg(m);
            setEditPair(null);
            await load();
          }}
        />
      )}
      {editCoin && (
        <CoinModal
          coin={editCoin}
          onClose={() => setEditCoin(null)}
          onSaved={async (m) => {
            setMsg(m);
            setEditCoin(null);
            await load();
          }}
        />
      )}
      {injectFor && (
        <InjectModal
          pair={injectFor}
          onClose={() => setInjectFor(null)}
          onDone={(m) => {
            setMsg(m);
            setInjectFor(null);
          }}
        />
      )}
      {newAddress && (
        <AddressModal
          coins={coins}
          onClose={() => setNewAddress(false)}
          onSaved={async (m) => {
            setMsg(m);
            setNewAddress(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------- pair ------------------------------ */

function PairModal({
  pair,
  onClose,
  onSaved,
}: {
  pair: Pair;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(pair);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  return (
    <Modal title={pair.symbol} subtitle="Listing parameters" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Price decimals"
            hint="How many decimal places prices are shown and matched at, 0 to 12. Too few on a cheap coin makes every price look identical; too many on an expensive one is noise."
          >
            <Num
              value={draft.priceDecimals}
              onChange={(v) => setDraft({ ...draft, priceDecimals: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Quantity decimals"
            hint="How finely a trader can size an order, 0 to 12. Set it from the coin's real precision — 8 for BTC, 2 for a stablecoin."
          >
            <Num
              value={draft.qtyDecimals}
              onChange={(v) => setDraft({ ...draft, qtyDecimals: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Minimum order size"
            hint="The smallest order accepted, in units of the base coin. Orders under it are refused outright."
          >
            <Text mono value={draft.minQty} onChange={(v) => setDraft({ ...draft, minQty: v })} />
          </Field>
          <Field
            label="Maximum order size"
            hint="The largest single order accepted, in units of the base coin. It caps the venue's exposure to one trade."
          >
            <Text mono value={draft.maxQty} onChange={(v) => setDraft({ ...draft, maxQty: v })} />
          </Field>
          <Field
            label="Spread (bps)"
            hint="The gap between the buy and sell price, in basis points — 100 bps is 1%. This is the venue's margin on the pair. 0 to 300."
          >
            <Num
              value={draft.spreadBps}
              onChange={(v) => setDraft({ ...draft, spreadBps: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Max leverage"
            hint="The highest multiple a trader may take on a perpetual position here, 0 to 125. Higher leverage means a smaller move liquidates them."
          >
            <Num
              value={draft.maxLeverage}
              onChange={(v) => setDraft({ ...draft, maxLeverage: Number(v) || 0 })}
            />
          </Field>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle
            label="Listed"
            hint="Off removes the pair from every market board and from search. Positions already open in it are untouched."
            checked={draft.enabled}
            onChange={(v) => setDraft({ ...draft, enabled: v })}
          />
          <Toggle
            label="Maintenance"
            hint="The pair stays visible with its price, but new orders are refused with a maintenance message. Use this instead of unlisting during a short upstream problem."
            checked={draft.maintenance}
            onChange={(v) => setDraft({ ...draft, maintenance: v })}
          />
          <Toggle
            label="Spot"
            hint="Allows immediate buy and sell of the base coin in this pair."
            checked={draft.spotEnabled}
            onChange={(v) => setDraft({ ...draft, spotEnabled: v })}
          />
          <Toggle
            label="Perpetuals"
            hint="Allows leveraged positions on this pair, up to the max leverage above."
            checked={draft.perpEnabled}
            onChange={(v) => setDraft({ ...draft, perpEnabled: v })}
          />
          <Toggle
            label="Duration contracts"
            hint="Allows fixed-time up or down contracts on this pair, using the tiers set up under Contract tiers."
            checked={draft.durationEnabled}
            onChange={(v) => setDraft({ ...draft, durationEnabled: v })}
          />
        </div>

        <Status message={msg} />

        <button
          className={primaryBtn}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              // PATCH takes a partial, so only the editable fields go up —
              // sending baseCoinId/quoteCoinId would try to relist the pair.
              await adminApi.patch(`/admin/pairs/${pair.id}`, {
                priceDecimals: draft.priceDecimals,
                qtyDecimals: draft.qtyDecimals,
                minQty: draft.minQty,
                maxQty: draft.maxQty,
                spreadBps: draft.spreadBps,
                maxLeverage: draft.maxLeverage,
                enabled: draft.enabled,
                maintenance: draft.maintenance,
                spotEnabled: draft.spotEnabled,
                perpEnabled: draft.perpEnabled,
                durationEnabled: draft.durationEnabled,
              });
              onSaved(`${pair.symbol} updated`);
            } catch (err) {
              setMsg(fail(err, 'save the pair'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save pair'}
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------- coin ------------------------------ */

function CoinModal({
  coin,
  onClose,
  onSaved,
}: {
  coin: Coin;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(coin);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  return (
    <Modal title={`${coin.symbol} · ${coin.name}`} subtitle="Asset and transfer limits" onClose={onClose}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Display name"
            hint="The coin's full name as traders see it, for example Bitcoin. The ticker symbol is fixed once the coin is listed."
          >
            <Text value={draft.name} maxLength={40} onChange={(v) => setDraft({ ...draft, name: v })} />
          </Field>
          <Field
            label="CoinGecko id"
            hint="The coin's id on CoinGecko, such as “bitcoin” — not the ticker. This is how the venue fetches the upstream price, so a wrong id means no price at all for this coin."
          >
            <Text
              mono
              value={draft.coingeckoId}
              onChange={(v) => setDraft({ ...draft, coingeckoId: v })}
            />
          </Field>
          <Field
            label="Minimum deposit"
            hint="Deposits below this are ignored rather than credited, in units of the coin. Set it above the network fee so dust does not cost more to process than it is worth."
          >
            <Text mono value={draft.minDeposit} onChange={(v) => setDraft({ ...draft, minDeposit: v })} />
          </Field>
          <Field
            label="Minimum withdrawal"
            hint="The smallest withdrawal a trader may request, in units of the coin."
          >
            <Text
              mono
              value={draft.minWithdraw}
              onChange={(v) => setDraft({ ...draft, minWithdraw: v })}
            />
          </Field>
          <Field
            label="Withdrawal fee"
            hint="A flat fee per withdrawal, in units of the coin. It normally covers the network fee the venue pays to send the transaction."
          >
            <Text
              mono
              value={draft.withdrawFee}
              onChange={(v) => setDraft({ ...draft, withdrawFee: v })}
            />
          </Field>
          <Field
            label="Withdrawal fee (bps)"
            hint="A percentage fee charged on top of the flat fee, in basis points — 100 bps is 1% of the amount withdrawn. Leave at 0 to charge the flat fee only."
          >
            <Num
              value={draft.withdrawFeeBps}
              onChange={(v) => setDraft({ ...draft, withdrawFeeBps: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Maximum withdrawal"
            hint="The largest single withdrawal allowed, in units of the coin. 0 means no cap from this setting; a trader's own daily and monthly limits still apply."
          >
            <Text
              mono
              value={draft.maxWithdraw}
              onChange={(v) => setDraft({ ...draft, maxWithdraw: v })}
            />
          </Field>
          <Field
            label="Logo URL"
            hint="A link to the coin's icon. Leave it empty and the venue draws the ticker's initials instead."
          >
            <Text value={draft.logoUrl ?? ''} onChange={(v) => setDraft({ ...draft, logoUrl: v })} />
          </Field>
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          <Toggle
            label="Listed"
            hint="Off hides the coin everywhere: no trading, no deposits, no withdrawals. Balances already held are preserved but become untradeable."
            checked={draft.enabled}
            onChange={(v) => setDraft({ ...draft, enabled: v })}
          />
          <Toggle
            label="Maintenance"
            hint="The coin stays visible but transfers are refused with a maintenance message. The right switch for a chain halt or a node resync."
            checked={draft.maintenance}
            onChange={(v) => setDraft({ ...draft, maintenance: v })}
          />
          <Toggle
            label="Deposits"
            hint="Off hides the deposit address and stops crediting new incoming transfers for this coin."
            checked={draft.depositEnabled}
            onChange={(v) => setDraft({ ...draft, depositEnabled: v })}
          />
          <Toggle
            label="Withdrawals"
            hint="Off refuses new withdrawal requests for this coin. Requests already queued still need a decision under Withdrawals."
            checked={draft.withdrawEnabled}
            onChange={(v) => setDraft({ ...draft, withdrawEnabled: v })}
          />
        </div>

        <Status message={msg} />

        <button
          className={primaryBtn}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              await adminApi.patch(`/admin/coins/${coin.id}`, {
                name: draft.name,
                coingeckoId: draft.coingeckoId,
                minDeposit: draft.minDeposit,
                minWithdraw: draft.minWithdraw,
                withdrawFee: draft.withdrawFee,
                withdrawFeeBps: draft.withdrawFeeBps,
                maxWithdraw: draft.maxWithdraw,
                enabled: draft.enabled,
                maintenance: draft.maintenance,
                depositEnabled: draft.depositEnabled,
                withdrawEnabled: draft.withdrawEnabled,
                ...(draft.logoUrl ? { logoUrl: draft.logoUrl } : {}),
              });
              onSaved(`${coin.symbol} updated`);
            } catch (err) {
              setMsg(fail(err, 'save the coin'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save coin'}
        </button>
      </div>
    </Modal>
  );
}

/* ----------------------------- inject ------------------------------ */

function InjectModal({
  pair,
  onClose,
  onDone,
}: {
  pair: Pair;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [price, setPrice] = useState('');
  const [ttl, setTtl] = useState('30');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  return (
    <Modal title={`Inject a price into ${pair.symbol}`} onClose={onClose}>
      <div className="space-y-4">
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-[11px] leading-relaxed text-foreground">
          This overrides the upstream price for every trader on this market for as long as the
          override lasts. It moves open positions and settles duration contracts against the value
          you type. Use it only to correct a broken feed.
        </p>

        <Field label="Price">
          <Text mono value={price} onChange={setPrice} placeholder="0.00" />
        </Field>
        <Field label="Lifetime (seconds)" hint="1–3600, then the upstream resumes">
          <Num value={ttl} onChange={setTtl} min={1} max={3600} />
        </Field>
        <Field label="Note" hint="Recorded with the override">
          <Text value={note} maxLength={200} onChange={setNote} />
        </Field>

        <Status message={msg} />

        <button
          className={primaryBtn}
          disabled={busy || !/^\d+(\.\d+)?$/.test(price)}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              await adminApi.post(`/admin/pairs/${pair.id}/inject`, {
                pairId: pair.id,
                price,
                ttlSeconds: Number(ttl) || 30,
                ...(note.trim() ? { note: note.trim() } : {}),
              });
              onDone(`Injected ${price} into ${pair.symbol} for ${ttl}s`);
            } catch (err) {
              setMsg(fail(err, 'inject the price'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Inject price'}
        </button>
      </div>
    </Modal>
  );
}

/* ----------------------------- address ----------------------------- */

function AddressModal({
  coins,
  onClose,
  onSaved,
}: {
  coins: Coin[];
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [coinId, setCoinId] = useState(coins[0]?.id ?? '');
  const [networkId, setNetworkId] = useState('');
  const [address, setAddress] = useState('');
  const [memo, setMemo] = useState('');
  const [labelText, setLabelText] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const coin = coins.find((c) => c.id === coinId);
  const networks = coin?.networks ?? [];

  useEffect(() => {
    setNetworkId(networks[0]?.id ?? '');
  }, [coinId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Modal title="Add a deposit address" onClose={onClose}>
      <div className="space-y-4">
        <Field label="Coin">
          <Pills
            options={coins.map((c) => c.symbol)}
            value={coin?.symbol ?? ''}
            onChange={(sym) => setCoinId(coins.find((c) => c.symbol === sym)?.id ?? '')}
          />
        </Field>

        <Field label="Network">
          {networks.length ? (
            <Pills
              options={networks.map((n) => n.name)}
              value={networks.find((n) => n.id === networkId)?.name ?? ''}
              onChange={(nm) => setNetworkId(networks.find((n) => n.name === nm)?.id ?? '')}
            />
          ) : (
            <p className="text-[11px] text-danger">
              This coin has no networks configured, so an address cannot be attached to it.
            </p>
          )}
        </Field>

        <Field label="Address" hint="8–128 characters">
          <Text mono value={address} onChange={setAddress} />
        </Field>
        <Field label="Memo / tag" hint="Only for chains that need one">
          <Text mono value={memo} maxLength={64} onChange={setMemo} />
        </Field>
        <Field label="Label" hint="Internal only">
          <Text value={labelText} maxLength={40} onChange={setLabelText} />
        </Field>

        <Status message={msg} />

        <button
          className={primaryBtn}
          disabled={busy || !coinId || !networkId || address.trim().length < 8}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              await adminApi.post('/admin/deposit-addresses', {
                coinId,
                networkId,
                address: address.trim(),
                ...(memo.trim() ? { memo: memo.trim() } : {}),
                ...(labelText.trim() ? { label: labelText.trim() } : {}),
                enabled: true,
              });
              onSaved('Deposit address added');
            } catch (err) {
              setMsg(fail(err, 'add the address'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Add address'}
        </button>
      </div>
    </Modal>
  );
}
