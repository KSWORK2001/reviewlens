import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchSnapshot, namesFromDiff, repoContext, repoStandards, searchRepo } from "../src/search.js";
import { buildPrompts } from "../src/review.js";
import { reviewMarkdown } from "../src/render.js";
import { gitIn, temp } from "./helpers.js";

// A change that removes a voice feature: `voicePrint` and the word "voice" go, `ensure_model` is edited,
// and calls.ts is deleted.
const files = [
  {
    filename: "src/app.js",
    status: "modified",
    patch: "@@ -1,5 +1,3 @@ function ensure_model(tier) {\n-  voicePrint(user);\n-  // voice on, voice off, voice again\n-  return check(user);\n+  return check(user);\n+  newThing();",
  },
  { filename: "src/lib/calls.ts", status: "removed", patch: "@@ -1 +0,0 @@\n-export const x = 1;" },
];

test("names from a diff: removed identifiers and files, and the functions it edits; not words it keeps or common ones", () => {
  const names = namesFromDiff(files);
  const by = Object.fromEntries(names.map((n) => [n.term, n.why]));
  assert.equal(by.voicePrint, "removed");
  assert.equal(by.voice, "removed", "a plain word removed three times counts");
  assert.equal(by.calls, "removed", "a deleted file's name counts");
  assert.equal(by.ensure_model, "edited", "the hunk's function is searched for callers");
  assert.equal(by.check, undefined, "re-added, so not removed");
  assert.equal(by.return, undefined, "keywords never count");
  assert.equal(by.newThing, undefined, "added names aren't searched");
});

test("names from a diff: a function whose call changed is still searched; an odd deleted file name is not a name", () => {
  const names = namesFromDiff([
    { filename: "src/model.rs", status: "modified", patch: "@@ -10,3 +10,3 @@ fn ensure_model(tier: &Tier) {\n-  let p = ensure_model(t);\n+  let p = ensure_model(t, true);" },
    { filename: "include/lib++.h", status: "removed", patch: "@@ -1 +0,0 @@\n-int x;" },
  ]);
  const by = Object.fromEntries(names.map((n) => [n.term, n.why]));
  assert.equal(by.ensure_model, "edited", "its unchanged callers need checking after a signature change");
  assert.equal(by["lib++"], undefined);
});

test("search: whole-word mentions outside the changed files; a name used everywhere is a word, not a leftover", (t) => {
  const dir = temp(t);
  const git = gitIn(dir);
  git("init", "-q");
  mkdirSync(join(dir, "docs"));
  writeFileSync(join(dir, "docs/ARCHITECTURE.md"), "The voicePrint card sits on the Voice page.\nensure_model downloads the model.\nvoicePrinter is unrelated.\n");
  writeFileSync(join(dir, "src.js"), "voicePrint(); // still called here\n");
  writeFileSync(join(dir, "common.txt"), "calls\n".repeat(30));
  git("add", ".");
  git("commit", "-qm", "base");
  const names = namesFromDiff(files);
  const found = Object.fromEntries(searchRepo(dir, names, { exclude: new Set(["src.js"]) }).map((n) => [n.term, n]));
  assert.deepEqual(found.voicePrint.hits, [{ file: "docs/ARCHITECTURE.md", line: 1, text: "The voicePrint card sits on the Voice page." }], "whole words only, and the changed file is skipped");
  assert.equal(found.ensure_model.hits[0].line, 2);
  assert.equal(found.calls, undefined, "30 mentions: too common to be a leftover");
});

