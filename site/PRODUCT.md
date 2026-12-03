# Product

<!-- impeccable:product-schema 1 -->

<!-- Written by impeccable's init flow from the owner's written brief, with no interview: nobody could answer questions in the session that wrote it. Lines marked "Assumption:" were inferred, not confirmed. -->

## Platform

web

## Stack

Static HTML and CSS, with a little JavaScript only where a motion or a copy-to-clipboard button needs it. No framework and no build step. Hosted on Vercel as static files. Fonts self-hosted or system; no trackers or analytics. Must work with and without JavaScript. (Confirmed in the brief.)

## Users

Developers who use Claude Code and review GitHub pull requests, especially long or AI-written ones, and who want to understand a change well enough to argue about it with its author before approving.

Assumption: the people reading this site are developers the owner may give access to the private repository, and people looking at the owner's work (it links from his portfolio). There is no public sign-up.

## Product Purpose

ReviewLens 2.0.0 is a personal Claude Code plugin that helps you review code. `/reviewlens` reviews a GitHub pull request, every open pull request waiting for your review, or your local branch with its uncommitted changes, and writes an HTML page for each review that explains the change, so a 500-line pull request stops being a wall of diff. When you've decided, it can act on the pull request for you, but only after you've seen exactly what will happen and said yes.

Success: you read one page and know whether the change is ready, how it works, what's wrong with it and what to ask its author.

## Positioning

It reviews for you, not for the repository: nothing is posted on its own, the review runs on your own Claude Code login, the pages and your notes stay on your computer, and it remembers your personal loose ends per repository ("Tristin said we'd add retries later"). It explains how the change works file by file, rather than repeating the pull request's description.

## Operating Context

- Runs inside a Claude Code session as `/reviewlens`, or from a terminal with `npm run review`.
- Targets: `/reviewlens` (this branch plus uncommitted and untracked changes), `/reviewlens main` (against another branch, tag or commit), `/reviewlens owner/repo#123` (a pull request; a URL or `#123` also works), `/reviewlens requested` (every open pull request where you're a requested reviewer; ones already reviewed at their current commit are skipped).
- Needs Node 22 or newer, Claude Code v2.1.271 or newer, and, for pull requests, the GitHub CLI signed in (`gh auth login`). Nothing to `npm install`, no API key.
- Install: `claude plugin marketplace add KSWORK2001/reviewlens`, then `claude plugin install reviewlens@reviewlens`. The GitHub repository is private, so installing needs access to it.
- Release page: https://github.com/KSWORK2001/reviewlens/releases/tag/v2.0.0

## Capabilities and Constraints

What 2.0.0 does, and nothing else may be claimed:

- One HTML page per review: a verdict (Ready to merge, Ready to merge with fixes, or Not ready to merge) with a sentence or two of why; what the change does; how it works, file by file in reading order; strengths; issues numbered and grouped as Critical (must fix), Important (should fix) and Minor (nice to have), each with `file:line`, what's wrong, why it matters and a fix; questions for the author tied to a `file:line`; your loose ends for that repository and which ones the change seems to finish; recommendations; and every commit's diff with the notes on their lines. An index page lists every review, newest first.
- The chat gets the same review, plus a prompt to fix every issue with an AI agent.
- Every changed file is reviewed. A change too big for one prompt is reviewed in parts and combined into one verdict.
- Review intensity: Chill, Moderate (default) or Assertive, set in `/config` or per review with `--chill`, `--moderate`, `--assertive`.
- Buttons on a pull request's page: comment, approve, or request changes (issues you tick become line comments); merge (merge commit, squash or rebase, optionally deleting the branch); close or reopen; mark ready for review or convert to a draft; open a follow-up issue. Each opens a tab showing exactly what will happen and acts only when you confirm there. Approving and merging are refused once the pull request has commits the review didn't see. Local reviews have no buttons.
- The same actions can be asked for in the chat; Claude shows what will be posted and posts only on your yes, as you, through `gh`.
- Loose ends: a personal, per-repository memory kept on your computer in `~/.reviewlens/loose-ends/`.
- Reviews only read from GitHub. Pages are saved in `~/.reviewlens`. The page server listens only on 127.0.0.1, at URLs that hold a secret key. Dashboard pages run no scripts.
- The reviewer runs in isolation (no tools, settings, plugins or MCP servers) and treats the change's text as untrusted data.
- Not in 2.0.0, so never shown or implied: a section about code left behind outside the diff, diagrams, learnings.
- No GitHub write has run against a real pull request yet; they're covered by tests against a stand-in. (From the release notes.)

## Brand Commitments

- Name: ReviewLens. Version on this site: 2.0.0.
- Voice: plain, specific, unhyped; the README's own words.
- Built by Karan Shrivastava; portfolio https://portfolio-five-self-60.vercel.app.
- The reviewer's prompt adapts obra/superpowers' code-reviewer template and DietrichGebert/ponytail's review checks, both MIT; credit them.
- The product's own dashboard now wears this site's system: graphite ground, the verdict on a yellow inspection tag, the action forms on a yellow sheet, Host Grotesk and Atkinson Hyperlegible Mono (both SIL OFL, in `../src/fonts`). Screenshots of it should match the site.

## Evidence on Hand

- The real dashboard renderer (`../src/render.js`), which can render pages for a synthetic review. Product imagery must come from it, with made-up data for a fictional repository; never code or text from a real repository (the owner's repositories are private).
- README.md and the 2.0.0 release notes.
- Absences that must not be fabricated: no public repository link, no price, no license claim for ReviewLens itself (its package says UNLICENSED), no testimonials, no user counts, no benchmarks, no "trusted by" logos.

## Product Principles

1. You decide; it only drafts. Every write waits for your confirmation and shows exactly what it will do.
2. Explain the change, don't repeat it: how it works beats what the description says.
3. Private by default: your login, your computer, your notes.
4. Every file, one verdict: big changes are not skimmed.
5. Say only what's true today.

## Accessibility & Inclusion

Keyboard accessible, works without JavaScript, respects reduced motion. (Confirmed in the brief.) Assumption: WCAG 2.2 AA as the bar.
