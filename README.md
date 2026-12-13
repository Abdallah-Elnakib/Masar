# Northstar Quality Operations

Electron desktop application built with React and Vite, using the central Vercel service for server-side database operations.

## Run locally

1. Install Node.js 20 or newer.
2. Run `npm install`.
3. For local development only, copy `.env.example` to `.env` and configure the local workspace database. Never put production database credentials in the desktop app or a packaged environment file.
4. Run `npm run dev` to open the desktop app.

The Awfar Campaign report, application email, settlement-file relay, shared AI Support, desktop sign-in, and Daily Quality Tasks use the central Vercel service at `https://masar-awfar-service.vercel.app`. Desktop sign-in and daily task requests use opaque server-side sessions; the desktop client never receives database connection credentials. Packaged apps do not load local `.env` files. For the desktop sign-in and Daily Quality Tasks vertical slice, the server rechecks account status, maintenance mode, device approval, and role/page/team authorization on each request. Most other desktop database operations have not yet been migrated and are not available in packaged builds; this is not a full application migration.

Local development can read `AWFAR_PLATFORM_API_TOKEN` and database settings from the project `.env`. Configure `MONGODB_URI`, `MONGODB_DB` (`qa_sys`), `AWFAR_PLATFORM_API_TOKEN`, `AI_SUPPORT_ENCRYPTION_KEY`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, and `SMTP_FROM` as **Production** environment variables in the `masar-awfar-service` Vercel project. Generate `AI_SUPPORT_ENCRYPTION_KEY` as 32 random bytes encoded as 64 hexadecimal characters (for example, `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`). Keep these server secrets only in Vercel; never add them to desktop apps or source control. If Awfar Campaign reports that its platform API token was rejected (HTTP 401/403), replace `AWFAR_PLATFORM_API_TOKEN` with a current token in Vercel Production and redeploy the service. For settlement archives, also set `SERVER_URL` to the public HTTPS address of the file server and `API_Filess_Server` to its server-side bearer token. Keep both values only in Vercel. The service validates the signed-in account's active monitoring session, account status, maintenance state, and applicable page/team permissions before relaying file operations. Redeploy the service after changing its environment variables.

Settlement archives are limited to ZIP files of 150 MiB. Vercel creates an upload ticket using its private file-server token; the Electron main process streams the selected file directly to the HTTPS `uploadUrl` and stores only the resulting file metadata on the employee record. Archive downloads are streamed through the central service. The file server automatically removes archives after 30 days.

## AI Support

AI Support offers shared cloud providers (Groq's OpenAI-compatible API with `openai/gpt-oss-120b`, or Google's Interactions API with `gemini-3.8-flash` and a `gemini-3.6-flash` fallback on HTTP 503) and local Ollama. An Admin saves Groq or Gemini once under **Settings > AI Support**; the central service encrypts the key and uses it for all authorized accounts. Groq takes priority over Gemini. Cloud API keys are never sent back to user devices. Existing keys saved locally by an Admin are migrated to the central service when they next open this settings panel. For local development only, `GEMINI_API_KEY` in the project `.env` remains supported as a fallback. Cloud provider quotas and free-tier availability are controlled by the providers and may change.

To use local AI, install and start Ollama on each computer. In AI Support, accept the download prompt to download Qwen3 8B (approximately 5.2 GB; allow 6 GB of free disk space); after installation, choose **Local (Ollama)** in the provider selector. The model runs through the loopback-only Ollama API (`127.0.0.1:11434`) and does not need a cloud API key, although the initial model download requires internet. 16 GB of RAM is recommended; response speed depends on each computer. AI Support checks the signed-in account's existing role/team permissions before loading data, including for local requests.

AI Support looks up employee or team names from the conversation, then loads relevant monthly sales, talking time, calls, quality scores, and (when the account can access them) quality feedback and coaching notes. It defaults to the latest 12 months; users can request a specific month, year, or up to 36 months of history. Data lookup stays within the signed-in account's existing role/team scope. Cloud requests are relayed through the central service, which checks the signed-in account's active session and AI Support permission before using the shared provider key. When Local (Ollama) is selected, prompts are sent to Ollama on the same computer. Performance reports include charts and CSV export. Coaching and action plans are drafts only and are not saved or emailed automatically. AI output is advisory and must not be used by itself for employment decisions.

