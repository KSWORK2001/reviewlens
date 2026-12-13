import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { ciStatus, ciSummary } from "../src/ci.js";
import { gitIn, temp } from "./helpers.js";

test("ciSummary: any failure fails it, else anything unfinished is running, else it passed; no checks is nothing", () => {
  const run = (status, conclusion = null) => ({ status, conclusion });
  assert.equal(ciSummary([], []), null);
  assert.deepEqual(ciSummary([run("completed", "success"), run("completed", "skipped")], [{ state: "success" }]), { state: "passed", total: 3 });
  assert.deepEqual(ciSummary([run("in_progress"), run("completed", "success")], []), { state: "running", total: 2 });
  assert.deepEqual(ciSummary([run("queued")], [{ state: "pending" }]), { state: "running", total: 2 });
  assert.deepEqual(ciSummary([run("completed", "failure"), run("in_progress")], [{ state: "error" }]), { state: "failing", failing: 2, total: 3 });
  assert.deepEqual(ciSummary([run("completed", "timed_out"), run("completed", "neutral")], []), { state: "failing", failing: 1, total: 2 });
});

// A clone of a bare "origin", so the branch has an upstream to compare with.
function cloned(t) {
  const dir = temp(t);
  const origin = join(dir, "origin.git");
  const work = join(dir, "work");
  gitIn(dir)("init", "--quiet", "--bare", "-b", "main", origin);
  gitIn(dir)("clone", "--quiet", origin, work);
  const git = gitIn(work);
  writeFileSync(join(work, "a.txt"), "a\n");
  git("add", "a.txt");
  git("commit", "--quiet", "-m", "first");
  git("push", "--quiet", "-u", "origin", "HEAD:main");
  return { work, git };
}

test("ciStatus asks GitHub about the latest pushed commit, and counts commits not pushed instead of asking", async (t) => {
  const { work, git } = cloned(t);
  const pushed = git("rev-parse", "HEAD").trim();
  const asked = [];
  const api = async (path) => {
    asked.push(path);
    return path.endsWith("/status") ? { statuses: [{ state: "success" }] } : { check_runs: [{ status: "completed", conclusion: "success" }] };
  };
  assert.deepEqual(await ciStatus(work, "o/r", { api }), { state: "passed", total: 2 });
  assert.deepEqual(asked.sort(), [`repos/o/r/commits/${pushed}/check-runs?per_page=100`, `repos/o/r/commits/${pushed}/status`]);

  writeFileSync(join(work, "b.txt"), "b\n");
  git("add", "b.txt");
  git("commit", "--quiet", "-m", "second");
  git("commit", "--quiet", "--allow-empty", "-m", "third");
  assert.deepEqual(await ciStatus(work, "o/r", { api: () => assert.fail("asked GitHub about unpushed commits") }), { state: "unpushed", unpushed: 2 });
});

test("ciStatus has nothing to say without a GitHub remote, without an upstream, or when GitHub can't be reached", async (t) => {
  const { work, git } = cloned(t);
  assert.equal(await ciStatus(work, "local/work"), null);
  assert.equal(await ciStatus(work, "o/r", { api: async () => { throw new Error("offline"); } }), null);
  git("checkout", "--quiet", "-b", "never-pushed");
  assert.equal(await ciStatus(work, "o/r", { api: () => assert.fail("asked GitHub about a branch never pushed") }), null);
});
