// Compare: another branch checked out beside your working copy, so Claude can run both, each in its own Browser pane
// tab. A checkout is a git worktree of your repository at that branch's tip, in <dir>/<repo folder>-<id>/<branch>,
// with your .env files copied, since git doesn't carry them. Your own folder is never touched.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const resolves = (root, ref) => {
  try {
    git(root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`);
    return true;
  } catch {
    return false;
  }
};
// Where this repository's checkouts go: its folder name, and a hash of its path so two repos of one name don't meet.
// realpath: git reports worktrees by their real path (/private/var, not /var, on macOS).
const home = (root, dir) => join(existsSync(dir) ? realpathSync(dir) : dir, `${basename(root)}-${createHash("sha1").update(root).digest("hex").slice(0, 8)}`);
const rootOf = (cwd) => git(cwd, "rev-parse", "--show-toplevel");

// The repository's default branch, by origin/HEAD, else main.
export function defaultBranch(cwd) {
  try {
    return git(rootOf(cwd), "rev-parse", "--abbrev-ref", "origin/HEAD").replace(/^origin\//, "");
  } catch {
    return "main";
  }
}

export function prepareCompare(cwd, base, { dir }) {
  const root = rootOf(cwd);
  const current = git(root, "rev-parse", "--abbrev-ref", "HEAD");
  // A name git would read as an option, or no branch name at all, never reaches the commands below.
  if (base.startsWith("-")) throw new Error(`"${base}" isn't a branch name.`);
  try {
    git(root, "check-ref-format", "--branch", base);
  } catch {
    throw new Error(`"${base}" isn't a branch name.`);
  }
  if (base === current) throw new Error(`You're on ${base} already: compare it with another branch, like ${defaultBranch(root)}.`);
  try {
    git(root, "fetch", "--quiet", "origin", base);
  } catch {
    // offline, no origin, or a branch only you have: the local one does
  }
  const local = `refs/heads/${base}`;
  const remote = `refs/remotes/origin/${base}`;
  const hasLocal = resolves(root, local);
  const hasRemote = resolves(root, remote);
  if (!hasLocal && !hasRemote) throw new Error(`There's no branch called ${base}, here or on origin.`);
  // The local branch unless origin has commits it doesn't, so a stale local main isn't what you compare against.
  const isAhead = hasLocal && hasRemote && (() => {
    try {
      git(root, "merge-base", "--is-ancestor", remote, local);
      return true;
    } catch {
      return false;
    }
  })();
  const ref = hasLocal && (!hasRemote || isAhead) ? local : remote;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const target = join(home(root, dir), base.replace(/[^\w.-]+/g, "-"));
  if (existsSync(target)) git(root, "worktree", "remove", "--force", target);
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
  git(root, "worktree", "add", "--detach", target, ref);
  // Ignored by git, so the checkout doesn't have them: .env, .env.local, apps/web/.env.development and the like.
  const envs = git(root, "ls-files", "--others", "--ignored", "--exclude-standard", "--directory").split("\n").filter((f) => /(^|\/)\.env[^/]*$/.test(f));
  for (const f of envs) {
    mkdirSync(dirname(join(target, f)), { recursive: true });
    copyFileSync(join(root, f), join(target, f));
  }
  return { root, current, base, ref: ref.replace(/^refs\/(heads|remotes)\//, ""), dir: target, sha: git(target, "rev-parse", "HEAD"), envs };
}

// The checkouts there are now for this repository: [{ dir, branch }].
export function comparing(cwd, { dir }) {
  const root = rootOf(cwd);
  const mine = home(root, dir) + sep;
  return git(root, "worktree", "list", "--porcelain").split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9))
    .filter((d) => d.startsWith(mine)).map((d) => ({ dir: d, branch: relative(mine, d) }));
}

// Deletes this repository's checkouts, with whatever was in them (installed packages, copied .env files).
export function stopCompare(cwd, { dir }) {
  const root = rootOf(cwd);
  const gone = comparing(root, { dir });
  for (const c of gone) git(root, "worktree", "remove", "--force", c.dir);
  git(root, "worktree", "prune");
  return gone;
}
