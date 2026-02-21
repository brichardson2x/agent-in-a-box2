import { Router } from 'express';

export function createWebhookRouter(): Router {
  const router = Router();

  router.post('/', (req, res) => {
    console.info('Webhook payload received', req.body);
    res.status(200).json({ ok: true });
  });

  return router;
}
