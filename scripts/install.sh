#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "This script must be run as root."
  exit 1
fi

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

prompt_choice() {
  local prompt="$1"
  local option_a="$2"
  local option_b="$3"
  local value=""

  while true; do
    read -r -p "${prompt} " value
    value="$(echo "${value}" | tr '[:upper:]' '[:lower:]')"

    if [[ "${value}" == "${option_a}" || "${value}" == "${option_b}" ]]; then
      echo "${value}"
      return 0
    fi

    echo "Invalid value. Enter ${option_a} or ${option_b}."
  done
}

prompt_required() {
  local var_name="$1"
  local description="$2"
  local example="$3"
  local value=""

  while true; do
    echo "${description}"
    echo "Example: ${example}"
    read -r -p "${var_name}: " value

    if [[ -n "${value}" ]]; then
      printf -v "${var_name}" '%s' "${value}"
      return 0
    fi

    echo "${var_name} is required."
  done
}

prompt_default() {
  local var_name="$1"
  local description="$2"
  local example="$3"
  local default_value="$4"
  local value=""

  echo "${description}"
  echo "Example: ${example}"
  read -r -p "${var_name} [${default_value}]: " value
  value="${value:-${default_value}}"
  printf -v "${var_name}" '%s' "${value}"
}

prompt_optional() {
  local var_name="$1"
  local description="$2"
  local example="$3"
  local value=""

  echo "${description}"
  echo "Example: ${example}"
  read -r -p "${var_name} (optional): " value
  printf -v "${var_name}" '%s' "${value}"
}

write_env_var() {
  local key="$1"
  local value="$2"
  printf '%s=%q\n' "${key}" "${value}"
}

echo "Checking operating system..."
if [[ -f /etc/rocky-release ]]; then
  OS_NAME="Rocky Linux"
  OS_VERSION="$(cat /etc/rocky-release)"
elif [[ -f /etc/centos-release ]]; then
  OS_NAME="CentOS"
  OS_VERSION="$(cat /etc/centos-release)"
else
  echo "Unsupported OS. This installer supports only CentOS and Rocky Linux."
  exit 1
fi

echo "Detected OS: ${OS_NAME}"
echo "Version: ${OS_VERSION}"

echo "Installing system dependencies..."
dnf install -y git sqlite curl tar chrony gcc make python3
systemctl enable --now chronyd

NTP_SYNC="$(timedatectl show --property=NTPSynchronized --value || true)"
if [[ "${NTP_SYNC}" != "yes" ]]; then
  echo "WARNING: System time is not synchronized (timedatectl NTPSynchronized=${NTP_SYNC})."
fi

echo "Installing Node.js via nvm..."
export NVM_DIR="/root/.nvm"
curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
# shellcheck disable=SC1091
source "${NVM_DIR}/nvm.sh"
nvm install --lts
nvm use --lts

cat > /etc/profile.d/nvm.sh <<'NVM_PROFILE'
export NVM_DIR="/root/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh"
NVM_PROFILE
chmod 644 /etc/profile.d/nvm.sh

echo "Installing GitHub CLI..."
dnf install -y 'dnf-command(config-manager)'
dnf config-manager --add-repo https://cli.github.com/packages/rpm/gh-cli.repo
dnf install -y gh

echo "Installing GitLab CLI..."
GLAB_VERSION="$(curl -fsSL https://gitlab.com/api/v4/projects/gitlab-org%2Fcli/releases/permalink/latest | sed -n 's/.*"tag_name":"\([^"]*\)".*/\1/p' | head -n1)"
if [[ -z "${GLAB_VERSION}" ]]; then
  echo "Failed to determine latest glab version."
  exit 1
fi

ARCH="$(uname -m)"
case "${ARCH}" in
  x86_64) GLAB_ARCH="x86_64" ;;
  aarch64|arm64) GLAB_ARCH="arm64" ;;
  *)
    echo "Unsupported architecture for glab: ${ARCH}"
    exit 1
    ;;
esac

GLAB_TARBALL="glab_${GLAB_VERSION#v}_Linux_${GLAB_ARCH}.tar.gz"
GLAB_URL="https://gitlab.com/gitlab-org/cli/-/releases/${GLAB_VERSION}/downloads/${GLAB_TARBALL}"
rm -rf /tmp/glab-install
mkdir -p /tmp/glab-install
curl -fsSL -o "/tmp/${GLAB_TARBALL}" "${GLAB_URL}"
tar -xzf "/tmp/${GLAB_TARBALL}" -C /tmp/glab-install
GLAB_BIN="$(find /tmp/glab-install -type f -name glab | head -n1)"
if [[ -z "${GLAB_BIN}" ]]; then
  echo "Failed to extract glab binary."
  exit 1
fi
install -m 0755 "${GLAB_BIN}" /usr/local/bin/glab
rm -rf /tmp/glab-install "/tmp/${GLAB_TARBALL}"

