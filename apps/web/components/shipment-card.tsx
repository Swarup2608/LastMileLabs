'use client';
// ShipmentCard (handoff §1): head = id, badge, causes, p_late · ₹ (projected); body = source/rank/km, lines, ETA strip,
// carrier + suggestion rationale, actions; CandidateTable. Change carrier → setShipmentCarrier; a BAD_LANE pick needs
// an override reason (BLUEPRINT R-CARRIER).
import { useId, useState } from 'react';
import { PiWarning } from 'react-icons/pi';
import type { Order, Reference, Shipment } from '@/lib/api/types';
import type { CarrierId } from '@/lib/constants';
import { dateShort, diffDays, inr, p2, pct } from '@/lib/format';
import { reasonSchema } from '@/lib/validation';
import { CandidateTable } from './order-parts';
import { Dialog } from './ui/dialog';
import { CauseList, ProjectedNumber, ProvenanceChip, RiskBadge, Tag } from './ui/primitives';

export const shortShip = (id: string) => id.split('-').at(-1) ?? id;

export function ShipmentCard({
  order, ship, reference, canWrite, writeReason, onChangeCarrier, busy, onCheckStock,
}: {
  order: Order; ship: Shipment; reference?: Reference; canWrite: boolean; writeReason: string | null; busy: boolean;
  onChangeCarrier: (carrier: CarrierId, reason?: string) => Promise<boolean>;
  onCheckStock: () => void;
}) {
  const [open, setOpen] = useState(false);
  const a = ship.assessment;
  const sid = shortShip(ship.shipment_id);
  const wh = reference?.warehouses.find((w) => w.warehouse_id === ship.warehouse_id);
  const rank = order.warehouse_ranking.find((r) => r.warehouse_id === ship.warehouse_id)?.rank;
  const lines = order.line_items.filter((l) => ship.line_nos.includes(l.line_no));
  const sug = ship.suggestion;
  const eta = order.pick_list_date && order.commitment_type ? shipEta(order, ship) : null;
  const late = eta && order.promised_date ? diffDays(order.promised_date, eta) : 0;
  const carrierName = (c: string | null | undefined) => reference?.carriers.find((x) => x.carrier_id === c)?.carrier_name ?? '';
  const reasonId = useId();

  return (
    <article className="ship" aria-labelledby={`h-${ship.shipment_id}`}>
      <div className="ship-head">
        <h4 id={`h-${ship.shipment_id}`}>{sid}</h4>
        {a ? <RiskBadge level={a.risk_level} /> : null}
        {a ? <CauseList causes={a.causes} unknown={a.unknown_causes} /> : null}
        {a ? (
          <span style={{ marginLeft: 'auto' }} className="mono">
            p_late {p2(a.p_late)} · <ProjectedNumber tight>{inr(a.rupees_at_risk_inr)}</ProjectedNumber>
            <span className="sr-only"> projected ₹ at risk</span>
          </span>
        ) : null}
      </div>
      <div className="ship-body">
        <div className="stack-sm">
          <div className="ship-meta">
            <span>From <b>{ship.warehouse_id} {wh?.city ?? ''}</b>{rank ? ` (rank ${rank})` : ''}</span>
            <span><b>{ship.km.toLocaleString('en-IN')} km</b> · {ship.extra_transit_days ? `+${ship.extra_transit_days} d transit` : 'local'}</span>
            {ship.stock_out ? <span><b>Stock-out at nearest</b></span> : null}
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
            {lines.map((l) => (
              <li key={l.line_no}><span className="mono">{l.sku ?? 'unmatched'}</span> · {l.sku_name ?? l.product_text} × {l.qty ?? '?'}</li>
            ))}
          </ul>
          <div className="eta">
            <div><div className="label">Pick list</div><div className="v">{dateShort(order.pick_list_date)}</div></div>
            <div><div className="label">Promised</div><div className="v">{dateShort(order.promised_date)}</div></div>
            <div>
              <div className="label">ETA <Tag kind="projected" size="xs">Proj.</Tag></div>
              <div className="v" style={late > 0 ? { color: 'var(--risk-high-fg)' } : undefined}>
                {eta ? dateShort(eta) : '—'}{late > 0 ? ` +${late}d` : ''}
              </div>
            </div>
          </div>
          <div className="rationale">
            <b>Carrier:</b> <span className="mono">{ship.carrier_id ?? 'none'}</span> {carrierName(ship.carrier_id)}{' '}
            {ship.carrier_source === 'input' ? <ProvenanceChip kind="input">requested</ProvenanceChip>
              : ship.carrier_source === 'staff' ? <ProvenanceChip kind="staff">changed by staff</ProvenanceChip>
                : ship.carrier_source === 'suggested' ? <ProvenanceChip kind="suggested">suggested</ProvenanceChip> : null}
            {sug ? (
              <>
                <br />
                <b>Suggestion:</b> <span className="mono">{sug.carrier_id}</span>{' '}
                <ProvenanceChip kind="suggested">{sug.mode === 'llm' || sug.mode === 'cache' ? 'llm' : 'fallback'}</ProvenanceChip> {sug.rationale}
              </>
            ) : null}
          </div>
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => setOpen(true)} disabled={!canWrite || busy || !sug} title={writeReason ?? undefined} aria-describedby={writeReason ? reasonId : undefined}>
              Change carrier
            </button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={onCheckStock}>Check stock</button>
            {writeReason ? <span id={reasonId} className="subtle" style={{ fontSize: 12 }}>{writeReason}</span> : null}
          </div>
        </div>
        {sug ? <CandidateTable candidates={sug.candidates} current={ship.carrier_id} pick={sug.carrier_id} label={`Carrier candidates for ${sid}`} /> : null}
      </div>
      {sug ? (
        <CarrierDialog
          open={open} onOpenChange={setOpen} sid={sid} ship={ship} version={order.version} carrierName={carrierName} busy={busy}
          onSave={async (c, r) => { if (await onChangeCarrier(c, r)) setOpen(false); }}
        />
      ) : null}
    </article>
  );
}

