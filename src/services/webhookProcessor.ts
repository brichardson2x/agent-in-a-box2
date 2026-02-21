import { appendHistory } from '../db/sessions';
import type { WebhookEvent } from '../adapters/types';
import { buildPrompt, resolveSession } from './session';

export async function processWebhookEvent(event: WebhookEvent): Promise<void> {
  const session = resolveSession(event);
  const prompt = buildPrompt(session, event);

  appendHistory(session.id, {
    role: 'user',
    content: event.body,
    timestamp: Date.now(),
  });

  console.info('Webhook event processed and ready for orchestrator handoff', {
    sessionId: session.id,
    promptLength: prompt.length,
    platform: event.platform,
    threadId: event.threadId,
  });
}
