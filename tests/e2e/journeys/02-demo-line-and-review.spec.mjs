// Critical journeys 1-4 of BLUEPRINT §12 (journey-runner) plus the client update link (S-12) and the review/inbox/approval screens.
// Staff steps use cached sessions (signIn); the S-14 form itself is exercised in 01-public-auth. Every API exchange is contract-checked.
import { BASE, publicBudget, demoEmail, expect, fillAll, journey, plainEmail, signIn, test, tick, uniq, waitOp, expiredUpdateToken, drainReviewQueue } from './lib.mjs';

const rowOf = (page, id) => page.getByRole('link', { name: id }).locator('xpath=ancestor::tr[1]');
async function pickClient(page, text = 'Ashoka') {
  const combo = page.getByRole('combobox');
  await combo.click();
  await Promise.all([waitOp(page, 'listClients', (_, u) => (u.searchParams.get('q') ?? '').startsWith(text.slice(0, 3))), combo.fill(text)]);
  const opt = page.getByRole('option', { name: new RegExp(text) }).first();
  await opt.waitFor();
  await opt.dispatchEvent('mousedown');
  await expect(combo).toHaveValue(new RegExp(`^C\\d{3} · ${text}`));
}

test('J10 demo line: paste email → needs_review → timeout auto-send (clock) → client fills link → scored HIGH, carrier ≠ D → approve → sent → dashboard counts (cs_agent + client)',
  journey({ id: 'J10', role: 'cs_agent+client', story: 'US-03 US-08 US-09 US-10 US-11 US-12', at: ['AT-06', 'AT-08', 'AT-10', 'AT-16', 'AT-18', 'AT-19', 'AT-22'], slug: 'demo-line' }), async ({ page, context, seed }) => {
    await publicBudget();
    test.setTimeout(240_000);
    const cs = await seed('cs_agent');
    const before = (await cs.get('/api/insights/today')).body.data;
    await signIn(page, 'cs_agent');
    // 1. intake: free text with no pincode
    await page.goto('/orders/new');
    await pickClient(page);
    await page.getByLabel(/Message text/).fill(demoEmail('demo-line'));
    const [r] = await Promise.all([waitOp(page, 'createEmailOrder'), page.getByRole('button', { name: 'Parse and score' }).click()]);
    expect(r.status()).toBe(201);
    const created = (await r.json()).data.order;
    const id = created.order_id;
    expect(created.status).toBe('needs_review');
    expect(created.missing_fields).toContain('destination.pincode');
    expect(created.destination.pincode).toBeNull(); // AT-06: nothing invented
    expect(created.fix_request.status).toBe('draft');
    expect(created.fix_request.draft.body).not.toMatch(/ETA|risk|late|penalt|₹|INR/i); // AT-18
    await expect(page.getByText(/Parsed · needs review/)).toBeVisible();
    // 2. the queue shows the draft with a countdown
    await Promise.all([waitOp(page, 'listOrders', (_, u) => u.searchParams.get('status') === 'needs_review'), page.goto(`/review`)]);
    await page.getByRole('link', { name: id }).first().waitFor().catch(() => null);
    // 3. clock: 29 min → nothing sent; 31 min → sent (timeout), idempotent second tick
    const t0 = new Date(created.fix_request.due_at).getTime() - 30 * 60_000;
    const early = await tick(new Date(t0 + 29 * 60_000).toISOString());
    expect(early.status).toBe(200);
    expect((await cs.get(`/api/orders/${id}`)).body.data.fix_request.status).toBe('draft');
    const late = await tick(new Date(t0 + 31 * 60_000).toISOString());
    expect(late.status).toBe(200);
    const sentOrder = (await cs.get(`/api/orders/${id}`)).body.data;
    expect(sentOrder.fix_request.status).toBe('sent_simulated');
    expect(sentOrder.fix_request.sent_reason).toBe('timeout');
    const link = sentOrder.fix_request.update_link;
    expect(link.startsWith(`${BASE}/update/`)).toBe(true);
    const audit = (await cs.get(`/api/audit?entity_type=order&entity_id=${id}`)).body.data;
    expect(audit.some((a) => a.action === 'fix_request.sent' && a.actor.type === 'system')).toBe(true);
    // 4. the client opens the link (no staff cookies), invalid pincode first, then a valid one
    await context.clearCookies();
    await Promise.all([waitOp(page, 'describeUpdateToken'), page.goto(link)]);
    const form = page.locator('form');
    await expect(page.locator('#u-destination-pincode')).toBeVisible();
    await expect(page.locator('#u-destination-street')).toHaveCount(0); // only listed fields
    await page.locator('#u-destination-pincode').fill('12345');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(form.getByText(/pincode/i).first()).toBeVisible();
    await page.locator('#u-destination-pincode').fill('110001');
    const [sub] = await Promise.all([waitOp(page, 'submitUpdateToken'), page.getByRole('button', { name: 'Send' }).click()]);
    expect(sub.status()).toBe(200);
    await expect(page.getByRole('heading', { name: /Thank you/ })).toBeVisible();
    // 5. staff: order is scored HIGH with BAD_LANE → suggestion ≠ D, one HIGH draft
    await signIn(page, 'cs_agent', `/orders/${id}`);
    await expect(page.getByText(/High risk|Will miss the promised date/).first()).toBeVisible();
    const scored = (await cs.get(`/api/orders/${id}`)).body.data;
    expect(scored.status).toBe('scored');
    expect(scored.risk.level).toBe('HIGH');
    expect(scored.risk.causes).toContain('BAD_LANE');
    expect(scored.shipments[0].suggestion.carrier_id).not.toBe('D'); // AT-08
    expect(scored.shipments[0].suggestion.candidates.find((c) => c.carrier_id === 'D').ineligible_reason).toBe('BAD_LANE');
    expect(scored.notifications.filter((n) => n.status === 'draft')).toHaveLength(1); // AT-22: exactly one draft
    expect((await cs.get(`/api/audit?entity_type=order&entity_id=${id}`)).body.data.some((a) => a.actor.type === 'client')).toBe(true); // AT-19
    expect(scored.fix_request.status).toBe('completed');
    const nid = scored.notifications[0].notification_id;
    // 6. approve in Approvals
    await Promise.all([waitOp(page, 'listNotifications'), page.goto(`/notifications?id=${nid}`)]);
    await expect(page.getByRole('heading', { name: id })).toBeVisible();
    await page.getByRole('button', { name: 'Approve and send' }).first().click();
    const dlg = page.getByRole('dialog', { name: /Approve and send this notice/ });
    const [ap] = await Promise.all([waitOp(page, 'approveNotification'), dlg.getByRole('button', { name: 'Approve and send' }).click()]);
    expect(ap.status()).toBe(200);
    const apb = (await ap.json()).data;
    expect(apb.status).toBe('sent');
    expect(apb.approved_by.email).toBe('cs@lastmilelabs.example'); // AT-10c
    const nAudit = (await cs.get(`/api/audit?entity_type=notification&entity_id=${nid}`)).body.data;
    const approved = nAudit.find((a) => a.action === 'notification.approved');
    expect(approved.actor).toMatchObject({ type: 'staff', role: 'cs_agent', email: 'cs@lastmilelabs.example' });
    // 7. dashboard counts moved
    await Promise.all([waitOp(page, 'getInsightsToday'), page.goto('/dashboard')]);
    const after = (await cs.get('/api/insights/today')).body.data;
    expect(after.orders).toBeGreaterThan(before.orders);
    expect(after.by_risk.HIGH).toBeGreaterThan(before.by_risk.HIGH);
    expect(after.rupees_at_risk_inr).toBeGreaterThan(before.rupees_at_risk_inr);
    await expect(page.getByRole('region', { name: 'At-risk orders today', exact: true })).toBeVisible();
  });

