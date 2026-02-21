import { readFileSync } from 'node:fs';

import { createAppAuth } from '@octokit/auth-app';

function getRequiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required GitHub auth environment variable: ${name}`);
  }
  return value;
}

const githubAppId = getRequiredEnv('GITHUB_APP_ID');
const githubInstallationId = getRequiredEnv('GITHUB_APP_INSTALLATION_ID');
const privateKeyPath = getRequiredEnv('GITHUB_APP_PRIVATE_KEY_PATH');

const githubPrivateKey = (() => {
  try {
    return readFileSync(privateKeyPath, 'utf8');
  } catch (error) {
    throw new Error(
      `Failed to read GITHUB_APP_PRIVATE_KEY_PATH (${privateKeyPath}): ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
})();

const auth = createAppAuth({
  appId: githubAppId,
  privateKey: githubPrivateKey,
});

let installationToken: string | null = null;
let installationTokenExpiresAt = 0;

export async function getInstallationToken(): Promise<string> {
  const now = Date.now();

  if (installationToken && installationTokenExpiresAt - now > 5 * 60 * 1000) {
    return installationToken;
  }

  const installationAuth = await auth({
    type: 'installation',
    installationId: githubInstallationId,
  });

  installationToken = installationAuth.token;
  const parsedExpiry = Date.parse(installationAuth.expiresAt ?? '');
  installationTokenExpiresAt = Number.isFinite(parsedExpiry)
    ? parsedExpiry
    : now + 55 * 60 * 1000;

  return installationToken;
}
