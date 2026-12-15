import { test } from "node:test";
import assert from "node:assert/strict";
import { checkDependencies, dependencyChanges, installedVersion } from "../src/deps.js";
import { packageFacts, renderOverview, reviewMarkdown } from "../src/render.js";

const NOW = Date.parse("2026-12-15T00:00:00Z");
const DAYS = (n) => new Date(NOW - n * 86_400_000).toISOString();

// A package.json change: three dependencies added, one upgraded, one only moved, plus a script that isn't one.
const PKG = { name: "app", license: "MIT", scripts: { build: "vite build" }, dependencies: { "lfet-pad": "^1.0.0", lodahs: "^1.0.0", newthing: "^0.1.0", react: "^18.3.0", zod: "^3.0.0", local: "file:../local" }, devDependencies: { "real-name": "npm:other-name@^2.0.0" } };
const PATCH = `@@ -1,8 +1,12 @@
 {
   "name": "app",
-  "react": "^18.2.0",
+  "react": "^18.3.0",
-  "zod": "^3.0.0",
+    "build": "vite build",
+  "lfet-pad": "^1.0.0",
+  "lodahs": "^1.0.0",
+  "newthing": "^0.1.0",
+  "zod": "^3.0.0",
+  "local": "file:../local",
+  "real-name": "npm:other-name@^2.0.0",
 }`;
const REQS = "@@ -1,2 +1,3 @@\n-Flask==2.0.0\n+flask==3.0.3\n+Some_Pkg[extra]>=1.2  # why\n+-r other.txt\n+git+https://example.com/x.git\n";

test("dependencyChanges finds added and upgraded packages in package.json and requirements, nothing else", () => {
  const found = dependencyChanges([{ filename: "package.json", patch: PATCH }, { filename: "api/requirements-dev.txt", patch: REQS }, { filename: "README.md", patch: "@@ -0,0 +1 @@\n+\"a\": \"b\"" }], { "package.json": JSON.stringify(PKG) });
  assert.deepEqual(found.map((d) => [d.ecosystem, d.name, d.spec, d.change, d.from, d.file, d.line]), [
    ["npm", "react", "^18.3.0", "upgraded", "^18.2.0", "package.json", 3],
    ["npm", "lfet-pad", "^1.0.0", "added", null, "package.json", 5],
    ["npm", "lodahs", "^1.0.0", "added", null, "package.json", 6],
    ["npm", "newthing", "^0.1.0", "added", null, "package.json", 7],
    ["npm", "other-name", "^2.0.0", "added", null, "package.json", 10],
    ["PyPI", "flask", "==3.0.3", "upgraded", "==2.0.0", "api/requirements-dev.txt", 1],
    ["PyPI", "some-pkg", ">=1.2", "added", null, "api/requirements-dev.txt", 2],
  ]);
});

test("installedVersion: what a spec installs today", () => {
  const versions = ["4.17.20", "4.17.21", "4.18.1", "5.0.0", "5.1.0-beta.1", "0.2.0", "0.2.5", "0.3.0"];
  assert.equal(installedVersion("^4.17.21", versions), "4.18.1");
  assert.equal(installedVersion("~4.17.20", versions), "4.17.21");
  assert.equal(installedVersion("4.17.20", versions), "4.17.20");
  assert.equal(installedVersion("^0.2.0", versions), "0.2.5");
  assert.equal(installedVersion(">=4.17.21", versions), "5.0.0");
  assert.equal(installedVersion("==4.17.20", versions), "4.17.20");
  assert.equal(installedVersion("*", versions), null);
});

