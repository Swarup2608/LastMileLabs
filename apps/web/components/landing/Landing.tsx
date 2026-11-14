'use client';
// S-13 / landing body (handoff §5 S-13, BLUEPRINT AT-37). Every figure comes from getPublicHeadline (server-rendered
// first, then kept fresh by the client). Loading: number skeletons. Error: "Figures unavailable" + retry, CTA kept.
// Session check via getMe: signed in → "Open dashboard".
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { PiArrowsClockwise, PiCheck, PiStamp } from 'react-icons/pi';
import { CauseChip, DataLabel, ProvenanceChip, RiskBadge, Skel, Tag } from '@/components/ui/primitives';
import { api, call } from '@/lib/api/client';
import { qk, useMe } from '@/lib/api/hooks';
import type { PublicHeadline } from '@/lib/api/types';
import { count, inrKpi, mmm, pct } from '@/lib/format';
import { HeroStage } from './Hero';

const dm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' });
const dmy = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const period = (p: PublicHeadline['period']) => mmm(`${dm.format(new Date(`${p.from}T12:00:00+05:30`))} – ${dmy.format(new Date(`${p.to}T12:00:00+05:30`))}`);

export function Landing({ initial }: { initial: PublicHeadline | null }) {
  const me = useMe();
  const q = useQuery({
    queryKey: qk.headline,
    queryFn: () => call(api.GET('/api/public/headline')).then((r) => r.data),
    initialData: initial ?? undefined,
    staleTime: 300_000,
    retry: 1,
  });
  const h = q.data;
  const signedIn = !!me.data;
  const cta = signedIn
    ? <Link className="btn btn-primary btn-lg" href="/dashboard">Open dashboard</Link>
    : <Link className="btn btn-primary btn-lg" href="/login">Sign in</Link>;
  const N = (v: React.ReactNode, w = 64) => (h ? v : <Skel w={w} h={28} inline />);
  const other = h ? Math.max(0, 1 - h.route_deviation_share - h.upstream_four_share) : 0;
  // Optional aggregates (OAS 1.1.0). Each block falls back to the core fields when the API doesn't send them.
  const laneRates = h?.bad_lanes?.map((b) => b.clean_late_rate) ?? [];
  const laneRange = laneRates.length ? `${pct(Math.min(...laneRates), 0).replace('%', '')}–${pct(Math.max(...laneRates), 0)}` : null;

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <div className="wrap">
        <header className="mast">
          <Link className="brand" href="/">
            <span className="brand-mark" aria-hidden>LML</span>
            <span><b>Delivery Risk Control Tower</b><small>Last Mile Labs</small></span>
          </Link>
          <nav aria-label="Site">
            <a href="#evidence">Evidence</a>
            <a href="#how">How it works</a>
            <a href="#decision">The decision</a>
            {signedIn ? <Link className="btn btn-primary" href="/dashboard">Open dashboard</Link> : <Link className="btn btn-primary" href="/login">Sign in</Link>}
          </nav>
        </header>
        <div className="dateline">
          <span>{h ? `${count(h.deliveries)} deliveries · ${period(h.period)}` : q.isError ? 'Figures unavailable' : <Skel w={260} inline />}</span>
          <span>All data synthetic</span>
        </div>
      </div>

      <main id="main">
        <HeroStage facts={h?.bad_lanes}>
          <div className="hero-inner">
            <div className="hero-copy">
              <DataLabel kind="measured" />
              {q.isError && !h ? (
                <>
                  <h1 id="hero-h1">Most late deliveries are decided <em>before</em> the truck leaves.</h1>
                  <div className="notice notice-error" role="alert" style={{ marginTop: 20, maxWidth: 520 }}>
                    <PiArrowsClockwise aria-hidden />
                    <div><strong>Figures unavailable.</strong> The measured headline didn’t load. <button type="button" className="btn btn-sm" onClick={() => q.refetch()}>Retry</button></div>
                  </div>
                </>
              ) : (
                <>
                  <h1 id="hero-h1" aria-busy={!h}>
                    Routing explains <em>{h ? pct(h.route_deviation_share) : <Skel w={90} h={44} inline />}</em> of late deliveries. The other {h ? pct(h.upstream_four_share, 0) : <Skel w={80} h={44} inline />} is decided before the truck leaves.
                  </h1>
                  <p className="lede">
                    {h ? pct(h.late_rate) : '…'} of deliveries arrive late. Incomplete addresses, same-day orders taken after the pick-list cutoff, bad carrier lanes and stock-outs cause most of it. The Control Tower scores every order for these causes as it arrives, fixes what it can upstream, and tells the client early, with a person approving every notice.
                  </p>
                </>
              )}
              <div className="ctas">
                {cta}
                <a className="btn btn-lg" href="#evidence">See the evidence</a>
              </div>
            </div>
          </div>
          <p className="net-cap">
            <Tag kind="synthetic">Synthetic network</Tag> The 10 warehouse cities. Red lanes are the {h?.bad_lanes?.length ?? 'five'} carrier × region pairs that run {laneRange ? `${laneRange} ` : ''}late on clean orders <DataLabel kind="measured" size="sm" />. Hover a city for its name. India boundary: Survey of India via DataMeet.
          </p>
        </HeroStage>

        <div className="wrap">
          <section className="facts4" aria-label="Key numbers (measured)">
            <div><div className="big">{N(h && pct(h.late_rate))}</div><p>{h ? `of deliveries late: ${count(h.late)} of ${count(h.deliveries)} arrived after the promised date.` : 'of deliveries late.'}</p></div>
            {h && h.total_cost_inr !== undefined ? (
              <div><div className="big">{inrKpi(h.total_cost_inr, 1)}</div><p>cost of lateness over the period: SLA penalties plus redelivery.</p></div>
            ) : (
              <div><div className="big">{N(h && pct(h.route_deviation_share))}</div><p>of late deliveries are explained by route deviation: all a routing product could address.</p></div>
            )}
            {h && h.at_risk_revenue_inr !== undefined ? (
              <div><div className="big">{inrKpi(h.at_risk_revenue_inr, 1)}</div><p>a year from the {h.at_risk_clients ?? ''} clients threatening to leave.</p></div>
            ) : (
              <div><div className="big">{N(h && pct(h.upstream_four_share))}</div><p>are explained by four upstream causes: address, cutoff, carrier lane and stock.</p></div>
            )}
            {h && h.baseline_late_rate !== undefined ? (
              <div><div className="big">{pct(h.baseline_late_rate)}</div><p>late rate when an order has none of the risk factors. The network works when its inputs are clean.</p></div>
            ) : (
              <div><div className="big">{N(h && count(h.late), 100)}</div><p>{h ? `of ${count(h.deliveries)} deliveries` : '…'} arrived after the promised date.</p></div>
            )}
          </section>
          <p className="measured-note"><DataLabel kind="measured" size="sm" /> {h ? `Measured on synthetic data, ${period(h.period)}` : 'Measured on synthetic data'}</p>

          <div className="sec-h" id="evidence"><span className="n">01</span><h2>The evidence</h2></div>
          <div className="ev">
            <figure className="figure">
              <h3 className="fig-h"><span>Share of late deliveries, first matching cause</span><DataLabel kind="measured" /></h3>
              {h ? (
                <div className="bars" role="list">
                  {[
                    { k: 'Address, cutoff, carrier lane, stock', v: h.upstream_four_share, focus: false },
                    { k: 'Route deviation', v: h.route_deviation_share, focus: true },
                    { k: 'Unexplained', v: other, focus: false },
                  ].map((r) => (
                    <div key={r.k} className={`bar-row wide${r.focus ? ' focus' : ''}`} role="listitem" aria-label={`${r.k}: ${pct(r.v, 2)} of late deliveries`}>
                      <span className="bar-label" aria-hidden>{r.k}</span>
                      <span className="bar-track" aria-hidden><span className="bar-fill" style={{ width: `${r.v * 100}%` }} /></span>
                      <span className="bar-val" aria-hidden>{pct(r.v, 2)}</span>
                    </div>
                  ))}
                </div>
              ) : q.isError ? <p className="muted">Figures unavailable.</p> : <div className="stack-sm">{[85, 20, 10].map((w) => <Skel key={w} w={`${w}%`} h={14} />)}</div>}
              {h ? (
                <p className="annot"><Tag kind="measured">Measured</Tag> The routing product would address the highlighted bar: <b>{pct(h.route_deviation_share, 2)}</b> of late deliveries. Address, cutoff, lane and stock: <b>{pct(h.upstream_four_share, 2)}</b>.</p>
              ) : null}
              <figcaption>Each late delivery is counted once, under the first cause it matches. Source: {h ? count(h.late) : '…'} late deliveries in the seed data. The highlighted bar is what a routing product can act on.</figcaption>
            </figure>
            <div className="ev-side">
              <p>A routing optimiser can only act on deliveries that went wrong <em>on the road</em>. Most late deliveries were already late when the order was accepted: no pincode, a same-day promise after the pick list closed, a carrier that is slow in that region, or stock in the wrong city.</p>
            </div>
          </div>

          <div className="sec-h" id="how"><span className="n">02</span><h2>How it works</h2></div>
          <div className="flow">
            <article>
              <span className="n">Step 1</span><h3>Intake</h3>
              <p>Paste an email or WhatsApp note. Fields are extracted only if they appear in the text; a missing pincode stays missing.</p>
              <div className="demo" aria-label="Example: extracted fields">
                <div className="row between"><span className="muted">Pincode</span><span><span className="missing-val">missing</span> <ProvenanceChip kind="missing">not in text</ProvenanceChip></span></div>
                <div className="row between"><span className="muted">City</span><span>Gurugram <ProvenanceChip kind="email">email text</ProvenanceChip></span></div>
              </div>
            </article>
            <article>
              <span className="n">Step 2</span><h3>Risk</h3>
              <p>Deterministic rules score each shipment: which causes apply, the chance it’s late, and the ₹ at stake. The same input always gives the same score.</p>
              <div className="demo" aria-label="Example: a scored shipment">
                <div className="row"><RiskBadge level="HIGH" /><Tag kind="projected" size="sm">₹ at risk · projected</Tag></div>
                <div className="row"><CauseChip code="CUTOFF_MISS" /><CauseChip code="BAD_LANE" /></div>
              </div>
            </article>
            <article>
              <span className="n">Step 3</span><h3>Fix</h3>
              <p>Missing details go back to the client with a one-time link. Bad lanes get a safer carrier suggested; stock is sourced from the next warehouse.</p>
              <div className="demo" aria-label="Example: fixes">
                <div className="row between"><span><span className="mono">D</span> → <span className="mono">F</span> carrier</span><ProvenanceChip kind="suggested">suggested</ProvenanceChip></div>
                <div className="row between"><span>Fix request</span><Tag kind="accent" size="sm">Sent · simulated</Tag></div>
              </div>
            </article>
            <article>
              <span className="n">Step 4</span><h3>Approved notice</h3>
              <p>When an order will be late, a notice is drafted from its facts. It goes out only after a person approves it, and their name is logged.</p>
              <div className="demo" style={{ alignItems: 'flex-start' }} aria-label="Example: the approval control">
                <span className="seal seal-sm" aria-hidden><PiStamp aria-hidden />Approve and send</span>
                <span className="subtle">Approving as the signed-in CS agent</span>
              </div>
            </article>
          </div>

          <div className="sec-h" id="decision"><span className="n">03</span><h2>The decision this supports</h2></div>
          <div className="decision">
            <blockquote>Pause the routing contract. Spend the effort where {h ? pct(h.upstream_four_share, 0) : 'most'} of the lateness starts.</blockquote>
            <ul>
              <li><PiCheck aria-hidden />{h && h.projected_upstream_fix_late_rate !== undefined ? (
                <span>Fixing the four upstream causes takes the late rate from {pct(h.late_rate)} to <b>{pct(h.projected_upstream_fix_late_rate)}</b> <DataLabel kind="projected" size="sm" />.{h.baseline_late_rate !== undefined ? <> Orders with none of the causes run at {pct(h.baseline_late_rate)} today <DataLabel kind="measured" size="sm" />.</> : null} Sign in to try other combinations in the simulator.</span>
              ) : (
                <span>The simulator projects the late rate with the four upstream causes fixed, and with route deviation fixed too <DataLabel kind="projected" size="sm" />. Sign in to run it.</span>
              )}</li>
              <li><PiCheck aria-hidden /><span>Every number on screen says whether it is <b>measured</b> from the data or <b>projected</b> by the simulator.</span></li>
              <li><PiCheck aria-hidden /><span>Risk scores never depend on the language model. If it is unavailable, everything still works, with a visible “LLM degraded” notice.</span></li>
              <li><PiCheck aria-hidden /><span>No message reaches a client without a staff approval in the audit log.</span></li>
            </ul>
          </div>

          <footer className="landing-foot">
            <span className="row"><Tag kind="synthetic">Synthetic data</Tag> Last Mile Labs is fictional. Every client, order and message here is synthetic, and sending is simulated.</span>
            <Link href={signedIn ? '/dashboard' : '/login'}>{signedIn ? 'Open the Control Tower →' : 'Sign in to the Control Tower →'}</Link>
          </footer>
        </div>
      </main>
    </>
  );
}
