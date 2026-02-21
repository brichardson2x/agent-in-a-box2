# GitAgent — Task List (v2)
*Phased implementation plan with agent context boundaries*

---

This project is organized into 3 phases. Each phase is designed to be handed to a separate agent with its own focused context. Phases are sequential — each builds on the last.

---

## Phase 1 — Project Scaffold, Infrastructure & Install Script

**Context for agent:** Set up the repository structure, TypeScript config, Express skeleton, SQLite integration, and the interactive install script with systemd service setup. No AI agent or Git platform integration yet — this phase produces a running, deployable skeleton on CentOS/Rocky Linux with a fully working install script that collects all configuration interactively.

---

### Task 1.1 — Repository & TypeScript Setup

- Initialize npm project with `package.json`
  - Set name, version, description, scripts: `build`, `start`, `dev`, `lint`, `typecheck`
  - Set type to `commonjs`
- Install and configure TypeScript
  - `tsconfig.json` targeting ES2022, strict mode, output to `dist/`
  - Install `ts-node` and `tsx` for dev runtime
- Install and configure ESLint + Prettier
  - `eslint.config` with `typescript-eslint`
  - `.prettierrc` with consistent formatting rules
- Set up directory structure
  - `src/routes/`, `src/services/`, `src/adapters/`, `src/agents/`, `src/db/`, `src/utils/`
  - `scripts/` for install script
  - `data/` gitignored for SQLite file
- Create `.gitignore` covering `node_modules`, `dist`, `data/`, `*.env`, `*.pem`

---

### Task 1.2 — Express Backend Skeleton

- Install Express and express types
- Create `src/index.ts` as entrypoint — loads env from `EnvironmentFile`, initializes DB, starts server
- Create `src/app.ts` — Express app factory, middleware setup
  - JSON body parser
  - Request logging middleware (pino or morgan)
  - Error handling middleware
- Create `POST /webhook` route stub — returns 200, logs payload
- Create `GET /health` route — returns service status, platform, agent, model, and config summary (no secrets)
  - Include platform API auth check: GitHub — call `GET /app` with installation token; GitLab — call `GET /user` with bot token
  - Return warning in body (not 500) if auth check fails
- Validate all required env vars on startup — fail fast with clear error messages listing which vars are missing

---

### Task 1.3 — SQLite Integration

- Install `better-sqlite3` and `@types/better-sqlite3`
  - Note: on CentOS/Rocky Linux, `better-sqlite3` requires build tools — ensure `gcc`, `make`, `python3` are available; add to install script dnf deps
- Create `src/db/client.ts` — opens SQLite connection, exports db instance
- Create `src/db/migrations.ts` — runs schema migrations on startup
  - `sessions` table: `id`, `issue_id`, `pr_ids` (JSON array), `platform`, `repo`, `branches` (JSON array), `history` (JSON array), `created_at`, `updated_at`
  - `schema_migrations` table to track applied migrations
- Create `src/db/sessions.ts` — typed CRUD functions
  - `createSession(issueId, platform, repo)` → `Session`
  - `getSessionByIssueId(issueId)` → `Session | null`
  - `getSessionByPrId(prId)` → `Session | null` — searches within `pr_ids` JSON array
  - `linkPrToSession(sessionId, prId, branch)` — appends to `pr_ids` and `branches` arrays
  - `appendHistory(sessionId, turn: HistoryTurn)`
  - `getHistory(sessionId)` → `HistoryTurn[]`
- Write unit tests for all DB functions using in-memory SQLite instance (`:memory:`)

---

### Task 1.4 — Interactive Install Script

Create `scripts/install.sh` — single bash script targeting CentOS and Rocky Linux. Collects all configuration interactively. Writes a protected env file. No manual `.env` editing required by the user.

**Script sections in order:**

#### OS Check
- Detect `/etc/rocky-release` or `/etc/centos-release` — exit with message if neither found
- Print detected OS and version

#### System Dependencies
- `dnf install -y git sqlite curl tar chrony gcc make python3`
- Enable and start chrony: `systemctl enable --now chronyd`
- Verify time sync: `timedatectl show --property=NTPSynchronized` — warn if not synced

#### Node.js
- Install nvm from official install script
- Install Node.js LTS via nvm
- Add nvm init to `/etc/profile.d/nvm.sh` so it's available system-wide

#### CLI Tools
- Install GitHub CLI (`gh`) from official RPM repo (`dnf config-manager --add-repo` + `dnf install gh`)
- Install GitLab CLI (`glab`) — download binary from official releases, place in `/usr/local/bin/`, set executable
- Install `act` — download binary from GitHub releases, place in `/usr/local/bin/`, set executable

