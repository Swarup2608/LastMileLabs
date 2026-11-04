'use client';
// Dispatch Ledger primitives (handoff §1): RiskBadge, CauseChip, ProvenanceChip, DataLabel, ProjectedNumber,
// StateBlock, Skeleton, Countdown, KpiValue. Meaning is always text + shape + colour, never colour alone.
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { PiArrowsClockwise, PiClock } from 'react-icons/pi';
import type { RiskLevel } from '@/lib/constants';
import { countdown, time } from '@/lib/format';
import { DUR, EASE } from '@/lib/motion';
import { isApiError } from '@/lib/api/client';

// ---------- Risk badge ----------
export function RiskGlyph({ level }: { level: RiskLevel }) {
  if (level === 'HIGH') return <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 .6 9.6 9.2H.4Z" fill="currentColor" /></svg>;
  if (level === 'MEDIUM')
    return (
      <svg viewBox="0 0 10 10" aria-hidden="true">
        <path d="M5 .5 9.5 5 5 9.5.5 5Z" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M5 .5 9.5 5H.5Z" fill="currentColor" />
      </svg>
    );
  return <svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>;
}

/** Re-score choreography: old badge out 80 ms, new badge in 140 ms with scale 0.92 → 1 (handoff §4). */
export function RiskBadge({ level, size, label }: { level: RiskLevel; size?: 'lg' | 'xs'; label?: string }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.span
        key={level}
        className={`risk risk-${level.toLowerCase()}${size ? ` risk-${size}` : ''}`}
        initial={{ opacity: 0, scale: 0.92 }}
        animate={{ opacity: 1, scale: 1, transition: { duration: DUR.fast, ease: EASE } }}
        exit={{ opacity: 0, transition: { duration: DUR.instant, ease: EASE } }}
      >
        <RiskGlyph level={level} />
        {label ?? level}
      </motion.span>
    </AnimatePresence>
  );
}

export function CauseChip({ code, unknown }: { code: string; unknown?: boolean }) {
  return (
    <span className={`cause${unknown ? ' unknown' : ''}`} title={unknown ? 'Unknown: inputs missing' : undefined}>
      {code}
      {unknown ? '?' : ''}
      {unknown ? <span className="sr-only"> (unknown: inputs missing)</span> : null}
    </span>
  );
}

export function CauseList({ causes, unknown = [] }: { causes: readonly string[]; unknown?: readonly string[] }) {
  if (!causes.length && !unknown.length) return <span className="subtle">none</span>;
  return (
    <span className="row" style={{ flexWrap: 'nowrap', gap: 4 }}>
      {causes.map((c) => <CauseChip key={c} code={c} />)}
      {unknown.map((c) => <CauseChip key={c} code={c} unknown />)}
    </span>
  );
}

export type ProvKind = 'email' | 'staff' | 'client' | 'input' | 'suggested' | 'missing' | 'llm' | 'rules';
export function ProvenanceChip({ kind, children }: { kind: ProvKind; children?: React.ReactNode }) {
  const cls = kind === 'client' ? 'prov-client' : kind === 'staff' ? 'prov-staff' : kind === 'suggested' ? 'prov-suggested' : kind === 'missing' ? 'prov-missing' : '';
  return <span className={`prov ${cls}`}>{children ?? kind}</span>;
}

export type TagKind = 'projected' | 'measured' | 'synthetic' | 'demo' | 'degraded' | 'ok' | 'danger' | 'neutral' | 'accent';
export function Tag({ kind, children, size, title }: { kind: TagKind; children?: React.ReactNode; size?: 'sm' | 'xs'; title?: string }) {
  const text = children ?? (kind === 'demo' ? 'Demo data' : kind);
  return <span className={`tag tag-${kind}${size ? ` tag-${size}` : ''}`} title={title}>{text}</span>;
}
/** DataLabel (handoff §1): PROJECTED dashed, MEASURED solid, SYNTHETIC / DEMO DATA hatched. */
export const DataLabel = ({ kind, size }: { kind: 'projected' | 'measured' | 'synthetic' | 'demo'; size?: 'sm' | 'xs' }) => (
  <Tag kind={kind} size={size}>{kind === 'projected' ? 'Projected' : kind === 'measured' ? 'Measured' : kind === 'synthetic' ? 'Synthetic data' : 'Demo data'}</Tag>
);