// npm, its downloads counts, PyPI and OSV, as fetch would answer them.
function registries(overrides = {}) {
  const asked = [];
  const doc = (created, versions, extra = {}) => ({ time: { created }, "dist-tags": { latest: versions.at(-1) }, license: "MIT", versions: Object.fromEntries(versions.map((v) => [v, {}])), ...extra });
  const answers = {
    "registry.npmjs.org/react": doc(DAYS(4000), ["18.2.0", "18.3.1"]),
    "registry.npmjs.org/lfet-pad": null,
    "registry.npmjs.org/lodahs": doc(DAYS(2500), ["1.0.0"], { license: undefined }),
    "registry.npmjs.org/newthing": doc(DAYS(6), ["0.1.0"], { versions: { "0.1.0": { deprecated: "Use newerthing" } } }),
    "registry.npmjs.org/other-name": doc(DAYS(900), ["2.0.0"], { license: "AGPL-3.0" }),
    "pypi.org/pypi/flask/json": { info: { license_expression: "BSD-3-Clause" }, releases: { "2.0.0": [{ upload_time_iso_8601: DAYS(1500) }], "3.0.3": [{ upload_time_iso_8601: DAYS(200) }] } },
    "pypi.org/pypi/some-pkg/json": "boom",
    ...overrides,
  };
  const get = async (url, init) => {
    const u = new URL(url);
    asked.push(`${u.host}${u.pathname}`);
    const json = (body, status = 200) => ({ status, ok: status < 400, json: async () => body });
    if (u.host === "api.npmjs.org") {
      const names = decodeURIComponent(u.pathname.split("/").pop()).split(",");
      if (names.length === 1) return json({ downloads: { react: 30_000_000, lodahs: 9_000, newthing: 40, "other-name": 5_000 }[names[0]] ?? 0 });
      return json(Object.fromEntries(names.map((n) => [n, { downloads: { lodash: 220_000_000, "left-pad": 2_000_000 }[n] ?? 0 }])));
    }
    if (u.host === "api.osv.dev") {
      const { package: p, version } = JSON.parse(init.body);
      const vulns = {
        "lodahs@1.0.0": [{ id: "MAL-2025-25502", summary: "Malicious code in lodahs (npm)" }],
        "flask@3.0.3": [{ id: "GHSA-aaaa", summary: "Session cookie leak", database_specific: { severity: "MODERATE" } }],
        "react@18.3.1": [{ id: "GHSA-old", withdrawn: "2026-01-01" }],
      }[`${p.name}@${version}`] ?? [];
      return json({ vulns });
    }
    const body = answers[`${u.host}${u.pathname}`];
    if (body === "boom") return json(null, 503);
    return body === null || body === undefined ? json(null, 404) : json(body);
  };
  return { get, asked };
}

test("checkDependencies: invented, malicious, brand-new, deprecated, vulnerable and copyleft packages become issues; registry trouble doesn't", async () => {
  const change = { files: [{ filename: "package.json", patch: PATCH }, { filename: "api/requirements-dev.txt", patch: REQS }], contents: { "package.json": JSON.stringify(PKG) } };
  const { packages, issues } = await checkDependencies(change, { get: registries().get, now: NOW });
  const titles = issues.map((f) => `${f.severity}: ${f.title}`);
  assert.deepEqual(titles, [
    "critical: `lfet-pad` isn't a package on npm",
    "critical: `lodahs` is known malware",
    "important: `newthing` was first published 6 days ago",
    "important: `newthing` is deprecated",
    "minor: `other-name` is AGPL-3.0-licensed",
    "important: `flask` 3.0.3 has a known vulnerability",
  ]);
  assert.match(issues[0].problem, /it may mean `left-pad`/);
  assert.match(issues[1].problem, /MAL-2025-25502\); it imitates `lodash`/);
  assert.deepEqual(issues.map((f) => [f.kind, f.scope, f.file, f.line]).slice(0, 2), [["risk", "in_diff", "package.json", 5], ["risk", "in_diff", "package.json", 6]]);
  // react resolves to 18.3.1, whose only advisory was withdrawn: nothing to report.
  const react = packages.find((p) => p.name === "react");
  assert.equal(react.version, "18.3.1");
  assert.equal(react.flagged, false);
  assert.equal(packageFacts(react), "Installs 18.3.1, first published 10 years ago, 30M downloads a week, MIT, no known vulnerabilities.");
  const unreachable = packages.find((p) => p.name === "some-pkg");
  assert.equal(unreachable.checked, false);
  assert.equal(packageFacts(unreachable), "Couldn't check it: pypi.org answered 503.");
});

