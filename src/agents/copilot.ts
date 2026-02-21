import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';

import type { AgentResult, IAgentBackend } from './types';

const AUTH_ERROR_PATTERNS = [
  /not logged in/i,
  /not authenticated/i,
  /authentication required/i,
  /failed to authenticate/i,
  /unauthorized/i,
  /forbidden/i,
  /invalid token/i,
  /login required/i,
  /gh auth login/i,
  /copilot subscription/i,
  /not entitled/i,
];

const SDK_UNAVAILABLE_PATTERNS = [
  /copilot sdk requires node\.js >=20/i,
  /requires node\.js 20/i,
  /err_module_not_found/i,
  /cannot find package '@github\/copilot-sdk'/i,
  /cannot find module '@github\/copilot-sdk'/i,
  /failed to start copilot cli/i,
  /enoent.*copilot/i,
];

const COPILOT_SDK_RUNNER_SCRIPT = `
const [model, workingDirectory, sdkSessionId] = process.argv.slice(2);
let prompt = '';

for await (const chunk of process.stdin) {
  prompt += chunk.toString();
}

const nodeMajor = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
if (!Number.isNaN(nodeMajor) && nodeMajor < 20) {
  process.stdout.write(JSON.stringify({
    ok: false,
    unavailable: true,
    error: \`Copilot SDK requires Node.js >=20 (current \${process.versions.node}).\`,
  }));
  process.exit(2);
}

let client;
let session;

try {
  // Copilot SDK relies on host authentication context established via gh auth login.
  const { CopilotClient } = await import('@github/copilot-sdk');

  client = new CopilotClient();
  await client.start();
  session = await client.createSession({
    sessionId: sdkSessionId,
    model,
    workingDirectory,
    infiniteSessions: { enabled: false },
    onPermissionRequest: () => ({ kind: 'approved' }),
  });

  await session.sendAndWait({ prompt }, 600000);
  process.stdout.write(JSON.stringify({ ok: true }));
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stdout.write(
    JSON.stringify({
      ok: false,
      unavailable:
        /ERR_MODULE_NOT_FOUND|Cannot find package '@github\\\\/copilot-sdk'|Cannot find module '@github\\\\/copilot-sdk'|requires Node\\\\.js|Failed to start Copilot CLI|ENOENT/i.test(
          message
        ),
      error: message,
    })
  );
  process.exit(1);
} finally {
  if (session) {
    await session.destroy().catch(() => undefined);
  }
  if (client) {
    await client.stop().catch(() => undefined);
  }
}
`;

function detectAuthError(message: string): string | null {
  if (AUTH_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return 'Copilot authentication failed. Run `gh auth login` and ensure Copilot access on the host.';
  }

  return null;
}

function detectSdkUnavailable(message: string): boolean {
  return SDK_UNAVAILABLE_PATTERNS.some((pattern) => pattern.test(message));
}

function withModelHint(prompt: string, model: string): string {
  return `[Preferred Copilot model: ${model}]\n\n${prompt}`;
}

interface ProcessRunResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

interface CopilotSdkRunnerPayload {
  ok: boolean;
  unavailable?: boolean;
  error?: string;
}

interface CopilotSdkRunResult {
  success: boolean;
  unavailable: boolean;
  error?: string;
}

function parseCopilotSdkPayload(stdout: string): CopilotSdkRunnerPayload | null {
  const lines = stdout
    .trim()
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      return JSON.parse(lines[index] as string) as CopilotSdkRunnerPayload;
    } catch {
      continue;
    }
  }

  return null;
}

function runProcess(
  command: string,
  args: string[],
  cwd: string,
  sessionId: string,
  prefix: string,
  stdinInput?: string
): Promise<ProcessRunResult> {
  return new Promise<ProcessRunResult>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: process.env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdoutOutput = '';
    let stderrOutput = '';

    child.stdout.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      stdoutOutput += text;
      console.info(`[${prefix}:${sessionId}] ${text.trimEnd()}`);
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
      resolve({ exitCode: code, stdout: stdoutOutput, stderr: stderrOutput });
    });

    if (stdinInput !== undefined) {
      child.stdin.write(stdinInput);
    }
    child.stdin.end();
  });
}

async function runCopilotSdk(
  prompt: string,
  repoPath: string,
  sessionId: string,
  model: string
): Promise<CopilotSdkRunResult> {
  try {
    const sdkRun = await runProcess(
      'node',
      ['--input-type=module', '--eval', COPILOT_SDK_RUNNER_SCRIPT, model, repoPath, sessionId],
      process.cwd(),
      sessionId,
      'copilot-sdk',
      prompt
    );

    const payload = parseCopilotSdkPayload(sdkRun.stdout);
    if (sdkRun.exitCode === 0 && payload?.ok) {
      return { success: true, unavailable: false };
    }

    const message = payload?.error ?? (sdkRun.stderr.trim() || 'Copilot SDK invocation failed.');
    const authError = detectAuthError(`${message}\n${sdkRun.stderr}`);
    if (authError) {
      return { success: false, unavailable: false, error: authError };
    }

    const unavailable = payload?.unavailable === true || detectSdkUnavailable(`${message}\n${sdkRun.stderr}`);
    return { success: false, unavailable, error: message };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    const authError = detectAuthError(message);
    if (authError) {
      return { success: false, unavailable: false, error: authError };
    }

    return { success: false, unavailable: detectSdkUnavailable(message), error: message };
  }
}

async function runCopilotFallback(
  prompt: string,
  repoPath: string,
  sessionId: string,
  model: string,
  sdkUnavailableReason?: string
): Promise<AgentResult> {
  const tempDir = await mkdtemp(join(tmpdir(), 'gitagent-copilot-'));
  const shellOutPath = join(tempDir, 'suggested-command.sh');
  const sdkContextPrefix = sdkUnavailableReason
    ? `Copilot SDK unavailable (${sdkUnavailableReason}). `
    : '';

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
        error: authError ?? `${sdkContextPrefix}${suggestError}`,
      };
    }

    const suggestedCommand = (await readFile(shellOutPath, 'utf8')).trim();
    if (!suggestedCommand) {
      return {
        success: false,
        error:
          `${sdkContextPrefix}Copilot did not produce an executable command. ` +
          'This host fallback requires shell command output.',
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
      error: authError ?? `${sdkContextPrefix}${commandError}`,
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

export function createCopilotBackend(): IAgentBackend {
  return {
    async run(prompt: string, repoPath: string, sessionId: string): Promise<AgentResult> {
      const model = process.env.AGENT_MODEL;
      if (!model) {
        return { success: false, error: 'Missing required environment variable: AGENT_MODEL' };
      }

      const sdkResult = await runCopilotSdk(prompt, repoPath, sessionId, model);
      if (sdkResult.success) {
        return { success: true };
      }

      if (!sdkResult.unavailable) {
        return {
          success: false,
          error: sdkResult.error ?? 'Copilot SDK invocation failed.',
        };
      }

      // SDK-first path: only fall back when SDK invocation is unavailable at runtime.
      // Authentication must already exist on the host via `gh auth login` with Copilot entitlement.
      try {
        return await runCopilotFallback(prompt, repoPath, sessionId, model, sdkResult.error);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        const authError = detectAuthError(message);
        return {
          success: false,
          error: authError ?? `Copilot backend failed: ${message}`,
        };
      }
    },
  };
}
