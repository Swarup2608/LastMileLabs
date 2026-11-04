// Notification Agent: writes a delay-notification DRAFT only (LLM or template). Sending is approveNotification only.
import { type Cause, type LlmMode, delayNotificationTemplate } from '../domain';
import { NOTIFICATION_JSON_SCHEMA, NOTIFICATION_PROMPT_VERSION, NOTIFICATION_SYSTEM, NotificationOutputSchema } from '../llm/prompts';
import { LlmSchemaInvalid, LlmUnavailable, llmConfigured, runTask } from '../llm/client';

export interface DraftFacts {
  order_id: string;
  client_name: string;
  causes: Cause[];
  promised_date: string | null;
  eta_date: string | null;
}

export async function draftNotification(f: DraftFacts, useLlm: boolean): Promise<{ subject: string; body: string; mode: LlmMode }> {
  const t = delayNotificationTemplate(f);
  if (!useLlm || !llmConfigured()) return { ...t, mode: 'disabled' };
  try {
    const r = await runTask({
      task: 'notification',
      promptVersion: NOTIFICATION_PROMPT_VERSION,
      system: NOTIFICATION_SYSTEM,
      user: JSON.stringify(f),
      jsonSchema: NOTIFICATION_JSON_SCHEMA,
      schema: NotificationOutputSchema,
    });
    return { ...r.value, mode: r.mode };
  } catch (e) {
    if (e instanceof LlmUnavailable || e instanceof LlmSchemaInvalid) return { ...t, mode: 'fallback' };
    throw e;
  }
}
