// The ReviewLens command line, which the Claude Code plugin runs. GitHub goes through your `gh` login, Claude through
// Claude Code. Reviews only read; the GitHub actions (act, issue) run only when you ask for them.
//   node src/local.js                    review this branch and any uncommitted changes, against the default branch
//   node src/local.js main               the same, against another branch, tag or commit
//   node src/local.js owner/repo#123     review a pull request (also a PR URL, or #123 for this repo's PR)
//   node src/local.js requested          review every open PR you're asked to review, skipping ones already reviewed
//     add --chill, --moderate or --assertive (or --intensity <level>) to set how hard the review pushes, and
//     --no-open to not open the page in the browser (Claude shows it in the desktop app's Browser pane instead)
//   node src/local.js act <review ID> approve|request-changes|comment [--issues 1,3]   your review text on stdin
//   node src/local.js issue <review ID> --issues 2,4                                   an opening note on stdin
//   node src/local.js note add [--repo owner/repo]                                     the loose end on stdin
//   node src/local.js note list [--repo owner/repo]
//   node src/local.js note done <ID> [<ID>…]                                            deletes them
//   node src/local.js dismiss <review ID> --issues 4 [--reason not_real|not_worth|not_here]   later reviews leave out points like it
//   node src/local.js dismissed list [--repo owner/repo]
//   node src/local.js dismissed forget <ID> [<ID>…]                                     undoes them
//   node src/local.js answers <review ID> [--wait]     your answers to its questions from the page; --wait waits for new ones
//   node src/local.js serve              start the page server (reviews start it too) and print the link to every review
//   node src/local.js serve --pane       the same, and keep running, for the desktop app's Browser pane to start
//   node src/local.js demo [--since release|7d|2026-12-01] [--detail quick|standard|deep]
//                                        talking points and a demo path for what this repository shipped since then,
//                                        from its merged PRs, commits and release notes (default: since the latest release),
//                                        as a page opened in a new browser tab (not with --no-open)
//   node src/local.js compare [<branch>]  check out another branch (default: the default branch) beside this one, with
//                                        the .env files copied, for Claude to run both in the Browser pane
//   node src/local.js compare --stop     delete those checkouts
//   node src/local.js status             JSON for the band above Claude Code's chat box: this branch's change, its last
//                                        review, and the demos in .claude/launch.json
// Reviews go to ~/.reviewlens (or DATA_DIR): <id>/index.html is each one's dashboard, index.html lists them all.
// The page server, on 127.0.0.1 port 47821 (or REVIEWLENS_PORT; "off" turns it off), serves them with working buttons.
import { execFile, execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { realpathSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { text as readStdin } from "node:stream/consumers";
import { fileURLToPath, pathToFileURL } from "node:url";
import { collectPullRequest, INTENSITIES, linkedIssues, pullDiscussion, reviewChanges } from "./review.js";
import { collectShipped, demoMarkdown, demoPage, DETAILS, parseSince, writeDemo } from "./demo.js";
import { ciStatus } from "./ci.js";
import { checkDependencies } from "./deps.js";
import { lineHistory } from "./history.js";
import { comparing, defaultBranch, prepareCompare, stopCompare } from "./compare.js";
import { collectLocalChanges, localStatus, repoName } from "./git.js";
import { dashboardFiles, indexEntry, numbered, renderIndex, reviewMarkdown } from "./render.js";
import { ghOctokit } from "./gh.js";
import { openFollowUpIssue, postReview } from "./actions.js";
import { addNote, loadNotes, removeNotes } from "./notes.js";
import { dismissIssue, forgetDismissed, loadDismissed, REASONS } from "./dismissed.js";
import { answersFile, reviewServer } from "./server.js";
import { repoContext } from "./search.js";

const DIR = process.env.DATA_DIR ?? join(homedir(), ".reviewlens");
const INDEX = join(DIR, "reviews.json");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const href = (...parts) => pathToFileURL(join(DIR, ...parts)).href;
const gh = (...args) => execFileSync("gh", args, { encoding: "utf8", maxBuffer: 1 << 26 });
const PORT = process.env.REVIEWLENS_PORT ?? "47821";
const SERVER = PORT === "off" ? null : `http://127.0.0.1:${PORT}`;

// A pull request as { owner, repo, pull_number }, or null when the argument isn't one.
export function parsePullRequest(arg, currentRepo) {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+)(?:#|\/pull\/)(\d+)\/?$/.exec(arg);
  if (m) return { owner: m[1], repo: m[2], pull_number: Number(m[3]) };
  const n = /^#?(\d+)$/.exec(arg);
  if (!n) return null;
  const [owner, repo] = currentRepo().split("/");
  return { owner, repo, pull_number: Number(n[1]) };
}

// Pulls `--name value` and `--level` flags out of the arguments, leaving the rest in order.
export function parseArgs(argv) {
  const rest = [...argv];
  const take = (name) => {
    const i = rest.indexOf(name);
    return i < 0 ? undefined : rest.splice(i, 2)[1];
  };
  // Typed by hand in the plugin settings, so " Chill" counts as chill.
  const setting = take("--intensity")?.trim().toLowerCase();
  const override = Object.keys(INTENSITIES).find((level) => rest.includes(`--${level}`));
  if (override) rest.splice(rest.indexOf(`--${override}`), 1);
  // The plugin setting arrives unsubstituted or empty when it was never set (e.g. with --plugin-dir): use the default.
  const intensity = override ?? (Object.hasOwn(INTENSITIES, setting ?? "") ? setting : "moderate");
  const issues = take("--issues");
  const picks = issues ? issues.split(",").map(Number) : [];
  if (picks.some((n) => !Number.isInteger(n) || n < 1)) throw new Error(`--issues takes issue numbers like 1,3, not "${issues}".`);
  const open = !rest.includes("--no-open");
  if (!open) rest.splice(rest.indexOf("--no-open"), 1);
  return { intensity, picks, open, repo: take("--repo"), since: take("--since"), detail: take("--detail"), reason: take("--reason"), rest };
}

const loadIndex = () => readFile(INDEX, "utf8").then(JSON.parse, (err) => (err.code === "ENOENT" ? [] : Promise.reject(err)));

// The secret every page server URL starts with, made on first use.
async function serverKey() {
  const file = join(DIR, "server-key");
  const key = await readFile(file, "utf8").catch((err) => (err.code === "ENOENT" ? null : Promise.reject(err)));
  if (key) return key.trim();
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  // wx: when two runs make one at once, the first one's wins.
  await writeFile(file, randomBytes(24).toString("hex"), { mode: 0o600, flag: "wx" }).catch((err) => (err.code === "EEXIST" ? null : Promise.reject(err)));
  return (await readFile(file, "utf8")).trim();
}

const serverUp = () => fetch(`${SERVER}/ping`, { signal: AbortSignal.timeout(1000) }).then(async (res) => (await res.text()) === "ReviewLens", () => false);

// Starts the page server in the background unless it's already running. It stops after a day without use.
// shortcut: one server per port serves one DATA_DIR; runs with another DATA_DIR need their own REVIEWLENS_PORT.
async function ensureServer() {
  if (await serverUp()) return true;
  spawn(process.execPath, [fileURLToPath(import.meta.url), "serve", "--foreground"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (await serverUp()) return true;
  }
  console.error(`ReviewLens couldn't start its page server on port ${PORT}, so the buttons on review pages won't work. If another app uses that port, set REVIEWLENS_PORT to a free one.`);
  return false;
}

// Where pages are: on the page server, which this starts, or on disk when it can't run. act is where page buttons
// send to; link() is a page's URL.
async function pages() {
  if (!SERVER) return { act: null, link: href };
  const key = await serverKey();
  const served = (...parts) => `${SERVER}/${key}/${parts.join("/")}`;
  return { act: served("act"), link: (await ensureServer()) ? served : href };
}

async function serve([mode]) {
  if (!SERVER) throw new Error("The page server is off: REVIEWLENS_PORT is set to off.");
  const key = await serverKey();
  if (mode !== "--foreground") {
    if (!(await ensureServer())) return void (process.exitCode = 1);
    console.log(`Your reviews, with working buttons: ${SERVER}/${key}/index.html`);
    // The Browser pane shows pages only while a process it started runs. The page server itself runs on its own,
    // so the buttons keep working with the pane closed. While the pane is open, an hourly ping keeps the server from
    // stopping for lack of use, and starts it again if it stopped anyway.
    // shortcut: the pane's process may not see a REVIEWLENS_PORT set in your shell; put it in launch.json's env if so.
    if (mode === "--pane") setInterval(ensureServer, 60 * 60 * 1000);
    return;
  }
  const server = reviewServer({ dir: DIR, key, octokit: ghOctokit() });
  let idle;
  const wait = () => {
    clearTimeout(idle);
    idle = setTimeout(() => process.exit(0), 24 * 60 * 60 * 1000); // a review starts it again
  };
  server.on("request", wait);
  server.listen(Number(PORT), "127.0.0.1", wait);
}

// Saves the review and its dashboard, and puts it at the top of the index page. Returns its dashboard's URL.
async function save(r, id, web) {
  await mkdir(join(DIR, id), { recursive: true, mode: 0o700 }); // reviews quote private code
  await writeFile(join(DIR, `${id}.json`), JSON.stringify(r));
  for (const [name, html] of Object.entries(dashboardFiles(r, { act: web.act, id }))) await writeFile(join(DIR, id, name), html);
  // shortcut: read-modify-write, so two runs finishing at the same moment can drop one entry; lock the file if that happens.
  const entries = [indexEntry(r, id), ...(await loadIndex())];
  await writeFile(INDEX, JSON.stringify(entries, null, 1));
  await writeFile(join(DIR, "index.html"), renderIndex(entries));
  return web.link(id, "index.html");
}

const notesFor = async (repo) => (await loadNotes(DIR)).filter((n) => n.repo === repo);
// What the review reads beyond the change: where the rest of the repository mentions it, its standards, the issues it
// closes, what's already been said on the pull request, and the commits behind the lines it edits.
const withContext = async (changes, octokit) =>
  Object.assign(changes, repoContext(changes, join(DIR, "repos")), {
    linked: await linkedIssues(octokit, changes),
    discussion: await pullDiscussion(octokit, changes),
    history: await lineHistory(changes, { octokit }),
  });

// The last review of this same change (this pull request, or this folder's local changes) when the code has changed
// since: its issues, numbered as its page numbered them, so the new review can say which are fixed.
async function previousReview(changes) {
  const key = changes.number ? `${changes.owner}/${changes.repo}#${changes.number}` : null;
  const e = (await loadIndex()).find((x) => (key ? x.key === key : x.root && x.root === changes.root));
  if (!e || (key ? e.headSha === changes.headSha : e.fingerprint === changes.fingerprint)) return null;
  const r = await readFile(join(DIR, `${e.id}.json`), "utf8").then(JSON.parse, () => null);
  if (!r?.issues?.length) return null;
  console.error(`Checking which of the ${r.issues.length} issues from the last review are fixed…`);
  return { id: e.id, createdAt: r.createdAt, headSha: r.headSha, issues: numbered(r).map(({ n, severity, title, file, line, problem, fix, dismissed }) => ({ n, severity, title, file, line, problem, fix, isDismissed: Boolean(dismissed) })) };
}

async function reviewOne(arg, { intensity, open }) {
  const pr = parsePullRequest(arg ?? "", () => repoName(process.cwd()));
  const octokit = ghOctokit();
  const changes = pr ? await collectPullRequest(octokit, pr) : collectLocalChanges(process.cwd(), arg);
  if (!changes.files.length) return console.log(`Nothing to review: no changes against \`${changes.base}\`.`);
  // Your own change (your branch, or a pull request you opened): its page takes answers to its questions for Claude,
  // where someone else's pull request has you ask them there. Not knowing who you are just means asking.
  const mine = !pr || changes.author === (() => { try { return gh("api", "user", "--jq", ".login").trim(); } catch { return null; } })();
  console.error(`Reviewing ${changes.files.length} changed files with Claude Code, ${intensity} intensity. A big change takes a few minutes…`);
  await withContext(changes, octokit);
  const dependencies = await checkDependencies(changes);
  const previous = await previousReview(changes);
  const dismissed = await loadDismissed(DIR, `${changes.owner}/${changes.repo}`);
  const r = { ...(await reviewChanges(changes, { intensity, looseEnds: await notesFor(`${changes.owner}/${changes.repo}`), dependencies, previous, dismissed })), mine, root: changes.root, fingerprint: changes.fingerprint };
  const id = randomUUID();
  const page = await save(r, id, await pages());
  console.log(reviewMarkdown(r, page));
  console.log(`\nReview ID: ${id}`);
  if (r.mine && r.questions.length && page.startsWith("http")) console.log(`Answers: the page can send the user's answers to its questions. To get them, run: answers ${id} --wait`);
  if (open) openPage(page);
}

// A new tab in the default browser, every time, so the page is there even when the chat moves on; best effort, as
// the link is printed either way.
function openPage(link) {
  const opener = { darwin: "open", win32: "explorer", linux: "xdg-open" }[process.platform];
  if (opener) execFile(opener, [link], () => {});
}

// Every open pull request waiting for your review, one at a time; ones already reviewed at their current head are skipped.
async function reviewRequested({ intensity }) {
  // shortcut: GitHub search returns at most 1,000 results, so past that some PRs wait; split the search by repo if that happens.
  const prs = JSON.parse(gh("search", "prs", "--review-requested=@me", "--state=open", "--json", "number,repository,url", "--limit", "1000"));
  if (prs.length === 1000) console.log("Note: GitHub returns at most 1,000 search results, so some pull requests waiting for you weren't looked at.");
  const seen = new Set((await loadIndex()).map((e) => `${e.key}@${e.headSha}`));
  const octokit = ghOctokit();
  const web = await pages();
  let failed = 0;
  for (const p of prs) {
    const [owner, repo] = p.repository.nameWithOwner.split("/");
    const target = { owner, repo, pull_number: p.number };
    const key = `${owner}/${repo}#${p.number}`;
    try {
      const { data } = await octokit.rest.pulls.get(target);
      if (seen.has(`${key}@${data.head.sha}`)) {
        console.log(`- ${key}: already reviewed at ${data.head.sha.slice(0, 7)}, skipped`);
        continue;
      }
      console.error(`Reviewing ${key}…`);
      const changes = await collectPullRequest(octokit, target);
      await withContext(changes, octokit);
      const r = await reviewChanges(changes, { intensity, looseEnds: await notesFor(`${owner}/${repo}`), dependencies: await checkDependencies(changes), previous: await previousReview(changes), dismissed: await loadDismissed(DIR, `${owner}/${repo}`) });
      const id = randomUUID();
      const done = r.looseEndsDone.length ? `, finishes loose ends ${r.looseEndsDone.map((n) => `#${n.id}`).join(" ")}` : "";
      console.log(`- ${key} "${r.title}": ${r.verdict.ready.replace("_", " ")}, ${r.issues.length} issues, ${r.questions.length} questions${done} → ${await save(r, id, web)} (review ID ${id})`);
    } catch (err) {
      failed++;
      console.log(`- ${key}: couldn't review it: ${err.message}`);
    }
  }
  if (!prs.length) console.log("No open pull requests are waiting for your review.");
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  await writeFile(join(DIR, "index.html"), renderIndex(await loadIndex())); // so the link works before the first review
  console.log(`\nAll reviews: ${web.link("index.html")}`);
  if (failed) process.exitCode = 1;
}

async function loadPullRequestReview(id) {
  if (!UUID.test(id ?? "")) throw new Error("Give the review ID printed after the review.");
  const r = JSON.parse(await readFile(join(DIR, `${id}.json`), "utf8"));
  if (!r.number) throw new Error("That review is of local changes, so there's no pull request to act on.");
  return r;
}

const stdin = () => (process.stdin.isTTY ? "" : readStdin(process.stdin));

async function act([id, action], { picks }) {
  const r = await loadPullRequestReview(id);
  console.log(`Posted: ${await postReview(ghOctokit(), r, { action, picks, body: await stdin() })}`);
}

async function issue([id], { picks }) {
  const r = await loadPullRequestReview(id);
  console.log(`Opened: ${await openFollowUpIssue(ghOctokit(), r, { picks, note: await stdin() })}`);
}

// The answers last sent from a review's page. --wait waits up to a day for ones it hasn't printed yet, so Claude,
// running it in the background, gets them the moment they're sent, even if they were sent before it started.
async function answers([id, wait]) {
  if (!UUID.test(id ?? "")) throw new Error("Give the review ID printed after the review.");
  const file = answersFile(DIR, id);
  const printed = join(DIR, `${id}.answers.seen`); // when the answers it last printed were sent
  const sent = () => stat(file).then((s) => s.mtimeMs, () => 0);
  if (wait === "--wait") {
    const seen = Number(await readFile(printed, "utf8").catch(() => 0));
    for (const end = Date.now() + 24 * 60 * 60 * 1000; (await sent()) === seen; ) {
      if (Date.now() > end) return console.log("No answers came in a day.");
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  // Stamped before reading, so answers replaced in between are printed again rather than skipped.
  const stamp = await sent();
  const list = JSON.parse(await readFile(file, "utf8").catch((err) => (err.code === "ENOENT" ? "[]" : Promise.reject(err))));
  if (!list.length) return console.log("No answers yet.");
  console.log(list.map((a) => `Q${a.n}. ${a.question} (${a.file}${a.line == null ? "" : `:${a.line}`})\nAnswer: ${a.answer}`).join("\n\n"));
  await writeFile(printed, String(stamp), { mode: 0o600 });
}

async function note([sub, ...ids], { repo }) {
  if (sub === "add") {
    const n = await addNote(DIR, repo ?? repoName(process.cwd()), await stdin());
    return console.log(`Noted loose end #${n.id} in ${n.repo}: ${n.text}`);
  }
  if (sub === "done") {
    const gone = await removeNotes(DIR, ids.map(Number));
    return console.log(gone.map((n) => `Deleted loose end #${n.id}: ${n.text}`).join("\n"));
  }
  if (sub === "list") {
    const notes = (await loadNotes(DIR)).filter((n) => !repo || n.repo === repo);
    return console.log(notes.length ? notes.map((n) => `#${n.id} ${n.repo} (noted ${n.createdAt.slice(0, 10)}): ${n.text}`).join("\n") : "No loose ends.");
  }
  throw new Error("Use note add, note list or note done <ID>.");
}

// Dismisses issues of a review, so later reviews of its repository leave out points like them.
async function dismiss([id], { picks, reason = "not_worth" }) {
  if (!UUID.test(id ?? "")) throw new Error("Give the review ID printed after the review.");
  if (!picks.length) throw new Error("Say which issues, like: dismiss <review ID> --issues 4");
  const r = JSON.parse(await readFile(join(DIR, `${id}.json`), "utf8"));
  const { act } = await pages();
  for (const n of picks) {
    const d = await dismissIssue(DIR, { id, r, n, reason, act });
    console.log(`Dismissed issue ${n} (#${d.id}): ${d.title}, as ${REASONS[reason].toLowerCase()}. Later reviews of ${d.repo} leave out points like it.`);
  }
}

// What you've dismissed, per repository, and undoing it.
async function dismissedCmd([sub, ...ids], { repo }) {
  if (sub === "list") {
    const all = await loadDismissed(DIR, repo);
    return console.log(all.length ? all.map((d) => `#${d.id} ${d.repo} (${d.createdAt.slice(0, 10)}, ${REASONS[d.reason].toLowerCase()}): ${d.title}`).join("\n") : "Nothing dismissed.");
  }
  if (sub === "forget") {
    const load = (rid) => readFile(join(DIR, `${rid}.json`), "utf8").then(JSON.parse, () => null);
    const gone = await forgetDismissed(DIR, ids.map(Number), { load, act: (await pages()).act });
    return console.log(gone.map((d) => `Forgot #${d.id}: ${d.title}. Later reviews can raise points like it again.`).join("\n"));
  }
  throw new Error("Use dismissed list or dismissed forget <ID>.");
}

// Talking points and a demo path for what this folder's GitHub repository shipped since `since`, for the chat.
async function demo({ since = "release", detail = "standard", open }) {
  if (!Object.hasOwn(DETAILS, detail)) throw new Error(`--detail takes quick, standard or deep, not "${detail}".`);
  const name = repoName(process.cwd());
  if (name.startsWith("local/")) throw new Error("This folder's repository has no GitHub remote, so there's nothing on GitHub to demo.");
  const [owner, repo] = name.split("/");
  const api = async (path) => JSON.parse(gh("api", path));
  let window;
  if (since === "release") {
    const latest = await api(`repos/${owner}/${repo}/releases/latest`).catch(() => null);
    if (!latest) throw new Error(`${name} has no releases yet: choose a number of days, like --since 7d, or a date.`);
    window = { since: latest.published_at, label: `since ${latest.tag_name}` };
  } else window = parseSince(since);
  const shipped = await collectShipped(api, { owner, repo }, window.since);
  if (!shipped.prs.length && !shipped.commits.length && !shipped.releases.length) return console.log(`Nothing shipped to ${name}'s ${shipped.branch} ${window.label}.`);
  console.error(`Writing a ${detail} demo from ${shipped.prs.length} merged pull requests, ${shipped.commits.length} commits and ${shipped.releases.length} releases with Claude Code…`);
  const written = await writeDemo(shipped, { detail, label: window.label });
  const id = randomUUID();
  await mkdir(join(DIR, id), { recursive: true, mode: 0o700 });
  await writeFile(join(DIR, id, "index.html"), demoPage(shipped, written, { label: window.label, detail }));
  const page = (await pages()).link(id, "index.html");
  console.log(demoMarkdown(shipped, written, { label: window.label, detail }));
  console.log(`\nDemo page: ${page}`);
  if (open) openPage(page);
}

// Another branch checked out beside this one, for Claude to run both; or, with --stop, the checkouts deleted.
async function compare(args) {
  const where = { dir: join(DIR, "compare") };
  if (args.includes("--stop")) {
    const gone = stopCompare(process.cwd(), where);
    return console.log(gone.length ? `Deleted the checkouts of ${gone.map((c) => c.branch).join(", ")}: ${gone.map((c) => c.dir).join(", ")}` : "Nothing to stop: no branch is checked out for comparing.");
  }
  const c = prepareCompare(process.cwd(), args[0] ?? defaultBranch(process.cwd()), where);
  console.log(`Checked out ${c.ref} (${c.sha.slice(0, 7)}) to compare with your branch, ${c.current}, at ${c.dir}`);
  console.log(c.envs.length ? `Copied your .env files there: ${c.envs.join(", ")}` : "There were no .env files to copy.");
  console.log(`Your branch runs from ${c.root} as usual, uncommitted changes included.`);
}

// What the band above Claude Code's chat box shows. Outside a repository, only the demos.
async function status() {
  let change = null;
  try {
    change = localStatus(process.cwd());
  } catch {
    // not a repository, or one with no commits
  }
  const last = change && (await loadIndex()).find((e) => e.root === change.root);
  const launch = await readFile(join(process.cwd(), ".claude", "launch.json"), "utf8").then(JSON.parse, () => null);
  const demos = (Array.isArray(launch?.configurations) ? launch.configurations : []).map((c) => c?.name).filter((n) => typeof n === "string" && n && n !== "reviewlens");
  const review = last ? { ready: last.ready, issues: last.issues, isCurrent: last.fingerprint === change.fingerprint } : null;
  const ci = change ? await ciStatus(change.root, repoName(change.root)) : null;
  const compared = change ? comparing(change.root, { dir: join(DIR, "compare") }).map((c) => c.branch) : [];
  console.log(JSON.stringify({ ...change, review, demos, ci, comparing: compared }));
}

// realpath: Node runs the script by its real path, so a symlinked or junctioned plugin folder still counts as run directly.
if (fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const [command, ...rest] = opts.rest;
    const commands = { requested: () => reviewRequested(opts), act: () => act(rest, opts), issue: () => issue(rest, opts), note: () => note(rest, opts), answers: () => answers(rest), serve: () => serve(rest), demo: () => demo(opts), compare: () => compare(rest), dismiss: () => dismiss(rest, opts), dismissed: () => dismissedCmd(rest, opts), status };
    await (Object.hasOwn(commands, command ?? "") ? commands[command] : () => reviewOne(command, opts))();
  } catch (err) {
    console.error(`ReviewLens: ${err.stderr?.toString().trim() || err.message}`);
    process.exit(1);
  }
}
