// The history behind the lines a change removes or edits: the commits that last changed them, with their messages,
// from `git blame` for local changes and GitHub's blame for pull requests, so the review can catch a change that undoes
// an earlier fix or a deliberate workaround, and ask why the old code was written as it was.
import { execFileSync } from "node:child_process";
import { parsePatch } from "./render.js";

// shortcut: the first 10 edited files and 20 commits; enough to catch an undone fix without slowing big reviews.
const MAX_FILES = 10;
const MAX_COMMITS = 20;

// The old file's line ranges a patch removes or edits, as [[first, last], …]. Pure additions edit no old lines.
export function touchedRanges(patch) {
  const lines = parsePatch(patch).filter((r) => r.type === "del").map((r) => r.old);
  const ranges = [];
  for (const n of lines) {
    const last = ranges.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges;
}

const overlaps = (ranges, a, b) => ranges.some(([x, y]) => a <= y && b >= x);
const edited = (change) => change.files.filter((f) => f.patch && (f.status === "modified" || f.status === "renamed")).map((f) => ({ f, ranges: touchedRanges(f.patch) })).filter((x) => x.ranges.length).slice(0, MAX_FILES);

// git blame --porcelain, read: each line's commit, and each commit's summary and time the first time it appears.
function blameLocal(root, base, path, ranges) {
  const args = ["blame", "--porcelain", ...ranges.flatMap(([a, b]) => ["-L", `${a},${b}`]), base, "--", path];
  const out = execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 });
  const shas = new Set();
  for (const line of out.split("\n")) {
    const m = /^([0-9a-f]{40}) \d+ \d+/.exec(line);
    if (m) shas.add(m[1]);
  }
  return [...shas].map((sha) => {
    const [date, ...message] = execFileSync("git", ["log", "-1", "--format=%cI%n%B", sha], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim().split("\n");
    return { sha, date, message: message.join("\n").trim() };
  });
}

const BLAME = `query($owner: String!, $repo: String!, $sha: GitObjectID!, $path: String!) {
  repository(owner: $owner, name: $repo) { object(oid: $sha) { ... on Commit { blame(path: $path) { ranges { startingLine endingLine commit { oid committedDate message } } } } } }
}`;

async function blameGitHub(octokit, { owner, repo }, base, path, ranges) {
  const data = await octokit.graphql(BLAME, { owner, repo, sha: base, path });
  const seen = new Map();
  for (const r of data?.repository?.object?.blame?.ranges ?? []) {
    if (overlaps(ranges, r.startingLine, r.endingLine) && !seen.has(r.commit.oid)) seen.set(r.commit.oid, { sha: r.commit.oid, date: r.commit.committedDate, message: r.commit.message.trim() });
  }
  return [...seen.values()];
}

// [{ file, ranges, commits: [{ sha, date, message }] }] for the files the change edits; [] when there's no history to
// read (new files only, no base, or git or GitHub out of reach, which is said once and isn't a reason to stop).
export async function lineHistory(change, { octokit } = {}) {
  const files = edited(change);
  if (!files.length) return [];
  try {
    let base = change.baseSha;
    if (change.number) {
      // A pull request's diff is against where its branch left the base, not the base's newest commit.
      const { data } = await octokit.rest.repos.compareCommits({ owner: change.owner, repo: change.repo, basehead: `${change.baseSha}...${change.headSha}` });
      base = data.merge_base_commit?.sha ?? base;
    }
    if (!base) return [];
    const out = [];
    let left = MAX_COMMITS;
    for (const { f, ranges } of files) {
      if (left <= 0) break;
      const path = f.previous_filename ?? f.filename;
      const commits = (change.number ? await blameGitHub(octokit, change, base, path, ranges) : blameLocal(change.root, base, path, ranges)).slice(0, left);
      left -= commits.length;
      if (commits.length) out.push({ file: f.filename, ranges, commits });
    }
    return out;
  } catch (err) {
    console.error(`Couldn't read the history of the edited lines, so the review goes on without it: ${String(err.message).trim().slice(0, 200)}`);
    return [];
  }
}
