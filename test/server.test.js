import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { reviewChanges } from "../src/review.js";
import { dashboardFiles, renderIndex } from "../src/render.js";
import { answersFile, reviewServer } from "../src/server.js";
import { loadNotes } from "../src/notes.js";

const SHA = "a".repeat(40);
const ID = "0b9e4a52-1c3d-4e5f-8a6b-7c8d9e0f1a2b";
const KEY = "k".repeat(48);
const issue = (over) => ({ severity: "important", kind: "bug", lines_saved: null, title: "T", file: "src/app.js", start_line: null, line: null, problem: "P.", impact: "I.", fix: "F.", replacement: "", ...over });
const ai = {
  summary: "Adds login.", walkthrough: [], assumed_load: "", strengths: [], recommendations: [], loose_ends_done: [], commits: [],
  questions: [{ question: "Why b?", file: "src/app.js", line: 2 }, { question: "Tests?", file: "src/app.js", line: null }],
  issues: [issue({ severity: "critical", title: "XSS", line: 2, replacement: "safe();" }), issue({ title: "Far away", line: 40 })],
  verdict: { ready: "with_fixes", reasoning: "Fix the XSS." },
};
const client = { beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) }) } } };
const change = {
  owner: "o", repo: "r", number: 7, title: "Add login", body: "", url: "https://github.com/o/r/pull/7", author: "dev", base: "main", head: "login", headSha: SHA, state: "open", draft: false,
  additions: 2, deletions: 0, files: [{ filename: "src/app.js", status: "modified", additions: 2, deletions: 0, patch: "@@ -1 +1,2 @@\n a();\n+b();" }], commits: [], contents: {},
};

function fakeGitHub() {
  const sent = [];
  const pr = { html_url: change.url, node_id: "PR_7", head: { sha: SHA, ref: "login", repo: { full_name: "o/r" } }, base: { repo: { full_name: "o/r" } } };
  return {
    sent,
    graphql: async (query) => (sent.push(query), {}),
    rest: {
      pulls: {
        get: async () => ({ data: pr }),
        createReview: async (p) => (sent.push(p), { data: { html_url: `${change.url}#pullrequestreview-1` } }),
        update: async (p) => (sent.push(p), { data: {} }),
        merge: async (p) => (sent.push(p), { data: {} }),
      },
      git: { getRef: async () => ({ data: { object: { sha: SHA } } }), deleteRef: async (p) => (sent.push(p), "") },
      issues: { create: async (p) => (sent.push(p), { data: { html_url: "https://github.com/o/r/issues/8" } }) },
    },
  };
}

const call = (port, method, path, { body = "", host = `127.0.0.1:${port}` } = {}) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { Host: host, "Content-Type": "application/x-www-form-urlencoded" } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode, text, csp: res.headers["content-security-policy"] }));
    });
    req.on("error", reject);
    req.end(body);
  });
const form = (fields) => new URLSearchParams(fields).toString();

