import type { WebhookEvent } from '../adapters/types';

export async function processWebhookEvent(event: WebhookEvent): Promise<void> {
  console.info('Webhook event queued for async processing', {
    platform: event.platform,
    repo: event.repo,
    threadId: event.threadId,
    threadType: event.threadType,
  });
}
