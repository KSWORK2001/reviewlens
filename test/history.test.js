import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectLocalChanges } from "../src/git.js";
import { lineHistory, touchedRanges } from "../src/history.js";
import { reviewChanges } from "../src/review.js";
import { renderOverview } from "../src/render.js";
import { gitIn, temp } from "./helpers.js";

test("touchedRanges: the old lines a patch removes or edits, joined into ranges; pure additions edit none", () => {
  assert.deepEqual(touchedRanges("@@ -10,6 +10,5 @@\n a\n-b\n-c\n+C\n d\n-e\n f"), [[11, 12], [14, 14]]);
  assert.deepEqual(touchedRanges("@@ -1,2 +1,3 @@\n a\n+new\n b"), []);
});

test("lineHistory finds the commit that last changed the lines a local change edits, message and all", async (t) => {
  const dir = temp(t);
  const git = gitIn(dir);
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "deliver.js"), "export function shouldRetry(status) {\n  return status >= 400;\n}\n");
  git("add", ".");
  git("commit", "-qm", "Add retries");
  writeFileSync(join(dir, "deliver.js"), "export function shouldRetry(status) {\n  return status >= 500; // 4xx won't get better by retrying\n}\n");
  git("commit", "-qam", "Stop retrying client errors\n\n410 Gone was retried 8 times and got us rate limited.");
  const fix = git("rev-parse", "HEAD").trim();
  git("switch", "-qc", "faster");
  writeFileSync(join(dir, "deliver.js"), "export function shouldRetry(status) {\n  return status >= 400;\n}\n");
  git("commit", "-qam", "Retry more");

  const change = collectLocalChanges(dir, "main");
  const history = await lineHistory(change);
  assert.deepEqual(history.map((h) => [h.file, h.ranges]), [["deliver.js", [[2, 2]]]]);
  assert.equal(history[0].commits[0].sha, fix);
  assert.match(history[0].commits[0].message, /^Stop retrying client errors\n\n410 Gone was retried 8 times/);

  // The reviewer gets it, told to catch an undone fix; the page says it was read.
  let sent;
  const ai = { summary: "s", walkthrough: [], assumed_load: "a CLI", strengths: [], issues: [], suspects: [], questions: [], recommendations: [], loose_ends_done: [], verdict: { ready: "yes", reasoning: "ok" }, commits: [] };
  const client = { beta: { messages: { stream: (p) => ((sent ??= p), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) }) } } };
  const r = await reviewChanges({ ...change, history }, { client });
  assert.match(sent.messages[0].content, new RegExp(`<line_history>\\n<file path="deliver.js" lines="2">\\n<commit sha="${fix.slice(0, 7)}" date="\\d{4}-\\d\\d-\\d\\d">\\nStop retrying client errors`));
  assert.match(sent.system, /a change that undoes a fix one of them made/);
  assert.match(renderOverview(r, "x"), /<dt>Line history<\/dt><dd>1 earlier commit behind the edited lines, read<\/dd>/);
});

test("for a pull request, lineHistory blames on GitHub at the merge base, keeping only commits behind the edited lines", async () => {
  const asked = [];
  const octokit = {
    rest: { repos: { compareCommits: async (p) => (asked.push(p.basehead), { data: { merge_base_commit: { sha: "mmm" } } }) } },
    graphql: async (query, vars) => (asked.push(vars), { repository: { object: { blame: { ranges: [
      { startingLine: 1, endingLine: 9, commit: { oid: "old1", committedDate: "2025-01-01T00:00:00Z", message: "Start" } },
      { startingLine: 10, endingLine: 12, commit: { oid: "fix2", committedDate: "2026-03-01T00:00:00Z", message: "Stop on 410\n" } },
    ] } } } }),
  };
  const change = { owner: "o", repo: "r", number: 5, baseSha: "bbb", headSha: "hhh", files: [{ filename: "deliver.js", status: "modified", patch: "@@ -10,3 +10,3 @@\n a\n-b\n+B\n c" }, { filename: "new.js", status: "added", patch: "@@ -0,0 +1 @@\n+x" }] };
  const history = await lineHistory(change, { octokit });
  assert.deepEqual(asked, ["bbb...hhh", { owner: "o", repo: "r", sha: "mmm", path: "deliver.js" }]);
  assert.deepEqual(history, [{ file: "deliver.js", ranges: [[11, 11]], commits: [{ sha: "fix2", date: "2026-03-01T00:00:00Z", message: "Stop on 410" }] }]);
  const broken = await lineHistory(change, { octokit: { rest: { repos: { compareCommits: async () => { throw new Error("offline"); } } } } });
  assert.deepEqual(broken, []);
});
