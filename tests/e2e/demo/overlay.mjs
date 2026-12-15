// On-screen narration for the recorded walkthrough: a lower-third caption (bottom-left), a title card and an end card.
// Injected with addInitScript so it survives navigations (state lives in sessionStorage). Lives in a shadow root on <html>,
// outside React's tree, so hydration never touches it. Colours and type follow apps/web/app/tokens.css (light theme).
export const OVERLAY_SCRIPT = `(() => {
  if (window.__demo || window.top !== window) return;
  const KEY = '__demo_state';
  const load = () => { try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; } };
  const save = (s) => { try { sessionStorage.setItem(KEY, JSON.stringify(s)); } catch {} };
  const TITLE = '<div class="eyebrow">Last Mile Labs</div><h1>Delivery Risk Control Tower</h1><p class="sub">From a client email to an approved delay notice, before the shipment leaves the warehouse.</p><p class="note">A recorded walkthrough on the real running stack. All data is synthetic.</p>';
  let state = load() || { card: TITLE, cap: null };
  const host = document.createElement('div');
  host.setAttribute('data-demo-overlay', '');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = \`<style>
    :host { font-family: 'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif; }
    .cap { position: fixed; left: 28px; bottom: 28px; max-width: 540px; box-sizing: border-box; padding: 14px 18px 15px 18px;
      background: #FCFBF8; color: #16181D; border: 1px solid #DCD6CA; border-left: 4px solid #2343B8; border-radius: 6px;
      box-shadow: 0 16px 40px rgba(22,24,29,0.22), 0 0 0 1px #DCD6CA; opacity: 0; transform: translateY(8px);
      transition: opacity .25s cubic-bezier(0.2,0,0,1), transform .25s cubic-bezier(0.2,0,0,1); }
    .cap.on { opacity: 1; transform: none; }
    .cap .k { font: 600 11px/16px 'IBM Plex Mono', ui-monospace, Menlo, monospace; letter-spacing: .06em; text-transform: uppercase; color: #2343B8; margin-bottom: 4px; }
    .cap .t { font-size: 17px; line-height: 25px; font-weight: 500; }
    .card { position: fixed; inset: 0; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; padding: 0 160px;
      background: #F4F1EA; color: #16181D; opacity: 0; transition: opacity .5s cubic-bezier(0.2,0,0,1); }
    .card.on { opacity: 1; }
    .eyebrow { font: 600 13px/16px 'IBM Plex Mono', ui-monospace, Menlo, monospace; letter-spacing: .08em; text-transform: uppercase; color: #2343B8; margin-bottom: 20px; }
    h1 { font: 400 64px/68px Newsreader, 'Iowan Old Style', Georgia, serif; letter-spacing: -0.02em; margin: 0 0 22px; max-width: 980px; }
    .sub { font-size: 24px; line-height: 34px; color: #4D525A; margin: 0 0 28px; max-width: 880px; }
    .note { font: 500 14px/20px 'IBM Plex Mono', ui-monospace, Menlo, monospace; color: #5F636B; margin: 0; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px 56px; margin: 8px 0 30px; }
    .stat .n { font: 400 52px/56px Newsreader, Georgia, serif; letter-spacing: -0.02em; }
    .stat .l { font-size: 15px; line-height: 22px; color: #4D525A; max-width: 300px; margin-top: 2px; }
    .stat.hi .n { color: #A8350B; } .stat.ok .n { color: #0A6248; }
    .tag { display: inline-block; font: 600 11px/16px 'IBM Plex Mono', ui-monospace, Menlo, monospace; letter-spacing: .06em; text-transform: uppercase;
      padding: 1px 8px; border-radius: 2px; background: #ECE8DF; color: #4D525A; margin-left: 10px; vertical-align: middle; }
  </style><div class="card"></div><div class="cap"><div class="k"></div><div class="t"></div></div>\`;
  const card = root.querySelector('.card'), cap = root.querySelector('.cap');
  const render = () => {
    card.innerHTML = state.card || '';
    card.classList.toggle('on', !!state.card);
    if (state.cap) { cap.querySelector('.k').textContent = state.cap.k; cap.querySelector('.t').textContent = state.cap.t; }
    cap.classList.toggle('on', !!state.cap && !state.card);
  };
  // Init scripts run before <html> exists: attach as soon as it does (and again whenever React drops the host).
  const mount = () => { const el = document.documentElement; if (!el) return; if (!host.isConnected) el.appendChild(host); render(); };
  window.__demo = {
    caption(k, t) { state = { ...state, cap: k ? { k, t } : null }; save(state); render(); },
    showCard(html) { state = { ...state, card: html }; save(state); render(); },
    hideCard() { state = { ...state, card: null }; save(state); render(); },
  };
  save(state);
  mount();
  document.addEventListener('DOMContentLoaded', mount);
  // React owns <html> and drops foreign children while hydrating, so re-attach whenever the host is detached.
  new MutationObserver(() => { if (!host.isConnected) mount(); }).observe(document, { childList: true, subtree: true });
  setInterval(() => { if (!host.isConnected) mount(); }, 250);
})();`;
