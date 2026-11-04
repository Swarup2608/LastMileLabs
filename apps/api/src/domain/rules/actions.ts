// Recommended actions per cause (SPEC §4 table → ActionCode). Text is built from facts only.
import type { ActionCode, Cause } from '../constants';
import type { RecommendedAction } from '../schemas/orders';

export interface ActionContext {
  pick_list_date?: string | null;
  source_warehouse_id?: string | null;
  nearest_warehouse_id?: string | null;
  extra_km?: number | null;
  suggested_carrier_id?: string | null;
  current_carrier_id?: string | null;
  region?: string | null;
}

const A = (cause: Cause, action_code: ActionCode, text: string): RecommendedAction => ({ cause, action_code, text });

export function recommendedActions(causes: Cause[], ctx: ActionContext = {}): RecommendedAction[] {
  const out: RecommendedAction[] = [];
  for (const c of causes) {
    switch (c) {
      case 'CUTOFF_MISS':
        out.push(
          A(c, 'REPROMISE_NEXT_DAY', `Re-promise as next-day: the order missed the 08:00 pick-list cutoff${ctx.pick_list_date ? ` and is on the ${ctx.pick_list_date} pick list` : ''}.`),
          A(c, 'SECOND_PICK_WAVE', 'Or escalate to a second pick wave today.'),
          A(c, 'NOTIFY_CLIENT', 'Notify the client now about the revised date.'),
        );
        break;
      case 'INCOMPLETE_ADDRESS':
        out.push(A(c, 'SEND_ADDRESS_FIX', 'Send the address-fix request to the client before the 08:00 cutoff.'));
        break;
      case 'STOCK_OUT':
        out.push(
          A(
            c,
            'REVIEW_STOCK_SOURCE',
            ctx.source_warehouse_id
              ? `Nearest warehouse ${ctx.nearest_warehouse_id ?? ''} lacks stock; ships from ${ctx.source_warehouse_id}${ctx.extra_km ? ` (+${ctx.extra_km} km)` : ''}. Suggest a rebalance.`.replace('  ', ' ')
              : 'No warehouse combination can fulfil the order from stock; review the stock source or rebalance.',
          ),
        );
        break;
      case 'BAD_LANE':
        out.push(
          A(
            c,
            'SWITCH_CARRIER',
            `Carrier ${ctx.current_carrier_id ?? ''} is a known bad lane for ${ctx.region ?? 'this region'}; switch to ${ctx.suggested_carrier_id ? `the suggested carrier ${ctx.suggested_carrier_id}` : 'an eligible carrier'}.`.replace('  ', ' '),
          ),
        );
        break;
      case 'ROUTE_DEVIATION':
        out.push(A(c, 'ROUTE_INFO', 'Informational: route deviation is the only case a routing product addresses.'));
        break;
    }
  }
  return out;
}

export const CAUSE_LABEL: Record<Cause, string> = {
  CUTOFF_MISS: 'received after the 08:00 pick-list cutoff for a same-day promise',
  INCOMPLETE_ADDRESS: 'incomplete delivery address',
  STOCK_OUT: 'not in stock at the nearest warehouse',
  BAD_LANE: 'carrier is a known bad lane for the destination region',
  ROUTE_DEVIATION: 'route deviation',
};