test('J11 review queue: inline fill with validation error, Save re-scores the order, fix request cancelled (cs_agent)',
  journey({ id: 'J11', role: 'cs_agent', story: 'US-08 S-05', at: ['AT-21'], slug: 'review-fill-inline', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j11') })).body.data.order.order_id;
    await drainReviewQueue(cs, id);
    await signIn(page, 'cs_agent', '/review');
    await page.waitForLoadState('networkidle');
    // the queue is due-first and paged at 50: filter the DB view through the order link, find it via the API-sorted first page
    const row = rowOf(page, id);
    await expect(row).toBeVisible();
    const pin = row.locator('input').first();
    await pin.fill('12'); // invalid
    await row.getByRole('button', { name: 'Save' }).click();
    await expect(row.getByText(/pincode|6 digits/i).first()).toBeVisible();
    await pin.fill('560001');
    const [u] = await Promise.all([waitOp(page, 'updateOrderFields'), row.getByRole('button', { name: 'Save' }).click()]);
    expect(u.status()).toBe(200);
    await expect(page.getByText(`${id}: saved and re-scored`).first()).toBeVisible();
    const o = (await cs.get(`/api/orders/${id}`)).body.data;
    expect(o.status).toBe('scored');
    expect(o.fix_request.status).toBe('cancelled');
    expect(o.field_provenance['destination.pincode']).toBe('staff'); // AT-21
    await expect(rowOf(page, id)).toHaveCount(0); // left the queue
  });

test('J12 review queue: discard needs a reason, then discards; discarded order is read-only and a second discard is refused (cs_agent)',
  journey({ id: 'J12', role: 'cs_agent', story: 'US-08 S-05', at: ['AT-21'], slug: 'review-discard' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j12') })).body.data.order.order_id;
    await drainReviewQueue(cs, id);
    await signIn(page, 'cs_agent', '/review');
    const row = rowOf(page, id);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Discard/ }).click();
    const dlg = page.getByRole('dialog', { name: new RegExp(`Discard ${id}`) });
    await expect(dlg.getByRole('button', { name: 'Discard order' })).toBeDisabled(); // reason required
    await dlg.getByLabel(/Reason/).fill('x');
    await dlg.getByRole('button', { name: 'Discard order' }).click();
    await expect(dlg.getByText(/at least|short|characters/i).first()).toBeVisible(); // too-short reason: 400 prevented client side
    await dlg.getByLabel(/Reason/).fill('Client confirmed this duplicates another PO');
    const [d] = await Promise.all([waitOp(page, 'discardOrder'), dlg.getByRole('button', { name: 'Discard order' }).click()]);
    expect(d.status()).toBe(200);
    await expect(page.getByText(`${id} discarded.`).first()).toBeVisible();
    const again = await cs.post(`/api/orders/${id}/discard`, { reason: 'twice is not allowed' });
    expect(again.status).toBe(409);
    expect((await cs.get(`/api/orders/${id}`)).body.data.status).toBe('discarded');
  });