test("a pull request's snapshot: unpacked through gh, with its symlinks deleted so nothing outside is read", (t) => {
  const dir = temp(t);
  const src = join(dir, "src", "o-r-abc");
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, "README.md"), "hello\n");
  symlinkSync("/etc/hosts", join(src, "hosts"));
  execFileSync("tar", ["-czf", join(dir, "snap.tgz"), "-C", join(dir, "src"), "o-r-abc"]);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\ncat "${join(dir, "snap.tgz")}"\n`);
  chmodSync(join(bin, "gh"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
  t.after(() => (process.env.PATH = path));

  const snap = fetchSnapshot(join(dir, "cache"), { owner: "o", repo: "r", headSha: "a".repeat(40) });
  assert.ok(existsSync(join(snap, "README.md")));
  assert.throws(() => lstatSync(join(snap, "hosts")), { code: "ENOENT" }, "the symlink itself is gone, whatever it pointed to");
  assert.equal(fetchSnapshot(join(dir, "cache"), { owner: "o", repo: "r", headSha: "a".repeat(40) }), snap, "cached");
  assert.deepEqual(readdirSync(join(dir, "cache")).filter((n) => n.includes(".part")), [], "no unpacking folder left behind");
  assert.ok(lstatSync(snap).isDirectory());

  // A snapshot in use survives another review's eviction: a cache hit marks it as just used. Here "a" is the
  // oldest of three, so without that mark fetching "d" would evict it.
  const cache = join(dir, "cache");
  const name = (c) => `o--r--${c.repeat(12)}`;
  for (const c of ["b", "c"]) fetchSnapshot(cache, { owner: "o", repo: "r", headSha: c.repeat(40) });
  const ago = (h) => new Date(Date.now() - h * 3_600_000);
  utimesSync(join(cache, name("a")), ago(2), ago(2));
  for (const c of ["b", "c"]) utimesSync(join(cache, name(c)), ago(1), ago(1));
  assert.equal(fetchSnapshot(cache, { owner: "o", repo: "r", headSha: "a".repeat(40) }), join(cache, name("a")), "a cache hit");
  fetchSnapshot(cache, { owner: "o", repo: "r", headSha: "d".repeat(40) });
  // An unpacking folder from a review killed an hour ago is cleared; one still in use isn't.
  const [stale, live] = [`o--r--${"1".repeat(12)}.part-1`, `o--r--${"2".repeat(12)}.part-2`];
  for (const n of [stale, live, "my-clones"]) mkdirSync(join(cache, n));
  for (const n of [stale, "my-clones"]) utimesSync(join(cache, n), ago(5), ago(5));
  fetchSnapshot(cache, { owner: "o", repo: "r", headSha: "f".repeat(40) });
  const all = readdirSync(cache);
  assert.ok(all.includes(live) && !all.includes(stale));
  assert.ok(all.includes("my-clones"), "a folder that isn't a snapshot is never touched, however old");
  const kept = all.filter((n) => /--[0-9a-f]{12}$/.test(n));
  assert.equal(kept.length, 3);
  assert.ok(kept.includes(name("a")) && kept.includes(name("d")), `kept ${kept.join(", ")}`);
});

test("mentions go to one part only, and left-behind issues get their own section, numbered after the rest", () => {
  const pr = { owner: "o", repo: "r", number: 1, title: "t", author: "a", head: "h", base: "b", body: "", commits: [], files };
  const mentions = [{ why: "removed", term: "voicePrint", files: ["src/app.js"], hits: [{ file: "docs/ARCHITECTURE.md", line: 1, text: "The voicePrint card" }] }];
  const prompts = buildPrompts({ ...pr, mentions });
  assert.equal(prompts.join("").match(/<repo_mentions>/g).length, 1);
  // Two names hitting the same line in a change split in two parts: the line is sent once.
  const big = (name) => ({ filename: name, status: "modified", additions: 1, deletions: 1, patch: `@@ -1 +1 @@\n-old\n+${"x".repeat(250_000)}` });
  const twoParts = buildPrompts({
    ...pr,
    files: [big("a.js"), big("b.js")],
    mentions: ["a.js", "b.js"].map((f, i) => ({ why: "removed", term: `name${i}`, files: [f], hits: [{ file: "AGENTS.md", line: 33, text: "both names here" }] })),
  });
  assert.equal(twoParts.length, 2);
  assert.equal(twoParts.join("").match(/AGENTS\.md:33/g).length, 1);
  assert.match(prompts[0], /removed `voicePrint` \(in src\/app\.js\):\n {2}docs\/ARCHITECTURE\.md:1: The voicePrint card/);

  const issue = (over) => ({ severity: "minor", scope: "in_diff", kind: "bug", category: "correctness", effort: "quick_win", lines_saved: null, title: "T", file: "src/app.js", start_line: null, line: 2, problem: "P.", impact: "I.", fix: "F.", replacement: "", ...over });
  const r = {
    ...pr, url: "https://github.com/o/r/pull/1", headSha: "a".repeat(40), summary: "S.", walkthrough: [], strengths: [], questions: [], recommendations: [],
    looseEnds: [], looseEndsDone: [], intensity: "moderate", parts: 1, model: "m", verdict: { ready: "with_fixes", reasoning: "R." },
    issues: [
      issue({ scope: "left_behind", kind: "other", category: "maintainability", title: "Docs still name voicePrint", file: "docs/ARCHITECTURE.md", line: 1 }),
      issue({ severity: "critical", title: "Cleanup follows a symlink", category: "data", effort: "heavy_lift" }),
    ],
  };
  const md = reviewMarkdown(r, "file:///x");
  assert.match(md, /### Issues \(1\)[\s\S]*1\. \*\*Cleanup follows a symlink\*\*.*· Bug · Data integrity · Heavy lift/);
  assert.match(md, /### Left behind \(1\)\n\nWhat the change didn't touch[\s\S]*2\. \*\*Docs still name voicePrint\*\*.*· Maintainability · Quick win/);
});

test("a definition whose signature changed is searched for callers, whatever function git names in the hunk header", () => {
  const names = namesFromDiff([{ filename: "src/a.js", status: "modified", patch: "@@ -8,3 +8,3 @@ function above() {\n-function fetchModel(tier) {\n+function fetchModel(tier, force) {" }]);
  assert.ok(names.some((n) => n.term === "fetchModel" && n.why === "edited"));
});

test("the newest decision records are the ones kept, by number, without templates or indexes", (t) => {
  const dir = temp(t);
  mkdirSync(join(dir, "docs/adr"), { recursive: true });
  for (let i = 1; i <= 25; i++) writeFileSync(join(dir, `docs/adr/adr-${i}.md`), `# ${i}\n`);
  for (const n of ["README.md", "template.md"]) writeFileSync(join(dir, `docs/adr/${n}`), "# Not a decision\n");
  const files = repoStandards(dir).map((s) => s.file);
  assert.deepEqual(files, Array.from({ length: 20 }, (_, i) => `docs/adr/adr-${25 - i}.md`), "adr-10 is newer than adr-9");
});

