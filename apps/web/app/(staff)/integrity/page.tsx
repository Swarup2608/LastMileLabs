'use client';
// S-09 /integrity (handoff §5): claim rows — id · Spec says · Data shows (+ tag) · Ask. C1–C3 (spec corrections)
// and N1–N4 (data anomalies / data quality), from getIntegrity.
import { DataLabel, EmptyState, ErrorState, Kicker, SkeletonLines, Tag } from '@/components/ui/primitives';
import { useIntegrity } from '@/lib/api/hooks';
import type { IntegrityItem } from '@/lib/api/types';

function Claim({ c }: { c: IntegrityItem }) {
  const flag = c.kind !== 'spec_correction' ? null : c.measured_value === null || c.measured_value === undefined ? <Tag kind="degraded">Not reproducible</Tag> : <Tag kind="danger">Differs</Tag>;
  return (
    <div className="claim" role="listitem" aria-label={`${c.id}: ${c.title}`}>
      <span className="id">{c.id}</span>
      <div><span className="k">Spec says</span>{c.spec_claim ?? '—'}</div>
      <div><span className="k">Data shows {flag}</span>{c.measured}</div>
      {c.stakeholder_question ? <p className="q"><b>Ask:</b> {c.stakeholder_question}</p> : null}
    </div>
  );
}

export default function IntegrityPage() {
  const q = useIntegrity();
  const items = q.data?.data ?? [];
  const claims = items.filter((i) => i.kind === 'spec_correction');
  const dq = items.filter((i) => i.kind !== 'spec_correction');
  const block = (rows: IntegrityItem[], empty: string) =>
    q.isPending ? <SkeletonLines n={5} />
      : q.isError ? <ErrorState title="Integrity checks didn’t load" error={q.error} onRetry={() => q.refetch()} body="getIntegrity failed." />
        : rows.length ? <div role="list">{rows.map((c) => <Claim key={c.id} c={c} />)}</div>
          : <EmptyState title={empty} />;
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Where the data disagrees with the brief</h1>
          <p>We show measured values in the product and the pitch. These are the places they differ from the spec, and the questions to ask the data owner.</p>
        </div>
        <DataLabel kind="measured" />
      </div>
      <Kicker n="01" title="Claims in the spec" />
      <section className="card" aria-busy={q.isPending}>{block(claims, 'No contradictions: every spec figure matches the data.')}</section>
      <Kicker n="02" title="Data-quality findings" />
      <section className="card" aria-busy={q.isPending}>{block(dq, 'No data-quality findings.')}</section>
    </>
  );
}
