'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus, Trash2 } from 'lucide-react';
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
  dangerBtn,
  ghostBtn,
  primaryBtn,
} from './ui';

/* ------------------------------------------------------------------ *
 * Duration contracts: the tiers traders can buy and the engine globals
 * that shape how a contract's price path is drawn.
 * ------------------------------------------------------------------ */

interface Tier {
  id: string;
  label: string;
  durationSeconds: number;
  minStake: string;
  maxStake: string;
  payoutMultiplier: string;
  entryFeeBps: number;
  enabled: boolean;
  maxConcurrent: number;
  minKycTier: number;
  minVipLevel: number;
  position: number;
}

type TierDraft = Omit<Tier, 'id'> & { id?: string };

const EMPTY: TierDraft = {
  label: '60s',
  durationSeconds: 60,
  minStake: '5',
  maxStake: '1000',
  payoutMultiplier: '1.85',
  entryFeeBps: 0,
  enabled: true,
  maxConcurrent: 5,
  minKycTier: 0,
  minVipLevel: 0,
  position: 0,
};

function fail(err: unknown, what: string): string {
  return `Failed to ${what}: ${err instanceof ApiError ? err.code : 'unknown'}`;
}

function human(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  return `${Math.round(seconds / 3600)}h`;
}

export function TiersPanel() {
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [edit, setEdit] = useState<TierDraft | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await adminApi.get<Tier[]>('/admin/duration/tiers');
      setTiers(Array.isArray(rows) ? rows : []);
    } catch {
      setTiers([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) return <Spinner />;

  return (
    <div className="space-y-4">
      <Section
        title="Contract tiers"
        hint="What a trader can open. Payout multiplier is the gross return on a winning stake, so 1.85 returns 185% of it."
        actions={
          <button onClick={() => setEdit({ ...EMPTY, position: tiers.length })} className={primaryBtn}>
            <Plus size={14} /> New tier
          </button>
        }
      >
        <Status message={msg} />
        <div className="mt-3 overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[760px] text-left">
            <thead>
              <tr className="border-b border-border text-[10px] uppercase tracking-wide text-muted-foreground">
                <th className="px-3 py-2 font-medium">Tier</th>
                <th className="px-3 py-2 text-right font-medium">Length</th>
                <th className="px-3 py-2 text-right font-medium">Stake range</th>
                <th className="px-3 py-2 text-right font-medium">Payout</th>
                <th className="px-3 py-2 text-right font-medium">Max open</th>
                <th className="px-3 py-2 text-right font-medium">Requires</th>
                <th className="px-3 py-2 font-medium">State</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tiers.map((t) => (
                <tr key={t.id} className="transition-colors hover:bg-muted/40">
                  <td className="px-3 py-2 text-sm font-medium text-foreground">{t.label}</td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {human(t.durationSeconds)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {fmtAmount(t.minStake)} – {fmtAmount(t.maxStake)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-success">
                    ×{t.payoutMultiplier}
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs tabular-nums text-muted-foreground">
                    {t.maxConcurrent}
                  </td>
                  <td className="px-3 py-2 text-right text-[11px] text-muted-foreground">
                    KYC {t.minKycTier} · VIP {t.minVipLevel}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        t.enabled ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'
                      }`}
                    >
                      {t.enabled ? 'Live' : 'Off'}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => setEdit(t)} className={ghostBtn}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {tiers.length === 0 && (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">
              No tiers configured — traders cannot open a contract until one exists.
            </p>
          )}
        </div>
      </Section>

      <GlobalsSection />

      {edit && (
        <TierModal
          draft={edit}
          onClose={() => setEdit(null)}
          onSaved={async (m) => {
            setMsg(m);
            setEdit(null);
            await load();
          }}
        />
      )}
    </div>
  );
}

function TierModal({
  draft: initial,
  onClose,
  onSaved,
}: {
  draft: TierDraft;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isNew = !draft.id;

  const payload = {
    label: draft.label.trim(),
    durationSeconds: Number(draft.durationSeconds) || 60,
    minStake: draft.minStake,
    maxStake: draft.maxStake,
    payoutMultiplier: draft.payoutMultiplier,
    entryFeeBps: Number(draft.entryFeeBps) || 0,
    enabled: draft.enabled,
    maxConcurrent: Number(draft.maxConcurrent) || 1,
    minKycTier: Number(draft.minKycTier) || 0,
    minVipLevel: Number(draft.minVipLevel) || 0,
    position: Number(draft.position) || 0,
  };

  const valid =
    payload.label.length > 0 &&
    /^\d{1,4}(\.\d{1,6})?$/.test(draft.payoutMultiplier) &&
    /^\d{1,24}(\.\d{1,18})?$/.test(draft.minStake) &&
    /^\d{1,24}(\.\d{1,18})?$/.test(draft.maxStake) &&
    payload.durationSeconds > 0 &&
    payload.durationSeconds <= 86_400;

  return (
    <Modal
      title={isNew ? 'New contract tier' : `Edit ${initial.label}`}
      subtitle={isNew ? undefined : 'Changes apply to contracts opened from now on'}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Label"
            hint="What the trader sees on the tier button, for example 60s or 5m. Up to 24 characters."
          >
            <Text value={draft.label} maxLength={24} onChange={(v) => setDraft({ ...draft, label: v })} />
          </Field>
          <Field
            label="Length (seconds)"
            hint="How long a contract in this tier runs before it settles, from 1 second to 24 hours. The label above is only text — this number is what actually governs settlement."
          >
            <Num
              value={draft.durationSeconds}
              onChange={(v) => setDraft({ ...draft, durationSeconds: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Minimum stake"
            hint="The smallest amount a trader may put on one contract in this tier, in the quote currency."
          >
            <Text mono value={draft.minStake} onChange={(v) => setDraft({ ...draft, minStake: v })} />
          </Field>
          <Field
            label="Maximum stake"
            hint="The largest amount on one contract in this tier. This is the venue's exposure cap per contract, so keep it in step with the payout multiplier."
          >
            <Text mono value={draft.maxStake} onChange={(v) => setDraft({ ...draft, maxStake: v })} />
          </Field>
          <Field
            label="Payout multiplier"
            hint="Gross return on a win, as a multiple of the stake: 1.85 returns 185% of the stake, so the trader's profit is 85%. Anything above 2.0 means the venue loses money on an even split of wins and losses."
          >
            <Text
              mono
              value={draft.payoutMultiplier}
              onChange={(v) => setDraft({ ...draft, payoutMultiplier: v })}
            />
          </Field>
          <Field
            label="Entry fee (bps)"
            hint="Taken from the stake the moment the contract opens, in basis points — 100 bps is 1%. It is charged whether the contract wins or loses."
          >
            <Num
              value={draft.entryFeeBps}
              onChange={(v) => setDraft({ ...draft, entryFeeBps: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Max open per trader"
            hint="How many contracts of this tier one trader may have running at once, 1 to 50. It stops a single account stacking the same bet."
          >
            <Num
              value={draft.maxConcurrent}
              onChange={(v) => setDraft({ ...draft, maxConcurrent: Number(v) || 1 })}
            />
          </Field>
          <Field
            label="Display order"
            hint="Where the tier sits in the trader's list. Lower numbers come first; ties fall back to length."
          >
            <Num
              value={draft.position}
              onChange={(v) => setDraft({ ...draft, position: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Minimum KYC tier"
            hint="The verification level an account needs to trade this tier, 0 to 3. 0 means no verification required."
          >
            <Num
              value={draft.minKycTier}
              onChange={(v) => setDraft({ ...draft, minKycTier: Number(v) || 0 })}
            />
          </Field>
          <Field
            label="Minimum VIP level"
            hint="The VIP level an account needs to trade this tier, 0 to 10. Use it to keep the largest tiers for established traders."
          >
            <Num
              value={draft.minVipLevel}
              onChange={(v) => setDraft({ ...draft, minVipLevel: Number(v) || 0 })}
            />
          </Field>
        </div>

        <Toggle
          label="Offered to traders"
          hint="Off hides the tier from the trading screen. Contracts already running in it still settle normally."
          checked={draft.enabled}
          onChange={(v) => setDraft({ ...draft, enabled: v })}
        />

        {!valid && (
          <p className="text-[11px] text-muted-foreground">
            Stakes take up to 18 decimal places, the multiplier up to 6, and the length must be
            between 1 second and 24 hours.
          </p>
        )}

        <Status message={msg} />

        <div className="flex flex-wrap items-center gap-2">
          <button
            className={primaryBtn}
            disabled={busy || !valid}
            onClick={async () => {
              setBusy(true);
              setMsg('');
              try {
                if (isNew) await adminApi.post('/admin/duration/tiers', payload);
                else await adminApi.patch(`/admin/duration/tiers/${draft.id}`, payload);
                onSaved(isNew ? `Tier ${payload.label} created` : `Tier ${payload.label} updated`);
              } catch (err) {
                setMsg(fail(err, 'save the tier'));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : isNew ? 'Create tier' : 'Save tier'}
          </button>

          {!isNew && !confirmDelete && (
            <button className={ghostBtn} onClick={() => setConfirmDelete(true)}>
              <Trash2 size={11} className="mr-1 inline" />
              Delete
            </button>
          )}
        </div>

        {!isNew && confirmDelete && (
          <div className="space-y-2 rounded-xl border border-danger/40 bg-danger/10 p-3">
            <p className="text-[11px] leading-relaxed text-foreground">
              Delete the <strong>{initial.label}</strong> tier permanently? This cannot be undone.
              Contracts already opened on it are unaffected, but no new ones can be opened. If you
              only want to stop offering it, switch it off instead.
            </p>
            <div className="flex gap-2">
              <button
                className={dangerBtn}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setMsg('');
                  try {
                    await adminApi.del(`/admin/duration/tiers/${draft.id}`);
                    onSaved(`Tier ${initial.label} deleted`);
                  } catch (err) {
                    setMsg(fail(err, 'delete the tier'));
                    setBusy(false);
                  }
                }}
              >
                Delete permanently
              </button>
              <button className={ghostBtn} onClick={() => setConfirmDelete(false)}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

/* ----------------------------- globals ----------------------------- */

const DIRECTIONS = ['BOTH', 'LONG_ONLY', 'SHORT_ONLY'] as const;

function GlobalsSection() {
  // The API exposes no GET for these, so the form starts from the documented
  // defaults and writes a complete object. That is stated rather than hidden:
  // saving sets every field, so anything changed elsewhere is overwritten.
  const [g, setG] = useState({
    enabled: true,
    directionLock: 'BOTH' as (typeof DIRECTIONS)[number],
    earlyClose: false,
    settlementDecimals: 8,
    bandBps: 80,
    finalBps: 35,
    wobbleBps: 6,
    crossMarginBps: 8,
    driftShare: 0.5,
    stallShare: 0.25,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  return (
    <Section
      title="Engine globals"
      hint="How the settlement path is drawn. These are venue-wide and apply to every tier."
      actions={
        <button
          className={primaryBtn}
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              await adminApi.post('/admin/duration/globals', {
                ...g,
                // The contract wants the pair allowlist explicitly; empty means
                // every duration-enabled pair is allowed.
                allowedPairIds: [],
              });
              setMsg('Engine globals saved');
            } catch (err) {
              setMsg(fail(err, 'save globals'));
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Save globals'}
        </button>
      }
    >
      <p className="mb-4 rounded-xl border border-border bg-muted/40 p-3 text-[11px] leading-relaxed text-muted-foreground">
        The API offers no read endpoint for these, so the fields below start at the documented
        defaults rather than the live values. Saving writes all of them, which overwrites anything
        set previously — fill the whole form, not just the field you mean to change.
      </p>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Price band (bps)" hint="How far the path may wander from the entry">
          <Num value={g.bandBps} onChange={(v) => setG({ ...g, bandBps: Number(v) || 0 })} />
        </Field>
        <Field label="Final band (bps)" hint="Tightness of the last approach to settlement">
          <Num value={g.finalBps} onChange={(v) => setG({ ...g, finalBps: Number(v) || 0 })} />
        </Field>
        <Field label="Wobble (bps)" hint="Tick-to-tick noise, 0–500">
          <Num value={g.wobbleBps} onChange={(v) => setG({ ...g, wobbleBps: Number(v) || 0 })} />
        </Field>
        <Field label="Cross margin (bps)" hint="Margin either side of the entry at the crossing">
          <Num
            value={g.crossMarginBps}
            onChange={(v) => setG({ ...g, crossMarginBps: Number(v) || 0 })}
          />
        </Field>
        <Field label="Drift share" hint="0.4–0.6 of the path spent drifting">
          <Num value={g.driftShare} onChange={(v) => setG({ ...g, driftShare: Number(v) || 0.5 })} />
        </Field>
        <Field label="Stall share" hint="0.2–0.3 of the path spent stalled">
          <Num value={g.stallShare} onChange={(v) => setG({ ...g, stallShare: Number(v) || 0.25 })} />
        </Field>
        <Field label="Settlement decimals" hint="1–18">
          <Num
            value={g.settlementDecimals}
            onChange={(v) => setG({ ...g, settlementDecimals: Number(v) || 8 })}
          />
        </Field>
        <Field label="Direction lock">
          <Pills
            options={DIRECTIONS}
            value={g.directionLock}
            onChange={(v) => setG({ ...g, directionLock: v as (typeof DIRECTIONS)[number] })}
          />
        </Field>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <Toggle
          label="Duration engine running"
          hint="Off stops new contracts venue-wide"
          checked={g.enabled}
          onChange={(v) => setG({ ...g, enabled: v })}
        />
        <Toggle
          label="Allow early close"
          hint="Lets a trader settle before expiry"
          checked={g.earlyClose}
          onChange={(v) => setG({ ...g, earlyClose: v })}
        />
      </div>

      <div className="mt-3">
        <Status message={msg} />
      </div>
    </Section>
  );
}