echo "Installing act..."
ACT_VERSION="$(curl -fsSL https://api.github.com/repos/nektos/act/releases/latest | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -n1)"
if [[ -z "${ACT_VERSION}" ]]; then
  echo "Failed to determine latest act version."
  exit 1
fi

case "${ARCH}" in
  x86_64) ACT_ARCH="x86_64" ;;
  aarch64|arm64) ACT_ARCH="arm64" ;;
  *)
    echo "Unsupported architecture for act: ${ARCH}"
    exit 1
    ;;
esac

ACT_TARBALL="act_${ACT_VERSION#v}_Linux_${ACT_ARCH}.tar.gz"
ACT_URL="https://github.com/nektos/act/releases/download/${ACT_VERSION}/${ACT_TARBALL}"
rm -rf /tmp/act-install
mkdir -p /tmp/act-install
curl -fsSL -o "/tmp/${ACT_TARBALL}" "${ACT_URL}"
tar -xzf "/tmp/${ACT_TARBALL}" -C /tmp/act-install
ACT_BIN="$(find /tmp/act-install -type f -name act | head -n1)"
if [[ -z "${ACT_BIN}" ]]; then
  echo "Failed to extract act binary."
  exit 1
fi
install -m 0755 "${ACT_BIN}" /usr/local/bin/act
rm -rf /tmp/act-install "/tmp/${ACT_TARBALL}"

PLATFORM="$(prompt_choice 'Which platform? (github/gitlab)' 'github' 'gitlab')"
AGENT="$(prompt_choice 'Which AI agent? (codex/copilot)' 'codex' 'copilot')"

if [[ "${AGENT}" == "codex" ]]; then
  echo "Installing Codex CLI..."
  npm install -g @openai/codex-sdk
fi

if [[ "${AGENT}" == "codex" ]]; then
  echo "Available Codex models:"
  echo "1) o4-mini  — fast, efficient, recommended"
  echo "2) o3       — more capable, slower"

  while true; do
    read -r -p "Select Codex model (1-2): " MODEL_SELECTION
    case "${MODEL_SELECTION}" in
      1) AGENT_MODEL="o4-mini"; break ;;
      2) AGENT_MODEL="o3"; break ;;
      *) echo "Invalid selection. Enter 1 or 2." ;;
    esac
  done
else
  echo "Available Copilot models:"
  echo "1) gpt-4o            — fast and capable, recommended"
  echo "2) gpt-4.1           — latest GPT-4 class"
  echo "3) claude-sonnet-4-5 — Anthropic model via Copilot"
  echo "4) gemini-2.0-flash  — Google model via Copilot"
  echo "Note: model availability depends on your Copilot subscription tier"

  while true; do
    read -r -p "Select Copilot model (1-4): " MODEL_SELECTION
    case "${MODEL_SELECTION}" in
      1) AGENT_MODEL="gpt-4o"; break ;;
      2) AGENT_MODEL="gpt-4.1"; break ;;
      3) AGENT_MODEL="claude-sonnet-4-5"; break ;;
      4) AGENT_MODEL="gemini-2.0-flash"; break ;;
      *) echo "Invalid selection. Enter 1, 2, 3, or 4." ;;
    esac
  done
fi

prompt_required BOT_HANDLE "The trigger handle (without @). Must be a mentionable GitHub/GitLab user account." "my-bot"
prompt_required REVIEWER_USERNAME "GitHub/GitLab username to request PR reviews from." "reviewer-user"
prompt_required WEBHOOK_SECRET "Secret token you will set on your webhook. Generate a random string." "change-me-random-secret"
prompt_required REPO_PATH "Absolute path where the target repo is checked out on this machine." "/opt/target-repo"
prompt_required REPO_REMOTE "Git remote URL of the target repo." "git@github.com:owner/repo.git"
prompt_optional AGENT_SYSTEM_PROMPT "Custom instructions prepended to every agent prompt. Can be left blank." "Prefer small, focused pull requests."
prompt_default DEFAULT_BRANCH "Base branch for PRs." "main" "main"
prompt_default SQLITE_PATH "Path for SQLite DB file." "/opt/gitAgent/data/agent.db" "/opt/gitAgent/data/agent.db"
prompt_default PORT "HTTP port for Express." "3000" "3000"
prompt_default LOG_LEVEL "Log level: debug/info/warn/error." "info" "info"

if [[ "${PLATFORM}" == "github" ]]; then
  prompt_required GITHUB_APP_ID "GitHub App ID." "123456"
  prompt_required GITHUB_APP_PRIVATE_KEY_PATH "Absolute path to your GitHub App .pem private key file on this machine." "/opt/gitAgent/secrets/github-app.pem"
  prompt_required GITHUB_APP_INSTALLATION_ID "GitHub App installation ID." "654321"
  prompt_required GITHUB_APP_CLIENT_ID "GitHub App client ID." "Iv1.1234567890abcdef"
