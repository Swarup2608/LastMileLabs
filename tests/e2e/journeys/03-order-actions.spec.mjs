// S-04 order-detail actions (the Stage 8 gaps: setShipmentCarrier, rerunOrder, discardOrder, createNotificationDraft,
// updateNotificationDraft), conflicts (real 409), and the order list / new-order / dashboard state journeys.
import { expect, publicBudget, fillAll, journey, plainEmail, signIn, structured, test, uniq, waitOp } from './lib.mjs';

const mkStructured = (cs, over) => cs.post('/api/orders', structured(over)).then((r) => { expect(r.status, JSON.stringify(r.body)).toBe(201); return r.body.data; });

test('J20 order detail: change carrier needs an override reason for a bad lane, then Apply suggestion removes BAD_LANE, audit shows the changes (cs_agent)',
  journey({ id: 'J20', role: 'cs_agent', story: 'US-05 S-04', at: ['AT-08'], slug: 'order-set-carrier', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = await mkStructured(cs, { carrier_id: 'A' }); // Delhi (North) + carrier A: no bad lane
    expect(o.risk.causes).not.toContain('BAD_LANE');
    await signIn(page, 'cs_agent', `/orders/${o.order_id}`);
    await expect(page.getByRole('heading', { name: o.order_id, level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Change carrier' }).first().click();
    const dlg = page.getByRole('dialog', { name: /Change carrier for/ });
    await dlg.getByLabel('Carrier').selectOption('D'); // D is the bad lane for North
    await expect(dlg.getByLabel(/Override reason/)).toBeVisible(); // a bad-lane pick asks for a reason
    await dlg.getByRole('button', { name: /Save and re-score/ }).click(); // no reason yet
    await expect(dlg.getByText(/reason|at least|required/i).first()).toBeVisible();
    await dlg.getByLabel(/Override reason/).fill('Client insists on carrier D for this consignment');
    const [r] = await Promise.all([waitOp(page, 'setShipmentCarrier'), dlg.getByRole('button', { name: /Save and re-score/ }).click()]);
    expect(r.status()).toBe(200);
    const after = (await r.json()).data;
    expect(after.shipments[0].carrier_id).toBe('D');
    expect(after.shipments[0].carrier_source).toBe('staff');
    expect(after.risk.causes).toContain('BAD_LANE');
    await expect(page.getByText(/Carrier D applied to/).first()).toBeVisible();
    await expect(page.getByText('changed by staff').first()).toBeVisible();
    // SWITCH_CARRIER action appears with the one-click suggestion
    const apply = page.getByRole('button', { name: /Apply suggestion to/ });
    await expect(apply).toBeVisible();
    const [r2] = await Promise.all([waitOp(page, 'setShipmentCarrier'), apply.click()]);
    expect(r2.status()).toBe(200);
    const fixed = (await r2.json()).data;
    expect(fixed.shipments[0].carrier_id).not.toBe('D');
    expect(fixed.risk.causes).not.toContain('BAD_LANE'); // AT-08: absent after applying
    expect(fixed.version).toBeGreaterThan(after.version);
    // stale expected_version through the API is a 409, a bad-lane pick without a reason is a 400
    const sid = fixed.shipments[0].shipment_id;
    expect((await cs.post(`/api/orders/${o.order_id}/shipments/${sid}/carrier`, { carrier_id: 'E', expected_version: 0 })).status).toBe(409);
    const nr = await cs.post(`/api/orders/${o.order_id}/shipments/${sid}/carrier`, { carrier_id: 'D', expected_version: fixed.version });
    expect(nr.status).toBe(400);
    await expect(page.getByText(/carrier|shipment/i).first()).toBeVisible();
    const au = (await cs.get(`/api/audit?entity_type=order&entity_id=${o.order_id}`)).body.data;
    expect(au.filter((a) => /carrier/i.test(a.action)).length).toBeGreaterThanOrEqual(2);
  });

test('J21 order detail: Rerun pipeline re-scores, writes audit, and is refused on a discarded order (cs_agent)',
  journey({ id: 'J21', role: 'cs_agent', story: 'US-06 S-04', at: ['AT-26'], slug: 'order-rerun' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = await mkStructured(cs, {});
    await signIn(page, 'cs_agent', `/orders/${o.order_id}`);
    const [r] = await Promise.all([waitOp(page, 'rerunOrder'), page.getByRole('button', { name: 'Rerun pipeline' }).click()]);
    expect(r.status()).toBe(200);
    const body = (await r.json()).data;
    expect(body.order_id).toBe(o.order_id);
    expect(body.risk.level).toBe(o.risk.level);
    await expect(page.getByText(`Pipeline rerun: ${o.order_id}`).first()).toBeVisible();
    const au = (await cs.get(`/api/audit?entity_type=order&entity_id=${o.order_id}`)).body.data;
    expect(au.some((a) => /rerun/i.test(a.action))).toBe(true);
    await expect(page.getByRole('button', { name: 'Rerun pipeline' })).toBeEnabled();
    expect((await cs.post(`/api/orders/${o.order_id}/rerun`, { stray: 1 })).status).toBe(400); // stray body
    // discarded orders cannot be rerun
    expect((await cs.post(`/api/orders/${o.order_id}/discard`, { reason: 'Rerun check, discarding the test order' })).status).toBe(200);
    expect((await cs.post(`/api/orders/${o.order_id}/rerun`)).status).toBe(409);
    expect((await cs.post('/api/orders/ORD-20991231-9999/rerun')).status).toBe(404);
  });

test('J22 order detail: Discard asks for a reason, discards, fix-request link is revoked, controls go read-only, second discard 409 (cs_agent)',
  journey({ id: 'J22', role: 'cs_agent', story: 'US-08 S-04', at: ['AT-21'], slug: 'order-discard', main: true }), async ({ page, seed }) => {
    await publicBudget();
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j22') })).body.data.order;
    const link = (await cs.post(`/api/orders/${o.order_id}/fix-request/send`)).body.data.update_link;
    await signIn(page, 'cs_agent', `/orders/${o.order_id}`);
    await page.getByRole('button', { name: 'Discard order' }).first().click();
    const dlg = page.getByRole('dialog', { name: new RegExp(`Discard ${o.order_id}`) });
    await expect(dlg.getByRole('button', { name: 'Discard order' })).toBeDisabled();
    await dlg.getByLabel(/Reason/).fill('no');
    await dlg.getByRole('button', { name: 'Discard order' }).click();
    await expect(dlg.getByText(/at least|characters|short/i).first()).toBeVisible();
    await dlg.getByRole('button', { name: 'Keep order' }).click(); // cancel path leaves the order untouched
    expect((await cs.get(`/api/orders/${o.order_id}`)).body.data.status).toBe('needs_review');
    await page.getByRole('button', { name: 'Discard order' }).first().click();
    await dlg.getByLabel(/Reason/).fill('Client confirmed this is a duplicate PO');
    const [d] = await Promise.all([waitOp(page, 'discardOrder'), dlg.getByRole('button', { name: 'Discard order' }).click()]);
    expect(d.status()).toBe(200);
    await expect(page.getByText(`${o.order_id} discarded.`).first()).toBeVisible();
    await expect(page.getByText(/Discarded: this order is no longer processed/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Rerun pipeline' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Discard order' }).first()).toBeDisabled();
    expect((await cs.post(`/api/orders/${o.order_id}/discard`, { reason: 'discard it a second time' })).status).toBe(409);
    expect((await cs.post(`/api/orders/${o.order_id}/discard`, { reason: '' })).status).toBe(400);
    await page.goto(link); // the update link was revoked by the discard
    await expect(page.getByRole('heading', { name: /isn.t valid/ })).toBeVisible();
  });

test('J23 order detail: Draft a delay notice for a MEDIUM order, review it in Approvals, edit text (autosave), second draft refused (cs_agent)',
  journey({ id: 'J23', role: 'cs_agent', story: 'US-11 S-04 S-06', at: ['AT-22', 'AT-10'], slug: 'order-draft-notice-edit' }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = await mkStructured(cs, {}); // carrier D + Delhi = BAD_LANE only → MEDIUM → no auto draft (AT-22)
    expect(o.risk.level).toBe('MEDIUM');
    expect(o.notifications ?? []).toHaveLength(0);
    await signIn(page, 'cs_agent', `/orders/${o.order_id}`);
    const [r] = await Promise.all([waitOp(page, 'createNotificationDraft'), page.getByRole('button', { name: 'Draft a delay notice' }).click()]);
    expect(r.status()).toBe(201);
    const nid = (await r.json()).data.notification_id;
    await expect(page.getByText(`Delay notice drafted for ${o.order_id}`).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'Draft a delay notice' })).toHaveCount(0); // one open draft per order
    expect((await cs.post(`/api/orders/${o.order_id}/notifications`)).status).toBe(409);
    await Promise.all([waitOp(page, 'listNotifications'), page.getByRole('link', { name: 'Review in Approvals' }).click()]);
    await expect(page.getByRole('heading', { name: o.order_id })).toBeVisible();
    await page.getByRole('button', { name: /Edit text/ }).click();
    const sub = `Revised delivery plan for ${o.order_id}`;
    const [u] = await Promise.all([waitOp(page, 'updateNotificationDraft'), page.locator('#ntf-subject').fill(sub)]);
    expect(u.status()).toBe(200);
    await expect(page.getByText(/Saved \(updateNotificationDraft\)/)).toBeVisible();
    expect((await cs.get('/api/notifications?status=draft&page_size=100')).body.data.find((n) => n.notification_id === nid).draft.subject).toBe(sub);
  });

test('J24 stale order: a real 409 from a concurrent edit shows the reload prompt; after Reload the save succeeds (cs_agent)',
  journey({ id: 'J24', role: 'cs_agent', story: 'US-08 S-04', at: ['AT-21'], slug: 'order-stale-409', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = (await cs.post('/api/orders/email', { client_id: 'C190', raw_text: plainEmail('j24') })).body.data.order;
    await signIn(page, 'cs_agent', `/orders/${o.order_id}`);
    const form = page.getByRole('form', { name: 'Fill the missing fields' });
    await expect(form).toBeVisible();
    // someone else edits the order meanwhile (version bump, still needs_review)
    expect((await cs.patch(`/api/orders/${o.order_id}/fields`, { expected_version: o.version, commitment_type: 'standard' })).status).toBe(200);
    await fillAll(form);
    const [r] = await Promise.all([waitOp(page, 'updateOrderFields'), form.getByRole('button', { name: /Save/ }).click()]);
    expect(r.status()).toBe(409);
    await expect(page.getByRole('alert').filter({ hasText: /changed while you were looking/ })).toBeVisible();
    await page.getByRole('button', { name: 'Reload order' }).first().click();
    await expect(page.getByRole('alert').filter({ hasText: /changed while you were looking/ })).toHaveCount(0);
    await fillAll(form);
    const [r2] = await Promise.all([waitOp(page, 'updateOrderFields'), form.getByRole('button', { name: /Save/ }).click()]);
    expect(r2.status()).toBe(200);
    await expect(page.getByText(/Saved and re-scored/).first()).toBeVisible();
  });

test('J25 order detail: unknown order → not-found state, refresh keeps a real order, back button returns to the list (cs_agent)',
  journey({ id: 'J25', role: 'cs_agent', story: 'US-07 S-04', at: ['AT-09'], slug: 'order-404-refresh-back', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const o = await mkStructured(cs, {});
    await signIn(page, 'cs_agent', '/orders?q=' + o.order_id);
    const link = page.getByRole('link', { name: o.order_id });
    await expect(link).toBeVisible();
    await link.click();
    await expect(page).toHaveURL(new RegExp(`/orders/${o.order_id}`));
    await Promise.all([waitOp(page, 'getOrder'), page.reload()]); // refresh mid-flow
    await expect(page.getByRole('heading', { name: o.order_id, level: 1 })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/orders\\?q=${o.order_id}`)); // list filter restored from the URL
    await expect(page.getByRole('link', { name: o.order_id })).toBeVisible();
    await page.goto('/orders/ORD-20991231-9999');
    await expect(page.getByText('Order not found')).toBeVisible();
    await page.getByRole('link', { name: 'Back to orders' }).click();
    await expect(page).toHaveURL(/\/orders$/);
    // LLM-degraded banner (AT-09) is visible on the order screen
    await page.goto(`/orders/${o.order_id}`);
    await expect(page.getByRole('status').filter({ hasText: /LLM degraded/i }).first()).toBeVisible();
    expect(o.shipments[0].assessment.explanation.mode).toMatch(/fallback|disabled/);
  });

test('J26 orders list: search, empty result, URL-synced filters, paging, refresh keeps the query (cs_agent)',
  journey({ id: 'J26', role: 'cs_agent', story: 'US-12 S-02', at: [], slug: 'orders-list-search', main: true }), async ({ page, calls }) => {
    await signIn(page, 'cs_agent', '/orders');
    const box = page.getByPlaceholder('Search order ID, client or city');
    await box.fill('zzzz-no-such-order');
    await expect(page.getByText(/No orders match|no orders|Nothing/i).first()).toBeVisible();
    await expect(page.getByRole('link', { name: /^ORD-/ })).toHaveCount(0);
    await box.fill('Bengal');
    await expect(page).toHaveURL(/q=Bengal/);
    await expect.poll(() => calls.some((c) => c.op === 'listOrders' && /q=Bengal/.test(c.path) && c.status === 200), { timeout: 30_000 }).toBe(true);
    await page.reload();
    await expect(box).toHaveValue('Bengal'); // refresh mid-flow
    await box.fill('');
    await page.locator('#st').selectOption('needs_review');
    await expect(page).toHaveURL(/status=needs_review/);
    await expect(page.getByRole('link', { name: /^ORD-/ }).first()).toBeVisible();
    await page.goBack();
    await expect(page).not.toHaveURL(/status=needs_review/);
  });

test('J27 new order, free text: required-field errors, slow network keeps the button busy, network failure keeps the text, success (cs_agent)',
  journey({ id: 'J27', role: 'cs_agent', story: 'US-03 S-03', at: ['AT-06', 'AT-07'], slug: 'new-order-free-text-states', main: true }), async ({ page }) => {
    await signIn(page, 'cs_agent', '/orders/new');
    await page.getByRole('button', { name: 'Parse and score' }).click(); // nothing filled
    await expect(page.getByText(/Choose a client|client is required|Pick a client|required/i).first()).toBeVisible();
    const combo = page.getByRole('combobox');
    await combo.click();
    await Promise.all([waitOp(page, 'listClients'), combo.fill('Ashoka')]);
    const opt = page.getByRole('option', { name: /Ashoka/ }).first();
    await opt.waitFor();
    await opt.dispatchEvent('mousedown');
    await page.getByRole('button', { name: 'Parse and score' }).click(); // client but no text
    await expect(page.locator('#raw-err')).toBeVisible();
    const text = plainEmail('j27');
    await page.getByLabel(/Message text/).fill(text);
    // network failure first: the text must be kept and an alert shown
    await page.route('**/api/orders/email', (rt) => rt.abort('connectionrefused'));
    await page.getByRole('button', { name: 'Parse and score' }).click();
    await expect(page.getByRole('alert').filter({ hasText: /wasn.t saved|could not be reached|Order not saved/i }).first()).toBeVisible();
    await expect(page.getByLabel(/Message text/)).toHaveValue(text);
    await page.unroute('**/api/orders/email');
    // slow network: 3 s delay, the button is busy and disabled (no double submit)
    let hits = 0;
    await page.route('**/api/orders/email', async (rt) => { hits += 1; await new Promise((r) => setTimeout(r, 3000)); await rt.continue(); });
    await page.getByRole('button', { name: 'Parse and score' }).click();
    const busy = page.getByRole('button', { name: /Parsing/ });
    await expect(busy).toBeVisible();
    await expect(busy).toBeDisabled();
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    await expect(page.getByText(/Parsed · needs review/)).toBeVisible({ timeout: 30_000 });
    expect(hits).toBe(1);
    await expect(page.getByRole('link', { name: 'Open order and fill the missing fields' })).toHaveAttribute('href', /^\/orders\/ORD-/);
  });

test('J28 new order, structured: pincode validation, scored order, duplicate external_ref → "already received" (cs_agent)',
  journey({ id: 'J28', role: 'cs_agent', story: 'US-02 S-03', at: ['AT-05', 'AT-25'], slug: 'new-order-structured-duplicate' }), async ({ page, seed }) => {
    const ref = `E2E-${uniq()}`;
    await signIn(page, 'cs_agent', '/orders/new');
    await page.getByRole('tab', { name: /Structured/ }).click();
    const fill = async (pin) => {
      await page.locator('select').filter({ hasText: 'Choose a client' }).selectOption({ index: 1 });
      await page.getByLabel('External reference').fill(ref);
      await page.locator('#s-city').selectOption('Hyderabad');
      await page.getByLabel('Street address').fill('12 Banjara Hills Road');
      await page.locator('#s-pincode').fill(pin);
      await page.locator('select').filter({ hasText: 'Choose a product' }).first().selectOption({ index: 1 });
      await page.getByLabel('Quantity, line 1').fill('3');
    };
    await fill('12');
    await page.getByRole('button', { name: 'Create and score' }).click();
    await expect(page.locator('#s-pincode-err')).toBeVisible();
    await page.locator('#s-pincode').fill('500034');
    const [r] = await Promise.all([waitOp(page, 'createOrder'), page.getByRole('button', { name: 'Create and score' }).click()]);
    expect(r.status()).toBe(201);
    const first = (await r.json()).data;
    expect(first.status).toMatch(/scored|needs_review/);
    // same client + external_ref again → 200 duplicate, no second order
    await page.goto('/orders/new');
    await page.getByRole('tab', { name: /Structured/ }).click();
    const client = first.client.client_id;
    await page.locator('select').filter({ hasText: 'Choose a client' }).selectOption(client);
    await page.getByLabel('External reference').fill(ref);
    await page.locator('#s-city').selectOption('Hyderabad');
    await page.getByLabel('Street address').fill('12 Banjara Hills Road');
    await page.locator('#s-pincode').fill('500034');
    await page.locator('select').filter({ hasText: 'Choose a product' }).first().selectOption({ index: 1 });
    await page.getByLabel('Quantity, line 1').fill('3');
    const [d] = await Promise.all([waitOp(page, 'createOrder'), page.getByRole('button', { name: 'Create and score' }).click()]);
    expect(d.status()).toBe(200);
    const db = await d.json();
    expect(db.meta.duplicate).toBe(true);
    expect(db.data.order_id).toBe(first.order_id);
    await expect(page.getByText(/already received|duplicate/i).first()).toBeVisible();
  });

test('J29 dashboard states: KPIs match the API, empty at-risk list, slow network skeleton, LLM-degraded banner (cs_agent)',
  journey({ id: 'J29', role: 'cs_agent', story: 'US-12 S-01', at: ['AT-24', 'AT-09'], slug: 'dashboard-states', main: true }), async ({ page, seed }) => {
    const cs = await seed('cs_agent');
    const today = (await cs.get('/api/insights/today')).body.data;
    expect(today.demo_batch.count).toBe(270); // AT-24
    // slow: delay the at-risk list, the skeleton (aria-busy) must show before the rows
    await page.route('**/api/orders?*scope=today*', async (rt) => { await new Promise((r) => setTimeout(r, 2500)); await rt.continue(); });
    await signIn(page, 'cs_agent');
    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'At-risk orders today', exact: true }).getByRole('link', { name: /^ORD-/ }).first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/Demo data/).first()).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: /LLM/ }).first()).toBeVisible();
    await expect(page.getByText(String(today.needs_review)).first()).toBeVisible();
    // empty at-risk list
    await page.unroute('**/api/orders?*scope=today*');
    await page.route('**/api/orders?*scope=today*', (rt) => rt.fulfill({ status: 200, contentType: 'application/json', headers: { 'x-forced': '1' }, body: JSON.stringify({ data: [], meta: { page: 1, page_size: 25, total: 0, request_id: 'x', rules_version: 'v1' } }) }));
    await page.reload();
    await expect(page.getByText(/No at-risk orders today/i)).toBeVisible();
  });
