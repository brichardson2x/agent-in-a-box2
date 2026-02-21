import type Database from 'better-sqlite3';

import { getDb } from './client';

interface Migration {
  version: string;
  sql: string;
}

const migrations: Migration[] = [
  {
    version: '001_initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        issue_id TEXT NOT NULL UNIQUE,
        pr_ids TEXT NOT NULL DEFAULT '[]',
        platform TEXT NOT NULL,
        repo TEXT NOT NULL,
        branches TEXT NOT NULL DEFAULT '[]',
        history TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
];

export function runMigrations(database: Database.Database = getDb()): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  for (const migration of migrations) {
    const alreadyApplied = database
      .prepare('SELECT version FROM schema_migrations WHERE version = ? LIMIT 1')
      .get(migration.version);

    if (alreadyApplied) {
      continue;
    }

    const apply = database.transaction(() => {
      database.exec(migration.sql);
      database
        .prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
        .run(migration.version, Date.now());
    });

    apply();
  }
}

if (require.main === module) {
  runMigrations();
  console.info('Migrations complete.');
}
