# GitAgent — Specification Sheet (v2)
*AI-Powered Issue-to-PR Agent via Git Platform Webhooks*

---

## 1. System Overview

GitAgent is a self-hosted, single-tenant backend service that monitors a Git platform (GitHub or GitLab — selected at install time) for issue and PR comments containing a configured trigger handle. When the trigger is detected, Express immediately acknowledges the mention with a comment, builds a prompt, and hands it off entirely to the AI coding agent (OpenAI Codex or GitHub Copilot — selected at install time). The agent is responsible for all git operations, branch creation, pushing, and PR creation via CLI tools available on the host. Express only intervenes if the agent process exits with a failure, in which case it posts a failure comment. All conversation turns are tracked in a session tied to the issue and any PRs it spawns, enabling multi-turn collaboration.

---

## 2. Design Principles

- Single-tenant per box — one running instance serves one repo and one platform config
- Platform-agnostic interface — GitHub and GitLab supported via adapter pattern, one selected per deployment
- Agent-agnostic interface — Codex and Copilot supported, one selected per deployment
- No frontend — purely webhook-driven, all interaction happens in the Git platform UI
- Agent owns git operations — Express does not run git or gh/glab commands; the AI agent handles all of that via CLI tools on the host
- Express is minimal — receive webhook, post acknowledgment, build prompt, hand off to agent, post failure if agent exits non-zero
- Minimal services — SQLite for persistence, systemd for process management, no separate DB daemon
- Full host access — agent runs with full filesystem and network access on the isolated machine
- Single interactive install script — no .env file editing; all configuration collected interactively during install
- Env-var driven at runtime — all values written to a protected env file by the install script

---

## 3. Architecture

### 3.1 Runtime Stack

| Layer | Technology | Notes |
|---|---|---|
| Backend Runtime | Node.js + TypeScript | Express.js HTTP server |
| AI Agent — Option A | OpenAI Codex CLI (@openai/codex-sdk) | Spawned as child process, owns all git/CLI ops |
| AI Agent — Option B | GitHub Copilot SDK (@github/copilot-sdk) | Spawned or invoked in-process, owns all git/CLI ops |
| Git Platform — Option A | GitHub (via GitHub CLI + REST API) | Selected at install time |
| Git Platform — Option B | GitLab Cloud (via GitLab CLI + REST API) | Selected at install time |
| Persistence | SQLite via better-sqlite3 | Single file, no daemon required |
| Process Management | systemd | Express backend kept alive across reboots |
| OS Target | CentOS / Rocky Linux | Install script targets both |

### 3.2 Required Binaries (Host-Installed by Install Script)

| Binary | Purpose | Install Method |
|---|---|---|
| Node.js + npm | Runtime for Express backend | nvm (avoids dnf version lag) |
| git | Available for agent CLI use | dnf |
| GitHub CLI (gh) | Agent uses for GitHub API, PR creation, comments | Official RPM repo |
| GitLab CLI (glab) | Agent uses for GitLab API, MR creation, comments | Official binary |
| OpenAI Codex CLI | AI agent option A | npm install -g per OpenAI docs |
| act | Local GitHub Actions workflow runner for dev/testing | Binary from GitHub releases |
| sqlite3 | DB CLI for inspection/debugging | dnf |
| chrony / timedatectl | Time sync | dnf (chrony), timedatectl for verification |

### 3.3 Data Flow

- Git platform sends a webhook event (issue comment or PR comment) to Express
- Express validates webhook signature
- Express parses event — if `@BOT_HANDLE` not found in comment body as plain text, ignore and return 200
- Express resolves or creates a session in SQLite
- Express immediately posts an acknowledgment comment ("Message received, working on it...")
- Express builds a prompt: hardcoded baseline instructions + `AGENT_SYSTEM_PROMPT` + issue/PR context + session history + user message
- Express spawns the AI agent as a child process with the prompt and repo path
- Agent takes full ownership: reads/writes files, runs git commands, pushes branch, creates PR, requests review, posts updates — all via CLI tools on the host
- Express watches the agent process exit code only
- If agent exits non-zero: Express posts a failure comment in the originating thread
- If agent exits zero: Express appends the turn to session history and is done
- New PR created by agent is linked to the session — future mentions in that PR or the original issue continue the same session

### 3.4 Mention Detection

`BOT_HANDLE` is a plain text trigger string. The backend scans incoming comment bodies for `@BOT_HANDLE` as a text match. It is not tied to the platform's native mention or notification system. The handle you set should correspond to a real mentionable GitHub/GitLab user account (a dedicated bot account or your own) so that typing `@handle` in issues autocompletes for contributors. The GitHub/GitLab App identity (the `[bot]` account) is separate and is used only for posting comments and API operations — it cannot be @mentioned directly.

---

## 4. Environment Variables

All variables are collected interactively by the install script. No manual `.env` editing is required. The script only asks for variables relevant to the selected platform and agent.

