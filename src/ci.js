// What GitHub's CI says about this branch, for the band: the checks on the latest commit pushed, or how many commits
// aren't pushed yet. null when there's nothing to say: no GitHub remote, a branch never pushed, no checks, or GitHub
// out of reach.
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const ghApi = async (path) => JSON.parse((await run("gh", ["api", path], { timeout: 10_000, maxBuffer: 1 << 24 })).stdout);
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
// Neutral, skipped and stale checks don't fail a commit on GitHub either.
const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure"]);

// checkRuns: the commit's check runs (GitHub Actions and apps); statuses: its commit statuses, the latest per context.
export function ciSummary(checkRuns, statuses) {
  const each = [
    ...checkRuns.map((r) => (r.status !== "completed" ? "running" : FAILED.has(r.conclusion) ? "failing" : "ok")),
    ...statuses.map((s) => (s.state === "pending" ? "running" : s.state === "success" ? "ok" : "failing")),
  ];
  if (!each.length) return null;
  const failing = each.filter((x) => x === "failing").length;
  if (failing) return { state: "failing", failing, total: each.length };
  return { state: each.includes("running") ? "running" : "passed", total: each.length };
}

// repo: owner/repo, as repoName gives it.
export async function ciStatus(root, repo, { api = ghApi } = {}) {
  if (repo.startsWith("local/")) return null;
  let pushed;
  try {
    pushed = git(root, "rev-parse", "@{upstream}");
  } catch {
    return null; // never pushed, or no upstream branch
  }
  const unpushed = Number(git(root, "rev-list", "--count", "@{upstream}..HEAD"));
  if (unpushed > 0) return { state: "unpushed", unpushed };
  try {
    const [runs, combined] = await Promise.all([api(`repos/${repo}/commits/${pushed}/check-runs?per_page=100`), api(`repos/${repo}/commits/${pushed}/status`)]);
    return ciSummary(runs.check_runs, combined.statuses);
  } catch {
    return null; // offline, or gh not signed in: the band leaves CI out rather than guess
  }
}
