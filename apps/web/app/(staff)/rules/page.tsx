'use client';
// S-10 /rules (handoff §5): 4/8 versions | values table, plus "When the LLM is degraded". Read-only: admins create
// and activate versions through the API (BLUEPRINT D-17); activation re-scores open orders.
import { useState } from 'react';
import { EmptyState, ErrorState, SkeletonLines, Tag, TableWrap } from '@/components/ui/primitives';
import { useRules } from '@/lib/api/hooks';
import type { RulesConfig } from '@/lib/api/types';
import { date, hourLabel, inr, time } from '@/lib/format';

const ROWS: [string, (r: RulesConfig) => string, string][] = [
  ['cutoff_hour', (r) => `${hourLabel(r.cutoff_hour)} IST`, 'CUTOFF_MISS, pick-list date'],
  ['bad_lanes', (r) => r.bad_lanes.map((b) => `${b.carrier_id}-${b.region}`).join(', '), 'BAD_LANE, carrier eligibility'],
  ['attribution_order', (r) => r.attribution_order.join(' → '), 'First-match cause shares'],
  ['risk_high_causes', (r) => r.risk_high_causes.join(', '), 'Level'],
  ['risk_high_min_causes', (r) => String(r.risk_high_min_causes), 'Level'],
  ['commitment_offset_days', (r) => `same_day ${r.commitment_offset_days.same_day} · next_day ${r.commitment_offset_days.next_day} · standard ${r.commitment_offset_days.standard}`, 'Promised date, ETA'],
  ['penalty_inr / redelivery_cost_inr', (r) => `${inr(r.penalty_inr)} / ${inr(r.redelivery_cost_inr)}`, '₹ at risk, risk-adjusted carrier cost'],
  ['p_late_min_n', (r) => String(r.p_late_min_n), 'p_late lookup fallback'],
  ['route_deviation_threshold', (r) => String(r.route_deviation_threshold), 'ROUTE_DEVIATION (measured only)'],
  ['fix_request_timeout_min', (r) => `${r.fix_request_timeout_min} min`, 'Fix-request due time'],
  ['fix_request_daily_deadline', (r) => `${r.fix_request_daily_deadline} IST`, 'Fix-request due time'],
  ['update_token_ttl_hours', (r) => `${r.update_token_ttl_hours} h`, 'Update link'],
  ['llm_carrier_max_cost_ratio', (r) => String(r.llm_carrier_max_cost_ratio), 'Carrier guardrail'],
  ['max_shipments_per_order', (r) => String(r.max_shipments_per_order), 'Split allocation'],
  ['local_km_threshold / transit_km_per_day', (r) => `${r.local_km_threshold} / ${r.transit_km_per_day}`, 'Extra transit days'],
];

export default function RulesPage() {
  const q = useRules();
  const versions = q.data?.data ?? [];
  const [picked, setPicked] = useState<string | null>(null);
  const shown = versions.find((v) => v.version === picked) ?? versions.find((v) => v.active) ?? versions[0];
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Rules</h1>
          <p>The thresholds every score is computed from. Read-only here; admins create and activate versions through the API, and activation re-scores open orders.</p>
        </div>
      </div>
      <div className="grid12">
        <section className="c-4 card" aria-labelledby="h-v" style={{ alignSelf: 'start' }}>
          <div className="card-head"><h3 id="h-v">Versions</h3></div>
          {q.isPending ? <SkeletonLines n={3} /> : q.isError ? <ErrorState title="Rules didn’t load" error={q.error} onRetry={() => q.refetch()} body="listRules failed." />
            : !versions.length ? <EmptyState title="No rules versions" /> : (
              <>
                <ul className="inbox" aria-label="Rules versions">
                  {versions.map((v) => (
                    <li key={v.version}>
                      <button type="button" className="item" aria-current={v.version === shown?.version} onClick={() => setPicked(v.version)}>
                        <span className="o">{v.version}</span>
                        <span className="t">{v.active ? <Tag kind="ok">Active</Tag> : <Tag kind="neutral">Inactive</Tag>}</span>
                        <span />
                        <span className="c">{v.notes} · created {date(v.created_at.slice(0, 10))}{v.activated_at ? `, activated ${time(v.activated_at)} IST` : ', not activated'}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="card-foot">Recompute: {shown?.recompute_status ?? 'idle'}{shown?.created_by ? ` · created by ${shown.created_by.name ?? shown.created_by.type}` : ''}</div>
              </>
            )}
        </section>
        <section className="c-8 card" aria-labelledby="h-val" style={{ alignSelf: 'start' }}>
          <div className="card-head"><h3 id="h-val">{shown ? `${shown.version} values` : 'Values'}</h3>{shown ? (shown.active ? <Tag kind="ok">Active</Tag> : <Tag kind="neutral">Inactive</Tag>) : null}</div>
          {q.isPending ? <SkeletonLines n={8} /> : !shown ? <EmptyState title="No active version" /> : (
            <TableWrap label={`Rules ${shown.version} values`}>
              <table className="data">
                <thead><tr><th>Key</th><th>Value</th><th>Used by</th></tr></thead>
                <tbody>{ROWS.map(([k, f, u]) => <tr key={k}><td className="mono">{k}</td><td className="mono wrap">{f(shown)}</td><td className="muted">{u}</td></tr>)}</tbody>
              </table>
            </TableWrap>
          )}
        </section>
        <section className="c-12 card card-pad" aria-labelledby="degraded" style={{ scrollMarginTop: 72 }}>
          <h3 id="degraded" className="h-card" style={{ marginBottom: 8 }}>When the LLM is degraded</h3>
          <dl className="facts">
            <dt>Email intake</dt><dd>Rule-based extractor. Same no-invention check.</dd>
            <dt>Carrier</dt><dd>Deterministic pick: lowest risk-adjusted cost among eligible carriers.</dd>
            <dt>Explanation, notice text</dt><dd>Templates filled from the facts.</dd>
            <dt>Risk, p_late, ₹ at risk</dt><dd><b>Unchanged.</b> Always rule-based.</dd>
          </dl>
        </section>
      </div>
    </>
  );
}
