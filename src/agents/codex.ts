import { spawn } from 'node:child_process';

import type { AgentResult, IAgentBackend } from './types';

const AUTH_ERROR_PATTERNS = [
  /not authenticated/i,
  /unauthorized/i,
  /authentication failed/i,
  /invalid api key/i,
  /please run codex auth/i,
  /login required/i,
];

function detectAuthError(message: string): string | null {
  if (AUTH_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return 'Codex authentication failed. Run `codex auth` on the host and retry.';
  }

  return null;
}

function buildCodexArgs(model: string): string[] {
  return ['exec', '--model', model, '--approval-mode', 'auto', '--non-interactive', '-'];
}

function formatFailure(stderr: string, exitCode: number | null): string {
  const authError = detectAuthError(stderr);
  if (authError) {
    return authError;
  }

  const trimmed = stderr.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }

  return `Codex CLI exited with code ${exitCode ?? 'unknown'}.`;
}

export function createCodexBackend(): IAgentBackend {
  return {
    async run(prompt: string, repoPath: string, sessionId: string): Promise<AgentResult> {
      const model = process.env.AGENT_MODEL;
      if (!model) {
        return { success: false, error: 'Missing required environment variable: AGENT_MODEL' };
      }

      // Codex authentication must already exist on the host environment via `codex auth`.
      return new Promise<AgentResult>((resolve) => {
        const child = spawn('codex', buildCodexArgs(model), {
          cwd: repoPath,
          env: process.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });

        let stderrOutput = '';

        child.stdout.on('data', (chunk: Buffer) => {
          console.info(`[codex:${sessionId}] ${chunk.toString().trimEnd()}`);
        });

        child.stderr.on('data', (chunk: Buffer) => {
          const text = chunk.toString();
          stderrOutput += text;
          console.error(`[codex:${sessionId}] ${text.trimEnd()}`);
        });

        child.on('error', (error) => {
          const authError = detectAuthError(error.message);
          resolve({
            success: false,
            error: authError ?? `Failed to start Codex CLI: ${error.message}`,
          });
        });

        child.on('close', (code) => {
          if (code === 0) {
            resolve({ success: true });
            return;
          }

          resolve({
            success: false,
            error: formatFailure(stderrOutput, code),
          });
        });

        child.stdin.write(prompt);
        child.stdin.end();
      });
    },
  };
}