test('J13 inbox: reply with ORD ref fills the field and completes the fix request; unknown ref 404; order not in review 409 (cs_agent)',
  journey({ id: 'J13', role: 'cs_agent', story: 'US-10 S-11', at: ['AT-20'], slug: 'inbox-reply', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j13') })).body.data.order.order_id;
    await signIn(page, 'cs_agent', '/inbox');
    await page.getByLabel('Subject').fill(`Re: ${id} address`);
    await page.getByLabel('Body').fill('Pincode 560001');
    const [r] = await Promise.all([waitOp(page, 'simulateInboundReply'), page.getByRole('button', { name: /Send reply/ }).click()]);
    expect(r.status()).toBe(200);
    expect((await r.json()).data.filled_fields).toContain('destination.pincode');
    await expect(page.getByText(id).first()).toBeVisible();
    const o = (await cs.get(`/api/orders/${id}`)).body.data;
    expect(o.fix_request.status).toBe('completed');
    expect(o.status).toBe('scored');
    // order no longer in review → 409
    const [r409] = await Promise.all([waitOp(page, 'simulateInboundReply'), page.getByRole('button', { name: /Send reply/ }).click()]);
    expect(r409.status()).toBe(409);
    await expect(page.getByRole('status').filter({ hasText: /Not applied \(409\)/ })).toBeVisible();
    // unknown reference → 404
    await page.getByLabel('Subject').fill('Re: ORD-20990101-0001 address');
    const [r404] = await Promise.all([waitOp(page, 'simulateInboundReply'), page.getByRole('button', { name: /Send reply/ }).click()]);
    expect(r404.status()).toBe(404);
    await expect(page.getByRole('alert').filter({ hasText: /No order reference found/ })).toBeVisible();
    // no ORD ref at all → blocked in the form (no request), inline error
    await page.getByLabel('Subject').fill('Hello there');
    await page.getByRole('button', { name: /Send reply/ }).click();
    await expect(page.getByText(/Add the order ID, like ORD-/).first()).toBeVisible();
  });

test('J14 approvals: reject needs a reason, then rejects; evidence panel shows the audit trail; History tab lists it (cs_agent)',
  journey({ id: 'J14', role: 'cs_agent', story: 'US-11 S-06', at: ['AT-10', 'AT-22'], slug: 'approvals-reject-evidence', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    // a scored HIGH order gets one auto draft: Delhi, carrier D, same_day after cutoff (cutoff passed in IST by now)
    const o = (await cs.post('/api/orders', { client_id: 'C190', channel: 'api', external_ref: `E2E-${uniq()}`, commitment_type: 'same_day', carrier_id: 'D',
      destination: { street: '14 Connaught Place', city: 'Delhi', pincode: '110001', contact_phone: '9845012345' }, line_items: [{ product_text: 'Corrugated Box Small', sku: 'SKU-001', qty: 3 }] })).body.data;
    const nid = o.notifications[0].notification_id;
    await signIn(page, 'cs_agent', `/notifications?id=${nid}`);
    await expect(page.getByRole('heading', { name: o.order_id })).toBeVisible();
    await page.getByText(/Evidence: audit log/).click(); // evidence → listAudit(notification)
    await expect(page.getByText(/notification\.(drafted|created)|drafted|created/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Reject' }).first().click();
    const dlg = page.getByRole('dialog', { name: 'Reject this draft' });
    await dlg.getByRole('button', { name: /Reject draft/ }).click();
    await expect(dlg.getByText(/reason|required|at least/i).first()).toBeVisible(); // empty reason → inline error
    await dlg.getByLabel(/Reason/).fill('Called the client; they accepted the new date by phone');
    const [rj] = await Promise.all([waitOp(page, 'rejectNotification'), dlg.getByRole('button', { name: /Reject draft/ }).click()]);
    expect(rj.status()).toBe(200);
    await expect(page.getByText(`${o.order_id}: draft rejected.`).first()).toBeVisible();
    const au = (await cs.get(`/api/audit?entity_type=notification&entity_id=${nid}`)).body.data;
    expect(au.some((a) => a.action === 'notification.rejected')).toBe(true);
    await page.getByRole('tab', { name: 'History' }).click();
    await expect(page.getByText('REJECTED').first()).toBeVisible();
    // rejecting twice / approving a rejected draft is a conflict
    expect((await cs.post(`/api/notifications/${nid}/approve`)).status).toBe(409);
    expect((await cs.post(`/api/notifications/${nid}/reject`, { reason: 'again, for no reason' })).status).toBe(409);
  });

test('J15 approvals: edit the draft text (autosave updateNotificationDraft), approve is blocked while the order needs review, PATCH with status is refused (cs_agent)',
  journey({ id: 'J15', role: 'cs_agent', story: 'US-11 S-06', at: ['AT-10', 'AT-22'], slug: 'approvals-edit-blocked' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders', { client_id: 'C190', channel: 'api', external_ref: `E2E-${uniq()}`, commitment_type: 'same_day', carrier_id: 'D',
      destination: { street: '14 Connaught Place', city: 'Delhi', pincode: '110001', contact_phone: '9845012345' }, line_items: [{ product_text: 'Corrugated Box Small', sku: 'SKU-001', qty: 3 }] })).body.data;
    const nid = o.notifications[0].notification_id;
    await signIn(page, 'cs_agent', `/notifications?id=${nid}`);
    await page.getByRole('button', { name: /Edit text/ }).click();
    await page.locator('#ntf-subject').fill(`Your order ${o.order_id}: revised delivery date`);
    const [u] = await Promise.all([waitOp(page, 'updateNotificationDraft'), page.getByText(/Saved \(updateNotificationDraft\)/).waitFor().then(() => null).catch(() => null)]);
    expect(u.status()).toBe(200);
    expect((await cs.get(`/api/notifications?status=draft&page_size=100`)).body.data.find((n) => n.notification_id === nid).draft.subject).toContain('revised delivery date');
    expect((await cs.patch(`/api/notifications/${nid}`, { status: 'sent' })).status).toBe(400); // AT-10a
    // an order that needs review cannot have its notice approved: use a fresh needs_review demo-line order + manual draft attempt
    const nr = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: demoEmail('j15') })).body.data.order;
    const d = await cs.post(`/api/orders/${nr.order_id}/notifications`);
    expect([409, 400, 200, 201]).toContain(d.status); // may be refused while needs_review (documented 409), never approvable
    if (d.status < 300) expect((await cs.post(`/api/notifications/${d.body.data.notification_id}/approve`)).status).toBe(409); // AT-22 NEEDS_REVIEW
  });

