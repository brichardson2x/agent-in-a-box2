import express, { type ErrorRequestHandler } from 'express';
import morgan from 'morgan';

import type { RawBodyRequest } from './adapters/types';
import type { AppConfig } from './config';
import { createHealthRouter } from './routes/health';
import { createWebhookRouter } from './routes/webhook';

export function createApp(config: AppConfig) {
  const app = express();

  app.use(morgan('combined'));
  app.use(
    express.json({
      verify: (req, _res, buffer) => {
        (req as RawBodyRequest).rawBody = Buffer.from(buffer);
      },
    })
  );

  app.use('/webhook', createWebhookRouter(config));
  app.use('/health', createHealthRouter(config));

  const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
    void next;
    console.error('Unhandled request error', error);
    res.status(500).json({ error: 'Internal Server Error' });
  };

  app.use(errorHandler);

  return app;
}
