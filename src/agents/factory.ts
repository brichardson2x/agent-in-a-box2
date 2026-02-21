import { createRequire } from 'node:module';

import type { Agent } from '../config';

import type { IAgentBackend } from './types';

const requireModule = createRequire(__filename);

export function createAgentBackend(agent: Agent = process.env.AGENT as Agent): IAgentBackend {
  if (agent === 'codex') {
    const { createCodexBackend } = requireModule('./codex') as {
      createCodexBackend: () => IAgentBackend;
    };
    return createCodexBackend();
  }

  if (agent === 'copilot') {
    const { createCopilotBackend } = requireModule('./copilot') as {
      createCopilotBackend: () => IAgentBackend;
    };
    return createCopilotBackend();
  }

  throw new Error(`Unsupported AGENT value: ${agent}`);
}
