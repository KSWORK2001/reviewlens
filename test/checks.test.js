import { test } from "node:test";
import assert from "node:assert/strict";
import { BUDGET, reviewChanges, riskyFiles } from "../src/review.js";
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

// A fake Claude that answers each pass the way its prompt asks. hunted: the suspects a hunt returns.
const readDir = { file: "src/clean.rs", start_line: null, line: 2, suspect: "read_dir errors are dropped, so an unreadable folder looks empty.", check: "unwrap_or_default on line 2." };
function fakeClaude({ hunted = [readDir], severity = "critical", review = main } = {}) {
  const asked = [];
  const answer = ({ system, messages }) => {
    if (system.includes("hunt for bugs in the new code")) {
      asked.push("hunt");
      return { suspects: hunted };
    }
    if (system.includes("describe how the change reaches")) {
      asked.push("map");
      return { nodes: [], edges: [] };
    }
    if (system.includes("check one suspected bug")) {
      asked.push("verify");
      const real = messages[0].content.includes("read_dir errors");
      return { verdict: real ? "confirmed" : "rejected", reason: "R.", issue: issue({ severity, title: "Unreadable folder is treated as empty", evidence: "Line 2 calls `unwrap_or_default()` on `read_dir`." }) };
    }
    asked.push("main");
    return review;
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
  assert.deepEqual(asked.sort(), ["hunt", "main", "map", "verify", "verify"], "one hunt for the one risky file, one check per suspect, and the map");
  assert.deepEqual({ ...r.checks, log: r.checks.log.map((l) => l.verdict) }, { hunted: 1, suspects: 2, confirmed: 1, added: 1, failed: 0, log: ["rejected", "confirmed"] }, "the review's own suspects are checked first");
  assert.deepEqual(r.issues.map((f) => f.title), ["Unreadable folder is treated as empty"]);
  assert.equal(r.suspects, undefined, "suspects aren't kept in the saved review");
  assert.deepEqual(r.verdict.ready, "with_fixes", "a confirmed critical issue can't leave the verdict at yes");
  assert.match(r.verdict.reasoning, /A closer check found: Unreadable folder is treated as empty\./);

  const md = reviewMarkdown(r, "file:///x");
  assert.match(md, /\*\*Checked:\*\* Line 2 calls `unwrap_or_default\(\)` on `read_dir`\./);
  assert.match(md, /2 suspects checked against the code, 1 confirmed\. Static: nothing was built or run\./);

  const chill = fakeClaude();
  await reviewChanges(change, { client: chill.client, intensity: "chill" });
  assert.deepEqual(chill.asked.sort(), ["main", "map", "verify"], "chill hunts nothing, but still checks the review's own suspects");
});

test("hunts that fill every check still leave room for the review's own suspects", async () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ ...readDir, line: 100 + i * 10, suspect: `Suspect ${i}.` }));
  const { client } = fakeClaude({ hunted: many });
  const r = await reviewChanges(change, { client, intensity: "moderate" });
  assert.equal(r.checks.suspects, 24);
  assert.equal(r.checks.log[0].suspect, main.suspects[0].suspect, "the review's own suspect is among the 24, first");
});

test("a confirmed important issue also moves a one-part verdict off yes", async () => {
  const { client } = fakeClaude({ severity: "important" });
  const r = await reviewChanges(change, { client, intensity: "moderate" });
  assert.equal(r.verdict.ready, "with_fixes");
});

test("suspects with no line are never taken for one another", async () => {
  const noLine = (suspect) => ({ file: "src/clean.rs", start_line: null, line: null, suspect, check: "C." });
  const { client } = fakeClaude({ hunted: [], review: { ...main, suspects: [noLine("First."), noLine("Second.")] } });
  const r = await reviewChanges(change, { client, intensity: "chill" });
  assert.deepEqual(r.checks.log.map((l) => l.suspect), ["First.", "Second."]);
});

