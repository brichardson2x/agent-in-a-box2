import Database from 'better-sqlite3';

let db: Database.Database | null = null;

export function initDb(path: string = process.env.SQLITE_PATH ?? './data/agent.db'): Database.Database {
  if (!db) {
    db = new Database(path);
  }

  return db;
}

export function getDb(): Database.Database {
  if (!db) {
    return initDb();
  }

  return db;
}

export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}