test("long standards can't push out every decision record, and what doesn't fit is said", (t) => {
  const dir = temp(t);
  mkdirSync(join(dir, "docs/adr"), { recursive: true });
  for (const f of ["CONTRIBUTING.md", "CLAUDE.md", "AGENTS.md"]) writeFileSync(join(dir, f), "r".repeat(7_900));
  writeFileSync(join(dir, "docs/adr/0001-x.md"), "# Use text only\n");
  const said = t.mock.method(console, "error", () => {});
  const files = repoStandards(dir).map((s) => s.file);
  assert.deepEqual(files, ["CONTRIBUTING.md", "CLAUDE.md", "docs/adr/0001-x.md"]);
  assert.match(said.mock.calls[0].arguments[0], /left out AGENTS\.md/);
});

test("a changelog naming what was removed doesn't hide its leftovers, and code added after a function doesn't edit it", () => {
  const names = namesFromDiff([
    { filename: "src/a.js", status: "modified", patch: "@@ -1,2 +1,2 @@ function limit(n) {\n-const FOO_LIMIT = 3;\n+const other = 4;\n@@ -20 +20,2 @@ function followUpIssue(r) {\n+  log();" },
    { filename: "CHANGELOG.md", status: "modified", patch: "@@ -1 +1,2 @@\n+Removed `FOO_LIMIT`." },
  ]);
  assert.deepEqual(names.map((n) => [n.term, n.why]), [["FOO_LIMIT", "removed"]], "limit is a plain word; followUpIssue's hunk only adds after it");
});

test("a reworded doc line doesn't make its names look removed", () => {
  const names = namesFromDiff([{ filename: "README.md", status: "modified", patch: "@@ -1 +1 @@\n-Use `fooBar` now.\n+Use `fooBar` later." }]);
  assert.deepEqual(names, []);
});

test("a failed search still leaves the repository's standards", (t) => {
  const dir = temp(t); // not a git repository, so git grep fails
  writeFileSync(join(dir, "CLAUDE.md"), "Log every error.\n");
  const said = t.mock.method(console, "error", () => {});
  const r = repoContext({ root: dir, files: [{ filename: "a.js", status: "modified", patch: "@@ -1 +1 @@\n-oldThing()\n+next()" }] }, join(dir, "cache"));
  assert.deepEqual([r.mentions, r.standards.map((s) => s.file)], [[], ["CLAUDE.md"]]);
  assert.match(said.mock.calls[0].arguments[0], /couldn't search the rest of the repository/);
});
