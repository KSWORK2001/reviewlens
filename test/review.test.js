import { test } from "node:test";
import assert from "node:assert/strict";
import { BUDGET, buildPrompts, INTENSITIES, reviewChanges, reviewPullRequest, splitPatch } from "../src/review.js";
import { ASSETS, parsePatch, renderCommit, renderOverview, reviewMarkdown } from "../src/render.js";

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
      : [{ sha: SHA, commit: { message: "Add login\n\nWith details that wrap\nonto a second line.\n- and a list item\n\nCo-Authored-By: Dev <dev@example.com>", author: { name: "Dev", date: "2026-01-01T00:00:00Z" } }, author: { login: "dev" } }],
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

const issue = (over) => ({
  severity: "important",
  title: "T",
  file: "src/app.js",
  start_line: null,
  line: null,
  problem: "P.",
  impact: "I.",
  fix: "F.",
  replacement: "",
  ...over,
});

const ai = {
  summary: "Adds a login constant used by the app.",
  walkthrough: [{ file: "src/b.js", what: "Renames `one` to `uno`." }],
  assumed_load: "One person running a CLI.",
  strengths: ["Small change"],
  issues: [
    issue({ severity: "minor", title: "No tests", file: "test/x.js", kind: "lean", lines_saved: 12 }),
    issue({ severity: "critical", title: "XSS", start_line: 2, line: 3, replacement: "const b = 3;\nconst c = escape(x);", kind: "risk", lines_saved: null }),
    issue({ title: "Across hunks", file: "src/b.js", start_line: 1, line: 10, replacement: "once();" }),
    issue({ title: "Far away", line: 40, problem: "Returns Promise<void> early.", kind: "bug", lines_saved: 5 }),
  ],
  questions: [{ question: "Why <Spanish> names?", file: "src/b.js", line: 1 }],
  recommendations: ["Add a test for 'login' that checks `a's \"b\"` stays as written"],
  verdict: { ready: "with_fixes", reasoning: "Fine once the XSS is fixed." },
  loose_ends_done: [],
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

test("splitPatch cuts a huge diff into pieces that keep their line numbers", () => {
  const patch = `@@ -1,3 +1,3 @@\n${Array.from({ length: 3000 }, (_, i) => `+line ${i}`).join("\n")}`;
  const parts = splitPatch(patch, 10_000);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 10_000 + 100));
  assert.equal(parts.join("\n").match(/^\+line /gm).length, 3000, "no line is lost");
  const second = parsePatch(parts[1]);
  assert.match(parts[1], /^@@ -1 \+\d+ @@ \(continued\)/);
  assert.equal(second[1].text, `line ${second[1].new - 1}`, "a continued piece starts at the right new-file line");
});

test("buildPrompts reviews every file: a change over the budget is split into parts, none left out", () => {
  const huge = { ...files[0], filename: "big.min.js", patch: `@@ -0,0 +1,300000 @@\n${"+x\n".repeat(300_000)}` };
  const pr = { owner: "o", repo: "r", number: 1, title: "t", author: "a", head: "h", base: "b", body: "", files: [files[0], huge], commits: [] };
  const one = buildPrompts({ ...pr, files: [files[0]] }, CONTENT);
  assert.equal(one.length, 1);
  assert.match(one[0], /<file path="src\/app\.js">/);
  const prompts = buildPrompts(pr, CONTENT);
  assert.ok(prompts.length >= 3, "the 900 KB diff needs several parts");
  assert.ok(prompts.every((p) => p.length <= BUDGET));
  assert.match(prompts[0], /split into \d+ parts by file\. This is part 1/);
  assert.equal(prompts.join("").match(/^\+x$/gm).length, 300_000, "every line of the big file is in some part");
  const noDiff = buildPrompts({ ...pr, files: [{ ...files[0], patch: null }] }, CONTENT);
  assert.match(noDiff[0], /<file path="src\/app\.js">[\s\S]*no text diff; the full file is in full_files/, "a file GitHub won't diff is reviewed from its full text");
  const bigText = "z();\n".repeat(200_000);
  const bigNoDiff = buildPrompts({ ...pr, files: [{ ...files[0], filename: "gen.js", patch: null }] }, { "gen.js": bigText }).join("");
  const tags = bigNoDiff.match(/<file path="gen\.js" part="\d+ of \d+">/g);
  assert.ok(tags.length > 1, "a big file with no diff is split, and every piece names its file");
  assert.equal(bigNoDiff.match(/\| z\(\);$/gm).length, 200_000, "no line is lost");
  assert.match(bigNoDiff, /<file path="gen\.js" part="2 of \d+">\n\s*\d+ \| z\(\);/, "line numbers carry on in later pieces");

  const commit = (i) => ({ sha: `c${i}`, message: `Commit ${i}`, files: Array.from({ length: 40 }, (_, j) => ({ filename: `src/module-${j}/file-${i}.js`, additions: 1, deletions: 0 })) });
  const looseEnds = Array.from({ length: 5_000 }, (_, i) => ({ id: i + 1, createdAt: "2026-01-01T00:00:00Z", text: "Tristin said we'd add retries to the uploader later" }));
  const busy = buildPrompts({ ...pr, body: "log line\n".repeat(20_000), looseEnds, commits: Array.from({ length: 250 }, (_, i) => commit(i)) }, CONTENT);
  assert.ok(busy.every((p) => p.length <= BUDGET), "a long description, loose-end list and commit list don't push a part over the budget");
  assert.match(busy[0], /cut short: \d+ more characters/);
  assert.equal(busy.join("").match(/^\+x$/gm).length, 300_000, "and no line of the change is lost");
});

