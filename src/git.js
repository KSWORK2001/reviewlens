// Collects local changes with git, in the same shape as collectPullRequest, so a branch or an uncommitted change
// can be reviewed before it has a pull request.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

const git = (cwd, ...args) =>
  execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 30, stdio: ["ignore", "pipe", "pipe"] });
const DIFF = ["--no-color", "--no-ext-diff", "--no-textconv", "-M"];

// Splits `git diff` output into GitHub-style file entries, whose patch holds only the hunks (as parsePatch expects).
export function parseDiff(text) {
  return text
    .split(/^(?=diff --git )/m)
    .filter((block) => block.startsWith("diff --git "))
    .map((block) => {
      const [head, ...hunks] = block.split(/^(?=@@ )/m);
      const patch = hunks.join("").replace(/\n$/, "");
      const rows = patch ? patch.split("\n") : [];
      const renamed = /^rename to (.+)$/m.exec(head)?.[1];
      // Git ends ---/+++ lines with a tab when the path has a space.
      // shortcut: binary and mode-only changes name the file only on the `diff --git a/x b/x` line, which misparses paths containing " b/";
      // paths with tabs, newlines or quotes come quoted and aren't unquoted.
      const filename = /^\+\+\+ b\/(.+?)\t?$/m.exec(head)?.[1] ?? renamed ?? /^--- a\/(.+?)\t?$/m.exec(head)?.[1] ?? /^diff --git a\/.+? b\/(.+)$/m.exec(head)[1];
      const status = /^new file/m.test(head) ? "added" : /^deleted file/m.test(head) ? "removed" : renamed ? "renamed" : "modified";
      return {
        filename,
        status,
        additions: rows.filter((l) => l.startsWith("+")).length,
        deletions: rows.filter((l) => l.startsWith("-")).length,
        patch: patch || null,
      };
    });
}

// New files git doesn't track yet, as diffs against nothing (`git diff` leaves them out).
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

// Everything on this branch that `base` doesn't have, committed or not: by default the remote's default branch
// (origin/HEAD, else origin/main or origin/master), else the upstream branch, else just the uncommitted changes.
export function collectLocalChanges(cwd, base) {
  const root = git(cwd, "rev-parse", "--show-toplevel").trim();
  if (!resolves(root, "HEAD")) throw new Error("This repository has no commits yet, so there's nothing to compare against.");
  if (base && !resolves(root, base)) throw new Error(`\`${base}\` isn't a branch, tag or commit in this repository.`);
  base ||= ["origin/HEAD", "origin/main", "origin/master", "@{upstream}"].find((ref) => resolves(root, ref)) ?? "HEAD";
  const baseName = base === "HEAD" ? base : git(root, "rev-parse", "--abbrev-ref", base).trim() || base;
  const mergeBase = git(root, "merge-base", "HEAD", base).trim();
  const headSha = git(root, "rev-parse", "HEAD").trim();
  const branch = git(root, "rev-parse", "--abbrev-ref", "HEAD").trim();
  let author = "you";
  try {
    author = git(root, "config", "user.name").trim() || author;
  } catch {
    // no user.name set
  }
  const extra = untracked(root);

  const files = parseDiff(git(root, "diff", ...DIFF, mergeBase) + extra);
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
    try {
      const text = readFileSync(join(root, f.filename), "utf8");
      if (!text.includes("\0")) contents[f.filename] = text; // binary files have no text to review
    } catch {
      // A symlink to a folder or a file removed since: the diff still covers it.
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
    additions: sum(files, "additions"),
    deletions: sum(files, "deletions"),
    files,
    commits,
    contents,
  };
}