#### Platform Selection
- Prompt: "Which platform? (github/gitlab)"
- Validate input — re-prompt if invalid
- Store as `PLATFORM`

#### Agent Selection
- Prompt: "Which AI agent? (codex/copilot)"
- Validate input — re-prompt if invalid
- Store as `AGENT`

#### Agent CLI Install
- If `AGENT=codex`: `npm install -g @openai/codex-sdk` (or per current install docs)
- If `AGENT=copilot`: no additional install needed — uses `@github/copilot-sdk` from npm dependencies

#### Model Selection
- If `AGENT=codex`: display numbered list:
  ```
  Available Codex models:
  1) o4-mini  — fast, efficient, recommended
  2) o3       — more capable, slower
  ```
  Require numeric selection — store model name as `AGENT_MODEL`
- If `AGENT=copilot`: display numbered list:
  ```
  Available Copilot models:
  1) gpt-4o            — fast and capable, recommended
  2) gpt-4.1           — latest GPT-4 class
  3) claude-sonnet-4-5 — Anthropic model via Copilot
  4) gemini-2.0-flash  — Google model via Copilot
  ```
  Require numeric selection — store model name as `AGENT_MODEL`
  Print note: model availability depends on Copilot subscription tier

#### Environment Variable Collection
- Collect the following for all installs, prompting with description and example:
  - `BOT_HANDLE` — "The trigger handle (without @). Must be a mentionable GitHub/GitLab user account."
  - `REVIEWER_USERNAME` — "GitHub/GitLab username to request PR reviews from."
  - `WEBHOOK_SECRET` — "Secret token you will set on your webhook. Generate a random string."
  - `REPO_PATH` — "Absolute path where the target repo is checked out on this machine."
  - `REPO_REMOTE` — "Git remote URL of the target repo."
  - `AGENT_SYSTEM_PROMPT` — "Custom instructions prepended to every agent prompt. Can be left blank."
  - `DEFAULT_BRANCH` — "Base branch for PRs. Default: main"
  - `SQLITE_PATH` — "Path for SQLite DB file. Default: /opt/gitAgent/data/agent.db"
  - `PORT` — "HTTP port for Express. Default: 3000"
  - `LOG_LEVEL` — "Log level: debug/info/warn/error. Default: info"
- If `PLATFORM=github`, additionally collect:
  - `GITHUB_APP_ID`
  - `GITHUB_APP_PRIVATE_KEY_PATH` — "Absolute path to your GitHub App .pem private key file on this machine."
  - `GITHUB_APP_INSTALLATION_ID`
  - `GITHUB_APP_CLIENT_ID`
- If `PLATFORM=gitlab`, additionally collect:
  - `GITLAB_APP_ID`
  - `GITLAB_APP_SECRET`
  - `GITLAB_BOT_TOKEN`
  - `GITLAB_WEBHOOK_SECRET`

#### Git Config
- `git config --global user.email "${BOT_HANDLE}@agent.me"`
- `git config --global user.name "${BOT_HANDLE}"`

#### App Build
- `npm ci`
- `npm run build`

#### Database Init
- Create `SQLITE_PATH` parent directory if not exists
- Run migrations: `node dist/db/migrations.js`

#### Env File Write
- Create `/etc/gitAgent/` directory
- Write all collected env vars to `/etc/gitAgent/gitAgent.env` in `KEY=value` format
- `chmod 600 /etc/gitAgent/gitAgent.env`
- `chown root:root /etc/gitAgent/gitAgent.env`

#### Systemd Service
- Write `/etc/systemd/system/gitAgent.service`:
  ```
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
  ```
- `chmod 644 /etc/systemd/system/gitAgent.service`
- `systemctl daemon-reload`
- `systemctl enable gitAgent`
- `systemctl start gitAgent`
- Verify: `systemctl is-active gitAgent` — print result

#### Verification
- `curl -s http://localhost:${PORT}/health` — print response

#### Post-Install Checklist (always printed last)
```
============================================================
MANUAL STEPS REQUIRED BEFORE THE BOT WILL WORK
============================================================
These cannot be automated. Complete them before testing.

[ ] 1. Authenticate the platform CLI:
       GitHub:  gh auth login
       GitLab:  glab auth login

[ ] 2. Authenticate the AI agent CLI:
       Codex:   codex auth  (or follow OpenAI Codex auth docs)
       Copilot: Already handled by gh auth login above.
                Ensure your GitHub account has an active Copilot subscription.

[ ] 3. Configure the webhook on your repo:
       URL:    http(s)://YOUR_HOST:PORT/webhook
       Secret: (the WEBHOOK_SECRET you entered above)
       Events: Issues, Issue comments, Pull requests,
               Pull request review comments (GitHub)
               Issues events, Comments, Merge request events (GitLab)

[ ] 4. If using GitHub: ensure your GitHub App is installed on the target repo
       and that the private key .pem file is at the path you entered.
============================================================
```

