'use client';
// S-07 /simulator (handoff §5): 5/7 — switches and 10 %-step sliders with <output> | measured vs projected bars
// (projected dashed), KPI pair, ₹ avoided, routing-only ceiling. Page-level PROJECTED; simulate debounced 300 ms.
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';
import { DataLabel, ErrorState, ProjectedNumber, Skel } from '@/components/ui/primitives';
import { useInsightsSummary, useRules, useSimulate } from '@/lib/api/hooks';
import type { SimulateRequest } from '@/lib/api/types';
import { count, hourLabel, inrKpi, pct } from '@/lib/format';

const NONE: SimulateRequest = { enforce_cutoff: false, fix_addresses_pct: 0, stock_fix_pct: 0, block_bad_lanes: false, fix_route_deviation: false };
const FOUR: SimulateRequest = { enforce_cutoff: true, fix_addresses_pct: 100, stock_fix_pct: 100, block_bad_lanes: true, fix_route_deviation: false };

export default function SimulatorPage() {
  return <Suspense><Simulator /></Suspense>;
}

function Simulator() {
  const sp = useSearchParams();
  const [v, setV] = useState<SimulateRequest>(sp.get('preset') === '4' ? FOUR : NONE);
  const [debounced, setDebounced] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(v), 300);
    return () => clearTimeout(t);
  }, [v]);
  const sim = useSimulate(debounced);
  const summary = useInsightsSummary();
  const rules = useRules();
  const active = rules.data?.data.find((r) => r.active);
  const r = sim.data?.data;
  const pending = v !== debounced || sim.isFetching;
  const set = <K extends keyof SimulateRequest>(k: K, val: SimulateRequest[K]) => setV((x) => ({ ...x, [k]: val }));
  const lanes = active?.bad_lanes.map((b) => `${b.carrier_id}-${b.region}`).join(', ');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>What if we fixed the causes?</h1>
          <p>Re-weights the {summary.data ? count(summary.data.data.deliveries) : '…'} seed deliveries using the observed late rate of each cause combination. Every output here is a projection.</p>
        </div>
        <DataLabel kind="projected" />
      </div>
      <div className="grid12">
        <section className="c-5 card card-pad" aria-labelledby="h-c">
          <h3 id="h-c" className="h-card" style={{ marginBottom: 4 }}>Fixes</h3>
          <div className="ctl">
            <label className="switch"><input type="checkbox" checked={v.enforce_cutoff} onChange={(e) => set('enforce_cutoff', e.target.checked)} /> Enforce the {active ? hourLabel(active.cutoff_hour) : '…'} cutoff on same-day promises</label><span />
            <small>Same-day orders after the cutoff are promised for the next day instead.</small>
          </div>
          <div className="ctl">
            <label htmlFor="addr">Fix incomplete addresses</label>
            <output className="mono num" htmlFor="addr" id="addr-o">{v.fix_addresses_pct}%</output>
            <input type="range" id="addr" min={0} max={100} step={10} value={v.fix_addresses_pct} aria-describedby="addr-o" onChange={(e) => set('fix_addresses_pct', Number(e.target.value))} />
          </div>
          <div className="ctl">
            <label htmlFor="stock">Fix stock-outs at the nearest warehouse</label>
            <output className="mono num" htmlFor="stock" id="stock-o">{v.stock_fix_pct}%</output>
            <input type="range" id="stock" min={0} max={100} step={10} value={v.stock_fix_pct} aria-describedby="stock-o" onChange={(e) => set('stock_fix_pct', Number(e.target.value))} />
          </div>
          <div className="ctl">
            <label className="switch"><input type="checkbox" checked={v.block_bad_lanes} onChange={(e) => set('block_bad_lanes', e.target.checked)} /> Block the {active ? active.bad_lanes.length : ''} bad lanes</label><span />
            <small>{lanes ?? 'Bad lanes from the active rules.'}</small>
          </div>
          <div className="ctl">
            <label className="switch"><input type="checkbox" checked={v.fix_route_deviation} onChange={(e) => set('fix_route_deviation', e.target.checked)} /> Fix route deviation</label><span />
            <small>What a routing product could achieve at most.</small>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-sm" onClick={() => setV(FOUR)}>The four upstream fixes</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setV(NONE)}>Reset</button>
          </div>
        </section>

        <section className="c-7 card" aria-labelledby="h-r" aria-busy={!r}>
          <div className="card-head">
            <h3 id="h-r">Late rate</h3>
            <span className="subtle" style={{ fontSize: 12 }} aria-live="polite">{sim.isError ? 'Projection failed' : pending ? 'Projecting…' : r ? `Updated · ${r.method}` : 'Projecting…'}</span>
          </div>
          {sim.isError && !r ? (
            <ErrorState title="Projection failed" error={sim.error} onRetry={() => sim.refetch()} body="simulate returned an error. The controls keep your settings." />
          ) : !r ? (
            <div className="card-pad stack-sm"><Skel w="30%" h={20} /><Skel w="100%" h={160} /></div>
          ) : (
            <>
              <div className="vbar" aria-hidden="true">
                <div className="m"><b>{pct(r.baseline_late_rate)}</b><span className="bar" style={{ height: '100%' }} />Measured</div>
                <div className="p"><b>{pct(r.projected_late_rate)}</b><span className="bar" style={{ height: `${(r.projected_late_rate / r.baseline_late_rate) * 100}%` }} />Projected</div>
              </div>
              <div className="compare">
                <div className="kpi">
                  <span className="label">Baseline <DataLabel kind="measured" /></span>
                  <span className="value">{pct(r.baseline_late_rate)}</span>
                  <span className="sub">{count(r.baseline_late)} of {summary.data ? count(summary.data.data.deliveries) : '…'} late</span>
                </div>
                <div className="kpi">
                  <span className="label">With these fixes <DataLabel kind="projected" /></span>
                  <ProjectedNumber><span className="value" aria-live="polite">{pct(r.projected_late_rate)}</span></ProjectedNumber>
                  <span className="sub">{count(r.late_avoided)} late deliveries and {inrKpi(r.projected_cost_avoided_inr)} avoided over the seed period</span>
                </div>
              </div>
              <div className="card-foot">
                {r.routing_only_ceiling_share !== undefined ? <>Routing-only ceiling: fixing route deviation alone can address at most <b>{pct(r.routing_only_ceiling_share, 2)}</b> of late deliveries (its first-match share). <DataLabel kind="measured" size="sm" /></> : 'Routing-only ceiling not returned.'}
                {sim.isError ? <> · The last change failed; showing the previous projection.</> : null}
              </div>
            </>
          )}
        </section>
      </div>
    </>
  );
}
