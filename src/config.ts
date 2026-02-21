export type Platform = 'github' | 'gitlab';
export type Agent = 'codex' | 'copilot';

interface BaseConfig {
  platform: Platform;
  agent: Agent;
  botHandle: string;
  reviewerUsername: string;
  webhookSecret: string;
  repoPath: string;
  repoRemote: string;
  agentSystemPrompt: string;
  agentModel: string;
  defaultBranch: string;
  sqlitePath: string;
  port: number;
  logLevel: 'debug' | 'info' | 'warn' | 'error';
}

interface GithubConfig extends BaseConfig {
  platform: 'github';
  github: {
    appId: string;
    privateKeyPath: string;
    installationId: string;
    clientId: string;
  };
}

interface GitlabConfig extends BaseConfig {
  platform: 'gitlab';
  gitlab: {
    appId: string;
    appSecret: string;
    botToken: string;
    webhookSecret: string;
    apiBaseUrl: string;
  };
}

export type AppConfig = GithubConfig | GitlabConfig;

const REQUIRED_ALWAYS = [
  'PLATFORM',
  'AGENT',
  'BOT_HANDLE',
  'REVIEWER_USERNAME',
  'WEBHOOK_SECRET',
  'REPO_PATH',
  'REPO_REMOTE',
  'AGENT_MODEL',
] as const;

const REQUIRED_GITHUB = [
  'GITHUB_APP_ID',
  'GITHUB_APP_PRIVATE_KEY_PATH',
  'GITHUB_APP_INSTALLATION_ID',
  'GITHUB_APP_CLIENT_ID',
] as const;

const REQUIRED_GITLAB = [
  'GITLAB_APP_ID',
  'GITLAB_APP_SECRET',
  'GITLAB_BOT_TOKEN',
  'GITLAB_WEBHOOK_SECRET',
] as const;

function parsePlatform(value: string | undefined): Platform | null {
  if (value === 'github' || value === 'gitlab') {
    return value;
  }
  return null;
}

function parseAgent(value: string | undefined): Agent | null {
  if (value === 'codex' || value === 'copilot') {
    return value;
  }
  return null;
}

function parseLogLevel(value: string | undefined): 'debug' | 'info' | 'warn' | 'error' {
  if (value === 'debug' || value === 'info' || value === 'warn' || value === 'error') {
    return value;
  }
  return 'info';
}

function parsePort(value: string | undefined): number {
  if (!value) {
    return 3000;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 65535) {
    throw new Error(`Invalid PORT value: ${value}`);
  }

  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const missing: string[] = REQUIRED_ALWAYS.filter((name) => !env[name]);
  const platform = parsePlatform(env.PLATFORM);
  const agent = parseAgent(env.AGENT);

  if (!platform && env.PLATFORM) {
    throw new Error(`Invalid PLATFORM value: ${env.PLATFORM}`);
  }

  if (!agent && env.AGENT) {
    throw new Error(`Invalid AGENT value: ${env.AGENT}`);
  }

  if (platform === 'github') {
    missing.push(...REQUIRED_GITHUB.filter((name) => !env[name]));
  }

  if (platform === 'gitlab') {
    missing.push(...REQUIRED_GITLAB.filter((name) => !env[name]));
  }

  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }

  if (!platform || !agent) {
    throw new Error('PLATFORM and AGENT must be set before startup.');
  }

  const baseConfig: BaseConfig = {
    platform,
    agent,
    botHandle: env.BOT_HANDLE ?? '',
    reviewerUsername: env.REVIEWER_USERNAME ?? '',
    webhookSecret: env.WEBHOOK_SECRET ?? '',
    repoPath: env.REPO_PATH ?? '',
    repoRemote: env.REPO_REMOTE ?? '',
    agentSystemPrompt: env.AGENT_SYSTEM_PROMPT ?? '',
    agentModel: env.AGENT_MODEL ?? '',
    defaultBranch: env.DEFAULT_BRANCH ?? 'main',
    sqlitePath: env.SQLITE_PATH ?? './data/agent.db',
    port: parsePort(env.PORT),
    logLevel: parseLogLevel(env.LOG_LEVEL),
  };

  if (platform === 'github') {
    return {
      ...baseConfig,
      platform,
      github: {
        appId: env.GITHUB_APP_ID ?? '',
        privateKeyPath: env.GITHUB_APP_PRIVATE_KEY_PATH ?? '',
        installationId: env.GITHUB_APP_INSTALLATION_ID ?? '',
        clientId: env.GITHUB_APP_CLIENT_ID ?? '',
      },
    };
  }

  return {
    ...baseConfig,
    platform,
    gitlab: {
      appId: env.GITLAB_APP_ID ?? '',
      appSecret: env.GITLAB_APP_SECRET ?? '',
      botToken: env.GITLAB_BOT_TOKEN ?? '',
      webhookSecret: env.GITLAB_WEBHOOK_SECRET ?? '',
      apiBaseUrl: env.GITLAB_API_BASE_URL ?? 'https://gitlab.com/api/v4',
    },
  };
}