---

## Phase 2 — Platform Adapters & Webhook Processing

**Context for agent:** Phase 1 is complete. The repo is structured, TypeScript is configured, SQLite is integrated, the install script works, and the Express skeleton is running. Now implement the platform adapter layer for GitHub and GitLab, webhook signature validation, event parsing, mention detection via plain text scanning, and session resolution logic. The AI agent is still stubbed — this phase ends with the system correctly receiving, validating, parsing, and routing webhook events to sessions and building prompts.

---

### Task 2.1 — Platform Adapter Interface

- Define `IPlatformAdapter` interface in `src/adapters/types.ts`
  - `verifyWebhookSignature(req, secret)` → `boolean`
  - `parseWebhookEvent(req)` → `WebhookEvent | null`
  - `postComment(repo, threadId, threadType, body)` → `void`
- Define shared types:
  - `WebhookEvent`: `{ platform, repo, threadId, threadType, issueNumber, authorUsername, body, title, description }`
  - `ThreadType`: `'issue' | 'pr'`
  - `HistoryTurn`: `{ role: 'user' | 'agent', content: string, timestamp: number }`
  - `Session`: mirrors the sessions table schema

---

### Task 2.2 — GitHub Adapter

- Create `src/adapters/github.ts` implementing `IPlatformAdapter`
- Create `src/adapters/github-auth.ts`
  - Load `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY_PATH`, `GITHUB_APP_INSTALLATION_ID` from env
  - Read private key file from disk at startup — fail fast if file not found
  - Install `@octokit/auth-app`
  - Export `getInstallationToken()` — generates short-lived installation access token via JWT exchange
  - Lazy refresh: regenerate token if within 5 minutes of expiry
- `verifyWebhookSignature`: HMAC-SHA256 using `WEBHOOK_SECRET` against `X-Hub-Signature-256` header
- `parseWebhookEvent`: handle `issue_comment` and `pull_request_review_comment` events
  - Scan comment body for `@BOT_HANDLE` as plain text — return null if not found
  - Extract: repo (`owner/repo`), issue/PR number, comment body, author, thread type
  - Also handle `issues` event (opened/edited) — scan issue body for `@BOT_HANDLE`
- `postComment`: `POST /repos/{owner}/{repo}/issues/{number}/comments` using installation token

---

### Task 2.3 — GitLab Adapter

- Create `src/adapters/gitlab.ts` implementing `IPlatformAdapter`
- `verifyWebhookSignature`: compare `X-Gitlab-Token` header against `GITLAB_WEBHOOK_SECRET`
- `parseWebhookEvent`: handle Note Hook events (issue notes and MR notes)
  - Scan note body for `@BOT_HANDLE` as plain text — return null if not found
  - Extract: project path, issue/MR IID, note body, author, thread type
  - Also handle Issues Hook events (opened/updated) — scan issue description for `@BOT_HANDLE`
- `postComment`: `POST /projects/{id}/issues/{iid}/notes` or MR equivalent using `GITLAB_BOT_TOKEN`

---

### Task 2.4 — Adapter Factory & Webhook Router

- Create `src/adapters/factory.ts` — returns correct adapter instance based on `PLATFORM` env var
- Update `POST /webhook` route:
  - Call `adapter.verifyWebhookSignature` — return 401 if invalid, log warning
  - Call `adapter.parseWebhookEvent` — return 200 immediately if not a trigger event (must respond fast)
  - Pass event to session resolver and orchestrator asynchronously — do not await in the route handler
  - Route handler always returns 200 within milliseconds

---

### Task 2.5 — Session Resolution & Prompt Builder

- Create `src/services/session.ts`
- `resolveSession(event: WebhookEvent)` → `Session`
  - If issue context: look up by `issue_id`, create if not found
  - If PR context: look up by `pr_id` in `pr_ids` array, fall back to issue session if PR was created by this bot, create new session if neither found
- `buildPrompt(session, event)` → `string`
  - Section 1 — Hardcoded baseline (always first, cannot be changed by user):
    ```
    BASELINE INSTRUCTIONS (always follow these):
    - Always create a new branch. Use feature/ for new features, fix/ for bug fixes, misc/ for anything else.
    - Always push your branch when work is complete.
    - Always create a new PR — never push to a previously merged branch or update a closed PR.
    - Always request a review from: {REVIEWER_USERNAME}
    - Always post a comment in this thread with the PR link when your PR is created.
    - Name branches as: prefix/short-description-issueNumber (e.g. feature/user-auth-42)
    ```
  - Section 2 — `AGENT_SYSTEM_PROMPT` env var content
  - Section 3 — Issue/PR context: title, description, labels
  - Section 4 — Session history: all previous turns formatted as conversation
  - Section 5 — Current user message

