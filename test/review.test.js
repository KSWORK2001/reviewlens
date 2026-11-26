import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, reviewPullRequest } from "../src/review.js";
import { buildReview, parsePatch, renderCommit, renderOverview } from "../src/render.js";

const SHA = "a".repeat(40);
const PATCH = "@@ -1,3 +1,4 @@\n const a = 1;\n-const b = 2;\n+const b = 3;\n+const c = `<script>alert(1)</script>`;\n end();";
const TWO_HUNKS = "@@ -1,2 +1,2 @@\n-one();\n+uno();\n two();\n@@ -10,2 +10,2 @@\n ten();\n-eleven();\n+once();";
const files = [
  { filename: "src/app.js", status: "modified", additions: 2, deletions: 1, patch: PATCH },
  { filename: "src/b.js", status: "modified", additions: 2, deletions: 2, patch: TWO_HUNKS },
];
const CONTENT = { "src/app.js": "const a = 1;\nconst b = 3;\nconst c = 1;\nend();", "src/b.js": "uno();\ntwo();" };

const octokit = {
  paginate: async (endpoint) =>
    endpoint === "listFiles"
      ? files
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
          additions: 4,
          deletions: 3,
        },
      }),
    },
    repos: {
      getCommit: async () => ({ data: { stats: { additions: 4, deletions: 3 }, files } }),
      getContent: async ({ path, ref, mediaType }) => {
        assert.equal(ref, SHA);
        assert.equal(mediaType.format, "raw");
        return { data: CONTENT[path] };
      },
    },
  },
};

const finding = (over) => ({
  severity: "major",
  category: "security",
  effort: "quick_win",
  file: "src/app.js",
  start_line: null,
  line: null,
  title: "T",
  explanation: "E",
  fix: "F",
  replacement: "",
  agent_prompt: "Do it",
  ...over,
});

const ai = {
  walkthrough: "Adds a login constant used by the app.",
  change_type: "feature",
  effort: { level: 9, minutes: 15 },
  risk: { level: "high", explanation: "Injects raw HTML." },
  changes: [{ title: "Login", files: ["src/app.js", "src/b.js"], summary: "Defines c | d." }],
  sequence_diagram: "sequenceDiagram\n  User->>App: GET /",
  checks: [
    { name: "title", passed: true, explanation: "Matches." },
    { name: "description", passed: false, explanation: "Doesn't mention HTML." },
  ],
  recommendation: "request_changes",
  scores: [
    { category: "security", score: 12, reason: "Injects | raw HTML" },
    { category: "testing", score: 4, reason: "No tests" },
  ],
  findings: [
    finding({ severity: "critical", title: "XSS", start_line: 2, line: 3, replacement: "const b = 3;\nconst c = escape(x);" }),
    finding({ title: "Across hunks", file: "src/b.js", start_line: 1, line: 10, replacement: "once();" }),
    finding({ title: "Far away", line: 40, explanation: "Returns Promise<void> early." }),
    finding({ severity: "minor", category: "testing", title: "No tests", file: "test/x.js" }),
    finding({ severity: "nitpick", category: "maintainability", title: "Name", line: 1 }),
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
  assert.deepEqual(
    parsePatch(PATCH).map((r) => [r.type, r.old ?? null, r.new ?? null]),
    [["hunk", null, null], ["ctx", 1, 1], ["del", 2, null], ["add", null, 2], ["add", null, 3], ["ctx", 3, 4]]
  );
});

test("buildPrompt leaves out files over the budget and says so", () => {
  const huge = { ...files[0], filename: "big.min.js", patch: "+x".repeat(300_000) };
  const { prompt, omitted } = buildPrompt({ owner: "o", repo: "r", number: 1, title: "t", author: "a", head: "h", base: "b", body: "", files: [files[0], huge], commits: [] });
  assert.deepEqual(omitted, ["big.min.js"]);
  assert.match(prompt, /src\/app\.js/);
});

test("full review: collects, asks Claude, builds the GitHub review, renders", async () => {
  const r = await reviewPullRequest(octokit, { owner: "o", repo: "r", pull_number: 7 }, claude);

  assert.equal(sent.model, "claude-opus-5-5");
  assert.equal(sent.output_config.format.type, "json_schema");
  assert.match(sent.messages[0].content, /<file path="src\/app\.js">\n {4}1 \| const a = 1;/, "full files are sent with line numbers");
  assert.equal(r.contents, undefined, "file contents aren't stored with the review");
  assert.equal(r.scores[0].score, 10, "scores are clamped to 10");
  assert.equal(r.effort.level, 5, "effort is clamped to 5");
  assert.equal(r.overall, 7);
  assert.equal(r.commits[0].summary, "Introduces c.", "short SHAs from Claude still match");

  const { body, comments } = buildReview(r, "https://lens.test/r/id");
  assert.equal(comments.length, 2, "only actionable findings on changed lines become line comments");
  const [xss, across] = comments;
  assert.deepEqual([xss.path, xss.start_line, xss.line, xss.side], ["src/app.js", 2, 3, "RIGHT"]);
  assert.match(xss.body, /````suggestion\nconst b = 3;\nconst c = escape\(x\);\n````/, "multi-line one-click suggestion");
  assert.match(xss.body, /Prompt for AI agents[\s\S]*In src\/app\.js around lines 2-3: Do it/);
  assert.equal(across.start_line, undefined, "a range spanning two hunks becomes a single-line comment");
  assert.doesNotMatch(across.body, /````suggestion/, "and loses one-click apply, since it would replace the wrong lines");
  assert.match(body, /Actionable comments: 4\*\* · \*\*Nitpicks: 1/);
  assert.match(body, /Outside the diff \(2\)[\s\S]*Far away[\s\S]*No tests/);
  assert.match(body, /Nitpicks \(1\)[\s\S]*Name/);
  assert.match(body, /Returns Promise&lt;void> early\./, "angle brackets in prose survive GitHub's HTML filter");
  assert.match(body, /```mermaid\nsequenceDiagram/);
  assert.match(body, /Defines c \\\| d\./, "pipes are escaped inside tables");
  assert.match(body, /⚠️ Needs attention \| Doesn't mention HTML/);
  assert.match(body, new RegExp(`https://lens.test/r/id/c/${SHA}`));

  const fallback = buildReview(r, "https://lens.test/r/id", { inline: false });
  assert.equal(fallback.comments.length, 0);
  assert.match(fallback.body, /<details open>\n<summary><b>📌 Findings \(4\)<\/b>[\s\S]*XSS/, "fallback puts every finding in the body");

  const all = renderCommit(r, "/r/id", "all");
  assert.ok(!all.includes("<script>alert"), "diff content is escaped");
  assert.match(all, /class="note"[\s\S]*XSS/, "findings appear inline in the combined diff");
  assert.match(all, /Login:<\/b> Defines c/, "file group summaries show on each file");
  assert.match(renderCommit(r, "/r/id", SHA), /With details/);
  assert.equal(renderCommit(r, "/r/id", "b".repeat(40)), null);
  const overview = renderOverview(r, "/r/id");
  assert.match(overview, /<pre class="mermaid">sequenceDiagram\n {2}User-&gt;&gt;App/);
  assert.match(overview, /integrity="sha384-/);
  assert.match(overview, /Introduces c\./);
});
