import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewChanges, riskyFiles } from "../src/review.js";
import { reviewMarkdown } from "../src/render.js";

const patch = "@@ -1,2 +1,7 @@ fn cleanup(dir: &Path) {\n+  for e in read_dir(dir).unwrap_or_default() {\n+    remove_file(e.path());\n+  }\n+  write(&state)?;\n+  lock.await;";
const files = [
  { filename: "src/clean.rs", status: "modified", additions: 5, deletions: 0, patch },
  { filename: "src/clean_test.rs", status: "modified", additions: 5, deletions: 0, patch },
  { filename: "docs/notes.md", status: "modified", additions: 5, deletions: 0, patch },
  { filename: "src/tiny.rs", status: "modified", additions: 1, deletions: 0, patch: "@@ -1 +1,2 @@\n+  let x = 1;" },
];
const change = {
  owner: "o", repo: "r", number: 3, title: "Clean up old files at launch", body: "", url: "https://github.com/o/r/pull/3", author: "dev",
  base: "main", head: "cleanup", headSha: "a".repeat(40), additions: 16, deletions: 0, files, commits: [],
  contents: { "src/clean.rs": "fn cleanup(dir: &Path) {\n  for e in read_dir(dir).unwrap_or_default() {\n    remove_file(e.path());\n  }\n}\n" },
};

const issue = (over) => ({ severity: "minor", scope: "in_diff", category: "stability", effort: "quick_win", kind: "bug", lines_saved: null, title: "T", file: "src/clean.rs", start_line: null, line: 2, problem: "P.", impact: "I.", fix: "F.", evidence: "E.", replacement: "", ...over });
const main = {
  summary: "Deletes retired files at launch.", walkthrough: [], assumed_load: "", strengths: [], issues: [], questions: [], recommendations: [], loose_ends_done: [], commits: [],
  suspects: [{ file: "src/clean.rs", start_line: null, line: 40, suspect: "Deletes run twice if launch repeats.", check: "Look for a guard." }],
  verdict: { ready: "yes", reasoning: "Small and clear." },
};

// A fake Claude that answers each pass the way its prompt asks.
function fakeClaude() {
  const asked = [];
  const answer = ({ system, messages }) => {
    if (system.includes("hunt for bugs in the new code")) {
      asked.push("hunt");
      return { suspects: [{ file: "src/clean.rs", start_line: null, line: 2, suspect: "read_dir errors are dropped, so an unreadable folder looks empty.", check: "unwrap_or_default on line 2." }] };
    }
    if (system.includes("check one suspected bug")) {
      asked.push("verify");
      const real = messages[0].content.includes("read_dir errors");
      return { verdict: real ? "confirmed" : "rejected", reason: "R.", issue: issue({ severity: "critical", title: "Unreadable folder is treated as empty", evidence: "Line 2 calls `unwrap_or_default()` on `read_dir`." }) };
    }
    asked.push("main");
    return main;
  };
  const client = { beta: { messages: { stream: (params) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(params)) }] }) }) } } };
  return { client, asked };
}

test("risky files: changed code with the most file, lock and error-handling lines; not tests, docs or tiny edits", () => {
  assert.deepEqual(riskyFiles(files, 4).map((f) => f.filename), ["src/clean.rs"]);
  assert.deepEqual(riskyFiles(files, 0), []);
});

test("suspects are hunted, checked one by one, and only confirmed ones become issues, with their evidence", async () => {
  const { client, asked } = fakeClaude();
  const r = await reviewChanges(change, { client, intensity: "moderate" });
  assert.deepEqual(asked.sort(), ["hunt", "main", "verify", "verify"], "one hunt for the one risky file, then one check per suspect");
  assert.deepEqual({ ...r.checks, log: r.checks.log.map((l) => l.verdict) }, { hunted: 1, suspects: 2, confirmed: 1, added: 1, failed: 0, log: ["confirmed", "rejected"] });
  assert.deepEqual(r.issues.map((f) => f.title), ["Unreadable folder is treated as empty"]);
  assert.equal(r.suspects, undefined, "suspects aren't kept in the saved review");
  assert.deepEqual(r.verdict.ready, "with_fixes", "a confirmed critical issue can't leave the verdict at yes");
  assert.match(r.verdict.reasoning, /A closer check found: Unreadable folder is treated as empty\./);

  const md = reviewMarkdown(r, "file:///x");
  assert.match(md, /\*\*Checked:\*\* Line 2 calls `unwrap_or_default\(\)` on `read_dir`\./);
  assert.match(md, /2 suspects checked against the code, 1 confirmed\. Static: nothing was built or run\./);

  const chill = fakeClaude();
  await reviewChanges(change, { client: chill.client, intensity: "chill" });
  assert.deepEqual(chill.asked.sort(), ["main", "verify"], "chill hunts nothing, but still checks the review's own suspects");
});
