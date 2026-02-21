import { Router } from 'express';

import { createPlatformAdapter } from '../adapters/factory';
import type { RawBodyRequest } from '../adapters/types';
import type { AppConfig } from '../config';
import { processWebhookEvent } from '../services/webhookProcessor';

function getWebhookSecret(config: AppConfig): string {
  if (config.platform === 'gitlab') {
    return config.gitlab.webhookSecret;
  }

  return config.webhookSecret;
}

export function createWebhookRouter(config: AppConfig): Router {
  const router = Router();
  const adapter = createPlatformAdapter(config.platform);
  const webhookSecret = getWebhookSecret(config);

  router.post('/', (req, res) => {
    const rawRequest = req as RawBodyRequest;

    if (!adapter.verifyWebhookSignature(rawRequest, webhookSecret)) {
      console.warn('Invalid webhook signature received');
      res.status(401).json({ error: 'Invalid webhook signature' });
      return;
    }

    const event = adapter.parseWebhookEvent(rawRequest);

    if (!event) {
      res.status(200).json({ ok: true });
      return;
    }

    setImmediate(() => {
      void processWebhookEvent(event).catch((error) => {
        console.error('Async webhook processing failed', error);
      });
    });

    res.status(200).json({ ok: true });
  });

  return router;
}