test("a change reviewed in parts is combined into one review, with the chosen intensity", async () => {
  const systems = [];
  const part = (n) => ({ ...ai, walkthrough: [{ file: `f${n}`, what: "w" }], issues: [issue({ title: `I${n}` })], questions: Array(5).fill({ question: "Q?", file: "f", line: null }), loose_ends_done: n === 1 ? [{ id: 7, how: "Adds retries." }, { id: 99, how: "x" }] : [] });
  let calls = 0;
  const fake = {
    beta: {
      messages: {
        stream: (params) => {
          systems.push(params.system);
          const n = ++calls;
          const reply = params.system.startsWith("You are a senior code reviewer. A change too big")
            ? { summary: "All of it.", strengths: [], recommendations: [], verdict: { ready: "no", reasoning: "R." }, commits: [] }
            : part(n);
          return { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(reply) }] }) };
        },
      },
    },
  };
  const big = { ...files[0], filename: "big.js", patch: `@@ -0,0 +1 @@\n${"+y\n".repeat(200_000)}` };
  const change = { owner: "o", repo: "r", number: 1, title: "t", author: "a", head: "h", base: "b", body: "", files: [big, files[0]], commits: [], contents: {} };
  const looseEnds = [{ id: 7, repo: "o/r", text: "Tristin said we'd add retries later", createdAt: "2026-11-01T00:00:00Z" }];
  const r = await reviewChanges(change, { client: fake, intensity: "assertive", looseEnds });
  assert.ok(r.parts > 1);
  assert.equal(calls, r.parts + 1, "one call per part, then one to combine");
  assert.ok(systems.slice(0, -1).every((s) => s.endsWith(INTENSITIES.assertive)));
  assert.equal(r.summary, "All of it.");
  assert.deepEqual(r.issues.map((f) => f.title), Array.from({ length: r.parts }, (_, i) => `I${i + 1}`), "every part's issues, in order");
  assert.deepEqual(r.looseEndsDone.map((n) => [n.id, n.how]), [[7, "Adds retries."]], "made-up IDs are dropped");
  assert.equal(r.intensity, "assertive");
  assert.equal(r.questions.length, 8, "no more questions than one assertive review asks");
  await assert.rejects(reviewChanges(change, { client: fake, intensity: "brutal" }), /chill, moderate or assertive/);
});