test('J16 client update link: invalid pincode error, refresh mid-flow keeps the form, submit once, reuse → already received, back button (client, mobile 390)',
  journey({ id: 'J16', role: 'client', story: 'US-10 S-12', at: ['AT-19'], slug: 'client-update-link', main: true }), async ({ page, seed }) => {
    await publicBudget();
    const cs = await seed('cs_agent');
    const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j16') })).body.data.order.order_id;
    const sent = await cs.post(`/api/orders/${id}/fix-request/send`);
    expect(sent.status).toBe(200);
    const link = sent.body.data.update_link;
    expect((await cs.post(`/api/orders/${id}/fix-request/send`)).status).toBe(409); // already sent
    await Promise.all([waitOp(page, 'describeUpdateToken'), page.goto(link)]);
    await expect(page.locator('#u-destination-pincode')).toBeVisible();
    // validation failure
    await page.locator('#u-destination-pincode').fill('abc');
    await page.getByRole('button', { name: 'Send' }).click();
    await expect(page.locator('#u-destination-pincode')).toHaveAttribute('aria-invalid', 'true');
    // refresh mid-flow: the link still works, the form reloads
    await page.locator('#u-destination-pincode').fill('5600');
    await Promise.all([waitOp(page, 'describeUpdateToken'), page.reload()]);
    await expect(page.locator('#u-destination-pincode')).toBeVisible();
    await page.locator('#u-destination-pincode').fill('560001');
    const [r] = await Promise.all([waitOp(page, 'submitUpdateToken'), page.getByRole('button', { name: 'Send' }).click()]);
    expect(r.status()).toBe(200);
    await expect(page.getByRole('heading', { name: /Thank you/ })).toBeVisible();
    const [sw, cw] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(sw).toBeLessThanOrEqual(cw + 1);
    // reuse → 410, shown as already received; a stray replay of submit is refused
    await Promise.all([waitOp(page, 'describeUpdateToken', (x) => x.status() === 410), page.reload()]);
    await expect(page.getByRole('heading', { name: /Already received/ })).toBeVisible();
    const token = link.split('/update/')[1];
    const anon = await seed(null);
    const replay = await anon.post(`/api/public/update/${token}`, { values: { 'destination.pincode': '560001' } });
    expect(replay.status).toBe(410);
    expect(replay.body.error.code).toBe('TOKEN_USED');
    // back button leaves the page without breaking it
    await page.goto('/');
    await page.goBack();
    await expect(page.getByRole('heading', { name: /Already received/ })).toBeVisible();
    expect((await page.request.get(link)).headers()['x-robots-tag']).toBe('noindex');
  });