### 4.1 Always Required

| Variable | Description |
|---|---|
| `PLATFORM` | Git platform: `github` or `gitlab` |
| `AGENT` | AI agent backend: `codex` or `copilot` |
| `BOT_HANDLE` | Plain text trigger handle (without @) — must match a mentionable user account |
| `REVIEWER_USERNAME` | Platform username to request PR review from on every PR |
| `WEBHOOK_SECRET` | Secret to validate incoming webhook payloads |
| `REPO_PATH` | Absolute path on host where the target repo is checked out |
| `REPO_REMOTE` | Git remote URL of the target repo |
| `AGENT_SYSTEM_PROMPT` | Custom instructions prepended to every agent prompt (in addition to hardcoded baseline) |
| `AGENT_MODEL` | LLM model name for the selected agent — install script lists available models and prompts selection |
| `DEFAULT_BRANCH` | Base branch for all PRs (default: `main`) |
| `SQLITE_PATH` | Path to SQLite DB file (default: `./data/agent.db`) |
| `PORT` | HTTP port for Express server (default: `3000`) |
| `LOG_LEVEL` | Logging verbosity: `debug`, `info`, `warn`, `error` (default: `info`) |

### 4.2 GitHub Only (PLATFORM=github)

| Variable | Description |
|---|---|
| `GITHUB_APP_ID` | App ID from GitHub App settings |
| `GITHUB_APP_PRIVATE_KEY_PATH` | Absolute path on host to the downloaded `.pem` private key file |
| `GITHUB_APP_INSTALLATION_ID` | Installation ID for the app installed on the target repo |
| `GITHUB_APP_CLIENT_ID` | Client ID from GitHub App settings |

### 4.3 GitLab Only (PLATFORM=gitlab)

| Variable | Description |
|---|---|
| `GITLAB_APP_ID` | Application ID from GitLab OAuth App settings |
| `GITLAB_APP_SECRET` | Application secret from GitLab OAuth App settings |
| `GITLAB_BOT_TOKEN` | Project/group access token with `api` and `write_repository` scopes, Developer role |
| `GITLAB_WEBHOOK_SECRET` | Secret token set on the GitLab webhook for payload validation |

### 4.4 Available Models (shown during install script model selection)

**Codex (AGENT=codex):**
- `o4-mini` — fast, efficient, recommended for most tasks
- `o3` — more capable, slower, higher cost

**Copilot (AGENT=copilot):**
- `gpt-4o` — fast and capable, default recommendation
- `gpt-4.1` — latest GPT-4 class model
- `claude-sonnet-4-5` — Anthropic model available via Copilot
- `gemini-2.0-flash` — Google model available via Copilot

> Note: Copilot model availability depends on your subscription tier. The install script displays this list and requires a selection — free text entry is not accepted.

---

## 5. Session Model

Sessions are the core persistence unit. A session ties together an originating issue, all PRs spawned from it, and the full conversation history passed to the agent on each invocation.

### 5.1 SQLite Schema — `sessions` table

| Column | Type | Description |
|---|---|---|
| `id` | TEXT PRIMARY KEY | UUID generated at session creation |
| `issue_id` | TEXT NOT NULL | Platform issue ID (e.g. `github-owner-repo-42`) |
| `pr_ids` | TEXT | JSON array of PR IDs associated with this session |
| `platform` | TEXT NOT NULL | `github` or `gitlab` |
| `repo` | TEXT NOT NULL | `owner/repo` identifier |
| `branches` | TEXT | JSON array of branches created in this session |
| `history` | TEXT | JSON array of conversation turns |
| `created_at` | INTEGER | Unix timestamp |
| `updated_at` | INTEGER | Unix timestamp |

### 5.2 Session Lifecycle

- Created when bot is first mentioned in an issue with no existing session
- Each new PR created by the agent is appended to `pr_ids` — multiple PRs can belong to one session
- Mentions in any PR linked to the session resolve to that session — agent receives full history
- Mentions in the original issue also continue the same session regardless of PR state
- Agent always creates a new branch and new PR — never pushes to a previously merged branch or reopens a closed PR
- Session persists indefinitely

---

## 6. Prompt Construction

Every prompt sent to the agent is assembled in this order:

1. **Hardcoded baseline instructions** (always prepended by Express, cannot be overridden):
   - Always create a new branch using `feature/`, `fix/`, or `misc/` prefix conventions
   - Always push the branch when work is complete
   - Always create a new PR — never update or push to a previously merged branch
   - Always request a review from `REVIEWER_USERNAME`
   - Always post a comment in the originating thread with the PR link when done
2. **`AGENT_SYSTEM_PROMPT`** — user-defined custom instructions
3. **Issue/PR context** — title, description, labels
4. **Session history** — all previous turns in this session
5. **Current user message** — the comment body that triggered this invocation

---

