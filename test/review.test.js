import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, reviewPullRequest } from "../src/review.js";
import { buildComment, parsePatch, renderCommit, renderOverview } from "../src/render.js";

const SHA = "a".repeat(40);
const PATCH = "@@ -1,3 +1,4 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = `<script>alert(1)</script>`;\n end();";
const file = { filename: "src/app.js", status: "modified", additions: 2, deletions: 1, patch: PATCH };

const octokit = {
  paginate: async (endpoint) =>
    endpoint === "listFiles"
      ? [file]
      : [{ sha: SHA, commit: { message: "Add login\n\nWith details", author: { name: "Dev", date: "2026-01-01T00:00:00Z" } }, author: { login: "dev" } }],
  rest: {
    pulls: {
      listFiles: "listFiles",
      listCommits: "listCommits",
      get: async () => ({
        data: {
          title: "Add login",
          body: "Adds login",
          html_url: "https://github.com/o/r/pull/7",
          user: { login: "dev" },
          base: { ref: "main" },
          head: { ref: "login", sha: SHA },
          additions: 2,
          deletions: 1,
        },
      }),
    },
    repos: { getCommit: async () => ({ data: { stats: { additions: 2, deletions: 1 }, files: [file] } }) },
  },
};

const ai = {
  summary: "Adds a login constant.",
  recommendation: "comment",
  scores: [
    { category: "security", score: 12, reason: "Injects | raw HTML" },
    { category: "testing", score: 4, reason: "No tests" },
  ],
  findings: [
    { severity: "high", category: "security", file: "src/app.js", line: 3, title: "XSS", explanation: "Raw HTML.", suggestion: "Escape it." },
  ],
  strengths: ["Small change"],
  commits: [{ sha: SHA.slice(0, 7), summary: "Introduces c." }],
};

let sent;
const claude = {
  beta: {
    messages: {
      stream: (params) => {
        sent = params;
        return { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) };
      },
    },
  },
};

test("parsePatch tracks old and new line numbers", () => {
  const rows = parsePatch(PATCH);
  assert.deepEqual(
    rows.map((r) => [r.type, r.old ?? null, r.new ?? null]),
    [["hunk", null, null], ["ctx", 1, 1], ["del", 2, null], ["add", null, 2], ["add", null, 3], ["ctx", 3, 4]]
  );
});

test("buildPrompt leaves out files over the budget and says so", () => {
  const huge = { ...file, filename: "big.min.js", patch: "+x".repeat(300_000) };
  const { prompt, omitted } = buildPrompt({ owner: "o", repo: "r", number: 1, title: "t", author: "a", head: "h", base: "b", body: "", files: [file, huge], commits: [] });
  assert.deepEqual(omitted, ["big.min.js"]);
  assert.match(prompt, /src\/app\.js/);
});

test("full review: collects, asks Claude, comments, renders", async () => {
  const r = await reviewPullRequest(octokit, { owner: "o", repo: "r", pull_number: 7 }, claude);

  assert.equal(sent.model, "claude-opus-5-5");
  assert.equal(sent.output_config.format.type, "json_schema");
  assert.equal(r.scores[0].score, 10, "scores are clamped to 10");
  assert.equal(r.overall, 7);
  assert.equal(r.commits[0].summary, "Introduces c.", "short SHAs from Claude still match");

  const md = buildComment(r, "https://lens.test/r/id");
  assert.match(md, /7\.0\/10/);
  assert.match(md, /Injects \\\| raw HTML/, "pipes are escaped inside tables");
  assert.match(md, /\[`src\/app\.js:3`\]\(https:\/\/github\.com\/o\/r\/blob\/a+\/src\/app\.js#L3\)/);
  assert.match(md, new RegExp(`https://lens.test/r/id/c/${SHA}`));

  const all = renderCommit(r, "/r/id", "all");
  assert.ok(!all.includes("<script>alert"), "diff content is escaped");
  assert.match(all, /class="note"[\s\S]*XSS/, "findings appear inline in the combined diff");
  assert.match(renderCommit(r, "/r/id", SHA), /With details/);
  assert.equal(renderCommit(r, "/r/id", "b".repeat(40)), null);
  assert.match(renderOverview(r, "/r/id"), /Introduces c\./);
});
