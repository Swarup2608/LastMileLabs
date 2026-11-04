// Deterministic client-facing templates. The fix request carries ONLY the missing-field request and the
// update link: no ETA, risk or commercial content (D-04, AT-18). Never LLM-generated.
import type { Cause } from '../constants';
import { formatDate } from '../format';
import { missingFieldLabel } from './address';
import { CAUSE_LABEL } from './actions';

export const UPDATE_LINK_PLACEHOLDER = '[a secure link is added here when this request is sent]';

export function fixRequestDraft(orderId: string, missing: string[], ttlHours: number, updateLink: string | null = null) {
  const items = missing.map((p) => `- ${missingFieldLabel(p)}`).join('\n');
  const body = [
    'Hello,',
    '',
    `We need a little more information before we can dispatch order ${orderId}. Please provide:`,
    items,
    '',
    `You can fill these in securely here: ${updateLink ?? UPDATE_LINK_PLACEHOLDER}`,
    `The link can be used once and expires in ${ttlHours} hours. You can also reply to this email with the ${missing.length === 1 ? 'item' : 'items'} above.`,
    '',
    'Thank you,',
    'Last Mile Labs Customer Success',
  ].join('\n');
  return { subject: `Missing delivery information for order ${orderId}`, body };
}

export interface NotificationFacts {
  order_id: string;
  client_name: string;
  causes: Cause[];
  promised_date: string | null;
  eta_date: string | null;
}

export function delayNotificationTemplate(f: NotificationFacts) {
  const reasons = f.causes.map((c) => CAUSE_LABEL[c]).join('; ');
  const dateLine =
    f.promised_date && f.eta_date && f.eta_date > f.promised_date
      ? `We promised delivery by ${formatDate(f.promised_date)}; our current estimate is ${formatDate(f.eta_date)}.`
      : f.promised_date
        ? `We promised delivery by ${formatDate(f.promised_date)} and this date is at risk${f.eta_date ? ` (current estimate ${formatDate(f.eta_date)})` : ''}.`
        : 'The promised delivery date is at risk.';
  const body = [
    `Dear ${f.client_name} team,`,
    '',
    `We want to let you know early that order ${f.order_id} may arrive later than planned. ${dateLine}`,
    reasons ? `Reason: ${reasons}.` : '',
    'We are working on it now and will confirm as soon as it ships. Reply to this email if you need a different arrangement.',
    '',
    'Regards,',
    'Last Mile Labs Customer Success',
  ]
    .filter((l, i, a) => !(l === '' && a[i - 1] === ''))
    .join('\n');
  return { subject: `Delivery update for order ${f.order_id}`, body };
}