test("different suspects on nearby lines are each checked; the check sees what's already reported there", async () => {
  const prompts = [];
  const near = (line, suspect) => ({ file: "src/clean.rs", start_line: null, line, suspect, check: "C." });
  const review = { ...main, issues: [issue({ title: "Name is unclear", line: 3 })], suspects: [near(2, "First."), near(3, "Second."), near(3, "Second.")] };
  const answer = ({ system, messages }) => {
    if (system.includes("check one suspected bug")) return prompts.push(messages[0].content), { verdict: "rejected", reason: "R.", issue: issue({}) };
    if (system.includes("describe how the change reaches")) return { nodes: [], edges: [] };
    return review;
  };
  const client = { beta: { messages: { stream: (p) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } };
  const r = await reviewChanges(change, { client, intensity: "chill" });
  assert.deepEqual(r.checks.log.map((l) => l.suspect), ["First.", "Second."], "the exact repeat is checked once");
  assert.ok(prompts.every((p) => /<already_reported>\nsrc\/clean\.rs:3: Name is unclear\./.test(p)), "each check sees the issue already reported nearby");
});

test("a check's prompt stays under the budget, however big the files it pulls in", async () => {
  const big = (fn) => `fn ${fn}() {}\n${"let x = 1;\n".repeat(30_000)}`;
  const files = ["src/a.rs", "src/b.rs", "src/c.rs"].map((filename) => ({ filename, status: "modified", additions: 1, deletions: 0, patch: `@@ -1 +1,2 @@\n+${"z".repeat(90_000)}` }));
  const contents = { "src/a.rs": big("alpha"), "src/b.rs": big("beta_fn"), "src/c.rs": big("gamma_fn") };
  const sizes = [];
  const answer = ({ system, messages }) => {
    if (system.includes("check one suspected bug")) return sizes.push(messages[0].content.length), { verdict: "rejected", reason: "R.", issue: issue({}) };
    if (system.includes("describe how the change reaches")) return { nodes: [], edges: [] };
    return { ...main, suspects: [{ file: "src/a.rs", start_line: null, line: 1, suspect: "Calls `beta_fn` and `gamma_fn`.", check: "Read them." }] };
  };
  const client = { beta: { messages: { stream: (p) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } };
  await reviewChanges({ ...change, files, contents }, { client, intensity: "chill" });
  assert.equal(sizes.length, 1);
  assert.ok(sizes[0] <= BUDGET, `${sizes[0]} > ${BUDGET}`);
});

// One fake for the tests below: verify answers come from confirm(suspect, prompt), everything else is the main review.
const fakeWith = (review, confirm) => {
  const prompts = [];
  const answer = ({ system, messages }) => {
    if (system.includes("check one suspected bug")) {
      const s = JSON.parse(messages[0].content.split("<suspect>\n")[1].split("\n</suspect>")[0]);
      prompts.push(messages[0].content);
      return confirm(s, messages[0].content);
    }
    if (system.includes("describe how the change reaches")) return { nodes: [], edges: [] };
    return review;
  };
  return { prompts, client: { beta: { messages: { stream: (p) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } } };
};

test("two checks confirming one bug on overlapping lines add one issue", async () => {
  const s = (line, suspect) => ({ file: "src/clean.rs", start_line: null, line, suspect, check: "C." });
  const { client } = fakeWith({ ...main, suspects: [s(2, "Errors dropped."), s(3, "read_dir failures vanish.")] }, (x) => ({
    verdict: "confirmed",
    reason: "R.",
    issue: issue({ title: x.line === 2 ? "Errors are dropped" : "read_dir failures vanish", start_line: 2, line: x.line === 2 ? 3 : 4 }),
  }));
  const r = await reviewChanges(change, { client, intensity: "chill" });
  assert.equal(r.checks.confirmed, 2);
  assert.equal(r.issues.length, 1, "lines 2-3 and 2-4 overlap: one bug");
});

test("an issue spanning many lines counts as already reported for a suspect inside it", async () => {
  const { prompts, client } = fakeWith(
    { ...main, issues: [issue({ title: "Whole loop leaks", start_line: 10, line: 40 })], suspects: [{ file: "src/clean.rs", start_line: null, line: 25, suspect: "Leak.", check: "C." }] },
    () => ({ verdict: "rejected", reason: "Duplicate.", issue: issue({}) })
  );
  await reviewChanges(change, { client, intensity: "chill" });
  assert.match(prompts[0], /<already_reported>\nsrc\/clean\.rs:40: Whole loop leaks\./);
});

test("a check on a big file sees the lines around its suspect, not just the top", async () => {
  const text = Array.from({ length: 30_000 }, (_, i) => `let line_${i + 1} = ${i};`).join("\n");
  const { prompts, client } = fakeWith(
    { ...main, suspects: [{ file: "src/clean.rs", start_line: null, line: 29_000, suspect: "Late bug.", check: "C." }] },
    () => ({ verdict: "rejected", reason: "R.", issue: issue({}) })
  );
  await reviewChanges({ ...change, contents: { "src/clean.rs": text } }, { client, intensity: "chill" });
  assert.match(prompts[0], /29000 \| let line_29000 = 28999;/);
  assert.match(prompts[0], /…\(lines 1-\d+ not shown\)/);
});

test("a check never re-adds what the review already reported, and suspects it can't check are logged as skipped", async () => {
  const s = (file, line, suspect, start_line = null) => ({ file, start_line, line, suspect, check: "C." });
  const review = {
    ...main,
    issues: [issue({ title: "Errors are dropped", start_line: 2, line: 3 }), issue({ title: "Loop leaks", line: 12 })],
    suspects: [s("./src/clean.rs", 30, "Errors vanish."), s("src/clean.rs", 40, "Whole loop leaks.", 10), s("docs/gone.md", 1, "Docs are stale.")],
  };
  const { prompts, client } = fakeWith(review, (x) => ({ verdict: "confirmed", reason: "R.", issue: issue({ title: x.suspect, start_line: 2, line: x.line === 30 ? 3 : 12 }) }));
  const r = await reviewChanges(change, { client, intensity: "chill" });
  assert.deepEqual(r.issues.map((f) => f.title), ["Errors are dropped", "Loop leaks"], "both confirmations repeat reported issues");
  assert.equal(r.verdict.ready, "yes", "and a repeat doesn't move the verdict");
  assert.deepEqual([r.checks.confirmed, r.checks.added], [2, 0]);
  assert.deepEqual(r.checks.log.map((l) => [l.file, l.verdict]), [["src/clean.rs", "confirmed"], ["src/clean.rs", "confirmed"], ["docs/gone.md", "skipped"]], "a leading ./ is dropped");
  assert.match(prompts.find((p) => p.includes("Whole loop leaks.")), /<already_reported>\nsrc\/clean\.rs:12: Loop leaks\./, "a suspect spanning lines 10-40 sees the issue at line 12");
});

test("a failed hunt isn't a failed check; a failed check is counted once", async (t) => {
  t.mock.method(console, "error", () => {});
  const run = async (fails) => {
    const answer = ({ system }) => {
      if (system.includes(fails)) throw new Error("usage limit");
      if (system.includes("hunt for bugs")) return { suspects: [] };
      if (system.includes("check one suspected bug")) return { verdict: "rejected", reason: "R.", issue: issue({}) };
      if (system.includes("describe how the change reaches")) return { nodes: [], edges: [] };
      return main;
    };
    const client = { beta: { messages: { stream: (p) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } };
    return reviewChanges(change, { client, intensity: "moderate" });
  };
  assert.equal((await run("hunt for bugs")).checks.failed, 0);
  const r = await run("check one suspected bug");
  assert.equal(r.checks.failed, 1);
  assert.match(reviewMarkdown(r, "file:///x"), /0 confirmed \(1 check failed\)\./);
});

test("a different bug confirmed inside a wide reported range is kept", async () => {
  const { client } = fakeWith(
    { ...main, issues: [issue({ title: "Whole loop leaks", start_line: 10, line: 40 })], suspects: [{ file: "src/clean.rs", start_line: null, line: 25, suspect: "Off by one.", check: "C." }] },
    () => ({ verdict: "confirmed", reason: "R.", issue: issue({ title: "Off by one at line 25", line: 25 }) })
  );
  const r = await reviewChanges(change, { client, intensity: "chill" });
  assert.deepEqual(r.issues.map((f) => f.title), ["Whole loop leaks", "Off by one at line 25"]);
});

test("a long line next to a big file's window is left out, not squeezed in past the limit", async () => {
  const text = [...Array.from({ length: 5_000 }, (_, i) => `let line_${i + 1} = ${i};`), "q".repeat(190_000), "let after = 1;"].join("\n");
  const { prompts, client } = fakeWith(
    { ...main, suspects: [{ file: "src/clean.rs", start_line: null, line: 1, suspect: "Early bug.", check: "C." }] },
    () => ({ verdict: "rejected", reason: "R.", issue: issue({}) })
  );
  await reviewChanges({ ...change, contents: { "src/clean.rs": text } }, { client, intensity: "chill" });
  assert.ok(!prompts[0].includes("q".repeat(1_000)), "the 190K line doesn't fit beside the 5,000 lines");
  assert.match(prompts[0], /…\(lines 5001-5002 not shown\)/);
});
