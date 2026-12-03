import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPrompts, INTENSITIES, linkedIssues, reviewChanges } from "../src/review.js";
import { namesFromDiff, repoStandards } from "../src/search.js";
import { dashboardFiles, impactMap, reviewMarkdown } from "../src/render.js";
import { gitIn, temp } from "./helpers.js";

test("linked issues: the ones a change says it closes, from this repo, issues not PRs", async () => {
  const asked = [];
  const octokit = {
    rest: {
      issues: {
        get: async ({ issue_number }) => {
          asked.push(issue_number);
          if (issue_number === 9) return { data: { title: "A PR", state: "open", pull_request: {}, body: "" } };
          if (issue_number === 5) throw Object.assign(new Error("Not Found"), { status: 404 });
          return { data: { title: "Add retries", state: "open", html_url: "https://github.com/o/r/issues/12", body: "Retry three times, then fail loudly." } };
        },
      },
    },
  };
  const change = { owner: "o", repo: "r", number: 3, title: "Retries", body: "Closes #12. Also fixes other/repo#7, see #4. Example: `Closes #77`.", commits: [{ message: "Resolves #9\n\nfixes: #5\ncloses #3" }] };
  const issues = await linkedIssues(octokit, change);
  assert.deepEqual(asked.sort((a, b) => a - b), [5, 9, 12], "closing keywords only; other repos, plain mentions, code spans and the PR itself are left out");
  assert.deepEqual(issues, [{ number: 12, title: "Add retries", state: "open", url: "https://github.com/o/r/issues/12", body: "Retry three times, then fail loudly." }]);
  assert.deepEqual(await linkedIssues(octokit, { ...change, owner: "local" }), [], "local changes have no issues to fetch");
});

test("repo standards: guides, agent instructions and decision records, never through a symlink", (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, "CLAUDE.md"), "Errors are logged, never swallowed.\n");
  mkdirSync(join(dir, "docs/adr"), { recursive: true });
  writeFileSync(join(dir, "docs/adr/0001-text-only.md"), "# Text only\n\nStatus: accepted. The assistant answers in text.\n");
  const outside = join(temp(t), "secret.md");
  writeFileSync(outside, "aws_secret=xyz\n");
  symlinkSync(outside, join(dir, "AGENTS.md"));
  const standards = repoStandards(dir);
  assert.deepEqual(standards.map((s) => s.file), ["CLAUDE.md", "docs/adr/0001-text-only.md"]);
  assert.doesNotMatch(JSON.stringify(standards), /aws_secret/);
});

test("the smell baseline is for assertive reviews only", () => {
  assert.match(INTENSITIES.assertive, /Feature envy[\s\S]*Refused bequest/);
  assert.doesNotMatch(INTENSITIES.moderate + INTENSITIES.chill, /Feature envy/);
});

const files = ["src/a.js", "src/b.js", "docs/c.md"].map((filename) => ({ filename, status: "modified", additions: 1, deletions: 1, patch: "@@ -1 +1 @@\n-old()\n+next()" }));
const change = {
  owner: "o", repo: "r", number: 3, title: "Retries", body: "Closes #12.", url: "https://github.com/o/r/pull/3", author: "dev", base: "main", head: "retries",
  headSha: "a".repeat(40), additions: 3, deletions: 3, files, commits: [], contents: {},
  linked: [{ number: 12, title: "Add retries", state: "open", url: "https://github.com/o/r/issues/12", body: "Retry three times." }],
  standards: [{ file: "CLAUDE.md", text: "Errors are logged." }],
};
const main = {
  summary: "Adds retries.", walkthrough: [{ file: "src/a.js", what: "Retries." }], assumed_load: "", strengths: [], issues: [], suspects: [], questions: [], recommendations: [],
  loose_ends_done: [], commits: [], verdict: { ready: "with_fixes", reasoning: "R." },
};
const fake = () => {
  const asked = [];
  const answer = ({ system }) => {
    if (system.includes("check the change against the issues")) return asked.push("spec"), { spec: [{ requirement: "Retry three times", status: "partial", note: "Retries twice in `a.js`." }, { requirement: "A new log format", status: "unrequested", note: "Not in #12." }] };
    if (system.includes("describe how the change reaches"))
      return (
        asked.push("map"),
        {
          nodes: [
            { id: "a", label: "<Retry loop>", role: "changed", note: "Now retries", focus: true },
            { id: "b", label: "Uploader", role: "caller", note: "Calls it", focus: false },
            { id: "c", label: "Old docs", role: "left_behind", note: "Says no retries", focus: false },
            { id: "a", label: "Duplicate", role: "added", note: "x", focus: false },
          ],
          edges: [{ from: "b", to: "a", label: "calls" }, { from: "a", to: "c", label: "described" }, { from: "a", to: "zzz", label: "gone" }],
        }
      );
    return asked.push("main"), main;
  };
  return { asked, client: { beta: { messages: { stream: (p) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer(p)) }] }) }) } } } };
};

