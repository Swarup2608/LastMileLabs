'use client';
// Order-domain components: PipelineSteps, AuditTimeline, CandidateTable, StatusTag.
import { motion } from 'motion/react';
import type { AuditEntry, Candidate, PipelineStep } from '@/lib/api/types';
import { STATUS_LABEL, type OrderStatus } from '@/lib/constants';
import { inr, pct, time } from '@/lib/format';
import { DUR, EASE } from '@/lib/motion';
import { Tag } from './ui/primitives';

export const STEP_LABEL: Record<PipelineStep['step'], string> = {
  intake: 'Intake', address_validation: 'Address check', warehouse_ranking: 'Warehouse rank', inventory_check: 'Stock check',
  carrier_suggestion: 'Carrier', risk_scoring: 'Risk', explanation: 'Explain', fix_request_draft: 'Fix request', notification_draft: 'Notify',
};
export const DISPLAY_STEPS: PipelineStep['step'][] = ['intake', 'address_validation', 'warehouse_ranking', 'inventory_check', 'carrier_suggestion', 'risk_scoring', 'explanation', 'notification_draft'];

export type StepState = 'idle' | 'running' | 'ok' | 'degraded' | 'stopped' | 'failed';
export const stepState = (s: PipelineStep['status']): StepState => (s === 'skipped' ? 'stopped' : s);

export function PipelineSteps({ steps, live }: { steps: { step: PipelineStep['step']; state: StepState; note?: string | null }[]; live?: boolean }) {
  return (
    <ol className="steps" aria-live={live ? 'polite' : undefined}>
      {steps.map((s) => (
        <li key={s.step} data-s={s.state}>
          {STEP_LABEL[s.step]}
          {s.state === 'degraded' ? <span className="ms">{s.note ?? 'fallback'}</span> : s.note ? <span className="ms">{s.note}</span> : null}
          <span className="sr-only"> ({s.state})</span>
        </li>
      ))}
    </ol>
  );
}

export const actorLine = (a: AuditEntry['actor']) =>
  a.type === 'staff' ? `${a.name ?? a.email ?? 'staff'} · ${a.role}` : a.type === 'client' ? `client${a.name ? ` · ${a.name}` : ''}` : a.type === 'integration' ? `integration${a.name ? ` · ${a.name}` : ''}` : 'system';

/** Audit timeline (`<ol>`); a new top item gets the 1.2 s accentWash (handoff §1). */
export function AuditTimeline({ entries, freshTs }: { entries: AuditEntry[]; freshTs?: string | null }) {
  return (
    <ol className="timeline">
      {entries.map((e, i) => (
        <li key={`${e.ts}-${i}`} className={i === 0 && freshTs && e.ts >= freshTs ? 'wash' : undefined}>
          <time dateTime={e.ts}>{time(e.ts)}</time>
          <span className={`dot ${e.actor.type}`} aria-hidden />
          <div>
            <div className="what">{e.action}{e.reason ? <span className="muted"> · “{e.reason}”</span> : null}</div>
            <div className="who">{actorLine(e.actor)}</div>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function CandidateTable({ candidates, current, pick, label }: { candidates: Candidate[]; current: string | null; pick: string | null; label: string }) {
  const rows = [...candidates].sort((a, b) => Number(b.eligible) - Number(a.eligible) || a.risk_adjusted_cost_inr - b.risk_adjusted_cost_inr);
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="data cand">
        <caption className="sr-only">{label}</caption>
        <thead>
          <tr><th>Carrier</th><th className="num">Rate</th><th className="num">Late</th><th className="num">Risk-adj.</th></tr>
        </thead>
        <tbody>
          {rows.map((c, i) => (
            <motion.tr
              key={c.carrier_id}
              className={`${c.eligible ? '' : 'ineligible'}${c.carrier_id === current ? ' chosen' : ''}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1, transition: { duration: DUR.fast, ease: EASE, delay: Math.min(i, 5) * 0.024 } }}
            >
              <td className="carrier mono">
                <span className="cid">{c.carrier_id}</span>{' '}
                {c.carrier_id === pick ? <Tag kind="projected" size="xs">Pick</Tag> : null}{' '}
                {c.bad_lane ? <Tag kind="danger" size="xs">Bad lane</Tag> : null}{' '}
                {c.carrier_id === current ? <Tag kind="neutral" size="xs">Current</Tag> : null}
              </td>
              <td className="num mono">{inr(c.rate_inr_est)}</td>
              <td className="num mono">{pct(c.clean_late_rate)}</td>
              <td className="num mono">{c.eligible ? inr(c.risk_adjusted_cost_inr) : '—'}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StatusTag({ status }: { status: OrderStatus }) {
  const kind = status === 'needs_review' ? 'degraded' : status === 'allocation_blocked' ? 'danger' : 'neutral';
  return <Tag kind={kind}>{STATUS_LABEL[status]}</Tag>;
}
