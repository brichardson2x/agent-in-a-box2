import type { HistoryTurn, Session, WebhookEvent } from '../adapters/types';
import { createSession, getSessionByIssueId, getSessionByPrId, linkPrToSession } from '../db/sessions';

function normalizeRepo(repo: string): string {
  return repo.replace(/\//g, '-');
}

function buildIssueSessionId(event: WebhookEvent, issueNumber: number): string {
  return `${event.platform}-${normalizeRepo(event.repo)}-${issueNumber}`;
}

function buildPrSessionSeedId(event: WebhookEvent): string {
  return `${event.platform}-${normalizeRepo(event.repo)}-pr-${event.threadId}`;
}

function extractReferencedIssueNumbers(description: string): number[] {
  const candidates = new Set<number>();

  for (const match of description.matchAll(/#(\d+)|\/issues\/(\d+)/g)) {
    const issueNumber = Number(match[1] ?? match[2]);
    if (Number.isInteger(issueNumber)) {
      candidates.add(issueNumber);
    }
  }

  return [...candidates];
}

function isBotAuthoredThread(event: WebhookEvent): boolean {
  const botHandle = process.env.BOT_HANDLE?.toLowerCase();
  if (!botHandle || !event.threadAuthorUsername) {
    return false;
  }

  return event.threadAuthorUsername.toLowerCase() === botHandle;
}

function formatHistory(history: HistoryTurn[]): string {
  if (history.length === 0) {
    return '(no previous turns)';
  }

  return history
    .map((turn) => `${turn.role.toUpperCase()} [${new Date(turn.timestamp).toISOString()}]: ${turn.content}`)
    .join('\n');
}

function formatLabels(labels: string[] | undefined): string {
  if (!labels || labels.length === 0) {
    return '(none)';
  }

  return labels.join(', ');
}

export function resolveSession(event: WebhookEvent): Session {
  if (event.threadType === 'issue') {
    const issueSessionId = buildIssueSessionId(event, event.issueNumber);
    const existingIssueSession = getSessionByIssueId(issueSessionId);

    if (existingIssueSession) {
      return existingIssueSession;
    }

    return createSession(issueSessionId, event.platform, event.repo);
  }

  const prId = event.threadId;
  const existingPrSession = getSessionByPrId(prId);
  if (existingPrSession) {
    return existingPrSession;
  }

  if (isBotAuthoredThread(event)) {
    for (const issueNumber of extractReferencedIssueNumbers(event.description)) {
      const issueSession = getSessionByIssueId(buildIssueSessionId(event, issueNumber));
      if (issueSession) {
        return linkPrToSession(issueSession.id, prId, `pr/${event.threadId}`);
      }
    }
  }

  const newSession = createSession(buildPrSessionSeedId(event), event.platform, event.repo);
  return linkPrToSession(newSession.id, prId, `pr/${event.threadId}`);
}

export function buildPrompt(session: Session, event: WebhookEvent): string {
  const reviewerUsername = process.env.REVIEWER_USERNAME ?? 'REVIEWER_USERNAME';
  const systemPrompt = process.env.AGENT_SYSTEM_PROMPT ?? '';

  return [
    'BASELINE INSTRUCTIONS (always follow these):',
    '- Always create a new branch. Use feature/ for new features, fix/ for bug fixes, misc/ for anything else.',
    '- Always push your branch when work is complete.',
    '- Always create a new PR — never push to a previously merged branch or update a closed PR.',
    `- Always request a review from: ${reviewerUsername}`,
    '- Always post a comment in this thread with the PR link when your PR is created.',
    '- Name branches as: prefix/short-description-issueNumber (e.g. feature/user-auth-42)',
    '',
    'AGENT_SYSTEM_PROMPT:',
    systemPrompt || '(none)',
    '',
    'ISSUE/PR CONTEXT:',
    `Platform: ${event.platform}`,
    `Repository: ${event.repo}`,
    `Thread Type: ${event.threadType}`,
    `Thread Number: ${event.issueNumber}`,
    `Title: ${event.title || '(none)'}`,
    `Description: ${event.description || '(none)'}`,
    `Labels: ${formatLabels(event.labels)}`,
    '',
    'SESSION HISTORY:',
    formatHistory(session.history),
    '',
    'CURRENT USER MESSAGE:',
    event.body,
  ].join('\n');
}