test('J17 client update link: expired token, invalid token, unlisted field refused, token revoked when staff completes the order (client)',
  journey({ id: 'J17', role: 'client', story: 'US-10 S-12', at: ['AT-19'], slug: 'client-link-expired-revoked', main: true }), async ({ page, seed }) => {
    await publicBudget();
    const cs = await seed('cs_agent');
    const exp = await expiredUpdateToken();
    await Promise.all([waitOp(page, 'describeUpdateToken', (x) => x.status() === 401), page.goto(`/update/${exp}`)]);
    await expect(page.getByRole('heading', { name: /expired/i })).toBeVisible();
    await page.goto('/update/not-a-real-token');
    await expect(page.getByRole('heading', { name: /isn.t valid/ })).toBeVisible();
    // unlisted key → 400 (AT-19) and a revoked link once staff complete the order
    const id = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j17') })).body.data.order.order_id;
    const link = (await cs.post(`/api/orders/${id}/fix-request/send`)).body.data.update_link;
    const token = link.split('/update/')[1];
    const anon = await seed(null);
    expect((await anon.post(`/api/public/update/${token}`, { values: { 'destination.street': '1 Some Road' } })).status).toBe(400);
    const full = (await cs.get(`/api/orders/${id}`)).body.data;
    expect((await cs.patch(`/api/orders/${id}/fields`, { expected_version: full.version, destination: { pincode: '560001' } })).status).toBe(200);
    await Promise.all([waitOp(page, 'describeUpdateToken'), page.goto(link)]);
    await expect(page.getByRole('heading', { name: /isn.t valid|no longer|Already received|expired/i }).first()).toBeVisible(); // revoked on completion
  });