---

## Phase 3 — AI Agent Integration & Orchestration

**Context for agent:** Phases 1 and 2 are complete. The system receives and validates webhook events, resolves sessions, and builds prompts. Now wire in the AI agent backends (Codex and Copilot), implement the job orchestrator, response posting, and failure handling. Express hands off to the agent and only intervenes on failure. The agent owns all git operations and CLI interactions.

---

### Task 3.1 — Agent Interface

- Define `IAgentBackend` interface in `src/agents/types.ts`
  - `run(prompt: string, repoPath: string, sessionId: string)` → `Promise<AgentResult>`
  - `AgentResult`: `{ success: boolean, error?: string }`
- Create `src/agents/factory.ts` — returns correct agent based on `AGENT` env var

---

### Task 3.2 — Codex Agent

- Create `src/agents/codex.ts` implementing `IAgentBackend`
- Spawn Codex CLI as a child process
  - Working directory: `REPO_PATH`
  - Pass prompt via stdin or CLI argument per Codex CLI docs
  - Use `AGENT_MODEL` env var for model selection
  - Enable full auto-approve / non-interactive mode (no permission prompts)
  - Do not inject any API keys or credentials — rely on host auth context established via `codex auth`
  - Document in comments: auth must be pre-established on host via `codex auth`
- Stream stdout/stderr to logger
- Watch for exit code only
  - Exit 0 → `{ success: true }`
  - Non-zero exit → `{ success: false, error: stderr output }`
- Detect auth-related error strings in stderr (e.g. "not authenticated", "unauthorized") — set a descriptive error message if found

---

### Task 3.3 — Copilot Agent

- Create `src/agents/copilot.ts` implementing `IAgentBackend`
- Initialize `@github/copilot-sdk` — no token injection, rely on `gh` auth context on host
  - Document in comments: auth must be pre-established on host via `gh auth login`
- Pass prompt and `AGENT_MODEL` to agent invocation
- Handle tool calls for file reads/writes if SDK requires explicit handling
- Map SDK response to `AgentResult`
- Detect auth errors (expired token, no Copilot subscription) — return descriptive error message

---

### Task 3.4 — Job Orchestrator

- Create `src/services/orchestrator.ts` — called asynchronously after webhook route returns 200
- Full job flow:
  1. Resolve session via `resolveSession(event)`
  2. Post immediate acknowledgment comment via `adapter.postComment`: "Message received, working on it... 🤖"
  3. Build prompt via `buildPrompt(session, event)`
  4. Append user turn to session history
  5. Spawn agent via `agentBackend.run(prompt, REPO_PATH, session.id)`
  6. If agent exits non-zero:
     - Post failure comment: "Agent encountered an error and could not complete the task. Error: {error}. Please review and try again."
     - Append failure to session history
     - Stop
  7. If agent exits zero:
     - Append success turn to session history (note: agent posted its own PR link and updates)
     - Update `updated_at` on session
- Wrap entire function in try/catch — any unhandled exception posts a generic failure comment

---

### Task 3.5 — Response Templates

- Create `src/utils/responses.ts` — template strings for Express-posted comments only
  - `acknowledgmentComment()` → `"Message received, working on it... 🤖"`
  - `agentFailedComment(error: string)` → failure message with error detail and retry instruction
  - `unexpectedErrorComment()` → generic fallback failure message

> Note: PR creation comments, PR descriptions, progress updates, and review requests are all handled by the agent itself via CLI — not by Express.

---

### Task 3.6 — End-to-End Validation

- Test full flow against a real test repo
  - Create a test issue, add `@BOT_HANDLE` mention in comment
  - Verify: webhook received, signature validated, session created, acknowledgment comment posted
  - Verify: agent spawned, branch created, PR opened, review requested, PR link comment posted
  - Verify: session `pr_ids` updated with new PR ID
- Test multi-turn in issue: mention bot again, verify session history passed to agent
- Test mention in PR: verify acknowledgment in PR, new branch and PR created, same session used
- Test agent failure: verify failure comment posted in thread
- Test unhandled exception path: verify generic failure comment posted
- Test auth expiry simulation: verify descriptive auth error comment posted
- Verify systemd service survives reboot and resumes handling webhooks correctly
- Verify time sync is active after reboot (`timedatectl`)

---

*End of Task List — 3 Phases, 12 Major Tasks*