Sign-in accepts a username or email. Accounts in the `users` collection use:

```json
{
  "username": "agent",
  "usernameLower": "agent",
  "name": "Agent Name",
  "role": "Quality",
  "passwordHash": "<bcrypt hash>",
  "isActive": true
}
```

Supported roles are `Admin`, `Quality`, `Team Leader`, `Manager`, `Back Office`, and `Back Office Manager`. Back Office accounts open on Settlements, can create settlements and upload their archives, and have personal profile settings only. Passwords must be stored as bcrypt hashes. The renderer never receives the MongoDB URI; database access stays in Electron's main process.

Settlements are assigned to their creation month and can be filtered by month. A finalized settlement cannot be reopened after that month ends. Active Quality approvers receive an email when a settlement is created and when another Quality approver records a decision that needs their confirmation.

`npm run seed:admin` creates an Admin account once. Supply `BOOTSTRAP_ADMIN_USERNAME` and `BOOTSTRAP_ADMIN_PASSWORD` in the process environment; an existing account with different details is never overwritten.

`npm run package:win` builds a Windows installer using the `star.png` logo for the app, window, taskbar, and in-app branding.

## Quality evaluation email

Saving an evaluation through a saved form sends a formatted HTML email to the employee and the team leader. The optional CC field accepts comma-, semicolon-, or space-separated addresses. Direct evaluations do not send email.

The call evaluation form also has a **Critical Call** action. It records the selected critical type and feedback with a score of 0%, then sends a separate urgent alert email containing the call reference and employee details. HR addresses for active HR accounts are added to CC automatically, along with any optional CC addresses entered by the evaluator. Active Admin accounts can add, rename, and remove critical call types from the Critical Call dialog.

Email is sent by the central Vercel service; users do not configure SMTP on their computers. Set the SMTP values listed above in the `masar-awfar-service` Vercel project's Production environment. For Gmail, `SMTP_PASS` must be a Google App Password (not the regular account password). If Google returns `534 5.7.9 WebLoginRequired`, sign in to the sender account in a browser and replace the Vercel `SMTP_PASS` with a newly generated App Password. Revoke any App Password that has been exposed in source code.

The evaluation is saved even when SMTP is unavailable; the call queue displays the delivery status.

## Target settings

Admin accounts can manage team KPI targets, weights, and sales zones, as well as employee-specific sales and talking-time targets, in **Settings → Target settings**. Admins can grant other accounts the separate **Manage target settings** permission in **Settings → Accounts**. This permission is independent of managing basic team or employee details; Team Leaders and Quality accounts remain limited to their assigned teams.

## Device approval email relay

Device approval requests are saved to MongoDB first. Their email notifications are sent by the same central Vercel service to active Admin email addresses. No SMTP settings or relay URLs are needed on desktop clients.

## Daily Quality tasks email

Admin accounts manage the report recipients in **Settings → Daily Quality report**. The report covers the previous calendar day in `Africa/Cairo`, includes each active Quality account's six task statuses and recorded activity, and adds employee or Team Leader coaching records created during that day. A task disabled for an account is labeled **Not required** and is excluded from completion totals.

Admins can also choose a report date and use **Send report now** to email it immediately to the saved recipients. Manual sends are recorded separately from the daily scheduled run, so they do not prevent the scheduled report from being sent.

The Vercel service schedules the report daily at **11:00** in the `Africa/Cairo` timezone. Vercel's schedule timing has a small delay window that depends on the plan; on Hobby it may start up to 15 minutes after 11:00. Vercel does not automatically retry failed scheduled runs, but a failed run is recorded and can be retried from Vercel's **Schedules** dashboard. The scheduled function is private and does not require a separate scheduler secret. The report sends to the configured addresses (additional recipients are BCC'd) and records successful scheduled sends to prevent duplicates. An empty recipient list pauses delivery.

## Current scope

During local development, legacy Electron IPC handlers can still access the configured development database. In packaged builds, direct Electron database access is disabled: central sign-in, session heartbeat, Awfar Campaign access for Daily Quality Tasks, and daily listening/chat-review operations run through dedicated authenticated Vercel functions. Remaining database-backed screens and mutations still require migration to narrowly scoped server endpoints before the packaged app can support them.