## 7. Git Branching & PR Behavior

- Agent determines branch prefix (`feature/`, `fix/`, `misc/`) based on issue content
- Branch name format: `prefix/issue-title-slug-issueNumber` (e.g. `feature/user-auth-42`)
- Agent pushes to its new branch and opens a PR against `DEFAULT_BRANCH`
- PR description must include: summary of changes, link to originating issue, session ID
- Review request sent to `REVIEWER_USERNAME` on every PR
- Every invocation that produces code changes results in a new branch and new PR — no exceptions
- If agent fails at any point: Express posts a failure comment; session remains open for follow-up

---

## 8. Communication Routing Rules

- Bot mentioned in issue → Express acknowledges in issue → agent works → agent posts PR link in issue thread
- Bot mentioned in PR → Express acknowledges in PR → agent works → agent creates new PR and posts link in current PR thread
- Express only posts: acknowledgment comment and failure comment
- Agent posts: progress updates, PR link, any clarifying questions back to the user
- All Express API calls use GitHub App installation token or GitLab bot token

---

## 9. Installation

### 9.1 Install Script Behavior

Single bash script (`scripts/install.sh`) targeting CentOS and Rocky Linux. No `.env` file is pre-created — the script collects all values interactively and writes them to a protected env file at the end.

**Script flow:**
1. Verify OS is CentOS or Rocky Linux — exit with message if not
2. Install system dependencies via dnf: `git`, `sqlite`, `curl`, `tar`, `chrony`
3. Enable and start chrony, verify time sync via `timedatectl`
4. Install nvm, then Node.js LTS via nvm
5. Install GitHub CLI (`gh`) from official RPM repo
6. Install GitLab CLI (`glab`) from official binary
7. Install `act` from GitHub releases binary
8. Ask: which platform? (`github` or `gitlab`) — store selection
9. Ask: which agent? (`codex` or `copilot`) — store selection
10. If `codex`: install Codex CLI globally
11. Display model list for selected agent, require user to select a model
12. Collect all required env vars interactively — only ask for vars relevant to selected platform and agent
13. Set git config: `user.email` = `BOT_HANDLE@agent.me`, `user.name` = `BOT_HANDLE`
14. Run `npm ci` to install backend dependencies
15. Build TypeScript (`npm run build`)
16. Initialize SQLite DB and run migrations
17. Write collected env vars to `/etc/gitAgent/gitAgent.env` with permissions `600`, owned by the service user
18. Write and install systemd unit file to `/etc/systemd/system/gitAgent.service`
19. Set correct permissions on service file (`644`) and env file (`600`)
20. Run `systemctl daemon-reload`, `systemctl enable gitAgent`, `systemctl start gitAgent`
21. Verify service started — `systemctl is-active gitAgent`
22. Run `curl GET /health` and print result
23. Print post-install checklist for manual steps (see 9.2)

### 9.2 Post-Install Manual Steps (printed at end of script)

The script cannot complete these steps and reminds the user to do them before the app will work:

- **GitHub:** Run `gh auth login` to authenticate the GitHub CLI on this host
- **GitLab:** Run `glab auth login` to authenticate the GitLab CLI on this host
- **Codex:** Run `codex auth` (or equivalent) to authenticate Codex CLI on this host
- **Copilot:** Copilot auth is handled through `gh auth login` above — ensure your account has an active Copilot subscription
- Configure the webhook on your GitHub repo or GitLab project pointing to `http(s)://HOST:PORT/webhook` with the webhook secret you entered during install

### 9.3 Systemd Service

```
[Unit]
Description=GitAgent AI Coding Bot
After=network.target

[Service]
Type=simple
User=gitAgent
WorkingDirectory=/opt/gitAgent
EnvironmentFile=/etc/gitAgent/gitAgent.env
ExecStart=/usr/bin/node dist/index.js
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```

---

## 10. Platform App Requirements

### GitHub App Permissions

| Permission | Level | Reason |
|---|---|---|
| Issues | Read & Write | Read issue context, post comments |
| Pull Requests | Read & Write | Create PRs, post comments, request reviewers |
| Contents | Read & Write | Read repo, agent pushes branches |
| Metadata | Read | Required by GitHub for all apps |

**Webhook events:** Issues, Issue comments, Pull requests, Pull request review comments

### GitLab App Requirements

**OAuth App scopes:** `api`

**Project/Group Access Token scopes:** `api`, `write_repository`, role: `Developer`

**Webhook events:** Issues events, Comments, Merge request events

---

## 11. Constraints & Non-Goals

- Single repository per running instance
- Single platform and single agent per instance — no runtime switching
- No authentication layer on the Express server — webhook secret is the only inbound security
- Agent is fully responsible for all git operations and CLI interactions — Express does not run git or platform CLI commands
- No billing, rate limiting, or quota management
- No frontend or dashboard
- No email or notification system beyond platform comments
