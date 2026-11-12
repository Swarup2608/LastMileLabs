'use client';
// Heatmap (CSS grid, stepped, values printed), CauseBars (ink, route deviation in accent) and CauseShareBar
// (Okabe-Ito stacked). No interpolation or smoothing: AT-04 values are printed exactly (system.md §2.3).
import type { CarrierRegionHeatmap, CauseShare, Reference } from '@/lib/api/types';
import { CAUSE_SHORT, REGIONS, SHARE_CAUSES } from '@/lib/constants';
import { heatLabels, heatThresholds } from '@/lib/design-tokens';
import { pct } from '@/lib/format';
import { Tag } from './ui/primitives';

export const heatStep = (x: number) => {
  let i = 0;
  while (i < heatThresholds.length && x >= heatThresholds[i]) i++;
  return i;
};

export function Heatmap({ data, carriers }: { data: CarrierRegionHeatmap; carriers?: Reference['carriers'] }) {
  const ids = [...new Set(data.cells.map((c) => c.carrier_id))].sort();
  const cell = (c: string, r: string) => data.cells.find((x) => x.carrier_id === c && x.region === r);
  const name = (c: string) => carriers?.find((x) => x.carrier_id === c)?.carrier_name ?? '';
  return (
    <div style={{ position: 'relative' }}>
      {/* A table ignores the 1 px sr-only box, so the wrapper is the visually hidden element. */}
      <div className="sr-only">
      <table>
        <caption>Clean late rate by carrier and region (measured)</caption>
        <thead>
          <tr><th scope="col">Carrier</th>{REGIONS.map((r) => <th key={r} scope="col">{r}</th>)}</tr>
        </thead>
        <tbody>
          {ids.map((c) => (
            <tr key={c}>
              <th scope="row">{c} {name(c)}</th>
              {REGIONS.map((r) => {
                const x = cell(c, r);
                return <td key={r}>{x ? `${pct(x.clean_late_rate)}${x.bad_lane ? ', bad lane' : ''}` : 'no data'}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <div className="heatmap" aria-hidden="true">
        <div className="h" />
        {REGIONS.map((r) => <div key={r} className="h">{r}</div>)}
        {ids.map((c) => [
          <div key={c} className="rh"><b>{c}</b><span>{name(c)}</span></div>,
          ...REGIONS.map((r) => {
            const x = cell(c, r);
            return (
              <div key={c + r} className={`heat${x?.bad_lane ? ' bad' : ''}`} data-step={x ? heatStep(x.clean_late_rate) : 0}>
                {x ? pct(x.clean_late_rate) : '—'}
              </div>
            );
          }),
        ])}
      </div>
      <div className="heat-legend" aria-hidden="true">
        {heatLabels.map((l, i) => <span key={l} style={{ ['--c' as string]: `var(--heat-${i})` }}>{l}</span>)}
      </div>
    </div>
  );
}

const UPSTREAM = ['INCOMPLETE_ADDRESS', 'CUTOFF_MISS', 'BAD_LANE', 'STOCK_OUT'] as const;
export const upstreamShare = (causes: CauseShare[]) => causes.filter((c) => (UPSTREAM as readonly string[]).includes(c.cause)).reduce((n, c) => n + c.share_of_late, 0);
export const routeShare = (causes: CauseShare[]) => causes.find((c) => c.cause === 'ROUTE_DEVIATION')?.share_of_late ?? 0;

export function CauseBars({ causes, annotation }: { causes: CauseShare[]; annotation?: React.ReactNode }) {
  const ordered = SHARE_CAUSES.map((k) => causes.find((c) => c.cause === k)).filter(Boolean) as CauseShare[];
  const max = Math.ceil(Math.max(...ordered.map((c) => c.share_of_late)) * 10) / 10;
  return (
    <>
      <div className="bars" role="list">
        {ordered.map((c) => (
          <div key={c.cause} className={`bar-row${c.cause === 'ROUTE_DEVIATION' ? ' focus' : ''}`} role="listitem" aria-label={`${CAUSE_SHORT[c.cause]}: ${pct(c.share_of_late, 2)} of late deliveries`}>
            <span className="bar-label" aria-hidden>{CAUSE_SHORT[c.cause]}</span>
            <span className="bar-track" aria-hidden><span className="bar-fill" style={{ width: `${(c.share_of_late / max) * 100}%` }} /></span>
            <span className="bar-val" aria-hidden>{pct(c.share_of_late, 2)}</span>
          </div>
        ))}
      </div>
      <p className="annot">
        <Tag kind="measured">Measured</Tag>{' '}
        {annotation ?? (
          <>Routing explains <b>{pct(routeShare(causes), 2)}</b> of late deliveries. The four upstream causes above it explain <b>{pct(upstreamShare(causes), 2)}</b>.</>
        )}
      </p>
    </>
  );
}

export function CauseShareBar({ causes }: { causes: CauseShare[] }) {
  const ordered = SHARE_CAUSES.map((k) => causes.find((c) => c.cause === k)).filter(Boolean) as CauseShare[];
  const label = ordered.map((c) => `${CAUSE_SHORT[c.cause]} ${pct(c.share_of_late, 0)}`).join(', ');
  return (
    <div className="stack-bar" role="img" aria-label={`Late deliveries by cause: ${label}`}>
      {ordered.map((c) => (
        <span key={c.cause} className={`seg-${c.cause}`} style={{ width: `${c.share_of_late * 100}%` }}>
          {c.share_of_late >= 0.08 ? pct(c.share_of_late, 0) : ''}
        </span>
      ))}
    </div>
  );
}

export function CauseLegend() {
  return (
    <div className="legend" aria-label="Cause colours">
      {SHARE_CAUSES.map((k) => (
        <span key={k}><i style={{ background: `var(--cause-${k.toLowerCase().replace(/_/g, '-')})` }} />{CAUSE_SHORT[k]}</span>
      ))}
    </div>
  );
}
