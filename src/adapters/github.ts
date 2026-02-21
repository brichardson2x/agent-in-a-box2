import { createHmac, timingSafeEqual } from 'node:crypto';

import { getInstallationToken } from './github-auth';
import type { IPlatformAdapter, RawBodyRequest, ThreadType, WebhookEvent } from './types';

const githubApiBaseUrl = process.env.GITHUB_API_BASE_URL ?? 'https://api.github.com';

type GitHubPayload = Record<string, unknown>;

function hasBotMention(text: string): boolean {
  const botHandle = process.env.BOT_HANDLE?.trim();
  if (!botHandle) {
    return false;
  }

  return text.toLowerCase().includes(`@${botHandle.toLowerCase()}`);
}

function safeCompare(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);

  if (leftBuffer.length !== rightBuffer.length) {
    return false;
  }

  return timingSafeEqual(leftBuffer, rightBuffer);
}

function toLabels(labels: unknown): string[] {
  if (!Array.isArray(labels)) {
    return [];
  }

  return labels
    .map((label) => {
      if (typeof label === 'string') {
        return label;
      }
      if (label && typeof label === 'object' && 'name' in label && typeof label.name === 'string') {
        return label.name;
      }
      return null;
    })
    .filter((label): label is string => Boolean(label));
}

function parseIssueComment(payload: GitHubPayload): WebhookEvent | null {
  const action = typeof payload.action === 'string' ? payload.action : '';
  if (action !== 'created' && action !== 'edited') {
    return null;
  }

  const comment = (payload.comment as Record<string, unknown> | undefined) ?? {};
  const issue = (payload.issue as Record<string, unknown> | undefined) ?? {};
  const repository = (payload.repository as Record<string, unknown> | undefined) ?? {};
  const body = typeof comment.body === 'string' ? comment.body : '';

  if (!body || !hasBotMention(body)) {
    return null;
  }

  const issueNumber = Number(issue.number);
  const repo = typeof repository.full_name === 'string' ? repository.full_name : '';

  if (!Number.isInteger(issueNumber) || !repo) {
    return null;
  }

  const commentUser = (comment.user as Record<string, unknown> | undefined) ?? {};
  const issueUser = (issue.user as Record<string, unknown> | undefined) ?? {};
  const threadType: ThreadType = issue.pull_request ? 'pr' : 'issue';

  return {
    platform: 'github',
    repo,
    threadId: String(issueNumber),
    threadType,
    issueNumber,
    authorUsername: typeof commentUser.login === 'string' ? commentUser.login : 'unknown',
    body,
    title: typeof issue.title === 'string' ? issue.title : '',
    description: typeof issue.body === 'string' ? issue.body : '',
    labels: toLabels(issue.labels),
    threadAuthorUsername: typeof issueUser.login === 'string' ? issueUser.login : undefined,
  };
}

function parsePullRequestReviewComment(payload: GitHubPayload): WebhookEvent | null {
  const action = typeof payload.action === 'string' ? payload.action : '';
  if (action !== 'created' && action !== 'edited') {
    return null;
  }

  const comment = (payload.comment as Record<string, unknown> | undefined) ?? {};
  const pullRequest = (payload.pull_request as Record<string, unknown> | undefined) ?? {};
  const repository = (payload.repository as Record<string, unknown> | undefined) ?? {};
  const body = typeof comment.body === 'string' ? comment.body : '';

  if (!body || !hasBotMention(body)) {
    return null;
  }

  const issueNumber = Number(pullRequest.number);
  const repo = typeof repository.full_name === 'string' ? repository.full_name : '';

  if (!Number.isInteger(issueNumber) || !repo) {
    return null;
  }

  const commentUser = (comment.user as Record<string, unknown> | undefined) ?? {};
  const prUser = (pullRequest.user as Record<string, unknown> | undefined) ?? {};

  return {
    platform: 'github',
    repo,
    threadId: String(issueNumber),
    threadType: 'pr',
    issueNumber,
    authorUsername: typeof commentUser.login === 'string' ? commentUser.login : 'unknown',
    body,
    title: typeof pullRequest.title === 'string' ? pullRequest.title : '',
    description: typeof pullRequest.body === 'string' ? pullRequest.body : '',
    labels: toLabels(pullRequest.labels),
    threadAuthorUsername: typeof prUser.login === 'string' ? prUser.login : undefined,
  };
}

function parseIssuesEvent(payload: GitHubPayload): WebhookEvent | null {
  const action = typeof payload.action === 'string' ? payload.action : '';
  if (action !== 'opened' && action !== 'edited') {
    return null;
  }

  const issue = (payload.issue as Record<string, unknown> | undefined) ?? {};
  const repository = (payload.repository as Record<string, unknown> | undefined) ?? {};
  const issueBody = typeof issue.body === 'string' ? issue.body : '';

  if (!issueBody || !hasBotMention(issueBody)) {
    return null;
  }

  const issueNumber = Number(issue.number);
  const repo = typeof repository.full_name === 'string' ? repository.full_name : '';

  if (!Number.isInteger(issueNumber) || !repo) {
    return null;
  }

  const issueUser = (issue.user as Record<string, unknown> | undefined) ?? {};

  return {
    platform: 'github',
    repo,
    threadId: String(issueNumber),
    threadType: 'issue',
    issueNumber,
    authorUsername: typeof issueUser.login === 'string' ? issueUser.login : 'unknown',
    body: issueBody,
    title: typeof issue.title === 'string' ? issue.title : '',
    description: issueBody,
    labels: toLabels(issue.labels),
    threadAuthorUsername: typeof issueUser.login === 'string' ? issueUser.login : undefined,
  };
}

export function createGitHubAdapter(): IPlatformAdapter {
  return {
    verifyWebhookSignature(req: RawBodyRequest, secret: string): boolean {
      const signatureHeader = req.header('x-hub-signature-256');
      if (!signatureHeader || !req.rawBody) {
        return false;
      }

      const computedSignature = `sha256=${createHmac('sha256', secret).update(req.rawBody).digest('hex')}`;
      return safeCompare(signatureHeader, computedSignature);
    },

    parseWebhookEvent(req: RawBodyRequest): WebhookEvent | null {
      const eventName = req.header('x-github-event');
      if (!eventName || typeof req.body !== 'object' || !req.body) {
        return null;
      }

      const payload = req.body as GitHubPayload;

      if (eventName === 'issue_comment') {
        return parseIssueComment(payload);
      }

      if (eventName === 'pull_request_review_comment') {
        return parsePullRequestReviewComment(payload);
      }

      if (eventName === 'issues') {
        return parseIssuesEvent(payload);
      }

      return null;
    },

    async postComment(repo: string, threadId: string, _threadType: ThreadType, body: string): Promise<void> {
      const token = await getInstallationToken();
      const response = await fetch(`${githubApiBaseUrl}/repos/${repo}/issues/${threadId}/comments`, {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'User-Agent': 'gitagent-adapter',
        },
        body: JSON.stringify({ body }),
      });

      if (!response.ok) {
        const details = await response.text();
        throw new Error(
          `GitHub comment post failed (${response.status} ${response.statusText}): ${details.slice(0, 400)}`
        );
      }
    },
  };
}
