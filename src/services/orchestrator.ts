import type { IPlatformAdapter, WebhookEvent } from '../adapters/types';
import { createPlatformAdapter } from '../adapters/factory';
import type { IAgentBackend } from '../agents/types';
import { createAgentBackend } from '../agents/factory';
import { appendHistory, touchSession } from '../db/sessions';
import { acknowledgmentComment, agentFailedComment, unexpectedErrorComment } from '../utils/responses';
import { buildPrompt, resolveSession } from './session';

interface OrchestratorDependencies {
  adapter?: IPlatformAdapter;
  agentBackend?: IAgentBackend;
  repoPath?: string;
  now?: () => number;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return 'Unknown error';
}

export async function orchestrateWebhookEvent(
  event: WebhookEvent,
  dependencies: OrchestratorDependencies = {}
): Promise<void> {
  const adapter = dependencies.adapter ?? createPlatformAdapter(event.platform);
  const agentBackend = dependencies.agentBackend ?? createAgentBackend();
  const repoPath = dependencies.repoPath ?? process.env.REPO_PATH;
  const now = dependencies.now ?? Date.now;

  if (!repoPath) {
    throw new Error('Missing required environment variable: REPO_PATH');
  }

  let sessionId: string | null = null;

  try {
    const session = resolveSession(event);
    sessionId = session.id;

    await adapter.postComment(
      event.repo,
      event.threadId,
      event.threadType,
      acknowledgmentComment()
    );

    const prompt = buildPrompt(session, event);

    appendHistory(session.id, {
      role: 'user',
      content: event.body,
      timestamp: now(),
    });

    const result = await agentBackend.run(prompt, repoPath, session.id);

    if (!result.success) {
      const errorMessage = result.error?.trim() || 'Unknown agent error.';
      await adapter.postComment(
        event.repo,
        event.threadId,
        event.threadType,
        agentFailedComment(errorMessage)
      );
      appendHistory(session.id, {
        role: 'agent',
        content: `Agent failed: ${errorMessage}`,
        timestamp: now(),
      });
      return;
    }

    appendHistory(session.id, {
      role: 'agent',
      content: 'Agent completed successfully and handled repository updates.',
      timestamp: now(),
    });
    touchSession(session.id, now());
  } catch (error) {
    const errorMessage = formatError(error);

    try {
      await adapter.postComment(
        event.repo,
        event.threadId,
        event.threadType,
        unexpectedErrorComment()
      );
    } catch (postError) {
      console.error('Failed posting unexpected-error comment', postError);
    }

    if (sessionId) {
      try {
        appendHistory(sessionId, {
          role: 'agent',
          content: `Unexpected orchestration error: ${errorMessage}`,
          timestamp: now(),
        });
      } catch (historyError) {
        console.error('Failed to append unexpected-error history', historyError);
      }
    }

    console.error('Webhook orchestration failed', error);
  }
}
