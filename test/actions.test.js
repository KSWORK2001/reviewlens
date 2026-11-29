import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { openFollowUpIssue, postReview } from "../src/actions.js";
import { parseArgs } from "../src/local.js";
import { addNote, loadNotes } from "../src/notes.js";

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

function fakeOctokit(reject422 = 0, head = SHA) {
  const sent = [];
  return {
    sent,
    rest: {
      pulls: {
        get: async () => ({ data: { head: { sha: head } } }),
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
  assert.deepEqual(parseArgs(["act", "id", "approve", "--issues", "1,3"]).picks, [1, 3]);
  assert.throws(() => parseArgs(["--issues", "one"]), /issue numbers like 1,3/);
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
  assert.deepEqual((await loadNotes(dir)).map((n) => n.id).sort(), [1, 2, 3, 4, 5]);
});

test("a suggestion holding a fence of its own gets a longer one, so GitHub applies all of it", async () => {
  const octokit = fakeOctokit();
  const replacement = "x();\n````\ny();";
  await postReview(octokit, { ...review, issues: [issue({ line: 3, replacement })] }, { action: "comment", picks: [1], body: "" });
  assert.ok(octokit.sent[0].comments[0].body.endsWith(`\`\`\`\`\`suggestion\n${replacement}\n\`\`\`\`\``));
});
