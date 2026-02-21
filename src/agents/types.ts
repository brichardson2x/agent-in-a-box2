export interface AgentResult {
  success: boolean;
  error?: string;
}

export interface IAgentBackend {
  run(prompt: string, repoPath: string, sessionId: string): Promise<AgentResult>;
}
