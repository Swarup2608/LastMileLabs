// Runs last (file name order): activating rules v2 re-scores every open order, which would change data other journeys read.
import { BASE, expect, journey, signIn, structured, test, uniq, waitOp } from './lib.mjs';

test('J40 rules lifecycle: cs_agent 403, admin creates v2 (duplicate 409, "25:30" 400), activates (202), open orders re-scored with v2, one active; UI read-only (admin)',
  journey({ id: 'J40', role: 'admin+cs_agent', story: 'US-16 S-10', at: ['AT-26', 'AT-32'], slug: 'rules-v2-activate' }), async ({ page, seed }) => {
    test.setTimeout(240_000);
    const admin = await seed('admin');
    const cs = await seed('cs_agent');
    const open = (await cs.post('/api/orders', structured({}))).body.data; // an open live order that must be re-scored
    const rules = (await admin.get('/api/rules')).body.data;
    expect(rules.filter((r) => r.active)).toHaveLength(1);
    const cur = rules.find((r) => r.active);
    const input = Object.fromEntries(Object.entries(cur).filter(([k]) => !['active', 'created_at', 'activated_at', 'created_by', 'recompute_status'].includes(k)));
    const nv = `v${Math.max(...rules.map((r) => Number(r.version.slice(1)))) + 1}`; // next free version, so the journey can be re-run
    input.version = nv;
    input.notes = `e2e rules ${uniq()}: same values, new version`;
    expect((await cs.post('/api/rules', input)).status).toBe(403);
    expect((await admin.post('/api/rules', { ...input, fix_request_daily_deadline: '25:30' })).status).toBe(400);
    const made = await admin.post('/api/rules', input);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    expect((await admin.post('/api/rules', input)).status).toBe(409);
    expect((await cs.post(`/api/rules/${nv}/activate`)).status).toBe(403);
    expect((await admin.post('/api/rules/v99/activate')).status).toBe(404);
    const act = await admin.post(`/api/rules/${nv}/activate`);
    expect(act.status).toBe(202);
    await expect.poll(async () => (await admin.get('/api/rules')).body.data.find((r) => r.version === nv)?.recompute_status, { timeout: 90_000, intervals: [1000] }).toBe('done');
    const after = (await admin.get('/api/rules')).body.data;
    expect(after.filter((r) => r.active).map((r) => r.version)).toEqual([nv]); // exactly one active
    expect((await cs.get(`/api/orders/${open.order_id}`)).body.data.risk.rules_version).toBe(nv);
    // UI: read-only rules screen shows v2 active and no activate control (D-17)
    await signIn(page, 'admin', '/rules');
    await expect(page.getByText('cutoff_hour')).toBeVisible();
    await expect(page.getByText(nv, { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /^Activate/ })).toHaveCount(0);
  });

test('J41 security from the browser: NoSQL operator in a body → 400, wrong/missing credentials → 401, public update route is rate limited → 429 (anonymous)',
  journey({ id: 'J41', role: 'anonymous', story: 'ALL', at: ['AT-28'], slug: 'security-probes' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const anon = await seed(null);
    const bad = await cs.post('/api/orders/email', { client_id: { $ne: null }, raw_text: 'x' });
    expect(bad.status).toBe(400);
    expect((await cs.get('/api/orders?client_id[$ne]=x')).status).toBe(400);
    expect((await anon.get('/api/orders')).status).toBe(401);
    expect((await anon.post('/api/orders', structured({}), { Authorization: 'Bearer not-the-token' })).status).toBe(401);
    // the UI renders a 429 on the public form as an error state rather than a blank page
    let got429 = 0;
    for (let i = 0; i < 40 && !got429; i++) if ((await anon.get(`/api/public/update/probe-${i}`)).status === 429) got429 = i + 1;
    expect(got429, 'public update limiter (20 req/min/IP)').toBeGreaterThan(0);
    await page.goto('/update/probe-ui');
    await expect(page.getByRole('heading').first()).toBeVisible(); // some designed end state, not a crash
    expect(BASE).toBeTruthy();
  });
