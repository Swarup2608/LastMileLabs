// Risk Agent (R-RISK): deterministic, pre-shipment scope. LLM text never feeds this.
import {
  type ActionContext,
  type AssessmentTrigger,
  type PreShipmentInputs,
  evaluatePreShipment,
  pLate,
  primaryCause,
  recommendedActions,
  riskLevel,
  rupeesAtRisk,
} from '../domain';
import type { RiskAssessmentDoc } from '../db/types';
import { prefixedId } from '../lib/ids';
import type { RefData } from '../services/refdata';

export function assess(
  ref: RefData,
  args: { order_id: string; shipment_id: string | null; inputs: PreShipmentInputs; clauseY: boolean; trigger: AssessmentTrigger; now: Date; actionCtx: ActionContext },
): RiskAssessmentDoc {
  const { rules } = ref;
  const { causes, unknown_causes } = evaluatePreShipment(rules, args.inputs);
  const { p_late, basis } = pLate(rules, ref.preCombos, causes, unknown_causes);
  return {
    _id: prefixedId('RA'),
    order_id: args.order_id,
    shipment_id: args.shipment_id,
    scope: 'pre_shipment',
    causes,
    unknown_causes,
    primary_cause: primaryCause(causes),
    risk_level: riskLevel(rules, causes),
    p_late: Math.round(p_late * 10000) / 10000,
    p_late_basis: basis,
    rupees_at_risk_inr: rupeesAtRisk(rules, p_late, args.clauseY),
    recommended_actions: recommendedActions(causes, args.actionCtx),
    explanation: { text: '', mode: 'disabled' },
    inputs: { ...args.inputs },
    rules_version: rules.version,
    trigger: args.trigger,
    created_at: args.now,
    superseded_by: null,
  };
}
