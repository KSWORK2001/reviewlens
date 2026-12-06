import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Fake `gh` (one PR waiting for review, at the head in FAKE_SHA) and fake `claude` (counts its calls).
const GH = `#!/usr/bin/env node
const a = process.argv.slice(2);
require("fs").appendFileSync(process.env.GH_LOG, a.join(" ") + "\\n");
const sha = process.env.FAKE_SHA, out = (x) => process.stdout.write(JSON.stringify(x));
const file = { filename: "a.js", status: "added", additions: 1, deletions: 0, patch: "@@ -0,0 +1 @@\\n+x();" };
const path = a.find((x) => x.startsWith("repos/")) ?? "";
if (a[0] === "search") out([{ number: 1, repository: { name: "r", nameWithOwner: "o/r" }, url: "https://github.com/o/r/pull/1" }]);
else if (path.endsWith("/files?per_page=100")) out([[file]]);
else if (path.endsWith("/commits?per_page=100")) out([[{ sha, commit: { message: "m", author: { name: "d", date: "2026-01-01T00:00:00Z" } }, author: { login: "d" } }]]);
else if (path.includes("/commits/")) out({ stats: { additions: 1, deletions: 0 }, files: [file] });
else if (path.includes("/contents/")) process.stdout.write("x();\\n");
else out({ title: "Add x", body: "", html_url: "https://github.com/o/r/pull/1", user: { login: "d" }, base: { ref: "main" }, head: { ref: "f", sha }, additions: 1, deletions: 0 });
`;
const CLAUDE = `#!/usr/bin/env node
require("fs").appendFileSync(process.env.CLAUDE_CALLS, "x");
process.stdin.resume().on("end", () => process.stdout.write(JSON.stringify({ is_error: false, result: "", structured_output: {
  summary: "Adds x.", walkthrough: [], strengths: [], issues: [], questions: [{ question: "Why x?", file: "a.js", line: 1 }],
  recommendations: [], verdict: { ready: "yes", reasoning: "Fine." }, commits: [] } })));
`;

// Skipped on Windows: Node starts only .exe and .com files there, so the fake gh and claude scripts can't stand in.
test("requested: reviews PRs waiting for you, skips them until new commits arrive, never writes to GitHub", { skip: process.platform === "win32" }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [name, body] of [["gh", GH], ["claude", CLAUDE]]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  const calls = join(dir, "calls");
  writeFileSync(calls, "");
  const run = (sha) =>
    execFileSync(process.execPath, [fileURLToPath(new URL("../src/local.js", import.meta.url)), "requested"], {
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, DATA_DIR: join(dir, "data"), REVIEWLENS_PORT: "off", FAKE_SHA: sha, CLAUDE_CALLS: calls, GH_LOG: join(dir, "gh.log") },
      encoding: "utf8",
    });

  assert.match(run("a".repeat(40)), /- o\/r#1 "Add x": yes, 0 issues, 1 questions → file:\/\/.+\/index\.html/);
  assert.match(run("a".repeat(40)), /- o\/r#1: already reviewed at aaaaaaa, skipped/);
  assert.match(run("b".repeat(40)), /- o\/r#1 "Add x": yes/, "a new head gets a new review");
  assert.equal(readFileSync(calls, "utf8"), "xx", "Claude ran once per head");
  assert.doesNotMatch(readFileSync(join(dir, "gh.log"), "utf8"), /POST|PATCH|PUT|DELETE|--input|\bpr (comment|review)\b/, "only reads from GitHub");
  const index = readFileSync(join(dir, "data", "index.html"), "utf8");
  assert.equal(index.match(/<li>/g).length, 2);
  assert.match(index, /Ready to merge · 1 question/);
});
