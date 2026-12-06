import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mergePullRequest, openFollowUpIssue, postReview, setStatus } from "../src/actions.js";
import { parseArgs } from "../src/local.js";
import { addNote, loadNotes, removeNotes } from "../src/notes.js";

const SHA = "a".repeat(40);
const issue = (over) => ({ severity: "important", title: "T", file: "src/app.js", start_line: null, line: null, problem: "P.", impact: "I.", fix: "F.", replacement: "", ...over });
// Issues number most severe first: 1 XSS (critical, on a changed line), 2 Far away (not in the diff), 3 Typo (minor).
const review = {
  owner: "o", repo: "r", number: 7, title: "Add login", url: "https://github.com/o/r/pull/7", headSha: SHA,
  files: [{ filename: "src/app.js", status: "modified", additions: 2, deletions: 1, patch: "@@ -1,2 +1,3 @@\n a();\n+b();\n+c();" }],
  issues: [
    issue({ severity: "minor", title: "Typo", line: 3, replacement: "d();" }),
    issue({ severity: "critical", title: "XSS", start_line: 2, line: 3, replacement: "safe();" }),
    issue({ title: "Far away", line: 40 }),
  ],
};

function fakeOctokit(reject422 = 0, head = SHA, { fork = false, branchGone = false, branchAt = SHA } = {}) {
  const sent = [];
  const pr = { html_url: "https://github.com/o/r/pull/7", node_id: "PR_7", head: { sha: head, ref: "login", repo: { full_name: fork ? "them/r" : "o/r" } }, base: { repo: { full_name: "o/r" } } };
  return {
    sent,
    graphql: async (query, variables) => (sent.push({ query, variables }), {}),
    rest: {
      git: {
        getRef: async () => (branchGone ? Promise.reject(new Error("gh api: Not Found (HTTP 404)")) : { data: { object: { sha: branchAt } } }),
        deleteRef: async (p) => (sent.push({ deleteRef: p }), ""),
      },
      pulls: {
        get: async () => ({ data: pr }),
        update: async (p) => (sent.push({ update: p }), { data: {} }),
        merge: async (p) => (sent.push({ merge: p }), { data: { merged: true } }),
        createReview: async (p) => {
          sent.push(p);
          if (sent.length <= reject422) throw Object.assign(new Error("Unprocessable"), { status: 422 });
          return { data: { html_url: "https://github.com/o/r/pull/7#pullrequestreview-1" } };
        },
      },
      issues: { create: async (p) => (sent.push(p), { data: { html_url: "https://github.com/o/r/issues/8" } }) },
    },
  };
}