test("a review with new packages lists them on the page and in the chat", async () => {
  const change = { files: [{ filename: "package.json", patch: PATCH }], contents: { "package.json": JSON.stringify(PKG) } };
  const { packages } = await checkDependencies(change, { get: registries().get, now: NOW });
  const r = { owner: "o", repo: "app", number: 1, title: "t", author: "a", head: "h", base: "main", headSha: "abc1234", url: "https://github.com/o/app/pull/1", files: [{ filename: "package.json", status: "modified", additions: 8, deletions: 2, patch: PATCH }], commits: [], issues: [], questions: [], strengths: [], recommendations: [], walkthrough: [], looseEnds: [], looseEndsDone: [], verdict: { ready: "yes", reasoning: "ok" }, summary: "s", intensity: "moderate", parts: 1, additions: 8, deletions: 2, model: "m", createdAt: new Date(NOW).toISOString(), dependencies: packages };
  const md = reviewMarkdown(r, "http://x");
  assert.match(md, /### New packages \(5\)/);
  assert.match(md, /- `lfet-pad` \^1\.0\.0 \(added, `package\.json:5`\): Not a package on npm\./);
  const html = renderOverview(r, "x");
  assert.match(html, /<h2 class="section-h" id="packages">New packages<\/h2>/);
  assert.match(html, /<span class="chip">Upgraded from \^18\.2\.0<\/span>/);
  assert.match(html, /5 new or upgraded<\/a>, 4 flagged/);
});

test("reviewChanges counts package issues: a critical one keeps the change from merging", async () => {
  const { reviewChanges } = await import("../src/review.js");
  const ai = { summary: "s", walkthrough: [], assumed_load: "a CLI", strengths: [], issues: [], suspects: [], questions: [], recommendations: [], loose_ends_done: [], verdict: { ready: "yes", reasoning: "Looks fine." }, commits: [] };
  const client = { beta: { messages: { stream: () => ({ finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) }) } } };
  const change = { owner: "o", repo: "app", title: "t", body: "", author: "a", head: "h", base: "main", headSha: "abc", files: [{ filename: "package.json", status: "modified", additions: 1, deletions: 0, patch: PATCH }], commits: [{ sha: "abc", message: "m", files: [] }], contents: { "package.json": JSON.stringify(PKG) } };
  const dependencies = await checkDependencies(change, { get: registries().get, now: NOW });
  const r = await reviewChanges(change, { client, dependencies });
  assert.equal(r.verdict.ready, "no");
  assert.match(r.verdict.reasoning, /^Looks fine\. A package check found: lfet-pad isn't a package on npm\.$/);
  assert.equal(r.issues.filter((f) => f.kind === "risk").length, dependencies.issues.length);
  assert.equal(r.dependencies, dependencies.packages);
});

test("the reviewer is told which packages were checked, and its own risk issue about a flagged one is dropped as a repeat", async () => {
  const { reviewChanges } = await import("../src/review.js");
  const repeat = { severity: "important", scope: "in_diff", category: "security", effort: "quick_win", kind: "risk", lines_saved: null, title: "Misspelled `lodahs` may be a typosquat", file: "package.json", start_line: null, line: 6, problem: "P.", impact: "I.", fix: "F.", evidence: "E.", replacement: "" };
  const unused = { ...repeat, kind: "lean", title: "Nothing uses `lodahs`" };
  const ai = { summary: "s", walkthrough: [], assumed_load: "a CLI", strengths: [], issues: [repeat, unused], suspects: [], questions: [], recommendations: [], loose_ends_done: [], verdict: { ready: "no", reasoning: "Remove lodahs." }, commits: [] };
  let sent;
  const client = { beta: { messages: { stream: (p) => ((sent ??= p), { finalMessage: async () => ({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(ai) }] }) }) } } };
  const change = { owner: "o", repo: "app", title: "t", body: "", author: "a", head: "h", base: "main", headSha: "abc", files: [{ filename: "package.json", status: "modified", additions: 1, deletions: 0, patch: PATCH }], commits: [{ sha: "abc", message: "m", files: [] }], contents: { "package.json": JSON.stringify(PKG) } };
  const dependencies = await checkDependencies(change, { get: registries().get, now: NOW });
  const r = await reviewChanges(change, { client, dependencies });
  assert.match(sent.messages[0].content, /<package_checks>\nreact \^18\.3\.0 \(npm, upgraded, package\.json:3\): nothing found\n/);
  assert.match(sent.messages[0].content, /lodahs \^1\.0\.0 \(npm, added, package\.json:6\): lodahs is known malware/);
  assert.match(sent.system, /don't report a package as missing, misspelled or typo-squatted/);
  const titles = r.issues.map((f) => f.title);
  assert.ok(!titles.includes(repeat.title), "the repeat is dropped");
  assert.ok(titles.includes(unused.title), "a different problem with the package stays");
  assert.ok(titles.includes("`lodahs` is known malware"));
  assert.equal(r.verdict.reasoning, "Remove lodahs.", "already not ready, so the reasoning is the reviewer's own");
});
