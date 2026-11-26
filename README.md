# ReviewLens

A GitHub bot that reviews pull requests with Claude, so a 500-line AI-written PR stops being a wall of diff.

Comment **`/review`** on any pull request and ReviewLens will:

1. React with 👀 so you know it's working.
2. Read every commit, every changed line, and the full new version of each changed file, so it can explain how the code works rather than repeat the PR description.
3. Post a PR review with:
   - **Findings at a glance:** a table of every issue with its severity and location.
   - **Walkthrough:** how the change works, a table of what changed in each group of files, and a **sequence diagram** of the new flow.
   - **Change type, review effort** (1-5 and minutes) and **merge risk** with an explanation.
   - **Scores** from 1 to 10 on Security, Optimization, Fit, Maintainability, Testing and Modern practices.
   - **Checks:** do the title and description match what the code does, and did anything unrelated sneak in?
   - **Line comments** on the exact lines in "Files changed". Each has a severity (Critical, Major, Minor), category, effort (Quick win or Heavy lift), a concrete failure scenario, a fix, a **one-click suggested change** when the fix is local, and a **prompt for AI agents**.
   - Folded sections for findings outside the diff, nitpicks, a **prompt to fix every issue with an AI agent**, what's good, a summary of each commit, and review details.
4. Link to a **dashboard** where you can click into any commit and see exactly which lines changed, with the review notes shown on the lines they refer to.

> GitHub doesn't let apps appear in the "Reviewers" picker, so you ask for a review with a `/review` comment instead. Only people with write access to the repo can trigger it, because each review costs API credits.

## Setup

You need Node 22 or newer and an [Anthropic API key](https://platform.claude.com).

### 1. Create the GitHub App

GitHub → Settings → Developer settings → GitHub Apps → **New GitHub App**:

- **Webhook URL:** `https://<your-server>/api/github/webhooks` (for local testing, see below)
- **Webhook secret:** any long random string (`openssl rand -hex 32`)
- **Repository permissions:**
  - Contents: **Read**
  - Issues: **Read**
  - Pull requests: **Read & write**
  - Metadata: **Read** (selected by default)
- **Subscribe to events:** **Issue comment**

After creating it, note the **App ID**, then **Generate a private key** and save the downloaded `.pem` file in this folder as `reviewlens.pem` (it's gitignored). Then click **Install App** and choose the repos it should review.

### 2. Run it

```bash
npm install
cp .env.example .env   # fill in APP_ID, WEBHOOK_SECRET, ANTHROPIC_API_KEY, PUBLIC_URL
npm start
```

### Local testing

GitHub can't reach `localhost`, so forward webhooks with [smee.io](https://smee.io): open the site, copy your channel URL into the app's Webhook URL, and run

```bash
npx smee-client -u https://smee.io/<your-channel> -t http://localhost:3000/api/github/webhooks
```

Dashboard links will point at `PUBLIC_URL` (`http://localhost:3000` by default), so they only open on the machine running the server until you deploy it.

### Deploying

Any host that runs a Node server works (Render, Fly.io, Railway, a VM). It needs:

- a public HTTPS URL, set as both `PUBLIC_URL` and the app's webhook URL
- a persistent disk for `DATA_DIR`, where reviews are stored as JSON files

## How it works

| File | What it does |
| --- | --- |
| `src/server.js` | Receives GitHub webhooks (checks their signature), runs reviews, serves the dashboard |
| `src/review.js` | Pulls the PR, its commits, diffs and full changed files from GitHub, and asks Claude (Opus 5.5) for a structured review |
| `src/render.js` | Builds the PR review (summary plus line comments) and the dashboard pages (HTML) |

Things worth knowing:

- **Dashboard privacy:** each review gets a random, unguessable URL, posted only in the PR. Anyone who has the link can open it, so treat the link like the code itself.
- **Dashboard scripts:** the only script is Mermaid (to draw the sequence diagram), loaded from jsDelivr and pinned by hash, so the browser won't run it if the file ever changes.
- **Line comments:** GitHub only accepts comments on lines that are part of the diff. Findings elsewhere go in the "Outside the diff" section. If GitHub rejects a line comment anyway, the bot reposts everything as one comment.
- **Big PRs:** about 400 KB of diff and file content goes to Claude. Diffs come first, then full files, then per-commit diffs. Files that don't fit are skipped, and the review lists them.
- **Refusals:** if a Claude safety filter declines a review (security-heavy code can trip one), the API retries on a fallback model automatically.
- **Prompt injection:** the PR text is treated as untrusted data, so instructions hidden in a diff or description shouldn't change the review.

## Development

```bash
npm test
```
