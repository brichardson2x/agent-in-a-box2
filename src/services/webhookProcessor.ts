import type { WebhookEvent } from '../adapters/types';
import { orchestrateWebhookEvent } from './orchestrator';

export async function processWebhookEvent(event: WebhookEvent): Promise<void> {
  await orchestrateWebhookEvent(event);
}
