import { readFile } from 'node:fs/promises';

import { createAppAuth } from '@octokit/auth-app';

import type { AppConfig } from '../config';

export interface PlatformAuthCheck {
  ok: boolean;
  warning?: string;
}

async function getGitHubInstallationToken(config: AppConfig): Promise<string> {
  if (config.platform !== 'github') {
    throw new Error('GitHub token requested for non-GitHub platform.');
  }

  const privateKey = await readFile(config.github.privateKeyPath, 'utf8');
  const auth = createAppAuth({
    appId: config.github.appId,
    privateKey,
  });

  const installationAuth = await auth({
    type: 'installation',
    installationId: config.github.installationId,
  });

  return installationAuth.token;
}

async function checkGitHub(config: AppConfig): Promise<PlatformAuthCheck> {
  const apiBaseUrl = process.env.GITHUB_API_BASE_URL ?? 'https://api.github.com';

  try {
    const token = await getGitHubInstallationToken(config);
    const response = await fetch(`${apiBaseUrl}/app`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'User-Agent': 'gitagent-healthcheck',
      },
    });

    if (!response.ok) {
      return {
        ok: false,
        warning: `GitHub auth check failed (${response.status} ${response.statusText}).`,
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      warning: `GitHub auth check failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

async function checkGitLab(config: AppConfig): Promise<PlatformAuthCheck> {
  if (config.platform !== 'gitlab') {
    return {
      ok: false,
      warning: 'GitLab auth check called for non-GitLab platform.',
    };
  }

  try {
    const response = await fetch(`${config.gitlab.apiBaseUrl}/user`, {
      headers: {
        'PRIVATE-TOKEN': config.gitlab.botToken,
      },
    });

    if (!response.ok) {
      return {
        ok: false,
        warning: `GitLab auth check failed (${response.status} ${response.statusText}).`,
      };
    }

    return { ok: true };
  } catch (error) {
    return {
      ok: false,
      warning: `GitLab auth check failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

export async function checkPlatformAuth(config: AppConfig): Promise<PlatformAuthCheck> {
  if (config.platform === 'github') {
    return checkGitHub(config);
  }

  return checkGitLab(config);
}
