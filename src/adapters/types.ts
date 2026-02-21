import type { Request } from 'express';

import type { Platform } from '../config';

export type ThreadType = 'issue' | 'pr';

export interface WebhookEvent {
  platform: Platform;
  repo: string;
  threadId: string;
  threadType: ThreadType;
  issueNumber: number;
  authorUsername: string;
  body: string;
  title: string;
  description: string;
  labels?: string[];
  threadAuthorUsername?: string;
}

export interface HistoryTurn {
  role: 'user' | 'agent';
  content: string;
  timestamp: number;
}

export interface Session {
  id: string;
  issue_id: string;
  pr_ids: string[];
  platform: Platform;
  repo: string;
  branches: string[];
  history: HistoryTurn[];
  created_at: number;
  updated_at: number;
}

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export interface IPlatformAdapter {
  verifyWebhookSignature(req: RawBodyRequest, secret: string): boolean;
  parseWebhookEvent(req: RawBodyRequest): WebhookEvent | null;
  postComment(repo: string, threadId: string, threadType: ThreadType, body: string): Promise<void>;
}
