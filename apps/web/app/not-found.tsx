import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="pub" id="main">
      <header>
        <Link className="brand" href="/"><span className="brand-mark" aria-hidden>LML</span><span><b>Last Mile Labs</b></span></Link>
      </header>
      <div className="state">
        <h1 style={{ font: '500 26px/32px var(--font-display)' }}>Page not found</h1>
        <p>This address doesn’t match any page in the Control Tower.</p>
        <div className="row"><Link className="btn btn-primary" href="/dashboard">Open dashboard</Link><Link className="btn" href="/">Back to the overview</Link></div>
      </div>
    </main>
  );
}