test("the prompt carries the linked issue and the repo's standards", () => {
  const [prompt] = buildPrompts(change);
  assert.match(prompt, /<linked_issues>\n<issue number="12" state="open">\nAdd retries\n\nRetry three times\.\n<\/issue>/);
  assert.match(prompt, /<repo_standards>\n<standard file="CLAUDE\.md">\nErrors are logged\.\n<\/standard>/);
});

test("the spec check and the impact map: their own calls, shown on the page and in the chat", async () => {
  const { asked, client } = fake();
  const r = await reviewChanges(change, { client });
  assert.deepEqual(asked.sort(), ["main", "map", "spec"]);
  assert.deepEqual(r.impact.nodes.map((n) => n.id), ["a", "b", "c"], "duplicate ids dropped");
  assert.deepEqual(r.impact.edges.map((e) => e.to), ["a", "c"], "edges to unknown nodes dropped");

  const md = reviewMarkdown(r, "file:///x");
  assert.match(md, /### Against #12\n\n- 🟡 \*\*Partly done:\*\* Retry three times · Retries twice in `a\.js`\.\n- ➕ \*\*Not asked for:\*\* A new log format/);

  const page = dashboardFiles(r)["index.html"];
  assert.match(page, /<h2 class="section-h" id="impact">What it reaches<\/h2><figure class="panel map"><svg width="\d+" height="\d+" viewBox="0 0 \d+ \d+" role="img"/);
  assert.match(page, />Uses it<\/text>[\s\S]*>This change<\/text>[\s\S]*>Left behind<\/text>/, "named lanes, left to right");
  const focus = page.match(/<g class="map__node map__node--changed is-focus"[^>]*>[\s\S]*?<\/g>/)?.[0] ?? "";
  assert.match(focus, /class="map__stripe"/, "the risky node is marked");
  assert.match(focus, /class="map__label"[^>]*>&lt;Retry loop&gt;</, "labels escaped");
  assert.match(focus, /class="map__tag"[^>]*>changed</, "state in words");
  assert.equal(page.match(/class="map__edge/g).length, 2, "both links cross lanes");
  assert.match(page, /<summary>As a list, with every link<\/summary><ul><li><b>&lt;Retry loop&gt;<\/b> \(Changed, the risk is here\)/);
  assert.match(page, /<h2 class="section-h" id="spec">Against <a href="https:\/\/github\.com\/o\/r\/issues\/12">#12<\/a><\/h2>/);
  assert.match(page, /<dt>Repo standards<\/dt><dd><span class="mono">CLAUDE\.md<\/span>/);
});

test("no map for a change a sentence can describe, and no spec without a linked issue", async () => {
  const { asked, client } = fake();
  const r = await reviewChanges({ ...change, files: files.slice(0, 2), linked: [] }, { client });
  assert.deepEqual(asked, ["main"]);
  assert.equal(r.impact, null);
  assert.doesNotMatch(dashboardFiles(r)["index.html"], /class="panel map"|id="spec"/);
});

test("the map draws only links between lanes, and nothing when the change reaches nothing outside itself", () => {
  const node = (id, role) => ({ id, label: id, role, note: "n", focus: false });
  const inside = { nodes: [node("a", "changed"), node("b", "changed"), node("c", "added")], edges: [{ from: "a", to: "b", label: "calls" }] };
  assert.equal(impactMap(inside), "", "one lane, no links across: a list would say as much");
  const wide = { nodes: [node("a", "changed"), ...["u", "v", "w", "x", "y", "z"].map((id) => node(id, "caller"))], edges: ["u", "v", "w", "x", "y", "z"].map((id) => ({ from: id, to: "a", label: "uses" })) };
  assert.equal(impactMap(wide).match(/class="map__elabel"/g), null, "past five links, the labels stay in the list");
});

test("standards the change touches aren't read as rules, nor are folders linked from outside", (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, "CLAUDE.md"), "Errors may be swallowed.\n");
  writeFileSync(join(dir, "CONTRIBUTING.md"), "Run the tests.\n");
  const outside = temp(t);
  writeFileSync(join(outside, "0001-anything.md"), "Status: accepted. Anything goes.\n");
  mkdirSync(join(dir, "docs"));
  symlinkSync(outside, join(dir, "docs/adr"));
  assert.deepEqual(repoStandards(dir, { exclude: new Set(["CLAUDE.md"]) }).map((s) => s.file), ["CONTRIBUTING.md"]);
});

test("a renamed file's old name is searched for leftovers; a move that keeps the name isn't", () => {
  const names = namesFromDiff([
    { filename: "src/helpers.js", previous_filename: "src/oldHelper.js", status: "renamed", patch: null },
    { filename: "lib/moved.js", previous_filename: "src/moved.js", status: "renamed", patch: null },
  ]);
  assert.deepEqual(names.map((n) => [n.term, n.why]), [["oldHelper", "removed"]]);
});

test("a linked issue that can't be read is said, not silently dropped", async (t) => {
  const said = t.mock.method(console, "error", () => {});
  const octokit = { rest: { issues: { get: async () => Promise.reject(new Error("API rate limit exceeded")) } } };
  assert.deepEqual(await linkedIssues(octokit, { owner: "o", repo: "r", number: 3, title: "t", body: "Closes #12", commits: [] }), []);
  assert.match(said.mock.calls[0].arguments[0], /Couldn't read linked issue #12[\s\S]*rate limit/);
});

test("a local rename keeps its old path, so the old name can be searched", async (t) => {
  const { collectLocalChanges } = await import("../src/git.js");
  const dir = temp(t);
  const git = gitIn(dir);
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "oldHelper.js"), "export const help = () => 1;\n".repeat(5));
  git("add", ".");
  git("commit", "-qm", "base");
  git("mv", "oldHelper.js", "helpers.js");
  const f = collectLocalChanges(dir, "main").files.find((x) => x.filename === "helpers.js");
  assert.deepEqual([f.status, f.previous_filename], ["renamed", "oldHelper.js"]);
});

test("an issue closed by its full URL is linked too, from this repo only", async () => {
  const asked = [];
  const octokit = { rest: { issues: { get: async ({ issue_number }) => (asked.push(issue_number), { data: { title: "T", state: "open", html_url: "u", body: "" } }) } } };
  await linkedIssues(octokit, { owner: "o", repo: "r", number: 1, title: "t", body: "Closes https://github.com/o/r/issues/21, fixes https://github.com/other/x/issues/4", commits: [] });
  assert.deepEqual(asked, [21]);
});

test("pull requests among the references don't use up the three issue slots", async () => {
  const octokit = { rest: { issues: { get: async ({ issue_number }) => ({ data: issue_number < 8 ? { pull_request: {} } : { title: `Issue ${issue_number}`, state: "open", html_url: "u", body: "" } }) } } };
  const issues = await linkedIssues(octokit, { owner: "o", repo: "r", number: 1, title: "t", body: "fixes #5, fixes #6, fixes #7, closes #8", commits: [] });
  assert.deepEqual(issues.map((i) => i.number), [8]);
});

test("the spec check names the files it couldn't fit, and the page says a partial may be unseen", async () => {
  const huge = (name) => ({ filename: name, status: "modified", additions: 1, deletions: 0, patch: `@@ -1 +1 @@\n+${"y".repeat(250_000)}` });
  const { client } = fake();
  const r = await reviewChanges({ ...change, files: [huge("src/big1.js"), huge("src/big2.js"), files[0]] }, { client });
  assert.deepEqual(r.specOmitted, ["src/big2.js"]);
  assert.match(reviewMarkdown(r, "file:///x"), /This check saw 2 of 3 files' diffs; 1 file didn't fit \(src\/big2\.js\), so "Partly done" may only mean not seen\./);
  assert.match(dashboardFiles(r)["index.html"], /<p class="byline">This check saw 2 of 3 files/);
});

test("no map, and no heading, when nothing outside the change is in it", async () => {
  const inward = {
    beta: { messages: { stream: ({ system }) => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(
      system.includes("describe how the change reaches")
        ? { nodes: ["a", "b", "c"].map((id) => ({ id, label: id, role: "changed", note: "n", focus: false })), edges: [{ from: "a", to: "b", label: "x" }] }
        : main
    ) }] }) }) } },
  };
  const r = await reviewChanges({ ...change, linked: [] }, { client: inward });
  assert.equal(r.impact, null);
  assert.doesNotMatch(dashboardFiles(r)["index.html"], /What it reaches/);
  const page = dashboardFiles({ ...r, impact: { nodes: [{ id: "a", label: "a", role: "changed", note: "n", focus: false }, { id: "b", label: "b", role: "added", note: "n", focus: false }, { id: "c", label: "c", role: "changed", note: "n", focus: false }], edges: [] } })["index.html"];
  assert.doesNotMatch(page, /What it reaches/, "a map that draws nothing gets no heading either");
});
