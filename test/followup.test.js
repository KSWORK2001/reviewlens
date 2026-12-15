import { test } from "node:test";
import assert from "node:assert/strict";
import { pullDiscussion, reviewChanges } from "../src/review.js";
import { renderOverview, reviewMarkdown } from "../src/render.js";

const issue = (title, file, line, severity = "important") => ({ severity, scope: "in_diff", category: "correctness", effort: "quick_win", kind: "bug", lines_saved: null, title, file, start_line: null, line, problem: "P.", impact: "I.", fix: "F.", evidence: "E.", replacement: "" });
const AI = { summary: "s", walkthrough: [], assumed_load: "a CLI", strengths: [], issues: [issue("Retries never stop", "deliver.js", 19, "critical")], suspects: [], questions: [], recommendations: [], loose_ends_done: [], verdict: { ready: "with_fixes", reasoning: "Fix retries." }, commits: [] };
const CHANGE = {
  owner: "o", repo: "courier", number: 418, title: "Retry webhooks", body: "", author: "ana", head: "retries", base: "main", headSha: "ccc3333",
  url: "https://github.com/o/courier/pull/418", additions: 3, deletions: 1,
  files: [{ filename: "deliver.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1,3 @@\n-a\n+b\n+c\n+d" }],
  commits: [{ sha: "aaa1111", message: "Add retries", additions: 1, deletions: 0, files: [] }, { sha: "bbb2222", message: "Stop on 410", additions: 1, deletions: 1, files: [] }, { sha: "ccc3333", message: "Sign each retry", additions: 1, deletions: 0, files: [] }],
  contents: { "deliver.js": "b\nc\nd\n" },
};
const PREVIOUS = {
  id: "11111111-1111-1111-1111-111111111111", createdAt: "2026-12-10T09:00:00.000Z", headSha: "aaa1111",
  issues: [{ n: 1, severity: "critical", title: "Retries never stop", file: "deliver.js", line: 19, problem: "P.", fix: "F." }, { n: 2, severity: "important", title: "Every 4xx is retried", file: "deliver.js", line: 25, problem: "P.", fix: "F." }, { n: 3, severity: "minor", title: "Old helper", file: "gone.js", line: null, problem: "P.", fix: "F." }],
};

