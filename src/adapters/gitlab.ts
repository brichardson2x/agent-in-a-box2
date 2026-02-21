import { timingSafeEqual } from 'node:crypto';

import type { IPlatformAdapter, RawBodyRequest, ThreadType, WebhookEvent } from './types';

const gitlabApiBaseUrl = process.env.GITLAB_API_BASE_URL ?? 'https://gitlab.com/api/v4';

type GitLabPayload = Record<string, unknown>;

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
      if (label && typeof label === 'object' && 'title' in label && typeof label.title === 'string') {
        return label.title;
      }
      return null;
    })
    .filter((label): label is string => Boolean(label));
}

function parseNoteEvent(payload: GitLabPayload): WebhookEvent | null {
  const project = (payload.project as Record<string, unknown> | undefined) ?? {};
  const attributes = (payload.object_attributes as Record<string, unknown> | undefined) ?? {};
  const user = (payload.user as Record<string, unknown> | undefined) ?? {};
  const repo = typeof project.path_with_namespace === 'string' ? project.path_with_namespace : '';
  const noteBody = typeof attributes.note === 'string' ? attributes.note : '';

  if (!repo || !noteBody || !hasBotMention(noteBody)) {
    return null;
  }

  const noteableType = typeof attributes.noteable_type === 'string' ? attributes.noteable_type : '';

  if (noteableType === 'Issue') {
    const issue = (payload.issue as Record<string, unknown> | undefined) ?? {};
    const issueNumber = Number(issue.iid ?? attributes.noteable_iid);
    const issueAuthor = (issue.author as Record<string, unknown> | undefined) ?? {};

    if (!Number.isInteger(issueNumber)) {
      return null;
    }

    return {
      platform: 'gitlab',
      repo,
      threadId: String(issueNumber),
      threadType: 'issue',
      issueNumber,
      authorUsername: typeof user.username === 'string' ? user.username : 'unknown',
      body: noteBody,
      title: typeof issue.title === 'string' ? issue.title : '',
      description: typeof issue.description === 'string' ? issue.description : '',
      labels: toLabels(issue.labels),
      threadAuthorUsername:
        typeof issueAuthor.username === 'string' ? issueAuthor.username : undefined,
    };
  }

  if (noteableType === 'MergeRequest') {
    const mergeRequest = (payload.merge_request as Record<string, unknown> | undefined) ?? {};
    const issueNumber = Number(mergeRequest.iid ?? attributes.noteable_iid);
    const mrAuthor = (mergeRequest.author as Record<string, unknown> | undefined) ?? {};

    if (!Number.isInteger(issueNumber)) {
      return null;
    }

    return {
      platform: 'gitlab',
      repo,
      threadId: String(issueNumber),
      threadType: 'pr',
      issueNumber,
      authorUsername: typeof user.username === 'string' ? user.username : 'unknown',
      body: noteBody,
      title: typeof mergeRequest.title === 'string' ? mergeRequest.title : '',
      description: typeof mergeRequest.description === 'string' ? mergeRequest.description : '',
      labels: toLabels(mergeRequest.labels),
      threadAuthorUsername: typeof mrAuthor.username === 'string' ? mrAuthor.username : undefined,
    };
  }

  return null;
}

function parseIssueEvent(payload: GitLabPayload): WebhookEvent | null {
  const project = (payload.project as Record<string, unknown> | undefined) ?? {};
  const attributes = (payload.object_attributes as Record<string, unknown> | undefined) ?? {};
  const user = (payload.user as Record<string, unknown> | undefined) ?? {};
  const action = typeof attributes.action === 'string' ? attributes.action : '';

  if (!['opened', 'updated', 'edited', 'open', 'update'].includes(action)) {
    return null;
  }

  const repo = typeof project.path_with_namespace === 'string' ? project.path_with_namespace : '';
  const description = typeof attributes.description === 'string' ? attributes.description : '';
  const issueNumber = Number(attributes.iid);

  if (!repo || !description || !Number.isInteger(issueNumber) || !hasBotMention(description)) {
    return null;
  }

  return {
    platform: 'gitlab',
    repo,
    threadId: String(issueNumber),
    threadType: 'issue',
    issueNumber,
    authorUsername: typeof user.username === 'string' ? user.username : 'unknown',
    body: description,
    title: typeof attributes.title === 'string' ? attributes.title : '',
    description,
    labels: toLabels(attributes.labels),
    threadAuthorUsername: typeof user.username === 'string' ? user.username : undefined,
  };
}

export function createGitLabAdapter(): IPlatformAdapter {
  return {
    verifyWebhookSignature(req: RawBodyRequest, secret: string): boolean {
      const token = req.header('x-gitlab-token');
      if (!token) {
        return false;
      }

      return safeCompare(token, secret);
    },

    parseWebhookEvent(req: RawBodyRequest): WebhookEvent | null {
      if (typeof req.body !== 'object' || !req.body) {
        return null;
      }

      const payload = req.body as GitLabPayload;
      const objectKind = typeof payload.object_kind === 'string' ? payload.object_kind : '';

      if (objectKind === 'note') {
        return parseNoteEvent(payload);
      }

      if (objectKind === 'issue') {
        return parseIssueEvent(payload);
      }

      return null;
    },

    async postComment(repo: string, threadId: string, threadType: ThreadType, body: string): Promise<void> {
      const botToken = process.env.GITLAB_BOT_TOKEN;
      if (!botToken) {
        throw new Error('Missing required environment variable: GITLAB_BOT_TOKEN');
      }

      const encodedRepo = encodeURIComponent(repo);
      const threadPath = threadType === 'issue' ? 'issues' : 'merge_requests';
      const response = await fetch(
        `${gitlabApiBaseUrl}/projects/${encodedRepo}/${threadPath}/${encodeURIComponent(threadId)}/notes`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'PRIVATE-TOKEN': botToken,
          },
          body: JSON.stringify({ body }),
        }
      );

      if (!response.ok) {
        const details = await response.text();
        throw new Error(
          `GitLab comment post failed (${response.status} ${response.statusText}): ${details.slice(0, 400)}`
        );
      }
    },
  };
}
