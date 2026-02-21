import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

import dotenv from 'dotenv';

import { createApp } from './app';
import { loadConfig } from './config';
import { initDb } from './db/client';
import { runMigrations } from './db/migrations';

const environmentFile = process.env.EnvironmentFile ?? process.env.ENVIRONMENT_FILE;

if (environmentFile) {
  dotenv.config({ path: environmentFile });
} else {
  dotenv.config();
}

const config = loadConfig();

if (config.sqlitePath !== ':memory:') {
  mkdirSync(dirname(config.sqlitePath), { recursive: true });
}

initDb(config.sqlitePath);
runMigrations();

const app = createApp(config);

app.listen(config.port, () => {
  console.info(`GitAgent listening on port ${config.port}`);
});