// Claude Code as the review sees it: the review, and the follow-up check, told apart by their system prompts.
function claude() {
  const asked = [];
  const answer = (p) => (p.system.includes("looking at a change again") ? { earlier: [{ n: 1, status: "open", note: "`retry()` still has no limit.", same_as: 1 }, { n: 2, status: "fixed", note: "Stops on 410 now.", same_as: null }] } : AI);
  const client = { beta: { messages: { stream: (p) => (asked.push(p), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } };
  return { client, asked };
}

test("a follow-up review says which earlier issues are fixed, with the commits since, and marks the ones raised before", async () => {
  const { client, asked } = claude();
  const r = await reviewChanges(structuredClone(CHANGE), { client, previous: PREVIOUS });
  const follow = asked.find((p) => p.system.includes("looking at a change again"));
  assert.match(follow.messages[0].content, /<issue n="2" severity="important" at="deliver.js:25">\nEvery 4xx is retried/);
  assert.match(follow.messages[0].content, /<commits_since>\n<commit sha="bbb2222">\nStop on 410\n<\/commit>\n<commit sha="ccc3333">/);
  assert.match(follow.messages[0].content, /<file path="gone.js">\(not part of the change any more\)<\/file>/);
  assert.deepEqual(r.followUp.commits.map((c) => c.sha), ["bbb2222", "ccc3333"]);
  assert.deepEqual(r.followUp.earlier.map((e) => [e.n, e.status]), [[1, "open"], [2, "fixed"], [3, "unclear"]]);
  assert.equal(r.issues[0].raised_before, 1);

  const md = reviewMarkdown(r, "http://x");
  assert.match(md, /### Since your last review\n\nLast reviewed 2026-12-10 09:00 UTC, at aaa1111; 2 new commits since\. 1 fixed, 1 still open, 1 can't tell\./);
  assert.match(md, /- ✅ \*\*Fixed:\*\* #2 Every 4xx is retried · `deliver\.js:25` · Stops on 410 now\./);
  assert.match(md, /Retries never stop\*\* · .* · raised before as #1/);
  const html = renderOverview(r, "x");
  assert.match(html, /<h2 class="section-h" id="since">Since your last review<\/h2>/);
  assert.match(html, /<span class="chip">Raised before as #1<\/span>/);
});

test("after a rebase there's no list of new commits, and with no earlier issues there's no follow-up call", async () => {
  const { client, asked } = claude();
  const r = await reviewChanges(structuredClone(CHANGE), { client, previous: { ...PREVIOUS, headSha: "rebased0" } });
  assert.equal(r.followUp.commits, null);
  assert.match(reviewMarkdown(r, "http://x"), /the branch was rebased or force-pushed since/);
  const none = claude();
  const plain = await reviewChanges(structuredClone(CHANGE), { client: none.client, previous: { ...PREVIOUS, issues: [] } });
  assert.equal(plain.followUp, null);
  assert.equal(none.asked.filter((p) => p.system.includes("looking at a change again")).length, 0);
  void asked;
});

test("pullDiscussion reads reviews, line comments and comments, oldest first, and the review gets them as data", async () => {
  const octokit = {
    paginate: async (endpoint) => endpoint(),
    rest: {
      pulls: {
        listReviews: () => [{ user: { login: "coderabbitai[bot]" }, state: "CHANGES_REQUESTED", submitted_at: "2026-12-10T10:00:00Z", body: "Retries never stop." }, { user: { login: "ana" }, state: "COMMENTED", submitted_at: "2026-12-10T11:00:00Z", body: "" }],
        listReviewComments: () => [{ user: { login: "tristin" }, path: "deliver.js", line: 25, created_at: "2026-12-10T09:30:00Z", body: "410 shouldn't retry." }],
      },
      issues: { listComments: () => { throw new Error("gone"); } },
    },
  };
  const discussion = await pullDiscussion(octokit, CHANGE);
  assert.deepEqual(discussion.map((d) => [d.who, d.where]), [["tristin", "deliver.js:25"], ["coderabbitai[bot]", "a review (changes requested)"]]);
  assert.deepEqual(await pullDiscussion(octokit, { ...CHANGE, number: undefined }), []);

  const { client, asked } = claude();
  await reviewChanges({ ...structuredClone(CHANGE), discussion }, { client });
  assert.match(asked[0].messages[0].content, /<discussion>\n<said by="tristin" on="deliver.js:25" at="2026-12-10T09:30:00Z">\n410 shouldn't retry\.\n<\/said>/);
  assert.match(asked[0].system, /Don't raise a point someone already made unless the code still has the problem/);
});

test("an earlier issue you dismissed shows as dismissed, and isn't sent to Claude to judge again", async () => {
  const { client, asked } = claude();
  const previous = { ...PREVIOUS, issues: PREVIOUS.issues.map((f) => (f.n === 3 ? { ...f, isDismissed: true } : f)) };
  const r = await reviewChanges(structuredClone(CHANGE), { client, previous });
  const follow = asked.find((p) => p.system.includes("looking at a change again"));
  assert.doesNotMatch(follow.messages[0].content, /Old helper/);
  assert.deepEqual(r.followUp.earlier.map((e) => [e.n, e.status]), [[1, "open"], [2, "fixed"], [3, "dismissed"]]);
  assert.match(reviewMarkdown(r, "http://x"), /1 fixed, 1 still open, 1 dismissed\./);
  // All dismissed: nothing to ask Claude.
  const none = claude();
  const quiet = await reviewChanges(structuredClone(CHANGE), { client: none.client, previous: { ...PREVIOUS, issues: PREVIOUS.issues.map((f) => ({ ...f, isDismissed: true })) } });
  assert.equal(quiet.followUp, null);
});