test("full review: collects, asks Claude, writes the Markdown review and the dashboard", async () => {
  const r = await reviewPullRequest(octokit, { owner: "o", repo: "r", pull_number: 7 }, { client: claude });

  assert.equal(sent.model, "claude-opus-5-5");
  assert.equal(sent.output_config.format.type, "json_schema");
  assert.match(sent.system, /scale: fine for one user, wrong for many[\s\S]*lean: code that shouldn't exist[\s\S]*Every issue needs a concrete case/, "ponytail's checks are in the reviewer's prompt");
  assert.deepEqual(sent.output_config.format.schema.properties.issues.items.properties.kind.enum, ["bug", "risk", "scale", "test", "speed", "lean", "other"]);
  assert.match(sent.messages[0].content, /<file path="src\/app\.js">\n {4}1 \| const a = 1;/, "full files are sent with line numbers");
  assert.equal(r.contents, undefined, "file contents aren't stored with the review");
  assert.equal(r.commits[0].summary, "Introduces c.", "short SHAs from Claude still match");

  const body = reviewMarkdown(r, "file:///lens/id/index.html");
  assert.match(body, /^## ReviewLens: 🛠️ Ready to merge, with fixes\n\nFine once the XSS is fixed\./);
  assert.match(body, /### How it works\n\n- `src\/b\.js`: Renames `one` to `uno`\.[\s\S]*### Strengths[\s\S]*### Issues \(4\)[\s\S]*Critical[\s\S]*1\. \*\*XSS[\s\S]*Important[\s\S]*3\. \*\*Far away[\s\S]*Minor[\s\S]*4\. \*\*No tests[\s\S]*### Questions for the author\n\n1\. Why &lt;Spanish> names\? · \[`src\/b\.js:1`\][\s\S]*### Recommendations/);
  assert.match(body, /\[`src\/app\.js:2-3`\]\(https:\/\/github\.com\/o\/r\/blob\/a+\/src\/app\.js#L2-L3\)/, "issues link to their lines on GitHub");
  assert.match(body, /Returns Promise&lt;void> early\./, "angle brackets in prose survive Markdown's HTML handling");
  assert.match(body, /📊 \[Dashboard\]\(file:\/\/\/lens\/id\/index\.html\)/);
  assert.match(body, /### Prompt to fix these with an AI agent\n\n````\n[\s\S]*In src\/app\.js around lines 2-3: XSS\. P\. Fix: F\./, "the AI agent prompt covers every issue");
  assert.doesNotMatch(body, /<details>|<sub>/, "the chat has no folded sections");
  assert.match(body, /\*\*Judged for:\*\* One person running a CLI\./);
  assert.match(body, /1\. \*\*XSS\*\* · \[`src\/app\.js:2-3`\]\([^)]+\) · Risk\n/, "each issue says what kind it is");
  assert.match(body, /4\. \*\*No tests\*\* · [^\n]+ · Lean, −12 lines\n/);
  assert.match(body, /\*\*Lean:\*\* about −12 lines possible\./, "only lean issues count toward lines saved");
  assert.match(body, /3\. \*\*Far away\*\* · [^\n]+ · Bug\n/, "and only lean issues show a line count");

  const all = renderCommit(r, "/r/id", "all");
  assert.ok(!all.includes("<script>alert"), "diff content is escaped");
  assert.match(all, /id="note-1"[\s\S]*XSS/, "issues appear inline in the combined diff");
  const commit = renderCommit(r, "/r/id", SHA);
  assert.match(commit, /<p>With details that wrap onto a second line\.\n- and a list item<\/p>/, "hard wraps join, list items keep their line");
  assert.match(commit, /<p class="message__trailer">Co-Authored-By: Dev &lt;dev@example\.com&gt;<\/p>/, "trailers are set apart");
  assert.equal(renderCommit(r, "/r/id", "b".repeat(40)), null);
  const overview = renderOverview(r, "/r/id");
  assert.match(overview, /href="\/r\/id\/c\/all#note-1"/, "issues link to their note in the diff");
  assert.match(overview, /href="https:\/\/github.com\/o\/r\/blob\/a+\/test\/x\.js"/, "files outside the PR link to GitHub");
  assert.match(overview, /Introduces c\./);
  assert.match(overview, /<span class="chip">Lean, −12 lines<\/span>/);
  assert.match(overview, /<dt>Lean<\/dt><dd><span class="mono">about −12 lines possible<\/span>/);
  assert.match(overview, /<dt>Judged for<\/dt><dd>One person running a CLI\.<\/dd>/);
  assert.match(overview, /How it works<\/h2>[\s\S]*href="\/r\/id\/c\/all#file-1"[\s\S]*Renames <code>one<\/code>/, "the walkthrough links to the file in the diff");
  assert.match(overview, /Questions for the author<\/h2>[\s\S]*Q1[\s\S]*Why &lt;Spanish&gt; names\?/);
  assert.doesNotMatch(overview, /<script/, "the dashboard runs no scripts");
  assert.match(overview, /test for ‘login’ that checks <code>a&#39;s &quot;b&quot;<\/code>/, "prose gets curly quotes, code stays as written");
  assert.match(overview, /<li class="issue" id="issue-1">[\s\S]*XSS/, "the ledger keys each issue by its number");
  assert.match(overview, /<dt>Must fix<\/dt><dd class="mono"><a href="#critical">1<\/a>/, "the verdict counts link to their group");
  assert.match(all, /<td><code>\+const c = `&lt;script&gt;/, "diff lines are marked as code");
  for (const [path, body] of Object.entries(ASSETS)) assert.ok(body.length > 10_000 && overview.includes(path), `${path} ships and is used`);
});
