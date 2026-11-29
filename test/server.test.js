import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reviewChanges } from "../src/review.js";
import { dashboardFiles, renderIndex } from "../src/render.js";
import { reviewServer } from "../src/server.js";

const SHA = "a".repeat(40);
const ID = "0b9e4a52-1c3d-4e5f-8a6b-7c8d9e0f1a2b";
const KEY = "k".repeat(48);
const issue = (over) => ({ severity: "important", kind: "bug", lines_saved: null, title: "T", file: "src/app.js", start_line: null, line: null, problem: "P.", impact: "I.", fix: "F.", replacement: "", ...over });
const ai = {
  summary: "Adds login.", walkthrough: [], assumed_load: "", strengths: [], questions: [], recommendations: [], loose_ends_done: [], commits: [],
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
      git: { deleteRef: async (p) => (sent.push(p), "") },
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
  assert.match(page.text, new RegExp(`<form class="act__form act__form--wide" method="post" action="${act}" target="_blank">`));
  assert.match(page.text, /form-action http:\/\/127\.0\.0\.1:\d+"><meta name="referrer" content="no-referrer">/);
  assert.match(page.text, /value="draft"[^>]*> Convert it to a draft[\s\S]*value="close"/, "an open, ready PR can go to draft or be closed");
  assert.match(page.text, /href="index\.html#act">Approve, merge or comment</);
  assert.match((await call(port, "GET", `/${KEY}/`)).text, /No reviews yet/);
  assert.match(page.csp, /form-action 'self' http:\/\/127\.0\.0\.1:\d+/);

  // Preview: the exact text and line comments, and nothing sent.
  const approve = { id: ID, do: "review", event: "approve", body: "Ship it once XSS is fixed.", issues: "1" };
  const preview = await call(port, "POST", `/${KEY}/act`, { body: form([...Object.entries(approve), ["issues", "2"]]) });
  assert.equal(preview.status, 200);
  assert.match(preview.text, /<h1>Approve: #7<\/h1>/);
  assert.match(preview.text, /Ship it once XSS is fixed\.\n\n- 🟠 Important \(should fix\): \*\*Far away\*\*/, "issue 2 isn't on a changed line, so it goes in the text");
  assert.match(preview.text, /<h3 class="mono">src\/app\.js:2<\/h3><pre class="preview">[\s\S]*XSS/);
  assert.match(preview.text, /<input type="hidden" name="issues" value="1"><input type="hidden" name="issues" value="2"><input type="hidden" name="confirm" value="yes"><button class="btn btn--go" type="submit">Approve on GitHub<\/button>/);
  assert.equal(github.sent.length, 0);

  // Confirmed: posted, once.
  const done = await call(port, "POST", `/${KEY}/act`, { body: form([...Object.entries(approve), ["issues", "2"], ["confirm", "yes"]]) });
  assert.match(done.text, /Posted your review on #7\. <a href="https:\/\/github\.com\/o\/r\/pull\/7#pullrequestreview-1">See it on GitHub<\/a>/);
  assert.equal(github.sent.length, 1);
  assert.deepEqual([github.sent[0].event, github.sent[0].comments.length], ["APPROVE", 1]);

  // Mistakes show in the preview, before anything can be confirmed.
  const empty = await call(port, "POST", `/${KEY}/act`, { body: form({ id: ID, do: "review", event: "comment", body: "" }) });
  assert.deepEqual([empty.status, /Write your review first/.test(empty.text), /class="btn btn--go"/.test(empty.text)], [400, true, false]);
  assert.match((await call(port, "POST", `/${KEY}/act`, { body: form({ id: ID, do: "issue", issues: "9" }) })).text, /This review has no issue 9/);
  assert.equal((await call(port, "POST", `/${KEY}/act`, { body: form({ id: "../x", do: "merge" }) })).status, 400);

  // Merge, status, and a follow-up issue noted as a loose end.
  await call(port, "POST", `/${KEY}/act`, { body: form({ id: ID, do: "merge", method: "squash", delete: "yes", confirm: "yes" }) });
  assert.deepEqual(github.sent.slice(1, 3), [{ owner: "o", repo: "r", pull_number: 7, merge_method: "squash", sha: SHA }, { owner: "o", repo: "r", ref: "heads/login" }]);
  assert.match((await call(port, "POST", `/${KEY}/act`, { body: form({ id: ID, do: "status", status: "close", confirm: "yes" }) })).text, /Closed #7\./);
  const followUp = await call(port, "POST", `/${KEY}/act`, { body: form({ id: ID, do: "issue", issues: "2", note: "Merging for Friday.", loose: "yes", confirm: "yes" }) });
  assert.match(followUp.text, /Opened the follow-up issue and noted it as loose end #1\./);
  assert.equal(github.sent.at(-1).title, "Follow-ups from #7: Add login");
  assert.match(JSON.parse(readFileSync(join(dir, "loose-ends.json"), "utf8"))[0].text, /^Follow-ups from #7 \(Add login\) are in https:\/\/github\.com\/o\/r\/issues\/8: issues 2/);
});

test("pages without the page server, and local reviews, have no buttons", async () => {
  const r = await reviewChanges(change, { client });
  assert.doesNotMatch(dashboardFiles(r)["index.html"], /<form|form-action/);
  assert.doesNotMatch(dashboardFiles({ ...r, number: null }, { act: "http://127.0.0.1:1/k/act", id: ID })["index.html"], /<form/);
  assert.match(dashboardFiles({ ...r, state: "closed" }, { act: "http://127.0.0.1:1/k/act", id: ID })["index.html"], /value="reopen"/);
});
