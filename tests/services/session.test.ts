import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { WebhookEvent } from '../../src/adapters/types';
import { closeDb, initDb } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrations';
import { createSession, getSessionByPrId, linkPrToSession } from '../../src/db/sessions';
import { buildPrompt, resolveSession } from '../../src/services/session';

function createEvent(overrides: Partial<WebhookEvent> = {}): WebhookEvent {
  return {
    platform: 'github',
    repo: 'owner/repo',
    threadId: '42',
    threadType: 'issue',
    issueNumber: 42,
    authorUsername: 'alice',
    body: '@bot please fix this',
    title: 'Sample title',
    description: 'Sample description',
    labels: ['bug'],
    ...overrides,
  };
}

describe('session service', () => {
  beforeEach(() => {
    process.env.BOT_HANDLE = 'bot';
    process.env.REVIEWER_USERNAME = 'reviewer-user';
    process.env.AGENT_SYSTEM_PROMPT = 'Follow repository conventions.';
    initDb(':memory:');
    runMigrations();
  });

  afterEach(() => {
    closeDb();
  });

  it('creates and reuses issue sessions', () => {
    const event = createEvent();

    const first = resolveSession(event);
    const second = resolveSession(event);

    expect(first.issue_id).toBe('github-owner-repo-42');
    expect(second.id).toBe(first.id);
  });

  it('resolves PR sessions by linked pr id', () => {
    const issueSession = createSession('github-owner-repo-42', 'github', 'owner/repo');
    const linkedSession = linkPrToSession(issueSession.id, '99', 'feature/sample-42');

    const resolved = resolveSession(
      createEvent({
        threadType: 'pr',
        threadId: '99',
        issueNumber: 99,
      })
    );

    expect(resolved.id).toBe(linkedSession.id);
  });

  it('falls back to issue session when bot-authored PR references issue', () => {
    const issueSession = createSession('github-owner-repo-42', 'github', 'owner/repo');

    const resolved = resolveSession(
      createEvent({
        threadType: 'pr',
        threadId: '100',
        issueNumber: 100,
        description: 'Implements fix for #42',
        threadAuthorUsername: 'bot',
      })
    );

    const prLinkedSession = getSessionByPrId('100');

    expect(resolved.id).toBe(issueSession.id);
    expect(prLinkedSession?.id).toBe(issueSession.id);
  });

  it('builds prompt sections in required order', () => {
    const session = createSession('github-owner-repo-42', 'github', 'owner/repo');
    const prompt = buildPrompt(session, createEvent({ body: '@bot update the docs' }));

    expect(prompt.indexOf('BASELINE INSTRUCTIONS')).toBeLessThan(
      prompt.indexOf('AGENT_SYSTEM_PROMPT:')
    );
    expect(prompt.indexOf('AGENT_SYSTEM_PROMPT:')).toBeLessThan(
      prompt.indexOf('ISSUE/PR CONTEXT:')
    );
    expect(prompt.indexOf('ISSUE/PR CONTEXT:')).toBeLessThan(prompt.indexOf('SESSION HISTORY:'));
    expect(prompt.indexOf('SESSION HISTORY:')).toBeLessThan(
      prompt.indexOf('CURRENT USER MESSAGE:')
    );
    expect(prompt).toContain('Always request a review from: reviewer-user');
    expect(prompt).toContain('Follow repository conventions.');
  });
});
