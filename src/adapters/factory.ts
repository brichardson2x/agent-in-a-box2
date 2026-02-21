import { createRequire } from 'node:module';

import type { Platform } from '../config';

import type { IPlatformAdapter } from './types';

const requireModule = createRequire(__filename);

export function createPlatformAdapter(platform: Platform = process.env.PLATFORM as Platform): IPlatformAdapter {
  if (platform === 'github') {
    const { createGitHubAdapter } = requireModule('./github') as {
      createGitHubAdapter: () => IPlatformAdapter;
    };
    return createGitHubAdapter();
  }

  if (platform === 'gitlab') {
    const { createGitLabAdapter } = requireModule('./gitlab') as {
      createGitLabAdapter: () => IPlatformAdapter;
    };
    return createGitLabAdapter();
  }

  throw new Error(`Unsupported PLATFORM value: ${platform}`);
}
