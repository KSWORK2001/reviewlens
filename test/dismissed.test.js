import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { dismissIssue, forgetDismissed, loadDismissed } from "../src/dismissed.js";
import { dashboardFiles, renderOverview } from "../src/render.js";
import { reviewChanges } from "../src/review.js";
import { reviewServer } from "../src/server.js";
import { temp } from "./helpers.js";

const ID = "0b9e4a52-1c3d-4e5f-8a6b-7c8d9e0f1a2b";
const KEY = "k".repeat(48);
const issue = (over) => ({ severity: "minor", scope: "in_diff", category: "maintainability", effort: "low_value", kind: "lean", lines_saved: 1, title: "Prefer `const`", file: "cart.js", start_line: null, line: 3, problem: "P.", impact: "I.", fix: "F.", evidence: "E.", replacement: "", ...over });
const AI = { summary: "s", walkthrough: [], assumed_load: "a CLI", strengths: [], issues: [issue({ severity: "critical", kind: "bug", category: "correctness", title: "Skips the first item", line: 4 }), issue()], suspects: [], questions: [], recommendations: [], loose_ends_done: [], verdict: { ready: "with_fixes", reasoning: "Fix it." }, commits: [] };
const CHANGE = { owner: "o", repo: "shop", title: "Total", body: "", author: "me", head: "total", base: "main", headSha: "abc", additions: 3, deletions: 1, files: [{ filename: "cart.js", status: "modified", additions: 3, deletions: 1, patch: "@@ -1 +1,3 @@\n-a\n+b\n+c\n+d" }], commits: [], contents: {} };

function claude() {
  const asked = [];
  return { asked, client: { beta: { messages: { stream: (p) => (asked.push(p), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(AI) }] }) }) } } } };
}

// A saved review, with its pages, as reviewOne leaves it.
async function saved(dir, act) {
  const r = { ...(await reviewChanges(structuredClone(CHANGE), { client: claude().client })), mine: true };
  writeFileSync(join(dir, `${ID}.json`), JSON.stringify(r));
  mkdirSync(join(dir, ID));
  for (const [name, html] of Object.entries(dashboardFiles(r, { act, id: ID }))) writeFileSync(join(dir, ID, name), html);
  return r;
}

test("dismissing marks the issue on its page and remembers it for the repository; forgetting undoes both", async (t) => {
  const dir = temp(t);
  const act = "http://127.0.0.1:1/k/act";
  const r = await saved(dir, act);
  assert.match(readFileSync(join(dir, ID, "index.html"), "utf8"), /<form class="dismiss" method="post" action="http:\/\/127\.0\.0\.1:1\/k\/act">.*name="n" value="2".*<button type="submit" name="reason" value="not_here">We don&#39;t do this in this repo<\/button>|<form class="dismiss"[^>]*>.*value="not_here">We don't do this in this repo<\/button>/s);

  const d = await dismissIssue(dir, { id: ID, r, n: 2, reason: "not_here", act });
  assert.deepEqual([d.id, d.repo, d.n, d.title, d.kind, d.reason], [1, "o/shop", 2, "Prefer `const`", "lean", "not_here"]);
  const page = readFileSync(join(dir, ID, "index.html"), "utf8");
  assert.match(page, /<li class="issue is-dismissed" id="issue-2">/);
  assert.match(page, /<p class="dismiss">Dismissed: We don['&#39;]+t do this in this repo\. Later reviews of o\/shop leave out points like it\.<\/p>/);
  assert.equal(JSON.parse(readFileSync(join(dir, `${ID}.json`), "utf8")).issues.find((f) => f.title === "Prefer `const`").dismissed.reason, "not_here");
  await assert.rejects(dismissIssue(dir, { id: ID, r, n: 2, reason: "not_here", act }), /already dismissed/);
  await assert.rejects(dismissIssue(dir, { id: ID, r, n: 9, reason: "not_real", act }), /has no issue 9/);
  await assert.rejects(dismissIssue(dir, { id: ID, r, n: 1, reason: "meh", act }), /Say why/);
  assert.deepEqual((await loadDismissed(dir, "o/shop")).map((x) => x.title), ["Prefer `const`"]);
  assert.deepEqual(await loadDismissed(dir, "o/other"), []);

  const load = async (id) => JSON.parse(readFileSync(join(dir, `${id}.json`), "utf8"));
  assert.deepEqual((await forgetDismissed(dir, [1], { load, act })).map((x) => x.id), [1]);
  assert.deepEqual(await loadDismissed(dir), []);
  assert.doesNotMatch(readFileSync(join(dir, ID, "index.html"), "utf8"), /class="issue is-dismissed"/);
  await assert.rejects(forgetDismissed(dir, [1], { load, act }), /No dismissal with ID 1/);
});

test("the next review is told what was dismissed, says it learned from it, and still reports bugs", async () => {
  const { client, asked } = claude();
  const dismissed = [{ id: 1, repo: "o/shop", severity: "minor", kind: "lean", title: "Prefer `const`", file: "cart.js", reason: "not_here" }];
  const r = await reviewChanges(structuredClone(CHANGE), { client, dismissed });
  assert.match(asked[0].messages[0].content, /<dismissed>\n- \[minor, lean\] Prefer `const` \(in cart\.js\): this repository doesn't do this\n<\/dismissed>/);
  assert.match(asked[0].system, /A bug, a security risk or data loss is always reported, whatever was dismissed\./);
  assert.equal(r.learnedFrom, 1);
  assert.equal(r.dismissed, undefined, "the list itself isn't saved with the review");
  assert.match(renderOverview(r, "x"), /<dt>Learned<\/dt><dd>From 1 issue you dismissed in o\/shop\./);
});

const call = (port, body) =>
  new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method: "POST", path: `/${KEY}/act`, headers: { Host: `127.0.0.1:${port}`, "Content-Type": "application/x-www-form-urlencoded" } }, (res) => {
      let text = "";
      res.on("data", (d) => (text += d));
      res.on("end", () => resolve({ status: res.statusCode, text }));
    });
    req.on("error", reject);
    req.end(new URLSearchParams(body).toString());
  });

test("the page server dismisses at once, on a local review too, and Undo brings the issue back", async (t) => {
  const dir = temp(t);
  const server = reviewServer({ dir, key: KEY, octokit: null });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const { port } = server.address();
  await saved(dir, `http://127.0.0.1:${port}/${KEY}/act`);

  const done = await call(port, { id: ID, do: "dismiss", n: "2", reason: "not_worth" });
  assert.equal(done.status, 200);
  assert.match(done.text, /<h1>Dismissed issue 2<\/h1>/);
  assert.match(done.text, /as not worth it here\. Later reviews of o\/shop leave out points like it/);
  assert.match(done.text, /name="do" value="undismiss"><input type="hidden" name="dismissal" value="1"><button class="btn" type="submit">Undo<\/button>/);
  assert.match(readFileSync(join(dir, ID, "index.html"), "utf8"), /class="issue is-dismissed"/);

  const undone = await call(port, { id: ID, do: "undismiss", dismissal: "1" });
  assert.match(undone.text, /<h1>Issue 2 is back<\/h1>/);
  assert.doesNotMatch(readFileSync(join(dir, ID, "index.html"), "utf8"), /class="issue is-dismissed"/);

  const bad = await call(port, { id: ID, do: "dismiss", n: "2", reason: "because" });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Say why: not_real, not_worth, not_here\./);
});
