// Shared by the tests: a folder that's removed afterwards, and git run in a folder as a fixed author with signing
// off, so the machine's own git config can't break a test.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const temp = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "reviewlens-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

export const gitIn = (dir) => (...args) => execFileSync("git", ["-c", "user.name=Dev", "-c", "user.email=dev@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: dir, encoding: "utf8" });
