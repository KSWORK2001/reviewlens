import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { collectLocalChanges, localStatus } from "../src/git.js";
import { ghOctokit } from "../src/gh.js";
import { parsePullRequest } from "../src/local.js";
import { reviewChanges } from "../src/review.js";
import { dashboardFiles, indexEntry, renderIndex, reviewMarkdown } from "../src/render.js";
import { gitIn, temp } from "./helpers.js";

test("parsePullRequest reads owner/repo#N, PR URLs and #N, and leaves branch names alone", () => {
  const here = () => "me/app";
  assert.deepEqual(parsePullRequest("o/r#7", here), { owner: "o", repo: "r", pull_number: 7 });
  assert.deepEqual(parsePullRequest("https://github.com/o/r.js/pull/12/", here), { owner: "o", repo: "r.js", pull_number: 12 });
  assert.deepEqual(parsePullRequest("#3", here), { owner: "me", repo: "app", pull_number: 3 });
  assert.equal(parsePullRequest("main", here), null);
  assert.equal(parsePullRequest("feature/login", here), null);
  assert.equal(parsePullRequest("", here), null);
});

test("gh stand-in: pages are joined, files come raw, errors say what gh said", async () => {
  const calls = [];
  const run = (bin, args, opts, done) => {
    const stdin = new PassThrough();
    let input = "";
    stdin.on("data", (d) => (input += d));
    stdin.on("finish", () => {
      calls.push({ bin, args, input });
      if (args.includes("repos/o/r/pulls/404")) done(new Error("exit 1"), "", "gh: Not Found (HTTP 404)");
      else if (args.includes("--paginate")) done(null, JSON.stringify([[{ n: 1 }], [{ n: 2 }]]), "");
      else done(null, "raw file text", "");
    });
    return { stdin };
  };
  const gh = ghOctokit({ run });
  const pr = { owner: "o", repo: "r", pull_number: 7 };
  assert.deepEqual(await gh.paginate(gh.rest.pulls.listFiles, pr), [{ n: 1 }, { n: 2 }]);
  assert.deepEqual(calls[0].args, ["api", "--paginate", "--slurp", "repos/o/r/pulls/7/files?per_page=100"]);
  const { data } = await gh.rest.repos.getContent({ owner: "o", repo: "r", path: "src/a b.js", ref: "abc" });
  assert.equal(data, "raw file text");
  assert.ok(calls[1].args.includes("repos/o/r/contents/src/a%20b.js?ref=abc"));
  assert.ok(calls[1].args.includes("Accept: application/vnd.github.raw+json"));
  const err = await gh.rest.pulls.get({ ...pr, pull_number: 404 }).catch((e) => e);
  assert.match(err.message, /gh api: gh: Not Found \(HTTP 404\)/);
  assert.equal(err.status, 404, "postReview's line-comment fallback needs the HTTP status");

  // gh exiting 0 without reading the whole request isn't a success.
  const early = ghOctokit({
    run: (bin, args, opts, done) => {
      const stdin = new PassThrough();
      setImmediate(() => (stdin.emit("error", new Error("write EPIPE")), done(null, "{}", "")));
      return { stdin };
    },
  });
  await assert.rejects(early.rest.issues.create({ owner: "o", repo: "r", title: "t" }), /gh api stopped before reading the whole request: write EPIPE/);
});

const ai = {
  summary: "Adds a greeting.",
  walkthrough: [{ file: "new.txt", what: "Greets." }],
  strengths: ["Small"],
  issues: [{ severity: "important", title: "No newline", file: "new.txt", start_line: null, line: 1, problem: "P.", impact: "I.", fix: "F.", replacement: "" }],
  questions: [{ question: "Why no newline?", file: "new.txt", line: 1 }],
  recommendations: [],
  verdict: { ready: "with_fixes", reasoning: "Fix the newline." },
  commits: [{ sha: "uncommitted", summary: "Adds new.txt." }],
};
let sent;
const claude = {
  beta: { messages: { stream: (params) => ((sent = params), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) }) } },
};

