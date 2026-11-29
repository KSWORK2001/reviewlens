import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { askClaude, MODEL } from "../src/review.js";
import { claudeCodeClient } from "../src/claude-code.js";

// A fake `claude` process: records what it was given and answers with `reply` once stdin closes.
function fakeClaude(reply) {
  const calls = [];
  const run = (bin, args, opts) => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    let input = "";
    child.stdin.on("data", (d) => (input += d));
    child.stdin.on("finish", () => {
      calls.push({ bin, args, opts, input });
      child.stdout.on("end", () => child.emit("close", 0));
      child.stdout.end(JSON.stringify(reply));
    });
    return child;
  };
  return { run, calls };
}

test("Claude Code client: askClaude gets the structured output, the CLI gets the schema and no tools", async () => {
  const { run, calls } = fakeClaude({ type: "result", is_error: false, result: "", structured_output: { summary: "ok", issues: [] } });
  assert.deepEqual(await askClaude("the pull request", claudeCodeClient({ run })), { summary: "ok", issues: [] });
  const { bin, args, input } = calls[0];
  const flag = (name) => args[args.indexOf(name) + 1];
  assert.equal(bin, "claude");
  assert.equal(input, "the pull request");
  assert.equal(flag("--model"), MODEL);
  assert.equal(flag("--tools"), "");
  assert.equal(flag("--setting-sources"), "");
  assert.equal(flag("--effort"), "high");
  assert.equal(JSON.parse(flag("--json-schema")).type, "object");
  assert.match(flag("--system-prompt"), /reviewing a GitHub pull request/);
});

test("Claude Code client: errors and refusals reach askClaude", async () => {
  await assert.rejects(askClaude("x", claudeCodeClient(fakeClaude({ is_error: true, subtype: "error_max_turns" }))), /Claude Code: error_max_turns/);
  await assert.rejects(askClaude("x", claudeCodeClient(fakeClaude({ is_error: false, stop_reason: "refusal", result: "" }))), /declined/);
  await assert.rejects(askClaude("x", claudeCodeClient(fakeClaude({ is_error: false, result: "Sorry, ran out of room" }))), /without a structured review: Sorry/);
});

test("Claude Code client: a prompt claude stopped reading is an error, even when it exits 0", async () => {
  const run = () => {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    setImmediate(() => {
      child.stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
      child.stdout.end(JSON.stringify({ type: "result", is_error: false, result: "", structured_output: { summary: "ok", issues: [] } }));
      child.emit("close", 0);
    });
    return child;
  };
  await assert.rejects(askClaude("the pull request", claudeCodeClient({ run })), /stopped \(exit 0\) before reading the whole prompt: write EPIPE/);
});