export function ProjectedNumber({ children, tight, className = '' }: { children: React.ReactNode; tight?: boolean; className?: string }) {
  return <span className={`projected-num${tight ? ' tight' : ''} ${className}`}>{children}</span>;
}

// ---------- KPI value with change wash (1.2 s accentWash, handoff §4) ----------
export function KpiValue({ value, className = 'value', as: As = 'span' }: { value: React.ReactNode; className?: string; as?: 'span' | 'div' }) {
  const prev = useRef<React.ReactNode>(value);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (prev.current !== value && prev.current !== undefined) setN((x) => x + 1);
    prev.current = value;
  }, [value]);
  return <As key={n} className={`${className}${n ? ' wash' : ''}`}>{value}</As>;
}

// ---------- Skeleton / state blocks ----------
export const Skel = ({ w = '60%', h, inline }: { w?: string | number; h?: number; inline?: boolean }) => (
  <span className={`skel${inline ? ' skel-inline' : ''}`} style={{ width: w, height: h }} aria-hidden="true" />
);
export function SkeletonRows({ rows = 6, cols }: { rows?: number; cols: number }) {
  const widths = [70, 90, 55, 40, 80, 60];
  return (
    <>
      {Array.from({ length: rows }, (_, r) => (
        <tr key={r} aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => <td key={c}><Skel w={`${widths[c % 6]}%`} /></td>)}
        </tr>
      ))}
    </>
  );
}
export function SkeletonLines({ n = 3 }: { n?: number }) {
  return (
    <div className="card-pad stack-sm" aria-busy="true" aria-label="Loading">
      {Array.from({ length: n }, (_, i) => <Skel key={i} w={`${[40, 85, 70, 90, 50, 75, 65][i % 7]}%`} />)}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="state">
      <h4>{title}</h4>
      {body ? <p>{body}</p> : null}
      {action}
    </div>
  );
}
/** Error: envelope message + CODE · request_id + Retry (handoff §1 StateBlock). */
export function ErrorState({ title, error, onRetry, body }: { title: string; error: unknown; onRetry?: () => void; body?: string }) {
  const e = isApiError(error) ? error : null;
  return (
    <div className="state" role="alert">
      <h4>{title}</h4>
      <p>{body ?? e?.message ?? 'The API returned an error. Your data is unchanged.'}</p>
      <p className="code">{e ? `${e.code}${e.requestId ? ` · request_id ${e.requestId}` : ''}` : 'INTERNAL'}</p>
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          <PiArrowsClockwise aria-hidden /> Retry
        </button>
      ) : null}
    </div>
  );
}

// ---------- Countdown (ticks every 1 s; colour swap only) ----------
export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
export function Countdown({ dueAt, prefix = 'Auto-sends in' }: { dueAt: string; prefix?: string }) {
  const now = useNow();
  const c = countdown(dueAt, now);
  const label = `${c.urgency === 'overdue' ? 'Overdue by' : prefix} ${c.minutes} minutes, due ${time(dueAt)} IST`;
  return (
    <span className="countdown" data-urgency={c.urgency} aria-label={label} role="timer" aria-live="off">
      <PiClock aria-hidden />
      <span aria-hidden>{c.urgency === 'overdue' ? `Overdue ${c.text}` : `${prefix} ${c.text}`}</span>
    </span>
  );
}

export function Notice({ kind, icon, children, role }: { kind: 'review' | 'info' | 'error' | 'ok'; icon: React.ReactNode; children: React.ReactNode; role?: 'alert' | 'status' }) {
  return (
    <div className={`notice notice-${kind}`} role={role}>
      {icon}
      <div>{children}</div>
    </div>
  );
}

export const Kicker = ({ n, title, aside }: { n: string; title: string; aside?: React.ReactNode }) => (
  <div className="kicker">
    <span className="n">{n}</span>
    <h2>{title}</h2>
    {aside ? <span className="aside">{aside}</span> : null}
  </div>
);

/** Horizontally scrollable table: a focusable, labelled region (handoff §6). */
export function TableWrap({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="table-wrap" role="region" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
