import type { Platform } from '../config';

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