else
  prompt_required GITLAB_APP_ID "GitLab application ID." "application-id"
  prompt_required GITLAB_APP_SECRET "GitLab application secret." "application-secret"
  prompt_required GITLAB_BOT_TOKEN "GitLab bot token." "glpat-xxxx"
  prompt_required GITLAB_WEBHOOK_SECRET "GitLab webhook secret." "gitlab-webhook-secret"
fi

echo "Configuring git identity..."
git config --global user.email "${BOT_HANDLE}@agent.me"
git config --global user.name "${BOT_HANDLE}"

echo "Building application..."
cd "${APP_DIR}"
npm ci
npm run build

echo "Initializing database..."
mkdir -p "$(dirname "${SQLITE_PATH}")"
node dist/db/migrations.js

echo "Writing environment file..."
mkdir -p /etc/gitAgent
ENV_FILE="/etc/gitAgent/gitAgent.env"
{
  write_env_var PLATFORM "${PLATFORM}"
  write_env_var AGENT "${AGENT}"
  write_env_var BOT_HANDLE "${BOT_HANDLE}"
  write_env_var REVIEWER_USERNAME "${REVIEWER_USERNAME}"
  write_env_var WEBHOOK_SECRET "${WEBHOOK_SECRET}"
  write_env_var REPO_PATH "${REPO_PATH}"
  write_env_var REPO_REMOTE "${REPO_REMOTE}"
  write_env_var AGENT_SYSTEM_PROMPT "${AGENT_SYSTEM_PROMPT}"
  write_env_var AGENT_MODEL "${AGENT_MODEL}"
  write_env_var DEFAULT_BRANCH "${DEFAULT_BRANCH}"
  write_env_var SQLITE_PATH "${SQLITE_PATH}"
  write_env_var PORT "${PORT}"
  write_env_var LOG_LEVEL "${LOG_LEVEL}"

  if [[ "${PLATFORM}" == "github" ]]; then
    write_env_var GITHUB_APP_ID "${GITHUB_APP_ID}"
    write_env_var GITHUB_APP_PRIVATE_KEY_PATH "${GITHUB_APP_PRIVATE_KEY_PATH}"
    write_env_var GITHUB_APP_INSTALLATION_ID "${GITHUB_APP_INSTALLATION_ID}"
    write_env_var GITHUB_APP_CLIENT_ID "${GITHUB_APP_CLIENT_ID}"
  else
    write_env_var GITLAB_APP_ID "${GITLAB_APP_ID}"
    write_env_var GITLAB_APP_SECRET "${GITLAB_APP_SECRET}"
    write_env_var GITLAB_BOT_TOKEN "${GITLAB_BOT_TOKEN}"
    write_env_var GITLAB_WEBHOOK_SECRET "${GITLAB_WEBHOOK_SECRET}"
  fi
} > "${ENV_FILE}"

chmod 600 "${ENV_FILE}"
chown root:root "${ENV_FILE}"

echo "Configuring systemd service..."
cat > /etc/systemd/system/gitAgent.service <<'SERVICE_FILE'
[Unit]
Description=GitAgent AI Coding Bot
After=network.target

[Service]
Type=simple
User=root
WorkingDirectory=/opt/gitAgent
EnvironmentFile=/etc/gitAgent/gitAgent.env
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
SERVICE_FILE

chmod 644 /etc/systemd/system/gitAgent.service
systemctl daemon-reload
systemctl enable gitAgent
systemctl start gitAgent
SERVICE_STATUS="$(systemctl is-active gitAgent || true)"
echo "gitAgent service status: ${SERVICE_STATUS}"

echo "Health check response:"
curl -s "http://localhost:${PORT}/health"
echo

echo "============================================================"
echo "MANUAL STEPS REQUIRED BEFORE THE BOT WILL WORK"
echo "============================================================"
echo "These cannot be automated. Complete them before testing."
echo
echo "[ ] 1. Authenticate the platform CLI:"
echo "       GitHub:  gh auth login"
echo "       GitLab:  glab auth login"
echo
echo "[ ] 2. Authenticate the AI agent CLI:"
echo "       Codex:   codex auth  (or follow OpenAI Codex auth docs)"
echo "       Copilot: Already handled by gh auth login above."
echo "                Ensure your GitHub account has an active Copilot subscription."
echo
echo "[ ] 3. Configure the webhook on your repo:"
echo "       URL:    http(s)://YOUR_HOST:PORT/webhook"
echo "       Secret: (the WEBHOOK_SECRET you entered above)"
echo "       Events: Issues, Issue comments, Pull requests,"
echo "               Pull request review comments (GitHub)"
echo "               Issues events, Comments, Merge request events (GitLab)"
echo
echo "[ ] 4. If using GitHub: ensure your GitHub App is installed on the target repo"
echo "       and that the private key .pem file is at the path you entered."
echo "============================================================"
