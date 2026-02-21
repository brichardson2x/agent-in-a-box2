import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';

import type { AgentResult, IAgentBackend } from './types';

const AUTH_ERROR_PATTERNS = [
  /not logged in/i,
  /authentication required/i,
  /failed to authenticate/i,
  /unauthorized/i,
  /copilot subscription/i,
  /not entitled/i,
];

function detectAuthError(message: string): string | null {
  if (AUTH_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return 'Copilot authentication failed. Run `gh auth login` and ensure Copilot access on the host.';
  }

  return null;
}

function withModelHint(prompt: string, model: string): string {
  return `[Preferred Copilot model: ${model}]\n\n${prompt}`;
}

interface ProcessRunResult {
  exitCode: number | null;
  stderr: string;
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  sessionId: string,
  prefix: string
): Promise<ProcessRunResult> {
  return new Promise<ProcessRunResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrOutput = '';

    child.stdout.on('data', (chunk: Buffer) => {
      console.info(`[${prefix}:${sessionId}] ${chunk.toString().trimEnd()}`);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stderrOutput += text;
      console.error(`[${prefix}:${sessionId}] ${text.trimEnd()}`);
    });

    child.on('error', (error) => {
      reject(error);
    });

    child.on('close', (code) => {
      resolve({ exitCode: code, stderr: stderrOutput });
    });
  });
}

export function createCopilotBackend(): IAgentBackend {
  return {
    async run(prompt: string, repoPath: string, sessionId: string): Promise<AgentResult> {
      const model = process.env.AGENT_MODEL;
      if (!model) {
        return { success: false, error: 'Missing required environment variable: AGENT_MODEL' };
      }

      // SDK integration is environment-dependent; this host-auth fallback uses `gh copilot suggest`.
      // Authentication must already exist on the host via `gh auth login` with Copilot entitlement.
      const tempDir = await mkdtemp(join(tmpdir(), 'gitagent-copilot-'));
      const shellOutPath = join(tempDir, 'suggested-command.sh');

      try {
        const suggestRun = await runProcess(
          'gh',
          ['copilot', 'suggest', '-t', 'shell', '--shell-out', shellOutPath, withModelHint(prompt, model)],
          repoPath,
          sessionId,
          'copilot-suggest'
        );

        if (suggestRun.exitCode !== 0) {
          const authError = detectAuthError(suggestRun.stderr);
          const suggestError = suggestRun.stderr.trim() || 'Copilot suggest command failed.';
          return {
            success: false,
            error: authError ?? suggestError,
          };
        }

        const suggestedCommand = (await readFile(shellOutPath, 'utf8')).trim();
        if (!suggestedCommand) {
          return {
            success: false,
            error:
              'Copilot did not produce an executable command. This host fallback requires shell command output.',
          };
        }

        const executeRun = await runProcess(
          'bash',
          ['-lc', suggestedCommand],
          repoPath,
          sessionId,
          'copilot-exec'
        );

        if (executeRun.exitCode === 0) {
          return { success: true };
        }

        const authError = detectAuthError(executeRun.stderr);
        const commandError =
          executeRun.stderr.trim() ||
          `Copilot-generated command exited with code ${executeRun.exitCode ?? 'unknown'}.`;
        return {
          success: false,
          error: authError ?? commandError,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        const authError = detectAuthError(message);
        return {
          success: false,
          error: authError ?? `Copilot backend failed: ${message}`,
        };
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    },
  };
}
