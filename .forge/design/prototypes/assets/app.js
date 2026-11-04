/* Dispatch Ledger prototypes: shared shell, seed-derived data, helpers.
   URL params (prototype only): theme=light|dark, degraded=1|0, state=success|loading|empty|error, shots=1, variant=… */
(function () {
  const P = new URLSearchParams(location.search);
  const root = document.documentElement;
  const stored = (k, d) => P.get(k) ?? sessionStorage.getItem('lml-' + k) ?? d;
  const theme = stored('theme', 'light');
  const degraded = stored('degraded', '1'); // D-15: degraded is the default, tested path
  root.dataset.theme = theme;
  root.dataset.degraded = degraded;
  if (P.get('shots') === '1') root.dataset.shots = '1';
  const STATE = P.get('state') || 'success';
  const VARIANT = P.get('variant') || '';

  /* ---------- Icons (lucide-compatible geometry, stroke icons) ---------- */
  const s = (d, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ${extra}>${d}</svg>`;
  const ph = (n) => `<i class="ph ph-${n}" aria-hidden="true"></i>`;
  if (!document.querySelector('link[data-ph]')) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.dataset.ph = '1'; l.href = 'https://unpkg.com/@phosphor-icons/web@2.1.1/src/regular/style.css'; document.head.appendChild(l); const f = l.cloneNode(); f.href = 'https://unpkg.com/@phosphor-icons/web@2.1.1/src/fill/style.css'; document.head.appendChild(f); }
  const I = {
    high: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 .6 9.6 9.2H.4Z" fill="currentColor"/></svg>',
    medium: '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 .5 9.5 5 5 9.5.5 5Z" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5 .5 9.5 5H.5Z" fill="currentColor"/></svg>',
    low: '<svg viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
    // react-icons/pi (Phosphor, regular). Prototype loads the matching Phosphor web font; class -> React name in handoff.md.
    clock: ph('clock'), alert: ph('warning'), info: ph('info'), check: ph('check'), x: ph('x'), stamp: ph('stamp'),
    refresh: ph('arrows-clockwise'), send: ph('paper-plane-tilt'), plus: ph('plus'), search: ph('magnifying-glass'),
    out: ph('sign-out'), edit: ph('pencil-simple'), arrow: ph('arrow-right'),
  };

  /* ---------- Seed-derived reference data (sources cited in handoff.md) ---------- */
  const CARRIERS = { A: 'Vayuvega Express', B: 'Sarathi Couriers', C: 'Konark Freightways', D: 'Tejpath Transport', E: 'Nandi Road Carriers', F: 'Pavanputra Logistics' };
  const REGIONS = ['North', 'South', 'East', 'West'];
  // Clean late rate per carrier × region, computed from deliveries.csv (matches NOTES / AT-04)
  const HEAT = {
    A: [0.053, 0.064, 0.048, 0.067], B: [0.061, 0.054, 0.066, 0.063], C: [0.056, 0.052, 0.047, 0.051],
    D: [0.457, 0.445, 0.227, 0.223], E: [0.062, 0.064, 0.039, 0.459], F: [0.055, 0.461, 0.433, 0.052],
  };
  const BAD = new Set(['D-North', 'D-South', 'E-West', 'F-East', 'F-South']);
  const CAUSES = [ // AT-03 first-match share of late
    ['INCOMPLETE_ADDRESS', 'Incomplete address', 26.27], ['CUTOFF_MISS', 'Cutoff miss', 21.00], ['BAD_LANE', 'Bad carrier lane', 20.18],
    ['STOCK_OUT', 'Stock-out at nearest', 17.93], ['ROUTE_DEVIATION', 'Route deviation', 9.56], ['UNEXPLAINED', 'Unexplained', 5.06],
  ];
  const CLIENTS = {
    C022: 'Malabar Textiles Pvt Ltd', C033: 'Godavari Traders Pvt Ltd', C049: 'Suvarna Enterprises & Co', C055: 'Navya Appliances Pvt Ltd',
    C077: 'Megh Agro Products Pvt Ltd', C099: 'Nilgiri Stationers Ltd', C111: 'Kaveri Foods Ltd', C190: 'Ashoka FMCG LLP', C263: 'Akash Home Essentials Ltd',
    C001: 'Kesari Textiles Pvt Ltd', C002: 'Megh Retail & Co',
  };
  // Prototype rows for today's at-risk list (realistic shape; live values come from listOrders)
  const TODAY = [
    ['ORD-20261104-0007', 'C263', 'Gurugram', 'same_day', ['CUTOFF_MISS', 'BAD_LANE', 'STOCK_OUT'], 'HIGH', 0.79, 27285, 'scored', 'D', false, 'email'],
    ['ORD-20261104-0142', 'C190', 'Bengaluru', 'same_day', ['CUTOFF_MISS', 'INCOMPLETE_ADDRESS'], 'HIGH', 0.71, 12915, 'needs_review', null, true, 'email'],
    ['ORD-20261104-0088', 'C049', 'Delhi', 'next_day', ['BAD_LANE'], 'HIGH', 0.46, 8313, 'scored', 'D', true, 'edi'],
    ['ORD-20261104-0211', 'C055', 'Kolkata', 'same_day', ['CUTOFF_MISS'], 'HIGH', 0.64, 11642, 'scored', 'A', true, 'email'],
    ['ORD-20261104-0063', 'C099', 'Surat', 'standard', ['STOCK_OUT', 'BAD_LANE'], 'HIGH', 0.62, 11278, 'scored', 'E', true, 'api'],
    ['ORD-20261104-0175', 'C111', 'Kochi', 'next_day', ['STOCK_OUT'], 'MEDIUM', 0.48, 8731, 'scored', 'B', true, 'api'],
    ['ORD-20261104-0019', 'C077', 'Kolkata', 'standard', ['INCOMPLETE_ADDRESS'], 'MEDIUM', 0.65, 11824, 'needs_review', null, true, 'edi'],
    ['ORD-20261104-0230', 'C022', 'Gurugram', 'next_day', ['STOCK_OUT'], 'MEDIUM', 0.48, 8731, 'scored', 'C', true, 'api'],
    ['ORD-20261104-0097', 'C033', 'Hyderabad', 'standard', ['STOCK_OUT'], 'MEDIUM', 0.48, 1387, 'scored', 'A', true, 'api'],
    ['ORD-20261104-0254', 'C002', 'Kolkata', 'standard', ['INCOMPLETE_ADDRESS'], 'MEDIUM', 0.65, 11824, 'needs_review', null, true, 'email'],
  ].map(([id, client, city, commitment, causes, level, p, inr, status, carrier, demo, channel]) => ({ id, client, city, commitment, causes, level, p, inr, status, carrier, demo, channel }));

  /* ---------- Formatting ---------- */
  const inr = (n) => '₹' + new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n);
  const cr = (n) => '₹' + (n / 1e7).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' Cr';
  const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
  const step = (x) => { const t = [0.05, 0.1, 0.2, 0.3, 0.4]; let i = 0; while (i < t.length && x >= t[i]) i++; return i; };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  /* ---------- Prototype clock: fixed IST start, advances in real time ---------- */
  const START = Date.parse(window.LML_NOW || '2026-11-04T10:38:00+05:30');
  const t0 = Date.now();
  const now = () => new Date(START + (Date.now() - t0));
  const ist = (d, withDate) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false, ...(withDate ? { day: '2-digit', month: 'short', year: 'numeric' } : {}) }).format(d);

  /* ---------- Components ---------- */
  const risk = (level, lg) => `<span class="risk risk-${level.toLowerCase()}${lg ? ' risk-lg' : ''}">${I[level.toLowerCase()]}${level}</span>`;
  const cause = (c, unknown) => `<span class="cause${unknown ? ' unknown' : ''}" title="${unknown ? 'Unknown: inputs missing' : ''}">${c}${unknown ? '?' : ''}</span>`;
  const tag = (kind, text) => `<span class="tag tag-${kind}">${text || kind.toUpperCase()}</span>`;
  const prov = (kind, label) => `<span class="prov prov-${kind}">${label || kind}</span>`;

  function heatmap(el) {
    let h = '<div class="h"></div>' + REGIONS.map((r) => `<div class="h" style="text-align:center">${r}</div>`).join('');
    for (const c of Object.keys(HEAT)) {
      h += `<div class="rh"><b>${c}</b><span>${CARRIERS[c]}</span></div>`;
      HEAT[c].forEach((v, i) => {
        const bad = BAD.has(`${c}-${REGIONS[i]}`);
        h += `<div class="heat${bad ? ' bad' : ''}" data-step="${step(v)}">${pct(v)}</div>`;
      });
    }
    const sr = `<div class="sr-only"><table><caption>Clean late rate by carrier and region (measured)</caption><thead><tr><th scope="col">Carrier</th>${REGIONS.map((r) => `<th scope="col">${r}</th>`).join('')}</tr></thead><tbody>${Object.keys(HEAT).map((c) => `<tr><th scope="row">${c} ${CARRIERS[c]}</th>${HEAT[c].map((v, i) => `<td>${pct(v)}${BAD.has(`${c}-${REGIONS[i]}`) ? ', bad lane' : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    el.innerHTML = `${sr}<div class="heatmap" aria-hidden="true">${h}</div>
      <div class="heat-legend" aria-hidden="true">${['<5%', '5–10%', '10–20%', '20–30%', '30–40%', '≥40%'].map((l, i) => `<span style="--c:var(--heat-${i})">${l}</span>`).join('')}</div>`;
  }
  function causeBars(el) {
    const max = 30;
    el.innerHTML = `<div class="bars" role="list">${CAUSES.map(([k, l, v]) => `
      <div class="bar-row${k === 'ROUTE_DEVIATION' ? ' focus' : ''}" role="listitem" aria-label="${l}: ${v.toFixed(2)}% of late deliveries">
        <span class="bar-label">${l}</span><span class="bar-track"><span class="bar-fill" style="width:${(v / max) * 100}%"></span></span><span class="bar-val">${v.toFixed(2)}%</span></div>`).join('')}</div>
      <p class="annot">${tag('measured')} Routing explains <b>9.56%</b> of late deliveries. The four upstream causes above it explain <b>85.38%</b>.</p>`;
  }
  // Countdown to an IST due time, ticking each second, no animation (system.md §6.4)
  function countdowns() {
    document.querySelectorAll('[data-due]').forEach((el) => {
      const due = Date.parse(el.dataset.due);
      const d = due - now().getTime();
      const abs = Math.abs(d), m = Math.floor(abs / 60000), sec = Math.floor((abs % 60000) / 1000);
      const txt = `${m}m ${String(sec).padStart(2, '0')}s`;
      el.dataset.urgency = d < 0 ? 'overdue' : d < 5 * 60000 ? 'soon' : 'ok';
      el.innerHTML = `${I.clock}<span>${d < 0 ? 'Overdue ' + txt : 'Auto-sends in ' + txt}</span>`;
      el.setAttribute('aria-label', `${d < 0 ? 'Overdue by' : 'Auto-sends in'} ${m} minutes, due ${ist(new Date(due))} IST`);
    });
  }
  function skeletonRows(n, cols) {
    return Array.from({ length: n }, () => `<tr>${Array.from({ length: cols }, (_, i) => `<td><span class="skel" style="width:${[70, 90, 55, 40, 80, 60][i % 6]}%"></span></td>`).join('')}</tr>`).join('');
  }
  function stateBlock(kind, opts = {}) {
    if (kind === 'empty') return `<div class="state"><h4>${opts.title}</h4><p>${opts.body || ''}</p>${opts.action || ''}</div>`;
    if (kind === 'error') return `<div class="state" role="alert"><h4>${opts.title || 'Couldn’t load this'}</h4><p>${opts.body || 'The API returned an error. Your data is unchanged.'}</p><p class="code">${opts.code || 'INTERNAL · request_id 7f3c-91ab'}</p><button class="btn btn-sm" onclick="location.search=location.search.replace(/state=error/,'state=success')">${I.refresh}Retry</button></div>`;
    return '';
  }
  // Generic four-state mount for list screens: loading / empty / error / success
  function mount(el, { cols = 6, rows = 5, empty, error, table = true }, render) {
    if (STATE === 'loading') el.innerHTML = table ? `<table class="data"><tbody>${skeletonRows(rows, cols)}</tbody></table>` : '<div class="card-pad stack-sm"><span class="skel" style="width:60%"></span><span class="skel" style="width:90%"></span><span class="skel" style="width:75%"></span></div>';
    else if (STATE === 'empty') el.innerHTML = stateBlock('empty', empty);
    else if (STATE === 'error') el.innerHTML = stateBlock('error', error || {});
    else render(el);
  }
  // react-hot-toast look-alike: toast(msg, 'success'|'error'|'loading'|'degraded'); returns a handle for promise flows
  const TOAST_MS = { success: 3000, error: 6000, degraded: 8000, loading: 0 };
  const TOAST_ICON = { success: '<i class="ph-fill ph-check-circle" aria-hidden="true"></i>', error: '<i class="ph-fill ph-x-circle" aria-hidden="true"></i>', degraded: '<i class="ph-fill ph-warning" aria-hidden="true"></i>', loading: '<span class="toast-spin" aria-hidden="true"></span>' };
  function toast(msg, kind = 'success') {
    let host = document.querySelector('.toaster');
    if (!host) { host = document.createElement('div'); host.className = 'toaster'; document.body.appendChild(host); }
    const t = document.createElement('div');
    t.className = 'toast toast-' + kind; t.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    const set = (m, k) => { t.className = 'toast toast-' + k; t.innerHTML = TOAST_ICON[k] + '<span>' + m + '</span>'; clearTimeout(t._h); if (TOAST_MS[k]) t._h = setTimeout(() => t.remove(), TOAST_MS[k]); };
    set(msg, kind); host.appendChild(t);
    return { update: set, dismiss: () => t.remove() };
  }
  function toastPromise(ms, msgs) { const h = toast(msgs.loading, 'loading'); return new Promise((r) => setTimeout(() => { h.update(msgs.success, 'success'); r(); }, ms)); }
  function dialog(id, open) {
    const d = document.getElementById(id); if (!d) return;
    d.dataset.open = String(open);
    if (open) { d._return = document.activeElement; (d.querySelector('[autofocus]') || d.querySelector('button, textarea, input'))?.focus(); }
    else d._return?.focus();
  }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.scrim[data-open="true"]').forEach((d) => dialog(d.id, false)); });

  /* ---------- Shell ---------- */
  const NAV = [
    ['Control tower', [['s01-dashboard.html', 'Dashboard', 'S-01'], ['s02-orders.html', 'Orders', 'S-02'], ['s03-new-order.html', 'New order', 'S-03']]],
    ['Act', [['s05-review.html', 'Review queue', 'S-05', '23'], ['s06-approvals.html', 'Approvals', 'S-06', '6'], ['s11-inbox.html', 'Simulated inbox', 'S-11']]],
    ['Evidence', [['s07-simulator.html', 'Simulator', 'S-07'], ['s08-clients.html', 'At-risk clients', 'S-08'], ['s09-integrity.html', 'Data integrity', 'S-09'], ['s10-rules.html', 'Rules', 'S-10']]],
  ];
  const USER = { name: stored('actor', 'Priya Raman'), role: stored('role', 'cs_agent'), email: 'priya.raman@lastmilelabs.in' };

  function shell() {
    const body = document.body;
    if (!body.dataset.screen || body.dataset.public === '1') return protoPanel();
    const current = body.dataset.nav || location.pathname.split('/').pop();
    const content = document.getElementById('page');
    const nav = NAV.map(([g, items]) => `<div class="nav-group"><div class="nav-label">${g}</div>${items.map(([href, label, id, count]) =>
      `<a href="${href}" ${href === current ? 'aria-current="page"' : ''}><span>${label}</span>${count ? `<span class="count" aria-label="${count} open">${count}</span>` : ''}</a>`).join('')}</div>`).join('');
    const shellEl = document.createElement('div');
    shellEl.className = 'shell';
    shellEl.innerHTML = `
      <a class="skip" href="#page">Skip to content</a>
      <nav class="nav" aria-label="Primary">
        <a class="brand" href="s01-dashboard.html"><span class="brand-mark">LML</span><span><b>Control Tower</b><small>Last Mile Labs</small></span></a>
        ${nav}
        <div class="nav-foot">${tag('synthetic', 'Synthetic data')}<span class="subtle" style="font-size:11px">Rules v1 active</span></div>
      </nav>
      <div class="main">
        <header class="topbar">
          <span class="crumb">${body.dataset.crumb || ''}</span><span class="spacer"></span>
          <span class="health" data-mode="${degraded === '1' ? 'degraded' : 'ok'}" title="GET /api/health, polled every 30 s"><i></i>${degraded === '1' ? 'LLM degraded' : 'All systems normal'}</span>
          <span class="clock" id="clock" aria-label="Current time IST"></span>
          <div class="role" aria-label="Signed-in user">
            <span style="text-align:right;line-height:16px"><span style="font-size:13px;font-weight:500;display:block">${esc(USER.name)}</span><span class="mono subtle" style="font-size:11px">${USER.role}</span></span>
            <a class="btn btn-sm btn-ghost" href="s14-login.html" title="Sign out">${I.out}<span>Sign out</span></a>
          </div>
        </header>
        <div class="degraded-banner" role="status">${I.alert.replace('<svg', '<svg class="glyph"')}<div><strong>LLM degraded.</strong> Emails are parsed by the rule-based extractor, carriers come from the deterministic fallback and explanations use templates. Risk scores are unaffected: they are always rule-based. <a href="s10-rules.html">What changes</a></div></div>
      </div>`;
    const main = shellEl.querySelector('.main');
    content.classList.add('page');
    main.appendChild(content);
    const foot = document.createElement('footer');
    foot.className = 'footer';
    foot.innerHTML = `${tag('synthetic', 'Synthetic data')}<span>All clients, orders, stock and messages are synthetic. Sending is simulated. Times in IST.</span><span class="spacer" style="flex:1"></span><span class="mono">${body.dataset.screen}</span>`;
    main.appendChild(foot);
    body.prepend(shellEl);
    const tick = () => { const c = document.getElementById('clock'); if (c) c.textContent = ist(now(), true) + ' IST'; countdowns(); };
    tick(); setInterval(tick, 1000);
    const focusable = () => document.querySelectorAll('.table-wrap').forEach((w) => { if (w.scrollWidth > w.clientWidth) { w.tabIndex = 0; w.setAttribute('role', 'region'); w.setAttribute('aria-label', w.querySelector('table')?.getAttribute('aria-label') || 'Scrollable table'); } });
    setTimeout(focusable, 0); addEventListener('resize', focusable);
    protoPanel();
  }

  function protoPanel() {
    const states = (document.body.dataset.states || 'success,loading,empty,error').split(',');
    const variants = (document.body.dataset.variants || '').split(',').filter(Boolean);
    const p = document.createElement('div');
    p.className = 'proto'; p.setAttribute('aria-label', 'Prototype controls (not part of the product)');
    p.innerHTML = `<b>PROTO</b>
      <select aria-label="State">${states.map((x) => `<option ${x === STATE ? 'selected' : ''}>${x}</option>`).join('')}</select>
      ${variants.length ? `<select aria-label="Variant"><option value="">default</option>${variants.map((x) => `<option ${x === VARIANT ? 'selected' : ''}>${x}</option>`).join('')}</select>` : ''}
      <button type="button" data-k="degraded">LLM: ${degraded === '1' ? 'degraded' : 'enabled'}</button>
      <button type="button" data-k="theme">${theme}</button>
      <a href="index.html" style="color:#E9C46A">index</a>`;
    const go = (k, v) => { const q = new URLSearchParams(location.search); q.set(k, v); if (k === 'theme' || k === 'degraded') sessionStorage.setItem('lml-' + k, v); location.search = q.toString(); };
    const [st, va] = p.querySelectorAll('select');
    st.onchange = () => go('state', st.value);
    if (variants.length) va.onchange = () => go('variant', va.value);
    p.querySelector('[data-k="degraded"]').onclick = () => go('degraded', degraded === '1' ? '0' : '1');
    p.querySelector('[data-k="theme"]').onclick = () => go('theme', theme === 'light' ? 'dark' : 'light');
    document.body.appendChild(p);
  }

  window.LML = { P, STATE, VARIANT, I, CARRIERS, REGIONS, HEAT, BAD, CAUSES, CLIENTS, TODAY, USER, inr, cr, pct, step, esc, now, ist,
    risk, cause, tag, prov, heatmap, causeBars, countdowns, skeletonRows, stateBlock, mount, toast, toastPromise, dialog, shell };
  document.addEventListener('DOMContentLoaded', shell);
})();
