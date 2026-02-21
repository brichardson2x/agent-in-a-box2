import { randomUUID } from 'node:crypto';

import type Database from 'better-sqlite3';

import type { Platform } from '../config';
import { getDb } from './client';
import type { HistoryTurn, Session } from './types';

interface SessionRow {
  id: string;
  issue_id: string;
  pr_ids: string;
  platform: Platform;
  repo: string;
  branches: string;
  history: string;
  created_at: number;
  updated_at: number;
}

function parseJsonArray<T>(value: string): T[] {
  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed as T[];
    }
    return [];
  } catch {
    return [];
  }
}

function mapSession(row: SessionRow): Session {
  return {
    id: row.id,
    issue_id: row.issue_id,
    pr_ids: parseJsonArray<string>(row.pr_ids),
    platform: row.platform,
    repo: row.repo,
    branches: parseJsonArray<string>(row.branches),
    history: parseJsonArray<HistoryTurn>(row.history),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function getSessionById(sessionId: string, database: Database.Database): Session | null {
  const row = database.prepare('SELECT * FROM sessions WHERE id = ? LIMIT 1').get(sessionId) as
    | SessionRow
    | undefined;
  return row ? mapSession(row) : null;
}

export function createSession(
  issueId: string,
  platform: Platform,
  repo: string,
  database: Database.Database = getDb()
): Session {
  const now = Date.now();
  const session: Session = {
    id: randomUUID(),
    issue_id: issueId,
    pr_ids: [],
    platform,
    repo,
    branches: [],
    history: [],
    created_at: now,
    updated_at: now,
  };

  database
    .prepare(
      `
        INSERT INTO sessions (id, issue_id, pr_ids, platform, repo, branches, history, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `
    )
    .run(
      session.id,
      session.issue_id,
      JSON.stringify(session.pr_ids),
      session.platform,
      session.repo,
      JSON.stringify(session.branches),
      JSON.stringify(session.history),
      session.created_at,
      session.updated_at
    );

  return session;
}

export function getSessionByIssueId(
  issueId: string,
  database: Database.Database = getDb()
): Session | null {
  const row = database.prepare('SELECT * FROM sessions WHERE issue_id = ? LIMIT 1').get(issueId) as
    | SessionRow
    | undefined;

  return row ? mapSession(row) : null;
}

export function getSessionByPrId(
  prId: string | number,
  database: Database.Database = getDb()
): Session | null {
  const row = database
    .prepare(
      `
        SELECT *
        FROM sessions
        WHERE EXISTS (
          SELECT 1
          FROM json_each(sessions.pr_ids)
          WHERE CAST(json_each.value AS TEXT) = CAST(? AS TEXT)
        )
        LIMIT 1
      `
    )
    .get(String(prId)) as SessionRow | undefined;

  return row ? mapSession(row) : null;
}

export function linkPrToSession(
  sessionId: string,
  prId: string | number,
  branch: string,
  database: Database.Database = getDb()
): Session {
  const existing = getSessionById(sessionId, database);
  if (!existing) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  const prIdValue = String(prId);
  const updatedPrIds = existing.pr_ids.includes(prIdValue)
    ? existing.pr_ids
    : [...existing.pr_ids, prIdValue];
  const updatedBranches = existing.branches.includes(branch)
    ? existing.branches
    : [...existing.branches, branch];
  const updatedAt = Date.now();

  database
    .prepare('UPDATE sessions SET pr_ids = ?, branches = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(updatedPrIds), JSON.stringify(updatedBranches), updatedAt, sessionId);

  const updated = getSessionById(sessionId, database);
  if (!updated) {
    throw new Error(`Session not found after update: ${sessionId}`);
  }

  return updated;
}

export function appendHistory(
  sessionId: string,
  turn: HistoryTurn,
  database: Database.Database = getDb()
): Session {
  const existing = getSessionById(sessionId, database);
  if (!existing) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  const updatedHistory = [...existing.history, turn];
  const updatedAt = Date.now();

  database
    .prepare('UPDATE sessions SET history = ?, updated_at = ? WHERE id = ?')
    .run(JSON.stringify(updatedHistory), updatedAt, sessionId);

  const updated = getSessionById(sessionId, database);
  if (!updated) {
    throw new Error(`Session not found after history update: ${sessionId}`);
  }

  return updated;
}

export function getHistory(sessionId: string, database: Database.Database = getDb()): HistoryTurn[] {
  const session = getSessionById(sessionId, database);
  return session?.history ?? [];
}

export function touchSession(
  sessionId: string,
  updatedAt: number = Date.now(),
  database: Database.Database = getDb()
): Session {
  const existing = getSessionById(sessionId, database);
  if (!existing) {
    throw new Error(`Session not found: ${sessionId}`);
  }

  database.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(updatedAt, sessionId);

  const updated = getSessionById(sessionId, database);
  if (!updated) {
    throw new Error(`Session not found after timestamp update: ${sessionId}`);
  }

  return updated;
}
