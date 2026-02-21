import { EventEmitter } from 'node:events';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface SpawnPlan {
  command: string;
  exitCode: number | null;
  stdout?: string;
  stderr?: string;
}

const { spawnMock, mkdtempMock, readFileMock, rmMock, spawnPlans } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  mkdtempMock: vi.fn(),
  readFileMock: vi.fn(),
  rmMock: vi.fn(),
  spawnPlans: [] as SpawnPlan[],
}));

vi.mock('node:child_process', () => ({
  spawn: spawnMock,
}));

vi.mock('node:fs/promises', () => ({
  mkdtemp: mkdtempMock,
  readFile: readFileMock,
  rm: rmMock,
}));

import { createCopilotBackend } from '../../src/agents/copilot';

function queueSpawn(plan: SpawnPlan): void {
  spawnPlans.push(plan);
}

describe('copilot backend', () => {
  beforeEach(() => {
    process.env.AGENT_MODEL = 'gpt-4o';
    spawnPlans.length = 0;

    spawnMock.mockReset();
    spawnMock.mockImplementation((command: string) => {
      const plan = spawnPlans.shift();
      if (!plan) {
        throw new Error(`Unexpected spawn command: ${command}`);
      }
      if (plan.command !== command) {
        throw new Error(`Expected spawn command ${plan.command} but got ${command}`);
      }

      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        stdin: { write: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
      };

      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stdin = { write: vi.fn(), end: vi.fn() };

      setTimeout(() => {
        if (plan.stdout) {
          child.stdout.emit('data', Buffer.from(plan.stdout));
        }
        if (plan.stderr) {
          child.stderr.emit('data', Buffer.from(plan.stderr));
        }
        child.emit('close', plan.exitCode);
      }, 0);

      return child;
    });

    mkdtempMock.mockReset();
    mkdtempMock.mockResolvedValue('/tmp/copilot-test-dir');
    readFileMock.mockReset();
    readFileMock.mockResolvedValue('echo "ok"');
    rmMock.mockReset();
    rmMock.mockResolvedValue(undefined);

    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    delete process.env.AGENT_MODEL;
    vi.restoreAllMocks();
  });

  it('uses Copilot SDK path when available', async () => {
    queueSpawn({
      command: 'node',
      exitCode: 0,
      stdout: '{"ok":true}\n',
    });

    const backend = createCopilotBackend();
    await expect(backend.run('Do the task', '/tmp/repo', 'session-1')).resolves.toEqual({ success: true });
    expect(spawnMock).toHaveBeenCalledTimes(1);
    expect(spawnMock).toHaveBeenCalledWith(
      'node',
      expect.any(Array),
      expect.objectContaining({ cwd: process.cwd() })
    );
  });

  it('falls back to gh copilot suggest only when SDK is unavailable', async () => {
    queueSpawn({
      command: 'node',
      exitCode: 1,
      stdout: '{"ok":false,"unavailable":true,"error":"Copilot SDK requires Node.js >=20"}\n',
    });
    queueSpawn({ command: 'gh', exitCode: 0 });
    queueSpawn({ command: 'bash', exitCode: 0 });

    const backend = createCopilotBackend();
    await expect(backend.run('Do the task', '/tmp/repo', 'session-2')).resolves.toEqual({ success: true });

    expect(spawnMock.mock.calls.map((call) => call[0])).toEqual(['node', 'gh', 'bash']);
    expect(readFileMock).toHaveBeenCalledTimes(1);
  });

  it('returns explicit auth failure for SDK auth errors without fallback', async () => {
    queueSpawn({
      command: 'node',
      exitCode: 1,
      stdout: '{"ok":false,"unavailable":false,"error":"unauthorized"}\n',
    });

    const backend = createCopilotBackend();
    await expect(backend.run('Do the task', '/tmp/repo', 'session-3')).resolves.toEqual({
      success: false,
      error: 'Copilot authentication failed. Run `gh auth login` and ensure Copilot access on the host.',
    });

    expect(spawnMock).toHaveBeenCalledTimes(1);
  });
});
