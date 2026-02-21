import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IPlatformAdapter, WebhookEvent } from '../../src/adapters/types';
import type { IAgentBackend } from '../../src/agents/types';
import { closeDb, initDb } from '../../src/db/client';
import { runMigrations } from '../../src/db/migrations';
import { getSessionByIssueId } from '../../src/db/sessions';
import { orchestrateWebhookEvent } from '../../src/services/orchestrator';
import { acknowledgmentComment, agentFailedComment, unexpectedErrorComment } from '../../src/utils/responses';

function createEvent(overrides: Partial<WebhookEvent> = {}): WebhookEvent {
  return {
    platform: 'github',
    repo: 'owner/repo',
    threadId: '42',
    threadType: 'issue',
    issueNumber: 42,
    authorUsername: 'alice',
    body: '@bot please implement this',
    title: 'Task title',
    description: 'Task description',
    labels: ['enhancement'],
    ...overrides,
  };
}

function createAdapter(postCommentImpl?: (body: string) => Promise<void>): IPlatformAdapter {
  return {
    verifyWebhookSignature: vi.fn(() => true),
    parseWebhookEvent: vi.fn(() => null),
    postComment: vi.fn(async (_repo, _threadId, _threadType, body) => {
      if (postCommentImpl) {
        await postCommentImpl(body);
      }
    }),
  };
}

describe('orchestrator service', () => {
  beforeEach(() => {
    process.env.BOT_HANDLE = 'bot';
    process.env.REVIEWER_USERNAME = 'reviewer-user';
    process.env.AGENT_SYSTEM_PROMPT = 'Use minimal diffs.';
    initDb(':memory:');
    runMigrations();
  });

  afterEach(() => {
    closeDb();
  });

  it('handles successful orchestration flow', async () => {
    const adapter = createAdapter();
    const backend: IAgentBackend = {
      run: vi.fn().mockResolvedValue({ success: true }),
    };

    await orchestrateWebhookEvent(createEvent(), {
      adapter,
      agentBackend: backend,
      repoPath: '/tmp/repo',
      now: (() => {
        let timestamp = 1000;
        return () => ++timestamp;
      })(),
    });

    const session = getSessionByIssueId('github-owner-repo-42');
    expect(session).not.toBeNull();
    expect(adapter.postComment).toHaveBeenCalledTimes(1);
    expect(adapter.postComment).toHaveBeenCalledWith(
      'owner/repo',
      '42',
      'issue',
      acknowledgmentComment()
    );
    expect(backend.run).toHaveBeenCalledTimes(1);
    expect(backend.run).toHaveBeenCalledWith(expect.stringContaining('CURRENT USER MESSAGE:'), '/tmp/repo', session?.id);
    expect(session?.history).toHaveLength(2);
    expect(session?.history[0]?.role).toBe('user');
    expect(session?.history[1]?.content).toContain('completed successfully');
  });

  it('posts failure comment and stores failure turn when backend returns non-zero result', async () => {
    const adapter = createAdapter();
    const backend: IAgentBackend = {
      run: vi.fn().mockResolvedValue({ success: false, error: 'unauthorized' }),
    };

    await orchestrateWebhookEvent(createEvent(), {
      adapter,
      agentBackend: backend,
      repoPath: '/tmp/repo',
    });

    const session = getSessionByIssueId('github-owner-repo-42');
    expect(adapter.postComment).toHaveBeenCalledTimes(2);
    expect(adapter.postComment).toHaveBeenNthCalledWith(
      2,
      'owner/repo',
      '42',
      'issue',
      agentFailedComment('unauthorized')
    );
    expect(session?.history).toHaveLength(2);
    expect(session?.history[1]?.content).toContain('Agent failed: unauthorized');
  });

  it('posts unexpected error comment and records exception path', async () => {
    const adapter = createAdapter();
    const backend: IAgentBackend = {
      run: vi.fn().mockRejectedValue(new Error('boom')),
    };

    await orchestrateWebhookEvent(createEvent(), {
      adapter,
      agentBackend: backend,
      repoPath: '/tmp/repo',
    });

    const session = getSessionByIssueId('github-owner-repo-42');
    expect(adapter.postComment).toHaveBeenCalledTimes(2);
    expect(adapter.postComment).toHaveBeenNthCalledWith(
      2,
      'owner/repo',
      '42',
      'issue',
      unexpectedErrorComment()
    );
    expect(session?.history).toHaveLength(2);
    expect(session?.history[1]?.content).toContain('Unexpected orchestration error: boom');
  });
});