test("page server: serves pages behind its key, previews each action, and acts on GitHub only once confirmed", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await reviewChanges(change, { client });
  const github = fakeGitHub();
  const server = reviewServer({ dir, key: KEY, octokit: github });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address();
  const act = `http://127.0.0.1:${port}/${KEY}/act`;
  mkdirSync(join(dir, ID));
  writeFileSync(join(dir, `${ID}.json`), JSON.stringify(r));
  for (const [name, html] of Object.entries(dashboardFiles(r, { act, id: ID }))) writeFileSync(join(dir, ID, name), html);
  writeFileSync(join(dir, "index.html"), renderIndex([]));

  // Only this computer's browser, by the server's own name, with the key.
  assert.equal((await call(port, "GET", `/${KEY}/${ID}/index.html`, { host: `evil.example:${port}` })).status, 403);
  assert.equal((await call(port, "GET", `/${"x".repeat(48)}/${ID}/index.html`)).status, 404);
  assert.equal((await call(port, "GET", `/${KEY}/../${ID}.json`)).status, 404);
  assert.equal((await call(port, "GET", "/ping")).text, "ReviewLens");

  const page = await call(port, "GET", `/${KEY}/${ID}/index.html`);
  assert.equal(page.status, 200);
  assert.match(page.text, new RegExp(`<form class="act__form act__form--wide" method="post" action="${act}">`), "forms stay in the tab: the Browser pane drops a form sent to a new one");
  assert.match(page.text, /form-action http:\/\/127\.0\.0\.1:\d+"><meta name="referrer" content="no-referrer">/);
  assert.match(page.text, /value="draft"[^>]*> Convert it to a draft[\s\S]*value="close"/, "an open, ready PR can go to draft or be closed");
  assert.match(page.text, /href="index\.html#act">Approve, merge or comment</);
  assert.match((await call(port, "GET", `/${KEY}/`)).text, /No reviews yet/);
  assert.match(page.csp, /form-action 'self' http:\/\/127\.0\.0\.1:\d+/);

  // Preview: the exact text and line comments, and nothing sent.
  const post = (fields) => call(port, "POST", `/${KEY}/act`, { body: form(fields) });
  const tokenIn = (html) => /<input type="hidden" name="confirm" value="([0-9a-f-]{36})"><button class="btn btn--go"/.exec(html)?.[1];
  const confirmed = async (fields) => post({ confirm: tokenIn((await post(fields)).text) });
  const approve = [["id", ID], ["do", "review"], ["event", "approve"], ["body", "Ship it once XSS is fixed."], ["issues", "1"], ["issues", "2"]];
  const preview = await post(approve);
  assert.equal(preview.status, 200);
  assert.match(preview.text, /<h1>Approve: #7<\/h1>/);
  assert.match(preview.text, /Ship it once XSS is fixed\.\n\n- 🟠 Important \(should fix\): \*\*Far away\*\*/, "issue 2 isn't on a changed line, so it goes in the text");
  assert.match(preview.text, /<h3 class="mono">src\/app\.js:2<\/h3><pre class="preview">[\s\S]*XSS/);
  assert.match(preview.text, />Approve on GitHub<\/button>/);
  assert.equal(github.sent.length, 0);

  // Confirmed: posted once, even when the button is clicked twice at once or the page is sent again.
  const token = tokenIn(preview.text);
  const [done, twice] = await Promise.all([post({ confirm: token }), post({ confirm: token })]);
  assert.match(done.text, /Posted your review on #7\. <a href="https:\/\/github\.com\/o\/r\/pull\/7#pullrequestreview-1">See it on GitHub<\/a>/);
  assert.equal(twice.text, done.text);
  assert.match((await post({ confirm: token })).text, /Posted your review on #7/);
  assert.equal(github.sent.length, 1);
  assert.deepEqual([github.sent[0].event, github.sent[0].comments.length], ["APPROVE", 1]);
  assert.match((await post({ confirm: "0b9e4a52-0000-4000-8000-000000000000" })).text, /This confirmation has expired/);

  // Mistakes show in the preview, before anything can be confirmed.
  const empty = await post({ id: ID, do: "review", event: "comment", body: "" });
  assert.deepEqual([empty.status, /Write your review first/.test(empty.text), tokenIn(empty.text)], [400, true, undefined]);
  assert.match((await post({ id: ID, do: "issue", issues: "9" })).text, /This review has no issue 9/);
  assert.equal((await post({ id: "../x", do: "merge" })).status, 400);

  // Merge, status, and a follow-up issue noted as a loose end.
  await confirmed({ id: ID, do: "merge", method: "squash", delete: "yes" });
  assert.deepEqual(github.sent.slice(1, 3), [{ owner: "o", repo: "r", pull_number: 7, merge_method: "squash", sha: SHA }, { owner: "o", repo: "r", ref: "heads/login" }]);
  assert.match((await confirmed({ id: ID, do: "status", status: "close" })).text, /Closed #7\./);
  const followUp = await confirmed({ id: ID, do: "issue", issues: "2", note: "Merging for Friday.", loose: "yes" });
  assert.match(followUp.text, /Opened the follow-up issue and noted it as loose end #1\./);
  assert.equal(github.sent.at(-1).title, "Follow-ups from #7: Add login");
  assert.match((await loadNotes(dir))[0].text, /^Follow-ups from #7 \(Add login\) are in https:\/\/github\.com\/o\/r\/issues\/8: issues 2/);

  // An issue that opened is reported, with its link, even when its loose end can't be saved.
  rmSync(join(dir, "loose-ends"), { recursive: true });
  writeFileSync(join(dir, "loose-ends"), "");
  const unsaved = await confirmed({ id: ID, do: "issue", issues: "2", loose: "yes" });
  assert.match(unsaved.text, /<h1>Done<\/h1>[\s\S]*Opened the follow-up issue, but couldn’t note it as a loose end[\s\S]*note in o\/r that[\s\S]*href="https:\/\/github\.com\/o\/r\/issues\/8"/);
  assert.match(unsaved.text, new RegExp(`<a href="/${KEY}/${ID}/index.html">Back to the review</a>`));

  // Someone else's pull request: the questions you tick are asked there, each on its line when that line changed.
  assert.match(page.text, /<form class="ask" method="post" action="[^"]+"><input type="hidden" name="id" value="[^"]+"><input type="hidden" name="do" value="review"><input type="hidden" name="event" value="comment">/);
  assert.match(page.text, /name="asks" value="2"> Ask this on the pull request/);
  assert.doesNotMatch(page.text, /name="answer"/, "only your own change's questions are answered for Claude");
  assert.match((await post({ id: ID, do: "review", event: "comment" })).text, /Tick at least one question to ask/);
  const askPreview = await post([["id", ID], ["do", "review"], ["event", "comment"], ["asks", "1"], ["asks", "2"]]);
  assert.match(askPreview.text, /<h3 class="mono">src\/app\.js:2<\/h3><pre class="preview">\*\*Question:\*\* Why b\?/);
  assert.match(askPreview.text, new RegExp(`To cancel, go back to <a href="/${KEY}/${ID}/index.html">the review</a>`));
  assert.match((await post({ confirm: tokenIn(askPreview.text) })).text, /Posted your review on #7/);
  const asked = github.sent.at(-1);
  assert.deepEqual([asked.event, asked.comments.map((c) => [c.path, c.line, c.body])], ["COMMENT", [["src/app.js", 2, "**Question:** Why b?"]]]);
  assert.match(asked.body, /^\*\*Questions:\*\*\n- Tests\? · \[`src\/app\.js`\]\(https:\/\/github\.com\/o\/r\/blob\//);
  assert.match((await post([["id", ID], ["do", "review"], ["event", "comment"], ["asks", "3"]])).text, /This review has no question 3/);
});

// The timeout: a broken `answers --wait` waits a day, and node --test has none of its own.
test("your own change: answers typed on its page go to Claude through `answers`, local reviews included", { timeout: 20_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = { ...(await reviewChanges(change, { client })), number: null, url: null, mine: true };
  const server = reviewServer({ dir, key: KEY, octokit: fakeGitHub() });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const { port } = server.address();
  writeFileSync(join(dir, `${ID}.json`), JSON.stringify(r));
  const html = dashboardFiles(r, { act: `http://127.0.0.1:${port}/${KEY}/act`, id: ID })["index.html"];
  assert.match(html, /<input type="hidden" name="do" value="answers">[\s\S]*<textarea id="answer-0" name="answer"[\s\S]*<textarea id="answer-1" name="answer"[\s\S]*Send answers to Claude/);
  assert.doesNotMatch(html, /id="act"|name="asks"/, "local changes have nothing to do on GitHub, and you don't ask yourself");

  const post = (fields) => call(port, "POST", `/${KEY}/act`, { body: form(fields) });
  const answer = (...typed) => post([["id", ID], ["do", "answers"], ...typed.map((a) => ["answer", a])]);
  assert.match((await answer(" ", "")).text, /Write an answer first/);
  const sent = await answer("", "No tests yet: next PR.");
  assert.match(sent.text, new RegExp(`<h1>Sent to Claude</h1>[\\s\\S]*<a href="/${KEY}/${ID}/index.html">Back to the review</a>`));
  assert.deepEqual(JSON.parse(readFileSync(answersFile(dir, ID), "utf8")), [{ n: 2, question: "Tests?", file: "src/app.js", line: null, answer: "No tests yet: next PR." }]);

  // What Claude runs: the last answers, or (in the background) ones it hasn't printed yet, the moment they're sent.
  const cli = (...args) =>
    new Promise((resolve, reject) =>
      execFile(process.execPath, [fileURLToPath(new URL("../src/local.js", import.meta.url)), ...args], { env: { ...process.env, DATA_DIR: dir, REVIEWLENS_PORT: "off" } }, (err, out) => (err ? reject(err) : resolve(out)))
    );
  assert.equal(await cli("answers", ID, "--wait"), "Q2. Tests? (src/app.js)\nAnswer: No tests yet: next PR.\n", "answers sent before it started still reach Claude");
  const waiting = cli("answers", ID, "--wait");
  await answer("Because `b` logs in.", "");
  assert.equal(await waiting, "Q1. Why b? (src/app.js:2)\nAnswer: Because `b` logs in.\n", "and then only new ones");
  assert.equal(await cli("answers", ID), "Q1. Why b? (src/app.js:2)\nAnswer: Because `b` logs in.\n");
});

test("pages without the page server, and local reviews, have no buttons", async () => {
  const r = await reviewChanges(change, { client });
  assert.doesNotMatch(dashboardFiles(r)["index.html"], /<form|form-action/);
  assert.doesNotMatch(dashboardFiles({ ...r, number: null }, { act: "http://127.0.0.1:1/k/act", id: ID })["index.html"], /<form/, "not known to be yours, like reviews from before answers");
  assert.match(dashboardFiles({ ...r, state: "closed" }, { act: "http://127.0.0.1:1/k/act", id: ID })["index.html"], /value="reopen"/);
});
