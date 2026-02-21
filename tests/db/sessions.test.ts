import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { runMigrations } from '../../src/db/migrations';
import {
  appendHistory,
  createSession,
  getHistory,
  getSessionByIssueId,
  getSessionByPrId,
  linkPrToSession,
} from '../../src/db/sessions';

describe('session storage', () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(':memory:');
    runMigrations(db);
  });

  afterEach(() => {
    db.close();
  });

  it('creates and fetches a session by issue id', () => {
    const session = createSession('github-owner-repo-42', 'github', 'owner/repo', db);
    const fetched = getSessionByIssueId('github-owner-repo-42', db);

    expect(fetched).not.toBeNull();
    expect(fetched?.id).toBe(session.id);
    expect(fetched?.pr_ids).toEqual([]);
    expect(fetched?.branches).toEqual([]);
    expect(fetched?.history).toEqual([]);
  });

  it('returns null when issue id does not exist', () => {
    const fetched = getSessionByIssueId('missing-issue', db);
    expect(fetched).toBeNull();
  });

  it('links PR ids and branches and resolves session by PR id', () => {
    const session = createSession('github-owner-repo-99', 'github', 'owner/repo', db);

    const linked = linkPrToSession(session.id, 123, 'feature/thing-99', db);
    const fetchedByPr = getSessionByPrId(123, db);

    expect(linked.pr_ids).toContain('123');
    expect(linked.branches).toContain('feature/thing-99');
    expect(fetchedByPr?.id).toBe(session.id);
  });

  it('appends and retrieves history turns', () => {
    const session = createSession('gitlab-group-project-18', 'gitlab', 'group/project', db);

    appendHistory(
      session.id,
      { role: 'user', content: 'Please update docs', timestamp: 1710000000 },
      db
    );
    appendHistory(
      session.id,
      { role: 'agent', content: 'Done and opened PR #7', timestamp: 1710000010 },
      db
    );

    const history = getHistory(session.id, db);

    expect(history).toHaveLength(2);
    expect(history[0]?.role).toBe('user');
    expect(history[1]?.role).toBe('agent');
  });

  it('applies migrations idempotently', () => {
    expect(() => runMigrations(db)).not.toThrow();
    const migrations = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as {
      count: number;
    };

    expect(migrations.count).toBe(1);
  });
});
