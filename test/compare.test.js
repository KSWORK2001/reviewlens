import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { comparing, defaultBranch, prepareCompare, stopCompare } from "../src/compare.js";
import { gitIn, temp } from "./helpers.js";

// A repository on a feature branch, with main one commit behind it and .env files git ignores.
function project(t) {
  const dir = temp(t);
  const repo = join(dir, "app");
  mkdirSync(join(repo, "web"), { recursive: true });
  const git = gitIn(repo);
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), ".env*\nnode_modules/\n");
  writeFileSync(join(repo, "page.txt"), "old\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "first");
  git("checkout", "--quiet", "-b", "feature/retries");
  writeFileSync(join(repo, "page.txt"), "new\n");
  git("commit", "--quiet", "-am", "change the page");
  writeFileSync(join(repo, ".env"), "DATABASE_URL=postgres://localhost/app\n");
  writeFileSync(join(repo, "web", ".env.local"), "PORT=5173\n");
  mkdirSync(join(repo, "node_modules", "x"), { recursive: true });
  writeFileSync(join(repo, "node_modules", "x", ".env"), "not this one\n");
  return { repo, git, store: join(dir, "store") };
}

test("prepareCompare checks the other branch out beside yours, with your .env files, leaving your folder alone", (t) => {
  const { repo, git, store } = project(t);
  const c = prepareCompare(repo, "main", { dir: store });
  assert.equal(c.current, "feature/retries");
  assert.equal(c.ref, "main");
  assert.equal(c.sha, git("rev-parse", "main").trim());
  assert.equal(readFileSync(join(c.dir, "page.txt"), "utf8"), "old\n");
  assert.deepEqual(c.envs.sort(), [".env", "web/.env.local"]);
  assert.equal(readFileSync(join(c.dir, "web", ".env.local"), "utf8"), "PORT=5173\n");
  assert.equal(existsSync(join(c.dir, "node_modules")), false);
  assert.equal(readFileSync(join(repo, "page.txt"), "utf8"), "new\n");
  assert.equal(git("rev-parse", "--abbrev-ref", "HEAD").trim(), "feature/retries");
  assert.deepEqual(comparing(repo, { dir: store }).map((x) => x.branch), ["main"]);

  // Again: a fresh checkout at the branch's tip, not a second one.
  git("checkout", "--quiet", "main");
  writeFileSync(join(repo, "page.txt"), "newer main\n");
  git("commit", "--quiet", "-am", "main moves on");
  git("checkout", "--quiet", "feature/retries");
  assert.equal(readFileSync(join(prepareCompare(repo, "main", { dir: store }).dir, "page.txt"), "utf8"), "newer main\n");
  assert.equal(comparing(repo, { dir: store }).length, 1);
});

test("stopCompare deletes the checkouts, with what was put in them", (t) => {
  const { repo, git, store } = project(t);
  const { dir } = prepareCompare(repo, "main", { dir: store });
  mkdirSync(join(dir, "node_modules"));
  assert.deepEqual(stopCompare(repo, { dir: store }).map((x) => x.branch), ["main"]);
  assert.equal(existsSync(dir), false);
  assert.deepEqual(comparing(repo, { dir: store }), []);
  assert.doesNotMatch(git("worktree", "list"), /store/);
  assert.deepEqual(stopCompare(repo, { dir: store }), []);
});

test("prepareCompare refuses your own branch, a branch that isn't there, and names git would read as options", (t) => {
  const { repo, store } = project(t);
  assert.throws(() => prepareCompare(repo, "feature/retries", { dir: store }), /You're on feature\/retries already/);
  assert.throws(() => prepareCompare(repo, "nope", { dir: store }), /There's no branch called nope/);
  assert.throws(() => prepareCompare(repo, "--upload-pack=x", { dir: store }), /isn't a branch name/);
  assert.throws(() => prepareCompare(repo, "a..b", { dir: store }), /isn't a branch name/);
  assert.equal(defaultBranch(repo), "main");
});