test("approve with comments: the user's words, a line comment per picked issue on the diff, the rest in the text", async () => {
  const octokit = fakeOctokit();
  const url = await postReview(octokit, review, { action: "approve", picks: [1, 2], body: "Looks good, two notes.\n" });
  assert.equal(url, "https://github.com/o/r/pull/7#pullrequestreview-1");
  const [p] = octokit.sent;
  assert.deepEqual([p.event, p.commit_id, p.pull_number], ["APPROVE", SHA, 7]);
  assert.equal(p.comments.length, 1, "only the issue on a changed line becomes a line comment");
  assert.deepEqual([p.comments[0].start_line, p.comments[0].line], [2, 3]);
  assert.match(p.comments[0].body, /Critical \(must fix\):\*\* XSS[\s\S]*````suggestion\nsafe\(\);\n````/);
  assert.match(p.body, /^Looks good, two notes\.\n\n- 🟠 Important \(should fix\): \*\*Far away\*\* · \[`src\/app\.js:40`\]\(https:\/\/github\.com\/o\/r\/blob\/a+\/src\/app\.js#L40\)/);
  assert.doesNotMatch(p.body, /Typo/, "unpicked issues stay out");
});

test("request changes falls back to one comment when GitHub rejects a line comment, and checks the action", async () => {
  const octokit = fakeOctokit(1);
  await postReview(octokit, review, { action: "request-changes", picks: [1], body: "Please fix." });
  assert.equal(octokit.sent.length, 2);
  assert.equal(octokit.sent[1].event, "REQUEST_CHANGES");
  assert.deepEqual(octokit.sent[1].comments, []);
  assert.match(octokit.sent[1].body, /Please fix\.\n\n- 🔴 Critical \(must fix\): \*\*XSS\*\*/);
  await assert.rejects(postReview(octokit, review, { action: "merge", picks: [], body: "" }), /approve, request-changes or comment/);
});

test("approving is refused once the PR has new commits; comments still post", async () => {
  const moved = fakeOctokit(0, "b".repeat(40));
  await assert.rejects(postReview(moved, review, { action: "approve", picks: [], body: "LGTM" }), /Not approved: the pull request has new commits since this review \(aaaaaaa → bbbbbbb\)/);
  assert.equal(moved.sent.length, 0, "nothing was posted");
  await postReview(moved, review, { action: "comment", picks: [], body: "One question." });
  assert.equal(moved.sent[0].event, "COMMENT");
});

test("issue numbers the review doesn't have are an error, not silently dropped", async () => {
  const octokit = fakeOctokit();
  await assert.rejects(postReview(octokit, review, { action: "comment", picks: [2, 9], body: "x" }), /This review has no issue 9: its issues are 1 to 3/);
  await assert.rejects(openFollowUpIssue(octokit, review, { picks: [4], note: "" }), /no issue 4/);
  await assert.rejects(openFollowUpIssue(octokit, { ...review, issues: [] }, { picks: [1], note: "" }), /it found none/);
  assert.equal(octokit.sent.length, 0);
});

test("follow-up issue: the picked issues as a checklist that links back to the PR", async () => {
  const octokit = fakeOctokit();
  assert.equal(await openFollowUpIssue(octokit, review, { picks: [2, 3], note: "Merging for Friday's launch." }), "https://github.com/o/r/issues/8");
  const [p] = octokit.sent;
  assert.equal(p.title, "Follow-ups from #7: Add login");
  assert.match(p.body, /^Merging for Friday's launch\.\n\nLeft for later so https:\/\/github\.com\/o\/r\/pull\/7 could merge:\n\n- \[ \] \*\*Far away\*\*[\s\S]*- \[ \] \*\*Typo\*\*/);
  await assert.rejects(openFollowUpIssue(octokit, review, { picks: [], note: "" }), /Pick at least one issue/);
});

test("parseArgs: the plugin setting, a one-off override, and a setting that never got filled in", () => {
  assert.equal(parseArgs(["--intensity", "chill", "o/r#1"]).intensity, "chill");
  assert.deepEqual(parseArgs(["--intensity", "chill", "o/r#1", "--assertive"]).rest, ["o/r#1"]);
  assert.equal(parseArgs(["--intensity", "chill", "--assertive"]).intensity, "assertive");
  assert.equal(parseArgs(["--intensity", "${user_config.intensity}"]).intensity, "moderate");
  assert.equal(parseArgs(["--intensity", ""]).intensity, "moderate");
  assert.equal(parseArgs(["--intensity", " Chill"]).intensity, "chill");
  assert.deepEqual(parseArgs(["act", "id", "approve", "--issues", "1,3"]).picks, [1, 3]);
  assert.throws(() => parseArgs(["--issues", "one"]), /issue numbers like 1,3/);
  assert.deepEqual([parseArgs(["#4", "--no-open"]).open, parseArgs(["#4", "--no-open"]).rest, parseArgs(["#4"]).open], [false, ["#4"], true]);
});

test("loose ends: noted with the user's words, listed per repo, deleted when done", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cli = (args, input = "") =>
    execFileSync(process.execPath, [fileURLToPath(new URL("../src/local.js", import.meta.url)), "note", ...args], { env: { ...process.env, DATA_DIR: dir }, input, encoding: "utf8" });
  assert.equal(cli(["add", "--repo", "o/r"], "Tristin said we'd add retries later\n"), "Noted loose end #1 in o/r: Tristin said we'd add retries later\n");
  cli(["add", "--repo", "o/other"], "Docs for the CLI");
  assert.match(cli(["list", "--repo", "o/r"]), /^#1 o\/r \(noted \d{4}-\d\d-\d\d\): Tristin said we'd add retries later\n$/);
  assert.equal(cli(["done", "1"]), "Deleted loose end #1: Tristin said we'd add retries later\n");
  assert.match(cli(["list"]), /^#2 o\/other/);
  assert.throws(() => cli(["done", "1"]), /No loose end with ID 1/, "a typo can't pass as done");
  assert.throws(() => cli(["done"]), /Give the loose ends' IDs/);
  assert.throws(() => cli(["add", "--repo", "o/r"], "  "), /Say what the loose end is/);
});

test("loose ends noted at the same moment are all kept", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await Promise.all([1, 2, 3, 4, 5].map((i) => addNote(dir, "o/r", `note ${i}`)));
  assert.deepEqual((await loadNotes(dir)).map((n) => n.id), [1, 2, 3, 4, 5]);
  // Finishing some while adding others keeps every note that wasn't finished.
  const kept = (await loadNotes(dir)).filter((n) => [1, 3].includes(n.id)).map((n) => n.text);
  await Promise.all([removeNotes(dir, [2, 4]), addNote(dir, "o/r", "note 6"), removeNotes(dir, [5]), addNote(dir, "o/r", "note 7")]);
  assert.deepEqual((await loadNotes(dir)).map((n) => n.text).sort(), [...kept, "note 6", "note 7"].sort());
  assert.deepEqual(readdirSync(join(dir, "loose-ends")).filter((name) => name.startsWith(".")), [], "no drafts left behind");
});

test("a suggestion holding a fence of its own gets a longer one, so GitHub applies all of it", async () => {
  const octokit = fakeOctokit();
  const replacement = "x();\n````\ny();";
  await postReview(octokit, { ...review, issues: [issue({ line: 3, replacement })] }, { action: "comment", picks: [1], body: "See the suggestion." });
  assert.ok(octokit.sent[0].comments[0].body.endsWith(`\`\`\`\`\`suggestion\n${replacement}\n\`\`\`\`\``));
});

test("comments and change requests need the user's text; an approval doesn't", async () => {
  const octokit = fakeOctokit();
  await assert.rejects(postReview(octokit, review, { action: "request-changes", picks: [1], body: " " }), /Write your review first/);
  await postReview(octokit, review, { action: "approve", picks: [], body: "" });
  assert.equal(octokit.sent[0].event, "APPROVE");
});

test("merge: only the reviewed commits, and only this repository's branch is deleted", async () => {
  const octokit = fakeOctokit();
  assert.deepEqual(await mergePullRequest(octokit, review, { method: "squash", deleteBranch: true }), { url: "https://github.com/o/r/pull/7", branchDeleted: true, branchError: null });
  assert.deepEqual(octokit.sent, [{ merge: { owner: "o", repo: "r", pull_number: 7, merge_method: "squash", sha: SHA } }, { deleteRef: { owner: "o", repo: "r", ref: "heads/login" } }]);
  const gone = await mergePullRequest(fakeOctokit(0, SHA, { branchGone: true }), review, { method: "merge", deleteBranch: true });
  assert.deepEqual(gone, { url: "https://github.com/o/r/pull/7", branchDeleted: false, branchError: "gh api: Not Found (HTTP 404)" }, "merged, with the failed delete as a note");
  const pushed = fakeOctokit(0, SHA, { branchAt: "c".repeat(40) });
  assert.equal((await mergePullRequest(pushed, review, { method: "merge", deleteBranch: true })).branchError, "it has commits pushed since the merge");
  assert.equal(pushed.sent.length, 1, "a branch with new commits isn't deleted");
  const fork = fakeOctokit(0, SHA, { fork: true });
  assert.equal((await mergePullRequest(fork, review, { method: "merge", deleteBranch: true })).branchDeleted, false);
  assert.equal(fork.sent.length, 1, "a fork's branch is left alone");
  const moved = fakeOctokit(0, "b".repeat(40));
  await assert.rejects(mergePullRequest(moved, review, { method: "merge" }), /Not merged: the pull request has new commits/);
  await assert.rejects(mergePullRequest(octokit, review, { method: "yolo" }), /merge, squash or rebase/);
  assert.equal(moved.sent.length, 0);
});

test("status: close and reopen through REST, ready and draft through GraphQL", async () => {
  const octokit = fakeOctokit();
  await setStatus(octokit, review, "close");
  await setStatus(octokit, review, "ready");
  await setStatus(octokit, review, "draft");
  assert.deepEqual(octokit.sent[0], { update: { owner: "o", repo: "r", pull_number: 7, state: "closed" } });
  assert.match(octokit.sent[1].query, /markPullRequestReadyForReview/);
  assert.match(octokit.sent[2].query, /convertPullRequestToDraft/);
  assert.deepEqual(octokit.sent[2].variables, { id: "PR_7" });
  await assert.rejects(setStatus(octokit, review, "merged"), /close, reopen, ready or draft/);
});

test("a finished loose end's ID is never given out again", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  await addNote(dir, "o/r", "one");
  await addNote(dir, "o/r", "two");
  await removeNotes(dir, [2]);
  assert.equal((await addNote(dir, "o/r", "three")).id, 3, "a late or second `done 2` can't reach the new note");
  // An ID another add has taken but not yet published is skipped too.
  writeFileSync(join(dir, "loose-ends", "4.taken"), "");
  assert.equal((await addNote(dir, "o/r", "five")).id, 5);
  await assert.rejects(removeNotes(dir, [2]), /No loose end with ID 2/);
  assert.deepEqual((await loadNotes(dir)).map((n) => [n.id, n.text]), [[1, "one"], [3, "three"], [5, "five"]]);
});
