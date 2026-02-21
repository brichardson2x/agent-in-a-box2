import express, { type ErrorRequestHandler } from 'express';
import morgan from 'morgan';

import type { AppConfig } from './config';
import { createHealthRouter } from './routes/health';
import { createWebhookRouter } from './routes/webhook';

export function createApp(config: AppConfig) {
  const app = express();

  app.use(morgan('combined'));
  app.use(express.json());

  app.use('/webhook', createWebhookRouter());
  app.use('/health', createHealthRouter(config));

  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    void next;
    console.error('Unhandled request error', error);
    res.status(500).json({ error: 'Internal Server Error' });
  };

  app.use(errorHandler);

  return app;
}