function CarrierDialog({
  open, onOpenChange, sid, ship, version, carrierName, onSave, busy,
}: {
  open: boolean; onOpenChange: (v: boolean) => void; sid: string; ship: Shipment; version: number; busy: boolean;
  carrierName: (c: string) => string; onSave: (c: CarrierId, reason?: string) => void;
}) {
  const sug = ship.suggestion!;
  const opts = [...sug.candidates].sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.risk_adjusted_cost_inr - b.risk_adjusted_cost_inr);
  const [carrier, setCarrier] = useState<CarrierId>(sug.carrier_id);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const bad = opts.find((c) => c.carrier_id === carrier)?.bad_lane ?? false;
  const save = () => {
    if (bad) {
      const r = reasonSchema.safeParse(reason);
      if (!r.success) {
        setErr(r.error.issues[0].message);
        document.getElementById(`why-${ship.shipment_id}`)?.focus();
        return;
      }
    }
    onSave(carrier, bad ? reason.trim() : undefined);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Change carrier for ${sid}`}
      footer={
        <>
          <button type="button" className="btn" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy || carrier === ship.carrier_id} aria-busy={busy}>
            {busy ? 'Saving…' : 'Save and re-score'}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor={`car-${ship.shipment_id}`}>Carrier</label>
        <select className="select" id={`car-${ship.shipment_id}`} value={carrier} onChange={(e) => { setCarrier(e.target.value as CarrierId); setErr(null); }}>
          {opts.map((c) => (
            <option key={c.carrier_id} value={c.carrier_id}>
              {c.carrier_id} · {carrierName(c.carrier_id)} · {c.bad_lane ? `BAD LANE (${pct(c.clean_late_rate)} clean late)` : `${inr(c.risk_adjusted_cost_inr)} risk-adjusted`}
              {c.carrier_id === sug.carrier_id ? ' (suggested)' : ''}{c.carrier_id === ship.carrier_id ? ' (current)' : ''}
            </option>
          ))}
        </select>
      </div>
      {bad ? (
        <div className="field">
          <label htmlFor={`why-${ship.shipment_id}`}>Override reason (required for a bad lane)</label>
          <input className="input" id={`why-${ship.shipment_id}`} value={reason} onChange={(e) => { setReason(e.target.value); setErr(null); }} aria-invalid={!!err || undefined} aria-describedby={err ? `why-err-${ship.shipment_id}` : undefined} />
          {err ? <span className="err" id={`why-err-${ship.shipment_id}`}><PiWarning aria-hidden />{err}</span> : null}
        </div>
      ) : null}
      <p className="subtle" style={{ fontSize: 12 }}>Saving re-scores this shipment (setShipmentCarrier, expected_version v{version}).</p>
    </Dialog>
  );
}

/** Per-shipment ETA = pick list + commitment offset + extra transit (BLUEPRINT R-ETA), from the order's own dates. */
function shipEta(order: Order, ship: Shipment): string | null {
  if (!order.eta_date) return null;
  const maxExtra = Math.max(...order.shipments.map((s) => s.extra_transit_days));
  const d = new Date(`${order.eta_date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - (maxExtra - ship.extra_transit_days));
  return d.toISOString().slice(0, 10);
}
