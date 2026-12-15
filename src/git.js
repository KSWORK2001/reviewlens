// Collects local changes with git, in the same shape as collectPullRequest, so a branch or an uncommitted change
// can be reviewed before it has a pull request.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "-M"];

// Git C-quotes a path holding a quote, backslash or control character, even with core.quotePath=false: "b/a\"b.js".
const ESC = { a: "\x07", b: "\b", t: "\t", n: "\n", v: "\v", f: "\f", r: "\r" };
const unquote = (s) => (s.startsWith('"') ? s.slice(1, -1).replace(/\\([0-7]{3}|.)/g, (_, c) => (c.length === 3 ? String.fromCharCode(parseInt(c, 8)) : (ESC[c] ?? c))) : s);
const Q = String.raw`"(?:[^"\\]|\\.)*"`;
const PATHS = [
  [new RegExp(`^\\+\\+\\+ (${Q}|b/.+?)\t?$`, "m"), 2],
  [new RegExp(`^rename to (${Q}|.+)$`, "m"), 0],
  [new RegExp(`^--- (${Q}|a/.+?)\t?$`, "m"), 2],
  // Binary and mode-only changes name the file only here.
  // shortcut: an unquoted path containing " b/" misparses on this line; git gives no other name for such changes.
  [new RegExp(`^diff --git (?:${Q}|a/.+?) (${Q}|b/.+)$`, "m"), 2],
];
const fileName = (head) => {
  for (const [re, prefix] of PATHS) {
    const m = re.exec(head);
    if (m) return unquote(m[1]).slice(prefix);
  }
  throw new Error(`Can't read the file name in: ${head.split("\n")[0]}`);
};

// Splits `git diff` output into GitHub-style file entries, whose patch holds only the hunks (as parsePatch expects).
export function parseDiff(text) {
  return text
    .split(/^(?=diff --git )/m)
    .filter((block) => block.startsWith("diff --git "))
    .map((block) => {
      const [head, ...hunks] = block.split(/^(?=@@ )/m);
      const patch = hunks.join("").replace(/\n$/, "");
      const rows = patch ? patch.split("\n") : [];
      // Git ends ---/+++ lines with a tab when the path has a space.
      const status = /^new file/m.test(head) ? "added" : /^deleted file/m.test(head) ? "removed" : /^rename to /m.test(head) ? "renamed" : "modified";
      const from = new RegExp(`^rename from (${Q}|.+)$`, "m").exec(head)?.[1];
      return {
        filename: fileName(head),
        ...(from && { previous_filename: unquote(from) }),
        status,
        additions: rows.filter((l) => l.startsWith("+")).length,
        deletions: rows.filter((l) => l.startsWith("-")).length,
        patch: patch || null,
      };
    });
}

// New files git doesn't track yet, as diffs against nothing (`git diff` leaves them out).
// shortcut: one git process per untracked file, so the band slows in a folder with thousands of them; hash them with one `git hash-object --stdin-paths` if that bites.
function untracked(root) {
  return git(root, "ls-files", "--others", "--exclude-standard", "-z")
    .split("\0")
    .filter((file) => file && !file.endsWith("/")) // a nested repository shows up as its folder; it isn't part of this one
    .map((file) => {
      try {
        return git(root, "diff", ...DIFF, "--no-index", "--", "/dev/null", file);
      } catch (err) {
        if (err.status === 1) return err.stdout; // --no-index exits 1 when the files differ
        throw err;
      }
    })
    .join("");
}

