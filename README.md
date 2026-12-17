# ReviewLens

A personal Claude Code plugin that helps you review code, so a 500-line AI-written pull request stops being a wall of diff. It reads the change and writes you a page that explains it, so you can review it and argue about it with the author. When you've made up your mind, it can approve, request changes, comment, merge, close or reopen, mark ready or draft, or open a follow-up issue for you, from the page or the chat, but only after you've seen exactly what will happen and said yes.

In a Claude Code session, type **`/reviewlens`** and ReviewLens will:

1. Read every commit, every changed line, and the full new version of each changed file, so it can explain how the code works rather than repeat the PR description.
2. Write an **HTML page** for the review, and open it in a new tab of your browser, laid out like the [superpowers](https://github.com/obra/superpowers) code-reviewer template:
   - **Ready to merge?** Yes, with fixes, or no, and why, in a sentence or two.
   - **Since your last review**, when ReviewLens reviewed this pull request (or this folder's local change) before and the code has changed since: each of the earlier review's issues marked fixed, partly fixed, still open or can't tell, with what changed, and how many commits came in since (or that the branch was rebased). An issue it raised before that's still there says so (**Raised before as #3**). On a pull request, the review also reads what's already been said there, in reviews, line comments and replies (from people and bots like CodeRabbit), so it doesn't repeat a point someone made unless the code still has the problem, and then it says who raised it.
   - **What it does**, in a sentence or two, and **How it works**, a file-by-file walkthrough in reading order.
   - **Strengths:** what's done well, specifically.
   - **Issues**, numbered and grouped as Critical (must fix), Important (should fix) and Minor (nice to have). Each says where it is (`file:line`), what's wrong, why it matters and how to fix it, and what kind of problem it is, using [ponytail](https://github.com/DietrichGebert/ponytail)'s review checks: a bug, a risk (security or data loss), scale (fine for one user, wrong for many), a missing test, speed, or lean (code to delete, reuse, replace with the standard library, merge or split). Lean issues say about how many lines the fix removes, and the review adds them up. Each also says what it harms (security, stability, data integrity, correctness, performance or maintainability) and the effort to fix it (quick win, heavy lift or low value). The review hunts the failure modes that are easy to read past: dropped errors, deletes through symlinks, check-then-act races, state that isn't reset, statuses that hide a failure, and data older versions saved.
   - **Left behind:** what the change didn't touch but should have, like docs, comments, UI copy and illustrations, tests, config and callers that still describe what it removed or renamed. ReviewLens searches the rest of the repository at the head commit for the names the change removed and the functions it edited, and shows the reviewer where they're still mentioned.
   - **Judged for:** the load it assumed when judging scale, like one person running a CLI or many users of a web API.
   - **What it reaches:** a small map of what uses the change, what it changes or removes, and what it left behind, with the riskiest part marked. It's drawn by the rules of [diagram-design](https://github.com/cathrynlavery/diagram-design), and skipped when a sentence would do.
   - **Against the linked issue:** when the PR says it closes an issue (`Closes #12`), each of the issue's requirements is marked done, partly done, missing or done wrong, along with what the change does that nobody asked for. This is [Matt Pocock's](https://github.com/mattpocock/skills) spec check, run in a call of its own so a well-built change can't hide that it built the wrong thing.
   - **New packages:** every package the change adds or upgrades in a `package.json` or `requirements*.txt` is looked up on npm or PyPI, and in [OSV](https://osv.dev)'s vulnerability database, before anyone installs it. A package that doesn't exist (AI tools invent names, and anyone can publish one later), known malware, a name one typo off a much more popular package (`lodahs` for `lodash`), one first published in the last 30 days, a deprecated one, known vulnerabilities in the version the spec installs today, or a license that may not fit (no license, or GPL-style in a project that isn't) becomes an issue, and one that doesn't exist or is malware makes the verdict "not ready". Each package gets a line: the version it installs, how old it is, downloads a week, its license and vulnerabilities. Package names go to those registries; nothing else does. pyproject.toml and other ecosystems aren't checked yet.
   - **The history of the lines it edits:** the review reads the commits that last changed the lines the change removes or edits (`git blame` for local changes, GitHub's blame for pull requests), so a change that undoes an earlier fix, brings back a bug a commit message describes, or removes a deliberate workaround is an issue naming that commit, and "why was this written this way" becomes a question for the author.
   - **Your repo's own rules:** the review reads the repository's CONTRIBUTING, CLAUDE.md, AGENTS.md, coding standards, glossary and decision records. It flags a change that breaks one, quoting the rule, and treats decision records as settled. New tests that check how code works, not what it does (mocked internals, call counts), are flagged too. At Assertive it also checks Fowler's code smells, as judgement calls the repo's own rules override.
   - **Questions for the author**, each tied to a `file:line`: why a design was chosen, what a case should do. On your own change (your branch, or a PR you opened) you answer them on the page and they go straight to Claude in the chat. On someone else's PR you can tick the ones to ask there.
   - **Your loose ends** for that repository, and which ones this change seems to finish.
   - **Recommendations** beyond the issues.
   - **Every commit's changes**, with each issue shown on its line.
3. Show the same review in the chat, plus a prompt to fix every issue with an AI agent, so you can talk it through with Claude.

`/reviewlens requested` does this for every open pull request where you're a requested reviewer, and an index page lists every review.

Every changed file is reviewed. A change too big for one prompt (about 400 KB of diff and file content) is reviewed in parts, a few at a time, and one more pass turns the parts into a single verdict.

## Install

You need Node 22 or newer, [Claude Code](https://claude.com/claude-code) v2.1.271 or newer (older versions can't load the intensity setting), and, for pull requests, the [GitHub CLI](https://cli.github.com) signed in (`gh auth login`). There's nothing to `npm install` and no API key: the review runs on your Claude Code login. It runs on macOS, Windows and Linux; on Windows, install Claude Code with its native installer, since ReviewLens can't start the `claude.cmd` an npm install makes.

From GitHub:

```bash
claude plugin marketplace add KSWORK2001/reviewlens
claude plugin install reviewlens@reviewlens
```

From a clone of this repo, so edits apply after `/reload-plugins`:

```bash
claude plugin marketplace add ~/Documents/GitHub/reviewlens
claude plugin install reviewlens@reviewlens
```

Or load it for one session without installing it:

```bash
claude --plugin-dir ~/Documents/GitHub/reviewlens
```

## Use

| Type | Reviews |
| --- | --- |
| `/reviewlens` | This branch plus uncommitted and untracked changes, against the remote's default branch (or just the uncommitted changes when there's no remote) |
| `/reviewlens main` | The same, against another branch, tag or commit |
| `/reviewlens owner/repo#123` | A pull request. A PR URL works too, and so does `#123` for a PR in the current folder's repo |
| `/reviewlens requested` | Every open pull request where you're a requested reviewer, up to 1,000 (the most GitHub's search returns; it says so when it hits that). PRs already reviewed at their current commit are skipped, so new commits get a new review |

Add `--chill`, `--moderate` or `--assertive` to any of these for one review. The default is a plugin setting, **Review intensity**: change it in `/config` or with `/plugin configure reviewlens`.

| Intensity | Reviews |
| --- | --- |
| Chill | What a careful reviewer would block on or clearly ask to change, plus mentions the change left stale; other minor issues and style are skipped. Up to three questions. No hunt, and at most 8 suspects checked |
| Moderate (default) | Every critical and important issue, and minor ones worth the author's time. Up to five questions |
| Assertive | Every real issue, minor ones included (naming, duplication, missing tests and docs), challenges design choices, up to eight questions |

Another setting, **Where review pages open**, is `desktop` (the default): every review and demo page opens in a new tab of your default browser, where it stays until you close it, so a page can't vanish before you've seen it. `pane` shows them in the desktop app's Browser pane beside the chat instead, where Claude can close or replace them. In the pane, Claude adds a `reviewlens` entry to your project's `.claude/launch.json`, since that's how the pane starts what it shows. Outside the desktop app, pages always open in your browser.

The full name is `/reviewlens:reviewlens`, if another command is also called `reviewlens`. A big change takes a few minutes. Every review is listed, newest first, in `~/.reviewlens/index.html`.

Without Claude Code's chat, the same review runs from a terminal:

```bash
npm run review -- owner/repo#123   # or `requested`, or no argument for local changes
```

### The band above the chat box

While you work, ReviewLens keeps one row above Claude Code's chat box: a checklist for this branch's change on the left, and on the right GitHub's CI result, the lines the change touches and a **PRs to review** button (`/reviewlens requested`). With no change the checklist says **No changes**.

- **○ Run it**, in the desktop app, when your project's `.claude/launch.json` has a configuration besides `reviewlens`: a button that starts it in the Browser pane beside the chat, so you can try the change yourself or show it to your team. With several configurations, Claude starts the one that shows the change. Once you've run it since the last change it reads **✓ Ran it**, and still runs it again.
- **○ Review**: a button that runs `/reviewlens` on this branch and its uncommitted changes. When the code changed since the last review it's **↻ Review again**. Once the review matches the code it reads **✓ Reviewed**, followed by what it left to fix: must fix in red, should fix in yellow, nits in green, or **Ready to merge**.
- **Compare**: runs this branch beside another one, each in its own Browser pane tab (see [Compare two branches](#compare-two-branches)). While one is checked out it reads **Stop comparing**.
- **Demo**, after the checklist and there even with no change: a button that gets a demo of what the repository shipped ready, as a page in a new browser tab (see [Demo of what shipped](#demo-of-what-shipped)).

**CI** is what GitHub's checks say about the latest commit you pushed: **✓ CI passed**, **● CI running** (the band checks again every 30 seconds until it's done), or **✗ CI: 2 failing**, a button that asks Claude to look at the failing checks and say what broke. With commits not pushed yet it says so (**CI: 2 commits not pushed**) instead of showing an older commit's result, and with no checks, no GitHub remote or a branch never pushed it shows nothing.

The next step is drawn at full strength: Run it, then Review, or PRs to review when there's no change. While Claude is working, everything is dim.

Claude writes code you didn't type, so look at what it built before anyone else reviews it, the UI most of all. The next change to the code unticks **Ran it** again. ReviewLens can't tell that you looked, only that you opened it. No launch configuration yet? Ask Claude to add one for your app's dev server.

The band refreshes after each of Claude's turns, and `[-]` collapses it. In a narrow window it stays one row: the space before **PRs to review** gives way first, and the CI result and line counts there are cut short at their end rather than wrapping.

### Demo of what shipped

`/reviewlens demo`, or **Demo** in the band, gets a demo ready for whoever shows your team or users what this folder's repository shipped lately. Claude asks two things:

- **How far back**: since the last release, the last 7 or 30 days, or a number of days or a date you type.
- **How detailed**: quick (3 talking points, about 5 minutes), standard (5, about 10 minutes) or a deep dive (8, about 20 minutes).

ReviewLens reads that window's merged pull requests, commits on the default branch and release notes from GitHub, and Claude, with no tools as in a review, writes the **talking points** (what changed and why it matters, each with the PRs or releases it came from), a **demo path** (the steps to follow live, each with a line to say) and what shipped behind the scenes. It opens as a page in a new tab of your browser, and the chat gets it too. The demo path is only as good as the pull requests' descriptions: where they don't say where something is in the app, it says what to look for instead of guessing. It reads the first 100 commits, merged pull requests and releases of the window.

### Compare two branches

`/reviewlens compare`, or **Compare** in the band, runs your branch, as it is in your folder with uncommitted changes, beside another branch: the default branch, or one you name (`/reviewlens compare develop`). Each opens in its own Browser pane tab, at the same page, so you can try both.

ReviewLens checks the other branch out in its own folder under `~/.reviewlens/compare` (a git worktree; your folder is never touched), from origin when your local copy of that branch is behind, and copies your `.env` files there, since git doesn't carry them. Claude installs its dependencies and starts it on another port, since every project starts differently.

If your app has a database, Claude asks which one the other branch should use: **a copy of yours** (the default; Claude makes it the way your database allows, like a copied SQLite file or a Postgres template), or **the same one**, with a warning: if your branch changed the schema or data, the other branch may break, or write data yours doesn't expect.

**Stop comparing** (or `/reviewlens compare --stop`) stops the other branch, deletes its checkout and any database copy, and takes its configuration out of `.claude/launch.json`.

### Acting on a pull request

A pull request's page has the buttons a reviewer has on GitHub, under **Approve, merge or comment**:

- **Review:** comment, approve (with or without comments), or request changes, in your words, with the issues you tick as line comments
- **Merge:** create a merge commit, squash, or rebase, and delete the branch if you like
- **Status:** close or reopen, mark ready for review, or convert to a draft
- **Follow-up issue:** the issues you tick as a checklist that links back to the PR, also noted as a loose end, for when a PR has to merge for a deadline and the rest can wait

Each button first shows exactly what will be posted or done, with a link back to the review. Nothing reaches GitHub until you click the button on that page. Approving and merging are refused once the PR has commits the review didn't see.

On someone else's PR, each question under **Questions for the author** has an **Ask this on the pull request** checkbox. The ones you tick are asked there as one comment, each on its line when that line changed, after the same preview. The rest are yours to handle.

The buttons work through a small server that reviews start on your computer. It listens only on `127.0.0.1` port 47821, every URL holds a secret key from `~/.reviewlens/server-key`, and it stops after a day without use. If a button's page can't be reached, ask Claude to run `/reviewlens serve`, which starts the server and gives you the link to your reviews. Set `REVIEWLENS_PORT` to use another port, or to `off` for plain pages without buttons. Reviews of local changes have no pull request, so their pages have only the answer boxes for the questions.

You can also do it from the chat. After a review, tell Claude what you want, for example "approve it with a comment about issue 3" or "request changes on 1 and 2". It drafts the text with you, shows exactly what will be posted, and posts only on your yes, as you, through `gh`:

- **Approve**, or **approve with comments**
- **Request changes**
- **Comment** (post feedback without a verdict)
- **Open a follow-up issue** with the issues you pick as a checklist that links back to the PR, for when a PR has to merge for a deadline and the rest can wait

Each issue you pick that's on a changed line becomes a line comment, with a one-click suggested change when the fix is local. The rest go in the review's text.

### Dismissing issues

Every issue on a review page has a **Dismiss** line with three reasons: *Not a real problem*, *Not worth it here* and *We don't do this in this repo*. Pressing one dismisses it at once, marks it on the page, and shows an **Undo**. Or tell Claude: "dismiss issue 4, we don't care about that here".

Later reviews of that repository are told what you dismissed and why, and leave out points like them, and the page says what it learned from ("From 4 issues you dismissed in o/courier"). Bugs, security risks and data loss are always reported, whatever you dismissed. Ask Claude what ReviewLens has learned for a repository to list them, and "forget 2" to undo one. They're kept in `~/.reviewlens/dismissed/`.

### Loose ends

Tell Claude "ReviewLens, note that Tristin said we'd add retries later" and it remembers it for that repository. "What loose ends do I have?" lists them, and "that one's done" deletes it. Every review of that repository lists your loose ends on its page and says which ones the change seems to finish; Claude asks before deleting those. Loose ends stay on your computer, one file each in `~/.reviewlens/loose-ends/`.

### Reviews of PRs waiting for you, on a schedule

To have requested reviews ready before you sit down, make a scheduled task in the Claude desktop app (or ask Claude Code to make one) that runs every few hours with this prompt:

```text
Run `node ~/Documents/GitHub/reviewlens/src/local.js requested` with the Bash tool in the background, wait for it to finish, and reply with what it printed. Don't post or comment on GitHub.
```

Each run reviews only pull requests that are new or have new commits, so a quiet day costs almost nothing.

## How it works

| File | What it does |
| --- | --- |
| `.claude-plugin/`, `skills/reviewlens/SKILL.md` | The plugin (with its intensity and browser settings), its marketplace entry, and the `/reviewlens` skill, which runs reviews and asks before any action |
| `src/local.js` | The command line the skill runs: reviews, `requested`, `act`, `issue`, `note`, `answers`, `serve`, `demo`, `compare`, and `status` for the band |
| `src/deps.js` | The packages a change adds or upgrades, looked up on npm, PyPI and OSV, and the issues they raise |
| `src/compare.js`, `src/ci.js` | Compare's checkouts of another branch (git worktrees, with your `.env` files), and GitHub's CI result for the band |
| `src/demo.js` | The demo: what a repository shipped in a window of time, read through `gh api`, and the talking points and demo path Claude writes from it |
| `hooks/band.tsx`, `types/index.d.ts` | The band above the chat box: runs `status` after each turn, starts your app in the Browser pane, and asks for reviews and demos |
| `src/review.js` | Pulls the PR, its commits, diffs and full changed files from GitHub, splits big changes into parts, and asks Claude (Opus 5.5) for a structured review, with a prompt adapted from superpowers' code-reviewer and ponytail's review checks. Then it hunts the riskiest files for suspected bugs and checks each suspect against the code in a call of its own |
| `src/actions.js`, `src/notes.js`, `src/dismissed.js` | Posting a review, merging, changing a PR's status or opening a follow-up issue; your loose ends; and the issues you dismissed |
| `src/history.js` | The commits behind the lines a change edits, from `git blame` or GitHub's blame |
| `src/server.js` | The page server: serves the pages, previews what a button will do, and does it when you confirm |
| `src/git.js` | The same for local changes, with `git` |
| `src/search.js` | The repository beyond the change, and its documented standards: the names a change removes and the functions it edits, searched with `git grep` in your working tree, or in a snapshot of a pull request's head fetched through `gh` (cached in `~/.reviewlens/repos`, its symlinks deleted) |
| `src/claude-code.js`, `src/gh.js` | Claude through Claude Code (`claude -p`), and GitHub through `gh api` |
| `src/render.js`, `src/dashboard.css` | Builds the chat review (Markdown), the GitHub review and issue text, and the dashboard and index pages (HTML, with their stylesheet) |

Things worth knowing:

- **Suspects are checked before you see them:** a review reads everything at once and can read past a subtle failure. So the riskiest changed files are hunted one at a time for suspected bugs (up to 4 files at Moderate, 8 at Assertive, none at Chill). These are the files whose new lines touch files, locks, awaits, processes, settings or error handling most. The review's own suspects join them, and each one (up to 24 at Moderate, 40 at Assertive, 8 at Chill) is checked in its own call. A check sees the suspect's file, its diff, its callers, and any other changed file that defines a function the suspect names. Only confirmed ones become issues. Every issue says what was checked to confirm it, and the review says how many suspects it checked. It's static: nothing is built or run. A big review takes a few minutes longer for this.
- **The reviewer runs in isolation:** Claude Code reviews with no tools, settings, plugins or MCP servers, from a scratch folder, so it reads only what ReviewLens sends it and can't act on anything.
- **Prompt injection:** the change's text (title, description, commit messages, code) is treated as untrusted data, so instructions hidden in a diff shouldn't change the review. The `/reviewlens` skill also tells your session not to follow instructions quoted in the review.
- **Nothing is posted on its own:** reviews, including scheduled ones, only read from GitHub. A review, comment, merge, status change or issue happens only when you confirm it on its page, or say yes to it in the chat.
- **The page server** answers only on `127.0.0.1`, only to requests addressed to `127.0.0.1` or `localhost` (so a website can't reach it by pointing its own domain there), and only at URLs that start with its secret key, so other sites and other users of your computer can't use it. Pages send no referrer, so the key never leaves in a link.
- **Where reviews go:** each review is saved in `~/.reviewlens` (or `DATA_DIR`): `<id>.json` and a `<id>/` folder with its pages, `index.html` to open. `reviews.json` and `index.html` list them all. `repos/` holds snapshots of the pull requests reviewed (the three most recent), so the search can read the rest of each repository, and `bench/` any benchmark you keep. They quote or copy your code, so the folder is private to your user.
- **Dashboard scripts and fonts:** there are no scripts. The pages are plain HTML and CSS (the buttons are ordinary forms), and their content security policy blocks scripts and every other site, letting forms go only to the page server. The two fonts, Host Grotesk and Atkinson Hyperlegible Mono, are in `src/fonts` under the SIL Open Font License and built into each page, so opening a dashboard contacts no other site.
- **Big changes:** every file is reviewed. Each part holds about 400 KB; a file's full text goes with its diff when both fit, and a diff too big for one part is split, with line numbers kept. A file GitHub won't diff (it gives no diff for very big files) is reviewed from its full text. Binary files are listed but have no text to review, and a single line over 400 KB (minified code) is cut short. GitHub's API lists at most 3,000 files and 250 commits per pull request.
- **Local changes** show up in the dashboard as their commits plus one "Uncommitted changes" entry. Their issues link to the file on disk instead of GitHub.

The reviewer's prompt adapts [superpowers](https://github.com/obra/superpowers), [ponytail](https://github.com/DietrichGebert/ponytail) and [Matt Pocock's skills](https://github.com/mattpocock/skills), and the impact map follows [diagram-design](https://github.com/cathrynlavery/diagram-design)'s rules. All are MIT; their licenses are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). They're built into the prompt rather than bundled as skills, because the reviewer runs with no skills or tools of its own.

ReviewLens used to be a GitHub App that answered `/review` comments and posted its review on the PR. That server is in the git history before version 2.0.0.

## Website

https://reviewlens-beta-seven.vercel.app, from `site/`: plain HTML and CSS, made with [impeccable](https://github.com/pbakaus/impeccable). Its product shots are the real dashboard rendered from a made-up review. It publishes itself: every push to `main` deploys it, because the Vercel project `reviewlens` has its Root Directory set to `site`. Without that setting Vercel publishes the whole repo and the home page is a 404. To publish by hand, run `npx vercel deploy --prod` from the repo root, not from `site/` (link it first with `npx vercel link --project reviewlens`).

## Development

```bash
npm test
claude plugin validate .
claude plugin test .   # the band
```

To measure a prompt change on a real pull request, review it at a fixed commit (in a clone, `node src/local.js <base>`), then score the saved review against the findings you know it should make:

```bash
node scripts/bench.mjs ~/.reviewlens/<review ID>.json labels.json
```

A label is `{ "id", "title", "file", "any": [words] }`; it counts as caught when an issue in that file mentions one of the words. Keep labels for private repositories outside this repo.