test("local review: branch commits, uncommitted and untracked changes, rendered as files to open from disk", async (t) => {
  const dir = temp(t);
  const git = gitIn(dir);
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.js"), "one();\ntwo();\n");
  writeFileSync(join(dir, "gone.js"), "bye();\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("switch", "-qc", "feature");
  writeFileSync(join(dir, "a.js"), "one();\nzwei();\n");
  git("commit", "-qam", "Rename two\n\nIn German.");
  unlinkSync(join(dir, "gone.js"));
  writeFileSync(join(dir, "new.txt"), "hello");
  writeFileSync(join(dir, "my notes.md"), "# hi\n");
  // Windows forbids " in file names, and making a symlink there needs admin rights.
  const posix = process.platform !== "win32";
  const odd = posix ? ['say "hi".js'] : [];
  for (const name of odd) writeFileSync(join(dir, name), "hi();\n");
  const secret = join(mkdtempSync(join(tmpdir(), "reviewlens-outside-")), "credentials");
  t.after(() => rmSync(join(secret, ".."), { recursive: true, force: true }));
  writeFileSync(secret, "aws_secret=xyz\n");
  if (posix) symlinkSync(secret, join(dir, "config.txt"));

  const changes = collectLocalChanges(dir, "main");
  const byName = Object.fromEntries(changes.files.map((f) => [f.filename, f]));
  assert.deepEqual(Object.keys(byName).sort(), ["a.js", ...(posix ? ["config.txt"] : []), "gone.js", "my notes.md", "new.txt", ...odd], "spaces and quotes in a path survive");
  if (posix) assert.match(byName["config.txt"].patch, /credentials/, "a symlink's diff shows where it points");
  assert.deepEqual([byName["a.js"].status, byName["a.js"].additions, byName["a.js"].deletions], ["modified", 1, 1]);
  assert.equal(byName["gone.js"].status, "removed");
  assert.equal(byName["new.txt"].status, "added", "untracked files are included");
  assert.match(byName["a.js"].patch, /^@@ -1,2 \+1,2 @@\n one\(\);\n-two\(\);\n\+zwei\(\);$/, "the patch holds only hunks");
  assert.deepEqual(changes.commits.map((c) => [c.message, c.files.length]), [["Rename two\n\nIn German.", 1], ["Uncommitted changes", posix ? 5 : 3]]);
  assert.deepEqual(Object.keys(changes.contents).sort(), ["a.js", "my notes.md", "new.txt", ...odd], "removed files and symlinks have no contents");
  assert.doesNotMatch(JSON.stringify(changes), /aws_secret/, "nothing outside the repository is read");
  assert.equal(changes.base, "main");
  assert.equal(changes.title, "Changes on feature");

  const r = await reviewChanges(changes, { client: claude });
  assert.match(sent.messages[0].content, /^Local changes, no pull request yet, in local\//);
  assert.equal(r.commits[1].summary, "Adds new.txt.");

  const files = dashboardFiles(r);
  assert.deepEqual(Object.keys(files).sort(), ["all.html", "index.html", `${r.commits[0].sha}.html`, "uncommitted.html"].sort());
  for (const html of Object.values(files)) {
    assert.doesNotMatch(html, /reviewlens:|url\("\/fonts|>Open on GitHub<|#null/, "every link and font works from disk");
    assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none';/);
  }
  assert.match(files["index.html"], /href="all\.html#note-1"/);
  assert.match(files["index.html"], /href="uncommitted\.html"/);
  assert.match(files["index.html"], /url\("data:font\/woff2;base64,/);

  assert.match(files["index.html"], /href="all\.html#file-\d"/, "walkthrough and questions link into the diff");
  assert.match(reviewMarkdown(r, "file:///x/index.html"), /\[`new\.txt:1`\]\(file:\/\/\/.+\/new\.txt\)/, "issues link to the file on disk");

  const index = renderIndex([indexEntry(r, "abc")]);
  assert.match(index, /href="abc\/index\.html">Changes on feature<\/a>/);
  assert.match(index, /Ready to merge, with fixes · 1 should fix, 1 question/);
  assert.match(index, /font-src data:/);
  assert.doesNotMatch(index, /url\("\/fonts/);
});

test("local review: only uncommitted changes when there's no remote", (t) => {
  const dir = temp(t);
  const git = gitIn(dir);
  git("init", "-q");
  writeFileSync(join(dir, "a.js"), "one();\n");
  git("add", ".");
  git("commit", "-qm", "base");
  assert.equal(collectLocalChanges(dir).files.length, 0);
  writeFileSync(join(dir, "a.js"), "uno();\n");
  const changes = collectLocalChanges(dir);
  assert.equal(changes.title.startsWith("Uncommitted changes on "), true);
  assert.deepEqual(changes.commits.map((c) => c.sha), ["uncommitted"]);
  assert.throws(() => collectLocalChanges(dir, "nope"), /isn't a branch/);

  // A new branch with no upstream, in a clone with no origin/HEAD, still compares against origin/main.
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "--", "a.js");
  git("switch", "-qc", "topic");
  writeFileSync(join(dir, "a.js"), "ichi();\n");
  git("commit", "-qam", "Japanese");
  const branch = collectLocalChanges(dir);
  assert.equal(branch.base, "origin/main");
  assert.deepEqual(branch.commits.map((c) => c.message), ["Japanese"]);
});

test("status: the band's summary, this folder's last review while the code is unchanged, its demos, and no CI or comparing without a remote", (t) => {
  const dir = temp(t);
  const data = temp(t);
  const git = gitIn(dir);
  git("init", "-q");
  writeFileSync(join(dir, "a.js"), "one();\n");
  git("add", ".");
  git("commit", "-qm", "base");
  writeFileSync(join(dir, "a.js"), "uno();\n");
  writeFileSync(join(dir, "new.js"), "two();\n");
  mkdirSync(join(dir, ".claude"));
  writeFileSync(join(dir, ".claude", "launch.json"), JSON.stringify({ configurations: [{ name: "reviewlens" }, { name: "web" }] }));
  const status = () => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL("../src/local.js", import.meta.url)), "status"], { cwd: dir, env: { ...process.env, DATA_DIR: data }, encoding: "utf8" }));

  const s = localStatus(dir);
  assert.deepEqual({ ...s, fingerprint: undefined }, { root: s.root, branch: s.branch, files: 3, additions: 3, deletions: 1, fingerprint: undefined });
  // A review records the same fingerprint, so the band can tell it's still current.
  assert.equal(collectLocalChanges(dir).fingerprint, s.fingerprint);
  writeFileSync(join(data, "reviews.json"), JSON.stringify([{ root: s.root, fingerprint: s.fingerprint, ready: "no", issues: { critical: 1, important: 0, minor: 0 } }]));
  assert.deepEqual(status(), { ...s, review: { ready: "no", issues: { critical: 1, important: 0, minor: 0 }, isCurrent: true }, demos: ["web"], ci: null, comparing: [] });

  // Editing a file git doesn't track yet changes it too.
  writeFileSync(join(dir, "new.js"), "dos();\n");
  assert.notEqual(localStatus(dir).fingerprint, s.fingerprint);
  assert.equal(status().review.isCurrent, false);

  // Outside a repository, only the demos.
  rmSync(join(dir, ".git"), { recursive: true });
  assert.deepEqual(status(), { review: null, demos: ["web"], ci: null, comparing: [] });
});