const resolves = (root, ref) => {
  try {
    git(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
// This folder's repository as owner/repo, from its GitHub remote, or local/<folder name> when it has none.
export function repoName(cwd) {
  const root = git(cwd, "rev-parse", "--show-toplevel").trim();
  let url = "";
  try {
    url = git(root, "remote", "get-url", "origin").trim();
  } catch {
    // no origin remote
  }
  const m = /github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(url);
  return m ? `${m[1]}/${m[2]}` : `local/${basename(root)}`;
}

const sum = (files, key) => files.reduce((n, f) => n + f[key], 0);

// Everything on this branch that `base` doesn't have, committed or not, as one diff: by default against the remote's
// default branch (origin/HEAD, else origin/main or origin/master), else the upstream branch, else just the uncommitted changes.
function branchDiff(cwd, base) {
  const root = git(cwd, "rev-parse", "--show-toplevel").trim();
  if (!resolves(root, "HEAD")) throw new Error("This repository has no commits yet, so there's nothing to compare against.");
  if (base && !resolves(root, base)) throw new Error(`\`${base}\` isn't a branch, tag or commit in this repository.`);
  base ||= ["origin/HEAD", "origin/main", "origin/master", "@{upstream}"].find((ref) => resolves(root, ref)) ?? "HEAD";
  const mergeBase = git(root, "merge-base", "HEAD", base).trim();
  const extra = untracked(root);
  const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
  return { root, base, mergeBase, branch, extra, text: git(root, "diff", ...DIFF, mergeBase) + extra };
}

// Names the exact change a diff holds, so a review can tell whether the code changed since.
const fingerprint = (text) => createHash("sha1").update(text).digest("hex");

// This branch's change in brief, for the band above Claude Code's chat box.
export function localStatus(cwd) {
  const { root, branch, text } = branchDiff(cwd);
  const files = parseDiff(text);
  return { root, branch, files: files.length, additions: sum(files, "additions"), deletions: sum(files, "deletions"), fingerprint: fingerprint(text) };
}

export function collectLocalChanges(cwd, wanted) {
  const { root, base, mergeBase, branch, extra, text } = branchDiff(cwd, wanted);
  const baseName = base === "HEAD" ? base : git(root, "rev-parse", "--abbrev-ref", base).trim() || base;
  const headSha = git(root, "rev-parse", "HEAD").trim();
  let author = "you";
  try {
    author = git(root, "config", "user.name").trim() || author;
  } catch {
    // no user.name set
  }

  const files = parseDiff(text);
  const commits = git(root, "log", "--reverse", "--format=%H%x00%an%x00%aI%x00%B%x1e", `${mergeBase}..HEAD`)
    .split("\x1e")
    .filter((s) => s.trim())
    .map((record) => {
      const [sha, name, date, message] = record.replace(/^\n/, "").split("\0");
      const changed = parseDiff(git(root, "show", ...DIFF, "--format=", sha));
      return { sha, message: message.trim(), author: name, date, additions: sum(changed, "additions"), deletions: sum(changed, "deletions"), files: changed };
    });
  const committed = commits.length;
  // Uncommitted work shows up as one more "commit", so the dashboard and Claude see it apart from what's committed.
  const pending = parseDiff(git(root, "diff", ...DIFF, "HEAD") + extra);
  if (pending.length) {
    commits.push({ sha: "uncommitted", message: "Uncommitted changes", author, date: new Date().toISOString(), additions: sum(pending, "additions"), deletions: sum(pending, "deletions"), files: pending });
  }

  const contents = {};
  for (const f of files) {
    if (f.status === "removed") continue;
    // A symlink's diff already shows where it points; following it could send files from outside the repo. So only a
    // regular file is read, and only if what got opened is that same file, read through what was opened. The open
    // doesn't follow a symlink (where the OS can refuse to) and doesn't wait (a FIFO swapped in would block it), and
    // anything swapped in between the check and the open is some other file, which is skipped.
    let fd;
    try {
      const file = join(root, f.filename);
      const checked = lstatSync(file, { bigint: true });
      if (!checked.isFile()) continue;
      fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
      const opened = fstatSync(fd, { bigint: true });
      if (!opened.isFile() || opened.ino !== checked.ino || opened.dev !== checked.dev) continue;
      const text = readFileSync(fd, "utf8");
      if (!text.includes("\0")) contents[f.filename] = text; // binary files have no text to review
    } catch {
      // A symlink, or a file removed since: the diff still covers it.
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }
  const [owner, repo] = repoName(root).split("/");
  return {
    owner,
    repo,
    number: null,
    root,
    title: committed ? `Changes on ${branch}` : `Uncommitted changes on ${branch}`,
    body: "",
    url: null,
    author,
    base: baseName,
    head: pending.length ? `${branch} (with uncommitted changes)` : branch,
    headSha,
    // What the change started from, for the history of the lines it edits.
    baseSha: mergeBase,
    fingerprint: fingerprint(text),
    additions: sum(files, "additions"),
    deletions: sum(files, "deletions"),
    files,
    commits,
    contents,
  };
}
